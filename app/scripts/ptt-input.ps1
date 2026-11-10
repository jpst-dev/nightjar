# Injects keyboard and mouse input with SendInput for push-to-talk checks (harness only).
# The app ignores injected input unless it was started with NIGHTJAR_PTT_ALLOW_INJECTED=1.
#
#   pwsh app/scripts/ptt-input.ps1 -Foreground patio -UserConfirmedNoGame -Hold F13 -Ms 1500 [-RepeatMs 33]
#   pwsh app/scripts/ptt-input.ps1 -Foreground patio -UserConfirmedNoGame -Hold x2 -Ms 800   # x1 | x2 | middle | left
#   pwsh app/scripts/ptt-input.ps1 -Foreground patio -UserConfirmedNoGame -Hold F13 -Down    # (then -Up)
#   pwsh app/scripts/ptt-input.ps1 -Foreground patio -UserConfirmedNoGame -MoveSeconds 10 [-Tap F14]
#   pwsh app/scripts/ptt-input.ps1 -Foreground notepad -UserConfirmedNoGame -Type "hello"
#
# This is real input for the PC, so the script REFUSES BY DEFAULT. Every SendInput it makes (press,
# release, key repeat, typed key, mouse move, tap) first passes all four checks below, made again
# right before that call, not only at the start:
#   1. -UserConfirmedNoGame was passed. Pass it ONLY after the user confirmed in chat, right before
#      this run, that no game is open. A confirmation is for one run; it never carries over.
#   2. -Foreground is one of $AllowedForeground (patio, notepad), and that process owns the
#      foreground window right now (GetForegroundWindow + GetWindowThreadProcessId). There is no
#      "any window" mode: a game in a maximized or borderless window is still a game. While
#      share-clients.ps1's pid file exists, a 'patio' in front must also be a process it started
#      (or a descendant of one): Nightjar is single instance, so another 'patio' is the user's own
#      (quit the installed Nightjar from the tray, Sair, before a harness run). The foreground is
#      read last, after checks 3 and 4, right before the SendInput call.
#   3. No process and no running service named in $AntiCheat exists (case-insensitive). A service
#      that cannot be queried counts as running. The scan is fresh before every key and button
#      event; during -MoveSeconds a mouse move may use a scan up to 100 ms old.
#   4. The user left keyboard and mouse alone for 2 s (GetLastInputInfo). Windows counts our own
#      SendInput there too, so a last-input time from our first send to 50 ms after our latest one
#      is taken to be ours: the user's input inside that window (e.g. during the 1000 moves/s of
#      -MoveSeconds or the repeats of -RepeatMs) is not seen.
# The first check that fails writes one line to stderr and the script exits with code 2 without
# pressing anything more. One exception, on purpose: releasing a key or button THIS run pressed
# always goes out, without the checks (a release never hurts; a key left down does). So a -Hold
# ends with its release even if the user touched the keyboard or mouse meanwhile, and a refusal
# or an error releases what this run still holds. A separate -Up run did not press its key, so its
# release is checked like any send.
# Prefer F13-F24 (no app reacts to them); -Down (a key left down on purpose) takes only F13-F24.
# Mouse buttons are sent over a small window this script
# opens under the cursor, so no other window receives the click. Mouse moves are +1/-1 pixel: the
# pointer stays where it is. -RepeatMs resends the key-down like a held key does (SendInput has no
# auto-repeat). 64-bit PowerShell only (INPUT layout).
# Dot-sourced without arguments it sends nothing and gives the caller [PttInput] (Key, Button,
# Moves, Refusal, ...), which refuses until [PttInput]::Configure is called with the same four
# conditions. The parameters below then exist, typed, in the caller's scope: a caller's own $hold,
# $ms, $down, $up, $tap or $type would silently become a string, an int or a switch.
param(
  [string]$Hold = '',
  [int]$Ms = 300,
  [int]$RepeatMs = 0,
  [switch]$Down,
  [switch]$Up,
  [int]$MoveSeconds = 0,
  [string]$Tap = '',
  [string]$Type = '',
  [string]$Foreground = '',
  [switch]$UserConfirmedNoGame
)
$ErrorActionPreference = 'Stop'
if ([IntPtr]::Size -ne 8) { throw 'run in 64-bit PowerShell' }

