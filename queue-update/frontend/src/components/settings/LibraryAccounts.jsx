import { reportSetting } from "../../stores/settingNotice";
import { insertIndex, dropAfter } from "../../utils/dropPosition";
import { useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Plus, RotateCcw, Star, Trash2 } from "lucide-react";
import { useLocaleStore } from "../../i18n/localeStore.js";
import { SETTINGS_INPUT_CLASS, SettingsBadge, SettingsButton, SettingsGroup, SettingsRow, SelectInput } from "../../pages/settings/SettingsControls.jsx";

export default function LibraryAccounts({ directory, hidden }) {
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const { accounts, removed, defaultId, saving, change } = directory;
  const [adding, setAdding] = useState(false);
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const title = en ? "Demo library accounts" : "Demo 库 · 多账号管理";
  const label = en ? "Default account" : "默认账号";
  const add = en ? "Add account" : "添加账号";
  const restore = en ? "Restore" : "恢复";
  const remove = en ? "Remove" : "移除";
  const errors = {
    invalid_id: en ? "Enter a valid 17-digit SteamID64." : "请输入有效的 17 位 SteamID64。",
    duplicate: en ? "This account is already listed." : "这个账号已在列表中。",
    removed: en ? "This account was removed. Restore it below." : "这个账号已移除，请在下方恢复。",
    stale_order: en ? "The list changed. Reopen settings and try again." : "账号列表已变化，请重新打开设置后再排序。",
  };
  if (hidden(title, label, add, remove, restore, "SteamID64", "删除账号", "排序", "拖拽",
    ...accounts.map(a => a.name), ...removed.map(a => a.name))) return null;

  async function save(...args) {
    setError("");
    const code = await change(...args);
    reportSetting(args[0] === "default" ? label : title, code ? "error" : "saved");
    if (code) {
      setError(errors[code] || (en ? "Could not save changes. Try again." : "未能保存账号设置，请重试。"));
      if (code === "removed") setRestoreOpen(true);
      return false;
    }
    return true;
  }
  function move(key, to) {
    setDrag(null);
    const ids = accounts.map(a => a.steam_id);
    const from = ids.indexOf(key);
    if (saving || from < 0 || from === to || to < 0 || to >= ids.length) return;
    ids.splice(from, 1);
    ids.splice(to, 0, key);
    void save("reorder", "", "", ids);
  }
  const rowClass = "flex min-w-0 flex-wrap items-center gap-2 px-4 py-2";
  const actionClass = "inline-flex h-7 w-7 items-center justify-center rounded-md text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-text-primary disabled:opacity-25";
  const nickname = en ? "Nickname (optional)" : "昵称（选填）";
  return <SettingsGroup title={title} actions={
    <SettingsButton icon={Plus} disabled={saving} aria-expanded={adding}
      onClick={() => { setError(""); setAdding(!adding); }}>{add}</SettingsButton>
  }>
    <SettingsRow label={label} description={en
      ? "Applied each time you open the library. Temporary filters do not change the default."
      : "每次进入 Demo 库时自动选中。临时切换账号不会更改默认值。"}>
      <SelectInput ariaLabel={label} value={defaultId} disabled={saving || !accounts.length}
        onChange={value => save("default", value)}>
        <option value="">{en ? "All accounts" : "全部账号"}</option>
        {accounts.map(a => <option key={a.steam_id} value={a.steam_id}>{a.name}</option>)}
      </SelectInput>
    </SettingsRow>
    {adding && <form className="flex flex-wrap items-center gap-2 px-4 py-3" onSubmit={async e => {
      e.preventDefault();
      if (!/^\d{17}$/.test(id.trim())) { setError(errors.invalid_id); return; }
      if (await save("add", id.trim(), name.trim())) { setAdding(false); setId(""); setName(""); }
    }}>
      <input autoFocus required className={SETTINGS_INPUT_CLASS+" flex-[1_1_190px] font-mono"} inputMode="numeric"
        aria-label="SteamID64" placeholder={en ? "17-digit SteamID64" : "17 位 SteamID64"}
        value={id} disabled={saving} onChange={e => setId(e.target.value)} />
      <input className={SETTINGS_INPUT_CLASS+" flex-[1_1_140px]"} maxLength={48}
        aria-label={nickname} placeholder={nickname} value={name} disabled={saving} onChange={e => setName(e.target.value)} />
      <SettingsButton type="submit" variant="primary" disabled={saving || !id.trim()}>{en ? "Add" : "确认添加"}</SettingsButton>
      <SettingsButton disabled={saving} onClick={() => { setAdding(false); setError(""); }}>{en ? "Cancel" : "取消"}</SettingsButton>
    </form>}
    {error && <p role="alert" className="px-4 py-2 text-xs text-cs2-red-on-surface">{error}</p>}
    <div className="bg-cs2-bg-input/40 px-4 py-2 text-[11px] leading-5 text-cs2-text-secondary">
      {en ? "Drag to sort. Removing an account only hides it here and in the library. Steam and files stay intact."
          : "拖动左侧手柄调整显示顺序。移除仅影响本软件，可随时恢复，不影响 Steam 登录和本地文件。"}
    </div>
    {!accounts.length && <p className="px-4 py-3 text-xs text-cs2-text-muted">{en ? "No accounts to show." : "暂无可用账号，可手动添加或恢复。"}</p>}
    <ol className="max-h-72 divide-y divide-cs2-border-subtle overflow-y-auto" aria-label={title}>
      {accounts.map(({ steam_id: key, name: user, active, detected }, index) => {
        const marked = drag && drag.over === index && drag.key !== key;
        const dragging = drag?.key === key;
        const handle = (en ? "Drag to sort " : "拖动排序 · ") + user;
        return <li key={key} className={rowClass + (dragging ? " opacity-50" : "")} data-insert={marked ? (drag.after ? "bottom" : "top") : undefined}
          onDragOver={e => {
            if (!drag || saving) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            const after = dropAfter(e);
            if (drag.over !== index || drag.after !== after) setDrag({ ...drag, over:index, after });
          }}
          onDrop={e => { if (drag) { e.preventDefault(); move(drag.key, insertIndex(drag.from,index,dropAfter(e))); } }}>

          <span draggable={!saving && accounts.length > 1} title={handle} aria-label={handle}
            className="flex h-8 w-5 cursor-grab items-center text-cs2-text-muted active:cursor-grabbing"
            onDragStart={e => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", key);
              setDrag({ key, from:index, over:index });
            }} onDragEnd={() => setDrag(null)}><GripVertical size={16} /></span>
          <div className="min-w-0 flex-[1_1_138px]">
            <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-cs2-text-primary">
              <span className="truncate" title={user}>{user}</span>
              {active && <SettingsBadge tone="emerald">{en ? "Current" : "当前"}</SettingsBadge>}
              {!detected && <SettingsBadge>{en ? "Saved" : "本地保存"}</SettingsBadge>}
            </div>
            {user !== key && <div className="mt-0.5 select-text font-mono text-[11px] text-cs2-text-muted">{key}</div>}
          </div>
          <div className="ml-auto flex items-center gap-1">
            <button type="button" aria-pressed={defaultId === key} disabled={saving}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-cs2-text-secondary hover:bg-cs2-bg-hover aria-pressed:bg-cs2-accent-soft aria-pressed:text-cs2-accent"
              onClick={() => save("default", defaultId === key ? "" : key)}
              title={defaultId === key ? (en ? "Clear default" : "取消默认") : label}>
              <Star size={13} fill={defaultId === key ? "currentColor" : "none"} />
              {defaultId === key ? (en ? "Default" : "默认账号") : (en ? "Set default" : "设为默认")}
            </button>
            {[-1, 1].map(dir => {
              const text = (dir < 0 ? (en ? "Move up" : "上移") : (en ? "Move down" : "下移"))+" · "+user;
              const Icon = dir < 0 ? ArrowUp : ArrowDown;
              return <button key={dir} type="button" title={text} aria-label={text} className={actionClass}
                disabled={saving || !accounts[index+dir]} onClick={() => move(key, index+dir)}><Icon size={14} /></button>;
            })}
            <button type="button" title={remove} aria-label={remove+" · "+user}
              className={actionClass + " hover:text-cs2-red-on-surface"} disabled={saving}
              onClick={async () => { if (await save("remove",key)) setRestoreOpen(true); }}><Trash2 size={14} /></button>
          </div>
        </li>;
      })}
    </ol>
    {!!removed.length && <details open={restoreOpen} onToggle={e => setRestoreOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer px-4 py-3 text-xs font-semibold text-cs2-text-secondary">
        {en ? "Removed accounts" : "已移除账号"} · {removed.length}
      </summary>
      {removed.map(a => <div key={a.steam_id} className={rowClass+" text-xs text-cs2-text-secondary"}>
        <span className="min-w-0 flex-1 truncate">{a.name}</span>
        {a.name !== a.steam_id && <span className="select-text font-mono text-[11px] text-cs2-text-muted">{a.steam_id}</span>}
        <SettingsButton variant="ghost" icon={RotateCcw} disabled={saving} aria-label={restore+" · "+a.name}
          onClick={() => save("restore", a.steam_id)}>{restore}</SettingsButton>
      </div>)}
    </details>}
  </SettingsGroup>;
}
