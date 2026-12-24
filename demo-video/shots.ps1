param($out, $secs)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type 'using System;using System.Runtime.InteropServices;public class D{[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();}'; [void][D]::SetProcessDPIAware()
New-Item -ItemType Directory -Force $out | Out-Null
$t=[Diagnostics.Stopwatch]::StartNew(); $i=0
while ($t.Elapsed.TotalSeconds -lt $secs) {
  $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $m=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($m); try { $g.CopyFromScreen(0,0,0,0,$b.Size) } catch {}
  $c=[System.Windows.Forms.Cursor]::Position; $g.FillEllipse([System.Drawing.Brushes]::Red,$c.X-7,$c.Y-7,14,14)
  $m.Save(("{0}\{1:0000}.jpg" -f $out,$i),[System.Drawing.Imaging.ImageFormat]::Jpeg); $g.Dispose(); $m.Dispose(); $i++; Start-Sleep -Milliseconds 1200
}
