// Runs inside HLAE's public mirv-script host. The launcher supplies the plan.
(() => {
  const plan = /*ATELIER_PLAN*/null;
  if (!plan || !mirv.events?.clientFrameStageNotify) return;
  const hideDemoControls = plan.hideDemoControls ?? [
    "cl_spec_show_bindings 0",
    "cl_trueview_show_status 0",
    "mirv_panorama panelStyle panelId=HudDemoController opacity=0",
    "mirv_panorama panelStyle panelId=trueview_row opacity=0",
  ].join("; ");
  const owner = "replay-atelier-" + plan.demo;
  const request = (command) => mirv.exec(command);
  const notice = (text) => mirv.message("[Replay Atelier] " + text + "\n");
  const expectedDemo = (plan.demo + ".dem").toLowerCase();
  const matchingDemo = () => {
    const value = mirv.getDemoFilePath();
    const filename = typeof value === "string" ? value.replaceAll("\\", "/").split("/").pop().toLowerCase() : "";
    return filename === expectedDemo || filename === plan.demo.toLowerCase();
  };
  const seekTimeout = 18_000;
  let next = 0;
  let state = "loading";
  let deadline = Date.now() + 90_000;
  let arrivedAt = 0;
  let takeFolder = null;
  const finished = [];
  let loadedSince = 0, loadedFrames = 0;
  let stableSince = 0, stableFrames = 0, firstStableTick = 0, lastTick = 0;
  let seekRetries = 0;
  let controlConnected = false, reconnectAt = 0;

  function resetView() {
    stableSince = stableFrames = firstStableTick = lastTick = 0;
  }

  function viewReady(clip, tick, now) {
    if (clip.target && !spectating(clip.target)) {
      resetView();
      aimAtPlayer(clip.target, now);
      return false;
    }
    if (!plan.closeGame) return true;
    if (tick < lastTick || tick - lastTick > 16) resetView();
    if (!stableFrames) {
      stableSince = now;
      firstStableTick = tick;
    }
    lastTick = tick;
    stableFrames++;
    // Require consecutive rendered frames and a moving demo clock. Short
    // pre-rolls can also establish the camera while paused at the seek point.
    const available = clip.start - clip.preroll;
    return stableFrames >= 8 && now - stableSince >= 450 &&
      tick - firstStableTick >= Math.min(20, Math.max(0, available - 4));
  }

  async function submitTakes() {
    if (!plan.endpoint) return;
    const receipt = JSON.stringify({ token: plan.token, takes: finished });
    for (let attempt = 0; attempt < 3; ++attempt) {
      let socket;
      try {
        socket = await mirv.connect_async(plan.endpoint);
        await socket.out.send(receipt);
        if (await socket.in.next() !== "ok") throw new Error("Recording receipt rejected");
        notice("Finished takes queued for MP4 export.");
        await socket.in.next().catch(() => null);
        return;
      } catch (_) {
        // The receiver is idempotent, including when an acknowledgement was lost.
      } finally {
        if (socket) {
          socket.in.drop();
          socket.out.drop();
        }
      }
    }
    notice("Automatic MP4 export could not start. The original frames are still available.");
  }

  function release(text, stopRecording, cancelled = false) {
    mirv.events.clientFrameStageNotify.off(owner);
    mirv.events.recordStart.off(owner);
    mirv.events.recordEnd.off(owner);
    if (globalThis.replayAtelierStop === stop) delete globalThis.replayAtelierStop;
    if (stopRecording) request("mirv_streams record end");
    if (mirv.isPlayingDemo() && matchingDemo()) request("demo_pause");
    // Stop local playback after the last WAV closes, before the mixer is restored.
    if (plan.closeGame && plan.backgroundAudio) request("volume 0");
    notice(text);
    if (cancelled && plan.closeGame) {
      // The queue already knows this run was cancelled. Do not wait for a
      // second WebSocket handshake or submit unfinished clips for encoding.
      request("quit");
      return;
    }
    void submitTakes().finally(() => {
      if (plan.closeGame) request("quit");
    });
  }

  async function listenForStop() {
    if (controlConnected || state === "stopped" || state === "done") return;
    controlConnected = true;
    let socket;
    try {
      socket = await mirv.connect_async(plan.endpoint);
      await socket.out.send(JSON.stringify({ token: plan.token, action: "control" }));
      if (await socket.in.next() === "stop" && state !== "done" && state !== "stopped") stop();
    } catch (_) {
      // The recording receipt uses an independent connection.
    } finally {
      controlConnected = false;
      reconnectAt = Date.now() + 500;
      socket?.in.drop();
      socket?.out.drop();
    }
  }

  function samePlayer(entity, target) {
    if (!entity?.isPlayerController()) return false;
    if (target.steamid) return String(entity.getSteamId()) === target.steamid;
    return entity.getPlayerName() === target.name || entity.getSanitizedPlayerName() === target.name;
  }

  function spectating(target) {
    const local = mirv.getEntityFromSplitScreenPlayer(0);
    const pawn = local && mirv.getEntityFromIndex(mirv.getHandleEntryIndex(local.getPlayerPawnHandle()));
    const observed = pawn && mirv.getEntityFromIndex(mirv.getHandleEntryIndex(pawn.getObserverTargetHandle()));
    const controller = observed && mirv.getEntityFromIndex(mirv.getHandleEntryIndex(observed.getPlayerControllerHandle()));
    return samePlayer(controller, target);
  }

  let nextSpecAttempt = 0;
  function aimAtPlayer(target, now) {
    if (now < nextSpecAttempt) return;
    nextSpecAttempt = now + 120;
    const slots = [];
    for (let slot = 1; slot <= 64; slot += 1) {
      if (samePlayer(mirv.getEntityFromIndex(slot), target)) slots.push(slot);
    }
    if (slots.length === 1) request("spec_mode 5; spec_player " + slots[0]);
  }

  function skipClip(now, reason) {
    request("demo_pause");
    notice("Clip " + (next + 1) + " skipped: " + reason);
    next += 1;
    state = "between";
    arrivedAt = now + 400;
  }

  function stop() {
    if (state === "stopped" || state === "done") return;
    const recording = ["started", "capturing", "finishing"].includes(state);
    state = "stopped";
    release("Queue stopped.", recording, true);
  }

  function beginSeek(now) {
    if (next === plan.clips.length) {
      release("Queue completed. Recorded clips: " + next, false);
      state = "done";
      return;
    }
    const clip = plan.clips[next];
    resetView();
    state = "seeking";
    nextSpecAttempt = 0;
    deadline = now + seekTimeout;
    arrivedAt = now + 400;
    const output = plan.output + "/take_" + (next + 1);
    request('demo_pause; mirv_streams record name "' + output + '"; demo_gototick ' + clip.preroll);
    notice("Seeking to clip " + (next + 1) + " of " + plan.clips.length + ".");
  }

  mirv.events.recordStart.on(owner, (event) => {
    if (state === "started") {
      takeFolder = event?.takeFolder || null;
      state = "capturing";
      notice("Recording clip " + (next + 1) + ".");
    }
  });
  mirv.events.recordEnd.on(owner, () => {
    if (state === "finishing") {
      if (takeFolder) finished.push({ index: next + 1, folder: takeFolder });
      takeFolder = null;
      next += 1;
      state = "between";
      arrivedAt = Date.now() + 400;
    }
  });
  mirv.events.clientFrameStageNotify.on(owner, ({ curStage, isBefore }) => {
    if (curStage !== 12 || isBefore) return;
    const now = Date.now();
    if (plan.closeGame && !controlConnected && now >= reconnectAt) void listenForStop();
    const playing = mirv.isPlayingDemo() && matchingDemo();
    if (!playing) {
      loadedSince = loadedFrames = 0;
      if (state !== "loading" || now > deadline) {
        release("The planned Demo is no longer playing.", ["started", "capturing", "finishing"].includes(state));
        state = "stopped";
      }
      return;
    }
    const tick = mirv.getDemoTick();
    if (!Number.isFinite(tick) || tick < 1) {
      loadedSince = loadedFrames = 0;
      resetView();
      if (now > deadline && state !== "capturing") stop();
      return;
    }
    const clip = plan.clips[next];
    if (state === "loading" || state === "between" && now >= arrivedAt) {
      if (state === "loading" && plan.closeGame) {
        if (!loadedFrames++) loadedSince = now;
        if (loadedFrames < 12 || now - loadedSince < 1600) return;
      }
      seekRetries = 0;
      beginSeek(now);
    } else if (state === "seeking" && now >= arrivedAt && tick >= clip.preroll && tick < clip.start) {
      if (plan.closeGame && clip.start - clip.preroll < 48 && now < deadline - 1000) {
        viewReady(clip, tick, now);
        if (stableFrames < 8 || now - stableSince < 500) return;
      }
      state = "approach";
      deadline = now + seekTimeout;
      // At this point DemoUI exists again after the seek. Only hide its panel.
      const xrayCmd = "spec_show_xray " + (typeof clip.xray === "boolean" ? (clip.xray ? "1" : "0") : (plan.defaultXray ? "1" : "0"));
      request(hideDemoControls + "; " + xrayCmd + "; demo_resume");
    } else if (state === "approach") {
      const ready = viewReady(clip, tick, now);
      if (tick >= clip.end || now > deadline || (tick >= clip.start && (!ready || (plan.closeGame && tick > clip.start + 3)))) {
        if (plan.closeGame && seekRetries++ < 2) {
          notice("Waiting for a stable view. Retrying the same start tick.");
          beginSeek(now);
        } else {
          skipClip(now, "could not confirm the selected view at its start tick");
        }
      } else if (tick >= clip.start && ready) {
        state = "started";
        deadline = now + 5000;
        const xrayCmd = "spec_show_xray " + (typeof clip.xray === "boolean" ? (clip.xray ? "1" : "0") : (plan.defaultXray ? "1" : "0"));
        request(hideDemoControls + "; " + xrayCmd + "; hideconsole; mirv_streams record start");
      }
    } else if (state === "capturing" && tick >= clip.end) {
      state = "finishing";
      deadline = now + 12_000;
      request("mirv_streams record end; demo_pause");
    } else if (["seeking", "approach", "started", "finishing"].includes(state) && now > deadline) {
      release("Timed out during " + state + " at clip " + (next + 1) + ".", ["started", "finishing"].includes(state));
      state = "stopped";
    }
  });
  globalThis.replayAtelierStop = stop;
  request("mirv_cmd clear; mirv_streams record fps " + plan.fps +
    "; mirv_streams settings edit afxDefault settings afxClassic; mirv_streams record screen enabled 1" +
    "; mirv_streams record startMovieWav 1");
  if (plan.closeGame) {
    request("spec_autodirector 0");
    void listenForStop();
  }
  notice("Queue ready. Waiting for the planned offline Demo.");
})();
