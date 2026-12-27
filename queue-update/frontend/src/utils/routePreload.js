// 按需预加载路由分包：悬停导航或空闲时提前拉取，避免首次切换页面闪现加载遮罩。
const preloaders = new Map();
const started = new Set();

export function registerRoutePreloader(path, importer) {
  if (path && typeof importer === "function") {
    preloaders.set(path, importer);
  }
}

export function preloadRoute(path) {
  const key = String(path || "").split("?")[0];
  if (!key || started.has(key)) return;
  const loader = preloaders.get(key);
  if (!loader) return;
  started.add(key);
  void Promise.resolve()
    .then(() => loader())
    .catch(() => {
      // 允许后续再次尝试预加载，不影响真正点击导航时的重试逻辑。
      started.delete(key);
    });
}

export function preloadCoreRoutes(paths) {
  if (typeof window === "undefined") return () => {};
  const list = Array.isArray(paths) ? paths : [];
  let cancelled = false;
  let timer = null;
  const runNext = (index) => {
    if (cancelled || index >= list.length) return;
    preloadRoute(list[index]);
    timer = window.setTimeout(() => runNext(index + 1), 180);
  };
  if (typeof window.requestIdleCallback === "function") {
    const idleId = window.requestIdleCallback(() => runNext(0), { timeout: 1800 });
    return () => {
      cancelled = true;
      window.cancelIdleCallback?.(idleId);
      if (timer != null) window.clearTimeout(timer);
    };
  }
  timer = window.setTimeout(() => runNext(0), 600);
  return () => {
    cancelled = true;
    if (timer != null) window.clearTimeout(timer);
  };
}
