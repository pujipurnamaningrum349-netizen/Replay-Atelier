import { create } from "zustand";
import { Star } from "lucide-react";
import { useT } from "../i18n/useT.js";

const storageKey = "atelier.skybox.favorites.v1";
function readFavorites() {
  try {
    const ids = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(ids)) return [...new Set(ids.filter(id => typeof id === "string"))];
  } catch { /* Storage may be disabled. */ }
  return [];
}

export const useSkyboxFavorites = create(set => ({
  ids: readFavorites(),
  toggle: id => set(({ ids }) => {
    const next = ids.includes(id) ? ids.filter(value => value !== id) : [id, ...ids];
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Session only. */ }
    return { ids: next };
  }),
}));

export function SkyboxStar({ id, name }) {
  const t = useT();
  const saved = useSkyboxFavorites(s => s.ids.includes(id));
  const toggle = useSkyboxFavorites(s => s.toggle);
  const label = t(saved ? "settings.skyboxUnstar" : "settings.skyboxStar", { name });
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={saved}
      className={"shrink-0 rounded-md border p-1.5 hover:border-cs2-accent hover:text-cs2-accent " +
        (saved ? "border-cs2-accent/40 bg-cs2-accent/10 text-cs2-accent" : "border-cs2-border bg-cs2-bg-card text-cs2-text-secondary")}
      onClick={() => toggle(id)}>
      <Star className="h-4 w-4" fill={saved ? "currentColor" : "none"} />
    </button>
  );
}
