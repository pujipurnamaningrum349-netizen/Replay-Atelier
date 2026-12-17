import MontageHistoryPanel from "../components/montage/MontageHistoryPanel";
import { sameMontageVideoPath } from "../components/montage/montageWorkbenchUtils";
import { useMontageStore } from "../stores/montageStore";

function updateLatestExport(change) {
  const { lastExport, setLastExport } = useMontageStore.getState();
  if (sameMontageVideoPath(lastExport?.output_path, change.old_path)) {
    setLastExport(change.deleted ? null : { ...lastExport, output_path: change.output_path, unread: false });
  }
}

export default function GeneratedMediaPage() {
  return <MontageHistoryPanel open layout="page" onVideosChanged={updateLatestExport} />;
}
