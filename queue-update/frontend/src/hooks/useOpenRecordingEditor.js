import { useLocation, useNavigate } from "react-router-dom";
import { restoreEdits } from "../utils/recordAgain";
import { useVisitActive } from "./useWorkspaceOverlays";

export function useOpenRecordingEditor() {
  const navigate = useNavigate();
  const { pathname, key } = useLocation();
  const visit = useVisitActive(key);
  return (items) => {
    if (!items?.length) return;
    restoreEdits(items);
    // Keep the draft after a confirmed deletion, but do not pull the user
    // back from a page they opened while that request was in flight.
    if (!visit.active) return;
    navigate("/queue", { replace: pathname === "/queue", state: { editRecording: true } });
  };
}
