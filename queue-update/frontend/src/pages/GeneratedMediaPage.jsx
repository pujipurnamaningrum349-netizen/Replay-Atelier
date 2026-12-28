import { useSearchParams } from "react-router-dom";
import MontageHistoryPanel from "../components/montage/MontageHistoryPanel";
import { sameMontageVideoPath } from "../components/montage/montageWorkbenchUtils";
import { useMontageStore } from "../stores/montageStore";

function updateLatestExport(change) {
  const { lastExport, setLastExport } = useMontageStore.getState();
  if (sameMontageVideoPath(lastExport?.output_path, change.old_path)) {
    setLastExport(change.deleted ? null : { ...lastExport, output_path: change.output_path, unread: false });
  }
}

export default function GeneratedMediaPage({ collectionsOnly = false }) {
  const [params] = useSearchParams();
  const id = Number(params.get("clip"));
  const locateId = !collectionsOnly && Number.isSafeInteger(id) && id > 0 ? id : null;
  return <MontageHistoryPanel key={collectionsOnly ? "collections" : locateId ?? "media"}
    locateId={locateId} collectionsOnly={collectionsOnly} open layout="page" onVideosChanged={updateLatestExport} />;
}
