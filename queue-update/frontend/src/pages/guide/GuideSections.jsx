import { isAtelierBuild } from "../../utils/atelierBuild";
import { useWorkshopComponent } from "../../hooks/useWorkshopComponent.js";
import { useLocaleStore } from "../../i18n/localeStore.js";
import { Gem, Film, ListVideo, Scissors, ChartNoAxesCombined, Eye, CloudRain, Layers3, Sparkles, Tag, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import API from "../../api/api";
import { getObsConfigStatus } from "../../api/obsConfigCenter";
import { useAppShell } from "../../context/AppShellContext";
import { hlaeReadiness, HlaeSetupSteps } from "../../components/HlaeSetup";
import { obsConfigHasIssues } from "../../utils/obsConfigHealth";
import { selectRecorder } from "../../stores/obsSetup";
import { useT } from "../../i18n/useT.js";
import {
  Clapperboard,
  Library,
  Package,
  SlidersHorizontal,
  Settings,
  RadioTower,
  CheckCircle2,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  ArrowRight,
} from "lucide-react";

function SetupChecklist() {
  const t = useT();
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const { recordingCaptureDefaults, batchRecording, saveRecordingCaptureDefaults, setProgressText, queue } = useAppShell();
  const atelier = isAtelierBuild();
  const preferredEngine = recordingCaptureDefaults?.engine;
  const [status, setStatus] = useState(null);
  const [obs, setObs] = useState("checking");
  const [checking, setChecking] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const revision = useRef(0);
  const refresh = useCallback(async (manual = false) => {
    const request = ++revision.current;
    if (manual) setRefreshing(true);
    try {
      const { data } = await API.get("/config/quick-check", { timeout: 12000 });
      if (request !== revision.current) return;
      setStatus(data);
      setChecking(false);
      if (!data?.obs_configured || (atelier && (preferredEngine ?? data.recording_engine) !== "obs")) {
        setObs("offline");
        return;
      }
      try {
        const result = await getObsConfigStatus();
        if (request === revision.current) setObs(!result?.obs_connected ? "offline" :
          obsConfigHasIssues(result) ? "review" : "ready");
      } catch {
        if (request === revision.current) setObs("unknown");
      }
    } catch {
      if (request === revision.current) {
        setStatus(null);
        setObs("unknown");
      }
    } finally {
      if (request === revision.current) {
        setChecking(false);
        setRefreshing(false);
      }
    }
  }, [atelier, preferredEngine]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => refresh(), 15000);
    return () => { ++revision.current; clearInterval(timer); };
  }, [refresh]);

  const native = atelier && (preferredEngine ?? status?.recording_engine ?? "hlae") === "hlae";
  const hlae = hlaeReadiness(status, en);
  const startInLibrary = native && !queue?.length && !batchRecording;
  const chooseMethod = (event, engine) => {
    if (!atelier || batchRecording || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    selectRecorder(engine);
    if (recordingCaptureDefaults?.engine !== engine) {
      void saveRecordingCaptureDefaults?.({ ...recordingCaptureDefaults, engine }).catch(() => {
        selectRecorder("hlae");
        setProgressText?.(t("obscfg.setup.saveFailed"), { isError:true });
      });
    }
  };
  const steamOk = status?.steam_running !== false;
  const hasSteamCheck = typeof status?.steam_running === "boolean";
  const pending = checking ? (en ? "Checking…" : "正在检测…") : (en ? "Check unavailable" : "暂时无法检测");
  const checks = [
    ...(hasSteamCheck ? [{
      key: "steam_running",
      label: en ? "Steam client" : "Steam 客户端",
      desc: en ? "Must be running and signed in before CS2 can launch demos or record" : "启动 CS2 播放或录制前必须保持 Steam 客户端运行并登录",
      required: true,
      isRuntimeCheck: true,
    }] : []),
    { key: "cs2_path_ok", label: t("guide.setupCs2Label"), desc: t("guide.setupCs2Desc"), tab: "paths", required: true },
    { key: "ffmpeg_ok", label: t("guide.setupFfmpegLabel"), desc: t("guide.setupFfmpegDesc"), tab: "video", required: native },
    { key: "ai_key_ok", label: t("guide.setupAiLabel"), desc: t("guide.setupAiDesc"), tab: "parse", required: false },
  ];
  const steamIssue = en ? "Start Steam client first" : "请先启动 Steam 客户端";
  const methods = [
    ...(atelier ? [{
      name: en ? "Built-in HLAE" : "HLAE 内录", engine: "hlae", icon: Clapperboard, primary: native,
      ready: hlae.ready, message: hlae.title, issue: hlae.title,
      description: en ? "Open a demo, select a player and queue the clips you want. Stay signed in to Steam and close any open CS2 session before recording."
        : "打开 Demo，选择玩家和片段并加入队列。录制前请保持 Steam 登录，退出手动打开的 CS2。",
    }] : []),
    {
      name: "OBS Studio", engine: "obs", icon: RadioTower, primary: !native,
      ready: !native && status?.cs2_path_ok && status?.obs_configured && obs === "ready" && steamOk,
      message: en ? "OBS is ready to record" : "您已可以用 OBS 录制",
      issue: native ? (en ? "Optional · Custom scenes and audio tracks" : "可选 · 自定义场景和音轨") : !steamOk ? steamIssue :
        obs === "review" ? (en ? "Review OBS settings" : "OBS 配置待检查") :
        obs === "unknown" ? (en ? "Connection unverified" : "暂时无法验证连接") :
        obs === "ready" ? (en ? "Check the CS2 path" : "请检查 CS2 路径") :
        obs === "checking" ? (en ? "Checking OBS…" : "正在检测 OBS…") :
        status?.obs_installed === false ? (en ? "OBS Studio not detected" : "未检测到 OBS Studio") :
        status?.obs_installed ? (en ? "Installed · Not connected" : "已检测到安装，等待连接") :
        (en ? "Connect and verify OBS" : "连接并检查 OBS"),
      description: en ? "Select OBS to check the installation and automatically connect and configure it according to your preferences."
        : "选择 OBS 后再检查安装情况，按你的偏好自动连接和配置。未安装时会提示你安装。",
      action: en ? "Select and set up OBS" : "选择并配置 OBS", to: "/settings?tab=video",
    },
  ];
  return <div className="guide-setup">
    <section>
      <h2>{en ? "Recording methods" : "录制方式"}</h2>
      <div className={atelier ? "guide-methods" : "grid flex-1"}>
        {methods.map(({ name, engine, icon: Icon, primary, ready, message, issue, description, action, to }) => (
          <article key={name} className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-cs2-border-subtle bg-cs2-bg-card p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Icon size={18} className="text-cs2-accent" aria-hidden />
              <h3 className="text-[15px] font-bold text-cs2-text-primary">{name}</h3>
              {primary && <span className="rounded bg-cs2-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-cs2-accent">{en ? "Default" : "当前默认"}</span>}
            </div>
            <div className={"flex items-center gap-1.5 text-xs font-medium " + (ready ? "text-cs2-emerald-on-surface" : "text-cs2-text-secondary")}>
              {ready ? <CheckCircle2 size={14} aria-hidden /> : <span className="mx-1 h-1.5 w-1.5 rounded-full bg-current" />}
              {!status && !(native && engine === "obs") ? pending : ready ? message : issue}
            </div>
            {engine === "hlae" && !ready ? <>
              <HlaeSetupSteps steps={hlae.steps} onReady={() => refresh(true)} />
              <button type="button" onClick={() => refresh(true)} disabled={checking || refreshing} aria-busy={refreshing}
                className="mt-auto inline-flex items-center gap-1 self-start text-xs font-semibold text-cs2-accent hover:underline disabled:opacity-60">
                <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} aria-hidden />
                {en ? "Check again" : "重新检测"}
              </button>
            </> : <>
              <p className="flex-1 text-xs leading-5 text-cs2-text-secondary">{description}</p>
              <Link to={ready ? (startInLibrary ? "/library" : "/queue") : to} onClick={event => {
                if (!primary || !ready) chooseMethod(event, engine);
              }} className="inline-flex items-center gap-1 self-start text-xs font-semibold text-cs2-accent hover:underline">
                {!ready ? action : startInLibrary ? (en ? "Open demo library" : "打开 Demo 库") :
                  primary || batchRecording ? (en ? "Open recording queue" : "前往录制队列") :
                  (en ? `Use ${name} and open queue` : `切换到 ${name} 并前往队列`)}<ArrowRight size={14} aria-hidden />
              </Link>
            </>}
          </article>
        ))}
      </div>
    </section>
    <section>
      <div className="flex items-start justify-between gap-2">
        <h2>{t("guide.checklistTitle")}</h2>
        <button type="button" onClick={() => refresh(true)} disabled={checking || refreshing} aria-busy={refreshing}
          className="inline-flex h-[26px] items-center gap-1.5 rounded-md px-2 text-xs text-cs2-text-secondary hover:bg-cs2-bg-hover disabled:opacity-60">
          <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} aria-hidden />{t("guide.checklistRefresh")}
        </button>
      </div>
      <ul className="guide-checks rounded-xl border border-cs2-border-subtle bg-cs2-bg-card">
        {checks.map(({ key, required, label, desc, tab, isRuntimeCheck }) => (
          <li key={key} className="guide-check">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-cs2-text-primary">{label}
                <span className="text-[11px] font-normal text-cs2-text-muted">{required ? t("guide.tagRequired") : t("guide.tagOptional")}</span>
              </div>
              <p className="mt-0.5 text-xs leading-4 text-cs2-text-secondary">{desc}</p>
            </div>
            {!status ? <span className="text-xs text-cs2-text-muted">{pending}</span> : status[key]
              ? <span className="inline-flex items-center gap-1 text-xs text-cs2-emerald-on-surface">
                  <CheckCircle2 size={14} aria-hidden />{en ? "Ready" : "已就绪"}
                </span>
              : isRuntimeCheck
              ? <button type="button" onClick={() => refresh(true)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-cs2-amber-on-surface hover:underline">
                  {en ? "Not running · Re-check" : "未启动 · 重新检测"}<RefreshCw size={12} aria-hidden />
                </button>
              : <Link to={"/settings?tab="+tab}
                  className={"inline-flex items-center gap-1 text-xs hover:underline "+(required ? "text-cs2-accent" : "text-cs2-text-secondary")}>
                  {required ? (en ? "Set up" : "去配置") : (en ? "Not set" : "未配置")}<ArrowRight size={13} aria-hidden />
                </Link>}
          </li>
        ))}
      </ul>
    </section>
  </div>;
}

