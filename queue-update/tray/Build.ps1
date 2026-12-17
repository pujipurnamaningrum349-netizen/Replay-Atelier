$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$arguments = @(
    '/nologo','/platform:x64','/target:winexe','/codepage:65001',
    "/win32icon:$PSScriptRoot\Replay-Atelier.ico",
    "/win32manifest:$PSScriptRoot\ReplayAtelier.manifest",
    '/reference:System.Drawing.dll','/reference:System.Windows.Forms.dll','/reference:System.Net.Http.dll',
    '/reference:System.Web.Extensions.dll',
    "/reference:$root\Microsoft.Web.WebView2.Core.dll",
    "/reference:$root\Microsoft.Web.WebView2.WinForms.dll",
    "/out:$PSScriptRoot\Replay-Atelier.exe",
    "$PSScriptRoot\ReplayAtelier.cs", "$PSScriptRoot\DesktopClose.cs"
)
& $compiler @arguments
if ($LASTEXITCODE) { throw "Desktop build failed." }
(Get-Item "$PSScriptRoot\Replay-Atelier.exe").VersionInfo | Select-Object FileVersion, FileDescription
