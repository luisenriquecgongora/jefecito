// Program calendar: periods of time, each with the Priority Board goals and the tickets (from any
// board) planned for it. Opened with the Boards | Calendar toggle in the top bar (App.tsx).
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { PeriodInput, PlanPeriod, PriorityGoal, Project, Task } from "./types";
import { PERIOD_COLORS, addDays, isoDay, monthWeeks, parseDay, periodPhase, periodProgress, periodWhen, weekBars } from "./calendarState";

interface Props {
  goals: PriorityGoal[];
  tasks: Task[];
  projects: Project[];
  onOpenTask: (taskId: string) => void;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LANE_H = 20;

type Draft = PeriodInput & { id?: string };

export default function CalendarView({ goals, tasks, projects, onOpenTask }: Props) {
  const today = isoDay(new Date());
  const [periods, setPeriods] = useState<PlanPeriod[]>([]);
  const [month, setMonth] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [err, setErr] = useState("");
  const [ticketQuery, setTicketQuery] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(() => api.listPeriods().then(setPeriods).catch(e => setErr(String(e?.message || e))), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setConfirmDelete(false); setTicketQuery(""); }, [selectedId]);

  const selected = periods.find(p => p.id === selectedId) || null;
  const weeks = useMemo(() => monthWeeks(month.y, month.m), [month]);
  const groups = useMemo(() => {
    const by = { current: [] as PlanPeriod[], upcoming: [] as PlanPeriod[], past: [] as PlanPeriod[] };
    for (const p of periods) by[periodPhase(p, today)].push(p);
    by.past.reverse();
    return by;
  }, [periods, today]);
  const projectName = (id: string | null) => projects.find(p => p.id === id)?.name || "";
  const statusOf = (t: Task) => projects.find(p => p.id === t.projectId)?.statuses.find(s => s.key === t.status);

