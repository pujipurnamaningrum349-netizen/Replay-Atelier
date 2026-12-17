import { X } from "lucide-react";
import { useObsSetup,cancelObsSetup } from "../../stores/obsSetup";
import { useT } from "../../i18n/useT";
export default function CancelObsSetup() {
  const busy=useObsSetup(s=>s.busy);
  const t=useT();
  if (!busy) return null;
  return <button type="button" onClick={()=>cancelObsSetup(true)}
    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-cs2-border px-2 text-xs font-semibold text-cs2-text-primary hover:border-cs2-accent hover:text-cs2-accent">
    <X size={13}/>{t("obscfg.interrupt")}
  </button>;
}
