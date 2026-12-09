import { useEffect, useState } from "react";
import { api } from "./api";
import { buildRestorePlan, latestUpdate, loadDismissed, RESTORE_HOURS, RestoreItem, restoreActions, resumeLine, saveDismissed, tailForDetails, TaskInfo, ticketFacts } from "./restoreState";
import { formatRelativeTime } from "./ticketUpdates";
import { HARNESS_LAUNCHERS, launchKeystrokes, TerminalTail } from "./terminalState";
import type { Project, Task, TaskEvent } from "./types";

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Starts a ticket's shell without a window and types the command that reopens its conversation. */
async function resumeInBackground(item: RestoreItem): Promise<void> {
  const snap = await api.terminalOpen(item.taskId, 120, 32);
  if (snap.started && navigator.userAgent.includes("Windows")) {
    // ConPTY asks for the cursor position before the shell starts; no window is there to answer it.
    await wait(600);
    await api.terminalWrite(item.taskId, "\x1b[1;1R");
  }
  await wait(1500);
  const line = resumeLine(item, snap.shell, snap.cwd);
  if (!line) return;
  await api.harnessStart(item.taskId, item.harness, item.cwd || snap.cwd, item.sessionId);
  await api.terminalWrite(item.taskId, launchKeystrokes(line));
}

/**
 * Asked once when Jefecito opens: which terminals that outlived the last Jefecito to keep,
 * and which recent conversations whose shell is gone to reopen.
 */