# The only processes that may own the foreground window while input is sent.
$AllowedForeground = @('patio', 'notepad')
# Anti-cheat and game-protection processes and services: while any of them exists, nothing is sent.
$AntiCheat = @(
  'EasyAntiCheat', 'EasyAntiCheat_EOS', 'BEService', 'BEDaisy', 'vgc', 'vgk',
  'EAAntiCheat.GameService', 'EAAntiCheat', 'EAAntiCheatService', 'EAAntiCheat.GameServiceLauncher',
  'EAAntiCheat.Installer', 'javelin', 'FACEIT', 'faceitservice',
  'PnkBstrA', 'PnkBstrB', 'bf6', 'bf2042'
)

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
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
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize, dwTime; }
  [StructLayout(LayoutKind.Sequential)] struct SERVICE_STATUS { public uint dwServiceType, dwCurrentState, dwControlsAccepted, dwWin32ExitCode, dwServiceSpecificExitCode, dwCheckPoint, dwWaitHint; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateWindowExW(uint exStyle, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
  [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool PeekMessageW(out MSG m, IntPtr hwnd, uint min, uint max, uint remove);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref MSG m);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref uint size);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr OpenSCManagerW(string machine, string database, uint access);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr OpenServiceW(IntPtr manager, string name, uint access);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool QueryServiceStatus(IntPtr service, out SERVICE_STATUS status);
  [DllImport("advapi32.dll")] static extern bool CloseServiceHandle(IntPtr h);

  // Thrown instead of sending: one of the four checks failed.
  public sealed class Refused : Exception { public Refused(string why) : base(why) { } }

  static string only = "";
  static string[] allowed = new string[0];
  static string[] antiCheat = new string[0];
  static bool confirmed;

  // The four conditions of the script header; until this is called every send is refused.
  public static void Configure(string foreground, string[] allowedForeground, string[] antiCheatNames, bool userConfirmedNoGame) {
    only = foreground ?? "";
    allowed = allowedForeground ?? new string[0];
    antiCheat = antiCheatNames ?? new string[0];
    confirmed = userConfirmedNoGame;
  }

  static bool Listed(string[] names, string name) {
    foreach (string n in names) if (string.Equals(n, name, StringComparison.OrdinalIgnoreCase)) return true;
    return false;
  }

  // The processes the harness started (share-clients.ps1's pid file); null = no pid file, no pid
  // restriction. Set, a 'patio' in front must be one of them or their descendant: Nightjar is
  // single instance, so a 'patio' outside them is the user's own (e.g. the installed Nightjar).
  static uint[] harnessPids;
  public static void RestrictPatioTo(uint[] pids) { harnessPids = pids ?? new uint[0]; }

  // Why nothing may be sent right now, or null. `freshScan` = scan for anti-cheat now instead of
  // using a scan up to 100 ms old. The foreground is read last, so it is the latest check before
  // SendInput (the anti-cheat scan can take a while).
  public static string Refusal(bool freshScan) {
    if (!confirmed) return "-UserConfirmedNoGame was not passed (only after the user confirmed in chat, right before this run, that no game is open)";
    if (!Listed(allowed, only)) return "-Foreground must be one of: " + string.Join(", ", allowed) + " (got '" + only + "')";
    string guard = AntiCheatPresent(freshScan);
    if (guard != null) return "anti-cheat or game protection present: " + guard;
    int idle = UserIdleMs();
    if (idle < 2000) return "the user used the keyboard or mouse " + idle + " ms ago (2000 ms of idle needed)";
    uint pid;
    string now = ForegroundProcess(out pid);
    if (!string.Equals(now, only, StringComparison.OrdinalIgnoreCase)) return "the foreground window belongs to '" + now + "', not '" + only + "'";
    if (harnessPids != null && string.Equals(now, "patio", StringComparison.OrdinalIgnoreCase) && !FromHarness(pid))
      return "the 'patio' in front (pid " + pid + ") was not started by the harness (pid file): quit the installed Nightjar from the tray (Sair)";
    return null;
  }

  // Whether `pid` is a recorded harness process or descends from one (tauri dev: cmd -> npm ->
  // cargo -> patio). The answer for the last pid asked is kept, so -MoveSeconds does not take a
  // process snapshot per move.
  static uint fromHarnessPid;
  static bool fromHarnessOk;
  static bool FromHarness(uint pid) {
    if (pid == 0) return false;
    if (pid == fromHarnessPid) return fromHarnessOk;
    Dictionary<uint, uint> parents = ParentPids();
    bool ok = false;
    uint p = pid;
    for (int depth = 0; depth < 64 && p != 0; depth++) {
      if (Array.IndexOf(harnessPids, p) >= 0) { ok = true; break; }
      uint parent;
      if (!parents.TryGetValue(p, out parent) || parent == p) break;
      p = parent;
    }
    fromHarnessPid = pid; fromHarnessOk = ok;
    return ok;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PROCESSENTRY32W {
    public uint dwSize, cntUsage, th32ProcessID; public IntPtr th32DefaultHeapID;
    public uint th32ModuleID, cntThreads, th32ParentProcessID; public int pcPriClassBase; public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snap, ref PROCESSENTRY32W e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snap, ref PROCESSENTRY32W e);

  // pid -> parent pid of every process now (empty if the snapshot fails: nothing then matches).
  static Dictionary<uint, uint> ParentPids() {
    var map = new Dictionary<uint, uint>();
    IntPtr snap = CreateToolhelp32Snapshot(0x00000002, 0);             // TH32CS_SNAPPROCESS
    if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return map;
    try {
      var e = new PROCESSENTRY32W { dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W)) };
      for (bool more = Process32FirstW(snap, ref e); more; more = Process32NextW(snap, ref e))
        map[e.th32ProcessID] = e.th32ParentProcessID;
    } finally { CloseHandle(snap); }
    return map;
  }

  public static void Check() {
    string why = Refusal(true);
    if (why != null) throw new Refused(why);
  }

  // The only SendInput call of this script. `releasingOwn` = the release of something this run
  // pressed: it skips the checks (see the header).
  static bool sentAny;
  static int firstOwnTick, ownUntilTick;
  static void Send(INPUT input, bool freshScan, bool releasingOwn = false) {
    if (!releasingOwn) {
      string why = Refusal(freshScan);
      if (why != null) throw new Refused(why);
    }
    int before = Environment.TickCount;
    if (SendInput(1, new[] { input }, Marshal.SizeOf(typeof(INPUT))) != 1)
      throw new InvalidOperationException("SendInput failed: " + Marshal.GetLastWin32Error());
    if (!sentAny) { firstOwnTick = before; sentAny = true; }
    ownUntilTick = unchecked(Environment.TickCount + 50);
  }

  // How long the user has left keyboard and mouse alone. GetLastInputInfo also counts our own
  // SendInput, so a last-input time between our first send and 50 ms after our latest one is
  // taken to be ours (see the script header for what that cannot see).
  static int userInputTick;
  static int UserIdleMs() {
    var li = new LASTINPUTINFO(); li.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref li)) return 0;
    int last = unchecked((int)li.dwTime);
    bool ours = sentAny && unchecked(last - firstOwnTick) >= 0 && unchecked(last - ownUntilTick) <= 0;
    if (!ours) userInputTick = last;
    return Math.Max(0, unchecked(Environment.TickCount - userInputTick));
  }

  // A listed process, or a listed service that is not stopped (or cannot be queried).
  static long scanAt;
  static bool scanned;
  static string scanResult;
  static string AntiCheatPresent(bool fresh) {
    long now = Stopwatch.GetTimestamp();
    if (fresh || !scanned || now - scanAt > Stopwatch.Frequency / 10) { scanResult = ScanAntiCheat(); scanAt = now; scanned = true; }
    return scanResult;
  }

  // Launchers and helpers of the big anti-cheats come and go under new names: any process of
  // these families counts, not only the exact names in the list (e.g. Battlefield 6 starts
  // EAAntiCheat.GameServiceLauncher before the service process appears).
  static readonly string[] antiCheatFamilies = { "EAAntiCheat", "EasyAntiCheat", "BattlEye" };
  static bool AntiCheatFamily(string name) {
    foreach (string f in antiCheatFamilies) if (name.StartsWith(f, StringComparison.OrdinalIgnoreCase)) return true;
    return false;
  }

  static string ScanAntiCheat() {
    string found = null;
    foreach (Process p in Process.GetProcesses()) {
      using (p) {
        string name = "";
        try { name = p.ProcessName; } catch { }
        if (found == null && (Listed(antiCheat, name) || AntiCheatFamily(name))) found = "process " + name;
      }
    }
    if (found != null) return found;
    IntPtr scm = OpenSCManagerW(null, null, 0x0001);                  // SC_MANAGER_CONNECT
    if (scm == IntPtr.Zero) return "the service list cannot be read (error " + Marshal.GetLastWin32Error() + ")";
    try {
      foreach (string name in antiCheat) {
        IntPtr s = OpenServiceW(scm, name, 0x0004);                   // SERVICE_QUERY_STATUS
        if (s == IntPtr.Zero) {
          int err = Marshal.GetLastWin32Error();
          if (err == 1060) continue;                                  // ERROR_SERVICE_DOES_NOT_EXIST
          return "service " + name + " (cannot be queried, error " + err + ")";
        }
        try {
          SERVICE_STATUS st;
          if (!QueryServiceStatus(s, out st)) return "service " + name + " (status cannot be read)";
          if (st.dwCurrentState != 1) return "service " + name + " (state " + st.dwCurrentState + ")";   // 1 = SERVICE_STOPPED
        } finally { CloseServiceHandle(s); }
      }
    } finally { CloseServiceHandle(scm); }
    return null;
  }

  // What we pressed and did not release yet, for the refusal line.
  static readonly List<string> held = new List<string>();
  public static string StillDown() { return string.Join(", ", held); }

  public static void Key(ushort vk, bool down) {
    var i = new INPUT { type = 1 };
    i.ki.wVk = vk;
    i.ki.dwFlags = down ? 0u : 2u;                    // KEYEVENTF_KEYUP
    string name = "0x" + vk.ToString("X2");
    Send(i, true, !down && held.Contains(name));
    if (down) { if (!held.Contains(name)) held.Add(name); } else held.Remove(name);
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
    Send(i, true, !down && held.Contains(name));
    if (down) { if (!held.Contains(name)) held.Add(name); } else held.Remove(name);
  }

  // After a refusal, an error or Ctrl+C: releases what this run still holds (releases of its own
  // presses skip the checks). Returns what stays down.
  public static string ReleaseHeld() {
    foreach (string name in held.ToArray()) {
      try {
        if (name.StartsWith("0x")) Key(Convert.ToUInt16(name.Substring(2), 16), false); else Button(name, false);
      } catch (Exception) { }
    }
    return StillDown();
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

  // Name (without .exe) of the process that owns the foreground window; "" if unknown.
  public static string ForegroundProcess() { uint pid; return ForegroundProcess(out pid); }

  // The same, with that process's id (0 if unknown), from one read of the foreground window.
  public static string ForegroundProcess(out uint pid) {
    pid = 0;
    IntPtr w = GetForegroundWindow();
    if (w == IntPtr.Zero) return "";
    if (GetWindowThreadProcessId(w, out pid) == 0 || pid == 0) return "";
    IntPtr h = OpenProcess(0x1000, false, pid);                       // PROCESS_QUERY_LIMITED_INFORMATION
    if (h == IntPtr.Zero) return "";
    try {
      var path = new StringBuilder(1024); uint size = (uint)path.Capacity;
      return QueryFullProcessImageNameW(h, 0, path, ref size) ? Path.GetFileNameWithoutExtension(path.ToString()) : "";
    } finally { CloseHandle(h); }
  }

  static void Move(int dx) {
    var i = new INPUT { type = 0 };
    i.mi.dx = dx; i.mi.dwFlags = 0x0001;                              // MOUSEEVENTF_MOVE
    Send(i, false);
  }

  // Relative moves of +1/-1 pixel (the pointer stays put), `hz` per second; optionally taps a key
  // every 100 ms. Every move and tap is checked; a refusal ends it. Returns the number of moves sent.
  public static int Moves(int seconds, int hz, ushort tapVk) {
    var sw = Stopwatch.StartNew();
    int sent = 0; long taps = 0;
    while (sw.ElapsedMilliseconds < seconds * 1000L) {
      Move(sent % 2 == 0 ? 1 : -1); sent++;
      if (tapVk != 0 && sw.ElapsedMilliseconds >= taps * 100) { Key(tapVk, taps % 2 == 0); taps++; }
      while (sw.ElapsedTicks < (long)sent * Stopwatch.Frequency / hz) Thread.SpinWait(20);
    }
    if (sent % 2 == 1) { Move(-1); sent++; }
    if (tapVk != 0 && taps % 2 == 1) Key(tapVk, false);
    return sent;
  }
}
'@

