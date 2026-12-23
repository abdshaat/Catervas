# Takes a picture of the whole screen again and again until the stop file is there.
param([string]$To, [int]$Every = 250, [int]$Seconds = 90)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type 'using System; using System.Runtime.InteropServices; public class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[D]::SetProcessDPIAware() | Out-Null
New-Item -ItemType Directory -Force $To | Out-Null
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$began = Get-Date
"$($b.Width)x$($b.Height) from $($began.ToUniversalTime().ToString('o'))" | Set-Content "$To/about.txt"
$jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
$quality = New-Object System.Drawing.Imaging.EncoderParameters 1
$quality.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 88L
$last = ''
while (((Get-Date) - $began).TotalSeconds -lt $Seconds -and -not (Test-Path "$To/stop")) {
  $at = [int]((Get-Date) - $began).TotalMilliseconds
  $p = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($p)
  try { $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size) } catch { }
  $m = New-Object System.IO.MemoryStream
  $p.Save($m, $jpeg, $quality)
  $bytes = $m.ToArray()
  $hash = [BitConverter]::ToString([Security.Cryptography.MD5]::Create().ComputeHash($bytes))
  # Only a picture that is not like the one before is kept.
  if ($hash -ne $last) { [IO.File]::WriteAllBytes("$To/$('{0:D6}' -f $at).jpg", $bytes); $last = $hash }
  $g.Dispose(); $p.Dispose(); $m.Dispose()
  Start-Sleep -Milliseconds $Every
}
