import { attachGlass } from "./glass.js?v=33";
for (const group of document.querySelectorAll(".tabs,.segmented")) {
  group.classList.add("ra-glass");
  attachGlass(group);
}
import { mountViewer } from "./viewer.js";

const $ = (id) => document.getElementById(id);

(function syncReturnLink() {
  const backLink = document.querySelector(".masthead .back");
  if (!backLink) return;
  try {
    const raw = window.sessionStorage?.getItem("cs2-insight:atelier-return-v1");
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed.url === "string" && parsed.url.startsWith("/")) {
      backLink.setAttribute("href", parsed.url);
      const label = String(parsed.label || "").trim();
      backLink.textContent = label ? `← 返回${label}` : "← 返回刚刚的页面";
    }
  } catch {
    // Keep default fallback href="/library".
  }
})();
const tabs = Array.from(document.querySelectorAll("[role=tab]"));
const importState = { demo: null, video: null, game: null };
const fileUrls = { video: null };
let currentPlan = null;
let weatherMode = "rain";
let checkedGameWeather = null;
let gameWeatherGeneration = 0;
const runningJobs = { weather: { id: null, timer: null }, assemble: { id: null, timer: null } };

function putMessage(id, message, error = false) {
  const element = $(id);
  element.textContent = message;
  element.classList.toggle("error", error);
}

async function api(path, options = {}) {
  const { method = "GET", json, body } = options;
  const headers = json === undefined ? {} : { "Content-Type": "application/json" };
  const response = await fetch("/atelier/api/" + path, {
    method, headers, body: json === undefined ? body : JSON.stringify(json),
  });
  const data = await response.json();
  if (!response.ok) {
    const message = Array.isArray(data.detail)
      ? "输入参数有误，请检查片段 Tick、帧率或文件路径。"
      : typeof data.detail === "object" ? data.detail?.message : data.detail;
    throw new Error(message || "本地服务请求失败。");
  }
  return data;
}

function activate(view, moveFocus = false) {
  for (const tab of tabs) {
    const selected = tab.dataset.view === view;
    tab.setAttribute("aria-selected", selected);
    tab.tabIndex = selected ? 0 : -1;
    $(tab.dataset.view).hidden = !selected;
    if (selected && moveFocus) tab.focus();
  }
  history.replaceState(null, "", "#" + view);
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener("click", () => activate(tab.dataset.view));
  tab.addEventListener("keydown", (event) => {
    const offset = { ArrowLeft: -1, ArrowRight: 1, Home: -index, End: tabs.length - index - 1 }[event.key];
    if (offset == null) return;
    event.preventDefault();
    activate(tabs[(index + offset + tabs.length) % tabs.length].dataset.view, true);
  });
}

function updateToolStatus(tools) {
  const status = $("capture-tools");
  $("runtime").lastChild.textContent = "本地引擎已连接";
  $("runtime").classList.remove("offline");
  status.textContent = tools.hlae && tools.cs2 ? "HLAE 与 CS2 已就绪" : "HLAE 或 CS2 路径待检查";
  status.classList.toggle("offline", !(tools.hlae && tools.cs2));
}

function addClip(start = 640, end = 1280) {
  if ($("clip-rows").children.length >= 30) return;
  const row = document.createElement("div");
  row.className = "clip-row";
  for (const [key, title, value] of [["start", "开始 Tick", start], ["end", "结束 Tick", end]]) {
    const label = document.createElement("label");
    label.textContent = title;
    const field = document.createElement("input");
    field.type = "number";
    field.className = "textfield";
    field.dataset.tick = key;
    field.min = key === "start" ? "2" : "3";
    field.max = key === "start" ? "10000000" : "10000001";
    field.required = true;
    field.value = value;
    label.append(field);
    row.append(label);
  }
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "button subtle";
  remove.textContent = "移除";
  remove.addEventListener("click", () => {
    if ($("clip-rows").children.length > 1) row.remove();
    refreshClipButtons();
  });
  row.append(remove);
  $("clip-rows").append(row);
  refreshClipButtons();
}

