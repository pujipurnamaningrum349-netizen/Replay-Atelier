import {render,fireEvent,screen,waitFor} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import API from "../../api/api";
import { RetakeDialog } from "./RetakeDialog";
import { recordingCuts, validateCut, retakeItem } from "../../utils/retake";
import { applyCutSettings, firstCaptureGroup } from "../../utils/cutSettings";
import {buildRecordingQueueRequestsFromQueue} from "../../utils/recordingBatch";

vi.mock("../../api/api",()=>({default:{get:vi.fn()}}));
const p = {name:"Alpha",steamid64:"76561198888888888",spec_slot:1};
const other = {name:"Bravo",steamid64:"76561198888888889",spec_slot:3};
const source={path:"C:/cache/a.dem",filename:"a.dem",meta:{demo_end_tick:4096,all_players:[p,other]}};
const record={id:12,map_name:"de_mirage",weather_effect_id:"rain",round:2,planned_segments:[
  {start_tick:200,end_tick:400,target_player_name:p.name,target_steamid64:p.steamid64},
  {demo_start_tick:500,demo_end_tick:650,target_player_name:p.name,target_steamid64:p.steamid64},
  {start_tick:1000,end_tick:1100,disabled:true}
]};
it("queues only chosen cuts with exact timing and a different POV without deleting the old MP4",async()=>{
  API.get.mockResolvedValue({data:source});
  const save=vi.fn();
  render(<RetakeDialog records={[record]} onSave={save} onClose={vi.fn()} en/>);
  expect(screen.getByRole("dialog").parentElement).toBe(document.body);
  await screen.findByText(/Bravo/);
  fireEvent.click(screen.getByLabelText("Select cut 1"));
  fireEvent.click(screen.getByText("#2 · Alpha"));
  fireEvent.change(screen.getByLabelText("Player POV"),{target:{value:"1"}});
  fireEvent.change(screen.getByLabelText("Start tick"),{target:{value:"660"}});
  expect(screen.getByText("Queue (1)").disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Start tick"),{target:{value:"540"}});
  fireEvent.change(screen.getByLabelText("Appearance"),{target:{value:"snow"}});
  fireEvent.change(screen.getByLabelText("X-ray"),{target:{value:"false"}});
  fireEvent.click(screen.getByText("Queue (1)"));
  await waitFor(()=>expect(save).toHaveBeenCalledTimes(1));
  const cuts=save.mock.calls[0][0];
  expect(cuts).toHaveLength(1);
  expect(cuts[0]).toMatchObject({targetPlayer:"Bravo",targetSteamId:other.steamid64,manualStart:true,captureOverrides:{appearance:"snow",spec_show_xray:false}});
  const [dto]=buildRecordingQueueRequestsFromQueue(cuts,{},[],[],[]);
  expect(dto).toMatchObject({request_type:"timeline_round",target_player:other,rounds:[{round_start_tick:540,round_end_tick:650}],options:{exact_round_range:true}});
  expect(record.weather_effect_id).toBe("rain");
});
it("keeps override groups independent and supports OBS and HLAE without console overrides",()=>{
  const [a,b]=recordingCuts(record);
  expect(validateCut({...a,end:4097},source)).toBe(false);
  const item=retakeItem(a,source);
  const changed=retakeItem({...b,settings:{appearance:"sleet",fps:60,pov_voice_mode:"all",tv_nochat:false,command:"foo"}},source);
  expect(firstCaptureGroup([item,item,changed])).toEqual([item,item]);
  expect(applyCutSettings({},changed,true)).toEqual({fps:60,clip_settings:{recording_weather_effect:"sleet",recording_map_material:"default",pov_voice_mode:"all",tv_nochat:false}});
  expect(applyCutSettings({pov_hud:{}},changed,false)).toMatchObject({weather:{id:"sleet"},pov_hud:{voice_mode:"all"},warmup:{tv_nochat:false}});
});
