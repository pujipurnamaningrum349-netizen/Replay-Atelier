# 回放工坊 · Replay Atelier

**把一场 CS2 Demo 里的几次击杀，录成可以直接剪辑的 MP4。** 在 Windows 上按玩家找到比赛，回看时间线，选好视角和片段，再交给录制队列。想换个角度或补一段雨景时，可以从成片回到原 Demo，只重录选中的部分。

[下载 Windows x64 安装版](https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/releases/latest) · [版本记录](https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/releases) · [反馈问题](https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/issues) · [使用说明](使用说明.md)

> **从 v2.9.8 开始，安装版内置 MapFX 雨雪资源。** 本机 CS2 地图版本匹配即可使用，无需另外订阅创意工坊。已订阅的用户可以保留原来的订阅。旧版用户请下载新版安装包覆盖升级。

[安装与升级](#安装与升级) · [录第一条视频](#录第一条视频) · [选段重录](#选段重录) · [天气与地图](#天气与地图) · [常见问题](#常见问题) · [开发与构建](#开发与构建)

## 安装与升级

[下载最新 Windows 安装包](https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/releases/latest/download/Replay-Atelier-Setup.exe) · [打开发布页核对版本与校验值](https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/releases/latest)

从 2.9.10 开始，自动更新会比较 GitHub 和第三方镜像的实际下载速度。大文件下载较慢时，更新器会尝试最多四路并行下载。只想使用 GitHub 时，在「设置 → 更新镜像」选择「仅 GitHub」。旧版首次升级仍使用原有下载器，遇到卡顿可从上方链接手动覆盖安装。

通用下载名 `Replay-Atelier-Setup.exe` 与同一版带版本号的安装包内容相同。手动校验通用下载时，请将文件改为 `SHA256SUMS.txt` 中的版本文件名。

1. 打开 [最新发布页](https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/releases/latest)，在 **Assets** 中下载 `Replay-Atelier-Setup-版本号.exe`。GitHub 自动生成的 Source code 压缩包只包含源码，缺少桌面运行环境和完整天气包。
2. 运行安装向导，选择语言和安装位置。安装版带有 Python、HLAE、FFmpeg、ffprobe 和 Source 2 Viewer。缺少 Microsoft Edge WebView2 Runtime 时，安装向导需要联网补装。
3. 打开「上手指南」检查录制环境。游戏装在其他 Steam 库时，在设置里选择实际的 `game\bin\win64\cs2.exe`。
4. 已安装的用户可以在左下角点击「检查更新」。如果旧版下载停在 0%，可手动下载新版并选回**原安装目录**覆盖安装。升级时会保留 `local-data`，重要 Demo 和成片建议另行备份。

### 老版本能看到新版，点击下载却提示无法核验

GitHub 的接口可能暂时限制同一网络出口的请求。2.9.8 及更早版本此时仍能看到新版，但会在启动下载前停止。无需卸载、清空数据或填写 GitHub 令牌。

1. 打开 [最新发布页](https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/releases/latest)，下载官方安装包 `Replay-Atelier-Setup-版本号.exe`（需要手动核验时同时下载同页的 `SHA256SUMS.txt`）。
2. 等待录制和回放结束，退出回放工坊，运行安装包并选择原安装目录。
3. 重新打开「检查更新」，确认已升级到最新版，再查看 Demo 库和已生成的素材。

<details>
<summary>查看安装向导和更新提示示例</summary>

![安装向导示例](docs/welcome.png)

![更新提示示例](docs/update.png)

</details>

<details>
<summary>手动核对下载文件的 SHA-256</summary>

在发布页下载同一版本的安装包和 `SHA256SUMS.txt`，将两者放入同一文件夹。在该文件夹中打开 PowerShell 并执行以下命令。显示 `True` 表示校验一致。

```powershell
$expected, $file = (Get-Content -LiteralPath .\SHA256SUMS.txt -First 1) -split '\s+', 2
(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -eq $expected
```

如果结果为 `False`，请先核对版本号，再从发布页重新下载。软件内更新也会校验安装包。

</details>

## 录第一条视频

第一次建议选一段几秒钟的击杀，先用 **原版地图、60 FPS、HLAE 内录** 跑通整个流程，再提高帧率或添加天气。

| 步骤 | 在哪里操作 | 怎么做 |
| --- | --- | --- |
| 1. 导入比赛 | Demo 库 | 导入本地 `.dem` 或扫描目录，等待解析完成。 |
| 2. 找到玩家 | Demo 库 | 搜玩家名、Steam ID、文件名或备注。可叠加地图和 3 杀、4 杀、5 杀筛选。 |
| 3. 选片段 | Demo 分析 | 打开比赛，选玩家和回合。通过 2D 回放确认位置与时间，在时间线上选击杀或整回合并加入队列。 |
| 4. 调画面 | 录制队列 | 确认视角、击杀范围、前后留白、帧率、画面比例、地图材质和玩家语音。 |
| 5. 开始录制 | 录制队列 | 保持 Steam 登录，退出手动打开的 CS2，点击「开始录制」。等待离线回放、采集和视频合成完成。 |
| 6. 找到成片 | 已生成的素材 | 预览、改名、收藏或打开文件位置。继续制作时，可到「合集工作台」或 LiteCut 处理视频。 |

**录制只用于本地离线回放。** 使用 HLAE 或临时天气资源期间，请勿进入在线比赛。等待本次回放正常退出并完成恢复，再从 Steam 启动游戏。

### 选择录制方式

| 方式 | 适合什么情况 | 开始前要做什么 |
| --- | --- | --- |
| HLAE 内录 | 批量生成 MP4，按帧采集，选择 60、120、144 或 240 FPS | 使用内置工具即可。分辨率、帧率和时长都会影响临时文件大小，请预留磁盘空间。 |
| OBS | 已有自己的场景、来源或音频设置 | 另行安装 OBS，在「上手指南」选择配置 OBS，检查 WebSocket 连接和录制路径。 |

HLAE 的「全后台」会尝试静音 Windows 中的 CS2 播放会话，内录音轨仍可保留游戏声音。「玩家语音」控制的是成片中收录哪些玩家的语音。两项可以分别调整。

## 选段重录

例如，五杀集锦中只有第三杀起点太晚，可以只重录这一段。

1. 在「已生成的素材」中找到原视频，点「选段重录」。如果原视频保存了多个独立片段，勾选对应片段。若五杀已经连成一段，在这一段里重新指定起止时间。
2. 选玩家视角，按 Tick 精调起止点，或用半秒步进微调。天气、天空、X 光、HUD、语音等可逐段修改，也可以把参数同步到已选片段。
3. 将选中片段送回队列。开始前仍可点「调整片段」。选段重录会保留原成片，方便比较两次结果。

| 队列中的操作 | 用途 |
| --- | --- |
| 智能合并、全部分开、全部连录 | 控制相邻击杀之间是否保持连续画面。 |
| 接着录这批 | 当前任务录制中又加入一批片段时，安排这批在本轮结束后继续。需要持续追加时可打开「自动接续」。 |
| 一格、多格 | 调整正在录制列表的显示行数。也可以直接拖动分隔条自定高度。 |
| 此前录过相似片段 | 在同一 Demo、同一视角下，按击杀或死亡事件及时间重叠查找旧成片。可预览、关闭提示，或点「定位到已生成素材」跳到对应卡片。 |

选段重录依赖原始 Demo 和片段记录。旧视频缺少时间信息时，可回到 Demo 分析重新选段。改变录制参数可能需要重新启动游戏。

## 天气与地图

在「录制队列」底部的「地图材质」或高级播放选项中选择天气。v2.9.8 安装版随附 [MapFX](https://github.com/LiTA8341/CS2-MapFX) 的 [Map Visual Effects Pack](https://steamcommunity.com/sharedfiles/filedetails/?id=3856473030)，资源版本为 `2026.12.25-mapfx.4`。安装后这份资源约占 323 MiB。

| 模式 | 画面表现 |
| --- | --- |
| 原版 | 保留原地图天气，适合作为画面对照。 |
| 打蜡 | 调整受支持地图的地面反光，效果取决于地图和光照。 |
| 下雨 | 下雨粒子和湿润效果，武器、手套上可见水珠。 |
| 下雪 | 保留原地面，露天时武器、手套可出现霜纹。亮色皮肤上可能不明显。 |
| 雨夹雪 | 同时显示雨丝和雪花，武器、手套保留水珠。 |

**适配范围**包括 Dust II、Mirage、Cache、Inferno、Anubis、Ancient 和 Nuke。七张地图的下雨、下雪和雨夹雪均做过资源构建校验。Mirage 和 Inferno 另有 HLAE 离线实录与原版对照，详见[实测记录](docs/mapfx-2.9.7.md)。其余五张地图尚未完成同等范围的游戏内画面验证。Train 的降雪沿用单独的粒子方案。

**地图更新后**，程序会核对本机地图文件和资源清单。如果内置天气包不匹配，还会尝试已安装的兼容工坊包。录制队列与高级播放找不到合适的资源时会回退原版天气，保存的预设保持不变。独立天气工具会在启动前提示缺失资源。

## 管理 Demo 和素材

| 入口 | 适合做什么 |
| --- | --- |
| Demo 库 | 按地图、玩家、击杀数和备注查找比赛。地图下拉框可显示 Mirage、Dust II 等比赛常用名称，也可以在「设置 → 地图名称语言」选中文、英文或跟随界面。 |
| Demo 分析 | 查看计分板、逐回合数据、高光与失误，利用 2D 回放复盘移动和交战位置。 |
| 已生成的素材 | 预览、改名、查看录制参数、重新录制、定位磁盘文件。 |
| 收藏夹 | 按用途整理成片，例如「本周五杀」「待补镜头」。Demo 库里的比赛收藏单独管理。 |
| 合集工作台 | 把多条素材按顺序组合，配置转场、片头和片尾。 |
| LiteCut | 在时间线上编辑视频、音频和字幕。 |
| 饰品工坊与 3D 检视 | 浏览饰品与搭配方案，检查本地模型和材质。部分功能需要可选组件，详见[使用说明](使用说明.md)。 |

## 常见问题

### 搜不到某位玩家，或者旧 Demo 一直没数据

先查看该场比赛是否已解析。玩家搜索使用解析后的名单，可以试试昵称的一部分或 Steam ID。遇到同名玩家时优先使用 Steam ID。若一直没有结果，确认原 `.dem` 文件仍可访问，并检查导入和解析日志。

### 点击开始录制后没有进入回放

确认 Steam 已完成登录，退出之前手动启动的 CS2。在「上手指南」重新检测环境，检查游戏路径、录制引擎和剩余磁盘空间。先用原版天气录一小段，区分启动问题和地图资源问题。

### 明明选了下雨，画面却是晴天

先确认使用的是 v2.9.8 或更新的完整安装版，再看该地图是否在支持列表中。通过「打开日志目录」查找 `No compatible weather resources` 或 `MapFX`。反馈时附上地图、CS2 Build、天气选项和相关日志。请保留 Steam 管理的原始地图文件。

### 录制完成后声音不对

先区分成片音轨和桌面扬声器。成片里没有玩家说话时，检查「玩家语音」。如果 CS2 在异常退出后一直没声音，重新启动游戏，在 Windows 音量混合器里检查 CS2 的单独静音状态。

### 升级后在哪里找数据

使用原安装目录时，个人数据保存在 `local-data`。手动指定的 Demo 目录与视频导出目录可能位于其他磁盘。迁移电脑前，请关闭程序，备份这些目录和原始 Demo。仅复制成片无法恢复所有可编辑片段。

### 怎样反馈问题

到 [Issues](https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/issues) 写下软件版本、Windows 版本、复现步骤、实际结果和期望结果。录制问题请补充地图、录制方式、帧率与天气。附日志前请遮挡个人目录、账号、令牌和 OBS WebSocket 密码。

## 开发与构建

<details>
<summary>工程结构、运行依赖和验证命令</summary>

| 路径 | 作用 |
| --- | --- |
| `queue-update/tray/` | C# WinForms 和 WebView2 桌面启动器 |
| `queue-update/frontend/src/` | React、Vite、Tailwind CSS 界面源码 |
| `web/` | 桌面版实际加载的入口和静态资源 |
| `backend/app/` | Python、FastAPI、Demo 分析、录像队列与本地数据库 |
| `pov/` | HUD、地图清单、天气和配套资源 |
| `atelier/` | 独立工坊页面与 3D 检视 |
| `packaging/` | 安装向导、Inno Setup 脚本和隔离安装测试 |

准备 Windows x64、Inno Setup 6、Node.js、pnpm 和 .NET Framework 的 `csc.exe`。源码仓库不包含全部二进制依赖。可从已安装的正式版取得本地构建所需的 `python/`、`media/`、`tools/` 和根目录三个 WebView2 DLL，保持原目录结构。将微软签名的 `MicrosoftEdgeWebview2Setup.exe` 放在 `packaging/InstallerDependencies/`。

完整安装包还需要有相应使用和分发权限的内层资源文件 `pov/weather_effects/map_visual_effects.vpk`。打包脚本会检查其 SHA-256。仓库不单独提供这一文件。安装版的资源分发许可不授予第三方转发或重新打包的权利。

在仓库根目录打开 PowerShell。测试使用临时数据目录，不需要启动 CS2。

```powershell
$env:CS2_INSIGHT_DATA_DIR = Join-Path $env:TEMP ("atelier-test-" + [guid]::NewGuid())
.\python\python.exe -B docs\test_local_update.py
.\python\python.exe -B docs\test_update_fallback.py
.\python\python.exe -B docs\test_queue_compat.py
.\python\python.exe -B docs\test_mapfx.py
node --test pov/radar.test.cjs

Push-Location queue-update\frontend
pnpm install --frozen-lockfile
pnpm exec vitest run
pnpm exec vite build --outDir "$env:CS2_INSIGHT_DATA_DIR\web"
Pop-Location
```

当前源码树缺少 `queue-update/backend/tests/fixtures/lite_cut/` 下四份测试 JSON，完整 Vitest 套件会报告相关文件未加载。安装版运行时不依赖这些测试数据。

准备好依赖后运行以下命令。版本号来自 `backend/app/release_version.txt`，构建结果在 `dist/` 下，包括安装程序与 `SHA256SUMS.txt`。发布时另将同一个安装包以 `Replay-Atelier-Setup.exe` 为名上传，核对两份文件的 SHA-256 相同，以保持通用下载链接有效。

```powershell
powershell -ExecutionPolicy Bypass -File packaging\build_installer.ps1
```

</details>

## 致谢与第三方组件

感谢以下项目提供框架、工具和设计参考。

- **[LiTA8341 / CS2-MapFX](https://github.com/LiTA8341/CS2-MapFX)** 及 [Map Visual Effects Pack](https://steamcommunity.com/sharedfiles/filedetails/?id=3856473030) 提供天气实现参考与配套资源。
- **[DrEAmSs59/CS2-insight-agent](https://github.com/DrEAmSs59/CS2-insight-agent)** 公开版核心框架与 5 个 Demo 辅助工具（PolyForm Noncommercial 1.0.0，`Copyright (c) 2026 DrEAmSs59`）
- **[advancedfx / HLAE](https://github.com/advancedfx/advancedfx)** CS2 离线录制引擎
- **[ValveResourceFormat / Source 2 Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat)** 本机 CS2 模型资源解析 CLI
- **[BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds)** FFmpeg / ffprobe 音视频合成
- **[mrdoob/three.js](https://github.com/mrdoob/three.js)** WebGL 3D 检视器（MIT License）
- **[ianlucas/cs2-inventory-simulator](https://github.com/ianlucas/cs2-inventory-simulator)** 饰品工作坊界面与物品浏览参考（MIT License）

详细第三方许可与声明请见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。

## 使用许可

本项目采用 [Custom Non-Commercial No-Redistribution License](LICENSE)（`Copyright (c) 2026 Sunrise`），仅限个人非商业使用，未经许可禁止商业使用或再分发。上游与第三方组件的许可条款各自保留并见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