function QuickStart() {
  const t = useT();
  return <section>
    <h2>{t("guide.quickStartTitle")}</h2>
    <ol className="guide-steps rounded-xl border border-cs2-border-subtle bg-cs2-bg-card">
      {[t("guide.step1"), t("guide.step2"), t("guide.step3"), t("guide.step4")].map((label, i) => <li key={i}>
        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-cs2-accent text-xs font-bold text-white">{i+1}</div>
        <span className="text-cs2-text-primary">{label}</span>
        {i < 3 && <ArrowRight size={15} aria-hidden />}
      </li>)}
    </ol>
  </section>;
}

// ─── Feature highlights (hidden gems for new users) ─────────────

function FeatureHighlights() {
  const installed = useWorkshopComponent();
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const items = [
    {
      to: "/params",
      icon: Eye,
      tag: en ? "Recommended" : "必看亮点",
      title: en ? "Normal POV mode (Experimental)" : "把观战画面变成平常的 POV",
      desc: en
        ? "Open Recording Params → Experimental features and enable POV to switch demo replay HUD into a clean first-person view with optional team/enemy voice, keystroke HUD, and auto-restore after exit."
        : "在「录制参数配置 → 实验性功能」里开启 POV 模式，可把 Demo 观战界面变成接近平常自己打游戏的第一人称 POV（更清爽的 HUD、可选队友/敌人/静音语音、键鼠按键显示等），录完会自动还原游戏文件。",
      action: en ? "Configure POV" : "去开启 POV",
      featured: true,
    },
    {
      to: "/queue",
      icon: CloudRain,
      tag: en ? "Atmosphere" : "氛围画面",
      title: en ? "Skybox, waxed floors & weather" : "天空盒、打蜡反光与雨雪效果",
      desc: en
        ? "In the recording queue bottom bar or Recording Params, swap the skybox or switch map appearance between default, waxed reflections, rain, snow and sleet. The installer includes MapFX weather assets. Supported map versions need no Workshop subscription."
        : "在录制队列底部快捷栏或参数页，可一键切换地图材质（原版 / 打蜡 / 下雨 / 下雪 / 雨夹雪）和替换天空盒。安装版内置 MapFX 天气资源，地图版本匹配即可使用，无需订阅创意工坊。",
      action: en ? "Open queue" : "去队列体验",
    },
    {
      to: "/queue",
      icon: Layers3,
      tag: en ? "Editing" : "连录与拼接",
      title: en ? "Smart merge, cross-demo stitch & free record" : "同局融合、跨局拼接与自由录制",
      desc: en
        ? "Merge multiple same-match kills into one continuous video, stitch clips across different demos into a single MP4, or pick any exact tick range with Free Recording."
        : "同局多条击杀可一键「同局融合」成一条视频，不同 Demo 也能「跨局拼接」成 1 个 MP4；想手动挑任意区间，点队列右上角「自由录制」。",
      action: en ? "Try in queue" : "去录制队列",
    },
    {
      to: "/queue",
      icon: Sparkles,
      tag: en ? "Perspectives" : "多视角与微调",
      title: en ? "Enemy POV replay, X-ray split & kill toggles" : "回看视角、X 光双录与单杀留白",
      desc: en
        ? "Select any queued clip to toggle individual kills, switch smart merge/split/continuous modes, adjust per-segment pre/post padding, add victim/killer replays, or compare with/without X-ray."
        : "点选队列里的片段，可勾选要录的击杀、切换「智能合并 / 全部分开 / 全部连录」、点击编号单独调留白，还能开启受害者/击杀者视角回看和 X 光双录对比。",
      action: en ? "Open queue" : "去调整片段",
    },
    {
      to: "/generated-media",
      icon: Tag,
      tag: en ? "Library" : "素材整理",
      title: en ? "Custom names & jump-to-kill" : "素材改名置顶与一键定位击杀",
      desc: en
        ? "Rename clips in Generated media so your custom title appears front and center. Expand Details to jump straight to any kill timestamp, or re-record with one click."
        : "在「已生成的素材」点「命名 / 分类」改成好记的名字后，自定义标题会直接放在最显眼位置；展开「详情」还能一键跳到每个击杀发生的时间点，或点击「重新录制」回炉调整。",
      action: en ? "Open media" : "查看已生成素材",
    },
    installed
      ? {
          to: "/cosmetics-workshop",
          icon: Gem,
          tag: en ? "Skins" : "饰品搭配",
          title: en ? "Cosmetics workshop" : "饰品工坊自由搭配",
          desc: en
            ? "Browse knives, gloves, and weapon skins and save reusable loadout schemes for your demo recordings."
            : "在「饰品工坊」浏览刀具、手套和枪皮并保存搭配方案，轻松打造专属高光画面。",
          action: en ? "Open workshop" : "打开饰品工坊",
        }
      : {
          to: "/library",
          icon: Zap,
          tag: en ? "Speed" : "更顺手",
          title: en ? "Background pre-analysis & safe queue" : "后台自动预分析与录制中选片",
          desc: en
            ? "Demos are pre-analyzed in the background so recording launches faster. While recording, you can keep adding clips without auto-starting them, inspect active items, or interrupt anytime."
            : "Demo 导入或打开后会在后台自动做兼容性预分析，点录制更快拉起游戏；录制中也可继续选片入队（默认不自动抢录），左侧分「正在录制」和「队列中」随时查看详情或中断。",
          action: en ? "Open library" : "去 Demo 库",
        },
  ];

  return (
    <section>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="!mb-0">{en ? "Helpful features you might miss" : "容易错过的实用功能"}</h2>
        <span className="text-xs text-cs2-text-muted">
          {en ? "Quick tips to get more out of Replay Atelier" : "刚开始用？这些隐藏功能能让成片效果和效率直接上一个台阶"}
        </span>
      </div>
      <div className="guide-highlights">
        {items.map(({ to, icon: Icon, tag, title, desc, action, featured }) => (
          <Link
            key={title}
            to={to}
            className={
              "group flex min-w-0 flex-col gap-2 rounded-xl border p-4 transition-colors " +
              (featured
                ? "border-cs2-accent/40 bg-cs2-accent-soft/50 hover:border-cs2-accent"
                : "border-cs2-border-subtle bg-cs2-bg-card hover:border-cs2-accent/40")
            }
          >
            <div className="flex items-center gap-2">
              <span
                className={
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg " +
                  (featured ? "bg-cs2-accent text-white" : "bg-cs2-accent-soft text-cs2-accent")
                }
              >
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-cs2-text-primary">{title}</span>
              <span className="shrink-0 rounded bg-cs2-bg-input px-1.5 py-0.5 text-[10.5px] font-medium text-cs2-text-secondary">
                {tag}
              </span>
            </div>
            <p className="flex-1 text-xs leading-5 text-cs2-text-secondary">{desc}</p>
            <span className="inline-flex items-center gap-1 self-start text-xs font-semibold text-cs2-accent group-hover:underline">
              {action}
              <ArrowRight size={13} aria-hidden />
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

// ─── Feature nav cards ──────────────────────────────────────────

function FeatureCards() {
  const t = useT();

  const installed = useWorkshopComponent();
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const NAV_CARDS = [
    { to: "/library", label: t("guide.navLibrary"), desc: en ? "Import and scan demos" : "导入或扫描本地 Demo", icon: Library },
    { to: "/analysis", label: en ? "Demo analysis" : "Demo 分析", desc: en ? "Select players and clips" : "选择玩家，查看回合与精彩片段", icon: ChartNoAxesCombined },
    { to: "/queue", label: t("guide.navQueue"), desc: en ? "HLAE or optional OBS" : "选择内置 HLAE 或 OBS，批量录制", icon: Package },
    { to: "/generated-media", label: en ? "Generated media" : "已生成的素材", desc: en ? "Preview and locate videos" : "预览成片，打开保存位置", icon: Film },
    { to: "/montage", label: t("guide.navMontage"), desc: t("guide.navMontageDesc"), icon: ListVideo },
    { to: "/lite-cut", label: "LiteCut", desc: en ? "Edit video and audio" : "剪辑画面、音频与字幕", icon: Scissors },
    ...(installed ? [{ to: "/cosmetics-workshop", label: en ? "Cosmetics workshop" : "饰品工坊", desc: en ? "Browse and save schemes" : "浏览饰品，管理搭配方案", icon: Gem }] : []),
    { to: "/settings?tab=recording", label: en ? "Recording settings" : "录制设置", desc: en ? "Pacing and view defaults" : "调整片段节奏与视角，自动保存", icon: SlidersHorizontal },
    ...(!installed ? [{ to: "/settings?tab=general", label: en ? "Optional components" : "可选组件", desc: en ? "Restore the workshop" : "重新安装饰品工坊", icon: Settings }] : []),
  ];

  return (
    <section>
      <h2>
        {t("guide.featureCardsTitle")}
      </h2>
      <div className="guide-features">
        {NAV_CARDS.map(({ to, label, desc, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="group flex items-center gap-3 rounded-xl border border-cs2-border-subtle bg-cs2-bg-card px-3 py-3 transition-colors hover:border-cs2-orange/30"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cs2-accent text-white">
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[12px] font-bold text-cs2-text-primary">{label}</p>
              <p className="mt-0.5 text-[11px] leading-4 text-cs2-text-secondary">{desc}</p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}

// ─── FAQ accordion ──────────────────────────────────────────────

function FaqAccordion() {
  const t = useT();
  const [openIdx, setOpenIdx] = useState(null);

  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const FAQ_ITEMS = (en ? [
    ["Do I need OBS?", "No. Choose HLAE in the queue. Only OBS mode requires a connection to OBS."],
    ["Where do I start?", "Import a demo, select a player and add clips to the queue. Close any running CS2 session before starting."],
    ["Where are the videos?", "Open Generated media. Check the output folder and free space if a video is missing."],
    ["How do I make footage look like a normal POV?", "Go to Recording Params → Experimental features and turn on POV mode. Demo spectator chrome is replaced with a cleaner first-person view, and original game files are restored after recording."],
    ["How do I stretch 4:3 footage?", "HLAE stretches 4:3 frames to 16:9 automatically. The 4:3 option forces 1440 × 1080 playback."],
    ["How can I remove the workshop?", "Go to Settings → General → Optional components. Uninstalling keeps your schemes and offline installer."],
    ["Why does stopping take time?", "The game must finish closing and player settings must be restored before the next recording."]
  ] : [
    ["第一次录制需要安装 OBS 吗？", "不需要。打开录制队列，选择内置 HLAE 即可。只有主动切换到 OBS 时才需要连接 OBS。"],
    ["怎样录制第一段视频？", "把 Demo 导入 Demo 库，解析后选择玩家和片段，加入录制队列。保持 Steam 登录，先退出正在运行的 CS2，再点击开始录制。"],
    ["录好的视频在哪里？", "打开「已生成的素材」预览成片或打开保存位置。若录制失败，先检查临时盘空间和输出目录的写入权限。"],
    ["怎么把录出来的画面变成平常的 POV 视角？", "进入「录制参数配置 → 实验性功能」勾选 POV 模式，即可把 Demo 观战界面切换为更接近平常游玩的清爽第一人称视角（支持语音、键鼠按键 HUD 等），录制结束后会自动还原游戏文件。"],
    ["本地是 4∶3，怎样导出拉伸画面？", "HLAE 选择「按录制设置」会把实际的 4∶3 画面横向拉到 16∶9。选择「4:3 拉伸」则固定使用 1440 × 1080 回放。"],
    ["怎样单独卸载或恢复饰品工坊？", "进入「设置 → 通用 → 可选组件」，点击「卸载饰品工坊」。保存的方案和离线安装包会保留，可在同一位置重新安装。"],
    ["停止录制后为什么还需要等待？", "程序会中止当前任务，等待游戏退出并还原玩家配置。请等还原结束后再开始下一次录制。"]
  ]).map(([q, a]) => ({ q, a }));

  return (
    <section>
      <h2>
        {t("guide.faqTitle")}
      </h2>
      <div className="divide-y divide-cs2-border-subtle rounded-xl border border-cs2-border-subtle bg-cs2-bg-card">
        {FAQ_ITEMS.map(({ q, a }, i) => {
          const open = openIdx === i;
          return (
            <div key={i}>
              <button
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-cs2-bg-hover"
                onClick={() => setOpenIdx(open ? null : i)}
              >
                <span className="text-[12px] font-semibold text-cs2-text-primary">{q}</span>
                {open ? (
                  <ChevronUp className="h-3.5 w-3.5 shrink-0 text-cs2-text-muted" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-cs2-text-muted" />
                )}
              </button>
              {open && (
                <div className="border-t border-cs2-border-subtle px-4 py-3">
                  <p className="text-[12px] leading-relaxed text-cs2-text-secondary">{a}</p>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export { FaqAccordion, FeatureCards, FeatureHighlights, QuickStart, SetupChecklist };
