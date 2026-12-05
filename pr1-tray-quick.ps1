$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
Copy-Item diagnostics/pr1-controller-preview.ps1 scripts/windows-validation/run-installed-checks.ps1 -Force
Copy-Item diagnostics/pr1-observer-preview.ps1 scripts/windows-validation/observe-native-ui.ps1 -Force
$p=(Resolve-Path scripts/windows-validation/installed-check.mjs).Path
$js=[IO.File]::ReadAllText($p)
$anchor="  await verifyScreen('tray-korean', () => checkNativeScreen('tray-korean', 'Tray'));"
if (!$js.Contains($anchor)) {throw 'Missing tray check'}
[IO.File]::WriteAllText($p,$js.Replace($anchor,$anchor+[Environment]::NewLine+"  if(screenFailures['tray-korean']) throw new Error(screenFailures['tray-korean']); return;"))
./scripts/windows-validation/run-installed-checks.ps1 -Installer ./installer/meetily-setup.exe