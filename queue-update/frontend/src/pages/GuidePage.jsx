import { useT } from "../i18n/useT.js";
import { BookOpen } from "lucide-react";
import AnnouncementBanner from "./guide/AnnouncementBanner.jsx";
import { useAppShell } from "../context/AppShellContext";
import { FaqAccordion, FeatureCards, QuickStart, SetupChecklist } from "./guide/GuideSections.jsx";
import { RecentFootprintsStrip } from "../components/navigation/FootprintsPanel.jsx";
import "./guide/guide.css";

export default function GuidePage() {
  const t = useT();
  const { announcements } = useAppShell();
  return (
    <div className="h-full min-h-0 w-full overflow-y-auto px-4 py-5 sm:px-6">
      <div className="atelier-guide mx-auto w-full max-w-[1392px]">
        <AnnouncementBanner items={announcements} />
        {/* header */}
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-cs2-orange" />
              <h1 className="text-xl font-bold text-cs2-text-primary">{t("guide.pageTitle")}</h1>
            </div>
            <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-cs2-text-secondary">
              {t("guide.pageSubtitle")}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-6">
          <RecentFootprintsStrip compact />
          <QuickStart />
          <SetupChecklist />
          <FeatureCards />
          <FaqAccordion />
        </div>
      </div>
    </div>
  );
}