[PttInput]::Configure($Foreground, [string[]]$AllowedForeground, [string[]]$AntiCheat, $UserConfirmedNoGame.IsPresent)
# While share-clients.ps1 has a harness running, a 'patio' in front must be one it started (or a
# descendant, for tauri dev): any other is the user's own Nightjar. An unreadable pid file allows none.
$harnessPidFile = Join-Path $env:TEMP 'patio-share-harness\pids.json'
if (Test-Path $harnessPidFile) {
  $harnessPids = [uint32[]]@()
  try {
    $harnessPids = [uint32[]]@((Get-Content $harnessPidFile -Raw | ConvertFrom-Json) | ForEach-Object { $_.pid })
  } catch {
    [Console]::Error.WriteLine("ptt-input: cannot read $harnessPidFile ($_): no 'patio' window is allowed")
  }
  [PttInput]::RestrictPatioTo($harnessPids)
}

function Resolve-Vk([string]$name) {
  if ($name -match '^0x[0-9a-fA-F]{1,2}$') { return [Convert]::ToUInt16($name, 16) }
  if ($name -match '^[Ff]([1-9]|1[0-9]|2[0-4])$') { return [uint16](0x70 + [int]$Matches[1] - 1) }
  if ($name -match '^[A-Za-z0-9]$') { return [uint16][char]$name.ToUpperInvariant() }
  throw "unknown key '$name' (letter, digit, F1-F24 or 0xNN)"
}
# The refusal message inside a PowerShell error record, or $null for any other error.
function Get-Refusal($record) {
  for ($e = $record.Exception; $e; $e = $e.InnerException) {
    if ($e -is [PttInput+Refused]) { return $e.Message }
  }
  return $null
}
$buttons = 'x1', 'x2', 'middle', 'left'

