param([Parameter(Mandatory)] [string] $Installer)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$inputRoot = Join-Path $env:RUNNER_TEMP 'meetily-windows-input'
$evidence = Join-Path $env:RUNNER_TEMP 'meetily-windows-evidence'
New-Item -ItemType Directory -Path $inputRoot, $evidence | Out-Null
$env:MEETILY_TEST_USER = 'meetily_' + (New-Guid).ToString('N').Substring(0, 8)
$env:MEETILY_TEST_PASSWORD = (New-Guid).ToString('N') + 'Aa9!'
$secret = ConvertTo-SecureString $env:MEETILY_TEST_PASSWORD -AsPlainText -Force
$user = New-LocalUser -Name $env:MEETILY_TEST_USER -Password $secret
$users = Get-LocalGroup -SID 'S-1-5-32-545'
if (!(Get-LocalGroupMember -Group $users | Where-Object SID -eq $user.SID)) {
    Add-LocalGroupMember -Group $users -Member $user
}
$subject = '*' + $user.SID.Value
$identity = '*' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
icacls.exe $evidence /inheritance:r /grant:r "${identity}:(OI)(CI)F" | Out-Null
icacls.exe $inputRoot /grant "${subject}:(OI)(CI)RX" /deny "${subject}:(OI)(CI)(WD,AD,WEA,WA,DE,DC,WDAC,WO)" | Out-Null
$trustedSource = Split-Path (Split-Path $PSScriptRoot)
icacls.exe $trustedSource /grant "${subject}:(OI)(CI)RX" /deny "${subject}:(OI)(CI)(WD,AD,WEA,WA,DE,DC,WDAC,WO)" | Out-Null

function Get-LimitedProcessRequest([string] $File, [string[]] $Arguments) {
    $data = @{file=$File; arguments=$Arguments; env=@{}} | ConvertTo-Json -Compress
    [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($data))
}

function Start-LimitedProcess([string] $File, [string[]] $Arguments) {
    $request = Get-LimitedProcessRequest $File $Arguments
    pwsh -NoProfile -NonInteractive -File "$PSScriptRoot/start-with-test-user.ps1" -Request $request
}

$checkProfile = @'
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$key = "HKLM:/SOFTWARE/Microsoft/Windows NT/CurrentVersion/ProfileList/$sid"
$path = Get-ItemPropertyValue -LiteralPath $key -Name ProfileImagePath
if ($sid -ne $args[0] -or $env:USERPROFILE -ne [Environment]::ExpandEnvironmentVariables($path)) {
    throw 'The verification process is not using the disposable Windows account and profile.'
}
'@
Start-LimitedProcess (Get-Command pwsh).Source @('-NoProfile', '-NonInteractive', '-CommandWithArgs', $checkProfile, $user.SID.Value)
$userHome = (Get-CimInstance Win32_UserProfile -Filter "SID='$($user.SID.Value)'").LocalPath
if (!$userHome) { throw 'The non-administrator verification user could not log in.' }
$profile = Join-Path $userHome 'AppData/Roaming/com.meetily.ko'
$runtime = Join-Path $userHome 'AppData/Local/meetily-verification'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null

