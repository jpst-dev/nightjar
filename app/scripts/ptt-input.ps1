# Injects keyboard and mouse input with SendInput for push-to-talk checks (harness only).
# The app ignores injected input unless it was started with NIGHTJAR_PTT_ALLOW_INJECTED=1.
#
#   pwsh app/scripts/ptt-input.ps1 -Hold F13 -Ms 1500 [-RepeatMs 33]   # hold a key: letter, digit, F1-F24 or 0xNN
#   pwsh app/scripts/ptt-input.ps1 -Hold x2 -Ms 800                    # hold a mouse button: x1 | x2 | middle | left
#   pwsh app/scripts/ptt-input.ps1 -Hold F13 -Down    (then -Up)       # only the press / only the release
#   pwsh app/scripts/ptt-input.ps1 -MoveSeconds 10 [-Tap F14]          # ~1000 mouse moves/s, tapping a key meanwhile
#   pwsh app/scripts/ptt-input.ps1 -Type "hello" -Foreground notepad   # type letters, digits and spaces
#
# This is real input for the PC: keys go to whatever window has the focus. Prefer F13-F24 (no app
# reacts to them); for anything else pass -Foreground <process name>, and nothing is sent unless
# that process owns the foreground window. Nothing is ever sent while a full-screen window (a
# game, a video) has the focus, unless -Foreground names its process: injected input is not for a
# game with anti-cheat, and it would land in the middle of the user's match.
# Mouse buttons are sent over a small window this script opens under the cursor, so no other
# window receives the click. Mouse moves are +1/-1 pixel: the pointer stays where it is.
# -RepeatMs resends the key-down like a held key does (SendInput has no auto-repeat).
# 64-bit PowerShell only (INPUT layout).
# Dot-sourced without arguments it sends nothing and gives the caller [PttInput] (Key, Button,
# Moves, Refusal, ...). The parameters below then exist, typed, in the caller's scope: a caller's
# own $hold, $ms, $down, $up, $tap or $type would silently become a string, an int or a switch.
param(
  [string]$Hold = '',
  [int]$Ms = 300,
  [int]$RepeatMs = 0,
  [switch]$Down,
  [switch]$Up,
  [int]$MoveSeconds = 0,
  [string]$Tap = '',
  [string]$Type = '',
  [string]$Foreground = ''
)
$ErrorActionPreference = 'Stop'
if ([IntPtr]::Size -ne 8) { throw 'run in 64-bit PowerShell' }

Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class PttInput {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct INPUT {
    [FieldOffset(0)] public uint type;
    [FieldOffset(8)] public MOUSEINPUT mi;
    [FieldOffset(8)] public KEYBDINPUT ki;
  }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int cbSize; public RECT rcMonitor, rcWork; public uint dwFlags; }
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT r);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr monitor, ref MONITORINFO mi);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateWindowExW(uint exStyle, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
  [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool PeekMessageW(out MSG m, IntPtr hwnd, uint min, uint max, uint remove);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref MSG m);

  static void Send(INPUT input) {
    if (SendInput(1, new[] { input }, Marshal.SizeOf(typeof(INPUT))) != 1)
      throw new InvalidOperationException("SendInput failed: " + Marshal.GetLastWin32Error());
  }

  public static void Key(ushort vk, bool down) {
    var i = new INPUT { type = 1 };
    i.ki.wVk = vk;
    i.ki.dwFlags = down ? 0u : 2u;                    // KEYEVENTF_KEYUP
    Send(i);
  }

  // What the system itself reports for the key: "down" right after an injected press means no
  // hook swallowed it.
  public static bool IsDown(ushort vk) { return GetAsyncKeyState(vk) < 0; }

  public static void Button(string name, bool down) {
    var i = new INPUT { type = 0 };
    switch (name) {
      case "left": i.mi.dwFlags = down ? 0x0002u : 0x0004u; break;
      case "middle": i.mi.dwFlags = down ? 0x0020u : 0x0040u; break;
      case "x1": i.mi.dwFlags = down ? 0x0080u : 0x0100u; i.mi.mouseData = 1; break;
      case "x2": i.mi.dwFlags = down ? 0x0080u : 0x0100u; i.mi.mouseData = 2; break;
      default: throw new ArgumentException(name);
    }
    Send(i);
  }

  // A small topmost window under the cursor that never takes the focus: it receives the injected
  // clicks instead of whatever is there. Its mouse messages are dropped, not dispatched.
  public static IntPtr OpenCatcher() {
    POINT p; GetCursorPos(out p);
    // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST, WS_POPUP | WS_VISIBLE
    IntPtr h = CreateWindowExW(0x08000000 | 0x00000080 | 0x00000008, "Button", "", 0x80000000 | 0x10000000,
      p.x - 40, p.y - 40, 80, 80, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    if (h == IntPtr.Zero) throw new InvalidOperationException("catcher window: " + Marshal.GetLastWin32Error());
    Pump();
    return h;
  }

  public static void CloseCatcher(IntPtr h) { Pump(); DestroyWindow(h); }

  public static void Pump() {
    MSG m;
    while (PeekMessageW(out m, IntPtr.Zero, 0, 0, 1)) {
      bool mouse = (m.message >= 0x00A0 && m.message <= 0x00AD) || (m.message >= 0x0200 && m.message <= 0x020E);
      if (!mouse) DispatchMessageW(ref m);
    }
  }

  public static string ForegroundProcess() {
    uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
  }

  // A foreground window that covers its whole monitor without being a maximized window or the
  // desktop: a full-screen or borderless game, a full-screen video.
  public static bool ForegroundIsFullScreen() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero || IsZoomed(h)) return false;
    var cls = new StringBuilder(64); GetClassNameW(h, cls, 64);
    if (cls.ToString() == "Progman" || cls.ToString() == "WorkerW") return false;
    RECT r; if (!GetWindowRect(h, out r)) return false;
    var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfoW(MonitorFromWindow(h, 2), ref mi)) return false;
    return r.left <= mi.rcMonitor.left && r.top <= mi.rcMonitor.top && r.right >= mi.rcMonitor.right && r.bottom >= mi.rcMonitor.bottom;
  }

  // Why nothing may be sent right now, or null. `only` = the process that must own the foreground.
  public static string Refusal(string only) {
    string now = ForegroundProcess();
    if (!string.IsNullOrEmpty(only))
      return string.Equals(now, only, StringComparison.OrdinalIgnoreCase) ? null
        : "the foreground window belongs to '" + now + "', not '" + only + "'";
    return ForegroundIsFullScreen() ? "a full-screen window ('" + now + "') has the focus" : null;
  }

  // Relative moves of +1/-1 pixel (the pointer stays put), `hz` per second; optionally taps a key
  // every 100 ms. Stops early if sending is no longer allowed. Returns the number of moves sent.
  public static int Moves(int seconds, int hz, ushort tapVk, string only) {
    var sw = Stopwatch.StartNew();
    int sent = 0; long taps = 0, checks = 0;
    while (sw.ElapsedMilliseconds < seconds * 1000L) {
      if (sw.ElapsedMilliseconds >= checks * 100) { checks++; if (Refusal(only) != null) break; }
      var i = new INPUT { type = 0 };
      i.mi.dx = sent % 2 == 0 ? 1 : -1; i.mi.dwFlags = 0x0001;   // MOUSEEVENTF_MOVE
      Send(i); sent++;
      if (tapVk != 0 && sw.ElapsedMilliseconds >= taps * 100) { Key(tapVk, taps % 2 == 0); taps++; }
      while (sw.ElapsedTicks < (long)sent * Stopwatch.Frequency / hz) Thread.SpinWait(20);
    }
    if (sent % 2 == 1) { var i = new INPUT { type = 0 }; i.mi.dx = -1; i.mi.dwFlags = 0x0001; Send(i); sent++; }
    if (tapVk != 0 && taps % 2 == 1) Key(tapVk, false);
    return sent;
  }
}
'@

