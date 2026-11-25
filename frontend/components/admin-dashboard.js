"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { ArrowLeft, RefreshCw, Settings2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { gameConfigSchema } from "../../shared/game-config";

const endpoint = "/api/admin/config";
const errors = {
  CONFIG_CONFLICT: "Another tab saved a newer version. Refresh configuration before trying again.",
  INVALID_CONFIG: "Check the selected settings and try again.",
  RATE_LIMIT: "Too many requests. Try again in a minute.",
  SIGN_IN_REQUIRED: "Your session expired. Sign in with Google to continue.",
  ADMIN_REQUIRED: "This account does not have admin access.",
  CONFIG_UNAVAILABLE: "Configuration is temporarily unavailable. Try again shortly.",
};
const changeLabels = { ordinaryEvents: "Ordinary events", epicEvents: "Epic Mode",
  enabledEventIds: "Enabled events", forcedEventId: "Forced event", rules: "Balancing rules" };

function historyValue(field, value) {
  if (Array.isArray(value)) return value.length ? value.map((id) => "#" + id).join(", ") : "None";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (value && typeof value === "object") return JSON.stringify(value);
  return field === "forcedEventId" && value != null ? "#" + value : value ?? "None";
}

function editable({ ordinaryEvents, epicEvents, enabledEventIds, forcedEventId, rules }) {
  return { ordinaryEvents, epicEvents, enabledEventIds, forcedEventId, rules };
}

function NumberField({ label, value, onChange }) {
  return <label className="admin-row">{label}<input type="number" min={0} step={1} value={value}
    onChange={(event) => onChange(event.target.value === "" ? "" : Number(event.target.value))} /></label>;
}

function Toggle({ checked, onChange, label }) {
  return <label className="admin-toggle">
    <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-label={label} />
    <span aria-hidden="true">{checked ? "On" : "Off"}</span>
  </label>;
}

