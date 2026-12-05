param(
    [Parameter(Mandatory)] [ValidateSet('Installer', 'Tray', 'ShellClick')] [string] $Mode,
    [string] $Executable,
    [string] $Picture,
    [int] $ClickX,
    [int] $ClickY,
    [uint32] $ExpectedShellProcessId,
    [switch] $RightClick
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms
Add-Type -Namespace MeetilyValidation -Name NativeDesktop -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
private struct IconIdentifier {
    public uint size;
    public IntPtr window;
    public uint id;
    public Guid guid;
}
[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
public struct IconRect { public int left, top, right, bottom; }
[System.Runtime.InteropServices.DllImport("shell32.dll")]
private static extern int Shell_NotifyIconGetRect(ref IconIdentifier icon, out IconRect rect);
public static bool TryIconRect(IntPtr window, uint id, out IconRect rect) {
    var icon = new IconIdentifier { window = window, id = id };
    icon.size = (uint)System.Runtime.InteropServices.Marshal.SizeOf(icon);
    return Shell_NotifyIconGetRect(ref icon, out rect) == 0 && rect.right > rect.left && rect.bottom > rect.top;
}
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool SetCursorPos(int x, int y);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extraInfo);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern IntPtr GetShellWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
private struct GuiThreadInfo {
    public uint size, flags;
    public IntPtr active, focus, capture, menuOwner, moveSize, caret;
    public IconRect caretBounds;
}
[System.Runtime.InteropServices.DllImport("user32.dll")]
private static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool IsWindowVisible(IntPtr window);
public static bool DismissMenu(IntPtr popup, uint expectedProcess) {
    uint process;
    uint thread = GetWindowThreadProcessId(popup, out process);
    if (thread == 0 || process != expectedProcess) return false;
    var gui = new GuiThreadInfo();
    gui.size = (uint)System.Runtime.InteropServices.Marshal.SizeOf(gui);
    if (!GetGUIThreadInfo(thread, ref gui) || gui.menuOwner == IntPtr.Zero) return false;
    if (GetWindowThreadProcessId(gui.menuOwner, out process) != thread || process != expectedProcess) return false;
    // WM_CANCELMODE goes to the window tracking the menu, not the transient popup.
    return PostMessage(gui.menuOwner, 0x001F, IntPtr.Zero, IntPtr.Zero);
}
[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
private struct Point {
    public int X;
    public int Y;
}
[System.Runtime.InteropServices.DllImport("user32.dll")]
private static extern IntPtr WindowFromPoint(Point point);
public static uint ProcessAtPoint(int x, int y) {
    uint process;
    GetWindowThreadProcessId(WindowFromPoint(new Point { X = x, Y = y }), out process);
    return process;
}
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool SetForegroundWindow(IntPtr window);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool PrintWindow(IntPtr window, IntPtr target, uint flags);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern int GetMenuItemCount(IntPtr menu);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern int GetMenuString(IntPtr menu, uint item, System.Text.StringBuilder text, int capacity, uint flags);
'@

$native = [MeetilyValidation.NativeDesktop]

function Invoke-WindowsShellInput([int] $X, [int] $Y, [uint32] $ExpectedProcess, [bool] $Right) {
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Native pointer input must use a standard Windows account.'
    }
    [uint32]$actualShell = 0
    [void]$native::GetWindowThreadProcessId($native::GetShellWindow(), [ref]$actualShell)
    if (!$actualShell -or $actualShell -ne $ExpectedProcess -or !$native::SetCursorPos($X, $Y) -or
        $native::ProcessAtPoint($X, $Y) -ne $ExpectedProcess) {
        throw 'The tray control is not the visible Explorer target.'
    }
    $down, $up = if ($Right) { 0x08, 0x10 } else { 0x02, 0x04 }
    $native::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
    $native::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
}

if ($Mode -eq 'ShellClick') {
    Invoke-WindowsShellInput $ClickX $ClickY $ExpectedShellProcessId $RightClick.IsPresent
    exit
}
$exePath = (Get-Item -LiteralPath $Executable).FullName
$exeName = [IO.Path]::GetFileNameWithoutExtension($exePath)
$uia = [Windows.Automation.AutomationElement]
$tree = [Windows.Automation.TreeScope]
$desktop = $uia::RootElement
$all = [Windows.Automation.Condition]::TrueCondition

function Wait-ForUi([scriptblock] $Probe, [string] $Failure, [int] $Seconds = 8) {
    $until = (Get-Date).AddSeconds($Seconds)
    do {
        $found = & $Probe
        if ($found) { return $found }
        Start-Sleep -Milliseconds 150
    } while ((Get-Date) -lt $until)
    throw $Failure
}

function Test-ApplicationWindow($Window) {
    try {
        $process = Get-Process -Id $Window.Current.ProcessId -ErrorAction Stop
        return $process.ProcessName -eq $exeName -and $process.Path -eq $exePath
    } catch { return $false }
}

function Save-UiPicture($Window) {
    $rect = $Window.Current.BoundingRectangle
    if ($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0 -or !(Test-ApplicationWindow $Window)) {
        throw 'The requested native screen is not visible.'
    }
    $bitmap = [Drawing.Bitmap]::new([int]$rect.Width, [int]$rect.Height)
    try {
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $dc = $graphics.GetHdc()
            try {
                if (!$native::PrintWindow([IntPtr]$Window.Current.NativeWindowHandle, $dc, 2)) {
                    throw 'The verified native window did not render an image.'
                }
            } finally { $graphics.ReleaseHdc($dc) }
            $bitmap.Save($Picture, [Drawing.Imaging.ImageFormat]::Png)
        } finally { $graphics.Dispose() }
    } finally { $bitmap.Dispose() }
}