function Resolve-Vk([string]$name) {
  if ($name -match '^0x[0-9a-fA-F]{1,2}$') { return [Convert]::ToUInt16($name, 16) }
  if ($name -match '^[Ff]([1-9]|1[0-9]|2[0-4])$') { return [uint16](0x70 + [int]$Matches[1] - 1) }
  if ($name -match '^[A-Za-z0-9]$') { return [uint16][char]$name.ToUpperInvariant() }
  throw "unknown key '$name' (letter, digit, F1-F24 or 0xNN)"
}
function Assert-MaySend {
  $why = [PttInput]::Refusal($Foreground)
  if ($why) { throw "nothing sent: $why" }
}
$buttons = 'x1', 'x2', 'middle', 'left'

# Only presses are refused: a release always goes out, or the key would stay down for the whole PC.
if ($Hold) {
  $press = -not $Up; $release = -not $Down
  if ($press) { Assert-MaySend }
  if ($buttons -contains $Hold) {
    $catcher = [PttInput]::OpenCatcher()
    try {
      if ($press) { [PttInput]::Button($Hold, $true) }
      if ($press -and $release) {
        $until = [Diagnostics.Stopwatch]::StartNew()
        while ($until.ElapsedMilliseconds -lt $Ms) { [PttInput]::Pump(); Start-Sleep -Milliseconds 15 }
      }
    } finally {
      if ($release) { [PttInput]::Button($Hold, $false); Start-Sleep -Milliseconds 50 }
      [PttInput]::CloseCatcher($catcher)
    }
    Write-Host "held $Hold (press=$press release=$release ms=$Ms)"
  } else {
    $vk = Resolve-Vk $Hold
    $seen = ''
    try {
      if ($press) { [PttInput]::Key($vk, $true); $seen = " system sees it down=$([PttInput]::IsDown($vk))" }
      if ($press -and $release) {
        $until = [Diagnostics.Stopwatch]::StartNew()
        while ($until.ElapsedMilliseconds -lt $Ms) {
          if ($RepeatMs -le 0) { Start-Sleep -Milliseconds 15; continue }
          Start-Sleep -Milliseconds $RepeatMs
          if (-not [PttInput]::Refusal($Foreground)) { [PttInput]::Key($vk, $true) }
        }
      }
    } finally {
      if ($release) { [PttInput]::Key($vk, $false) }
    }
    Write-Host "held $Hold (press=$press release=$release ms=$Ms)$seen"
  }
}

if ($Type) {
  foreach ($c in $Type.ToCharArray()) {
    Assert-MaySend
    $vk = if ($c -eq ' ') { [uint16]0x20 } else { Resolve-Vk ([string]$c) }
    try { [PttInput]::Key($vk, $true); Start-Sleep -Milliseconds 20 } finally { [PttInput]::Key($vk, $false) }
    Start-Sleep -Milliseconds 30
  }
  Write-Host "typed $($Type.Length) keys"
}

if ($MoveSeconds -gt 0) {
  Assert-MaySend
  $tapVk = if ($Tap) { Resolve-Vk $Tap } else { [uint16]0 }
  $sent = [PttInput]::Moves($MoveSeconds, 1000, $tapVk, $Foreground)
  Write-Host "sent $sent mouse moves in up to $MoveSeconds s"
}
