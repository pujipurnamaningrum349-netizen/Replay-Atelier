param(
    [switch]$SkipBuild,
    [switch]$FastCompression,
    [switch]$SandboxTest,
    [switch]$KeepStage
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..").Path
$version = (Get-Content "$root\backend\app\release_version.txt" -Raw).Trim()
if ($version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { throw 'Use a three-part release version, e.g. 2.9.1' }
$numericVersion = "$version.0"
$dist = Join-Path $root 'dist'
$buildId = [guid]::NewGuid().ToString('N')
$work = Join-Path $dist "build-$buildId"
$stage = Join-Path $work 'stage'
New-Item -ItemType Directory -Path $stage -Force | Out-Null
$iscc = @(
    $env:INNO_SETUP_COMPILER,
    "$root\..\Inno Setup 6\ISCC.exe",
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe",
    "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (!$iscc) { throw 'Install Inno Setup 6 or set INNO_SETUP_COMPILER.' }
$bootstrap="$PSScriptRoot\InstallerDependencies\MicrosoftEdgeWebview2Setup.exe"
$signature=Get-AuthenticodeSignature -LiteralPath $bootstrap
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notlike '*Microsoft Corporation*') {throw 'WebView2 bootstrapper signature verification failed'}
if ((Get-Content "$root\queue-update\frontend\package.json" -Raw | ConvertFrom-Json).version -ne $version) {throw 'Frontend version mismatch'}
$exe="$root\Replay-Atelier.exe"
if (!$SkipBuild) {
    & "$root\queue-update\tray\Build.ps1"
    $exe="$root\queue-update\tray\Replay-Atelier.exe"
    Push-Location "$root\queue-update\frontend"
    try {
        & .\node_modules\.bin\vite.cmd build
        if ($LASTEXITCODE) {throw 'Web build failed'}
    } finally { Pop-Location }
}
if ((Get-Item $exe).VersionInfo.FileVersion -ne $numericVersion) {throw 'Desktop version mismatch'}
Copy-Item -LiteralPath $exe -Destination $stage
foreach ($file in @('launch_atelier.py','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','Replay-Atelier-black-a258fb0c.ico','LICENSE','LICENSE.zh-CN.txt','THIRD_PARTY_LICENSES.md','使用说明.md')) {
    Copy-Item -LiteralPath "$root\$file" -Destination $stage
}
foreach ($dir in @('atelier','backend','desktop-licenses','media','pov','python','tools','web')) {
    $options=@('/E','/R:1','/W:1','/XJ','/NFL','/NDL','/NJH','/NJS','/NC','/NS','/XF','*.pyc','*.bak','*.log','*.db','*.sqlite*','*.dem','.env*','cs2-insight.config.json','/XD','__pycache__','.pytest_cache','.git','local-data')
    if ($dir -eq 'web' -and !$SkipBuild) { $options += "$root\web\assets" }
    & robocopy "$root\$dir" "$stage\$dir" @options | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Staging failed for $dir" }
}
if (!$SkipBuild) {
    Copy-Item -LiteralPath "$root\queue-update\frontend\dist\assets" -Destination "$stage\web\assets" -Recurse
    Copy-Item -LiteralPath "$root\queue-update\frontend\dist\index.html" -Destination "$stage\web" -Force
}
foreach ($file in @('python\python.exe','media\bin\ffmpeg.exe','media\bin\ffprobe.exe','tools\HLAE\HLAE.exe','tools\source2viewer\Source2Viewer-CLI.exe','web\index.html','web\yumiao.png','backend\app\main.py','backend\app\ffmpeg_baseline.json')) {
    if (!(Test-Path -LiteralPath "$stage\$file")) {throw "Missing required file $file"}
}
$ffmpegBaseline = (Get-Content -LiteralPath "$stage\backend\app\ffmpeg_baseline.json" -Raw -Encoding UTF8 | ConvertFrom-Json).reference_version
if (!$ffmpegBaseline) { throw 'Missing reference_version in ffmpeg_baseline.json' }
foreach ($bin in @('ffmpeg.exe','ffprobe.exe')) {
    $srcBin = Join-Path $root "media\bin\$bin"
    $stageBin = Join-Path $stage "media\bin\$bin"
    if ((Get-FileHash -LiteralPath $stageBin -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $srcBin -Algorithm SHA256).Hash) {
        throw "Staged $bin hash mismatch against source"
    }
    $verOutput = @(& $stageBin -version 2>&1)
    $verLine = if ($verOutput.Count -gt 0) { [string]$verOutput[0] } else { '' }
    if ($LASTEXITCODE -ne 0 -or $verLine -notlike "*$ffmpegBaseline*") {
        throw "Staged $bin version mismatch (exit=$LASTEXITCODE, expected $ffmpegBaseline): $verLine"
    }
    Write-Host "Verified $verLine"
}
foreach ($match in [regex]::Matches((Get-Content "$stage\web\index.html" -Raw),'\./assets/([^"]+)')) {
    if (!(Test-Path -LiteralPath "$stage\web\assets\$($match.Groups[1].Value)")) {throw 'Missing web resource'}
}
# Keep the authorized resource in the installer only.
$weatherPack = Join-Path $stage 'pov\weather_effects\map_visual_effects.vpk'
if (!(Test-Path -LiteralPath $weatherPack -PathType Leaf) -or
    (Get-FileHash -LiteralPath $weatherPack -Algorithm SHA256).Hash -ne 'cca8d90420f94e8b5c2544c143cbafc5e39ad822d4605fe373baf178127d9d46') {
    throw 'Missing or invalid MapFX 2026.12.25-mapfx.4. Provide the authorized inner map_visual_effects.vpk in pov\weather_effects.'
}
$opts=@('/Qp',"/DMyAppVersion=$version","/DMyAppNumericVersion=$numericVersion","/DStageDir=$stage","/DOutputDir=$work")
if ($FastCompression) { $opts+='/DFastCompression=1' }
if ($SandboxTest) { $opts+="/DSandboxId=ReplayAtelier-Test-$buildId" }
& $iscc @opts "$PSScriptRoot\Replay-Atelier.iss"
if ($LASTEXITCODE) {throw 'Inno compilation failed'}
$name="Replay-Atelier-Setup-$version.exe"
$setup=Join-Path $work $name
& "$PSScriptRoot\build_wizard.ps1" -Engine "$work\Replay-Atelier-Engine-$version.exe" -Output $setup
if ($SandboxTest) { $buildId | Set-Content "$work\isolated-$buildId.txt" }
if (!$SandboxTest) {
    Add-Type -AssemblyName Microsoft.VisualBasic
    $distFull = [System.IO.Path]::GetFullPath($dist).TrimEnd('\')
    function Move-DistItemToRecycleBin([string]$Path, [string]$Label) {
        $full = [System.IO.Path]::GetFullPath($Path)
        if (!$full.StartsWith("$distFull\", [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Refusing to clean path outside dist: $full"
        }
        $item = Get-Item -LiteralPath $full -Force -ErrorAction Stop
        if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            Write-Warning "Skipping reparse point during cleanup: $full"
            return [int64]0
        }
        if ($item.PSIsContainer) {
            $bytes = [int64]((Get-ChildItem -LiteralPath $full -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum)
            [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($full, 'OnlyErrorDialogs', 'SendToRecycleBin')
        } else {
            $bytes = [int64]$item.Length
            [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($full, 'OnlyErrorDialogs', 'SendToRecycleBin')
        }
        Write-Host ("Recycled [{0}] {1} ({2:N2} MB)" -f $Label, $item.Name, ($bytes / 1MB))
        return $bytes
    }

    $builtItem = Get-Item -LiteralPath $setup -Force
    $builtSize = [int64]$builtItem.Length
    $builtHash = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($builtItem.VersionInfo.FileVersion -ne $numericVersion) {
        throw "Built installer version mismatch: $($builtItem.VersionInfo.FileVersion)"
    }

    $finalSetup = Join-Path $dist $name
    $tempSetup = Join-Path $dist "$name.tmp-$buildId"
    try {
        Copy-Item -LiteralPath $setup -Destination $tempSetup -Force
        $tempItem = Get-Item -LiteralPath $tempSetup -Force
        $tempHash = (Get-FileHash -LiteralPath $tempSetup -Algorithm SHA256).Hash.ToLowerInvariant()
        if ([int64]$tempItem.Length -ne $builtSize -or $tempHash -ne $builtHash -or $tempItem.VersionInfo.FileVersion -ne $numericVersion) {
            throw 'Copied installer verification failed'
        }
    } catch {
        if (Test-Path -LiteralPath $tempSetup) { Remove-Item -LiteralPath $tempSetup -Force }
        throw
    }

    $cleanedCount = 0
    $cleanedBytes = [int64]0
    if (Test-Path -LiteralPath $finalSetup -PathType Leaf) {
        $cleanedBytes += Move-DistItemToRecycleBin -Path $finalSetup -Label 'superseded-installer'
        $cleanedCount++
    }
    Move-Item -LiteralPath $tempSetup -Destination $finalSetup -Force
    $setup = $finalSetup
    $finalItem = Get-Item -LiteralPath $setup -Force
    $hash = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
    if ([int64]$finalItem.Length -ne $builtSize -or $hash -ne $builtHash) {
        throw 'Final installer verification failed after swap'
    }
    "$hash  $name" | Set-Content -Encoding ascii "$dist\SHA256SUMS.txt"
    $sumLine = (Get-Content -LiteralPath "$dist\SHA256SUMS.txt" -Raw).Trim()
    if ($sumLine -cne "$hash  $name") {
        throw "SHA256SUMS.txt verification failed: $sumLine"
    }

    # Cleanup runs only after the new installer and SHA256SUMS.txt are verified.
    if (!$KeepStage -and (Test-Path -LiteralPath $work)) {
        $cleanedBytes += Move-DistItemToRecycleBin -Path $work -Label 'build-staging'
        $cleanedCount++
    }
    Get-ChildItem -LiteralPath $dist -Force | ForEach-Object {
        if (!$_.PSIsContainer -and $_.Name -cne $name -and $_.Name -match '^Replay-Atelier-Setup-[0-9]+\.[0-9]+\.[0-9]+\.exe$') {
            $cleanedBytes += Move-DistItemToRecycleBin -Path $_.FullName -Label 'old-installer'
            $cleanedCount++
        } elseif ($_.PSIsContainer -and $_.FullName -ine $work -and $_.Name -match '^build-[0-9a-f]{32}$') {
            $isolatedMarkers = @(Get-ChildItem -LiteralPath $_.FullName -Filter 'isolated-*.txt' -File -ErrorAction SilentlyContinue)
            if ($isolatedMarkers.Count -eq 0) {
                $cleanedBytes += Move-DistItemToRecycleBin -Path $_.FullName -Label 'orphan-staging'
                $cleanedCount++
            } else {
                Write-Host "Retained sandbox build dir: $($_.Name)"
            }
        }
    }
    Write-Host ("Cleanup summary: recycled={0} items, freed={1:N2} MB" -f $cleanedCount, ($cleanedBytes / 1MB))
}
Write-Host "Built $setup"

