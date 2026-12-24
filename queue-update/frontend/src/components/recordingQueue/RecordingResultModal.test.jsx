/** @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { it, expect, beforeEach, vi } from "vitest";
import API from "../../api/api";
import { useLocaleStore } from "../../i18n/localeStore.js";
import { usePlayerPreference } from "../settings/DesktopPreferences.jsx";
import RecordingResultModal from "./RecordingResultModal.jsx";

beforeEach(() => {
  useLocaleStore.setState({locale:"zh", effectiveLocale:"zh", hydrated:true});
  usePlayerPreference.setState({ player: "builtin" });
});
const clip = { recording_engine:"hlae", _queueItem:{clipData:{duration_sec:92.7, round:6, kill_count:5, category:"highlight"}} };
it("reports default weather once per map and only for saved clips", () => {
  const saved = { ...clip, success: true, weather_fallback_map: "de_mirage",
    recovery: { player_config_restore_state: "restored", player_config_checked_files: 49 } };
  render(<RecordingResultModal open results={[
    { ...saved, request_id: "a" }, { ...saved, request_id: "b" },
    { ...clip, request_id: "c", success: false, weather_fallback_map: "de_train", error: "failed" },
  ]}/>);
  expect(screen.getByText(/使用原版天气/).textContent).toMatch(/^mirage 当前版本/);
  expect(screen.queryByText(/无法确认玩家配置是否已恢复/)).toBeNull();
});
it("keeps an unsuccessful batch out of saved duration", () => {
  render(<RecordingResultModal open results={[{...clip,success:false,error_code:"RECORDING_CONFIG_RESTORE_REQUIRED",error:"pending"}]}/>);
  expect(screen.getByText(/录制失败 · 0 个视频已保存/)).toBeTruthy();
  expect(screen.queryByText(/92.7s|总时长/)).toBeNull();
  expect(screen.getByText(/这一批没有启动/)).toBeTruthy();
});
it("counts the validated video even if restoration is pending, excluding skipped takes", () => {
  const success = {...clip, success:true, recorded_clip_id:11, recorded_clip_duration_sec:88.641667,
    recovery:{ player_config_restore_state:"unverified" }};
  render(<RecordingResultModal open results={[success,{...clip, success:false, error:"pending"}]}/>);
  expect(screen.getByText(/总时长 88.6s/)).toBeTruthy();
  expect(screen.getByText(/无法确认玩家配置是否已恢复/)).toBeTruthy();
  expect(screen.queryByText(/92.7s/)).toBeNull();
});
it("opens the system default player from RecordingResultModal when configured", () => {
  const post = vi.spyOn(API, "post").mockResolvedValue({});
  usePlayerPreference.setState({ player: "system" });
  render(<RecordingResultModal open results={[{...clip, success:true, recorded_clip_id:42, output_path:"C:/Videos/test.mp4"}]}/>);
  fireEvent.click(screen.getByRole("button", { name: "播放" }));
  expect(post).toHaveBeenCalledWith("/montage/videos/recorded/42/play");
  post.mockRestore();
});

it("triggers onRecordAgain even when item edits only carry demo metadata", () => {
  const onRecordAgain = vi.fn();
  const res = {
    recording_engine: "hlae",
    success: true,
    recorded_clip_id: 99,
    _queueItem: {
      id: "tl-99",
      demoPath: "C:/demos/d.dem",
      demoFilename: "d.dem",
      targetPlayer: "dreamk1ller",
      clipData: { timeline_source: "round_timeline_event", timeline_record_kind: "kill", round: 18, category: "highlight" },
    },
  };
  render(<RecordingResultModal open results={[res]} onRecordAgain={onRecordAgain} />);
  fireEvent.click(screen.getByRole("button", { name: "重新录制" }));
  expect(onRecordAgain).toHaveBeenCalledTimes(1);
});
