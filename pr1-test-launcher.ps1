[CmdletBinding(DefaultParameterSetName = 'Controller')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Controller')] [string] $Request,
    [Parameter(Mandatory, ParameterSetName = 'TestUser')] [string] $RequestFile
)

$ErrorActionPreference = 'Stop'
if ($PSCmdlet.ParameterSetName -eq 'TestUser') {
    $launch = Get-Content -Raw -LiteralPath $RequestFile | ConvertFrom-Json
    $info = [Diagnostics.ProcessStartInfo]::new($launch.file)
    $info.UseShellExecute = $false
    $info.WorkingDirectory = Split-Path $launch.file
    foreach ($item in $launch.arguments) { $info.ArgumentList.Add($item) }
    foreach ($variable in $launch.env.PSObject.Properties) {
        $info.Environment[$variable.Name] = [string] $variable.Value
    }
    $process = [Diagnostics.Process]::Start($info)
    try {
        $process.WaitForExit()
        exit $process.ExitCode
    } finally {
        $process.Dispose()
    }
}

$password = ConvertTo-SecureString $env:MEETILY_TEST_PASSWORD -AsPlainText -Force
$credential = [pscredential]::new(".\$env:MEETILY_TEST_USER", $password)
Remove-Item Env:MEETILY_TEST_PASSWORD
# CreateProcessWithLogonW has a short command-line limit. Keep request data in
# the controller-owned input directory, which the standard account can only read.
$inputRoot = Join-Path $env:RUNNER_TEMP 'meetily-windows-input'
$file = Join-Path $inputRoot ("launch-" + [Guid]::NewGuid().ToString('N') + ".json")
try {
    [IO.File]::WriteAllBytes($file, [Convert]::FromBase64String($Request))
    $arguments = @('-NoProfile', '-NonInteractive', '-File', ('"' + $PSCommandPath + '"'),
        '-RequestFile', ('"' + $file + '"'))
    $errorLog = "$file.stderr"
    $result = Start-Process (Get-Command pwsh).Source -ArgumentList $arguments -Credential $credential `
        -WorkingDirectory $env:WINDIR -LoadUserProfile -PassThru -Wait -WindowStyle Hidden -RedirectStandardError $errorLog
    if ($result.ExitCode -ne 0) { Get-Content $errorLog | Write-Host }
    exit $result.ExitCode
} finally {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
}
