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
Remove-Item Env:MEETILY_TEST_PASSWORD
# CreateProcessWithLogonW has a short command-line limit. Keep request data in
# the controller-owned input directory, which the standard account can only read.
$inputRoot = Join-Path $env:RUNNER_TEMP 'meetily-windows-input'
$file = Join-Path $inputRoot ("launch-" + [Guid]::NewGuid().ToString('N') + ".json")
try {
    [IO.File]::WriteAllBytes($file, [Convert]::FromBase64String($Request))
    $info = [Diagnostics.ProcessStartInfo]::new((Get-Command pwsh).Source)
    $info.UseShellExecute = $false
    $info.WorkingDirectory = $env:WINDIR
    $info.UserName = $env:MEETILY_TEST_USER
    $info.Domain = $env:COMPUTERNAME
    $info.Password = $password
    $info.LoadUserProfile = $true
    $info.CreateNoWindow = $true
    # Leave Environment uninitialized so Windows creates it for the test user.
    foreach ($item in '-NoProfile','-NonInteractive','-File',$PSCommandPath,'-RequestFile',$file) {
        $info.ArgumentList.Add($item)
    }
    $result = [Diagnostics.Process]::Start($info)
    try {
        $result.WaitForExit()
        exit $result.ExitCode
    } finally { $result.Dispose() }
} finally {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
}