# Nothing asked for (e.g. dot-sourced without arguments): nothing checked, nothing sent.
if (-not ($Hold -or $Type -or $MoveSeconds -gt 0)) { return }
# -Down leaves its key down on purpose: only keys no app reacts to.
if ($Down -and $Hold) {
  $downVk = if ($buttons -contains $Hold) { 0 } else { Resolve-Vk $Hold }
  if ($downVk -lt 0x7C -or $downVk -gt 0x87) { throw "-Down is only for F13-F24 (got '$Hold')" }
}

$refused = $null
$completed = $false
try {
  [PttInput]::Check()
  if ($Hold) {
    $press = -not $Up; $release = -not $Down
    if ($buttons -contains $Hold) {
      $catcher = [PttInput]::OpenCatcher()
      try {
        if ($press) { [PttInput]::Button($Hold, $true) }
        if ($press -and $release) {
          $until = [Diagnostics.Stopwatch]::StartNew()
          while ($until.ElapsedMilliseconds -lt $Ms) { [PttInput]::Pump(); Start-Sleep -Milliseconds 15 }
        }
        if ($release) { [PttInput]::Button($Hold, $false); Start-Sleep -Milliseconds 50 }
      } finally {
        [PttInput]::CloseCatcher($catcher)
      }
      Write-Host "held $Hold (press=$press release=$release ms=$Ms)"
    } else {
      $vk = Resolve-Vk $Hold
      $seen = ''
      if ($press) { [PttInput]::Key($vk, $true); $seen = " system sees it down=$([PttInput]::IsDown($vk))" }
      if ($press -and $release) {
        $until = [Diagnostics.Stopwatch]::StartNew()
        while ($until.ElapsedMilliseconds -lt $Ms) {
          if ($RepeatMs -le 0) { Start-Sleep -Milliseconds 15; continue }
          Start-Sleep -Milliseconds $RepeatMs
          [PttInput]::Key($vk, $true)
        }
      }
      if ($release) { [PttInput]::Key($vk, $false) }
      Write-Host "held $Hold (press=$press release=$release ms=$Ms)$seen"
    }
  }

  if ($Type) {
    foreach ($c in $Type.ToCharArray()) {
      $vk = if ($c -eq ' ') { [uint16]0x20 } else { Resolve-Vk ([string]$c) }
      [PttInput]::Key($vk, $true); Start-Sleep -Milliseconds 20
      [PttInput]::Key($vk, $false); Start-Sleep -Milliseconds 30
    }
    Write-Host "typed $($Type.Length) keys"
  }

  if ($MoveSeconds -gt 0) {
    $tapVk = if ($Tap) { Resolve-Vk $Tap } else { [uint16]0 }
    $sent = [PttInput]::Moves($MoveSeconds, 1000, $tapVk)
    Write-Host "sent $sent mouse moves in up to $MoveSeconds s"
  }
  $completed = $true
} catch {
  $refused = Get-Refusal $_
  if (-not $refused) { throw }
} finally {
  # A refusal, another error or Ctrl+C: release what this run still holds (its own releases skip
  # the checks; -Down on its own leaves its key down on purpose, so not after a run that completed).
  if (-not $completed -and -not $refused) {
    $left = [PttInput]::ReleaseHeld()
    if ($left) { [Console]::Error.WriteLine("ptt-input: still down after an error: $left") }
  }
}
if ($refused) {
  $left = [PttInput]::ReleaseHeld()
  $note = if ($left) { " (still down: $left; release with -Hold <it> -Up once the checks pass)" } else { '' }
  [Console]::Error.WriteLine("ptt-input: refused, nothing more pressed: $refused$note")
  exit 2
}
