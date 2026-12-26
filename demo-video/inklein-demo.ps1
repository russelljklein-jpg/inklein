# INKLEIN demo video: moves the real mouse through the demo in the Chrome window that is already open.
# Everything it does is listed in steps.json. It finds things by their names on the page, not by position.
param([switch]$Auto, [switch]$Film, [switch]$Practice, [double]$Speed = 1.0, [int]$From = 1, [int]$To = 99)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
# Show any error in a window, because the program's own console is hidden.
trap {
  if (-not $Auto) { try { Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show("Something went wrong. Take a picture of this and send it to Claude.`n`n" + $_ + "`n" + $_.InvocationInfo.PositionMessage, 'INKLEIN demo') } catch { } }
  Write-Host $_; exit 1
}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public class DemoStop : Exception { public DemoStop() : base("Stopped") {} }
public class DemoSkip : Exception { public DemoSkip() : base("Skipped") {} }
public static class Demo {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public int data; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
  public static double Speed = 1.0;
  // When this is set, only a window of that Chrome counts (the separate one used for filming).
  public static uint OnlyPid = 0;
  public static void Init() { timeBeginPeriod(1); try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { } }

  // The Chrome window that is in front of the other Chrome windows.
  public static IntPtr Chrome() {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      StringBuilder c = new StringBuilder(64); GetClassName(h, c, 64);
      if (c.ToString() != "Chrome_WidgetWin_1" || Title(h).Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (OnlyPid != 0 && pid != OnlyPid) return true;
      try { if (!Process.GetProcessById((int)pid).ProcessName.Equals("chrome", StringComparison.OrdinalIgnoreCase)) return true; } catch { return true; }
      RECT r; GetWindowRect(h, out r); if (r.R - r.L < 500) return true;
      found = h; return false;
    }, IntPtr.Zero);
    return found;
  }
  public static string Title(IntPtr h) { StringBuilder s = new StringBuilder(400); GetWindowText(h, s, 400); return s.ToString(); }
  public static RECT Rect(IntPtr h) { RECT r; GetWindowRect(h, out r); return r; }
  public static void Front(IntPtr h) { Key(0x12, true); Key(0x12, false); SetForegroundWindow(h); Thread.Sleep(200); }

  static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
  static bool Combo(int vk) { return Down(0x11) && Down(0x12) && Down(vk); }
  static void Release(int vk) { while (Down(vk) || Down(0x11) || Down(0x12)) Thread.Sleep(15); }
  // Ctrl+Alt+S stops, Ctrl+Alt+P pauses and resumes, Ctrl+Alt+N skips the current step.
  public static void Check() {
    if (Combo(0x53)) { Release(0x53); throw new DemoStop(); }
    if (Combo(0x4E)) { Release(0x4E); throw new DemoSkip(); }
    if (Combo(0x50)) {
      Release(0x50);
      while (!Combo(0x50)) { if (Combo(0x53)) { Release(0x53); throw new DemoStop(); } Thread.Sleep(20); }
      Release(0x50);
    }
  }
  public static void Wait(double ms) { Stopwatch w = Stopwatch.StartNew(); while (w.ElapsedMilliseconds < ms) { Check(); Thread.Sleep(15); } }

  // Move like a hand: a slight curve, quick in the middle, slow at both ends.
  public static void Move(double x, double y) {
    POINT p; GetCursorPos(out p);
    double dx = x - p.X, dy = y - p.Y, d = Math.Sqrt(dx * dx + dy * dy);
    if (d < 2) return;
    double ms = Math.Min(1050, 320 + 130 * Math.Log(1 + d / 40.0, 2)) / Speed;
    double bend = Math.Min(46, d * 0.07) * (dx >= 0 ? -1 : 1), nx = -dy / d, ny = dx / d;
    Stopwatch w = Stopwatch.StartNew();
    while (true) {
      double t = Math.Min(1, w.Elapsed.TotalMilliseconds / ms);
      double e = t * t * t * (10 - 15 * t + 6 * t * t), b = Math.Sin(Math.PI * e) * bend;
      SetCursorPos((int)Math.Round(p.X + dx * e + nx * b), (int)Math.Round(p.Y + dy * e + ny * b));
      if (t >= 1) break;
      Check(); Thread.Sleep(5);
    }
  }
  static void Mouse(uint flags, int data) {
    INPUT[] i = new INPUT[1]; i[0].type = 0; i[0].u.mi.flags = flags; i[0].u.mi.data = data;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void Click() { Thread.Sleep((int)(170 / Speed)); Mouse(0x0002, 0); Thread.Sleep(70); Mouse(0x0004, 0); }
  // Positive goes down the page.
  public static void Scroll(double px) {
    int left = (int)Math.Abs(px), sign = px > 0 ? -1 : 1;
    while (left > 0) { int n = Math.Min(30, left); Mouse(0x0800, sign * n); left -= n; Check(); Thread.Sleep((int)(14 / Speed)); }
    Wait(350);
  }
  static void Send(ushort vk, ushort scan, uint flags) {
    INPUT[] i = new INPUT[1]; i[0].type = 1; i[0].u.ki.vk = vk; i[0].u.ki.scan = scan; i[0].u.ki.flags = flags;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  static void Key(int vk, bool down) {
    bool ext = vk == 0x24 || vk == 0x23 || vk == 0x27 || vk == 0x25;
    Send((ushort)vk, 0, (down ? 0u : 2u) | (ext ? 1u : 0u));
  }
  public static void Keys(string combo) {
    List<int> vks = new List<int>();
    foreach (string k in combo.ToLower().Split('+')) {
      switch (k) {
        case "ctrl": vks.Add(0x11); break; case "shift": vks.Add(0x10); break; case "tab": vks.Add(0x09); break;
        case "enter": vks.Add(0x0D); break; case "esc": vks.Add(0x1B); break; case "home": vks.Add(0x24); break;
        case "end": vks.Add(0x23); break; case "right": vks.Add(0x27); break; default: vks.Add((int)char.ToUpper(k[0])); break;
      }
    }
    foreach (int v in vks) { Key(v, true); Thread.Sleep(12); }
    vks.Reverse();
    foreach (int v in vks) { Key(v, false); Thread.Sleep(8); }
  }
  public static void Rights(int n, bool shift) {
    if (shift) Key(0x10, true);
    for (int i = 0; i < n; i++) { Key(0x27, true); Key(0x27, false); if (i % 4 == 0) Thread.Sleep(1); }
    if (shift) Key(0x10, false);
  }
  public static void Type(string s, int ms) {
    foreach (char c in s) { Send(0, c, 4); Send(0, c, 6); Check(); Thread.Sleep((int)(ms / Speed)); }
  }
}
'@
[Demo]::Init()
$A = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$ROLES = @{ spin = $CT::Spinner; button = @($CT::Button); link = @($CT::Hyperlink); checkbox = @($CT::CheckBox); edit = @($CT::Edit); menuitem = @($CT::MenuItem, $CT::Button); item = @($CT::ListItem, $CT::DataItem); slider = @($CT::Slider) }
$script:log = New-Object System.Collections.ArrayList
$script:says = New-Object System.Collections.ArrayList
$script:cuts = New-Object System.Collections.ArrayList
$script:chaps = New-Object System.Collections.ArrayList
$script:clock = $null
$script:sayUntil = 0

function Now { if ($script:clock) { $script:clock.Elapsed.TotalSeconds } else { 0 } }
function Stamp([double]$s) { $t = [TimeSpan]::FromSeconds($s); '{0}:{1:00}' -f [int][Math]::Floor($t.TotalMinutes), $t.Seconds }
function Note([string]$m) { $l = (Stamp (Now)) + '  ' + $m; [void]$script:log.Add($l); if ($Auto) { Write-Host $l }; try { [IO.File]::AppendAllText((Join-Path $here 'progress.txt'), $l + "`r`n") } catch { } }

# Every element on the page that matches a step, top to bottom as the page lists them.
function Matches($s) {
  $cr = New-Object System.Windows.Automation.CacheRequest
  foreach ($p in $A::NameProperty, $A::BoundingRectangleProperty, $A::IsEnabledProperty, [System.Windows.Automation.ValuePattern]::ValueProperty) { $cr.Add($p) }
  $cr.TreeFilter = [System.Windows.Automation.Automation]::RawViewCondition
  $cond = [System.Windows.Automation.Condition]::TrueCondition
  if ($s.role -and $s.role -ne 'any') {
    $cs = @($ROLES[$s.role] | ForEach-Object { New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $_) })
    if ($cs.Count -eq 1) { $cond = $cs[0] } else { $cond = New-Object System.Windows.Automation.OrCondition([System.Windows.Automation.Condition[]]$cs) }
  }
  $act = $cr.Activate()
  try { $all = $A::FromHandle($script:win).FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond) } catch { return } finally { $act.Dispose() }
  foreach ($e in $all) {
    $c = $e.Cached
    $n = ([string]$c.Name) -replace [string][char]0x2019, "'"
    if ($s.name -and $n -notmatch $s.name) { continue }
    if ($s.url -and ([string]$e.GetCachedPropertyValue([System.Windows.Automation.ValuePattern]::ValueProperty)) -notmatch $s.url) { continue }
    if ($s.enabled -and -not $c.IsEnabled) { continue }
    $r = $c.BoundingRectangle
    if ($r.IsEmpty -or $r.Width -lt 2 -or $r.Height -lt 2) { continue }
    # Skip Chrome's own tabs and address bar.
    if (-not $s.chrome -and $r.Top -lt ([Demo]::Rect($script:win).T + 60)) { continue }
    [pscustomobject]@{ Name = $n; X = $r.X; Y = $r.Y; W = $r.Width; H = $r.Height; El = $e }
  }
}
function Pick($s) {
  $m = @(Matches $s)
  if (-not $m.Count) { return $null }
  if ($s.last) { return $m[$m.Count - 1] }
  $i = 0; if ($s.nth) { $i = [int]$s.nth }
  if ($i -ge $m.Count) { return $null }
  $m[$i]
}
# Wait for something to show up. After the time is up: skip it if it's optional, otherwise beep and keep waiting for you.
function Await($s) {
  $limit = 25; if ($s.timeout) { $limit = [double]$s.timeout }
  $t0 = Now; $beeped = $false
  while ($true) {
    [Demo]::Check()
    $r = Pick $s
    if ($r) { if ((Now) - $t0 -gt 6) { [void]$script:cuts.Add(@($t0, (Now), $s.you)) }; return $r }
    if ((Now) - $t0 -gt $limit) {
      if ($s.optional) { return $null }
      if ($Auto) { throw "Not found: $($s.op) $($s.name) $($s.url)" }
      if (-not $beeped) { [System.Media.SystemSounds]::Exclamation.Play(); Note "Couldn't find: $($s.name)$($s.url). Do this step by hand, then press Ctrl+Alt+N."; $beeped = $true }
    }
    [Demo]::Wait(200)
  }
}
# Wait until it stops moving, so a click never lands on a page that is still sliding in.
function Settle($s, $r) {
  for ($i = 0; $i -lt 12; $i++) {
    [Demo]::Wait(110); $q = Pick $s
    if (-not $q) { continue }
    if ([Math]::Abs($q.X - $r.X) + [Math]::Abs($q.Y - $r.Y) -lt 2) { return $q }
    $r = $q
  }
  $r
}
function Reveal($s, $r) {
  $r = Settle $s $r
  if ($s.fixed) { return $r }
  $w = [Demo]::Rect($script:win); $h = $w.B - $w.T
  for ($i = 0; $i -lt 14; $i++) {
    $y = $r.Y + [Math]::Min($r.H, 200) / 2
    if ($y -gt ($w.T + 190) -and $y -lt ($w.B - 150)) { break }
    $by = [Math]::Max(-700, [Math]::Min(700, $y - ($w.T + $h * 0.45)))
    # Scroll with the pointer over the same column as the thing, so a side panel scrolls instead of the page behind it.
    if ($i -eq 0) { [Demo]::Move([Math]::Max($w.L + 60, [Math]::Min($w.R - 60, $r.X + $r.W / 2)), $w.T + $h * 0.55) }
    [Demo]::Scroll($by)
    $q = Settle $s $r
    if ([Math]::Abs($q.Y - $r.Y) -lt 3) { $r = $q; break }
    $r = $q
  }
  $r
}
function Go($r) {
  $x = $r.X + $r.W / 2
  if ($r.W -gt 420) { $x = $r.X + [Math]::Min(210, $r.W * 0.3) }
  [Demo]::Move($x, $r.Y + [Math]::Min($r.H, 200) * 0.55)
}
function Say([string]$text) {
  # Leave enough time to read the last line aloud before starting the next one.
  while ((Now) -lt $script:sayUntil) { [Demo]::Wait(60) }
  $secs = (($text -split '\s+').Count / 2.7 + 0.5) / [Demo]::Speed
  $script:sayUntil = (Now) + $secs
  [void]$script:says.Add(@((Now), $script:sayUntil, $text))
}
function Bar { Pick ([pscustomobject]@{ role = 'edit'; name = '^Address and search bar'; chrome = $true }) }
function BarText {
  $c1 = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $CT::Edit)
  $c2 = New-Object System.Windows.Automation.PropertyCondition($A::NameProperty, 'Address and search bar')
  $e = $A::FromHandle($script:win).FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.AndCondition($c1, $c2)))
  if (-not $e) { return '' }
  $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
}
function Run($s) {
  if ($s.unless -and (Pick ([pscustomobject]@{ name = $s.unless }))) { return }
  switch ($s.op) {
    'pause' { [Demo]::Wait([double]$s.ms / [Demo]::Speed) }
    'say' { Say $s.text }
    'wait' { [void](Await $s) }
    'point' { $r = Await $s; if ($r) { Go (Reveal $s $r); [Demo]::Wait(350 / [Demo]::Speed) } }
    'scrollto' { $r = Await $s; if ($r) { [void](Reveal $s $r) } }
    'click' {
      $r = Await $s
      if (-not $r -and $s.else) { $s = $s.else; $r = Pick $s }
      if ($r) {
        $r = Reveal $s $r; $w = [Demo]::Rect($script:win)
        # Never click outside the Chrome window (the taskbar, another program).
        if ($r.Y + [Math]::Min($r.H, 200) / 2 -gt $w.B - 4 -or $r.Y -lt $w.T) {
          if ($Auto) { throw "Off screen: $($s.name)" }
          [System.Media.SystemSounds]::Exclamation.Play(); Note "Couldn't reach: $($s.name)"; return
        }
        Go $r; [Demo]::Click(); [Demo]::Wait(350 / [Demo]::Speed)
      }
    }
    'open' {
      # Today's sections start closed: click each closed one, a few at most, so everything in the list is on the page.
      [Demo]::Wait(600)
      for ($i = 0; $i -lt 6; $i++) {
        $r = @(Matches $s | Where-Object { try { $_.El.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState -eq 'Collapsed' } catch { $false } })[0]
        if (-not $r) { break }
        Note "Opening $($r.Name)"
        $q = [pscustomobject]@{ op = 'click'; role = 'button'; name = '^' + [regex]::Escape($r.Name) + '$' }
        Go (Reveal $q $r); [Demo]::Click(); [Demo]::Wait(700)
      }
    }
    'scroll' { $w = [Demo]::Rect($script:win); [Demo]::Move($w.L + ($w.R - $w.L) * 0.45, $w.T + ($w.B - $w.T) * 0.55); [Demo]::Scroll([double]$s.amount) }
    'type' { [Demo]::Type($s.text, 45) }
    'keys' { if (-not $s.iftitle -or [Demo]::Title($script:win) -match $s.iftitle) { [Demo]::Keys($s.text); [Demo]::Wait(400) } }
    'goto' {
      $b = Bar; if ($b) { Go $b; [Demo]::Click() }
      [Demo]::Keys('ctrl+l'); [Demo]::Wait(150); [Demo]::Type($s.text, 28); [Demo]::Wait(200); [Demo]::Keys('enter'); [Demo]::Wait(1200)
    }
    'date' {
      $r = Pick ([pscustomobject]@{ role = 'spin'; name = '^[Mm]onth'; last = $true }); if (-not $r) { $r = Await $s }
      Go $r; [Demo]::Click(); [Demo]::Wait(200)
      $f = [Globalization.CultureInfo]::CurrentCulture.DateTimeFormat.ShortDatePattern.ToLower()
      $d = (Get-Date).AddDays([int]$s.days); $m = $d.ToString('MM'); $dd = $d.ToString('dd'); $y = $d.ToString('yyyy')
      if ($f.StartsWith('d')) { $t = $dd + $m + $y } elseif ($f.StartsWith('y')) { $t = $y + $m + $dd } else { $t = $m + $dd + $y }
      [Demo]::Type($t, 70)
    }
    'clientid' {
      # Select the client ID in the address bar so it can be read on screen.
      $b = Bar; if ($b) { Go $b; [Demo]::Click() }
      [Demo]::Keys('ctrl+l'); [Demo]::Wait(300); [Demo]::Keys('home'); [Demo]::Wait(300)
      $u = [string](BarText); $m = [regex]::Match($u, 'client_id=[^&]+')
      if ($m.Success) { [Demo]::Rights($m.Index + $m.Length, $false); [Demo]::Keys('home'); [Demo]::Rights($m.Index, $false); [Demo]::Rights($m.Length, $true); [Demo]::Wait(5000 / [Demo]::Speed) }
      else { Note 'The client ID was not in the address bar.' }
      [Demo]::Keys('esc'); [Demo]::Keys('esc'); [Demo]::Wait(500)
    }
    'picker' {
      # Google's file window: click the first file, then select all.
      $sel = Await ([pscustomobject]@{ op = 'picker'; name = '^Select$'; role = 'button'; timeout = $s.timeout; you = $s.you })
      [Demo]::Wait(2500)
      $f = $null
      for ($i = 0; $i -lt 20 -and -not $f; $i++) {
        $f = @(Matches ([pscustomobject]@{ role = 'item'; name = '\S' }) | Where-Object { $_.Y + $_.H -lt $sel.Y + 5 -and $_.Y -gt $sel.Y - 900 -and $_.W -gt 60 -and $_.H -gt 24 })[0]
        if (-not $f) { [Demo]::Wait(500) }
      }
      if ($f) { Go $f; [Demo]::Click(); [Demo]::Wait(700); [Demo]::Keys('ctrl+a'); [Demo]::Wait(600) }
      else { [System.Media.SystemSounds]::Exclamation.Play(); Note 'Click a file and press Ctrl+A yourself.' }
    }
  }
}
function Play($scenes, [bool]$practice) {
  $script:log.Clear(); $script:says.Clear(); $script:cuts.Clear(); $script:chaps.Clear(); $script:sayUntil = 0
  [Demo]::Front($script:win); [Demo]::Wait(600)
  $script:clock = [Diagnostics.Stopwatch]::StartNew()
  $result = 'Finished.'
  try {
    foreach ($sc in $scenes) {
      if ($sc.only -and ($sc.only -eq 'practice') -ne $practice) { continue }
      Note $sc.title
      [void]$script:chaps.Add(@((Now), $sc.title))
      foreach ($s in $sc.steps) {
        if ($s.only -eq 'live' -and $practice) { continue }
        if ($s.only -eq 'practice' -and -not $practice) { continue }
        try { Run $s } catch {
          $x = $_.Exception; while ($x.InnerException) { $x = $x.InnerException }
          if ($x -is [DemoSkip]) { Note 'Skipped a step.' } else { throw }
        }
      }
    }
    while ((Now) -lt $script:sayUntil) { [Demo]::Wait(60) }
  } catch {
    $x = $_.Exception; while ($x.InnerException) { $x = $x.InnerException }
    if ($x -is [DemoStop]) { $result = 'Stopped.' } else { $result = 'Problem: ' + $x.Message }
    Note $result
  }
  Save $result
  $result
}
function Srt([double]$s) { $t = [TimeSpan]::FromSeconds($s); '{0:00}:{1:00}:{2:00},{3:000}' -f [int][Math]::Floor($t.TotalHours), $t.Minutes, $t.Seconds, $t.Milliseconds }
function Save($result) {
  $o = @('INKLEIN demo: what happened, and when to speak. Times start when the first click happens.', '', 'WHAT TO SAY')
  $srt = @(); $i = 0
  foreach ($l in $script:says) { $i++; $o += (Stamp $l[0]) + '  ' + $l[2]; $srt += "$i", ((Srt $l[0]) + ' --> ' + (Srt $l[1])), $l[2], '' }
  $o += '', 'CHAPTERS FOR THE YOUTUBE DESCRIPTION (if you cut anything out, fix the times)'
  foreach ($l in $script:chaps) { $o += (Stamp $l[0]) + ' ' + $l[1] }
  $o += '', 'WAITING YOU CAN CUT OUT'
  foreach ($c in $script:cuts) { $o += (Stamp $c[0]) + ' to ' + (Stamp $c[1]) + '  ' + $c[2] }
  $o += '', 'LOG'; $o += $script:log
  $u = New-Object System.Text.UTF8Encoding($true)
  [IO.File]::WriteAllLines((Join-Path $here 'last run.txt'), [string[]]$o, $u)
  [IO.File]::WriteAllLines((Join-Path $here 'captions.srt'), [string[]]$srt, $u)
}

