import { CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { BranchTreePanel } from "./BranchTreePanel";
import type { HoverCrateInfo } from "./factoryScene";
import { buildFactoryFloor, FactoryFloor } from "./factoryState";
import { PERSONA_MODE_KEY, PersonaStyleMode } from "./officePersonas";
import { HoverDeskInfo, OfficeSceneController } from "./officeScene";
import { classrooms, policeStation, postOffice, researchLab, skillInUse, type CuriosityToday, type PrLike, type RepoAlertsLike, type SkillLike } from "./outside";
import {
  buildFloor,
  buildOfficeTower,
  HARNESS_AVATARS,
  OfficeDesk,
  OfficeMode,
  stateColorHex,
  stateDisplayLabel,
  TicketDeskSignals,
} from "./officeState";
import type { TerminalTail } from "./terminalState";
import type { DayPhase, ResolvedTheme } from "./theme";
import type { DetailTab, Project, PromotionMatrix, Task } from "./types";
import { objectFor, ticketObjectLabel } from "./ticketObjects";

/** Last Factory matrices per board, kept for the whole session so reopening the office paints at once. */
const matrixMemo: Record<string, PromotionMatrix> = {};

export type OfficeViewMode = OfficeMode | "factory";

interface OfficeViewProps {
  projects: Project[];
  activeProjectId: string;
  activeProjectTasks: Task[];
  terminalTails: Record<string, TerminalTail>;
  runningTerminals: string[];
  selectedTaskId?: string | null;
  taskSignals?: Record<string, TicketDeskSignals>;
  theme: ResolvedTheme;
  dayPhase?: DayPhase | null;
  initialMode: OfficeViewMode;
  modeVersion?: number;
  showFactory?: boolean;
  onSelectProject: (projectId: string) => void;
  onOpenTicketTerminal: (taskId: string) => void;
  onOpenTaskTab?: (taskId: string, tab: DetailTab) => void;
  onPreviewScreens?: (taskId: string, title: string) => void;
  /** Outside: the Research lab opens the curiosity switch and proposals. */
  onOpenResearch?: () => void;
  /** Outside: proposals waiting for a person, and the board's switch (to refresh the lab when it flips). */
  proposalsWaiting?: number;
  curiosityEnabled?: boolean;
  /** Outside: each ticket's pull request (post office parcels). */
  ticketPrs?: Record<string, PrLike>;
  /** Outside: approval gates waiting on this board (officers at the police desk). */
  pendingGates?: number;
  /** Basement: the Trash room opens the Trash panel. */
  onOpenTrash?: () => void;
  /** Basement: the Underground shows or hides the hidden boards. */
  onToggleUnderground?: () => void;
}

/** Tiny cached thumbnail loader for the 3D worker hover card when a ticket has screenshots. */
function HoverScreenThumb({
  screenId,
  onClick,
}: {
  screenId: string;
  onClick: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setSrc(null);
    api.readTaskScreen(screenId)
      .then(url => { if (alive) setSrc(url); })
      .catch(() => {});
    return () => { alive = false; };
  }, [screenId]);
  if (!src) return null;
  return (
    <button
      type="button"
      className="office-tooltip-shot"
      onClick={onClick}
      title="Click to open full-size screenshot preview"
    >
      <img src={src} alt="Latest ticket screenshot" />
      <span>🖼 Click to view full screenshot</span>
    </button>
  );
}

