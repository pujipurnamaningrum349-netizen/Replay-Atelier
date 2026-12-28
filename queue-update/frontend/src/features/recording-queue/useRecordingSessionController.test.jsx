import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import API from "../../api/api";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { useRecordingPreferences } from "../../stores/recordingPreferences";
import { useRecordingSessionController } from "./useRecordingSessionController.js";
import { useVisitActive } from "../../hooks/useWorkspaceOverlays.js";

vi.mock("../../api/api", () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock("../../utils/recordingBatch", () => ({
  buildRecordingQueueRequestsFromQueue: (queue) => queue.map((item) => ({
    request_id: item.id, source_ref: { queue_item_id: item.id },
    demo: { demo_path: `/${item.id}.dem`, demo_filename: `${item.id}.dem` },
  })),
  applySessionObsTransitionToRequests: (requests) => requests,
}));

describe("recording queue result persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRecordingQueue.setState({queue: []});
    useRecordingPreferences.setState({autoNext:true, showFps:false});
    API.get.mockResolvedValue({ data: { restore_required: false } });
    API.post.mockImplementation(async (url) => ({
      data: url === "/obs/config-check" ? { connected: true } : [],
    }));
  });

  it.each([true,false])("keeps separate retake settings and honors one-shot continuation only after recovery (%s)", async ok=>{
    const queue=[{id:"one",manualStart:true,captureOverrides:{fps:60,appearance:"snow"}},
      {id:"two",manualStart:true,captureOverrides:{fps:120,appearance:"rain"}}];
    useRecordingPreferences.setState({autoNext:false});
    useRecordingQueue.setState({queue});
    const options = {queue,t:k=>k,setProgressText:vi.fn(),setQueueDrawerOpen:vi.fn()};
    const {result}=renderHook(()=>useRecordingSessionController(options));
    const sent=[];
    API.post.mockImplementation(async (_,body)=>{
      const id=body.requests[0].request_id;
      sent.push([id,body.fps,body.clip_settings?.recording_weather_effect]);
      if (id==="one") useRecordingQueue.setState(s=>({queue:[...s.queue,{id:"three"},{id:"four"}],recordNextIds:["three"]}));
      return {data:[{success:true,request_id:id,recovery:{player_config_restore_state:ok?"restored":"unverified"}}]};
    });
    await act(async()=>result.current.handleWarmupConfirm({}, {engine:"hlae",fps:144}));
    expect(sent).toEqual(ok?[["one",60,"snow"],["two",120,"rain"],["three",144,undefined]]:[["one",60,"snow"]]);
    expect(useRecordingQueue.getState().queue.map(q=>q.id)).toEqual(ok?["four"]:["two","three","four"]);
    expect(useRecordingQueue.getState().recordNextIds).toEqual([]);
    expect(useRecordingPreferences.getState().autoNext).toBe(false);
  });

  it("does not reopen warmup after leaving the queue while OBS is connecting", async () => {
    let finish;
    API.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const options = { queue: [{ id: "A" }], t: key => key, setProgressText: vi.fn(), setQueueDrawerOpen: vi.fn() };
    const { result, rerender } = renderHook(visit => useRecordingSessionController({
      ...options, workspaceVisit: useVisitActive(visit),
    }), { initialProps: "queue" });
    let checking;
    await act(async () => { checking = result.current.openBatchWarmup({ engine: "obs" }); });
    rerender("settings");
    rerender("queue");
    await act(async () => { finish({ data: { connected: true } }); await checking; });
    expect(result.current.recordWarmupOpen).toBe(false);
    expect(API.post).toHaveBeenCalledTimes(1);
  });

  it.each(["continue", "failed", "paused", "recovery", "missing", "network"])("handles waiting clips during %s", async scenario => {
    const queue = [{id:"A"}];
    useRecordingQueue.setState({queue});
    useRecordingPreferences.setState({showFps:true});
    const options = {queue, t:key=>key, setProgressText:vi.fn(), setQueueDrawerOpen:vi.fn(), uploadedDemos:[],parsedMatches:[],demoLibraryItems:[]};
    const {result} = renderHook(()=>useRecordingSessionController(options));
    const sent = [];
    API.post.mockImplementation(async (_,body)=>{
      const id = body.requests[0].request_id;
      sent.push(id);
      expect(body.show_fps).toBe(true);
      expect(useRecordingQueue.getState().queue).toEqual([]);
      if (id === "A") {
        useRecordingQueue.setState({queue:[{id:"B"}]});
        if (scenario==="paused") useRecordingPreferences.setState({autoNext:false});
        if (scenario==="network") throw new Error("offline");
      }
      return {data:scenario==="missing"?[]:[{request_id:id,success:scenario!=="failed",
        recovery:{player_config_restore_state:scenario==="recovery"?"unverified":"restored"}}]};
    });
    await act(async()=>{await result.current.handleWarmupConfirm({}, {engine:"hlae",fps:120});});
    const retry = ["failed","network","missing"].includes(scenario);
    expect(sent).toEqual(scenario==="continue"?["A","B"]:["A"]);
    expect(useRecordingQueue.getState().queue.map(q=>q.id)).toEqual(scenario==="continue"?[]:retry?["A","B"]:["B"]);
    expect(result.current.notice.outcome).toBe(["paused","continue"].includes(scenario)?"success":"failure");
    expect(result.current.batchRecording).toBe(false);
  });

  it("does not put succeeded items back when another result is unmatched and marks returned failures", async () => {
    const queue = [{ id: "A" }, { id: "B" }];
    useRecordingQueue.setState({ queue });
    const options = {
      t: (key) => key, setProgressText: vi.fn(), setQueueDrawerOpen: vi.fn(),
      queue, clearQueue: vi.fn(), obsConfig: {},
      uploadedDemos: [], parsedMatches: [], demoLibraryItems: [],
    };
    const { result } = renderHook(() => useRecordingSessionController(options));
    API.post.mockResolvedValueOnce({
      data: [
        { request_id: "A", success: true },
        { request_id: "B", success: false, error: "failed" },
        { request_id: "unknown", success: false, error: "extra failure" },
      ],
    });
    await act(async () => {
      await result.current.handleWarmupConfirm({}, { engine: "hlae", fps: 120 });
    });
    const remaining = useRecordingQueue.getState().queue;
    expect(remaining.map((q) => q.id)).toEqual(["B"]);
    expect(remaining[0].returnedFromFailure).toBe(true);
  });

  it("keeps the queue when recording completed but library registration failed", async () => {
    const failed = {
      request_id: "demo-a", success: false, output_path: "finished.mp4",
      error: "Recording finished, but saving it to the library failed",
    };
    API.post.mockImplementation(async (url) => ({
      data: url === "/obs/config-check" ? { connected: true } : [failed],
    }));
    const options = {
      t: (key) => key, setProgressText: vi.fn(), setQueueDrawerOpen: vi.fn(),
      queue: [{ id: "demo-a" }], clearQueue: vi.fn(), obsConfig: {},
      uploadedDemos: [], parsedMatches: {}, demoLibraryItems: [],
    };
    const { result } = renderHook(() => useRecordingSessionController(options));
    await act(async () => { await result.current.openBatchWarmup(); });
    await act(async () => { await result.current.handleWarmupConfirm({ experimental_pov_enabled: false }); });
    expect(options.clearQueue).not.toHaveBeenCalled();
    expect(result.current.batchRecording).toBe(false);
  });

  it("uses the saved one-click OBS connection for Atelier queue preflight and recording", async () => {
    vi.stubGlobal("__APP_VERSION__", "2.8.5-atelier.6");
    try {
      API.get.mockImplementation(async url => ({ data: url === "/obs-config/status" ? {
        obs_connected:true, scene:{dedicated_scene_exists:true,capture_source_exists:true,source_fit_to_canvas:true},
        recording:{output_mode:"Simple",encoder:"nvenc",format:"hybrid_mp4"}
      } : { restore_required:false } }));
      API.post.mockImplementation(async (url) => ({
        data: url === "/obs/connect" ? { connected: true } : [],
      }));
      const options = {
        t: (key) => key, setProgressText: vi.fn(), setQueueDrawerOpen: vi.fn(),
        queue: [{ id: "demo-a" }], clearQueue: vi.fn(),
        obsConfig: { host: "localhost", port: 4444 },
        uploadedDemos: [], parsedMatches: [], demoLibraryItems: [],
      };
      const { result } = renderHook(() => useRecordingSessionController(options));
      await act(async () => { await result.current.openBatchWarmup({ engine: "obs", frameLayout: "stretch_4_3" }); });
      expect(API.post).toHaveBeenCalledWith("/obs/connect",undefined,expect.objectContaining({ signal:expect.any(AbortSignal) }));
      expect(result.current.recordWarmupOpen).toBe(true);
      await act(async () => { await result.current.handleWarmupConfirm({ experimental_pov_enabled: false }); });
      const recording = API.post.mock.calls.find(([url]) => url === "recording/queue");
      expect(recording?.[1]).not.toHaveProperty("obs");
      expect(recording?.[1]).toHaveProperty("frame_layout", "stretch_4_3");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sends queued clips to HLAE with the selected FPS without connecting to OBS", async () => {
    vi.stubGlobal("__APP_VERSION__", "2.8.5-atelier.7");
    try {
      const options = {
        t: (key) => key, setProgressText: vi.fn(), setQueueDrawerOpen: vi.fn(),
        queue: [{ id: "demo-a" }], clearQueue: vi.fn(), obsConfig: {},
        uploadedDemos: [], parsedMatches: [], demoLibraryItems: [],
      };
      const { result } = renderHook(() => useRecordingSessionController(options));
      await act(async () => { await result.current.openBatchWarmup({ engine: "hlae", fps: 144, frameLayout: "stretch_4_3" }); });

      expect(API.post).toHaveBeenCalledTimes(1);
      expect(API.post).toHaveBeenCalledWith("recording/queue/hlae", {
        fps: 144,
        frame_layout: "stretch_4_3",
        requests: [expect.objectContaining({ request_id: "demo-a" })],
      }, { timeout: 0 });
      expect(result.current.recordWarmupOpen).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports HLAE during capture and abort, then clears the active engine", async () => {
    vi.stubGlobal("__APP_VERSION__", "2.8.5-atelier.18");
    try {
      let resolveRecording;
      const reply = new Promise((resolve) => { resolveRecording = resolve; });
      API.post.mockImplementation((url) => {
        if (url === "recording/queue/hlae") return reply;
        return Promise.resolve({ data: { status: "aborting" } });
      });
      const options = {
        t: (key) => key, setProgressText: vi.fn(), setQueueDrawerOpen: vi.fn(),
        queue: [{ id: "demo-a" }], clearQueue: vi.fn(), obsConfig: {},
        uploadedDemos: [], parsedMatches: [], demoLibraryItems: [],
      };
      const { result } = renderHook(() => useRecordingSessionController(options));
      let running;
      await act(async () => { running = result.current.openBatchWarmup({ engine: "hlae", fps: 120 }); });
      expect(result.current.recordingEngine).toBe("hlae");
      expect(result.current.batchRecording).toBe(true);
      await act(async () => { await result.current.handleAbortBatchRecording(); });
      expect(options.setProgressText).toHaveBeenCalledWith("app.abortingHlaeRecording", { loading: true });
      expect(API.post.mock.calls.map(([url]) => url)).toEqual(["recording/queue/hlae", "recording/abort"]);
      await act(async () => {
        resolveRecording({ data: [{ request_id: "demo-a", success: false, error: "aborted" }] });
        await running;
      });
      expect(result.current.recordingEngine).toBeNull();
      expect(result.current.recordingResults[0].recording_engine).toBe("hlae");
    } finally {
      vi.unstubAllGlobals();
    }
  });

});
