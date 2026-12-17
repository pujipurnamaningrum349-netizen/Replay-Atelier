$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$root = (Resolve-Path "$PSScriptRoot\..").Path
$outDir = $PSScriptRoot
$yumiaoPath = Join-Path $root "web\yumiao.png"
$logoPath = Join-Path $root "web\atelier-white.png"

function New-LargeWizardBmp([string]$destPath, [int]$w, [int]$h) {
    $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

    # Deep charcoal gradient matching Replay-Atelier splash (#16181B -> #1D2025)
    $bgRect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
    $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $bgRect,
        [System.Drawing.Color]::FromArgb(22, 24, 27),
        [System.Drawing.Color]::FromArgb(30, 34, 40),
        90.0
    )
    $g.FillRectangle($bgBrush, $bgRect)
    $bgBrush.Dispose()

    # Subtle amber glow at top
    $glowBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Rectangle(0, 0, $w, [int]($h * 0.45))),
        [System.Drawing.Color]::FromArgb(42, 255, 169, 65),
        [System.Drawing.Color]::FromArgb(0, 255, 169, 65),
        90.0
    )
    $g.FillRectangle($glowBrush, 0, 0, $w, [int]($h * 0.45))
    $glowBrush.Dispose()

    # Draw Yumiao illustration faded at bottom if available
    if (Test-Path $yumiaoPath) {
        $photo = [System.Drawing.Image]::FromFile($yumiaoPath)
        $imgSize = [int]($w * 0.92)
        $imgX = [int](($w - $imgSize) / 2)
        $imgY = $h - $imgSize - [int]($h * 0.04)
        $g.DrawImage($photo, $imgX, $imgY, $imgSize, $imgSize)
        $photo.Dispose()

        $fadeTopY = [int]($imgY - 2)
        $fadeTopH = [int]($imgSize * 0.52)
        $fadeRect = New-Object System.Drawing.Rectangle(0, $fadeTopY, $w, $fadeTopH)
        $fadeTop = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
            $fadeRect,
            [System.Drawing.Color]::FromArgb(255, 25, 28, 33),
            [System.Drawing.Color]::FromArgb(0, 25, 28, 33),
            90.0
        )
        $fadeTop.WrapMode = [System.Drawing.Drawing2D.WrapMode]::TileFlipXY
        $g.FillRectangle($fadeTop, 0, $imgY - 2, $w, [int]($imgSize * 0.52))
        $fadeTop.Dispose()
    }

    # Amber accent bar on left edge
    $accentBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 169, 65))
    $barW = [Math]::Max(3, [int]($w * 0.02))
    $g.FillRectangle($accentBrush, 0, 0, $barW, $h)

    $scale = $w / 164.0
    if (Test-Path $logoPath) {
        $logo = [System.Drawing.Image]::FromFile($logoPath)
        $lSize = [int](28 * $scale)
        $g.DrawImage($logo, [int](16 * $scale), [int](22 * $scale), $lSize, $lSize)
        $logo.Dispose()
    }

    $tagFont = New-Object System.Drawing.Font("Microsoft YaHei UI", [float](7.5 * $scale), [System.Drawing.FontStyle]::Bold)
    $titleFont = New-Object System.Drawing.Font("Microsoft YaHei UI", [float](14.0 * $scale), [System.Drawing.FontStyle]::Bold)
    $subFont = New-Object System.Drawing.Font("Microsoft YaHei UI", [float](6.7 * $scale), [System.Drawing.FontStyle]::Regular)
    $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(244, 241, 235))
    $mutedBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(179, 174, 164))

    $g.DrawString("REPLAY ATELIER", $tagFont, $accentBrush, [float](16 * $scale), [float](58 * $scale))
    $g.DrawString("回放工坊", $titleFont, $whiteBrush, [float](15 * $scale), [float](76 * $scale))
    $g.DrawString("育苗小学 · 众神之父赐予我视野", $subFont, $mutedBrush, [float](16 * $scale), [float](106 * $scale))

    $tagFont.Dispose(); $titleFont.Dispose(); $subFont.Dispose()
    $accentBrush.Dispose(); $whiteBrush.Dispose(); $mutedBrush.Dispose()
    $g.Dispose()
    $bmp.Save($destPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
    $bmp.Dispose()
}

function New-SmallWizardBmp([string]$destPath, [int]$w, [int]$h) {
    $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic

    $g.Clear([System.Drawing.Color]::FromArgb(25, 27, 31))
    $pad = [int]($w * 0.14)
    if (Test-Path $logoPath) {
        $logo = [System.Drawing.Image]::FromFile($logoPath)
        $g.DrawImage($logo, $pad, $pad, $w - $pad * 2, $h - $pad * 2)
        $logo.Dispose()
    }
    $g.Dispose()
    $bmp.Save($destPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
    $bmp.Dispose()
}

New-LargeWizardBmp (Join-Path $outDir "wizard-large.bmp") 328 628
New-LargeWizardBmp (Join-Path $outDir "wizard-large-100.bmp") 164 314
New-SmallWizardBmp (Join-Path $outDir "wizard-small.bmp") 110 116
New-SmallWizardBmp (Join-Path $outDir "wizard-small-100.bmp") 55 58
Write-Host "Wizard bitmaps generated in $outDir"
