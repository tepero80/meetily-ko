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
$hook=@'
  await desktop.evaluate(`(async()=>{
    sessionStorage.setItem("recordDiag","[]");
    for(const name of ["recording-shutdown-progress","transcription-progress","transcription-queue-complete","transcription-complete","recording-stopped","transcription-warning"]){
      const handler=window.__TAURI_INTERNALS__.transformCallback(e=>{
        const p=e.payload||{}, data=JSON.parse(sessionStorage.getItem("recordDiag")||"[]"), item={time:new Date().toISOString(),name,stage:p.stage,queued:p.chunks_queued??p.total_chunks,done:p.chunks_completed,complete:p.transcription_complete};
        if(name==="recording-shutdown-progress" && data.at(-1)?.stage===item.stage)return;
        data.push(item);sessionStorage.setItem("recordDiag",JSON.stringify(data));
      });
      await window.__TAURI_INTERNALS__.invoke("plugin:event|listen",{event:name,target:{kind:"Any"},handler});
    }
  })()`);
'@
$start="  await click('녹음 시작',"
$code=$code.Replace($start,$hook+[Environment]::NewLine+$start)
$point='const result = await verifyRecordingFinalization();'
$code=$code.Replace($point,"let result; try { result = await verifyRecordingFinalization(); } finally { console.log('Observed recording transitions',await desktop.evaluate('sessionStorage.getItem(`"recordDiag`")')); }")
[IO.File]::WriteAllText($p,$code)
./scripts/windows-validation/run-installed-checks.ps1 -Installer ./installer/meetily-setup.exe