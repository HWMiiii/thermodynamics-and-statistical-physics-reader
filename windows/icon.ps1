$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$artwork = @()
$dimens = @(16,24,32,48,64,128,256)
foreach($dim in $dimens){
    $bmp = [Drawing.Bitmap]::new($dim,$dim)
    $g=[Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode=[Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.ScaleTransform([single]($dim/256.0),[single]($dim/256.0))
    $bg=[Drawing.Drawing2D.GraphicsPath]::new()
    $bg.AddArc(6,6,90,90,180,90)
    $bg.AddArc(160,6,90,90,270,90)
    $bg.AddArc(160,160,90,90,0,90)
    $bg.AddArc(6,160,90,90,90,90)
    $bg.CloseFigure()
    $ink=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(17,91,86))
    $dot=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(241,173,89))
    $g.FillPath($ink,$bg)
    $g.FillEllipse($dot,109,101,38,38)
    $pen=[Drawing.Pen]::new([Drawing.Color]::FromArgb(255,251,228),[single]23)
    $pen.StartCap=$pen.EndCap=[Drawing.Drawing2D.LineCap]::Round
    $pen.LineJoin=[Drawing.Drawing2D.LineJoin]::Round
    $mark=[Drawing.Drawing2D.GraphicsPath]::new()
    $mark.AddLine(55,193,103,193)
    $mark.AddBezier(103,193,101,170,60,162,60,119)
    $mark.AddBezier(60,119,60,31,196,31,196,119)
    $mark.AddBezier(196,119,196,162,155,170,153,193)
    $mark.AddLine(153,193,201,193)
    $g.DrawPath($pen,$mark)
    $blob=[IO.MemoryStream]::new()
    $bmp.Save($blob,[Drawing.Imaging.ImageFormat]::Png)
    $artwork+=,$blob.ToArray()
    foreach($disposable in @($blob,$mark,$pen,$dot,$ink,$bg,$g,$bmp)){$disposable.Dispose()}
}
$writer=[IO.BinaryWriter]::new([IO.File]::Create((Join-Path $PSScriptRoot 'build\reader.ico')))
try {
    $writer.Write([Int16]0); $writer.Write([Int16]1); $writer.Write([Int16]$dimens.Count)
    $offset=6+16*$dimens.Count
    for($i=0;$i -lt $dimens.Count;$i++){
        $size=[byte]($dimens[$i]%256)
        $writer.Write($size); $writer.Write($size); $writer.Write([Int16]0)
        $writer.Write([Int16]1); $writer.Write([Int16]32)
        $writer.Write([int]$artwork[$i].Length); $writer.Write([int]$offset)
        $offset+=$artwork[$i].Length
    }
    foreach($blob in $artwork){$writer.Write([byte[]]$blob)}
} finally {$writer.Dispose()}