function refreshClipButtons() {
  const rows = [...$("clip-rows").children];
  for (const row of rows) row.querySelector("button").disabled = rows.length < 2;
  $("add-clip").disabled = rows.length >= 30;
}

function attachFileInput(kind, fileId, pathId) {
  const fileInput = $(fileId);
  $(pathId).addEventListener("input", () => {
    importState[kind] = null;
    if (kind === "video") resetWeatherPreview();
    if (kind === "game") invalidateGameWeather();
  });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    importState[kind] = { file, token: null };
    $(pathId).value = file.name;
    if (kind === "game") invalidateGameWeather();
    if (kind === "video") {
      resetWeatherPreview();
      fileUrls.video = URL.createObjectURL(file);
      const preview = $("weather-preview");
      preview.src = fileUrls.video;
      preview.hidden = false;
      $("preview-placeholder").hidden = true;
    }
  });
}

function resetWeatherPreview() {
  const video = $("weather-preview");
  if (fileUrls.video) URL.revokeObjectURL(fileUrls.video);
  fileUrls.video = null;
  video.removeAttribute("src");
  video.load();
  video.hidden = true;
  $("preview-placeholder").hidden = false;
  $("preview-instruction").textContent = "选择本地视频以预览天气";
  $("weather-result").hidden = true;
  putMessage("weather-status", "");
}

async function resolveFile(kind, pathId, messageId, uploadKind = kind) {
  const pending = importState[kind];
  if (!pending) {
    const path = $(pathId).value.trim();
    if (!path) throw new Error("请选择本地文件，或粘贴完整路径。");
    return path;
  }
  if (pending.token) return pending.token;
  putMessage(messageId, "正在将文件导入本地工作目录…");
  const query = new URLSearchParams({ filename: pending.file.name, kind: uploadKind });
  const result = await api("upload?" + query, { method: "POST", body: pending.file });
  pending.token = result.file;
  return result.file;
}

function invalidateGameWeather() {
  gameWeatherGeneration += 1;
  checkedGameWeather = null;
  $("play-game-weather").disabled = true;
  putMessage("game-weather-status", "");
}

async function checkGameWeather(event) {
  event.preventDefault();
  invalidateGameWeather();
  $("check-game-weather").disabled = true;
  const generation = gameWeatherGeneration;
  try {
    const file = await resolveFile("game", "game-demo-path", "game-weather-status", "demo");
    const payload = { file, preset: $("game-preset").value, cs2_path: $("game-cs2-path").value.trim() };
    putMessage("game-weather-status", "正在检查地图与天气资源…");
    const report = await api("game-weather/check", { method: "POST", json: payload });
    if (generation !== gameWeatherGeneration) return;
    checkedGameWeather = payload;
    $("play-game-weather").disabled = false;
    const detail = report.covered_surfaces ? "已检查 " + report.covered_surfaces + " 组地面材质。" : "";
    putMessage("game-weather-status", report.map + " 的本机资源检查通过。" + detail);
  } catch (error) {
    if (generation === gameWeatherGeneration) putMessage("game-weather-status", error.message, true);
  } finally {
    $("check-game-weather").disabled = false;
  }
}

async function playGameWeather() {
  if (!checkedGameWeather) return;
  const generation = gameWeatherGeneration;
  $("play-game-weather").disabled = true;
  putMessage("game-weather-status", "正在准备离线回放。首次打开较大的 Demo 可能需要约一分钟。");
  try {
    await api("game-weather/play", { method: "POST", json: checkedGameWeather });
    if (generation === gameWeatherGeneration) putMessage("game-weather-status", "已启动离线回放。退出 CS2 后会还原临时资源。");
  } catch (error) {
    if (generation === gameWeatherGeneration) putMessage("game-weather-status", error.message, true);
  } finally {
    if (generation === gameWeatherGeneration) $("play-game-weather").disabled = false;
  }
}

