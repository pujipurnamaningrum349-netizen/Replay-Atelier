; *** Inno Setup 6 Simplified Chinese messages ***

[LangOptions]
LanguageName=简体中文
LanguageID=$0804
LanguageCodePage=936
DialogFontName=Microsoft YaHei UI
DialogFontSize=9
WelcomeFontName=Microsoft YaHei UI
WelcomeFontSize=13

[Messages]
SetupAppTitle=安装
SetupWindowTitle=安装 - %1
UninstallAppTitle=卸载
UninstallAppFullTitle=卸载 %1

InformationTitle=提示
ConfirmTitle=确认
ErrorTitle=错误

SetupLdrStartupMessage=即将安装 %1，是否继续？
LdrCannotCreateTemp=无法创建临时文件，安装已中止
LdrCannotExecTemp=无法在临时目录中执行文件，安装已中止
HelpTextNote=

LastErrorMessage=%1。%n%n错误 %2：%3
SetupFileMissing=安装目录中缺少文件 %1。请修复问题或重新获取安装程序。
SetupFileCorrupt=安装文件已损坏，请重新获取安装程序。
SetupFileCorruptOrWrongVer=安装文件已损坏或与当前安装程序版本不兼容。
InvalidParameter=命令行中传递了无效参数：%n%n%1
SetupAlreadyRunning=安装程序已在运行中。
WindowsVersionNotSupported=此程序不支持您当前的 Windows 版本。
WindowsServicePackRequired=此程序需要 %1 Service Pack %2 或更高版本。
NotOnThisPlatform=此程序无法在 %1 上运行。
OnlyOnThisPlatform=此程序必须在 %1 上运行。
OnlyOnTheseArchitectures=此程序仅支持以下处理器架构的 Windows：%n%n%1
WinVersionTooLowError=此程序需要 %1 版本 %2 或更高版本。
WinVersionTooHighError=此程序无法安装在 %1 版本 %2 或更高版本上。
AdminPrivilegesRequired=安装此程序需要管理员权限。
PowerUserPrivilegesRequired=安装此程序需要管理员或 Power Users 组权限。
SetupAppRunningError=检测到 %1 正在运行。%n%n请先关闭所有相关窗口，然后点击“确定”继续，或点击“取消”退出。
UninstallAppRunningError=检测到 %1 正在运行。%n%n请先关闭所有相关窗口，然后点击“确定”继续，或点击“取消”退出。

PrivilegesRequiredOverrideTitle=选择安装模式
PrivilegesRequiredOverrideInstruction=选择安装模式
PrivilegesRequiredOverrideText1=可为所有用户安装 %1（需要管理员权限），或仅为您当前用户安装。
PrivilegesRequiredOverrideText2=可仅为您当前用户安装 %1，或为所有用户安装（需要管理员权限）。
PrivilegesRequiredOverrideAllUsers=为所有用户安装(&A)
PrivilegesRequiredOverrideAllUsersRecommended=为所有用户安装(&A)（推荐）
PrivilegesRequiredOverrideCurrentUser=仅为当前用户安装(&M)
PrivilegesRequiredOverrideCurrentUserRecommended=仅为当前用户安装(&M)（推荐）

ErrorCreatingDir=无法创建目录“%1”
ErrorTooManyFilesInDir=无法在目录“%1”中创建文件，因为该目录包含的文件过多

ExitSetupTitle=退出安装
ExitSetupMessage=安装尚未完成。如果现在退出，程序将不会被安装。%n%n您可以稍后再次运行安装程序。%n%n确定要退出安装吗？
AboutSetupMenuItem=关于安装程序(&A)...
AboutSetupTitle=关于安装程序
AboutSetupMessage=%1 版本 %2%n%3%n%n%1 主页：%n%4
AboutSetupNote=
TranslatorNote=

ButtonBack=< 上一步(&B)
ButtonNext=下一步(&N) >
ButtonInstall=安装(&I)
ButtonOK=确定
ButtonCancel=取消
ButtonYes=是(&Y)
ButtonYesToAll=全部是(&A)
ButtonNo=否(&N)
ButtonNoToAll=全部否(&O)
ButtonFinish=完成(&F)
ButtonBrowse=浏览(&B)...
ButtonWizardBrowse=浏览(&R)...
ButtonNewFolder=新建文件夹(&M)

SelectLanguageTitle=选择安装语言
SelectLanguageLabel=请选择安装过程中使用的语言。