$plan = [IO.File]::ReadAllText((Join-Path $here 'steps.json')) | ConvertFrom-Json
if ($Film) {
  # Film the real demo in the separate Chrome window, whose profile folder is next to this program.
  $c = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains((Join-Path $here 'chrome profile')) -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1
  if (-not $c) { throw 'The Chrome window for filming is closed. Tell Claude, and it will open it again.' }
  [Demo]::OnlyPid = [uint32]$c.ProcessId
  $script:win = [Demo]::Chrome(); if ($script:win -eq [IntPtr]::Zero) { throw 'The Chrome window for filming is minimized. Click it in the taskbar, then start this again.' }
  [IO.File]::WriteAllText((Join-Path $here 'progress.txt'), '')
  [Demo]::Speed = $Speed
  $r = Play @($plan.scenes | Select-Object -Skip ($From - 1) -First ($To - $From + 1)) ([bool]$Practice)
  if ($Auto) { Write-Host $r; if ($r -ne 'Finished.') { exit 1 } } else { [void][System.Windows.Forms.MessageBox]::Show("$r Tell Claude it's done.", 'INKLEIN demo') }
  exit 0
}
if ($Auto) {
  $script:win = [Demo]::Chrome(); if ($script:win -eq [IntPtr]::Zero) { throw 'No Chrome window' }
  [Demo]::Speed = $Speed
  $r = Play @($plan.scenes | Select-Object -Skip ($From - 1) -First ($To - $From + 1)) ([bool]$Practice)
  Write-Host $r; if ($r -ne 'Finished.') { exit 1 }; exit 0
}

