# 回放工坊 · Replay Atelier

Windows x64 CS2 Demo 管理、高光分析、2D 回放、HLAE 自动化录制、游戏内天气与 3D 检视桌面端应用。

## 核心功能

- **Demo 库与筛选**：支持按 3 杀 / 4 杀 / 5 杀、账号、备注、收藏夹分类管理本地 `.dem`，自动监听下载目录入库。
- **高光分析与击杀连录**：自动提取高光与失误片段，支持击杀连录、智能合并、OBS 一键连接与录制队列。
- **回放工坊（Replay Atelier）**：内置 Three.js 3D PBR 检视器、HLAE 自动队列录制（支持天气预设与自动合成 MP4）、游戏内天气与后期合成。
- **开机自动检查 GitHub 更新**：每次启动在后台自动检查 GitHub Releases 最新版本，支持优先使用 GitHub，网络异常时可使用镜像，弹窗展示仓库连通性测试与更新日志，点击即可自动下载安装包并覆盖升级（自动保留 `local-data/` 个人录像与设置）。

## 安装与打包

1. 前往本仓库 [Releases](https://github.com/pujipurnamaningrum349-netizen/Replay-Atelier/releases) 下载最新 `Replay-Atelier-Setup-<version>.exe` 安装运行。
2. 覆盖安装或通过软件内「检查更新」自动升级时，会保留安装目录下 `local-data/` 中的全部个人数据。
3. 如需从源码自行打包安装包（需安装 Inno Setup 6、Node.js / pnpm、.NET Framework `csc.exe`，从已安装的正式版复制 `python/`、`media/`、`tools/` 和根目录的 WebView2 DLL。把微软签名的 `MicrosoftEdgeWebview2Setup.exe` 放进 `packaging/InstallerDependencies/`，在 `queue-update/frontend/` 运行 `pnpm install --frozen-lockfile` 安装依赖）：
   ```powershell
   powershell -ExecutionPolicy Bypass -File packaging\build_installer.ps1
   ```

安装向导支持中英文切换、选择安装目录和桌面快捷方式。缺少 WebView2 时需要联网安装微软运行环境。使用左下角「检查更新」查看当前和最新版本，或测试仓库连接。安装前从 GitHub 官方接口获取对应版本的 SHA-256，下载或复用本地文件时都会核验。无法核验时可到 Releases 页面手动查看。

![安装向导](docs/welcome.png)

![更新提示示例](docs/update.png)

## 源码架构

- `queue-update/tray/`：Windows 桌面壳（C# WinForms + WebView2，`Replay-Atelier.exe`）
- `queue-update/frontend/`：React + Vite + Tailwind CSS 前端源码（构建输出至 `web/`）
- `backend/`：FastAPI + Python 本地分析与录制服务
- `atelier/`：3D 检视与工坊独立页面
- `packaging/`：Inno Setup 6 安装包脚本（`Replay-Atelier.iss`）、向导视觉生成与构建脚本

## 开源致谢与参考仓库（Upstream & Attributions）

本项目的部分底层源码、工具链与界面实现借鉴或集成了以下项目，特此致谢：

- **[DrEAmSs59/CS2-insight-agent](https://github.com/DrEAmSs59/CS2-insight-agent)**：公开版核心框架与 5 个 Demo 辅助工具（PolyForm Noncommercial 1.0.0，`Copyright (c) 2026 DrEAmSs59`）
- **[advancedfx / HLAE](https://github.com/advancedfx/advancedfx)**：CS2 离线录制引擎
- **[ValveResourceFormat / Source 2 Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat)**：本机 CS2 模型资源解析 CLI
- **[BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds)**：FFmpeg / ffprobe 音视频合成
- **[mrdoob/three.js](https://github.com/mrdoob/three.js)**：WebGL 3D 检视器（MIT License）
- **[ianlucas/cs2-inventory-simulator](https://github.com/ianlucas/cs2-inventory-simulator)**：饰品工作坊界面与物品浏览参考（MIT License）

详细第三方许可与声明请见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。

## 许可证（License）

本项目采用 [Custom Non-Commercial No-Redistribution License](LICENSE)（`Copyright (c) 2026 Sunrise`），仅限个人非商业使用，未经许可禁止商业使用或再分发；上游与第三方组件的许可条款各自保留并见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
