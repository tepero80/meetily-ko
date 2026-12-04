param([Parameter(Mandatory)] [string] $Request)

$ErrorActionPreference = 'Stop'
$account = $env:MEETILY_TEST_USER
$password = ConvertTo-SecureString $env:MEETILY_TEST_PASSWORD -AsPlainText -Force
$credential = [pscredential]::new(".\$account", $password)
Remove-Item Env:MEETILY_TEST_PASSWORD
$launch = @'
$ErrorActionPreference = 'Stop'
$raw = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__REQUEST__'))
$request = $raw | ConvertFrom-Json
foreach ($value in $request.env.PSObject.Properties) {
    [Environment]::SetEnvironmentVariable($value.Name, $value.Value, 'Process')
}
$opts = @{
    FilePath = $request.file
    WorkingDirectory = Split-Path $request.file
    PassThru = $true
    Wait = $true
}
if ($request.arguments.Count) { $opts.ArgumentList = $request.arguments }
$process = Start-Process @opts
exit $process.ExitCode
'@
$launch = $launch.Replace('__REQUEST__', $Request)
$command = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($launch))
$result = Start-Process -FilePath (Get-Command powershell.exe).Source -ArgumentList @(
    '-NoProfile', '-NonInteractive', '-EncodedCommand', $command
) -Credential $credential -LoadUserProfile -PassThru -Wait -WindowStyle Hidden
exit $result.ExitCode
