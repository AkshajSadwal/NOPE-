"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { ArrowLeft, RefreshCw, Settings2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

const endpoint = "/api/admin/config";
const errors = {
  CONFIG_CONFLICT: "Another tab saved a newer version. Refresh configuration before trying again.",
  INVALID_CONFIG: "Check the selected settings and try again.",
  RATE_LIMIT: "Too many requests. Try again in a minute.",
  SIGN_IN_REQUIRED: "Your session expired. Sign in with Google to continue.",
  ADMIN_REQUIRED: "This account does not have admin access.",
  CONFIG_UNAVAILABLE: "Configuration is temporarily unavailable. Try again shortly.",
};
const changeLabels = { answerMode: "Answer mode", ordinaryEvents: "Ordinary events", epicEvents: "Epic Mode",
  enabledEventIds: "Enabled events", forcedEventId: "Forced event" };

function historyValue(field, value) {
  if (Array.isArray(value)) return value.length ? value.map((id) => "#" + id).join(", ") : "None";
  if (typeof value === "boolean") return value ? "On" : "Off";
  return field === "forcedEventId" && value != null ? "#" + value : value ?? "None";
}

function editable({ answerMode, ordinaryEvents, epicEvents, enabledEventIds, forcedEventId }) {
  return { answerMode, ordinaryEvents, epicEvents, enabledEventIds, forcedEventId };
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
            <label className="admin-row">Standard answer mode
              <select value={draft.answerMode} onChange={(event) => update({ answerMode: event.target.value })}>
                <option value="TYPE">TYPE</option><option value="SELECT">SELECT</option>
              </select>
            </label>
            <div className="admin-row"><span>Ordinary events</span><Toggle label="Ordinary events" checked={draft.ordinaryEvents}
              onChange={(ordinaryEvents) => update(ordinaryEvents ? { ordinaryEvents } : { ordinaryEvents, forcedEventId: null })} /></div>
            <div className="admin-row"><span>Epic Mode</span><Toggle label="Epic Mode" checked={draft.epicEvents}
              onChange={(epicEvents) => update({ epicEvents })} /></div>
            <label className="admin-row">Force event for testing
              <select value={draft.forcedEventId ?? ""} disabled={!draft.ordinaryEvents} aria-describedby="force-explanation"
                onChange={(event) => update({ forcedEventId: event.target.value ? Number(event.target.value) : null })}>
                <option value="">None</option>
                {events.map(({ id, title }) => <option key={id} value={id} disabled={!draft.enabledEventIds.includes(id)}>#{id} {title}</option>)}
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
                </li>;
              })}
            </ul>
            {!shown.length && <p className="muted">No events match your search.</p>}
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
