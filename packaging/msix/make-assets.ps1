# Generates the MSIX / Microsoft Store logo assets for vbClock.
# Run this only when the visual identity changes; the generated PNGs are
# checked in beside this script and used directly by build-msix.ps1.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$outDir = Join-Path $PSScriptRoot 'Assets'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$fonts = New-Object System.Drawing.Text.PrivateFontCollection
foreach ($fontFile in @('Lexend-400.ttf', 'Lexend-600.ttf')) {
    $path = Join-Path $root "app\fonts\$fontFile"
    if (-not (Test-Path -LiteralPath $path)) {
        throw "Font not found: $path"
    }
    $fonts.AddFontFile($path)
}
$regularFamily = $fonts.Families | Where-Object { $_.GetName(0) -match 'Regular|Lexend' } | Select-Object -First 1
$boldFamily = $fonts.Families | Where-Object { $_ -ne $regularFamily } | Select-Object -First 1
if (-not $regularFamily -or -not $boldFamily) {
    throw 'Could not load the Lexend font families.'
}

$accent = [System.Drawing.Color]::FromArgb(255, 0, 103, 192)
$ink = [System.Drawing.Color]::FromArgb(255, 27, 27, 27)
$muted = [System.Drawing.Color]::FromArgb(255, 90, 90, 90)
$surface = [System.Drawing.Color]::FromArgb(255, 243, 243, 243)

function New-ClockBitmap([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $s = $size / 256.0

    # Rounded blue tile
    $pad = 6 * $s
    $radius = 56 * $s
    $rect = New-Object System.Drawing.RectangleF $pad, $pad, ($size - 2 * $pad), ($size - 2 * $pad)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $radius * 2
    $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
    $path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
    $path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
    $path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    $brush = New-Object System.Drawing.SolidBrush $accent
    $g.FillPath($brush, $path)

    # White ring
    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), (12 * $s)
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawEllipse($pen, (54 * $s), (54 * $s), (148 * $s), (148 * $s))

    # Hands (12 and 3 o'clock)
    $center = New-Object System.Drawing.PointF (128 * $s), (128 * $s)
    $hourEnd = New-Object System.Drawing.PointF (128 * $s), (78 * $s)
    $minuteEnd = New-Object System.Drawing.PointF (174 * $s), (128 * $s)
    $hourPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), (13 * $s)
    $hourPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $hourPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $minutePen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), (10 * $s)
    $minutePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $minutePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawLine($hourPen, $center, $hourEnd)
    $g.DrawLine($minutePen, $center, $minuteEnd)

    # Centre pin
    $pinBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
    $g.FillEllipse($pinBrush, (118 * $s), (118 * $s), (20 * $s), (20 * $s))

    $g.Dispose()
    $path.Dispose()
    $brush.Dispose()
    $pen.Dispose()
    $hourPen.Dispose()
    $minutePen.Dispose()
    $pinBrush.Dispose()
    return $bmp
}

function Save-Bitmap([System.Drawing.Bitmap]$Bitmap, [string]$Name) {
    $path = Join-Path $outDir $Name
    $Bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $Bitmap.Dispose()
    Write-Host "wrote $Name"
}

function New-TextFont($Family, [single]$Pixels) {
    return New-Object System.Drawing.Font($Family, $Pixels, ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel))
}

function Draw-CenteredText($Graphics, [string]$Text, $Family, [single]$Pixels, [System.Drawing.RectangleF]$Rect, [System.Drawing.Color]$Color) {
    $font = New-TextFont $Family $Pixels
    $brush = New-Object System.Drawing.SolidBrush $Color
    $format = New-Object System.Drawing.StringFormat
    $format.Alignment = [System.Drawing.StringAlignment]::Center
    $format.LineAlignment = [System.Drawing.StringAlignment]::Center
    $Graphics.DrawString($Text, $font, $brush, $Rect, $format)
    $format.Dispose()
    $brush.Dispose()
    $font.Dispose()
}

# Square app icons: StoreLogo (50), Square44x44Logo, Square150x150Logo, Square310x310Logo.
foreach ($item in @(
    @{ Name = 'StoreLogo.png';         Size = 50  },
    @{ Name = 'Square44x44Logo.png';   Size = 44  },
    @{ Name = 'Square150x150Logo.png'; Size = 150 },
    @{ Name = 'Square310x310Logo.png'; Size = 310 }
)) {
    Save-Bitmap (New-ClockBitmap $item.Size) $item.Name
}

# Wide tile (310x150): clock mark on the left, wordmark on the right.
& {
    $bmp = New-Object System.Drawing.Bitmap 310, 150, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear($surface)
    $icon = New-ClockBitmap 96
    $g.DrawImage($icon, 22, 27, 96, 96)
    $icon.Dispose()
    Draw-CenteredText $g 'vbClock' $boldFamily 34 (New-Object System.Drawing.RectangleF(126, 34, 174, 52)) $ink
    Draw-CenteredText $g 'Clock · Alarms · Timer' $regularFamily 13 (New-Object System.Drawing.RectangleF(126, 86, 174, 28)) $muted
    $g.Dispose()
    Save-Bitmap $bmp 'Wide310x150Logo.png'
}

# Splash screen (620x300), shown while the WinForms/WebView2 window starts.
& {
    $bmp = New-Object System.Drawing.Bitmap 620, 300, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear($surface)
    $icon = New-ClockBitmap 160
    $g.DrawImage($icon, 86, 70, 160, 160)
    $icon.Dispose()
    Draw-CenteredText $g 'vbClock' $boldFamily 64 (New-Object System.Drawing.RectangleF(268, 86, 290, 94)) $ink
    Draw-CenteredText $g 'Clock · Alarms · Timer' $regularFamily 22 (New-Object System.Drawing.RectangleF(268, 180, 290, 42)) $muted
    $g.Dispose()
    Save-Bitmap $bmp 'SplashScreen.png'
}

Write-Host "MSIX assets written to $outDir"
