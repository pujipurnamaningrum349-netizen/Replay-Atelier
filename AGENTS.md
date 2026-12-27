# 回放工坊开发与同步约定

## 单一源码真源与本机同步

- **唯一源码真源（推荐绑定为 Antigravity Project 工作区）**：`C:\GitHub\Replay-Atelier`（`origin` 指向 `https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier.git`，分支 `main`）
- **本机运行目录（仅作运行部署目标）**：`C:\Users\123\AppData\Local\Programs\Replay-Atelier`（桌面快捷方式实际启动的独立程序，无 Git 远端）
- **所有源码、配置与文档修改一律先在 `C:\GitHub\Replay-Atelier` 中完成。**
- 每次改动完成后，运行同步脚本将变更同步到本机运行目录，避免出现代差：
  - 预览差异：`powershell -ExecutionPolicy Bypass -File packaging\sync_to_local.ps1 -DryRun`
  - 执行同步：`powershell -ExecutionPolicy Bypass -File packaging\sync_to_local.ps1`
  - 校验零代差：`powershell -ExecutionPolicy Bypass -File packaging\sync_to_local.ps1 -CheckOnly`
  - 仅在明确需要时使用 -CleanStaleWebAssets。先配合 -DryRun 查看候选清单。该选项只将未发现静态引用的带哈希 JS/CSS 移入运行目录 backups\web-assets 下的独立备份文件夹，普通同步不清理。检查包含 JS、CSS 和清单中的间接引用，运行时拼接的路径仍需人工核对。
- 同步脚本严格遵循安全规则：
  - 严禁镜像删除，保留目标目录中的个人数据、录像、Demo、数据库、日志、运行环境与安装包。
  - 排除 `.git`、`local-data`、`data`、`dist`、`media`、`tools`、`python`、`node_modules`、缓存目录、`*.exe`、`*.dll`、`*.db`、密钥与本机配置。
  - `queue-update` 同步活跃的 `tray`、`frontend` 源码和前端构建所需的 `backend/app/features/lite_cut/contracts` 下的 `lite_cut_effect_contract.json`、`lite_cut_project_contract.json`。两份 JSON 应与根目录后端的对应文件一致。
  - 排除常见密钥、凭据、.env 文件及 cs2-insight.config.json 等本机配置。自定义敏感文件应放在独立的数据目录。
  - 对比文本文件时自动忽略 LF/CRLF 换行符差异。

## 目录结构与验证

- 后端源码：`backend/app`
- 前端源码：`queue-update/frontend/src`
- 桌面启动器源码：`queue-update/tray`
- 启动器实际加载的前端页面：`web/index.html` 及 `web/assets`（修改前端后先在隔离目录验证构建，确认后同步到 `web/` 并执行 `sync_to_local.ps1`）
- 本地验证：
  - 使用桌面版自带的 `C:\Users\123\AppData\Local\Programs\Replay-Atelier\python\python.exe -B docs\test_local_update.py`（在 `C:\GitHub\Replay-Atelier` 根目录运行，设置 `CS2_INSIGHT_DATA_DIR` 指向临时测试目录）
  - `node --test pov/radar.test.cjs`
  - 前端目录运行 Vitest 与 Vite（输出到新临时目录）
- 测试不要自动启动 CS2。不要把安装包版本、启动器文件版本和 Git HEAD 混为一谈。

## 网络代理

- 本机对外联网使用 XSUS，保留 `HTTP_PROXY`、`HTTPS_PROXY` 和 `ALL_PROXY` 指向 `http://127.0.0.1:12450` 以及已有的 `NO_PROXY` 本地例外。网络失败先检查 XSUS、端口和代理 HTTPS 连通性。

## 发布与上传流程

- 公开版本号统一使用三段数字，例如 `2.9.5`；GitHub 标签使用 `v2.9.5`；安装包命名为 `Replay-Atelier-Setup-2.9.5.exe`。不再追加 `-atelier.数字` 或第四段数字。Windows 内部文件版本的第四段固定为 `0`。保留对旧版本的升级兼容。
- 每次更新先改 `C:\GitHub\Replay-Atelier` 中的版本并做完自动化测试，执行 `packaging\sync_to_local.ps1` 同步到桌面运行目录后交给用户试用。手动验收覆盖混合批次、重试、改名和迟进场、换边饰品及 HUD。
- **等用户明确确认本次改动测试通过并授权后，才可以制作安装包、提交/推送 GitHub 或发布更新。** 自动化测试通过不代表用户已经验收。
- 构建安装包时使用 `packaging\build_installer.ps1`（读取 `backend\app\release_version.txt`，使用独立 stage 暂存，输出 `dist\Replay-Atelier-Setup-X.Y.Z.exe` 和 `dist\SHA256SUMS.txt`），用 `Get-FileHash` 复核 SHA256 并隔离测试安装与数据保留。
- 发布前核实提交与标签对应正确源码版本，再用 GitHub Desktop 核对变更或经明确授权用 `gh release create` / `gh release upload` 上传安装包与校验文件，明确指定仓库和标签，避免覆盖同名资产。
