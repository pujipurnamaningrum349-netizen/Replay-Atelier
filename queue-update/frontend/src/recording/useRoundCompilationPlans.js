import { usesGroupedReplays } from "../utils/groupedCompilationReplays";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import API from "../api/api";
import { buildRecordingQueueRequestsFromQueue } from "../utils/recordingBatch";
import { queueKillEvents } from "../utils/queueKillSelection.js";
import { isRoundTimelineRoundClip } from "../utils/montageUtils";
import { isFreezeToDeathCompilation } from "../utils/freezeToDeathRoundFilter";

export const RoundCompilationPlansContext = createContext({});
export const useRoundCompilationPlan = (item) => useContext(RoundCompilationPlansContext)[item?.id];

function isSegmentEditableClip(clip) {
  if (!clip || typeof clip !== "object") return false;
  if (clip.free_range || isRoundTimelineRoundClip(clip)) return false;
  if (queueKillEvents(clip).length > 0) return true;
  if (Array.isArray(clip.kill_ticks) && clip.kill_ticks.length > 0) return true;
  if (clip.timeline_record_kind === "kill" || clip.timeline_record_kind === "death") return true;
  return ["highlight", "fail"].includes(String(clip.category || "")) || ["rival_kills", "all_kills", "weapon_kills", "nemesis_deaths", "all_deaths"].includes(String(clip.compilation_kind || ""));
}

// UI-only previews, using the same DTO builder and backend planner as execution.
// No OBS, HLAE, native extension or Pro dependencies.
export function useRoundCompilationPlans(queue, globalPacing, uploadedDemos, parsedMatches, demoLibraryItems, editableItemId = null) {
  const [results, setResults] = useState({});
  const [revision, setRevision] = useState(0);
  const cache = useRef(new Map());
  const lastEditable = useRef(null);
  const specs = useMemo(() => queue.filter((item) =>
    isFreezeToDeathCompilation(item.clipData) || usesGroupedReplays(item) || item.separateKills
      || item.killGrouping != null || item.segmentLayout || Object.keys(item.segmentPacing || {}).length > 0
      || (item.pacing_override?.xray_split_mode && item.pacing_override.xray_split_mode !== "none")
      || (item.pacing_override?.victim_xray_split_mode && item.pacing_override.victim_xray_split_mode !== "none")
      || (editableItemId === item.id && isSegmentEditableClip(item.clipData)),
  ).map((item) => {
    try {
      const [dto] = buildRecordingQueueRequestsFromQueue([item], globalPacing, uploadedDemos, parsedMatches, demoLibraryItems);
      if (!dto) return null;
      dto.request_id = "round-preview";
      delete dto.kill_transitions;
      return {
        id: item.id,
        key: JSON.stringify(dto),
        dto,
        editable: editableItemId === item.id,
        eventKey: JSON.stringify([Boolean(dto.separate_kills), Boolean(dto.keep_kill_montage),
          dto.events?.map(({ tick }) => tick), dto.omitted_kill_ticks, dto.kill_joins]),
      };
    } catch (error) {
      return { id: item.id, errorKey: error.translationKey || "ftd.errorNoWindows" };
    }
  }).filter(Boolean), [queue, globalPacing, uploadedDemos, parsedMatches, demoLibraryItems, editableItemId]);
  // Moving focus or unlocking editing after the initial check does not change the DTO.
  const signature = JSON.stringify(specs.map(({ key, dto }) => ({ key, dto })));
  useEffect(() => {
    const spec = specs.find(entry => entry.editable);
    if (!spec) return;
    const result = results[spec.key] || cache.current.get(spec.key);
    if (result?.status === "ready") {
      lastEditable.current = { id: spec.id, eventKey: spec.eventKey, plan: result.plan };
    }
  }, [specs, results]);
  useEffect(() => {
    const controller = new AbortController();
    const current = JSON.parse(signature);
    let cursor = 0;
    async function worker() {
      while (cursor < current.length && !controller.signal.aborted) {
        const spec = current[cursor++];
        if (!spec.dto) continue;
        let result = cache.current.get(spec.key);
        if (!result) {
          try {
            // Only retry the read-only preview. Superseded edits and invalid DTOs must stay cancelled.
            const preview = () => API.post("/recording/plan", spec.dto, { signal: controller.signal, timeout: 15000 });
            const { data } = await preview().catch(async (error) => {
              const transient = ["ERR_NETWORK", "ECONNABORTED", "ETIMEDOUT"].includes(error?.code)
                || [502, 503, 504].includes(error?.response?.status);
              if (!transient || controller.signal.aborted) throw error;
              await new Promise(resolve => setTimeout(resolve, 250));
              if (controller.signal.aborted) throw error;
              return preview();
            });
            if (!Array.isArray(data?.active_segments) || !Number.isFinite(data.estimated_duration_sec)) throw new Error("Invalid plan");
            result = { status: "ready", plan: data };
            cache.current.set(spec.key, result);
            if (cache.current.size > 64) cache.current.delete(cache.current.keys().next().value);
          } catch {
            result = { status: "error", errorKey: "ftd.planFailed" };
          }
        }
        if (!controller.signal.aborted) {
          setResults((old) => ({ ...old, [spec.key]: result }));
        }
      }
    }
    setResults({});
    for (let n = 0; n < Math.min(4, current.length); n++) void worker();
    return () => controller.abort();
  }, [signature, revision]);
  return Object.fromEntries(specs.map((spec) => {
    if (spec.errorKey) return [spec.id, { status: "error", errorKey: spec.errorKey }];
    const last = lastEditable.current;
    const plan = spec.editable && last?.id === spec.id && last.eventKey === spec.eventKey ? last.plan : undefined;
    const result = results[spec.key] || cache.current.get(spec.key) || { status: "loading", plan };
    return [spec.id, { ...result, retry: () => setRevision((n) => n + 1) }];
  }));
}
