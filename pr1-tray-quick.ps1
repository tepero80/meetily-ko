$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$scriptRoot=(Resolve-Path scripts/windows-validation).Path
Copy-Item diagnostics/pr1-tray-report.ps1 $scriptRoot
$check=Join-Path $scriptRoot 'installed-check.mjs'
$code=[IO.File]::ReadAllText($check)
$anchor="  await verifyScreen('tray-korean', () => checkNativeScreen('tray-korean', 'Tray'));"
$instrument=@'
  const probe = join(directory, 'pr1-tray-report.ps1');
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',probe],{stdio:'inherit'});
  execFileSync('pwsh',testUserLauncher('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',['-NoProfile','-NonInteractive','-File',probe]),{stdio:'inherit'});
  const rect=readFileSync(join(runtime,'tray-report.txt'),'utf8').match(/icon=\d+ hresult=0 l=(-?\d+) t=(-?\d+) r=(-?\d+) b=(-?\d+)/);
  if(rect) process.env.MEETILY_OS_TRAY_POINT = ((+rect[1]+ +rect[3])>>1)+','+((+rect[2]+ +rect[4])>>1);
  console.log('Standard user observation',readFileSync(join(runtime,'tray-report.txt'),'utf8').split('\n').filter(i=>/identity=|window count|icon=|visible shell|rectStatus|NoTrayItemsDisplay|tray hwnd/.test(i)).join('\n'));
'@
if (!$code.Contains($anchor)) {throw 'Missing tray check'}
[IO.File]::WriteAllText($check,$code.Replace($anchor,$instrument+[Environment]::NewLine+$anchor+[Environment]::NewLine+"  if (screenFailures['tray-korean']) throw new Error(screenFailures['tray-korean']); return;"))
$controller=(Resolve-Path scripts/windows-validation/run-installed-checks.ps1).Path
$shellSetup=@'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Disposable hosted runner required' }
$session=(Get-Process -Id $PID).SessionId
Set-ItemProperty 'HKLM:/SOFTWARE/Microsoft/Windows NT/CurrentVersion/Winlogon' -Name AutoRestartShell -Value 0
$trayPref="Set-ItemProperty 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Explorer' -Name EnableAutoTray -Value 0"
Start-LimitedProcess (Get-Command powershell.exe).Source @('-NoProfile','-EncodedCommand',[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($trayPref)))
$old=@(Get-Process explorer | Where-Object SessionId -eq $session)
foreach ($shell in $old) {
 if ($shell.Path -ne (Join-Path $env:WINDIR 'explorer.exe')) {throw 'Unexpected shell executable'}
 Stop-Process -Id $shell.Id -Force
}
$req=Get-LimitedProcessRequest (Join-Path $env:WINDIR 'explorer.exe') @()
$shellJob=Start-Process pwsh -ArgumentList @('-NoProfile','-File',"$PSScriptRoot/start-with-test-user.ps1",'-Request',$req) -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 6
Get-Process explorer -IncludeUserName | Select-Object Id,SessionId,UserName | Format-Table
'@
[IO.File]::WriteAllText($controller,[IO.File]::ReadAllText($controller).Replace('$maxCer = 0.0',$shellSetup+[Environment]::NewLine+'$maxCer = 0.0'))
$observer=(Resolve-Path scripts/windows-validation/observe-native-ui.ps1).Path
$src=[IO.File]::ReadAllText($observer)
$find=@'
    if (!$icon -and $env:MEETILY_OS_TRAY_POINT -match '^(-?\d+),(-?\d+)$') {
        $point=[Windows.Point]::new([int]$Matches[1],[int]$Matches[2])
        Invoke-ShellClick -Point $point -Right
    } else {
'@
$src=$src.Replace('function Invoke-ShellClick($Element, [switch] $Right) {','function Invoke-ShellClick($Element, [switch] $Right, $Point) {'+[Environment]::NewLine+'    if (!$Point) {').Replace('    if (!$env:MEETILY_TEST_USER) {','    }'+[Environment]::NewLine+'    if (!$env:MEETILY_TEST_USER) {').Replace('    if (!$icon) {',$find+[Environment]::NewLine+'    if (!$icon) {').Replace('    Invoke-ShellClick $icon -Right','    Invoke-ShellClick $icon -Right'+[Environment]::NewLine+'    }')
[IO.File]::WriteAllText($observer,$src,[Text.UTF8Encoding]::new($true))
./scripts/windows-validation/run-installed-checks.ps1 -Installer ./installer/meetily-setup.exe