ClickNext=点击“下一步”继续，或点击“取消”退出安装。
BeveledLabel=Replay Atelier · 回放工坊
BrowseDialogTitle=浏览文件夹
BrowseDialogLabel=请在下方列表中选择一个文件夹，然后点击“确定”。
NewFolderName=新建文件夹

WelcomeLabel1=欢迎使用 [name] 安装向导
WelcomeLabel2=本向导将在您的电脑上安装 [name/ver]。%n%n建议在继续之前关闭正在运行的回放工坊窗口。

WizardLicense=许可协议
LicenseLabel=在继续之前，请阅读以下重要信息。
LicenseLabel3=请仔细阅读以下许可协议。您必须接受协议条款才能继续安装。
LicenseAccepted=我接受协议(&A)
LicenseNotAccepted=我不接受协议(&D)

WizardInfoBefore=重要说明
InfoBeforeLabel=继续安装前请阅读以下说明。
InfoBeforeClickLabel=阅读完毕后，点击“下一步”继续。
WizardInfoAfter=信息
InfoAfterLabel=安装完成前请阅读以下信息。
InfoAfterClickLabel=点击“下一步”继续。

WizardSelectDir=选择安装位置
SelectDirDesc=您希望将 [name] 安装到哪里？
SelectDirLabel3=安装程序将把 [name] 安装到以下文件夹中。
SelectDirBrowseLabel=点击“下一步”继续。如需安装到其他路径，请点击“浏览”。
DiskSpaceGBLabel=至少需要 [gb] GB 可用磁盘空间。
DiskSpaceMBLabel=至少需要 [mb] MB 可用磁盘空间。
CannotInstallToNetworkDrive=不能安装到网络驱动器。
CannotInstallToUNCPath=不能安装到 UNC 网络路径。
InvalidPath=请输入带盘符的完整路径，例如：%n%nC:\APP
InvalidDrive=所选驱动器不存在或无法访问，请重新选择。
DiskSpaceWarningTitle=磁盘空间不足
DiskSpaceWarning=安装至少需要 %1 KB 可用空间，但当前磁盘仅剩 %2 KB。%n%n是否仍要继续？
DirNameTooLong=文件夹路径过长。
InvalidDirName=文件夹名称无效。
BadDirName32=文件夹名称不能包含以下字符：%n%n%1
DirExistsTitle=文件夹已存在
DirExists=文件夹：%n%n%1%n%n已经存在。是否继续安装到该文件夹（升级时会自动保留个人数据）？
DirDoesntExistTitle=文件夹不存在
DirDoesntExist=文件夹：%n%n%1%n%n尚不存在。是否创建该文件夹？

WizardSelectTasks=选择附加任务
SelectTasksDesc=还需要执行哪些附加操作？
SelectTasksLabel2=请选择在安装 [name] 时要执行的附加任务，然后点击“下一步”。

WizardReady=准备安装
ReadyLabel1=安装程序已准备好在您的电脑上安装 [name]。
ReadyLabel2a=点击“安装”开始安装，或点击“上一步”检查并修改设置。
ReadyLabel2b=点击“安装”继续安装。
ReadyMemoUserInfo=用户信息：
ReadyMemoDir=目标安装路径：
ReadyMemoType=安装类型：
ReadyMemoComponents=已选组件：
ReadyMemoGroup=开始菜单文件夹：
ReadyMemoTasks=附加任务：

WizardPreparing=正在准备安装
PreparingDesc=正在准备安装 [name]。
PreviousInstallNotCompleted=此前程序的安装/卸载尚未完成，需要重启电脑以完成操作。
CannotContinue=安装无法继续，请点击“取消”退出。
ApplicationsFound=检测到以下程序正在占用需要更新的文件，建议允许安装程序自动关闭它们。
ApplicationsFound2=检测到以下程序正在占用需要更新的文件，建议自动关闭它们。
CloseApplications=自动关闭相关程序(&A)
DontCloseApplications=不要关闭(&D)
ErrorCloseApplications=无法自动关闭占用文件的程序，请手动退出后再继续。
PrepareToInstallNeedsRestart=需要重启电脑以完成安装，是否立即重启？

WizardInstalling=正在安装
InstallingLabel=正在安装 [name]，请稍候…