let captureRefresh;
let lastVideoState = "";

function showCapturePhase(plan) {
  if (!plan.weather) return;
  $("launch-game").disabled = ["running", "restoring"].includes(plan.phase);
  const weather = $("capture-weather").querySelector('option[value="' + plan.weather.preset + '"]');
  const title = plan.weather.map + " · " + (weather?.textContent || plan.weather.preset);
  const status = {
    running: "CS2 录制会话正在运行，退出游戏后自动还原临时天气资源。",
    restoring: "正在还原临时天气资源…",
    completed: "临时天气资源已还原。",
    restore_failed: "天气资源还原未完成。请关闭 CS2 后再打开离线回放。",
  };
  $("plan-weather").textContent = title + "。 " + (status[plan.phase] || "");
}

function showCaptureVideos(videos = []) {
  const state = JSON.stringify(videos);
  if (state === lastVideoState) return;
  lastVideoState = state;
  const list = $("auto-capture-videos");
  list.replaceChildren();
  list.hidden = !videos.length;
  const pending = videos.some((clip) => !clip.download && !clip.error &&
    ["waiting", "received"].includes(clip.state));
  const encoding = videos.some((clip) => clip.state === "received" && !clip.download && !clip.error);
  putMessage("auto-capture-status", encoding ? "正在合成已录制的片段…" :
    pending ? "等待 HLAE 完成录制队列…" : "");
  for (const clip of videos) {
    const li = document.createElement("li");
    if (clip.download) {
      const link = document.createElement("a");
      link.className = "button secondary";
      link.href = clip.download;
      link.download = "";
      link.textContent = "下载片段 " + clip.index + " 的 MP4";
      li.append(link);
    } else {
      const status = clip.error || (clip.state === "unrecorded" ? "未收到完成的录制" :
        clip.state === "waiting" ? "等待录制" : "待合成");
      li.textContent = "片段 " + clip.index + " · " + status;
    }
    list.append(li);
  }
}

async function refreshCapture(identifier) {
  if (currentPlan?.id !== identifier || captureRefresh) return;
  const refresh = async () => {
    try {
      const plan = await api("capture/" + identifier);
      if (currentPlan?.id !== identifier) return;
      showCaptureVideos(plan.videos);
      showCapturePhase(plan);
      if (!["running", "restoring"].includes(plan.phase) &&
          !plan.videos?.some((clip) => !clip.download && !clip.error && clip.state !== "unrecorded")) return;
    } catch {
      if (currentPlan?.id !== identifier) return;
    }
    captureRefresh = setTimeout(() => {
      captureRefresh = null;
      refresh();
    }, 2000);
  };
  await refresh();
}

function displayPlan(plan) {
  clearTimeout(captureRefresh);
  captureRefresh = null;
  currentPlan = plan;
  showCaptureVideos(plan.videos);
  if (plan.videos?.length) refreshCapture(plan.id);
  localStorage.setItem("atelier:last-capture", plan.id);
  $("plan").hidden = false;
  $("plan-directory").textContent = plan.folder;
  $("launch-game").disabled = false;
  $("launch-manual").hidden = Boolean(plan.weather);
  $("launch-manual").disabled = false;
  $("clean-capture").hidden = Boolean(plan.weather);
  $("plan-commands").hidden = Boolean(plan.weather);
  $("plan-weather").hidden = !plan.weather;
  showCapturePhase(plan);
  $("assemble-fps").value = plan.fps;
  $("plan-commands").replaceChildren();
  for (const clip of plan.clips) {
    const line = document.createElement("li");
    const code = document.createElement("code");
    code.textContent = clip.command;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "button subtle";
    copy.textContent = "复制";
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(clip.command); }
      catch { putMessage("capture-status", "剪贴板不可用，请手动选中命令。", true); return; }
      putMessage("capture-status", "已复制片段 " + clip.index + " 的控制台命令。");
    });
    line.append(code, document.createTextNode(" "), copy);
    $("plan-commands").append(line);
  }
}

