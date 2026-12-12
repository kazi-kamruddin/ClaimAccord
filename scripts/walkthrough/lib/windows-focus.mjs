import { spawnSync } from "node:child_process";

const WIN32_FOCUS_SCRIPT = `
param([string]$Target, [int]$ParentPid)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
function Bring-Hwnd([IntPtr]$hwnd) {
  if ($hwnd -eq [IntPtr]::Zero) { return $false }
  if ([WinFocus]::IsIconic($hwnd)) { [void][WinFocus]::ShowWindowAsync($hwnd, 9) }
  [void][WinFocus]::SetForegroundWindow($hwnd)
  return $true
}
if ($Target -eq 'edge') {
  $procs = Get-Process -Name 'msedge' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object StartTime -Descending
  foreach ($p in $procs) {
    if (Bring-Hwnd $p.MainWindowHandle) { exit 0 }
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
`;

export function focusWindow(target, { enabled = true } = {}) {
  if (!enabled || process.platform !== "win32") return false;
  try {
    const encoded = Buffer.from(WIN32_FOCUS_SCRIPT, "utf16le").toString("base64");
    const result = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded, "-Target", target, "-ParentPid", String(process.ppid || process.pid)],
      { timeout: 4000, stdio: "ignore" },
    );
    return result.status === 0;
  } catch {
    return false;
  }
}
