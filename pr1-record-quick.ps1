$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$p=(Resolve-Path scripts/windows-validation/installed-check.mjs).Path
$code=[IO.File]::ReadAllText($p)
$anchor="  await verifyScreen('permissions-korean', checkPermissionGuidance);"
$instrument=@"
  console.log('Recording endpoints', await desktop.invoke('get_audio_devices'));
  const result = await verifyRecordingFinalization();
  console.log('Actual recording Stop result', result);
  return;
"@
if(!$code.Contains($anchor)){throw 'Missing onboarding check'}
$code=$code.Replace($anchor,$instrument).Replace("desktop.evaluate('window.meetilyRecordingSavePending'));","desktop.evaluate('window.meetilyRecordingSavePending'), 1_200_000);")
[IO.File]::WriteAllText($p,$code)
./scripts/windows-validation/run-installed-checks.ps1 -Installer ./installer/meetily-setup.exe