async function doCapture(event) {
  event.preventDefault();
  $("prepare-capture").disabled = true;
  try {
    const file = await resolveFile("demo", "demo-path", "capture-status");
    const clips = [...$("clip-rows").children].map((row) => ({
      start: Number(row.querySelector("[data-tick=start]").value),
      end: Number(row.querySelector("[data-tick=end]").value),
    }));
    const plan = await api("capture", {
      method: "POST",
      json: { file, clips, fps: Number($("capture-fps").value), cs2_path: $("cs2-path").value.trim(),
        weather: $("capture-weather").value },
    });
    displayPlan(plan);
    putMessage("capture-status", "已生成 " + plan.clips.length + " 个片段的录制计划。");
  } catch (error) {
    putMessage("capture-status", error.message, true);
  } finally {
    $("prepare-capture").disabled = false;
  }
}

async function launchCapture(automatic) {
  if (!currentPlan) return;
  $("launch-game").disabled = true;
  $("launch-manual").disabled = true;
  const identifier = currentPlan.id;
  if (currentPlan.weather) {
    putMessage("capture-status", "正在准备游戏内天气和回放。较大的 Demo 可能需要约一分钟。");
  }
  try {
    await api("capture/" + identifier + "/launch", { method: "POST", json: { automatic } });
    if (currentPlan?.id !== identifier) return;
    const message = automatic
      ? "已启动 HLAE 自动队列。录制结束后可在这里下载各片段的 MP4。"
      : "已请求 HLAE 打开离线回放。Demo 加载后，在游戏控制台执行片段命令。";
    putMessage("capture-status", message);
    if (automatic) refreshCapture(identifier);
  } catch (error) {
    if (currentPlan?.id !== identifier) return;
    putMessage("capture-status", error.message, true);
    $("launch-game").disabled = false;
    $("launch-manual").disabled = false;
  }
}

async function cleanCapture() {
  if (!currentPlan || !confirm("已退出 CS2？清理会删除此计划在游戏目录生成的临时 Demo 副本和配置。")) return;
  try {
    const result = await api("capture/" + currentPlan.id + "/staged", { method: "DELETE" });
    $("launch-game").disabled = false;
    $("launch-manual").disabled = false;
    putMessage("capture-status", "已清理 " + result.removed + " 个临时文件。");
    refreshCapture(currentPlan.id);
  } catch (error) {
    putMessage("capture-status", error.message, true);
  }
}

function jobUI(target, result) {
  const progress = $(target + "-progress");
  const download = $(target + "-result");
  progress.hidden = result.state !== "running";
  progress.value = 100 * result.progress;
  download.hidden = result.state !== "done";
  if (result.state === "done") download.href = result.download;
  if (target === "weather") $("weather-cancel").hidden = result.state !== "running";
  const status = result.state === "running" ? "正在处理 " + Math.round(100 * result.progress) + "%" : result.message;
  putMessage(target + "-status", status, result.state === "failed");
}

function pollJob(target, task, button) {
  const workflow = runningJobs[target];
  window.clearTimeout(workflow.timer);
  workflow.id = task.id;
  jobUI(target, task);
  const completed = () => {
    workflow.id = null;
    button.disabled = false;
    if (target === "weather") lockWeather(false);
  };
  const tick = async () => {
    try {
      const result = await api("jobs/" + task.id);
      jobUI(target, result);
      if (result.state === "running") workflow.timer = setTimeout(tick, 650);
      else completed();
    } catch (error) {
      completed();
      $("weather-cancel").hidden = !runningJobs.weather.id;
      putMessage(target + "-status", error.message, true);
    }
  };
  if (task.state === "running") workflow.timer = setTimeout(tick, 500);
  else completed();
}

