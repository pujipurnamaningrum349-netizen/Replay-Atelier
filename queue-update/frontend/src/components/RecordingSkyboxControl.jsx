import { useSkyboxFavorites, SkyboxStar } from "./SkyboxFavorites.jsx";
import { useT } from "../i18n/useT.js";
import { SelectInput, SettingsRow } from "../pages/settings/SettingsControls.jsx";
import {
  DEFAULT_RECORDING_SKYBOX,
  normalizeRecordingSkyboxId,
  isCustomRecordingSkyboxId,
  partitionBuiltinRecordingSkyboxes,
  recordingSkyboxDisplayName,
  recordingSkyboxPreviewUrl,
  RECORDING_SKYBOX_OPTIONS,
  sortBuiltinRecordingSkyboxes,
} from "../utils/recordingSkybox.js";

/** Compact skybox setting used by the recording preset and session rows. */
export default function RecordingSkyboxControl({
  recordingSkybox = "default",
  onRecordingSkyboxChange,
  checkboxDisabled = false,
  rainSelected = false,
  resources = [],
  resourcesError = "",
}) {
  const t = useT();
  const effectiveSkyboxId = normalizeRecordingSkyboxId(recordingSkybox);
  const selectedSkyboxPreview = recordingSkyboxPreviewUrl(effectiveSkyboxId, resources);
  const selectedSkyboxName = recordingSkyboxDisplayName(
    effectiveSkyboxId,
    resources.find((item) => item.id === effectiveSkyboxId)?.display_name,
    t,
  );
  const custom = effectiveSkyboxId !== DEFAULT_RECORDING_SKYBOX;
  const favorites = useSkyboxFavorites(s => s.ids);
  const { starred } = groupOptions(resources, favorites);
  return (
    <SettingsRow
      testId="experimental-skybox-card"
      label={t("record.skyboxTitle")}
      description={t(rainSelected ? "record.skyboxRainSelectable" : "settings.presetSkyboxDesc")}
      tooltip={t("record.skyboxSubtitle")}
      footer={starred.length || selectedSkyboxPreview || resourcesError || custom ? (
        <div className="space-y-2">
          {starred.length > 0 && (
            <div className="flex max-w-full items-center gap-2 overflow-x-auto py-1" role="group" aria-label={t("settings.skyboxFavorites")}>
              <span className="shrink-0 text-xs font-medium text-cs2-accent">★ {t("settings.skyboxFavorites")}</span>
              {starred.map(item => {
                const preview = recordingSkyboxPreviewUrl(item.id, resources);
                const label = recordingSkyboxDisplayName(item.id, item.display_name, t);
                return <button key={item.id} type="button" aria-pressed={item.id === effectiveSkyboxId}
                  disabled={checkboxDisabled || !onRecordingSkyboxChange} title={label}
                  onClick={() => onRecordingSkyboxChange(item.id)}
                  className="flex shrink-0 items-center gap-2 rounded-md border border-cs2-border p-1 pr-2 text-xs text-cs2-text-secondary hover:border-cs2-accent/60 aria-pressed:border-cs2-accent aria-pressed:text-cs2-accent disabled:opacity-50">
                  {preview && <img src={preview} alt="" className="h-7 w-14 rounded object-cover" />}
                  <span className="max-w-32 truncate">{label}</span>
                </button>;
              })}
            </div>
          )}
          {selectedSkyboxPreview ? (
            <img
              data-testid="recording-skybox-preview"
              src={selectedSkyboxPreview}
              alt={t("settings.skyboxPreviewAlt", { name: selectedSkyboxName })}
              className="aspect-[2/1] w-full max-w-md rounded-md border border-cs2-border-subtle object-cover"
            />
          ) : null}
          {resourcesError ? (
            <p className="text-xs text-cs2-amber-on-surface">{t("record.skyboxCatalogUnavailable")}</p>
          ) : null}
          {custom ? (
            <p className="text-xs text-cs2-text-muted" title={t("record.skyboxOutcome")}>{t("record.skyboxSupportedMaps")}</p>
          ) : null}
        </div>
      ) : null}
    >
      <SkyboxPicker value={effectiveSkyboxId} resources={resources} onChange={onRecordingSkyboxChange}
        rainSelected={rainSelected} disabled={checkboxDisabled} />
    </SettingsRow>
  );
}

export function groupSkyboxOptions(resources, ids) {
  const items = Array.isArray(resources) ? resources : [];
  const builtins = sortBuiltinRecordingSkyboxes(items.filter(item => item?.source === "builtin" && item.available));
  const available = builtins.length ? builtins : RECORDING_SKYBOX_OPTIONS.slice(1).map(option => ({ id: option.value }));
  const custom = items.filter(item => item?.source === "custom" && item.available);
  const options = [...available, ...custom];
  const starred = ids.map(id => options.find(item => item.id === id)).filter(Boolean);
  const { solidColor, standard } = partitionBuiltinRecordingSkyboxes(available.filter(item => !ids.includes(item.id)));
  return { options, starred, solidColor, standard, custom: custom.filter(item => !ids.includes(item.id)) };
}

const groupOptions = groupSkyboxOptions;

export function SkyboxPicker({ value, resources, rainSelected, onChange, disabled, ariaLabel }) {
  const t = useT();
  const ids = useSkyboxFavorites(s => s.ids);
  const { options, starred, solidColor, standard, custom } = groupOptions(resources, ids);
  const selected = options.find(item => item.id === value);
  const displayName = item => recordingSkyboxDisplayName(item.id, item.display_name, t);
  const groups = [
    ["★ " + t("settings.skyboxFavorites"), starred],
    [t("record.skyboxSolidColorOptions"), solidColor],
    [t("record.skyboxBuiltinOptions"), standard],
    [t("record.skyboxCustomOptions"), custom],
  ];
  return (
    <div className="flex max-w-full items-center gap-2">
      <SelectInput ariaLabel={ariaLabel || t("record.skyboxSelectLabel")} value={value} disabled={disabled} onChange={onChange}>
        <option value={DEFAULT_RECORDING_SKYBOX}>
          {t(rainSelected ? "record.skyboxRainDefault" : "record.skyboxDefault")}
        </option>
        {groups.filter(([,items]) => items.length).map(([label,items]) =>
          <optgroup key={label} label={label}>
            {items.map(item => <option key={item.id} value={item.id}>{displayName(item)}</option>)}
          </optgroup>
        )}
        {isCustomRecordingSkyboxId(value) && !selected && (
          <option value={value} disabled>{t("record.skyboxMissingCustom")}</option>
        )}
      </SelectInput>
      {selected && <SkyboxStar id={value} name={displayName(selected)} />}
    </div>
  );
}
