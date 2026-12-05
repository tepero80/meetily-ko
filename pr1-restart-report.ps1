$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$p=(Resolve-Path scripts/windows-validation/installed-check.mjs).Path
$s=[IO.File]::ReadAllText($p)
$helper=@'
function inspectNative(stage, port, code) {
  const script = "Get-CimInstance Win32_Process -Filter \"Name='meetily.exe' OR Name='msedgewebview2.exe'\" | ForEach-Object { if ($_.Name -eq 'meetily.exe' -or $_.CommandLine -match '--remote-debugging-port=(\\d+)') { $portTag=if($_.Name -ne 'meetily.exe'){$Matches[1]}else{'app'}; Write-Output ('{0} pid={1} parent={2} port={3}' -f $_.Name,$_.ProcessId,$_.ParentProcessId,$portTag) } }";
  console.log('NATIVE '+stage+' expectedPort='+port+' launcherExit='+code);
  console.log(execFileSync('powershell.exe',['-NoProfile','-Command',script],{encoding:'utf8'}));
}

'@
$s=$s.Replace('class Desktop {',$helper+'class Desktop {').Replace('    const port = await freePort();','    const port = await freePort(); this.port=port; inspectNative("before start",port,null);').Replace('      await this.stop();','      inspectNative("start failed",port,this.child?.exitCode); await this.stop();').Replace('    this.socket?.close();','    inspectNative("after stop",this.port,child?.exitCode); this.socket?.close();')
$i=$s.IndexOf("  proof('existing-meeting-data'"); $j=$s.IndexOf('  const preferences =',$i); if($i -lt 0 -or $j -le $i){throw 'Missing V2 stage'}
$s=$s.Insert($j,"  return;"+[Environment]::NewLine)
[IO.File]::WriteAllText($p,$s)
./scripts/windows-validation/run-installed-checks.ps1 -Installer ./installer/meetily-setup.exe