function lockWeather(locked) {
  for (const field of [$("video-path"), $("weather-file"), $("weather-fps"), $("strength"), ...$("weather-options").children]) {
    field.disabled = locked;
  }
}

async function submitWeather(event) {
  event.preventDefault();
  const button = $("weather-render");
  button.disabled = true;
  lockWeather(true);
  $("weather-result").hidden = true;
  try {
    const file = await resolveFile("video", "video-path", "weather-status");
    const task = await api("weather", {
      method: "POST", json: { file, mode: weatherMode, strength: Number($("strength").value) / 100,
        output_fps: Number($("weather-fps").value) },
    });
    pollJob("weather", task, button);
  } catch (error) {
    button.disabled = false;
    lockWeather(false);
    putMessage("weather-status", error.message, true);
  }
}

async function assemble(event) {
  event.preventDefault();
  const button = $("assemble-form").querySelector("button[type=submit]");
  button.disabled = true;
  $("assemble-result").hidden = true;
  try {
    const task = await api("assemble", {
      method: "POST",
      json: { directory: $("frames-dir").value, fps: Number($("assemble-fps").value) },
    });
    pollJob("assemble", task, button);
  } catch (error) {
    button.disabled = false;
    putMessage("assemble-status", error.message, true);
  }
}

function previewWeather() {
  const canvas = $("weather-layer");
  const ctx = canvas.getContext("2d");
  const particles = Array.from({ length: 430 }, () => [Math.random(), Math.random(), Math.random()]);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let frame;
  function draw(time) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!$("weather").hidden && w && h) {
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const video = $("weather-preview");
      const strength = Number($("strength").value) / 100;
      const secs = reduced.matches ? 0 : (video.currentTime || time / 1000);
      ctx.clearRect(0, 0, w, h);
      if (!video.videoWidth || !video.videoHeight) {
        frame = requestAnimationFrame(draw);
        return;
      }
      const scale = Math.min(w / video.videoWidth, h / video.videoHeight);
      const renderWidth = video.videoWidth * scale;
      const renderHeight = video.videoHeight * scale;
      const left = (w - renderWidth) / 2;
      const top = (h - renderHeight) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, renderWidth, Math.max(0, Math.min(renderHeight, h - 42 - top)));
      ctx.clip();
      if (weatherMode === "storm") {
        ctx.fillStyle = "rgba(9,20,45," + (0.32 * strength) + ")";
        ctx.fillRect(0, 0, w, h);
        if (!reduced.matches && Math.abs(secs % 5.4 - 3.5) < 0.085) {
          ctx.fillStyle = "rgba(208,227,255,.21)";
          ctx.fillRect(0, 0, w, h);
        }
      }
      for (const [x, y, depth] of particles.slice(0, Math.min(particles.length, Math.round(248 * strength)))) {
        const snow = weatherMode === "snow";
        const px = left + ((x - secs * (snow ? 0.06 : 0.22) + 200) % 1) * renderWidth;
        const py = top + ((y + secs * (snow ? 0.14 : 0.95) * (0.5 + depth)) % 1) * renderHeight;
        if (snow) {
          ctx.fillStyle = "rgba(230,242,250," + (0.3 + depth * 0.51) + ")";
          ctx.beginPath();
          ctx.arc(px, py, 0.6 + depth * 2.2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = "rgba(188,215,243," + (0.12 + depth * 0.47) + ")";
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - 3 - depth * 3, py + 7 + depth * 14);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    frame = requestAnimationFrame(draw);
  }
  frame = requestAnimationFrame(draw);
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    cancelAnimationFrame(frame);
    if (fileUrls.video) URL.revokeObjectURL(fileUrls.video);
  });
}

