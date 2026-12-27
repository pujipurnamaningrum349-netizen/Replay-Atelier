import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import API, { getDemosStreamUrl } from "../../api/api";
import {
  demoBatchFailureMessage,
  normalizeDemoBatchFailures,
} from "../../utils/demoBatchFailures";
import { applyDemoAnalysisView, resetDemoAnalysisDefaultView } from "../demo-analysis/state/analysisSession";
import { resolveAnalysisPlayerKey } from "../../utils/recordAgain";
import {
  buildLoadedLibraryDemo,
  prepareLibraryAnalysisHandoff,
} from "./analysisHandoff";
import { appendLibraryFilterParams, DEFAULT_ADVANCED_FILTERS, hasActiveLibraryFilters } from "./libraryFilters";

let cachedLibrarySnapshot = null;
const demoSummaryCache = new Map();
const demoSummaryInflight = new Map();
const SUMMARY_CACHE_TTL_MS = 60_000;

function summarySig(demo) {
  return `${demo?.status || ""}|${demo?.parsed_at || ""}|${demo?.updated_at || ""}`;
}

export function resetDemoLibraryCache() {
  cachedLibrarySnapshot = null;
  demoSummaryCache.clear();
  demoSummaryInflight.clear();
}

export function useDemoLibraryController({
  workspaceVisit,
  t,
  navigate,
  setProgressText,
  startupInitDone,
  localSteamId,
  libraryAccounts,
  libraryVisit,
  analysis,
}) {
  const {
    autoParseLoadedDemosRef,
    setUploadedDemos,
    setParsedMatches,
    setCurrentMatchIndex,
    setSelectedPlayers,
    setActivePlayerTabs,
    setFreezeToDeathRoundsByMatch,
    setSelectedClientClipUids,
  } = analysis;

  const [demoLibraryItems, setDemoLibraryItems] = useState(() => cachedLibrarySnapshot?.items || []);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryScanning, setLibraryScanning] = useState(false);
  const [libraryLoadingOverlay, setLibraryLoadingOverlay] = useState(false);
  const [libraryLoadingText, setLibraryLoadingText] = useState("");
  const [libraryPage, setLibraryPage] = useState(() => cachedLibrarySnapshot?.page || 1);
  const libraryPageRef = useRef(cachedLibrarySnapshot?.page || 1);
  const loadingSelectedDemos = useRef(false);
  const [libraryHasNextPage, setLibraryHasNextPage] = useState(() => cachedLibrarySnapshot?.hasNextPage || false);
  const [libraryTotal, setLibraryTotal] = useState(() => cachedLibrarySnapshot?.total ?? null);
  const [selectedLibraryDemoIds, setSelectedLibraryDemoIds] = useState(new Set());
  const [libraryDemoIdsByIndex, setLibraryDemoIdsByIndex] = useState({});
  const [libraryRename, setLibraryRename] = useState(null);
  const [libraryDeletePrompt, setLibraryDeletePrompt] = useState(null);
  const [librarySearchInput, setLibrarySearchInput] = useState("");
  const [librarySearchQ, setLibrarySearchQ] = useState("");
  const [filterOverrides, setFilterOverrides] = useState(DEFAULT_ADVANCED_FILTERS);
  const setLibraryAdvFilters = useCallback(update => {
    setFilterOverrides(current => {
      const next = typeof update === "function" ? update(current) : update;
      if (next.ownerSteamId === undefined) return next;
      const ownerVisit = next.ownerSteamId === current.ownerSteamId ? current.ownerVisit : libraryVisit;
      return { ...next, ownerVisit };
    });
  }, [libraryVisit]);
  const [focusDemo, setFocusDemo] = useState(null);
  const [libraryOrder,setLibraryOrder] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("atelier.library.sort"));
      if (["library","date","match","duration","rounds","map","filename","size"].includes(saved?.key)
        && ["asc","desc"].includes(saved.direction)) return saved;
    } catch { /* first run */ }
    return {key:"date",direction:"desc"};
  });
  useEffect(()=>{
    try { localStorage.setItem("atelier.library.sort",JSON.stringify(libraryOrder)); } catch { /* session only */ }
  },[libraryOrder]);
  const [indexingProgress,setIndexingProgress] = useState(null);
  useEffect(()=>{
    if (!indexingProgress || indexingProgress.remaining) return;
    const timer = setTimeout(()=>setIndexingProgress(null),1800);
    return ()=>clearTimeout(timer);
  },[indexingProgress]);
  const [libraryJumpDraft, setLibraryJumpDraft] = useState("");
  const [libraryPageSize, setLibraryPageSize] = useState(12);
  const [batchLoadError, setBatchLoadError] = useState({
    open: false,
    failed: [],
    mode: "load",
  });

  const libraryTotalPages =
    libraryTotal == null ? null : Math.max(1, Math.ceil(libraryTotal / libraryPageSize));
  // An explicit empty string means "all accounts" for this visit.
  const defaultId = libraryAccounts?.defaultId || "";
  const temporaryId = filterOverrides.ownerSteamId;
  const unavailable = !!temporaryId && libraryAccounts &&
    !libraryAccounts.accounts.some(a => a.steam_id === temporaryId);
  // Back restores the same history entry. A new sidebar visit gets a new key.
  const resetAccount = unavailable || (!!defaultId && !!libraryVisit && filterOverrides.ownerVisit !== libraryVisit);
  const ownerSteamId = resetAccount ? defaultId : (temporaryId ?? defaultId);
  useEffect(() => {
    if (!resetAccount || temporaryId === undefined) return;
    setFilterOverrides(prev => ({ ...prev, ownerSteamId: undefined, ownerVisit: undefined }));
  }, [resetAccount, temporaryId]);
  const [newDownload, setNewDownload] = useState(0);
  const downloadRevision = useRef(0);
  const libraryAdvFilters = useMemo(() => {
    const { ownerVisit: _visit, ...filters } = filterOverrides;
    return { ...filters, ownerSteamId };
  }, [filterOverrides, ownerSteamId]);
  const hasLibraryAdvancedFilters = hasActiveLibraryFilters(libraryAdvFilters);
  const libraryAdvFiltersKey = useMemo(
    () => JSON.stringify(libraryAdvFilters),
    [libraryAdvFilters],
  );

  const viewKey = JSON.stringify([libraryAdvFiltersKey, libraryOrder, focusDemo, libraryPageSize]);
  const previousView = useRef(viewKey);

  const appendFilterParams = useCallback(
    (params) => {
      params.sort_by=libraryOrder.key;
      params.direction=libraryOrder.direction;
      if (focusDemo) { delete params.q; params.focus_id=focusDemo; return; }
      appendLibraryFilterParams(params, libraryAdvFilters);
    },
    [libraryAdvFilters,libraryOrder,focusDemo],
  );

  const refreshAccountsRef = useRef(libraryAccounts?.refresh);
  refreshAccountsRef.current = libraryAccounts?.refresh;
  const libraryRequestRef = useRef(0);
  const refreshDemoLibrary = useCallback(
    async (page = libraryPage, opts = {}) => {
      const { manageLoading = true, searchQ: searchQOverride } = opts;
      const requestId = ++libraryRequestRef.current;
      if (manageLoading) setLibraryLoading(true);
      try {
        const limit = libraryPageSize;
        const offset = (page - 1) * limit;
        const params = { limit, offset };
        const effectiveSearch =
          searchQOverride !== undefined ? searchQOverride : librarySearchQ;
        if (effectiveSearch) params.q = effectiveSearch;
        appendFilterParams(params);
        const { data } = await API.get("/demos/compact", { params, timeout: 15000 });
        if (requestId !== libraryRequestRef.current) return;
        const items = data.items || [];
        const pending = data.indexing_ids ?? items.filter(it=>it.status==="indexing").map(it=>it.id);
        setIndexingProgress(prev=>{
          if (!pending.length) return prev?.remaining ? {...prev,remaining:0} : prev;
          const ids = new Set([...(prev?.remaining ? prev.ids : []), ...pending]);
          return {ids,remaining:pending.length};
        });
        // Stable rows keep the cards and folder catalogue intact on a no-op refresh.
        setDemoLibraryItems(previous =>
          previous.length === items.length && JSON.stringify(previous) === JSON.stringify(items)
            ? previous : items);
        const total = typeof data.total === "number" ? data.total : null;
        const hasNext = total != null ? offset + items.length < total : items.length === limit;
        if (total != null) {
          if (page > 1 && offset >= total) setLibraryPage(Math.max(1, Math.ceil(total / limit)));
          setLibraryTotal(total);
          setLibraryHasNextPage(hasNext);
        } else {
          setLibraryTotal(null);
          setLibraryHasNextPage(hasNext);
        }
        cachedLibrarySnapshot = {
          items,
          total,
          page,
          hasNextPage: hasNext,
        };
        return true;
      } catch {
        // A transient refresh failure must not discard the currently visible page.
        if (requestId === libraryRequestRef.current) return false;
      } finally {
        if (requestId === libraryRequestRef.current) setLibraryLoading(false);
      }
    },
    [appendFilterParams, libraryPage, libraryPageSize, librarySearchQ],
  );

  const refreshDemoLibraryRef = useRef(refreshDemoLibrary);
  refreshDemoLibraryRef.current = refreshDemoLibrary;

  const refreshCurrentView = async () => {
    // Only acknowledge updates visible at click time, never a later arrival.
    void libraryAccounts?.refresh?.();
    const refreshed = await refreshDemoLibrary(libraryPage, { manageLoading: false });
    if (refreshed) {
      setNewDownload(current => current === newDownload ? 0 : current);
      libraryAccounts?.acknowledgeAccounts?.();
    } else if (refreshed === false) {
      setProgressText(t("library.refreshFailed"), { isError: true });
    }
  };

  const handleLibrarySearchSubmit = useCallback(() => {
    const next = librarySearchInput.trim();
    if (next === librarySearchQ && libraryPage === 1) {
      void refreshDemoLibrary(1, { manageLoading: false });
      return;
    }
    setLibrarySearchQ(next);
    setLibraryPage(1);
  }, [librarySearchInput, librarySearchQ, libraryPage, refreshDemoLibrary]);

  useEffect(() => {
    libraryPageRef.current = libraryPage;
  }, [libraryPage]);

  useEffect(() => {
    let cancelled = false;
    let eventSource = null;
    let debounce = null;
    let reconnect = null;
    let fallback = null;
    const scheduleRefresh = (event) => {
      if (cancelled) return;
      if (event?.type === "library") {
        try {
          const reason = JSON.parse(event.data).reason;
          if (reason === "download") {
            setNewDownload(++downloadRevision.current);
            void refreshAccountsRef.current?.();
          }
        } catch { /* Refresh on older event formats as well. */ }
      }
      if (debounce != null) return;
      debounce = window.setTimeout(() => {
        debounce = null;
        void refreshDemoLibraryRef.current(libraryPageRef.current, { manageLoading: false });
      }, 100);
    };
    const retry = () => {
      if (cancelled) return;
      if (fallback == null) fallback = window.setInterval(scheduleRefresh, 5000);
      reconnect = window.setTimeout(connect, 3000);
    };
    const connect = () => {
      if (cancelled) return;
      try {
        eventSource = new EventSource(getDemosStreamUrl());
      } catch {
        retry();
        return;
      }
      eventSource.onopen = () => {
        window.clearInterval(fallback);
        fallback = null;
        scheduleRefresh();
      };
      eventSource.addEventListener("library", scheduleRefresh);
      eventSource.onerror = () => {
        if (cancelled) return;
        try {
          eventSource?.close();
        } catch {
          // Ignore cleanup races.
        }
        eventSource = null;
        retry();
      };
    };
    connect();
    window.addEventListener("focus", scheduleRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", scheduleRefresh);
      window.clearTimeout(reconnect);
      window.clearInterval(fallback);
      window.clearTimeout(debounce);
      try {
        eventSource?.close();
      } catch {
        // Ignore cleanup races.
      }
    };
  }, []);

  useEffect(() => {
    if (previousView.current !== viewKey) {
      previousView.current = viewKey;
      if (libraryPage !== 1) {
        // Don't fetch the old page of the new filter before the page reset commits.
        ++libraryRequestRef.current;
        setLibraryPage(1);
        return;
      }
    }
    if (!startupInitDone) return;
    void refreshDemoLibrary(libraryPage, { manageLoading: false });
  }, [libraryPage, refreshDemoLibrary, startupInitDone, viewKey]);

  useEffect(() => {
    if (!startupInitDone) return;
    const timer = window.setTimeout(() => {
      const next = librarySearchInput.trim();
      if (next === librarySearchQ) return;
      setLibrarySearchQ(next);
      setLibraryPage(1);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [librarySearchInput, librarySearchQ, startupInitDone]);

  const handleLibraryPageJump = useCallback(() => {
    const raw = libraryJumpDraft.trim();
    if (!raw) return;
    const requestedPage = parseInt(raw, 10);
    if (!Number.isFinite(requestedPage) || requestedPage < 1) {
      setProgressText(t("app.libraryPageJumpInvalid"));
      return;
    }
    let target = requestedPage;
    if (libraryTotalPages != null && requestedPage > libraryTotalPages) {
      target = libraryTotalPages;
      setProgressText(t("app.libraryPageJumpClamped", { maxPage: libraryTotalPages }));
    }
    setLibraryJumpDraft("");
    setLibraryPage(target);
  }, [libraryJumpDraft, libraryTotalPages, setProgressText, t]);

  const handleScanDemos = useCallback(async () => {
    setLibraryScanning(true);
    try {
      const { data } = await API.post("/demos/scan");
      void refreshAccountsRef.current?.();
      await refreshDemoLibraryRef.current(libraryPageRef.current, { manageLoading: false });
      const discovered = data?.discovered_count;
      setProgressText(
        typeof discovered === "number" && discovered > 0
          ? t("app.scanDone", { n: discovered })
          : t("app.scanDoneEmpty", { scanned: data?.scanned || 0 }),
      );
      return data;
    } catch (error) {
      setProgressText(
        t("app.scanFail", { msg: error.response?.data?.detail || error.message }),
        { isError: true },
      );
      return null;
    } finally {
      setLibraryScanning(false);
    }
  }, [setProgressText, t]);

  const handleDeleteDemo = useCallback(
    async (id) => {
      setLibraryDeletePrompt(null);
      setLibraryLoadingOverlay(true);
      setLibraryLoadingText(t("app.deletingDemo"));
      try {
        await API.delete(`/demos/${id}`);
        await refreshDemoLibrary(libraryPage, { manageLoading: false });
      } catch (error) {
        setProgressText(
          t("app.deleteFail", { msg: error.response?.data?.detail || error.message }),
          { isError: true },
        );
      } finally {
        setLibraryLoadingOverlay(false);
        setLibraryLoadingText(t("app.libraryLoadingDemo"));
      }
    },
    [libraryPage, refreshDemoLibrary, setProgressText, t],
  );

  const handleDeleteDemoFile = useCallback(
    async (id) => {
      try {
        await API.post(`/demos/${id}/delete-file`);
        setLibraryDeletePrompt(null);
        setProgressText(t("app.deleteFileDone"));
        await refreshDemoLibrary(libraryPage, { manageLoading: false });
      } catch (error) {
        setProgressText(
          t("app.deleteFileFail", { msg: error.response?.data?.detail || error.message }),
          { isError: true },
        );
      }
    },
    [libraryPage, refreshDemoLibrary, setProgressText, t],
  );

  const handleLibraryBatchDelete = useCallback(
    async (ids) => {
      const list = [...ids];
      if (!list.length) return;
      setLibraryLoadingOverlay(true);
      setLibraryLoadingText(t("app.batchDeleteProgress", { done: 0, total: list.length }));
      let done = 0;
      try {
        for (const id of list) {
          try {
            await API.delete(`/demos/${id}`);
            done += 1;
            setLibraryLoadingText(
              t("app.batchDeleteProgress", { done, total: list.length }),
            );
          } catch (error) {
            setProgressText(
              t("app.batchDeleteFail", {
                msg: error.response?.data?.detail || error.message,
              }),
              { isError: true },
            );
            await refreshDemoLibrary(libraryPage, { manageLoading: false });
            return;
          }
        }
        setSelectedLibraryDemoIds(new Set());
        setProgressText(t("app.batchDeleteDone", { n: list.length }));
        await refreshDemoLibrary(libraryPage, { manageLoading: false });
      } finally {
        setLibraryLoadingOverlay(false);
        setLibraryLoadingText(t("app.libraryLoadingDemo"));
      }
    },
    [libraryPage, refreshDemoLibrary, setProgressText, t],
  );

  const handleSaveLibraryRename = useCallback(async () => {
    if (!libraryRename) return;
    try {
      await API.patch(`/demos/${libraryRename.id}`, {
        display_name: libraryRename.draft,
      });
      setLibraryRename(null);
      await refreshDemoLibrary(libraryPage, { manageLoading: false });
    } catch (error) {
      setProgressText(
        t("app.renameFail", { msg: error.response?.data?.detail || error.message }),
        { isError: true },
      );
    }
  }, [libraryPage, libraryRename, refreshDemoLibrary, setProgressText, t]);

  const handleLoadDemoFromLibrary = useCallback(
    async (items, opts = {}) => {
      if (workspaceVisit?.active === false) return null;
      const { resolvedByDemoId, skipLoadingOverlay = false, accountSteamId, preferredPlayer = null, analysisView = null } = opts;
      if (!skipLoadingOverlay) {
        setLibraryLoadingOverlay(true);
        setLibraryLoadingText(t("app.libraryLoadingDemo"));
      }
      try {
        const list = Array.isArray(items) ? items : [items];
        const loaded = await Promise.all(
          list.map(async (item) => {
            const playersResult =
              item.players != null
                ? { players: item.players, match_meta: item.match_meta }
                : (await API.get(`/demos/${item.id}/players`)).data;
            return {
              ...buildLoadedLibraryDemo(item, playersResult),
              preferredSteamId: item.owner_steam_id || accountSteamId || "",
            };
          }),
        );

        if (workspaceVisit?.active === false) return null;
        const handoff = prepareLibraryAnalysisHandoff(loaded, resolvedByDemoId, localSteamId);
        const firstLoaded = loaded[0];
        if (preferredPlayer && firstLoaded) {
          const parsedPlayers = handoff.parsedMatches?.[0]?.players ?? firstLoaded.cached_result?.players ?? null;
          const playerKey = resolveAnalysisPlayerKey(
            firstLoaded.players,
            parsedPlayers,
            preferredPlayer.name,
            preferredPlayer.steamId,
          );
          if (playerKey) {
            handoff.activePlayerTabs[0] = playerKey;
            const existing = handoff.selectedPlayers[0] || [];
            if (!existing.includes(playerKey)) {
              handoff.selectedPlayers[0] = [playerKey, ...existing];
            }
          }
        }
        if (analysisView && firstLoaded) {
          applyDemoAnalysisView(firstLoaded, analysisView);
        } else {
          resetDemoAnalysisDefaultView(loaded);
        }
        setUploadedDemos(loaded);
        setParsedMatches(handoff.parsedMatches);
        setLibraryDemoIdsByIndex(handoff.libraryDemoIdsByIndex);
        setCurrentMatchIndex(0);
        setSelectedPlayers(handoff.selectedPlayers);
        setActivePlayerTabs(handoff.activePlayerTabs);
        setFreezeToDeathRoundsByMatch(handoff.freezeToDeathRoundsByMatch);
        setSelectedClientClipUids(new Set());
        setProgressText("");
        navigate("/analysis");
        return loaded;
      } catch (error) {
        setProgressText(
          t("app.libraryLoadFail", { msg: demoBatchFailureMessage(error, t) }),
          { isError: true },
        );
        return null;
      } finally {
        if (!skipLoadingOverlay) {
          setLibraryLoadingOverlay(false);
          setLibraryLoadingText(t("app.libraryLoadingDemo"));
        }
      }
    },
    [
      localSteamId,
      navigate,
      workspaceVisit,
      setActivePlayerTabs,
      setCurrentMatchIndex,
      setFreezeToDeathRoundsByMatch,
      setParsedMatches,
      setProgressText,
      setSelectedClientClipUids,
      setSelectedPlayers,
      setUploadedDemos,
      t,
    ],
  );

  const prefetchDemoSummary = useCallback((demo) => {
    const id = demo?.id;
    if (id == null || demo?.status === "indexing" || demo?.status === "pending") return;
    const key = Number(id);
    const sig = summarySig(demo);
    const cached = demoSummaryCache.get(key);
    if (cached && cached.sig === sig && Date.now() - cached.ts < SUMMARY_CACHE_TTL_MS) return;
    if (demoSummaryInflight.has(key)) return;
    const promise = API.post("/demos/batch-summary", { ids: [key] })
      .then(({ data }) => {
        const item = Array.isArray(data?.items) ? data.items.find((x) => Number(x?.id) === key) : null;
        if (item) {
          demoSummaryCache.set(key, { sig, item, ts: Date.now() });
        }
        return data;
      })
      .catch(() => null)
      .finally(() => {
        demoSummaryInflight.delete(key);
      });
    demoSummaryInflight.set(key, promise);
  }, []);

  const handleLoadSelectedLibraryDemos = useCallback(async (requestedIds = null, opts = {}) => {
    const { showLoadingOverlay = true, preferredPlayer = null, analysisView = null } = opts;
    const sourceIds = Array.isArray(requestedIds)
      ? requestedIds
      : Array.from(selectedLibraryDemoIds);
    const ids = [...new Set(sourceIds.filter((id) => id != null))];
    if (!ids.length || loadingSelectedDemos.current || workspaceVisit?.active === false) return;
    loadingSelectedDemos.current = true;
    let showedOverlay = false;
    try {
      ids.sort((a, b) => Number(a) - Number(b));
      let data = null;
      if (ids.length === 1) {
        const onlyId = Number(ids[0]);
        const row = demoLibraryItems.find((it) => Number(it.id) === onlyId);
        const sig = row ? summarySig(row) : "";
        const cached = demoSummaryCache.get(onlyId);
        if (cached && (!sig || cached.sig === sig) && Date.now() - cached.ts < SUMMARY_CACHE_TTL_MS) {
          data = { items: [cached.item], failed: [] };
        } else if (demoSummaryInflight.has(onlyId)) {
          const prefetched = await demoSummaryInflight.get(onlyId);
          if (prefetched?.items?.length) data = prefetched;
        }
      }
      if (!data) {
        if (showLoadingOverlay) {
          showedOverlay = true;
          setLibraryLoadingOverlay(true);
          setLibraryLoadingText(t("app.libraryLoadingDemo"));
        }
        const res = await API.post("/demos/batch-summary", { ids });
        data = res.data;
        if (Array.isArray(data?.items)) {
          const now = Date.now();
          for (const item of data.items) {
            if (item?.id != null) {
              demoSummaryCache.set(Number(item.id), { sig: summarySig(item), item, ts: now });
            }
          }
        }
      }
      if (workspaceVisit?.active === false) return;
      const failedItems = Array.isArray(data.failed) ? data.failed : [];
      if (!data.items?.length) {
        setBatchLoadError({
          open: true,
          failed: normalizeDemoBatchFailures(failedItems, t, "library"),
          mode: "analysis",
        });
        return;
      }
      const loaded = await handleLoadDemoFromLibrary(data.items, {
        skipLoadingOverlay: true,
        accountSteamId: libraryAdvFilters.ownerSteamId,
        preferredPlayer,
        analysisView,
      });
      if (loaded?.length) {
        const idMap = Object.fromEntries(
          loaded.map((demo, index) => [index, demo.id]),
        );
        if (showedOverlay) setLibraryLoadingOverlay(false);
        await autoParseLoadedDemosRef.current?.(loaded, idMap, failedItems);
      }
      return loaded;
    } catch (error) {
      if (workspaceVisit?.active === false) return;
      const failed = error.response?.data?.detail?.failed;
      if (Array.isArray(failed) && failed.length) {
        setBatchLoadError({
          open: true,
          failed: normalizeDemoBatchFailures(failed, t, "library"),
          mode: "load",
        });
      } else {
        setProgressText(
          t("app.libraryLoadSelectedFail", {
            msg: demoBatchFailureMessage(error, t),
          }),
          { isError: true },
        );
      }
    } finally {
      loadingSelectedDemos.current = false;
      if (showedOverlay) setLibraryLoadingOverlay(false);
    }
  }, [
    autoParseLoadedDemosRef,
    demoLibraryItems,
    handleLoadDemoFromLibrary,
    workspaceVisit,
    libraryAdvFilters.ownerSteamId,
    selectedLibraryDemoIds,
    setProgressText,
    t,
  ]);

  const selectLibraryPage = useCallback(() => {
    setSelectedLibraryDemoIds((previous) => {
      const next = new Set(previous);
      for (const item of demoLibraryItems) next.add(item.id);
      return next;
    });
  }, [demoLibraryItems]);

  const selectAllLibraryDemos = useCallback(async () => {
    try {
      const cap = 1000;
      const wanted = libraryTotal != null ? Math.min(libraryTotal, cap) : cap;
      const params = { limit: wanted, offset: 0 };
      if (librarySearchQ) params.q = librarySearchQ;
      appendFilterParams(params);
      const { data } = await API.get("/demos/ids", { params });
      setSelectedLibraryDemoIds(new Set(data.ids || []));
      if (libraryTotal != null && libraryTotal > cap) {
        setProgressText(t("app.librarySelectAllCapped", { cap }));
      }
    } catch (error) {
      setProgressText(
        t("app.librarySelectAllFail", {
          msg: error.response?.data?.detail || error.message,
        }),
        { isError: true },
      );
    }
  }, [appendFilterParams, librarySearchQ, libraryTotal, setProgressText, t]);

  const clearLibrarySelection = useCallback(() => {
    setSelectedLibraryDemoIds(new Set());
  }, []);

  return {
    demoLibraryItems,
    libraryOrder,setLibraryOrder,indexingProgress,focusDemo,setFocusDemo,
    libraryLoading,
    libraryScanning,
    libraryLoadingOverlay,
    setLibraryLoadingOverlay,
    libraryLoadingText,
    libraryPage,
    setLibraryPage,
    libraryHasNextPage,
    libraryTotal,
    newDownload: Boolean(newDownload),
    refreshCurrentView,
    selectedLibraryDemoIds,
    setSelectedLibraryDemoIds,
    libraryDemoIdsByIndex,
    setLibraryDemoIdsByIndex,
    libraryRename,
    setLibraryRename,
    libraryDeletePrompt,
    setLibraryDeletePrompt,
    librarySearchInput,
    setLibrarySearchInput,
    librarySearchQ,
    setLibrarySearchQ,
    libraryAdvFilters,
    setLibraryAdvFilters,
    libraryJumpDraft,
    setLibraryJumpDraft,
    libraryPageSize,
    setLibraryPageSize,
    libraryTotalPages,
    batchLoadError,
    setBatchLoadError,
    hasLibraryAdvancedFilters,
    refreshDemoLibrary,
    handleLibrarySearchSubmit,
    handleLibraryPageJump,
    handleScanDemos,
    handleDeleteDemo,
    handleDeleteDemoFile,
    handleLibraryBatchDelete,
    handleSaveLibraryRename,
    handleLoadDemoFromLibrary,
    handleLoadSelectedLibraryDemos,
    prefetchDemoSummary,
    selectLibraryPage,
    selectAllLibraryDemos,
    clearLibrarySelection,
  };
}
