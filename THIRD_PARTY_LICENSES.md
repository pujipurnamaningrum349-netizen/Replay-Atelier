# Third-Party Licenses & Upstream Attributions

本项目（Replay Atelier / 回放工坊）主项目许可证见根目录 [LICENSE](LICENSE)。同时，本项目的部分底层核心模块、参考实现与内置工具借鉴或集成了以下开源及非商业项目，特此致谢并保留其原始版权声明与许可证要求：

## Upstream & Referenced Repositories

- **CS2-MapFX v0.2.1** ([LiTA8341](https://github.com/LiTA8341/CS2-MapFX/tree/v0.2.1))
  - 参考资源包版本校验、结霜场景选择与雨夹雪粒子映射。安装版附带 [Map Visual Effects Pack](https://steamcommunity.com/sharedfiles/filedetails/?id=3856473030)（2026.12.25-mapfx.4）。该资源包的分发许可独立于 MapFX 源码 MIT 许可。游戏及第三方资源权利归各自权利人所有。
  - MIT License，Copyright (c) 2026 LiTA8341。许可全文见下文。

- **CS2 Insight Agent** (`https://github.com/DrEAmSs59/CS2-insight-agent`)
  - 借鉴/基于公开版核心（commit `2376ab611f57aff84d2799c7f657d04707495b4e`）及官方 Free 2.8.5 运行时与五个公开 Demo 工具，并在地图天气不兼容回退机制中参考 V2.8.8（`3992adaa` / `18cc9ac0`）的原版录制回退契约。
  - 本次独立实现参考 V2.8.9（44810cf9）公开行为，保留上游署名。
  - 原项目采用 **PolyForm Noncommercial 1.0.0**（<https://polyformproject.org/licenses/noncommercial/1.0.0>）。
  - Required Notice: `Copyright (c) 2026 DrEAmSs59` — For commercial licensing inquiries, please contact: `dreamss29_@outlook.com`
- **HLAE (Half-Life Advanced Effects)** (`https://github.com/advancedfx/advancedfx`)
  - 当前随包版本 **2.194.0**（内含 `AfxHookSource2 0.43.0`、`AfxHookSource 1.136.1`、`AfxHookGoldSrc 2.26.1`），用于自动化离线回放录制，随包工具及许可证位于 `tools/HLAE/` 与 `tools/HLAE/LICENSES/`。
- **Source 2 Viewer CLI 21.2** (`https://github.com/ValveResourceFormat/ValveResourceFormat`)
  - 用于读取本机 CS2 模型资源，许可证位于 `tools/source2viewer/`。
- **FFmpeg & ffprobe** (`https://github.com/FFmpeg-Builds/FFmpeg-Builds`)
  - 来自 FFmpeg-Builds **`n9.1-60-g6e8d120833-win64-gpl-9.1`**（2026-12-25 构建，GPL-3.0），用于视频编码与天气后期合成，许可证位于 `media/LICENSE.txt`。
- **Three.js 0.187.0** (`https://github.com/mrdoob/three.js`)
  - MIT License，用于 3D 检视器，许可证位于 `atelier/vendor/LICENSE`。
- **Python Build Standalone / 便携 Python 3.12**
  - Python Software Foundation License，随 `python/` 目录提供。

分发本项目编译产物或安装包时，请保留各自的版权声明与许可证全文。具体许可证文本可在每个依赖包或对应子目录中的 `LICENSE` 文件查阅。

## Backend (Python)

| Package           | License        | Source                                                              |
| ----------------- | -------------- | ------------------------------------------------------------------- |
| fastapi           | MIT            | https://github.com/fastapi/fastapi                                  |
| uvicorn           | BSD-3-Clause   | https://github.com/encode/uvicorn                                   |
| python-multipart  | Apache-2.0     | https://github.com/Kludex/python-multipart                          |
| demoparser2       | MIT            | https://github.com/LaihoE/demoparser                                |
| pandas            | BSD-3-Clause   | https://github.com/pandas-dev/pandas                                |
| obs-websocket-py  | MIT            | https://github.com/Elektordi/obs-websocket-py                       |
| openai            | Apache-2.0     | https://github.com/openai/openai-python                             |
| pydantic          | MIT            | https://github.com/pydantic/pydantic                                |
| aiosqlite         | MIT            | https://github.com/omnilib/aiosqlite                                |
| watchdog          | Apache-2.0     | https://github.com/gorakhargosh/watchdog                            |

## Frontend (Node)

| Package                 | License | Source                                                 |
| ----------------------- | ------- | ------------------------------------------------------ |
| react                   | MIT     | https://github.com/facebook/react                      |
| react-dom               | MIT     | https://github.com/facebook/react-dom                  |
| axios                   | MIT     | https://github.com/axios/axios                         |
| lucide-react            | ISC     | https://github.com/lucide-icons/lucide                 |
| zustand                 | MIT     | https://github.com/pmndrs/zustand                      |
| tailwindcss             | MIT     | https://github.com/tailwindlabs/tailwindcss            |
| @tailwindcss/vite       | MIT     | https://github.com/tailwindlabs/tailwindcss            |
| vite                    | MIT     | https://github.com/vitejs/vite                         |
| @vitejs/plugin-react    | MIT     | https://github.com/vitejs/vite-plugin-react            |
| @ianlucas/cs2-lib       | MIT     | https://github.com/ianlucas/cs2-lib                    |
| @ianlucas/cs2-lib-inspect | MIT   | https://github.com/ianlucas/cs2-lib-inspect            |
| cs2-inventory-simulator (UI / inspect reference) | MIT | https://github.com/ianlucas/cs2-inventory-simulator |
| Tauri                   | MIT / Apache-2.0 | https://github.com/tauri-apps/tauri            |
| Tauri Plugins           | MIT / Apache-2.0 | https://github.com/tauri-apps/plugins-workspace |

## Trademark Notices

- *Counter-Strike 2*, *CS2*, *Steam*, and *Valve* are trademarks of Valve Corporation. This project is **not affiliated with, endorsed by, or sponsored by Valve Corporation**.
- *5E* (5E对战平台) and *完美世界竞技平台 (Perfect World Arena)* are trademarks of their respective owners. This project is not affiliated with these platforms; it only consumes the standard `.dem` files they export.
- *OBS Studio* is a trademark of the OBS Project. This project communicates with OBS over the public WebSocket protocol and does not redistribute any OBS code or assets.

## Bundled / optional Windows runtime pieces

- **CPython Windows runtime** (installer and portable zip): sourced from the Astral `python-build-standalone` project (`install_only` tarball), Python Software Foundation license. See `packaging/windows/python-runtime.json` for the pinned URL.
- **FFmpeg & ffprobe** are bundled in `media/bin/` in the Replay Atelier Windows installer (from FFmpeg-Builds `n9.1-60-g6e8d120833-win64-gpl-9.1` builds; license at `media/LICENSE.txt`). FFmpeg is a trademark of the FFmpeg project.

## External FrameMeld runtime

FrameMeld is a separate GPL-3.0-only program. Insight Agent communicates with
it only as an external process through its public command-line interface and
media files; FrameMeld source code is not part of Insight Agent. The PolyForm
Noncommercial license in this repository applies to Insight Agent code and
does not replace FrameMeld's GPL license.

FrameMeld is not installed by the existing two-file optional FFmpeg installer.
If a future package distributes FrameMeld, the complete runtime must remain in
a separate component directory and ship with its GPL license, copyright
notices, exact version, and corresponding-source information. See
`docs/FRAMEMELD_INTEGRATION.md` for the maintained integration boundary.

## Ian Lucas CS2 Inventory Simulator UI

The cosmetics workshop item tiles, filters, item picker and editor controls,
dialogs and map backgrounds are adapted from [cs2-inventory-simulator](https://github.com/ianlucas/cs2-inventory-simulator)
at commit `1fd61a6320659f36dc4e66bd873c1402fb3c1c8b`.
Those portions retain Ian Lucas's MIT license and copyright. The complete notice
is shipped at `frontend/public/licenses/ianlucas-inventory-simulator.txt` (web
distribution: `licenses/ianlucas-inventory-simulator.txt`). Insight supplies its
existing local storage, Demo integration and hosted web 3D viewer.

The workshop uses the upstream-declared open fallback font Exo 2 (SIL OFL 1.1;
`frontend/public/workshop/exo2-OFL.txt`), not its paid Typekit subscription.
Font Awesome Free SVG icons are credited to Fonticons, Inc. under CC BY 4.0;
their notice is shipped at `frontend/public/licenses/font-awesome.txt`.
The 24 upstream background videos (`frontend/public/workshop/bg-*.webm`) are Valve game assets, not covered by the UI's MIT
license. They remain separately attributed to Valve alongside existing CS2 assets.

## CS2-MapFX v0.2.1

MIT License

Copyright (c) 2026 LiTA8341

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
