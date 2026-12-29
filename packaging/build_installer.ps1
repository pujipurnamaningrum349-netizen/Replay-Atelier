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
foreach ($file in @('python\python.exe','media\bin\ffmpeg.exe','media\bin\ffprobe.exe','tools\HLAE\HLAE.exe','tools\source2viewer\Source2Viewer-CLI.exe','web\index.html','web\yumiao.png','backend\app\main.py')) {
    if (!(Test-Path -LiteralPath "$stage\$file")) {throw "Missing required file $file"}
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
    Copy-Item -LiteralPath $setup -Destination $dist -Force
    $setup=Join-Path $dist $name
    $hash=(Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $name" | Set-Content -Encoding ascii "$dist\SHA256SUMS.txt"
    if (!$KeepStage -and (Test-Path -LiteralPath $work)) {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}
Write-Host "Built $setup"

