$ErrorActionPreference='Stop'
$qa=Join-Path $PSScriptRoot ("qa-"+[Guid]::NewGuid().ToString("N").Substring(0,6))
New-Item -ItemType Directory -Path $qa | Out-Null
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$source = (Get-Content -Raw -Encoding utf8 "$PSScriptRoot\ReplayAtelier.cs").Replace("await StartAtelier(); };"+[char]10+"        InitializeDesktopClose();","await TestWindow(); };"+[char]10+"        InitializeDesktopClose();").Replace("19872",$env:CAPTION_PORT)
if (!$source.Contains("await TestWindow()")){throw 'No test injection'}
$source=$source.Replace('StartPosition = FormStartPosition.CenterScreen;', 'StartPosition = FormStartPosition.Manual; Location = new Point(-10000, -10000); ShowInTaskbar=false;')
$source | Set-Content -Encoding utf8 "$qa\ReplayAtelier.cs"
(Get-Content -Raw -Encoding utf8 "$PSScriptRoot\DesktopClose.cs").Replace('ReplayAtelier.Desktop.Show.19872','ReplayAtelier.Desktop.Test.28641') | Set-Content -Encoding utf8 "$qa\DesktopClose.cs"
New-Item -ItemType Directory -Path "$qa\web"|Out-Null
Copy-Item -LiteralPath "$root\web\yumiao.png" -Destination "$qa\web"
Copy-Item "$root\Microsoft.Web.WebView2.*.dll","$root\WebView2Loader.dll" -Destination $qa
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /codepage:65001 "/out:$qa\test.exe" "/win32icon:$PSScriptRoot\Replay-Atelier.ico" "/win32manifest:$PSScriptRoot\ReplayAtelier.manifest" /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll "/reference:$qa\Microsoft.Web.WebView2.Core.dll" "/reference:$qa\Microsoft.Web.WebView2.WinForms.dll" "$qa\ReplayAtelier.cs" "$qa\DesktopClose.cs" "$PSScriptRoot\CaptionTest.cs"
if ($LASTEXITCODE){throw 'qa build failed'}
$test=Start-Process -FilePath "$qa\test.exe" -WorkingDirectory $qa -WindowStyle Hidden -PassThru
$qa
if (!$test.WaitForExit(30000)) {Get-Content -LiteralPath "$qa\qa.log"; throw "Timed out"}
Get-Content -LiteralPath "$qa\qa.log"
if (!(Select-String -SimpleMatch -Path "$qa\qa.log" -Pattern 'PASS' -Quiet)) {throw 'QA failed'}