FinishedHeadingLabel=已完成 [name] 安装向导
FinishedLabelNoIcons=已在您的电脑上安装 [name]。
FinishedLabel=已在您的电脑上安装 [name]，可通过快捷方式启动程序。
ClickFinish=点击“完成”退出安装向导。
FinishedRestartLabel=需要重启电脑以完成 [name] 的安装，是否立即重启？
FinishedRestartMessage=需要重启电脑以完成 [name] 的安装。%n%n是否立即重启？
ShowReadmeCheck=查看说明文档
YesRadio=是，立即重启(&Y)
NoRadio=否，稍后手动重启(&N)
RunEntryExec=立即启动 %1
RunEntryShellExec=查看 %1

SetupAborted=安装未完成。%n%n请解决问题后重新运行安装程序。
AbortRetryIgnoreSelectAction=选择操作
AbortRetryIgnoreRetry=重试(&T)
AbortRetryIgnoreIgnore=忽略并继续(&I)
AbortRetryIgnoreCancel=取消安装
RetryCancelSelectAction=选择操作
RetryCancelRetry=重试(&T)
RetryCancelCancel=取消

StatusClosingApplications=正在关闭运行中的程序…
StatusCreateDirs=正在创建目录…
StatusExtractFiles=正在解压文件…
StatusDownloadFiles=正在下载文件…
StatusCreateIcons=正在创建快捷方式…
StatusCreateIniEntries=正在写入配置…
StatusCreateRegistryEntries=正在写入注册表…
StatusRegisterFiles=正在注册文件…
StatusSavingUninstall=正在生成卸载信息…
StatusRunProgram=正在完成安装…
StatusRestartingApplications=正在重启程序…
StatusRollback=正在回滚更改…

ErrorInternal2=内部错误：%1
ErrorFunctionFailedNoCode=%1 失败
ErrorFunctionFailed=%1 失败；代码 %2
ErrorFunctionFailedWithMessage=%1 失败；代码 %2。%n%3
ErrorExecutingProgram=无法执行文件：%n%1

ErrorRegOpenKey=无法打开注册表项：%n%1\%2
ErrorRegCreateKey=无法创建注册表项：%n%1\%2
ErrorRegWriteKey=无法写入注册表项：%n%1\%2
ErrorIniEntry=无法写入 INI 文件“%1”。

FileAbortRetryIgnoreSkipNotRecommended=跳过此文件（不推荐）(&S)
FileAbortRetryIgnoreIgnoreNotRecommended=忽略错误并继续（不推荐）(&I)
SourceIsCorrupted=源文件已损坏
SourceDoesntExist=源文件“%1”不存在
ErrorCopying=复制文件时出错：
ErrorExtracting=解压文件时出错：
ErrorReplacingExistingFile=替换现有文件时出错：

UninstallDisplayNameMark=%1 (%2)
UninstallDisplayNameMarks=%1 (%2, %3)
UninstallDisplayNameMark32Bit=32位
UninstallDisplayNameMark64Bit=64位
UninstallDisplayNameMarkAllUsers=所有用户
UninstallDisplayNameMarkCurrentUser=当前用户

UninstallNotFound=文件“%1”不存在，无法卸载。
UninstallOpenError=无法打开文件“%1”，无法卸载。
ConfirmUninstall=确定要彻底卸载 %1 及其程序文件吗？（不会删除您的 local-data 个人录像数据，如需清理可手动删除目录）
UninstallOnlyOnWin64=此程序只能在 64 位 Windows 上卸载。
OnlyAdminCanUninstall=需要管理员权限才能卸载此程序。
UninstallStatusLabel=正在从您的电脑移除 %1，请稍候…
UninstalledAll=%1 已成功卸载。
UninstalledMost=%1 卸载完成，部分残留文件可手动删除。
UninstalledAndNeedsRestart=需要重启电脑以完成 %1 的卸载，是否立即重启？
WizardUninstalling=正在卸载
StatusUninstalling=正在卸载 %1…

ShutdownBlockReasonInstallingApp=正在安装 %1。
ShutdownBlockReasonUninstallingApp=正在卸载 %1。

[CustomMessages]
NameAndVersion=%1 版本 %2
AdditionalIcons=附加快捷方式：
CreateDesktopIcon=创建桌面快捷方式(&D)
CreateQuickLaunchIcon=创建快速启动快捷方式(&Q)
ProgramOnTheWeb=%1 主页
UninstallProgram=卸载 %1
LaunchProgram=启动 %1