function Get-ShellWindows {
    $desktop.FindAll($tree::Children, $all) | Where-Object {
        $_.Current.ProcessId -eq $shellProcessId -and
            $_.Current.ClassName -in 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd',
            'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland'
    }
}

function Find-ShellButton([string[]] $Names) {
    foreach ($window in Get-ShellWindows) {
        foreach ($name in $Names) {
            $match = $window.FindFirst($tree::Descendants, [Windows.Automation.PropertyCondition]::new($uia::NameProperty, $name))
            if ($match -and !$match.Current.IsOffscreen) { return $match }
        }
    }
}

function Get-RegisteredIconPoint {
    # The pinned tray-icon crate creates a tray_icon_app HWND and allocates small
    # process-local IDs starting at 1. Ask Explorer for its actual visible bounds.
    $handle = [IntPtr]::Zero
    while (($handle = $native::FindWindowEx([IntPtr]::Zero, $handle, 'tray_icon_app', $null)) -ne [IntPtr]::Zero) {
        [uint32]$ownerId = 0
        [void]$native::GetWindowThreadProcessId($handle, [ref]$ownerId)
        if ((Get-Process -Id $ownerId -ErrorAction SilentlyContinue).Path -ne $exePath) { continue }
        foreach ($id in 1..16) {
            $bounds = New-Object 'MeetilyValidation.NativeDesktop+IconRect'
            if ($native::TryIconRect($handle, $id, [ref]$bounds)) {
                $x = [int](($bounds.left + $bounds.right) / 2)
                $y = [int](($bounds.top + $bounds.bottom) / 2)
                if ($native::ProcessAtPoint($x, $y) -eq $shellProcessId) { return [Windows.Point]::new($x, $y) }
            }
        }
    }
}

function Find-IconPoint {
    $icon = Find-ShellButton @('Meetily KO')
    if ($icon) { return Get-ShellPoint $icon }
    Get-RegisteredIconPoint
}

function Get-ShellPoint($Element) {
    try {
        $point = $Element.GetClickablePoint()
    } catch {
        $rect = $Element.Current.BoundingRectangle
        if ($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0) {
            throw "The shell item '$($Element.Current.Name)' has no visible bounds."
        }
        $point = [Windows.Point]::new($rect.X + $rect.Width / 2, $rect.Y + $rect.Height / 2)
    }
    return $point
}

function Invoke-ShellClick($Point, [switch] $Right) {
    if (!$env:MEETILY_TEST_USER) {
        Invoke-WindowsShellInput ([int]$point.X) ([int]$point.Y) $shellProcessId $Right.IsPresent
        return
    }

    $click = @{
        script = $PSCommandPath
        x = [int]$point.X
        y = [int]$point.Y
        process = $shellProcessId
        right = $Right.IsPresent
    } | ConvertTo-Json -Compress
    $encodedClick = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($click))
    $command = @'