export default function OfficeView({
  projects,
  activeProjectId,
  activeProjectTasks,
  terminalTails,
  runningTerminals,
  selectedTaskId = null,
  taskSignals,
  theme,
  dayPhase = null,
  initialMode,
  modeVersion = 0,
  showFactory = true,
  onSelectProject,
  onOpenTicketTerminal,
  onOpenTaskTab,
  onPreviewScreens,
  onOpenTrash,
  onToggleUnderground,
  ticketPrs,
  pendingGates = 0,
  onOpenResearch,
  proposalsWaiting = 0,
  curiosityEnabled = false,
}: OfficeViewProps) {
  const officeHostRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<OfficeSceneController | null>(null);

  // Unified floor mode: "factory" entry focuses the Factory wing right on "This floor"!
  const [mode, setMode] = useState<OfficeMode>(initialMode === "tower" ? "tower" : "floor");
  const [showFactoryLines, setShowFactoryLines] = useState<boolean>(showFactory);
  const [personaMode, setPersonaMode] = useState<PersonaStyleMode>(() => {
    try { return localStorage.getItem(PERSONA_MODE_KEY) === "humans" ? "humans" : "mixed"; } catch { return "mixed"; }
  });
  const [includeReserved, setIncludeReserved] = useState(true);
  const [showShipped, setShowShipped] = useState(false);
  const [showAllLinks, setShowAllLinks] = useState(false);
  const [allTasks, setAllTasks] = useState<Task[] | null>(null);
  const [matricesByProject, setMatricesByProject] = useState<Record<string, PromotionMatrix>>(() => ({ ...matrixMemo }));
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [hover, setHover] = useState<HoverDeskInfo | null>(null);
  const [crateHover, setCrateHover] = useState<HoverCrateInfo | null>(null);
  const [branchTree, setBranchTree] = useState<{ projectId: string; repo: string } | null>(null);
  const [webglError, setWebglError] = useState("");
  const prevThemeRef = useRef<string>(`${theme}:${dayPhase || ""}`);
  const pendingFocusFactoryRef = useRef(initialMode === "factory");

  useEffect(() => {
    if (initialMode === "factory") {
      setMode("floor");
      setShowFactoryLines(true);
      pendingFocusFactoryRef.current = true;
    } else {
      setMode(initialMode);
    }
  }, [initialMode, modeVersion]);

  useEffect(() => {
    setHover(null);
    setCrateHover(null);
  }, [mode]);

  // Load tasks across every board when viewing the full HQ Tower building.
  useEffect(() => {
    if (mode !== "tower") return;
    let alive = true;
    api.listTasks()
      .then(list => { if (alive) setAllTasks(list); })
      .catch(() => {});
    return () => { alive = false; };
  }, [mode, projects.length, runningTerminals.length]);

  // Load multi-repo PromotionMatrix for the active floor OR every board in HQ Building mode (30s refresh).
  useEffect(() => {
    if (!showFactory || !showFactoryLines) return;
    const targetIds =
      mode === "tower"
        ? projects.filter(p => !(p.disabledFeatures || []).includes("git")).map(p => p.id)
        : activeProjectId
          ? [activeProjectId]
          : [];
    if (targetIds.length === 0) return;

    let alive = true;
    // Each board's Factory shows as soon as its own scan returns, instead of waiting for the slowest.
    const load = () => {
      setMatrixLoading(true);
      let pending = targetIds.length;
      for (const pid of targetIds) {
        api.projectMatrix(pid)
          .then(m => {
            matrixMemo[pid] = m;
            if (alive) setMatricesByProject(prev => ({ ...prev, [pid]: m }));
          })
          .catch(() => {})
          .finally(() => {
            pending -= 1;
            if (alive && pending === 0) setMatrixLoading(false);
          });
      }
    };
    load();
    const timer = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(timer); };
  }, [mode, showFactory, showFactoryLines, activeProjectId, projects]);

  const tasksForScene = useMemo(() => {
    if (mode === "tower" && allTasks) return allTasks;
    return activeProjectTasks;
  }, [mode, allTasks, activeProjectTasks]);

  const floors = useMemo(() => {
    if (mode === "tower") {
      return buildOfficeTower(projects, tasksForScene, terminalTails, runningTerminals, includeReserved, taskSignals, personaMode);
    }
    const idx = Math.max(0, projects.findIndex(p => p.id === activeProjectId));
    const proj = projects[idx];
    if (!proj) return [];
    return [buildFloor(proj, activeProjectTasks, terminalTails, runningTerminals, idx, includeReserved, taskSignals, personaMode)];
  }, [mode, projects, activeProjectId, activeProjectTasks, tasksForScene, terminalTails, runningTerminals, includeReserved, taskSignals, personaMode]);

  const activeFloor = useMemo(
    () => floors.find(f => f.projectId === activeProjectId) || floors[0] || null,
    [floors, activeProjectId],
  );

  const factoryFloorsByProject = useMemo(() => {
    const out: Record<string, FactoryFloor> = {};
    if (!showFactory || !showFactoryLines) return out;
    const scopeFloors = mode === "tower" ? floors : activeFloor ? [activeFloor] : [];
    for (const fl of scopeFloors) {
      const m = matricesByProject[fl.projectId];
      if (!m || m.repos.length === 0) continue;
      const floorTasks =
        mode === "tower"
          ? tasksForScene.filter(t => t.projectId === fl.projectId)
          : activeProjectTasks;
      out[fl.projectId] = buildFactoryFloor(m, floorTasks, terminalTails, { showShipped });
    }
    return out;
  }, [mode, showFactory, showFactoryLines, floors, activeFloor, matricesByProject, tasksForScene, activeProjectTasks, terminalTails, showShipped]);

  const factoryTotals = useMemo(() => {
    const list = Object.values(factoryFloorsByProject);
    if (list.length === 0) return null;
    return list.reduce(
      (acc, f) => ({
        repos: acc.repos + f.counts.repos,
        unpushed: acc.unpushed + f.counts.unpushed,
        splitTickets: acc.splitTickets + f.counts.splitTickets,
        shipped: acc.shipped + f.counts.shipped,
      }),
      { repos: 0, unpushed: 0, splitTickets: 0, shipped: 0 },
    );
  }, [factoryFloorsByProject]);

  const callbacksRef = useRef({ onSelectProject, onOpenTicketTerminal, onOpenTaskTab, onPreviewScreens, onOpenTrash, onToggleUnderground, onOpenResearch });
  callbacksRef.current = { onSelectProject, onOpenTicketTerminal, onOpenTaskTab, onPreviewScreens, onOpenTrash, onToggleUnderground, onOpenResearch };

  const handleBubbleClick = (desk: OfficeDesk) => {
    const n = desk.notification;
    if (n?.kind === "screens" || (!n && desk.cardScreenId)) {
      if (callbacksRef.current.onPreviewScreens) {
        callbacksRef.current.onPreviewScreens(desk.taskId, desk.title);
        return;
      }
      if (callbacksRef.current.onOpenTaskTab) {
        callbacksRef.current.onOpenTaskTab(desk.taskId, "screens");
        return;
      }
    }
    if (n?.kind === "plan" && callbacksRef.current.onOpenTaskTab) {
      callbacksRef.current.onOpenTaskTab(desk.taskId, "plan");
      return;
    }
    if ((n?.kind === "approval" || n?.kind === "updates") && callbacksRef.current.onOpenTaskTab) {
      callbacksRef.current.onOpenTaskTab(desk.taskId, "updates");
      return;
    }
    callbacksRef.current.onOpenTicketTerminal(desk.taskId);
  };

  useEffect(() => {
    const el = officeHostRef.current;
    if (!el) return undefined;
    setWebglError("");
    try {
      const ctrl = new OfficeSceneController(
        el,
        {
          onHoverDesk: info => setHover(info),
          onClickDesk: (desk: OfficeDesk) => callbacksRef.current.onOpenTicketTerminal(desk.taskId),
          onClickBubble: (desk: OfficeDesk) => handleBubbleClick(desk),
          onClickFloor: (projectId: string) => {
            callbacksRef.current.onSelectProject(projectId);
            setMode("floor");
          },
          onHoverCrate: info => setCrateHover(info),
          onClickCrate: crate => {
            if (callbacksRef.current.onOpenTaskTab) {
              callbacksRef.current.onOpenTaskTab(crate.taskId, crate.parity === "workbench" ? "terminal" : "git");
            } else {
              callbacksRef.current.onOpenTicketTerminal(crate.taskId);
            }
          },
          onClickBelt: (projectId: string, repo: string) => setBranchTree({ projectId, repo }),
          onClickBasement: room => {
            if (room === "trash") callbacksRef.current.onOpenTrash?.();
            else if (room === "underground") callbacksRef.current.onToggleUnderground?.();
            else if (room === "lab") callbacksRef.current.onOpenResearch?.();
          },
          loadScreenImage: (screenId: string) => api.readTaskScreen(screenId),
        },
        theme,
        dayPhase,
      );
      ctrlRef.current = ctrl;
      return () => {
        ctrl.dispose();
        ctrlRef.current = null;
      };
    } catch (e: any) {
      setWebglError(String(e?.message || e || "Canvas unavailable"));
      return undefined;
    }
  }, []);

  // Outside: skills (classrooms) per board, security alerts (police board, cached 10 min by the backend).
  const [skills, setSkills] = useState<SkillLike[]>([]);
  const [alerts, setAlerts] = useState<RepoAlertsLike[] | null>(null);
  const [curiosity, setCuriosity] = useState<CuriosityToday | null>(null);
  // Column terminals of this board: running ones patrol their column's stage in the factory.
  const [columnTerminals, setColumnTerminals] = useState<{ statusKey: string; taskId: string }[]>([]);
  useEffect(() => {
    let live = true;
    if (!activeProjectId) { setColumnTerminals([]); return undefined; }
    const load = () => api.listColumnTerminals(activeProjectId).then(v => { if (live) setColumnTerminals(v); }).catch(() => {});
    load();
    const id = window.setInterval(load, 30_000);
    return () => { live = false; window.clearInterval(id); };
  }, [activeProjectId]);
  useEffect(() => {
    const project = projects.find(p => p.id === activeProjectId);
    const agents = columnTerminals.flatMap(c => {
      const tail = terminalTails[c.taskId];
      if (!tail || !project) return [];
      const label = project.statuses.find(s => s.key === c.statusKey)?.label || c.statusKey;
      return [{ projectId: project.id, taskId: c.taskId, statusKey: c.statusKey, label, working: tail.state === "working" }];
    });
    ctrlRef.current?.setColumnAgents(agents);
  }, [columnTerminals, terminalTails, projects, activeProjectId]);
  useEffect(() => {
    let live = true;
    if (!activeProjectId) { setCuriosity(null); return undefined; }
    const load = () => api.curiosityToday(activeProjectId).then(v => { if (live) setCuriosity(v); }).catch(() => {});
    load();
    const id = window.setInterval(load, 60_000);
    return () => { live = false; window.clearInterval(id); };
  }, [activeProjectId, curiosityEnabled, proposalsWaiting]);
  useEffect(() => {
    let live = true;
    setSkills([]);
    setAlerts(null);
    if (!activeProjectId) return undefined;
    api.projectSkills(activeProjectId).then(v => { if (live) setSkills(v); }).catch(() => {});
    const loadAlerts = () => api.securityAlerts(activeProjectId).then(r => { if (live) setAlerts(r.repos); }).catch(() => {});
    loadAlerts();
    const id = window.setInterval(loadAlerts, 600_000);
    return () => { live = false; window.clearInterval(id); };
  }, [activeProjectId]);
  useEffect(() => {
    const students: Record<string, string[]> = {};
    for (const [taskId, tail] of Object.entries(terminalTails)) {
      const skill = skillInUse(tail.lines, skills);
      if (skill) (students[skill] ||= []).push(taskId);
    }
    const post = postOffice(ticketPrs || {}, Date.now());
    const police = policeStation(pendingGates, alerts);
    ctrlRef.current?.setOutside({
      parcels: post.parcels,
      openPrs: post.open,
      delivered: post.delivered,
      officers: police.officers,
      gates: police.gates,
      dependabot: police.dependabot,
      secrets: police.secrets,
      classrooms: classrooms(skills, new Set(Object.keys(students))),
      students,
      research: researchLab(curiosity, proposalsWaiting),
    });
  }, [terminalTails, skills, alerts, ticketPrs, pendingGates, curiosity, proposalsWaiting]);

  // Server room lights and basement counts: cheap local checks, refreshed every 10 seconds.
  useEffect(() => {
    let live = true;
    const tick = () => api.systemHealth().then(h => { if (live) ctrlRef.current?.setBasement(h); }).catch(() => {});
    tick();
    const id = window.setInterval(tick, 10_000);
    return () => { live = false; window.clearInterval(id); };
  }, []);

  useEffect(() => {
    const ctrl = ctrlRef.current;
    if (!ctrl) return;
    const themeKey = `${theme}:${dayPhase || ""}`;
    const themeChanged = prevThemeRef.current !== themeKey;
    prevThemeRef.current = themeKey;
    if (themeChanged) ctrl.setTheme(theme, dayPhase);
    ctrl.setSelectedTask(selectedTaskId);
    ctrl.sync(floors, mode, activeProjectId, false);
    ctrl.setFactoryFloors(factoryFloorsByProject, showAllLinks);
    if (pendingFocusFactoryRef.current && factoryFloorsByProject[activeProjectId] && mode === "floor") {
      pendingFocusFactoryRef.current = false;
      ctrl.focusFactory();
    }
  }, [floors, factoryFloorsByProject, showAllLinks, mode, activeProjectId, theme, dayPhase, selectedTaskId]);

  const totals = useMemo(() => {
    const scopeFloors = mode === "tower" ? floors : activeFloor ? [activeFloor] : [];
    return scopeFloors.reduce(
      (acc, f) => ({
        occupied: acc.occupied + f.counts.occupied,
        reserved: acc.reserved + f.counts.reserved,
        working: acc.working + f.counts.working,
        waiting: acc.waiting + f.counts.waiting,
        plan: acc.plan + f.counts.plan,
        limit: acc.limit + f.counts.limit,
      }),
      { occupied: 0, reserved: 0, working: 0, waiting: 0, plan: 0, limit: 0 },
    );
  }, [floors, activeFloor, mode]);

  /** Keeps worker and crate hover cards strictly inside the 3D stage, flipping upward when near the bottom. */
  const tooltipStyle = (x: number, y: number): CSSProperties => {
    const stageW = officeHostRef.current?.clientWidth || 800;
    const stageH = officeHostRef.current?.clientHeight || 520;
    const cardW = 280;
    const pad = 12;
    const left = x + 16 + cardW <= stageW - pad
      ? Math.max(pad, x + 16)
      : Math.max(pad, Math.min(stageW - cardW - pad, x - cardW - 16));
    const lowerHalf = y > stageH * 0.5;
    if (lowerHalf) {
      const bottom = Math.max(pad, Math.min(stageH - 120, stageH - y - 14));
      return { left, bottom, maxHeight: Math.max(120, stageH - bottom - pad) };
    }
    const top = Math.max(pad, Math.min(stageH - 120, y - 18));
    return { left, top, maxHeight: Math.max(120, stageH - top - pad) };
  };

  return (
    <div className="office-shell">
      <div className="office-hud-top">
        <div className="seg-toggle" role="group" aria-label="Office 3D scope">
          <button
            type="button"
            className={mode === "floor" ? "active" : ""}
            onClick={() => setMode("floor")}
          >
            This floor{activeFloor ? ` (${activeFloor.floorLabel})` : ""}
          </button>
          <button
            type="button"
            className={mode === "tower" ? "active" : ""}
            onClick={() => setMode("tower")}
          >
            HQ Building ({projects.length} floors)
          </button>
        </div>

        <span className="pill">{totals.occupied} active agents</span>
        {totals.working > 0 && <span className="live-badge working">{totals.working} working</span>}
        {totals.waiting > 0 && <span className="live-badge waiting">{totals.waiting} need you</span>}
        {totals.plan > 0 && <span className="live-badge plan">{totals.plan} plan ready</span>}
        {totals.limit > 0 && <span className="live-badge limit">{totals.limit} at limit</span>}
        {factoryTotals && (
          <>
            <span className="pill">🏭 {factoryTotals.repos} repo{factoryTotals.repos === 1 ? "" : "s"}</span>
            {factoryTotals.unpushed > 0 && (
              <span className="live-badge waiting">⬆ {factoryTotals.unpushed} unpushed</span>
            )}
            {factoryTotals.splitTickets > 0 && (
              <span className="live-badge plan">{factoryTotals.splitTickets} split</span>
            )}
            {matrixLoading && <span className="muted" style={{ fontSize: 10 }}>scanning…</span>}
          </>
        )}

        <span style={{ flex: 1 }} />

        {selectedTaskId && (
          <button
            type="button"
            className="ghost mono"
            style={{ padding: "2px 8px", fontSize: 11, borderColor: "var(--accent)", color: "var(--accent)", background: "var(--accent-soft)" }}
            onClick={() => ctrlRef.current?.focusDesk(selectedTaskId)}
            title="Center the 3D camera on the currently selected ticket's worker"
          >
            ▶ {selectedTaskId}
          </button>
        )}

        {showFactory && (
          <>
            <label className="office-check" title="Show rolling multi-repo conveyor lines + 3D Cloud deck beside the desks on every floor">
              <input type="checkbox" checked={showFactoryLines} onChange={e => setShowFactoryLines(e.target.checked)} />
              🏭 Factory lines
            </label>
            {showFactoryLines && (
              <>
                <label className="office-check">
                  <input type="checkbox" checked={showAllLinks} onChange={e => setShowAllLinks(e.target.checked)} />
                  Split links
                </label>
                <label className="office-check">
                  <input type="checkbox" checked={showShipped} onChange={e => setShowShipped(e.target.checked)} />
                  Shipped ({factoryTotals?.shipped ?? 0})
                </label>
              </>
            )}
          </>
        )}

        <div className="seg-toggle" role="group" aria-label="3D character cast style" title="Switch between task-adaptive characters (diverse humans, cats, foxes, owls, robots, ghosts, wizards) or diverse humans only">
          <button
            type="button"
            className={personaMode === "mixed" ? "active" : ""}
            onClick={() => {
              setPersonaMode("mixed");
              try { localStorage.setItem(PERSONA_MODE_KEY, "mixed"); } catch { /* ignore */ }
            }}
          >
            🐱 Mixed
          </button>
          <button
            type="button"
            className={personaMode === "humans" ? "active" : ""}
            onClick={() => {
              setPersonaMode("humans");
              try { localStorage.setItem(PERSONA_MODE_KEY, "humans"); } catch { /* ignore */ }
            }}
          >
            🧑‍💻 Humans
          </button>
        </div>
        <label className="office-check">
          <input type="checkbox" checked={includeReserved} onChange={e => setIncludeReserved(e.target.checked)} />
          In-Progress ({totals.reserved})
        </label>
        <button
          type="button"
          className="ghost"
          style={{ padding: "3px 8px", fontSize: 11 }}
          onClick={() => ctrlRef.current?.resetCamera(floors, mode, activeProjectId)}
        >
          Reset camera
        </button>
      </div>

      <div className="office-stage">
        {webglError ? (
          <div className="office-fallback">
            <div className="muted" style={{ marginBottom: 10 }}>Canvas unavailable ({webglError}). Showing directory:</div>
            <div className="office-fallback-grid">
              {(mode === "tower" ? floors : activeFloor ? [activeFloor] : []).map(f => (
                <div key={f.projectId} className="office-fallback-floor">
                  <div style={{ fontWeight: 600, marginBottom: 6 }}>{f.floorLabel} · {f.name}</div>
                  {f.desks.length === 0 ? <div className="muted" style={{ fontSize: 11 }}>No active desks</div> : f.desks.map(d => (
                    <button key={d.taskId} type="button" className="ghost" style={{ width: "100%", textAlign: "left", marginBottom: 4 }} onClick={() => onOpenTicketTerminal(d.taskId)}>
                      <span className="mono">{d.taskId}</span> · {d.harness || (d.occupied ? "Shell" : "Empty")} ({stateDisplayLabel(d.state)})
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div ref={officeHostRef} className="office-canvas-host" />
        )}

        {/* Elevator panel: only shown in full HQ Building mode */}
        {mode === "tower" && floors.length > 0 && (
          <div className="office-elevator" aria-label="Building floors">
            <div className="office-elevator-title">FLOORS</div>
            {[...floors].reverse().map(f => {
              const isCurrent = f.projectId === activeProjectId;
              return (
                <button
                  key={f.projectId}
                  type="button"
                  className={`office-floor-btn ${isCurrent ? "active" : ""}`}
                  onClick={() => ctrlRef.current?.focusFloor(f.floorIndex)}
                  onDoubleClick={() => {
                    onSelectProject(f.projectId);
                    setMode("floor");
                  }}
                  title="Click to focus floor · Double-click to enter board"
                >
                  <span className="mono office-floor-tag">{f.floorLabel}</span>
                  <span className="office-floor-name">{f.name}</span>
                  <span className="mono muted" style={{ fontSize: 10 }}>{f.counts.occupied}</span>
                  {f.alert !== "none" && (
                    <span className="office-floor-dot" style={{ background: stateColorHex(f.alert) }} />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Live worker hover card */}
        {hover && (
          <div
            className="office-tooltip office-tooltip-interactive"
            style={tooltipStyle(hover.x, hover.y)}
            onWheel={e => e.stopPropagation()}
          >
            <div className="office-tooltip-head">
              <span className="mono" style={{ fontWeight: 700 }}>{hover.desk.taskId}</span>
              <span className="pill" style={{ fontSize: 10, padding: "1px 6px" }}>{hover.floorLabel} · {hover.floorName}</span>
            </div>
            <div className="office-tooltip-title">{hover.desk.title}</div>
            <div className="office-tooltip-meta">
              <span className="office-avatar-dot" style={{ background: hover.desk.avatar.shirt }} />
              <span>{hover.desk.occupied || hover.desk.done ? `${hover.desk.persona.emoji} ${hover.desk.persona.label} (${hover.desk.harness || "Shell"})` : "Unassigned desk"}</span>
              <span>·</span>
              <span style={{ color: (hover.desk.notification?.color || hover.desk.activity.color || stateColorHex(hover.desk.state)), fontWeight: 600 }}>
                {hover.desk.notification ? hover.desk.notification.badge : (hover.desk.occupied || hover.desk.done ? hover.desk.activity.badge : stateDisplayLabel(hover.desk.state))}
              </span>
            </div>
            {(hover.desk.occupied || hover.desk.done) && (
              <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                <button
                  type="button"
                  className="ghost"
                  style={{ fontSize: 10, padding: "2px 7px" }}
                  onClick={() => ctrlRef.current?.triggerEmote(hover.desk.taskId)}
                >
                  👋 Wave / Pet
                </button>
              </div>
            )}
            {hover.desk.notification?.detail && (
              <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                {hover.desk.notification.detail}
              </div>
            )}
            {hover.desk.activity.detail && (
              <div className="mono muted" style={{ fontSize: 10, marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {hover.desk.activity.detail}
              </div>
            )}
            {hover.desk.cardScreenId && (
              <HoverScreenThumb
                screenId={hover.desk.cardScreenId}
                onClick={() => {
                  if (onPreviewScreens) onPreviewScreens(hover.desk.taskId, hover.desk.title);
                  else if (onOpenTaskTab) onOpenTaskTab(hover.desk.taskId, "screens");
                }}
              />
            )}
            {hover.desk.lines.length > 0 && (
              <pre className="office-tooltip-term">{hover.desk.lines.slice(-3).join("\n")}</pre>
            )}
            <div className="muted" style={{ fontSize: 10, marginTop: 4 }}>
              {hover.desk.notification
                ? "Click bubble for notification · Click desk for terminal"
                : "Click desk to open terminal"}
            </div>
          </div>
        )}

        {/* Live Factory crate hover card (right on the same unified 3D floor!) */}
        {!hover && crateHover && (
          <div
            className="office-tooltip office-tooltip-interactive"
            style={tooltipStyle(crateHover.x, crateHover.y)}
            onWheel={e => e.stopPropagation()}
          >
            <div className="office-tooltip-head">
              <span className="mono" style={{ fontWeight: 700, color: crateHover.crate.color }}>{crateHover.crate.taskId}</span>
              <span className="pill" style={{ fontSize: 10, padding: "1px 6px" }}>{crateHover.crate.repo}</span>
              <span className="pill" style={{ fontSize: 10, padding: "1px 6px" }} title="The same object sits on this ticket's desk in the office">{ticketObjectLabel(objectFor(crateHover.crate.taskId))}</span>
            </div>
            <div className="office-tooltip-title">{crateHover.crate.title}</div>
            <div className="office-tooltip-meta">
              <span>{crateHover.crate.layer === "cloud" ? "☁" : "🏭"} {crateHover.crate.stageLabel}</span>
              {crateHover.crate.parity === "local_only" && <span style={{ color: "#F59E0B", fontWeight: 600 }}>· ⬆ Unpushed</span>}
              {crateHover.crate.parity === "cloud_only" && <span style={{ color: "#38BDF8", fontWeight: 600 }}>· ⬇ Behind cloud</span>}
              {crateHover.crate.parity === "synced" && <span style={{ color: "#22C55E", fontWeight: 600 }}>· ✓ Synced</span>}
            </div>
            {crateHover.siblings.length > 1 && (
              <div style={{ marginTop: 6, borderTop: "1px solid var(--border)", paddingTop: 5 }}>
                <div className="muted" style={{ fontSize: 10, fontWeight: 600, marginBottom: 3 }}>
                  PARTS ACROSS {crateHover.siblings.length} REPOS:
                </div>
                {crateHover.siblings.map(s => (
                  <div key={s.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, gap: 8 }}>
                    <span className="mono">{s.repo}</span>
                    <span className="muted">{s.stageLabel}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="muted" style={{ fontSize: 10, marginTop: 4 }}>Click crate to open ticket</div>
          </div>
        )}

        {/* Compact legend & controls hint */}
        <div className="office-legend">
          {Object.values(HARNESS_AVATARS).map(a => (
            <span key={a.key} className="office-legend-item">
              <span className="office-avatar-dot" style={{ background: a.shirt }} />
              {a.label}
            </span>
          ))}
          {factoryTotals && (
            <>
              <span className="office-legend-item">🏭 Ground = Local</span>
              <span className="office-legend-item">☁ 3D Clouds = Cloud</span>
            </>
          )}
          <span className="muted" style={{ marginLeft: 6 }}>
            Drag: pan · Wheel: zoom · Right-click worker: pet/wave · Click desk/crate: open ticket · Click belt: branch tree{mode === "tower" ? " · Click floor: enter board" : ""}
          </span>
        </div>
      </div>
      {branchTree && (
        <BranchTreePanel
          projectId={branchTree.projectId}
          repo={branchTree.repo}
          onClose={() => setBranchTree(null)}
          onOpenTicket={taskId => {
            setBranchTree(null);
            if (callbacksRef.current.onOpenTaskTab) callbacksRef.current.onOpenTaskTab(taskId, "git");
            else callbacksRef.current.onOpenTicketTerminal(taskId);
          }}
        />
      )}
    </div>
  );
}
