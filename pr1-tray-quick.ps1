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
  console.log('Standard user observation',readFileSync(join(runtime,'tray-report.txt'),'utf8').split('\n').filter(i=>/identity=|window count|icon=|visible shell|rectStatus|NoTrayItemsDisplay|tray hwnd/.test(i)).join('\n'));
'@
if (!$code.Contains($anchor)) {throw 'Missing tray check'}
[IO.File]::WriteAllText($check,$code.Replace($anchor,$instrument+[Environment]::NewLine+$anchor+[Environment]::NewLine+"  if (screenFailures['tray-korean']) throw new Error(screenFailures['tray-korean']); return;"))
./scripts/windows-validation/run-installed-checks.ps1 -Installer ./installer/meetily-setup.exe