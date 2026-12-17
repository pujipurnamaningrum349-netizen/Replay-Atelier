param([string]$Engine,[string]$Output,[switch]$Test)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$version=(Get-Content "$root\backend\app\release_version.txt" -Raw).Trim()
$numeric=$version.Replace('-atelier.','.')
$icon="$root\Replay-Atelier-black-a258fb0c.ico"
$csc="$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$manifest="$PSScriptRoot\SetupLauncher.manifest"
$code="$PSScriptRoot\SetupLauncher.cs"
if (!(Select-String -SimpleMatch "Version=""$version""" $code) -or !(Select-String -SimpleMatch "version=""$numeric""" $manifest)) {throw 'Wizard version mismatch'}
$opts=@('/nologo','/codepage:65001','/optimize+','/platform:x64','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll',
  "/win32icon:$icon","/win32manifest:$manifest","/resource:$root\web\cs2-insight-logo.png,BrandLogo","/resource:$icon,BrandIcon",
  "/resource:$root\LICENSE,LicenseText","/resource:$root\LICENSE.zh-CN.txt,LicenseTextZh")
if($Test){
  $preview="$root\dist\preview"
  New-Item -ItemType Directory -Force $preview|Out-Null
  & $csc @opts /target:exe /main:SetupDesignTests "/out:$preview\Verify.exe" $code "$PSScriptRoot\SetupDesignTests.cs"
  if($LASTEXITCODE){throw 'Wizard test compilation failed'}
  & "$preview\Verify.exe" $preview
  if($LASTEXITCODE){throw 'Wizard design check failed'}
} else {
  if(!$Engine -or !$Output){throw 'Engine and Output are required'}
  & $csc @opts /target:winexe /main:BrandedSetup "/resource:$Engine,SetupEngine" "/out:$Output" $code
  if($LASTEXITCODE -or (Get-Item $Output).VersionInfo.FileVersion -ne $numeric){throw 'Wizard compilation failed'}
}