export function AdminDashboard() {
  const [record, setRecord] = useState(null);
  const [draft, setDraft] = useState(null);
  const [events, setEvents] = useState([]);
  const [catalog, setCatalog] = useState(null);
  const [exchange, setExchange] = useState("");
  const [filter, setFilter] = useState("");
  const [pending, setPending] = useState("load");
  const [feedback, setFeedback] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const lifetime = useRef(null);
  const dirty = record && JSON.stringify(draft) !== JSON.stringify(editable(record));

  const request = useCallback(async (operation, payload) => {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    setPending(operation);
    setFeedback(null);
    try {
      const response = await fetch(operation === "reset" ? "/api/admin/reset" : endpoint, {
        method: operation === "load" ? "GET" : operation === "reset" ? "POST" : "PUT", cache: "no-store", signal,
        ...(payload && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(errors[data.error] ?? "Could not load or save the configuration.");
      signal.throwIfAborted();
      setRecord(data.config);
      setDraft(editable(data.config));
      setEvents(data.events);
      setCatalog({ abilities: data.abilities, quests: data.quests, questGroups: data.questGroups });
      if (operation !== "load") setFeedback({ text: operation === "reset" ? "Defaults restored." : "Changes saved." });
      try {
        const historyResponse = await fetch("/api/admin/history", { cache: "no-store", signal });
        if (!historyResponse.ok) throw new Error("History unavailable");
        const { changes } = await historyResponse.json();
        if (!signal.aborted) { setHistory(changes); setHistoryFailed(false); }
      } catch { if (!signal.aborted) setHistoryFailed(true); }
    } catch (error) {
      if (!signal?.aborted) setFeedback({ error: true, text: error.message === "Failed to fetch" ? "Could not reach the server." : error.message });
    } finally {
      if (!signal?.aborted) setPending(null);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    // The initial render already shows the loading state.
    queueMicrotask(() => { if (!controller.signal.aborted) request("load"); });
    return () => controller.abort();
  }, [request]);

  function update(values) { setDraft((current) => ({ ...current, ...values })); }
  function enabled(ids) {
    update({ enabledEventIds: [...ids].sort((a, b) => a - b),
      forcedEventId: ids.includes(draft.forcedEventId) ? draft.forcedEventId : null });
  }
  function changeRule(path, value) {
    setDraft((current) => {
      const rules = structuredClone(current.rules);
      const parent = path.slice(0, -1).reduce((item, field) => item[field], rules);
      parent[path.at(-1)] = value;
      const forcedEventId = rules.eventWeights[current.forcedEventId] === 0 ? null : current.forcedEventId;
      return { ...current, rules, forcedEventId };
    });
  }
  function number(path, label) {
    return <NumberField key={path.join(".")} label={label} value={path.reduce((data, key) => data[key], draft.rules)}
      onChange={(value) => changeRule(path, value)} />;
  }
  function fields(group, keys, suffix = "") {
    return keys.map((key) => number([group, key], key.replace(/([A-Z])/gu, " $1").toLowerCase() + suffix));
  }
  function importSettings() {
    let result;
    try { result = gameConfigSchema.safeParse(JSON.parse(exchange)); }
    catch { setFeedback({ error: true, text: "Invalid JSON." }); return; }
    if (!result.success) { setFeedback({ error: true, text: errors.INVALID_CONFIG }); return; }
    setDraft(editable(result.data));
    setFeedback({ text: "Configuration imported. Save changes to publish it." });
  }

  const query = filter.trim().toLowerCase().replace(/^#/u, "");
  const shown = events.filter(({ id, title, description }) => !query || String(id) === query ||
    title.toLowerCase().includes(query) || description.toLowerCase().includes(query));
  const savedForced = events.find(({ id }) => id === record?.forcedEventId);

  return <div className="shell admin-shell">
    <header className="site-header"><Link className="button secondary" href="/"><ArrowLeft size={17} /> Word Survival</Link></header>
    <main className="admin-main">
      <div className="admin-heading">
        <div><p className="section-label"><Settings2 size={16} /> Administration</p><h1>Match configuration</h1></div>
        <button className="button secondary" type="button" disabled={Boolean(pending)} onClick={() => {
          if (!dirty || window.confirm("Discard unsaved changes and refresh?")) request("load");
        }}><RefreshCw size={16} /> Refresh configuration</button>
      </div>
      <div className="admin-feedback" role={feedback?.error ? "alert" : "status"}>
        {pending === "load" ? "Loading configuration…" : pending ? "Saving configuration…" : feedback?.text}
      </div>
      {draft && <>
        <nav className="admin-nav" aria-label="Configuration sections">
          <a href="#match-settings">Game settings</a>
          <a href="#event-settings">Ordinary events</a>
          <a href="#config-history">History</a>
        </nav>
        <div className="admin-status muted">
          <span>Active version {record.version}</span>
          <span>Last updated <time dateTime={record.updatedAt}>{new Date(record.updatedAt).toLocaleString()}</time></span>
          <span>{dirty ? "Unsaved changes" : "All changes saved"}</span>
        </div>
        {savedForced && <p className="notice" role="status">Forced-event testing active · #{savedForced.id} {savedForced.title}</p>}
        <fieldset className="admin-controls" disabled={Boolean(pending)}>
          <section className="panel admin-panel" aria-labelledby="match-settings">
            <h2 id="match-settings">Game settings</h2>
            <p className="muted">Saved changes apply when a new match starts.</p>
            {fields("general", ["startingPoints", "maxRounds", "epicPercent", "eventPercent"])}
            <div className="admin-row"><span>Survival cost</span><Toggle label="Survival cost"
              checked={draft.rules.survivalCostEnabled} onChange={(value) => changeRule(["survivalCostEnabled"], value)} /></div>
            {number(["survivalCostPerRound"], "Survival cost per standard round (PT)")}
            <div className="admin-row"><span>Ready-based early finish</span><Toggle label="Ready-based early finish"
              checked={draft.rules.general.earlyFinish} onChange={(value) => changeRule(["general", "earlyFinish"], value)} /></div>
            <div className="admin-row"><span>Ordinary events</span><Toggle label="Ordinary events" checked={draft.ordinaryEvents}
              onChange={(ordinaryEvents) => update(ordinaryEvents ? { ordinaryEvents } : { ordinaryEvents, forcedEventId: null })} /></div>
            <div className="admin-row"><span>Epic Mode</span><Toggle label="Epic Mode" checked={draft.epicEvents}
              onChange={(epicEvents) => update({ epicEvents })} /></div>
            <label className="admin-row">Force event for testing
              <select value={draft.forcedEventId ?? ""} disabled={!draft.ordinaryEvents} aria-describedby="force-explanation"
                onChange={(event) => update({ forcedEventId: event.target.value ? Number(event.target.value) : null })}>
                <option value="">None</option>
                {events.map(({ id, title }) => <option key={id} value={id}
                  disabled={!draft.enabledEventIds.includes(id) || draft.rules.eventWeights[id] <= 0}>#{id} {title}</option>)}
              </select>
            </label>
            <p className="muted" id="force-explanation">Requires ordinary events and the selected event to be on. Runs once per new standard match at the first feasible round.</p>
            <div className="admin-actions">
              <button className="button primary" disabled={!dirty} type="button" onClick={() => request("save", { ...draft, version: record.version })}>Save changes</button>
              <button className="button secondary" disabled={!dirty} type="button" onClick={() => { setDraft(editable(record)); setFeedback(null); }}>Cancel changes</button>
              <AlertDialog.Root>
                <AlertDialog.Trigger className="button secondary">Restore defaults</AlertDialog.Trigger>
                <AlertDialog.Portal>
                  <AlertDialog.Overlay className="overlay" />
                  <AlertDialog.Content className="dialog panel">
                    <AlertDialog.Title>Restore default configuration?</AlertDialog.Title>
                    <AlertDialog.Description>This saves the defaults as a new version and clears forced-event testing.</AlertDialog.Description>
                    <div className="dialog-actions">
                      <AlertDialog.Cancel className="button secondary">Cancel</AlertDialog.Cancel>
                      <AlertDialog.Action className="button primary" onClick={() => request("reset", { version: record.version })}>Restore defaults</AlertDialog.Action>
                    </div>
                  </AlertDialog.Content>
                </AlertDialog.Portal>
              </AlertDialog.Root>
            </div>
          </section>
          <section className="panel admin-panel">
            <h2>AI and difficulty</h2>
            {fields("ai", Object.keys(draft.rules.ai))}
            {draft.rules.difficulty.map((_, i) => <div key={i} className="admin-row">
              {number(["difficulty", i, 0], "Round " + (i + 1) + " minimum")}
              {number(["difficulty", i, 1], "Round " + (i + 1) + " maximum")}
            </div>)}
          </section>
          <section className="panel admin-panel">
            <h2>Timing</h2>
            {fields("timing", Object.keys(draft.rules.timing).filter((key) => key !== "spin"), " (ms)")}
          </section>
          <section className="panel admin-panel">
            <h2>Abilities</h2>
            {number(["modifiers", "blackoutIncrease"], "Blackout price increase")}
            {catalog.abilities.map(({ id, title }) => <div className="admin-row" key={id}>
              <Toggle label={title} checked={draft.rules.abilities[id].enabled} onChange={(value) => changeRule(["abilities", id, "enabled"], value)} />
              {number(["abilities", id, "cost"], title + " price")}
            </div>)}
          </section>
          <section className="panel admin-panel">
            <h2>Quests</h2>
            <p className="muted">Category weights total {draft.rules.questWeights.reduce((sum, weight) => sum + Number(weight), 0)}%.</p>
            {catalog.questGroups.map((title, i) => number(["questWeights", i], title + " %"))}
            {number(["departurePoints"], "Target departure compensation")}
            {number(["modifiers", "earlyBird"], "Early Bird window (ms)")}
            {number(["modifiers", "taxTargets"], "Tax Collector target limit")}
            {catalog.quests.map(({ id, title, objective, category }) => <details key={id}>
              <summary>Q{id} {title}</summary><p>{objective}</p>
              <Toggle label={title} checked={draft.rules.quests[id].enabled} onChange={(value) => changeRule(["quests", id, "enabled"], value)} />
              {number(["quests", id, "weight"], "Relative weight")}
              {category < 4 && category !== 2 && number(["quests", id, "reward"], "Reward")}
              {category === 2 && number(["quests", id, "amount"], id === 17 || id === 24 ? "Transfer percentage" : "Effect amount")}
            </details>)}
          </section>
          <section className="panel admin-panel" aria-labelledby="event-settings">
            <h2 id="event-settings">Ordinary events</h2>
            <div className="admin-event-tools">
              <input type="search" aria-label="Filter events" placeholder="Filter by name or number" value={filter} onChange={(event) => setFilter(event.target.value)} />
              <button className="button secondary" type="button" onClick={() => enabled(events.map(({ id }) => id))}>Enable all</button>
              <button className="button secondary" type="button" onClick={() => enabled([])}>Disable all</button>
            </div>
            <ul className="admin-events">
              {shown.map(({ id, title, description }) => {
                const checked = draft.enabledEventIds.includes(id);
                return <li key={id} className="admin-row">
                  <div><strong>#{id} {title}</strong><p className="muted">{description}</p></div>
                  <Toggle label={title} checked={checked} onChange={() => enabled(checked
                    ? draft.enabledEventIds.filter((value) => value !== id) : [...draft.enabledEventIds, id])} />
                  {number(["eventWeights", id], title + " weight")}
                </li>;
              })}
            </ul>
            {!shown.length && <p className="muted">No events match your search.</p>}
            <details><summary>Event modifiers</summary>{fields("modifiers", Object.keys(draft.rules.modifiers)
              .filter((key) => !["blackoutIncrease", "earlyBird", "taxTargets"].includes(key)))}</details>
          </section>
          <section className="panel admin-panel">
            <h2>Finale and Epic</h2>
            {fields("finale", ["winningScore"])}
            {fields("finale", ["question", "cooldown", "countdown", "epicAnswer"], " (ms)")}
            {["add", "multiply", "divisor", "quotient"].map((key) => <div className="admin-row" key={key}>
              {number(["finale", key, 0], key + " minimum")}{number(["finale", key, 1], key + " maximum")}
            </div>)}
          </section>
          <section className="panel admin-panel">
            <h2>Import and export</h2>
            <label className="admin-json">Configuration JSON<textarea value={exchange} onChange={(event) => setExchange(event.target.value)} rows={8} /></label>
            <div className="admin-actions">
              <button type="button" className="button secondary" onClick={() => setExchange(JSON.stringify(draft, null, 2))}>Export draft</button>
              <button type="button" className="button secondary" onClick={importSettings}>Import draft</button>
            </div>
          </section>
        </fieldset>
        <section className="panel admin-panel" aria-labelledby="config-history">
          <h2 id="config-history">Configuration history</h2>
          {historyFailed && <p className="warn" role="status">History is unavailable. Refresh configuration to try again.</p>}
          {!history && !historyFailed && <p className="muted">Loading history…</p>}
          {history?.length === 0 && <p className="muted">No configuration changes yet.</p>}
          {!!history?.length && <ol className="admin-history">
            {history.map(({ version, previousVersion, changedAt, changes }) => <li key={version}>
              <div className="admin-row"><strong>Version {previousVersion} → {version}</strong>
                <time className="muted" dateTime={changedAt}>{new Date(changedAt).toLocaleString()}</time></div>
              {Object.entries(changes).map(([field, { before, after }]) => <p key={field} className="muted">
                {changeLabels[field] ?? field} · {historyValue(field, before)} → {historyValue(field, after)}</p>)}
              {!Object.keys(changes).length && <p className="muted">Settings were already current.</p>}
            </li>)}
          </ol>}
        </section>
      </>}
    </main>
  </div>;
}