# On a hosted VM the interactive shell belongs to runneradmin. Explorer rejects
# the standard user's tray registration there. Give only this disposable desktop
# to the test account; the controller and evidence directory retain their owner.
if ($env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted') {
    $explorerPath = Join-Path $env:WINDIR 'explorer.exe'
    $sessionId = (Get-Process -Id $PID).SessionId
    $winlogon = 'HKLM:/SOFTWARE/Microsoft/Windows NT/CurrentVersion/Winlogon'
    $restart = Get-ItemPropertyValue $winlogon AutoRestartShell -ErrorAction SilentlyContinue
    $trayPreference = "Set-ItemProperty 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Explorer' -Name EnableAutoTray -Value 0"
    Start-LimitedProcess (Get-Command pwsh).Source @('-NoProfile','-NonInteractive','-Command',$trayPreference)
    try {
        Set-ItemProperty $winlogon AutoRestartShell 0
        foreach ($shell in @(Get-Process explorer | Where-Object SessionId -eq $sessionId)) {
            if ($shell.Path -ne $explorerPath) { throw 'Unexpected interactive shell executable.' }
            Stop-Process -Id $shell.Id -Force -ErrorAction Stop
        }
        $launch = [Diagnostics.ProcessStartInfo]::new((Get-Command pwsh).Source)
        $launch.UseShellExecute = $false
        $launch.CreateNoWindow = $true
        foreach ($arg in '-NoProfile','-File',"$PSScriptRoot/start-with-test-user.ps1",'-Request',(Get-LimitedProcessRequest $explorerPath @())) {
            $launch.ArgumentList.Add($arg)
        }
        $shellLauncher = [Diagnostics.Process]::Start($launch)
        try {
            Add-Type -Namespace MeetilyValidation -Name ShellOwner -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern IntPtr GetShellWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
'@
            $owner = "$env:COMPUTERNAME\$env:MEETILY_TEST_USER"
            $deadline = (Get-Date).AddSeconds(30)
            do {
                Start-Sleep -Milliseconds 500
                [uint32]$desktopPid = 0
                [void][MeetilyValidation.ShellOwner]::GetWindowThreadProcessId([MeetilyValidation.ShellOwner]::GetShellWindow(), [ref]$desktopPid)
                $testShell = Get-Process explorer -IncludeUserName -ErrorAction SilentlyContinue | Where-Object {
                    $_.SessionId -eq $sessionId -and $_.Path -eq $explorerPath -and $_.UserName -eq $owner -and $_.Id -eq $desktopPid
                }
            } until ($testShell -or (Get-Date) -gt $deadline)
            if (!$testShell) { throw 'The test user did not acquire the interactive Explorer desktop.' }
        } finally { $shellLauncher.Dispose() }
    } finally {
        if ($null -eq $restart) { Remove-ItemProperty $winlogon AutoRestartShell }
        else { Set-ItemProperty $winlogon AutoRestartShell $restart }
    }
}

$maxCer = 0.0
if (![double]::TryParse($env:MEETILY_WHISPER_MAX_CER, [Globalization.NumberStyles]::Float,
        [Globalization.CultureInfo]::InvariantCulture, [ref]$maxCer) -or ![double]::IsFinite($maxCer) -or
        $maxCer -lt 0 -or $maxCer -ge 100) {
    throw 'Configure the reviewed Whisper CER ceiling before accepting release evidence.'
}

$fx = Get-Content -LiteralPath "$PSScriptRoot/fleurs-ko-dev.json" -Raw | ConvertFrom-Json
$archive = Join-Path $inputRoot 'korean-dev.tar.gz'
$models = Join-Path $profile 'models'
New-Item -ItemType Directory -Path $models -Force | Out-Null
$model = Join-Path $models 'ggml-large-v3-turbo.bin'
$modelUrl = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin'
curl.exe --fail --location --retry 3 --output $archive $fx.archive
python "$PSScriptRoot/fleurs_check.py" prepare $archive (Join-Path $inputRoot 'samples')
curl.exe --fail --location --retry 3 --output $model $modelUrl
if ((Get-FileHash -LiteralPath $model -Algorithm SHA256).Hash -ne '1FC70F774D38EB169993AC391EEA357EF47C88757EF72EE5943879B7E8E2BC69') {
    throw 'The downloaded Whisper model does not match the baseline.'
}

$codex = Join-Path $inputRoot 'codex.exe'
& "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /target:exe /codepage:65001 "/out:$codex" (Join-Path $PSScriptRoot 'codex-double.cs')

