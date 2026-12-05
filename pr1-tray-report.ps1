$ErrorActionPreference = 'Stop'
$isTest=$env:USERNAME -like 'meetily_*'
if ($isTest) {Start-Transcript -Path (Join-Path $env:LOCALAPPDATA 'meetily-verification/tray-report.txt') -Force | Out-Null}
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TrayProbe {
  [StructLayout(LayoutKind.Sequential)] public struct Identifier { public uint size; public IntPtr hwnd; public uint id; public Guid guid; }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left,top,right,bottom; }
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
  [DllImport("shell32.dll")] public static extern int Shell_NotifyIconGetRect(ref Identifier i, out Rect rect);
}
'@
$who = [Security.Principal.WindowsIdentity]::GetCurrent().Name
foreach ($key in 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Policies/Explorer','HKLM:/Software/Microsoft/Windows/CurrentVersion/Policies/Explorer','HKCU:/Software/Microsoft/Windows/CurrentVersion/Explorer') {
  $settings=Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
  if($settings) { Write-Host "$who $key NoTrayItemsDisplay=$($settings.NoTrayItemsDisplay) EnableAutoTray=$($settings.EnableAutoTray)" }
}
[uint32]$desktopExplorerPid=0
[void][TrayProbe]::GetWindowThreadProcessId([TrayProbe]::GetShellWindow(),[ref]$desktopExplorerPid)
Write-Host "identity=$who desktop-shell=$desktopExplorerPid session=$((Get-Process -Id $PID).SessionId)"
$notify=New-Object Windows.Forms.NotifyIcon
try {
 $notify.Icon=[Drawing.SystemIcons]::Information
 $notify.Text='Verification tray probe'
 $notify.Visible=$true
 for($t=0;$t -lt 10;$t++){[Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 100}
 Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
 $u=[Windows.Automation.AutomationElement]; $tree=[Windows.Automation.TreeScope]
 $desk=$u::RootElement
 foreach ($elem in $desk.FindAll($tree::Children,[Windows.Automation.Condition]::TrueCondition)) {
   if($elem.Current.ClassName -match 'Tray|Overflow') {
      $names=@($elem.FindAll($tree::Descendants,[Windows.Automation.Condition]::TrueCondition)|ForEach-Object {$_.Current.Name}|Where-Object {$_})
      Write-Host ("visible shell tree: " + ($names -join ', '))
   }
 }
 if (!$isTest) {
    $screen=[Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp=New-Object Drawing.Bitmap($screen.Width,100)
    try {
      $g=[Drawing.Graphics]::FromImage($bmp)
      try { $g.CopyFromScreen($screen.Left,$screen.Bottom-100,0,0,$bmp.Size) } finally { $g.Dispose() }
      $bmp.Save((Join-Path $env:MEETILY_TEST_EVIDENCE 'desktop-taskbar.png'))
    } finally { $bmp.Dispose() }
 }
 $binding=[Reflection.BindingFlags]'Instance,NonPublic'
 $iconIdField=$notify.GetType().GetField('id',$binding)
 $winField=$notify.GetType().GetField('window',$binding)
 if($iconIdField -and $winField) {
    $ownId=$iconIdField.GetValue($notify); $ownWnd=$winField.GetValue($notify).Handle
    $identifier=New-Object TrayProbe+Identifier
    $identifier.size=[Runtime.InteropServices.Marshal]::SizeOf($identifier)
    $identifier.hwnd=$ownWnd; $identifier.id=$ownId
    $rectangle=New-Object TrayProbe+Rect
    $result=[TrayProbe]::Shell_NotifyIconGetRect([ref]$identifier,[ref]$rectangle)
    Write-Host "reference NotifyIcon id=$ownId rectStatus=$result left=$($rectangle.left) right=$($rectangle.right)"
 }
 $found=0
 $h=[IntPtr]::Zero
 while (($h=[TrayProbe]::FindWindowEx([IntPtr]::Zero,$h,'tray_icon_app',$null)) -ne [IntPtr]::Zero) {
  [uint32]$procId=0; [void][TrayProbe]::GetWindowThreadProcessId($h,[ref]$procId)
  $proc=Get-Process -Id $procId
  Write-Host "tray hwnd=$h process=$($proc.ProcessName) pid=$procId"
  $found++
  foreach($id in 0..16) {
    $ident=New-Object TrayProbe+Identifier
    $ident.size=[Runtime.InteropServices.Marshal]::SizeOf($ident); $ident.hwnd=$h; $ident.id=$id
    $rect=New-Object TrayProbe+Rect
    $hr=[TrayProbe]::Shell_NotifyIconGetRect([ref]$ident,[ref]$rect)
    if($hr -ge 0 -or $id -lt 3) { Write-Host "icon=$id hresult=$hr l=$($rect.left) t=$($rect.top) r=$($rect.right) b=$($rect.bottom)" }
  }
 }
 Write-Host "Tauri tray window count=$found"
} finally { $notify.Dispose() }
if ($isTest) {Stop-Transcript | Out-Null}
