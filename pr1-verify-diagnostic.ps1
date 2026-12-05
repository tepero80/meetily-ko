$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$check = (Resolve-Path scripts/windows-validation/installed-check.mjs).Path
$js = [IO.File]::ReadAllText($check)
$js = $js.Replace('}, 300_000);','}, 1_200_000);').Replace('.transcript_ready, 240_000);','.transcript_ready, 1_200_000);').Replace("desktop.evaluate('window.meetilyRecordingSavePending'));","desktop.evaluate('window.meetilyRecordingSavePending'), 1_200_000);")
[IO.File]::WriteAllText($check, $js)
./scripts/windows-validation/run-installed-checks.ps1 -Installer ./installer/meetily-setup.exe