$installerFile = Get-Item -LiteralPath $Installer
$digest = (Get-FileHash -LiteralPath $installerFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
if ($digest -ne $env:MEETILY_EXPECTED_INSTALLER_SHA256) {
    throw 'The installer differs from the artifact produced for this candidate.'
}
$install = Join-Path $runtime 'app'
$installerCopy = Join-Path $inputRoot 'meetily-setup.exe'
Copy-Item -LiteralPath $installerFile.FullName -Destination $installerCopy
$legacyInstaller = Join-Path $inputRoot 'meetily-v0.5.0-setup.exe'
curl.exe --fail --location --retry 3 --output $legacyInstaller 'https://github.com/Zackriya-Solutions/meetily/releases/download/v0.5.0/meetily_0.5.0_x64-setup.exe'
if ((Get-FileHash -LiteralPath $legacyInstaller -Algorithm SHA256).Hash -ne '555C55DBC7C6514C8E60C6A190EBE42107D7E2BC8BCE5EF2209BB472CA10561C') {
    throw 'The legacy installer differs from the pinned upstream release.'
}
$legacyInstall = Join-Path $runtime 'legacy-v0.5.0'
Start-LimitedProcess $legacyInstaller @('/S', ('/D=' + $legacyInstall.Replace('/', '\')))
$env:MEETILY_LEGACY_APP = Join-Path $legacyInstall 'meetily.exe'
$env:MEETILY_LEGACY_DB = Join-Path $userHome 'AppData/Roaming/com.meetily.ai/meeting_minutes.sqlite'
if (!(Test-Path -LiteralPath $env:MEETILY_LEGACY_APP -PathType Leaf)) {
    throw 'The official v0.5.0 application is missing.'
}
# The official v0.5.0 executable imports Vulkan even to initialize its database.
# Supply its missing loader only to the legacy installation, under the test account.
if (!(Test-Path "$env:WINDIR/System32/vulkan-1.dll") -and !(Test-Path "$legacyInstall/vulkan-1.dll")) {
    $vulkanArchive = Join-Path $inputRoot 'legacy-vulkan.zip'
    $vulkanEntry = 'VulkanRT-1.4.309.0-Components/x64/vulkan-1.dll'
    curl.exe --fail --location --retry 3 --output $vulkanArchive 'https://sdk.lunarg.com/sdk/download/1.4.309.0/windows/VulkanRT-1.4.309.0-Components.zip'
    if ((Get-FileHash $vulkanArchive).Hash -ne '7D969F4D7B44E387667D3148F61559497C22D50CBE3D50ADC9E5409AFBCE2DF1') {
        throw 'The legacy Vulkan package differs from the pinned LunarG runtime.'
    }
    tar.exe -xf $vulkanArchive -C $inputRoot $vulkanEntry
    Start-LimitedProcess "$env:WINDIR\System32\xcopy.exe" @((Join-Path $inputRoot $vulkanEntry), $legacyInstall, '/Y', '/Q')
}
$app = Join-Path $install 'meetily.exe'

$env:MEETILY_TEST_APP = $app
$env:MEETILY_TEST_PROFILE = $profile
$env:MEETILY_TEST_RUNTIME = $runtime
$env:MEETILY_TEST_INPUT = $inputRoot
$env:MEETILY_TEST_EVIDENCE = $evidence
$env:MEETILY_INSTALLER_SHA256 = $digest
$env:MEETILY_CODEX_PATH = $codex
# Build the read-only fixture before the candidate runs under the same account.
node "$PSScriptRoot/installed-check.mjs" --prepare-legacy

# Observe the candidate installer's real welcome screen before the silent install.
$preview = [Diagnostics.ProcessStartInfo]::new((Get-Command pwsh).Source)
$preview.UseShellExecute = $false
$preview.CreateNoWindow = $true
$request = Get-LimitedProcessRequest $installerCopy @()
foreach ($argument in '-NoProfile', '-NonInteractive', '-File', "$PSScriptRoot/start-with-test-user.ps1", '-Request', $request) {
    $preview.ArgumentList.Add($argument)
}
$previewProcess = [Diagnostics.Process]::Start($preview)
try {
    $labels = powershell.exe -NoProfile -NonInteractive -File "$PSScriptRoot/observe-native-ui.ps1" `
        -Mode Installer -Executable $installerCopy -Picture (Join-Path $evidence 'installer-korean.png')
    $labels | Set-Content -LiteralPath (Join-Path $evidence 'installer-korean.json') -Encoding utf8NoBOM
} catch {
    $_.Exception.Message | Set-Content -LiteralPath (Join-Path $evidence 'installer-korean-error.txt') -Encoding utf8NoBOM
} finally {
    # This process tree contains only the disposable preview and its exact installer copy.
    if (!$previewProcess.HasExited) { $previewProcess.Kill($true) }
    $previewProcess.Dispose()
}
Start-LimitedProcess $installerCopy @('/S', ('/D=' + $install.Replace('/', '\')))
if (!(Test-Path -LiteralPath $app -PathType Leaf)) { throw 'The installed application is missing.' }

$env:MEETILY_NETWORK_BLOCKED = '1'
$env:MEETILY_NSIS_INSTALLED = '1'
$rules = @()
try {
    if (Get-NetFirewallProfile | Where-Object { !$_.Enabled }) {
        throw 'Windows Firewall must be enabled for the offline Whisper check.'
    }
    foreach ($program in @($app, (Join-Path $install 'ffmpeg.exe'))) {
        if (!(Test-Path -LiteralPath $program -PathType Leaf)) { throw "Missing installed binary $program" }
        $display = "Meetily offline verification $(New-Guid)"
        $rules += New-NetFirewallRule -DisplayName $display -Direction Outbound -Action Block -Program $program -Profile Any
    }
    node "$PSScriptRoot/installed-check.mjs"
} finally {
    $rules | Remove-NetFirewallRule
}