$click = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__CLICK__')) | ConvertFrom-Json
& $click.script -Mode ShellClick -ClickX $click.x -ClickY $click.y -ExpectedShellProcessId $click.process -RightClick:$click.right
'@
    $encodedCommand = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command.Replace('__CLICK__', $encodedClick)))
    $request = @{
        file = (Get-Command powershell.exe).Source
        arguments = @('-NoProfile', '-NonInteractive', '-EncodedCommand', $encodedCommand)
        env = @{}
    } | ConvertTo-Json -Compress
    $encodedRequest = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($request))
    & pwsh -NoProfile -NonInteractive -File "$PSScriptRoot/start-with-test-user.ps1" -Request $encodedRequest
    if ($LASTEXITCODE) { throw 'The standard user could not activate the Explorer tray item.' }
}

if ($Mode -eq 'Installer') {
    $window = Wait-ForUi {
        $desktop.FindAll($tree::Children, $all) | Where-Object {
            $_.Current.ClassName -eq '#32770' -and !$_.Current.IsOffscreen -and (Test-ApplicationWindow $_)
        } | Select-Object -First 1
    } 'Could not open the NSIS installer welcome screen.' 20
    [void]$native::SetForegroundWindow([IntPtr]$window.Current.NativeWindowHandle)
    $product = [Diagnostics.FileVersionInfo]::GetVersionInfo($exePath).ProductName
    $labels = @($window.FindAll($tree::Descendants, $all) | ForEach-Object { $_.Current.Name } |
        Where-Object { $_ -and $_.Trim() } | ForEach-Object {
            if ($product) { $_.Replace($product, 'Meetily KO') } else { $_ }
        } | Select-Object -Unique)
    if (!($labels -match '설치') -or !($labels -match '다음') -or !($labels -match '취소')) {
        throw 'The NSIS welcome screen is missing Korean installer text.'
    }
    Save-UiPicture $window
    ConvertTo-Json -InputObject $labels -Compress
    exit
}

[uint32]$shellProcessId = 0
[void]$native::GetWindowThreadProcessId($native::GetShellWindow(), [ref]$shellProcessId)
$shell = Get-Process -Id $shellProcessId
if ($shell.Path -ne (Join-Path $env:WINDIR 'explorer.exe')) {
    throw 'A trusted Windows Explorer desktop is required for the tray check.'
}
$originalCursor = [Windows.Forms.Cursor]::Position
try {
    $point = Find-IconPoint
    if (!$point) {
        $overflow = Find-ShellButton @('Show hidden icons', '숨겨진 아이콘 표시')
        if ($overflow) { Invoke-ShellClick (Get-ShellPoint $overflow) }
        $point = Wait-ForUi { Find-IconPoint } 'The visible Meetily tray icon is unavailable.'
    }
    Invoke-ShellClick $point -Right
    $popup = Wait-ForUi {
        $desktop.FindAll($tree::Children, $all) | Where-Object {
            $_.Current.ClassName -eq '#32768' -and !$_.Current.IsOffscreen -and (Test-ApplicationWindow $_)
        } | Select-Object -First 1
    } 'Could not open the installed application tray menu.'
    $handle = [IntPtr]$popup.Current.NativeWindowHandle
    $menu = $native::SendMessage($handle, 0x01E1, [IntPtr]::Zero, [IntPtr]::Zero)
    $labels = @(
        for ($index = 0; $index -lt $native::GetMenuItemCount($menu); $index++) {
            $text = [Text.StringBuilder]::new(512)
            if ($native::GetMenuString($menu, $index, $text, $text.Capacity, 0x400) -gt 0) { $text.ToString() }
        }
    )
    foreach ($label in 'Meetily KO 열기', '설정', '앱 종료') {
        if ($label -notin $labels) { throw "Missing required tray item: $label" }
    }
    Save-UiPicture $popup
    ConvertTo-Json -InputObject $labels -Compress
} finally {
    if ($popup) {
        if ($native::IsWindowVisible($handle)) {
            if (!$native::DismissMenu($handle, $popup.Current.ProcessId)) {
                throw 'Could not dismiss the installed application tray menu.'
            }
            [void](Wait-ForUi { !$native::IsWindowVisible($handle) } 'The installed tray menu remained open.')
        }
    }
    [Windows.Forms.Cursor]::Position = $originalCursor
}
