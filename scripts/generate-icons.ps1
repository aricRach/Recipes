# Draws the PWA / home-screen icons (fork and knife with "Rach" on the app's azure) into public/icons.
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts/generate-icons.ps1
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot '..\public\icons'
New-Item -ItemType Directory -Force $outDir | Out-Null
$azure = [System.Drawing.ColorTranslator]::FromHtml('#005cbb')

function New-RoundedRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = [Math]::Min($r * 2, [Math]::Min($w, $h))
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

# size: output px; cornerRatio: 0 = full square (maskable/apple); artScale: share of the canvas the glyph uses.
function New-Icon([string]$name, [int]$size, [float]$cornerRatio, [float]$artScale, [bool]$withName = $true) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)

  $bg = New-Object System.Drawing.SolidBrush $azure
  if ($cornerRatio -gt 0) {
    $g.FillPath($bg, (New-RoundedRect 0 0 $size $size ($size * $cornerRatio)))
  } else {
    $g.FillRectangle($bg, 0, 0, $size, $size)
  }

  # Glyph drawn on a 100x100 grid (it spans x 18-78, y 5-95), centred and scaled.
  # With the name, the glyph shrinks and "Rach" sits under it; the pair is centred together.
  $box = $size * $artScale
  $textH = if ($withName) { $box * 0.3 } else { 0 }
  $gap = if ($withName) { $box * 0.04 } else { 0 }
  $u = ($box - $textH - $gap) / 90
  $ox = $size / 2 - 48 * $u
  $oy = ($size - 90 * $u - $gap - $textH) / 2 - 5 * $u
  $white = [System.Drawing.Brushes]::White
  function Add-Bar([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $g.FillPath($white, (New-RoundedRect ($ox + $x * $u) ($oy + $y * $u) ($w * $u) ($h * $u) ($r * $u)))
  }

  # Fork: three tines, a bridge, and a handle.
  foreach ($tx in 18, 28, 38) { Add-Bar $tx 5 6 30 3 }
  Add-Bar 18 30 26 12 6
  Add-Bar 27 38 8 57 4
  # Knife: a rounded blade on the right, then a handle.
  $blade = New-Object System.Drawing.Drawing2D.GraphicsPath
  $blade.AddBezier(($ox + 64 * $u), ($oy + 55 * $u), ($ox + 60 * $u), ($oy + 30 * $u), ($ox + 62 * $u), ($oy + 8 * $u), ($ox + 78 * $u), ($oy + 5 * $u))
  $blade.AddLine(($ox + 78 * $u), ($oy + 5 * $u), ($ox + 78 * $u), ($oy + 55 * $u))
  $blade.CloseFigure()
  $g.FillPath($white, $blade)
  Add-Bar 69 50 9 45 4.5

  if ($withName) {
    $font = New-Object System.Drawing.Font("Segoe UI", ($textH * 0.95), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $format = New-Object System.Drawing.StringFormat
    $format.Alignment = "Center"
    $format.LineAlignment = "Center"
    $g.TextRenderingHint = "AntiAliasGridFit"
    $textTop = $oy + 95 * $u + $gap
    $g.DrawString("Rach", $font, $white, (New-Object System.Drawing.RectangleF 0, $textTop, $size, $textH), $format)
    $font.Dispose()
  }

  $bmp.Save((Join-Path $outDir $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Output "wrote $name"
}

New-Icon 'icon-192.png' 192 0.22 0.62
New-Icon 'icon-512.png' 512 0.22 0.62
New-Icon 'icon-maskable-512.png' 512 0 0.5   # glyph kept inside the maskable safe zone
New-Icon 'apple-touch-icon.png' 180 0 0.6    # iOS rounds the corners itself
New-Icon 'favicon-48.png' 48 0.22 0.7 $false   # too small for readable text