export function RestoreTerminalsDialog({ projects, tails, onDone }: {
  projects: Project[];
  tails: Record<string, TerminalTail>;
  onDone: (message: string) => void;
}) {
  const [items, setItems] = useState<RestoreItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Details are loaded when a row is opened: the ticket, its history and the terminal's tail.
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [details, setDetails] = useState<Record<string, { task: Task | null; events: TaskEvent[]; lines: string[]; quietSecs: number | null }>>({});
  const loadDetails = async (ids: string[]) => {
    const missing = ids.filter(id => !details[id]);
    if (!missing.length) return;
    const tailsNow = await api.terminalTails(40).catch(() => ({} as Record<string, TerminalTail>));
    const loaded = await Promise.all(missing.map(async id => [id, {
      task: await api.getTask(id).catch(() => null),
      events: await api.events(id).catch(() => [] as TaskEvent[]),
      lines: tailForDetails(tailsNow[id]?.lines),
      quietSecs: tailsNow[id] ? tailsNow[id].quietSecs : null,
    }] as const));
    setDetails(d => ({ ...d, ...Object.fromEntries(loaded) }));
  };
  const rowKey = (i: RestoreItem) => `${i.kind}-${i.taskId}`;
  const toggleOpen = (i: RestoreItem) => {
    const next = new Set(open);
    if (next.has(rowKey(i))) next.delete(rowKey(i)); else { next.add(rowKey(i)); void loadDetails([i.taskId]); }
    setOpen(next);
  };

  useEffect(() => {
    let live = true;
    (async () => {
      // The backend knows once it has looked for the terminal daemon, usually within a second.
      for (let i = 0; i < 30 && live; i++) {
        const c = await api.restoreCandidates(RESTORE_HOURS).catch(() => null);
        if (c?.ready) {
          const ids = [...new Set([...c.running, ...c.ended.map(s => s.taskId)])];
          const tasks = new Map<string, TaskInfo>();
          for (const id of ids) {
            const t = await api.getTask(id).catch(() => null);
            if (!t) continue;
            const status = projects.find(p => p.id === t.projectId)?.statuses.find(s => s.key === t.status);
            tasks.set(id, { title: t.title, closed: !!(status?.isDone || status?.isCancelled) });
          }
          const plan = buildRestorePlan(c.running, c.ended, tasks, loadDismissed());
          if (live) {
            if (plan.length) setItems(plan);
            else onDone("");
          }
          return;
        }
        await wait(500);
      }
      if (live) onDone("");
    })();
    return () => { live = false; };
    // Runs once per launch: projects only label the tickets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!items) return null;
  const running = items.filter(i => i.kind === "running");
  const ended = items.filter(i => i.kind === "ended");
  const plan = restoreActions(items);
  const toggle = (taskId: string, kind: RestoreItem["kind"], checked: boolean) =>
    setItems(items.map(i => (i.taskId === taskId && i.kind === kind ? { ...i, checked } : i)));
  const setAll = (kind: RestoreItem["kind"], checked: boolean) => setItems(items.map(i => (i.kind === kind ? { ...i, checked } : i)));

  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      for (const id of plan.stop) await api.terminalClose(id).catch(() => false);
      for (const item of plan.resume) await resumeInBackground(item);
      saveDismissed(plan.dismiss);
      const parts = [
        running.length - plan.stop.length ? `${running.length - plan.stop.length} kept running` : "",
        plan.stop.length ? `${plan.stop.length} stopped` : "",
        plan.resume.length ? `${plan.resume.length} resumed` : "",
      ].filter(Boolean);
      onDone(parts.length ? `Terminals: ${parts.join(", ")}` : "");
    } catch (e: any) {
      setError(String(e?.message || e));
      setBusy(false);
    }
  };

  const allOpen = items.every(i => open.has(rowKey(i)));
  const setAllOpen = () => {
    if (allOpen) { setOpen(new Set()); return; }
    setOpen(new Set(items.map(rowKey)));
    void loadDetails(items.map(i => i.taskId));
  };
  const detailsOf = (i: RestoreItem) => {
    if (!open.has(rowKey(i))) return null;
    const d = details[i.taskId];
    if (!d) return <div className="restore-details muted">Loading…</div>;
    const t = d.task;
    const project = t ? projects.find(p => p.id === t.projectId) : undefined;
    const statusLabel = (key?: string | null) => project?.statuses.find(s => s.key === key)?.label || key || "";
    const update = latestUpdate(d.events, statusLabel);
    return (
      <div className="restore-details">
        {t && (
          <div className="restore-facts">
            {ticketFacts(t, statusLabel(t.status), project?.name || "", formatRelativeTime(t.updatedAt)).map(([k, v]) => (
              <span key={k}><span className="muted">{k}</span> {v}</span>
            ))}
          </div>
        )}
        {t?.description?.trim() && <div className="restore-text">{t.description.trim()}</div>}
        {t?.acceptance?.trim() && <div className="restore-text"><span className="muted">Done when: </span>{t.acceptance.trim()}</div>}
        {update && <div className="restore-text"><span className="muted">Latest update · {formatRelativeTime(update.when)}: </span>{update.text}</div>}
        {i.kind === "running" ? (
          d.lines.length
            ? <>
                <div className="muted restore-tail-head">Terminal, last {d.lines.length} lines{d.quietSecs != null ? ` · quiet ${d.quietSecs < 60 ? `${d.quietSecs}s` : `${Math.round(d.quietSecs / 60)} min`}` : ""}</div>
                <pre className="restore-tail mono">{d.lines.join("\n")}</pre>
              </>
            : <div className="muted">The terminal has no output yet.</div>
        ) : (
          <div className="muted mono restore-text">{HARNESS_LAUNCHERS.find(h => h.key === i.harness)?.label || i.harness} conversation {i.sessionId}{i.cwd ? ` in ${i.cwd}` : ""}</div>
        )}
      </div>
    );
  };
  const expander = (i: RestoreItem) => (
    <button type="button" className="ghost restore-expand" aria-expanded={open.has(rowKey(i))} onClick={e => { e.preventDefault(); toggleOpen(i); }}
      title="Show the terminal's last lines and the ticket's details">{open.has(rowKey(i)) ? "▾ Hide" : "▸ Details"}</button>
  );

  const label = [
    plan.stop.length ? `stop ${plan.stop.length}` : "",
    plan.resume.length ? `resume ${plan.resume.length}` : "",
  ].filter(Boolean).join(", ");

  return (
    <div className="palette-overlay" style={{ zIndex: 70 }}>
      <div className="modal restore-dialog" role="dialog" aria-label="Continue your terminals" style={{ width: "min(760px, calc(100vw - 24px))" }}>
        <div className="restore-head">
          <strong>Continue your terminals</strong>
          <span className="muted">Ticked terminals carry on where they were. Nothing changes until you press Continue.</span>
          <button type="button" className="ghost restore-expand-all" onClick={setAllOpen}>{allOpen ? "Collapse all" : "Expand all"}</button>
        </div>
        <div className="restore-body">
          {running.length > 0 && (
            <section>
              <div className="restore-section-head">
                <strong>Still running ({running.length})</strong>
                <span className="muted">kept running while Jefecito was closed; unticked ones are stopped</span>
                <button type="button" className="ghost" onClick={() => setAll("running", !running.every(i => i.checked))}>{running.every(i => i.checked) ? "Untick all" : "Tick all"}</button>
              </div>
              {running.map(i => {
                const t = tails[i.taskId];
                return (
                  <div key={`r-${i.taskId}`} className="restore-item">
                    <label className="restore-row">
                      <input type="checkbox" checked={i.checked} onChange={e => toggle(i.taskId, "running", e.target.checked)} />
                      <span className="mono muted">{i.taskId}</span>
                      <span className="restore-title">{i.title}</span>
                      {t?.harness && <span className="pill">{t.harness}</span>}
                      {t && t.state !== "idle" && <span className={`live-badge ${t.state}`}>{t.state}</span>}
                      {expander(i)}
                      {t?.lines?.length && !open.has(rowKey(i)) ? <span className="restore-line mono muted">{t.lines[t.lines.length - 1]}</span> : null}
                    </label>
                    {detailsOf(i)}
                  </div>
                );
              })}
            </section>
          )}
          {ended.length > 0 && (
            <section>
              <div className="restore-section-head">
                <strong>Ended ({ended.length})</strong>
                <span className="muted">the shell is gone (for example after a restart); ticked ones reopen their conversation, unticked ones are not offered again</span>
                <button type="button" className="ghost" onClick={() => setAll("ended", !ended.every(i => i.checked))}>{ended.every(i => i.checked) ? "Untick all" : "Tick all"}</button>
              </div>
              {ended.map(i => (
                <div key={`e-${i.taskId}`} className="restore-item">
                  <label className="restore-row">
                    <input type="checkbox" checked={i.checked} onChange={e => toggle(i.taskId, "ended", e.target.checked)} />
                    <span className="mono muted">{i.taskId}</span>
                    <span className="restore-title">{i.title}</span>
                    <span className="pill">{HARNESS_LAUNCHERS.find(h => h.key === i.harness)?.label || i.harness}</span>
                    {expander(i)}
                    {!open.has(rowKey(i)) && <span className="restore-line mono muted">conversation {i.sessionId.slice(0, 8)}…</span>}
                  </label>
                  {detailsOf(i)}
                </div>
              ))}
            </section>
          )}
          {error && <div className="restore-error">{error}</div>}
        </div>
        <div className="restore-foot">
          <button type="button" className="ghost" disabled={busy} onClick={() => onDone("")} title="Leave running terminals running and ask about ended ones next time">Not now</button>
          <button type="button" className="primary" disabled={busy} onClick={apply}>
            {busy ? "Working…" : label ? `Continue (${label})` : "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}
