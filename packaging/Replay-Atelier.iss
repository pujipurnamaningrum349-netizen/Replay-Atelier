#ifndef MyAppVersion
  #define MyAppVersion "2.8.5-atelier.40"
#endif
#ifndef MyAppNumericVersion
  #define MyAppNumericVersion "2.8.5.40"
#endif
#ifndef StageDir
  #define StageDir "..\dist\stage"
#endif
#ifndef OutputDir
  #define OutputDir "..\dist"
#endif

[Setup]
#ifdef SandboxId
AppId={#SandboxId}
UninstallDisplayName=Replay Atelier Setup Test {#SandboxId}
#else
AppId={{8F6D4A1C-3E9B-4A2E-9F11-2D7A5E1C4B88}
UninstallDisplayName=Replay Atelier
#endif
AppName=回放工坊 (Replay Atelier)
AppVerName=回放工坊 {#MyAppVersion}
AppVersion={#MyAppVersion}
AppPublisher=Sunrise
AppPublisherURL=https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier
AppSupportURL=https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/issues
AppUpdatesURL=https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/releases
DefaultDirName={localappdata}\Programs\Replay-Atelier
DefaultGroupName=回放工坊 (Replay Atelier)
UsePreviousAppDir=yes
AllowNoIcons=yes
DisableStartupPrompt=yes
LicenseFile=..\LICENSE
InfoBeforeFile=installer-notes.txt
OutputDir={#OutputDir}
OutputBaseFilename=Replay-Atelier-Engine-{#MyAppVersion}
SetupIconFile=..\Replay-Atelier-black-a258fb0c.ico
UninstallDisplayIcon={app}\Replay-Atelier.exe
VersionInfoVersion={#MyAppNumericVersion}
VersionInfoProductName=Replay Atelier
VersionInfoDescription=Replay Atelier Installer
#ifdef FastCompression
Compression=lzma2/fast
#else
Compression=lzma2/normal
#endif
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
ShowLanguageDialog=no
WizardStyle=modern dynamic
WizardImageFile=wizard-large-100.bmp,wizard-large.bmp
WizardSmallImageFile=wizard-small-100.bmp,wizard-small.bmp
DisableWelcomePage=no
DisableDirPage=no
DisableProgramGroupPage=yes
AppMutex=Local\ReplayAtelier.Installer.Mutex
CloseApplications=yes
CloseApplicationsFilter=Replay-Atelier.exe,python.exe
RestartApplications=no

[Languages]
Name: "chinesesimplified"; MessagesFile: "ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
chinesesimplified.RuntimeStatus=正在安装 Microsoft Edge WebView2 运行环境，请保持网络连接…
english.RuntimeStatus=Installing Microsoft Edge WebView2 Runtime. Keep an Internet connection available...
chinesesimplified.RuntimeFailure=运行环境安装未完成。请确认网络可用后重试，或先安装 Microsoft Edge WebView2 Runtime。
english.RuntimeFailure=Runtime installation did not complete. Check your Internet connection and retry, or install Microsoft Edge WebView2 Runtime first.
chinesesimplified.DesktopIconTask=创建桌面快捷方式
english.DesktopIconTask=Create a desktop shortcut
chinesesimplified.PreserveDataNote=覆盖升级将自动保留 local-data 中的 Demo 与录制数据。
english.PreserveDataNote=Upgrading will automatically preserve your Demos and recordings in local-data.

[Tasks]
Name: "desktopicon"; Description: "{cm:DesktopIconTask}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "InstallerDependencies\MicrosoftEdgeWebview2Setup.exe"; Flags: dontcopy
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\回放工坊 (Replay Atelier)"; Filename: "{app}\Replay-Atelier.exe"; IconFilename: "{app}\Replay-Atelier-black-a258fb0c.ico"
Name: "{group}\卸载 回放工坊"; Filename: "{uninstallexe}"
Name: "{autodesktop}\回放工坊"; Filename: "{app}\Replay-Atelier.exe"; IconFilename: "{app}\Replay-Atelier-black-a258fb0c.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\Replay-Atelier.exe"; Description: "{cm:LaunchProgram,回放工坊 (Replay Atelier)}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Replay-Atelier.exe"; Flags: nowait skipifnotsilent; Check: ShouldLaunch

[Code]
function ShouldLaunch: Boolean;
var I: Integer;
begin
  Result := True;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), '/NOLAUNCH') = 0 then Result := False;
end;

procedure InitializeWizard();
begin
  WizardForm.WelcomeLabel2.Caption :=
    WizardForm.WelcomeLabel2.Caption + #13#10#13#10 +
    CustomMessage('PreserveDataNote');
end;

function HasRuntime: Boolean;
var Version: String;
begin
  Result := (RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'))
    or (RegQueryStringValue(HKLM32, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'))
    or (RegQueryStringValue(HKLM64, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var ResultCode: Integer;
begin
  Result := '';
  if not HasRuntime then begin
    WizardForm.StatusLabel.Caption := CustomMessage('RuntimeStatus');
    ExtractTemporaryFile('MicrosoftEdgeWebview2Setup.exe');
    if not Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebview2Setup.exe'), '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
      Result := CustomMessage('RuntimeFailure')
    else if not HasRuntime then
      Result := CustomMessage('RuntimeFailure');
  end;
end;
