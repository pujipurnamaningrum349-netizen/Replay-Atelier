import { create } from "zustand";
import { MAP_LABELS } from "../constants/demoLibraryFilters";

export const MAP_LANGUAGE_STORAGE_KEY = "atelier.mapLanguage";
export const SUPPORTED_MAP_LANGUAGES = ["auto", "zh", "en"];

function normalizeMapLanguage(raw) {
  return raw === "zh" || raw === "en" ? raw : "auto";
}

function readStoredMapLanguage() {
  try {
    return normalizeMapLanguage(localStorage.getItem(MAP_LANGUAGE_STORAGE_KEY));
  } catch {
    return "auto";
  }
}

export function resolveEffectiveMapLanguage(mapLanguage, effectiveLocale) {
  if (mapLanguage === "zh" || mapLanguage === "en") return mapLanguage;
  return effectiveLocale === "en" ? "en" : "zh";
}

export function resolveMapLabel(mapCode, mapLanguage, effectiveLocale) {
  const entry = MAP_LABELS[mapCode];
  if (!entry) return mapCode;
  return resolveEffectiveMapLanguage(mapLanguage, effectiveLocale) === "zh" ? entry[1] : entry[0];
}

export const useMapLanguageStore = create((set) => ({
  mapLanguage: readStoredMapLanguage(),
  setMapLanguage: (next) => {
    const mapLanguage = normalizeMapLanguage(next);
    try {
      if (mapLanguage === "auto") {
        localStorage.removeItem(MAP_LANGUAGE_STORAGE_KEY);
      } else {
        localStorage.setItem(MAP_LANGUAGE_STORAGE_KEY, mapLanguage);
      }
    } catch {
      // session only
    }
    set({ mapLanguage });
  },
}));
