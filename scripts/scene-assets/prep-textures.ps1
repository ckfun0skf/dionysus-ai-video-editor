# Scene Phase 6 (#361): the character textures at 1024 px as JPEG (quality 85) for scripts/scene-assets/build.mjs.
# Windows PowerShell (System.Drawing). Usage: powershell -File scripts/scene-assets/prep-textures.ps1 <downloads>
param([string]$Src)
Add-Type -AssemblyName System.Drawing
$base = Join-Path $Src "ubc\Universal Base Characters[Standard]\Base Characters\Godot - UE"
$out = Join-Path $Src "prep"
New-Item -ItemType Directory -Force $out | Out-Null
$jobs = @{ "female.jpg" = "T_Superhero_Female_Dark_BaseColor.png"; "male.jpg" = "T_Superhero_Male_Dark.png"; "hair1.jpg" = "T_Hair_1_BaseColor.png"; "hair2.jpg" = "T_Hair_2_BaseColor.png"; "eye.jpg" = "T_Eye_Brown.png" }
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }
$params = New-Object System.Drawing.Imaging.EncoderParameters(1)
$params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]85)
foreach ($k in $jobs.Keys) {
  $img = [System.Drawing.Image]::FromFile((Join-Path $base $jobs[$k]))
  $size = [Math]::Min(1024, $img.Width)
  if ($k -eq "eye.jpg") { $size = [Math]::Min(256, $img.Width) }
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($img, 0, 0, $size, $size)
  $bmp.Save((Join-Path $out $k), $codec, $params)
  $g.Dispose(); $bmp.Dispose(); $img.Dispose()
  Write-Output "$k $size"
}
# Outfits (Quaternius "Modular Character Outfits - Fantasy"): the outfit and skin colour maps.
$ob = Join-Path $Src "outfits\x\Modular Character Outfits - Fantasy[Standard]\Exports\glTF (Godot-Unreal)\Outfits"
$more = @{ "peasant.jpg" = "T_Peasant_BaseColor.png"; "ranger.jpg" = "T_Ranger_BaseColor.png"; "skin-female.jpg" = "T_Regular_Female_Dark_BaseColor.png"; "skin-male.jpg" = "T_Regular_Male_Dark_BaseColor.png" }
foreach ($k in $more.Keys) {
  $img = [System.Drawing.Image]::FromFile((Join-Path $ob $more[$k]))
  $size = [Math]::Min(1024, $img.Width)
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($img, 0, 0, $size, $size)
  $bmp.Save((Join-Path $out $k), $codec, $params)
  $g.Dispose(); $bmp.Dispose(); $img.Dispose()
  Write-Output "$k $size"
}
