param([Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{32}$')][string]$BuildId)
$ErrorActionPreference='Stop'
$dir=(Resolve-Path "$PSScriptRoot\..\dist\build-$BuildId").Path
$target="$dir\测试 安装"
$version=(Get-Content "$PSScriptRoot\..\backend\app\release_version.txt" -Raw).Trim()
$setup="$dir\Replay-Atelier-Setup-$version.exe"
$key="HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ReplayAtelier-Test-$($BuildId)_is1"
if (!(Test-Path "$dir\isolated-$BuildId.txt") -or (Test-Path $target) -or (Test-Path $key)){throw 'Only a fresh, isolated test build is allowed'}
function Invoke-SetupTest($program,$arguments){
    $proc=Start-Process -FilePath $program -ArgumentList $arguments -WindowStyle Hidden -PassThru -Wait
    if($proc.ExitCode){throw "Setup failed with exit $($proc.ExitCode)"}
}
foreach($run in 1,2){
    $lang=if($run -eq 1){'chinesesimplified'}else{'english'}
    Invoke-SetupTest $setup "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOLAUNCH /NOICONS /TASKS="""" /LANG=$lang /DIR=""$target"" /LOG=""$dir\install-$run.log"""
    if ((Get-ItemProperty $key).InstallLocation.TrimEnd('\') -ne $target) {throw 'Unexpected install location'}
    foreach($f in 'Replay-Atelier.exe','web\index.html','LICENSE','LICENSE.zh-CN.txt','backend\app\update_info.py','backend\app\ffmpeg_baseline.json','media\bin\ffmpeg.exe','media\bin\ffprobe.exe','pov\weather_effects\map_visual_effects.vpk','python\python.exe','tools\HLAE\HLAE.exe'){
        if ((Get-FileHash "$target\$f").Hash -ne (Get-FileHash "$dir\stage\$f").Hash){throw "Mismatch $f"}
    }
    if($run -eq 1){
        if((Test-Path "$target\local-data") -or (Test-Path "$target\data\cs2-insight.db")) {throw 'Personal data found'}
        New-Item -ItemType Directory "$target\local-data"|Out-Null
        $BuildId|Set-Content "$target\local-data\keep.txt"
    }
    if ((Get-Content "$target\local-data\keep.txt") -ne $BuildId){throw 'User settings not preserved'}
    Write-Output "PASS install $run"
}
Invoke-SetupTest "$target\unins000.exe" "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=""$dir\uninstall.log"""
if((Test-Path $key) -or (Test-Path "$target\Replay-Atelier.exe") -or (Get-Content "$target\local-data\keep.txt") -ne $BuildId){throw 'Uninstall check failed'}
Write-Output 'PASS uninstall kept fixture'
