param(
    [Parameter(Mandatory = $true)][string]$FeedPath,
    [Parameter(Mandatory = $true)][string]$WindowInfoPath,
    [int]$ParentPid = 0
)

$ErrorActionPreference = 'Continue'
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $Host.UI.RawUI.WindowTitle = 'Block-Insure Fabric - Live Verification Terminal'
    $Host.UI.RawUI.BackgroundColor = 'Black'
    $Host.UI.RawUI.ForegroundColor = 'Gray'
    $buf = $Host.UI.RawUI.BufferSize
    $win = $Host.UI.RawUI.WindowSize
    $targetCols = 118
    $targetRows = 34
    if ($buf.Width -lt $targetCols) {
        $buf.Width = $targetCols
        if ($buf.Height -lt 400) { $buf.Height = 400 }
        $Host.UI.RawUI.BufferSize = $buf
    }
    if ($win.Width -ne $targetCols -or $win.Height -ne $targetRows) {
        $newWin = New-Object System.Management.Automation.Host.Size(
            [Math]::Min($targetCols, $Host.UI.RawUI.MaxWindowSize.Width),
            [Math]::Min($targetRows, $Host.UI.RawUI.MaxWindowSize.Height)
        )
        $Host.UI.RawUI.WindowSize = $newWin
    }
    Clear-Host
} catch {
}

try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class BiTermConsole {
    [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
}
"@ -ErrorAction SilentlyContinue
    $hwnd = [BiTermConsole]::GetConsoleWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
        [void][BiTermConsole]::MoveWindow($hwnd, 80, 60, 1280, 760, $true)
    }
    $info = @{
        pid = $PID
        hwnd = $hwnd.ToInt64()
        startedAt = (Get-Date).ToString('o')
    } | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText($WindowInfoPath, $info, [System.Text.Encoding]::UTF8)
} catch {
}

Write-Host '==========================================================================' -ForegroundColor DarkCyan
Write-Host '  Block-Insure Fabric - Live CLI Verification & Proof Terminal' -ForegroundColor Cyan
Write-Host '  Genuine read-only ledger, Oracle E4 & dossier commands stream below.' -ForegroundColor DarkGray
Write-Host '==========================================================================' -ForegroundColor DarkCyan
Write-Host ''

$lineIndex = 0
$closing = $false
while (-not $closing) {
    if ($ParentPid -gt 0 -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) {
        break
    }
    if (Test-Path -LiteralPath $FeedPath) {
        try {
            $fs = [System.IO.File]::Open($FeedPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
            try {
                $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8)
                $allLines = New-Object System.Collections.Generic.List[string]
                while (-not $sr.EndOfStream) {
                    $allLines.Add($sr.ReadLine())
                }
            } finally {
                $fs.Dispose()
            }
            while ($lineIndex -lt $allLines.Count) {
                $raw = $allLines[$lineIndex]
                $lineIndex++
                if (-not $raw) { continue }
                try {
                    $ev = $raw | ConvertFrom-Json
                } catch {
                    continue
                }
                switch ($ev.kind) {
                    'banner' {
                        Write-Host ''
                        Write-Host '--------------------------------------------------------------------------' -ForegroundColor DarkCyan
                        Write-Host ("  " + $ev.title) -ForegroundColor Cyan
                        if ($ev.subtitle) {
                            Write-Host ("  " + $ev.subtitle) -ForegroundColor DarkGray
                        }
                        Write-Host '--------------------------------------------------------------------------' -ForegroundColor DarkCyan
                    }
                    'command' {
                        Write-Host ''
                        Write-Host ("PS> " + $ev.text) -ForegroundColor Yellow
                    }
                    'stdout' {
                        Write-Host -NoNewline $ev.text -ForegroundColor White
                    }
                    'stderr' {
                        Write-Host -NoNewline $ev.text -ForegroundColor DarkYellow
                    }
                    'result' {
                        Write-Host ''
                        $color = if ($ev.code -eq 0) { 'Green' } else { 'Red' }
                        Write-Host ("[exit " + $ev.code + " in " + $ev.durationMs + " ms]") -ForegroundColor $color
                    }
                    'close' {
                        $closing = $true
                    }
                }
            }
        } catch {
        }
    }
    if (-not $closing) {
        Start-Sleep -Milliseconds 120
    }
}