function readStoredTheme() {
  try {
    return localStorage.getItem("cs2-insight-theme") === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function applyStudioTheme(theme, persist = false) {
  const next = theme === "light" ? "light" : "dark";
  document.documentElement.classList.toggle("light", next === "light");
  if (persist) {
    try { localStorage.setItem("cs2-insight-theme", next); } catch {}
  }
  const toggle = $("theme-toggle");
  if (toggle) {
    toggle.textContent = next === "light" ? "深色" : "浅色";
    toggle.setAttribute("aria-label", next === "light" ? "切换为深色主题" : "切换为浅色主题");
  }
  const nativeView = window.chrome?.webview;
  if (nativeView) {
    const headerBg = next === "light" ? "#f7f8fa" : "#191918";
    const textColor = next === "light" ? "#16181d" : "#f4f1eb";
    nativeView.postMessage(["atelier-theme", next, headerBg, textColor].join("|"));
  }
  window.dispatchEvent(new Event("atelier-themechange"));
}

applyStudioTheme(readStoredTheme(), false);
$("theme-toggle")?.addEventListener("click", () => {
  applyStudioTheme(document.documentElement.classList.contains("light") ? "dark" : "light", true);
});
window.addEventListener("storage", (event) => {
  if (event.key === "cs2-insight-theme") applyStudioTheme(readStoredTheme(), false);
});

mountViewer();
previewWeather();
addClip();
attachFileInput("demo", "demo-file", "demo-path");
attachFileInput("video", "weather-file", "video-path");
attachFileInput("game", "game-demo-file", "game-demo-path");
$("game-preset").addEventListener("change", invalidateGameWeather);
$("game-cs2-path").addEventListener("input", invalidateGameWeather);
$("game-weather-form").addEventListener("submit", checkGameWeather);
$("play-game-weather").addEventListener("click", playGameWeather);
$("add-clip").addEventListener("click", () => {
  const last = $("clip-rows").lastElementChild;
  const start = Number(last.querySelector("[data-tick=end]").value) + 256;
  addClip(start, start + 640);
});
$("capture-form").addEventListener("submit", doCapture);
$("launch-game").addEventListener("click", () => launchCapture(true));
$("launch-manual").addEventListener("click", () => launchCapture(false));
$("clean-capture").addEventListener("click", cleanCapture);
$("assemble-form").addEventListener("submit", assemble);
$("weather-form").addEventListener("submit", submitWeather);
$("weather-cancel").addEventListener("click", async () => {
  const job = runningJobs.weather.id;
  if (!job) return;
  try { await api("jobs/" + job, { method: "DELETE" }); }
  catch (error) { putMessage("weather-status", error.message, true); }
});
$("weather-preview").addEventListener("error", () => {
  if (!fileUrls.video) return;
  $("weather-preview").hidden = true;
  $("preview-placeholder").hidden = false;
  $("preview-instruction").textContent = "浏览器无法预览这个视频，仍可直接导出。";
});
$("strength").addEventListener("input", (event) => {
  $("strength-value").value = event.target.value + "%";
  $("weather-result").hidden = true;
  putMessage("weather-status", "");
});
$("weather-fps").addEventListener("change", () => {
  $("weather-result").hidden = true;
  putMessage("weather-status", "");
});
$("weather-options").addEventListener("click", (event) => {
  const button = event.target.closest("[data-weather]");
  if (!button) return;
  weatherMode = button.dataset.weather;
  $("weather-result").hidden = true;
  putMessage("weather-status", "");
  for (const sibling of $("weather-options").children) sibling.setAttribute("aria-pressed", sibling === button);
});
api("status").then(updateToolStatus).catch(() => {
  $("runtime").lastChild.textContent = "本地引擎未连接";
  $("runtime").classList.add("offline");
  $("capture-tools").textContent = "未能检测本机工具";
  $("capture-tools").classList.add("offline");
});
const savedPlan = localStorage.getItem("atelier:last-capture");
if (savedPlan && /^[a-f0-9]{12}$/.test(savedPlan)) {
  api("capture/" + savedPlan).then((plan) => {
    if (!currentPlan) displayPlan(plan);
  }).catch(() => { localStorage.removeItem("atelier:last-capture"); });
}
const initial = location.hash.slice(1);
if (tabs.some((tab) => tab.dataset.view === initial)) activate(initial);

function enhanceAtelierSelects() {
  let activeMenu = null;
  let activeTrigger = null;
  const closeMenu = () => {
    if (activeMenu) {
      activeMenu.remove();
      activeMenu = null;
    }
    if (activeTrigger) {
      activeTrigger.setAttribute("aria-expanded", "false");
      activeTrigger = null;
    }
  };
  document.addEventListener("pointerdown", (e) => {
    if (!activeMenu) return;
    if (activeMenu.contains(e.target) || activeTrigger?.contains(e.target)) return;
    closeMenu();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && activeMenu) {
      e.preventDefault();
      const prev = activeTrigger;
      closeMenu();
      prev?.focus();
    }
  });
  window.addEventListener("resize", closeMenu);

  for (const select of document.querySelectorAll("select.textfield")) {
    if (select.dataset.enhanced) continue;
    select.dataset.enhanced = "1";
    const wrap = document.createElement("div");
    wrap.className = "studio-select-wrap";
    select.parentNode.insertBefore(wrap, select);
    wrap.append(select);
    select.classList.add("studio-select-native");
    select.tabIndex = -1;

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "studio-select-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    const labelSpan = document.createElement("span");
    labelSpan.className = "studio-select-label";
    const arrow = document.createElement("span");
    arrow.className = "studio-select-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.innerHTML = `<svg viewBox="0 0 16 16" fill="none"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    trigger.append(labelSpan, arrow);
    wrap.append(trigger);

    const syncTrigger = () => {
      const opt = select.selectedOptions[0] || select.options[0];
      labelSpan.textContent = opt ? opt.textContent : "";
      trigger.disabled = select.disabled;
    };
    syncTrigger();

    const observer = new MutationObserver(syncTrigger);
    observer.observe(select, { childList: true, attributes: true, subtree: true });
    select.addEventListener("change", syncTrigger);

    trigger.addEventListener("click", () => {
      if (select.disabled) return;
      if (activeTrigger === trigger) {
        closeMenu();
        return;
      }
      closeMenu();
      const rect = trigger.getBoundingClientRect();
      const menu = document.createElement("div");
      menu.className = "studio-select-popover";
      menu.setAttribute("role", "listbox");
      for (const option of select.options) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "studio-select-option";
        item.setAttribute("role", "option");
        const isSel = option.value === select.value;
        item.setAttribute("aria-selected", String(isSel));
        item.disabled = option.disabled;
        const txt = document.createElement("span");
        txt.textContent = option.textContent;
        const chk = document.createElement("span");
        chk.className = "studio-select-check";
        chk.textContent = isSel ? "✓" : "";
        item.append(txt, chk);
        item.addEventListener("click", () => {
          select.value = option.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          syncTrigger();
          closeMenu();
          trigger.focus();
        });
        menu.append(item);
      }
      document.body.append(menu);
      const maxH = Math.min(260, window.innerHeight - rect.bottom - 14);
      const openUp = maxH < 130 && rect.top > 180;
      menu.style.minWidth = rect.width + "px";
      menu.style.left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - rect.width - 8)) + "px";
      menu.style.maxHeight = (openUp ? Math.min(260, rect.top - 14) : Math.max(140, maxH)) + "px";
      if (openUp) {
        menu.style.bottom = (window.innerHeight - rect.top + 5) + "px";
      } else {
        menu.style.top = (rect.bottom + 5) + "px";
      }
      activeMenu = menu;
      activeTrigger = trigger;
      trigger.setAttribute("aria-expanded", "true");
    });
  }
}
enhanceAtelierSelects();
