# Capture Stella's window directly, without needing it in the foreground.
#
# PrintWindow renders a specific window into our own bitmap, so it works while
# the window is behind others -- and it CANNOT capture anything else, which the
# whole-desktop grab could and twice did.
#
# It leaves whoever is using the computer alone: Stella opens without taking the
# keyboard, goes behind every other window, and keeps its settings in a folder of its
# own, because it saves every option on its command line for the next time it is run. It
# is silent too: nobody can see which window a sound comes from.
param(
  [Parameter(Mandatory=$true)][string]$Rom,
  [Parameter(Mandatory=$true)][string]$Out,
  [int]$SettleSeconds = 8,
  [string[]]$Extra = @(),
  [string]$Stella = "C:/Users/gabpa/tools/stella/Stella-7.0c/Stella.exe"
)
Add-Type -AssemblyName System.Drawing
if (-not ([System.Management.Automation.PSTypeName]'Win32Cap').Type) {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win32Cap {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
}
"@
}
[Win32Cap]::SetProcessDPIAware() | Out-Null

# Start-Process joins its arguments with spaces and quotes none of them.
$quoted = { param($path) '"' + $path.Trim('"') + '"' }
$settings = Join-Path ([System.IO.Path]::GetTempPath()) ("p1-stella-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory $settings | Out-Null
$p = $null
# However this ends, an interruption included, no window and no folder is left behind,
# unless PowerShell itself is killed.
try {
  $activation = $env:SDL_WINDOW_NO_ACTIVATION_WHEN_SHOWN
  $env:SDL_WINDOW_NO_ACTIVATION_WHEN_SHOWN = "1"
  try {
    $p = Start-Process -FilePath $Stella -PassThru -ArgumentList (@("-basedir",(& $quoted $settings),"-fullscreen","0","-tia.zoom","3","-audio.enabled","0") + $Extra + @((& $quoted $Rom)))
  } finally { $env:SDL_WINDOW_NO_ACTIVATION_WHEN_SHOWN = $activation }

  # An exited process has no handle at all, which is not the same as zero.
  $hasWindow = { $p.Refresh(); -not $p.HasExited -and $p.MainWindowHandle -and $p.MainWindowHandle -ne [IntPtr]::Zero }
  $clock = [System.Diagnostics.Stopwatch]::StartNew()
  while (-not (& $hasWindow) -and -not $p.HasExited -and $clock.Elapsed.TotalSeconds -lt $SettleSeconds) {
    Start-Sleep -Milliseconds 15
  }
  if (& $hasWindow) {
    # 1 is the bottom of the pile; 0x13 keeps its size and place, and does not activate it.
    [Win32Cap]::SetWindowPos($p.MainWindowHandle, [IntPtr]1, 0, 0, 0, 0, 0x13) | Out-Null
    $left = $SettleSeconds - $clock.Elapsed.TotalSeconds
    if ($left -gt 0) { Start-Sleep -Milliseconds ([int]($left * 1000)) }
  }
  if (-not (& $hasWindow)) {
    Write-Output "FAILED: Stella has no window"
    exit 1
  }

  $r = New-Object Win32Cap+RECT
  [Win32Cap]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
  $w = $r.R - $r.L; $h = $r.B - $r.T
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $dc = $g.GetHdc()
  # flag 2 = PW_RENDERFULLCONTENT, needed for hardware-composited windows.
  $ok = [Win32Cap]::PrintWindow($p.MainWindowHandle, $dc, 2)
  $g.ReleaseHdc($dc)

  # Is it actually a picture, or a black rectangle? SDL windows sometimes refuse
  # to render into a DC, and a blank capture reported as success is worse than a
  # failure.
  $lit = 0
  for ($y = 0; $y -lt $h; $y += 17) {
    for ($x = 0; $x -lt $w; $x += 17) {
      $c = $bmp.GetPixel($x, $y)
      if ($c.R + $c.G + $c.B -gt 90) { $lit++ }
    }
  }
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  if (-not $p.HasExited) { $p.CloseMainWindow() | Out-Null; Start-Sleep -Seconds 1 }
  Write-Output "PrintWindow=$ok  ${w}x${h}  lit samples=$lit  -> $Out"
} catch {
  Write-Output "FAILED: $_"
  exit 1
} finally {
  if ($p -and -not $p.HasExited) { $p.Kill(); $p.WaitForExit() }
  Remove-Item -Recurse -Force -LiteralPath $settings -ErrorAction SilentlyContinue
}