[System.Windows.Forms.Application]::EnableVisualStyles()
$f = New-Object System.Windows.Forms.Form
$f.Text = 'INKLEIN demo'; $f.AutoScaleMode = 'Font'; $f.Font = New-Object System.Drawing.Font('Segoe UI', 10); $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false
$f.StartPosition = 'CenterScreen'; $f.AutoSize = $true; $f.AutoSizeMode = 'GrowAndShrink'
$p = New-Object System.Windows.Forms.FlowLayoutPanel
$p.FlowDirection = 'TopDown'; $p.AutoSize = $true; $p.WrapContents = $false; $p.Padding = New-Object System.Windows.Forms.Padding(18); $f.Controls.Add($p)
function Lab($t) { $l = New-Object System.Windows.Forms.Label; $l.Text = $t; $l.AutoSize = $true; $l.MaximumSize = New-Object System.Drawing.Size(460, 0); $l.Margin = New-Object System.Windows.Forms.Padding(3, 3, 3, 8); $p.Controls.Add($l); $l }
function Drop($items) { $c = New-Object System.Windows.Forms.ComboBox; $c.DropDownStyle = 'DropDownList'; $c.Width = 440; $c.Margin = New-Object System.Windows.Forms.Padding(3, 0, 3, 10); foreach ($i in $items) { [void]$c.Items.Add($i) }; $c.SelectedIndex = 0; $p.Controls.Add($c); $c }
$which = Lab ''
$modes = @('Practice on the sample site (changes nothing real)')
if ($plan.liveReady) { $modes += 'Real demo on inklein.app' }
$mode = Drop $modes
if (-not $plan.liveReady) { [void](Lab 'The real demo turns on once the made-up demo class is set up.') }
[void](Lab 'Start from')
$n = 0
$start = Drop @($plan.scenes | ForEach-Object { $n++; "$n. " + $_.title + $(if ($_.only -eq 'live') { ' (real demo only)' }) })
[void](Lab 'Speed')
$sp = Drop @('Normal', 'Faster', 'Slower')
$ev = New-Object System.Windows.Forms.Button; $ev.Text = 'Add the sample soccer practice to Google Calendar'; $ev.AutoSize = $true; $p.Controls.Add($ev)
$go = New-Object System.Windows.Forms.Button; $go.Text = 'Start (5 seconds to begin)'; $go.AutoSize = $true; $go.Margin = New-Object System.Windows.Forms.Padding(3, 10, 3, 8); $p.Controls.Add($go); $f.AcceptButton = $go
$msg = Lab 'While it runs: Ctrl+Alt+P pauses, Ctrl+Alt+N skips a step, Ctrl+Alt+S stops.'
$look = { $script:win = [Demo]::Chrome(); if ($script:win -eq [IntPtr]::Zero) { $which.Text = 'Open Chrome with the test account first.'; $go.Enabled = $false } else { $which.Text = 'It will use this Chrome window: ' + [Demo]::Title($script:win); $go.Enabled = $true } }
$f.Add_Activated($look); $f.Add_Shown($look)
# Come to the front, and tell the start file that the window is open.
$f.Add_Shown({ $f.WindowState = 'Normal'; $f.TopMost = $true; $f.Activate(); $f.TopMost = $false; [IO.File]::WriteAllText((Join-Path $env:TEMP 'inklein-demo-open.txt'), 'open') })
$ev.Add_Click({
  $d = (Get-Date).AddDays(1).ToString('yyyyMMdd')
  [Demo]::Front($script:win); [Demo]::Keys('ctrl+t'); [Demo]::Wait(400)
  [Demo]::Type("https://calendar.google.com/calendar/render?action=TEMPLATE&text=Soccer+practice&dates=${d}T160000/${d}T180000", 1); [Demo]::Keys('enter')
})
$go.Add_Click({
  [Demo]::Speed = @(1.0, 1.25, 0.85)[$sp.SelectedIndex]
  $f.Hide(); [System.Windows.Forms.Application]::DoEvents()
  Start-Sleep -Seconds 5
  $r = Play @($plan.scenes | Select-Object -Skip $start.SelectedIndex) ($mode.SelectedIndex -eq 0)
  $msg.Text = "$r The times for your voiceover are in 'last run.txt', next to this program."
  $f.Show(); $f.Activate()
})
[void]$f.ShowDialog()
