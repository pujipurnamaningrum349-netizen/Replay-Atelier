import { ArrowLeft, BarChart3 } from "lucide-react";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { useSafeOptionalAppShell } from "../../utils/safeAppShell.js";
import { useLocaleStore } from "../../i18n/localeStore.js";
import {
  analysisTabDisplayLabel,
  routeDisplayLabel,
  useWorkspaceNavigationStore,
} from "../../stores/workspaceNavigationStore.js";

export default function ContextualReturnActions(props) {
  const inRouter = useInRouterContext();
  if (!inRouter) return null;
  return <ContextualReturnActionsInner {...props} />;
}

function ContextualReturnActionsInner({ sourceItem, forceShowAnalysis }) {
  const s = useSafeOptionalAppShell();
  const location = useLocation();
  const navigate = useNavigate();
  const en = useLocaleStore((state) => state.effectiveLocale === "en");
  const previousRoute = useWorkspaceNavigationStore((state) => state.previousRoute);
  const lastAnalysisContext = useWorkspaceNavigationStore((state) => state.lastAnalysisContext);

  const page = ({ "/": "guide", "/cosmetics-workshop": "workshop", "/lite-cut": "litecut", "/player-game-config": "player-cfg" })[location.pathname] || location.pathname.slice(1);
  const previousTestId = page === "settings" ? "settings-origin-back" : page + "-back-to-previous";
  const analysisTestId = page + "-back-to-analysis";
  const onAnalysisPage = location.pathname === "/analysis";
  const hasAnalysisTarget = Boolean(s?.hasDemos || lastAnalysisContext || sourceItem || forceShowAnalysis);
  const canReturnToAnalysis = !onAnalysisPage && hasAnalysisTarget && previousRoute?.pathname !== "/analysis";

  const canReturnToPrevious = Boolean(previousRoute?.pathname)
    && previousRoute.pathname !== location.pathname;

  if (!canReturnToAnalysis && !canReturnToPrevious) return null;

  const analysisMeta = lastAnalysisContext;
  const targetMap = analysisMeta?.mapName ? analysisMeta.mapName.replace(/^de_/, "") : "";
  const targetTab = analysisMeta?.view?.tab ? analysisTabDisplayLabel(analysisMeta.view.tab, en) : "";
  const analysisHint = [
    analysisMeta?.displayName || analysisMeta?.demoFilename,
    targetMap,
    analysisMeta?.targetPlayer,
    targetTab,
  ].filter(Boolean).join(" · ");

  const handleReturnAnalysis = async () => {
    if (s?.hasDemos && !sourceItem) {
      navigate("/analysis");
      return;
    }
    const target = sourceItem || (s?.hasDemos ? null : lastAnalysisContext);
    if (target && s?.openRecordingSourceInAnalysis) {
      const ok = await s.openRecordingSourceInAnalysis(target);
      if (!ok) navigate("/analysis");
      return;
    }
    navigate("/analysis");
  };

  const handleReturnPrevious = () => {
    if (!previousRoute?.pathname) return;
    const index = window.history.state?.idx;
    if (Number.isInteger(index) && Number.isInteger(previousRoute.index) && previousRoute.index < index) {
      navigate(previousRoute.index - index);
      return;
    }
    navigate(previousRoute.pathname + (previousRoute.search || ""), {
      replace: true, state: { workspaceReturn: true },
    });
  };

  const pillClass = "inline-flex shrink-0 h-7 items-center gap-1.5 rounded-full border border-cs2-border-subtle bg-cs2-bg-elevated/90 px-2.5 text-xs font-semibold text-cs2-text-primary backdrop-blur-md transition-[border-color,color,background-color,transform] duration-150 hover:border-cs2-accent/60 hover:text-cs2-accent active:scale-[0.98]";

  return (
    <nav data-testid="workspace-returns" aria-label={en ? "Back navigation" : "页面返回"}
      className="flex min-w-0 items-center gap-2 overflow-x-auto border-b border-cs2-border-subtle bg-cs2-bg-card px-4 py-1.5 shadow-none">
      {canReturnToPrevious && (
        <button
          type="button"
          data-testid={previousTestId}
          onClick={handleReturnPrevious}
          className={pillClass}
        >
          <ArrowLeft className="h-3 w-3 shrink-0" aria-hidden />
          <span>{en ? `Back to ${routeDisplayLabel(previousRoute.pathname, true)}` : `返回${routeDisplayLabel(previousRoute.pathname, false)}`}</span>
        </button>
      )}
      {canReturnToAnalysis && (
        <button
          type="button"
          data-testid={analysisTestId}
          title={analysisHint || (en ? "Return to recent Demo Analysis" : "回到刚才的 Demo 分析")}
          onClick={() => void handleReturnAnalysis()}
          className={pillClass}
        >
          {canReturnToPrevious ? <BarChart3 className="h-3 w-3 shrink-0 text-cs2-accent" aria-hidden /> : <ArrowLeft className="h-3 w-3 shrink-0" aria-hidden />}
          <span>{canReturnToPrevious ? (en ? "Demo Analysis" : "Demo 分析") : (en ? "Back to Demo Analysis" : "返回 Demo 分析")}</span>
          {targetMap && (
            <span className="hidden xl:inline text-[10px] font-normal text-cs2-text-muted">
              · {targetMap}
            </span>
          )}
        </button>
      )}
    </nav>
  );
}
