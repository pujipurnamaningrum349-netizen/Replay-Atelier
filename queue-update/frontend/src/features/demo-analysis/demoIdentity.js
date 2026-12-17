import { demoMatchDateTime } from "../../utils/demoLibraryDisplay";

const labels = { "Matchmaking": "ingest.sourceMatchmaking", "Perfect World": "ingest.sourcePerfectWorld", "Local/Other": "library.sourceOther" };

export function demoIdentity(match, upload, library, t, en) {
  const meta = match?.match_meta ?? {};
  const source = library?.source || upload?.source || match?.source || meta.source || "Local/Other";
  const name = Object.hasOwn(labels, source) ? t(labels[source]) : String(source);
  const dates = [library?.match_date, upload?.match_date, match?.match_date, meta.match_date, upload?.match_meta?.match_date];
  const exact = dates.map(match_date => demoMatchDateTime({ match_date }).text).find(Boolean);
  const estimate = demoMatchDateTime({ match_date: library?.estimated_match_date || upload?.estimated_match_date || match?.estimated_match_date }).text;
  const date = exact || (estimate ? estimate + (en ? " (est.)" : "（估算）") : t("match.dateUnavailable"));
  const map = String(meta.map_name || library?.map_name || upload?.map_name || "").replace(/^de_/, "");
  return { text: name + " · " + date, map, source, filename: library?.filename || upload?.original_filename || match?.demo_filename || match?.filename };
}