  const shiftMonth = (n: number) => setMonth(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const goToPeriod = (p: PlanPeriod) => { setSelectedId(p.id); setDraft(null); const d = parseDay(p.startDate); setMonth({ y: d.getFullYear(), m: d.getMonth() }); };

  const newPeriod = (start = today) => {
    setSelectedId(null);
    setDraft({ title: "", startDate: start, endDate: addDays(start, 13), color: PERIOD_COLORS[periods.length % PERIOD_COLORS.length], note: "" });
  };
  const save = async () => {
    if (!draft) return;
    setErr("");
    try {
      const input: PeriodInput = { title: draft.title, startDate: draft.startDate, endDate: draft.endDate, color: draft.color, note: draft.note };
      const saved = draft.id ? await api.updatePeriod(draft.id, input) : await api.createPeriod(input);
      await load();
      setDraft(null);
      if (saved) setSelectedId(saved.id);
    } catch (e: any) { setErr(String(e?.message || e)); }
  };
  const link = async (kind: "goal" | "task", itemId: string, on: boolean) => {
    if (!selected) return;
    try { await api.setPeriodLink(selected.id, kind, itemId, on); await load(); } catch (e: any) { setErr(String(e?.message || e)); }
  };
  const remove = async () => {
    if (!selected) return;
    try { await api.deletePeriod(selected.id); setSelectedId(null); await load(); } catch (e: any) { setErr(String(e?.message || e)); }
  };

  const ticketMatches = useMemo(() => {
    const q = ticketQuery.trim().toLowerCase();
    if (!q || !selected) return [];
    return tasks
      .filter(t => !selected.taskIds.includes(t.id) && !statusOf(t)?.isDone && !statusOf(t)?.isCancelled)
      .filter(t => t.id.toLowerCase().includes(q) || t.title.toLowerCase().includes(q))
      .slice(0, 8);
  }, [ticketQuery, selected, tasks, projects]); // eslint-disable-line

  const periodRow = (p: PlanPeriod) => {
    const prog = periodProgress(p, tasks, projects);
    return (
      <button key={p.id} type="button" className={`cal-period-row ${p.id === selectedId ? "active" : ""}`} onClick={() => goToPeriod(p)}>
        <span className="cal-swatch" style={{ background: p.color }} />
        <span className="cal-period-text">
          <strong>{p.title}</strong>
          <small>{p.startDate} → {p.endDate} · {periodWhen(p, today)}</small>
          {prog.total > 0 && <span className="cal-progress"><span style={{ width: `${prog.pct}%`, background: p.color }} /></span>}
        </span>
      </button>
    );
  };

  return (
    <div className="calendar-view">
      <aside className="cal-list">
        <button type="button" className="primary" onClick={() => newPeriod()}>+ New period</button>
        {periods.length === 0 && <p className="muted cal-empty">Plan your time in periods: a sprint, a month, a quarter. Give each one the goals and tickets to finish in it.</p>}
        {(["current", "upcoming", "past"] as const).map(k => groups[k].length > 0 && (
          <div key={k} className="cal-group">
            <div className="cal-group-head">{k === "current" ? "Now" : k === "upcoming" ? "Next" : "Done"}</div>
            {groups[k].map(periodRow)}
          </div>
        ))}
      </aside>

      <section className="cal-month">
        <div className="cal-month-head">
          <button type="button" className="ghost" onClick={() => shiftMonth(-1)} aria-label="Previous month">◀</button>
          <button type="button" className="ghost" onClick={() => { const d = new Date(); setMonth({ y: d.getFullYear(), m: d.getMonth() }); }}>Today</button>
          <button type="button" className="ghost" onClick={() => shiftMonth(1)} aria-label="Next month">▶</button>
          <strong>{MONTHS[month.m]} {month.y}</strong>
        </div>
        <div className="cal-weekdays">{WEEKDAYS.map(d => <span key={d}>{d}</span>)}</div>
        <div className="cal-weeks">
          {weeks.map(week => {
            const bars = weekBars(periods, week[0].day);
            const lanes = bars.reduce((n, b) => Math.max(n, b.lane + 1), 0);
            return (
              <div key={week[0].day} className="cal-week" style={{ minHeight: 34 + Math.max(2, lanes) * LANE_H }}>
                {week.map((d, i) => (
                  <div
                    key={d.day}
                    className={`cal-day ${d.inMonth ? "" : "out"} ${d.day === today ? "today" : ""}`}
                    style={{ left: `${(i / 7) * 100}%` }}
                    onDoubleClick={() => newPeriod(d.day)}
                    title="Double-click to start a period here"
                  >
                    <span className="cal-day-num">{parseDay(d.day).getDate()}</span>
                  </div>
                ))}
                {bars.map(b => (
                  <button
                    key={b.period.id}
                    type="button"
                    className={`cal-bar ${b.period.id === selectedId ? "active" : ""} ${b.continuesBefore ? "cont-before" : ""} ${b.continuesAfter ? "cont-after" : ""}`}
                    style={{
                      left: `calc(${(b.startCol / 7) * 100}% + 2px)`,
                      width: `calc(${((b.endCol - b.startCol + 1) / 7) * 100}% - 4px)`,
                      top: 24 + b.lane * LANE_H,
                      background: b.period.color,
                    }}
                    onClick={() => { setSelectedId(b.period.id); setDraft(null); }}
                    title={`${b.period.title} · ${b.period.startDate} → ${b.period.endDate}`}
                  >
                    {b.period.title}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </section>

      <aside className="cal-detail">
        {err && <div className="cal-err">{err}</div>}
        {draft ? (
          <div className="cal-form">
            <h3>{draft.id ? "Edit period" : "New period"}</h3>
            <label>Title<input autoFocus value={draft.title} placeholder="Sprint 1, January, Q1 launch…" onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
            <div className="cal-form-dates">
              <label>From<input type="date" value={draft.startDate} onChange={e => setDraft({ ...draft, startDate: e.target.value })} /></label>
              <label>To<input type="date" value={draft.endDate} onChange={e => setDraft({ ...draft, endDate: e.target.value })} /></label>
            </div>
            <div className="cal-colors">
              {PERIOD_COLORS.map(c => (
                <button key={c} type="button" aria-label={`Colour ${c}`} className={draft.color === c ? "active" : ""} style={{ background: c }} onClick={() => setDraft({ ...draft, color: c })} />
              ))}
            </div>
            <label>Focus note<textarea rows={3} value={draft.note || ""} placeholder="What this period is for" onChange={e => setDraft({ ...draft, note: e.target.value })} /></label>
            <div className="cal-form-actions">
              <button type="button" className="ghost" onClick={() => setDraft(null)}>Cancel</button>
              <button type="button" className="primary" disabled={!draft.title.trim()} onClick={save}>Save</button>
            </div>
          </div>
        ) : selected ? (() => {
          const prog = periodProgress(selected, tasks, projects);
          const linked = selected.taskIds.map(id => tasks.find(t => t.id === id)).filter((t): t is Task => !!t);
          return (
            <div className="cal-period">
              <div className="cal-period-head">
                <span className="cal-swatch big" style={{ background: selected.color }} />
                <div>
                  <h3>{selected.title}</h3>
                  <small className="muted">{selected.startDate} → {selected.endDate} · {periodWhen(selected, today)}</small>
                </div>
              </div>
              {selected.note && <p className="cal-note">{selected.note}</p>}
              <div className="cal-stat">
                <span className="cal-progress big"><span style={{ width: `${prog.pct}%`, background: selected.color }} /></span>
                <small>{prog.done}/{prog.total} tickets done{prog.missing ? ` · ${prog.missing} deleted` : ""}</small>
              </div>

              <div className="cal-section-head">Goals</div>
              {goals.length === 0 && <p className="muted cal-empty">Add goals on the Priority Board to plan them here.</p>}
              <div className="cal-goals">
                {goals.map(g => {
                  const on = selected.goalIds.includes(g.id);
                  return (
                    <button key={g.id} type="button" className={`cal-goal ${on ? "on" : ""}`} style={on ? { borderColor: g.color, background: `${g.color}22` } : undefined} onClick={() => link("goal", g.id, !on)}>
                      <span className="cal-swatch" style={{ background: g.color }} /> {g.title}
                    </button>
                  );
                })}
              </div>

              <div className="cal-section-head">Tickets</div>
              <input className="cal-ticket-search" placeholder="Add a ticket: type an ID or title (any board)" value={ticketQuery} onChange={e => setTicketQuery(e.target.value)} />
              {ticketMatches.length > 0 && (
                <div className="cal-ticket-matches">
                  {ticketMatches.map(t => (
                    <button key={t.id} type="button" onClick={() => { link("task", t.id, true); setTicketQuery(""); }}>
                      <span className="mono">{t.id}</span> {t.title} <small className="muted">{projectName(t.projectId)}</small>
                    </button>
                  ))}
                </div>
              )}
              <div className="cal-tickets">
                {linked.length === 0 && <p className="muted cal-empty">No tickets yet.</p>}
                {linked.map(t => {
                  const st = statusOf(t);
                  return (
                    <div key={t.id} className={`cal-ticket ${st?.isDone ? "done" : ""}`}>
                      <button type="button" className="cal-ticket-open" onClick={() => onOpenTask(t.id)} title="Open on its board">
                        <span className="mono">{t.id}</span>
                        <span className="cal-ticket-title">{t.title}</span>
                        <small className="muted">{projectName(t.projectId)}</small>
                      </button>
                      <span className="pill" style={st ? { borderColor: st.color, color: st.color } : undefined}>{st?.label || t.status}</span>
                      <button type="button" className="ghost cal-x" aria-label={`Remove ${t.id} from the period`} onClick={() => link("task", t.id, false)}>✕</button>
                    </div>
                  );
                })}
              </div>

              <div className="cal-form-actions">
                {confirmDelete
                  ? <><button type="button" className="ghost" onClick={() => setConfirmDelete(false)}>Keep</button><button type="button" className="danger" onClick={remove}>Delete period</button></>
                  : <button type="button" className="ghost" onClick={() => setConfirmDelete(true)} title="Its goals and tickets stay">Delete…</button>}
                <button type="button" className="ghost" onClick={() => setDraft({ id: selected.id, title: selected.title, startDate: selected.startDate, endDate: selected.endDate, color: selected.color, note: selected.note })}>Edit</button>
              </div>
            </div>
          );
        })() : (
          <div className="cal-hint muted">
            <p>Select a period to see its goals and tickets, or double-click a day to start one.</p>
          </div>
        )}
      </aside>
    </div>
  );
}
