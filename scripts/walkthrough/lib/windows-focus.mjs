import { spawnSync } from "node:child_process";

const WIN32_FOCUS_SCRIPT = `
$Target = $env:BI_FOCUS_TARGET
$ParentPid = [int]$env:BI_FOCUS_PARENT
$TargetHwnd = [long]$env:BI_FOCUS_HWND
$TargetPid = [int]$env:BI_FOCUS_PID
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinFocus {
  private delegate bool Callback(IntPtr handle, IntPtr state);
  [DllImport("user32.dll")] private static extern bool EnumWindows(Callback callback, IntPtr state);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, System.Text.StringBuilder title, int size);
  public static IntPtr FindEdge(string marker) {
    if (String.IsNullOrEmpty(marker)) return IntPtr.Zero;
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr handle, IntPtr state) {
      var title = new System.Text.StringBuilder(512);
      GetWindowText(handle, title, title.Capacity);
      if (!title.ToString().Contains(marker)) return true;
      uint pid;
      GetWindowThreadProcessId(handle, out pid);
      try {
        if (System.Diagnostics.Process.GetProcessById((int)pid).ProcessName != "msedge") return true;
      } catch { return true; }
      found = handle;
      return false;
    }, IntPtr.Zero);
    return found;
  }
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
}
"@
function Bring-Hwnd([IntPtr]$hwnd) {
  if ($hwnd -eq [IntPtr]::Zero) { return $false }
  if ([WinFocus]::IsIconic($hwnd)) { [void][WinFocus]::ShowWindowAsync($hwnd, 9) }
  $fg = [WinFocus]::GetForegroundWindow()
  $dummy = [uint32]0
  $fgThread = if ($fg -ne [IntPtr]::Zero) { [WinFocus]::GetWindowThreadProcessId($fg, [ref]$dummy) } else { [uint32]0 }
  $targetThread = [WinFocus]::GetWindowThreadProcessId($hwnd, [ref]$dummy)
  $curThread = [WinFocus]::GetCurrentThreadId()
  if ($fgThread -ne 0 -and $fgThread -ne $curThread) { [void][WinFocus]::AttachThreadInput($curThread, $fgThread, $true) }
  if ($targetThread -ne 0 -and $targetThread -ne $curThread) { [void][WinFocus]::AttachThreadInput($curThread, $targetThread, $true) }
  [void][WinFocus]::ShowWindowAsync($hwnd, 5)
  $ok = [WinFocus]::SetForegroundWindow($hwnd)
  if ($targetThread -ne 0 -and $targetThread -ne $curThread) { [void][WinFocus]::AttachThreadInput($curThread, $targetThread, $false) }
  if ($fgThread -ne 0 -and $fgThread -ne $curThread) { [void][WinFocus]::AttachThreadInput($curThread, $fgThread, $false) }
  return $ok
}
if ($Target -eq 'edge') {
  $window = [WinFocus]::FindEdge($env:BI_EDGE_MARKER)
  if ($window -ne [IntPtr]::Zero -and (Bring-Hwnd $window)) { exit 0 }
} elseif ($Target -eq 'hwnd' -and $TargetHwnd -ne 0) {
  if (Bring-Hwnd ([IntPtr]$TargetHwnd)) { exit 0 }
} elseif ($Target -eq 'pid' -and $TargetPid -gt 0) {
  $proc = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue
  if ($proc -and $proc.MainWindowHandle -ne 0) {
    if (Bring-Hwnd $proc.MainWindowHandle) { exit 0 }
  }
} elseif ($Target -eq 'console') {
  $cur = Get-CimInstance Win32_Process -Filter "ProcessId=$ParentPid" -ErrorAction SilentlyContinue
  while ($cur -and $cur.ParentProcessId -gt 0) {
    $proc = Get-Process -Id $cur.ProcessId -ErrorAction SilentlyContinue
    if ($proc -and $proc.MainWindowHandle -ne 0) {
      if (Bring-Hwnd $proc.MainWindowHandle) { exit 0 }
    }
    $cur = Get-CimInstance Win32_Process -Filter "ProcessId=$($cur.ParentProcessId)" -ErrorAction SilentlyContinue
  }
}
exit 1
`;

export function focusWindow(target, { enabled = true, hwnd = 0, pid = 0, marker = "" } = {}) {
  if (!enabled || process.platform !== "win32") return false;
  try {
    const encoded = Buffer.from(WIN32_FOCUS_SCRIPT, "utf16le").toString("base64");
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        encoded,
      ],
      {
        timeout: 4000, stdio: "ignore", windowsHide: true,
        env: { ...process.env, BI_FOCUS_TARGET: target, BI_FOCUS_PARENT: String(process.ppid || 0),
          BI_FOCUS_HWND: String(hwnd || 0), BI_FOCUS_PID: String(pid || 0), BI_EDGE_MARKER: marker },
      },
    );
    return result.status === 0;
  } catch {
    return false;
  }
}
