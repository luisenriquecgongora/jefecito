import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { FactorySceneController, HoverCrateInfo } from "./factoryScene";
import { buildFactoryFloor } from "./factoryState";
import { PERSONA_MODE_KEY, PersonaStyleMode } from "./officePersonas";
import { HoverDeskInfo, OfficeSceneController } from "./officeScene";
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
import type { ResolvedTheme } from "./theme";
import type { DetailTab, Project, PromotionMatrix, Task } from "./types";

export type OfficeViewMode = OfficeMode | "factory";

interface OfficeViewProps {
  projects: Project[];
  activeProjectId: string;
  activeProjectTasks: Task[];
  terminalTails: Record<string, TerminalTail>;
  runningTerminals: string[];
  taskSignals?: Record<string, TicketDeskSignals>;
  theme: ResolvedTheme;
  initialMode: OfficeViewMode;
  modeVersion?: number;
  showFactory?: boolean;
  onSelectProject: (projectId: string) => void;
  onOpenTicketTerminal: (taskId: string) => void;
  onOpenTaskTab?: (taskId: string, tab: DetailTab) => void;
  onPreviewScreens?: (taskId: string, title: string) => void;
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
  taskSignals,
  theme,
  initialMode,
  modeVersion = 0,
  showFactory = true,
  onSelectProject,
  onOpenTicketTerminal,
  onOpenTaskTab,
  onPreviewScreens,
}: OfficeViewProps) {
  const officeHostRef = useRef<HTMLDivElement>(null);
  const factoryHostRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<OfficeSceneController | null>(null);
  const factoryCtrlRef = useRef<FactorySceneController | null>(null);

  const [mode, setMode] = useState<OfficeViewMode>(initialMode);
  const [personaMode, setPersonaMode] = useState<PersonaStyleMode>(() => {
    try { return localStorage.getItem(PERSONA_MODE_KEY) === "humans" ? "humans" : "mixed"; } catch { return "mixed"; }
  });
  const [includeReserved, setIncludeReserved] = useState(true);
  const [showShipped, setShowShipped] = useState(false);
  const [showAllLinks, setShowAllLinks] = useState(false);
  const [allTasks, setAllTasks] = useState<Task[] | null>(null);
  const [matrix, setMatrix] = useState<PromotionMatrix | null>(null);
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [hover, setHover] = useState<HoverDeskInfo | null>(null);
  const [crateHover, setCrateHover] = useState<HoverCrateInfo | null>(null);
  const [webglError, setWebglError] = useState("");
  const prevThemeRef = useRef<ResolvedTheme>(theme);

  useEffect(() => { setMode(initialMode); }, [initialMode, modeVersion]);

  // Clear stale tooltips when switching sub-views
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

  // Load multi-repo PromotionMatrix when viewing Factory Production Lines (refresh every 30s).
  useEffect(() => {
    if (mode !== "factory" || !activeProjectId) return;
    let alive = true;
    const load = () => {
      setMatrixLoading(true);
      api.projectMatrix(activeProjectId)
        .then(m => { if (alive) { setMatrix(m); setMatrixLoading(false); } })
        .catch(() => { if (alive) setMatrixLoading(false); });
    };
    load();
    const timer = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(timer); };
  }, [mode, activeProjectId]);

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

  const factoryFloor = useMemo(
    () => (mode === "factory" ? buildFactoryFloor(matrix, activeProjectTasks, terminalTails, { showShipped }) : null),
    [mode, matrix, activeProjectTasks, terminalTails, showShipped],
  );

  const callbacksRef = useRef({ onSelectProject, onOpenTicketTerminal, onOpenTaskTab, onPreviewScreens });
  callbacksRef.current = { onSelectProject, onOpenTicketTerminal, onOpenTaskTab, onPreviewScreens };

  const handleBubbleClick = (desk: OfficeDesk) => {
    const n = desk.notification;
    if (n?.kind === "screens") {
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

  // Mount OfficeSceneController when in "floor" or "tower" mode
  const isOfficeCanvas = mode !== "factory";
  useEffect(() => {
    if (!isOfficeCanvas) return undefined;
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
        },
        theme,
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
  }, [isOfficeCanvas]);

  useEffect(() => {
    if (!isOfficeCanvas) return;
    const ctrl = ctrlRef.current;
    if (!ctrl) return;
    const themeChanged = prevThemeRef.current !== theme;
    prevThemeRef.current = theme;
    if (themeChanged) ctrl.setTheme(theme);
    ctrl.sync(floors, mode as OfficeMode, activeProjectId, false);
  }, [floors, mode, activeProjectId, theme, isOfficeCanvas]);

  const framedRef = useRef(false);
  useEffect(() => {
    if (!isOfficeCanvas || !ctrlRef.current || floors.length === 0) return;
    if (!framedRef.current) {
      framedRef.current = true;
      ctrlRef.current.resetCamera(floors, mode as OfficeMode, activeProjectId);
    }
  }, [floors, mode, activeProjectId, isOfficeCanvas]);
  useEffect(() => { if (!isOfficeCanvas) framedRef.current = false; }, [isOfficeCanvas]);

  // Mount FactorySceneController when in "factory" mode
  useEffect(() => {
    if (mode !== "factory") return undefined;
    const el = factoryHostRef.current;
    if (!el) return undefined;
    setWebglError("");
    try {
      const ctrl = new FactorySceneController(
        el,
        {
          onHoverCrate: info => setCrateHover(info),
          onClickCrate: crate => {
            if (callbacksRef.current.onOpenTaskTab) {
              callbacksRef.current.onOpenTaskTab(crate.taskId, crate.parity === "workbench" ? "terminal" : "git");
            } else {
              callbacksRef.current.onOpenTicketTerminal(crate.taskId);
            }
          },
        },
        theme,
      );
      factoryCtrlRef.current = ctrl;
      return () => {
        ctrl.dispose();
        factoryCtrlRef.current = null;
      };
    } catch (e: any) {
      setWebglError(String(e?.message || e || "Canvas unavailable"));
      return undefined;
    }
  }, [mode === "factory"]);

  useEffect(() => {
    if (mode !== "factory" || !factoryCtrlRef.current || !factoryFloor) return;
    factoryCtrlRef.current.setTheme(theme);
    factoryCtrlRef.current.setShowAllLinks(showAllLinks);
    factoryCtrlRef.current.sync(factoryFloor, false);
  }, [mode, factoryFloor, theme, showAllLinks]);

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
          {showFactory && (
            <button
              type="button"
              className={mode === "factory" ? "active" : ""}
              onClick={() => setMode("factory")}
              title="Multi-repo conveyor production lines: Local floor -> Cloud sky deck"
            >
              🏭 Factory lines
            </button>
          )}
          <button
            type="button"
            className={mode === "tower" ? "active" : ""}
            onClick={() => setMode("tower")}
          >
            HQ Building ({projects.length} floors)
          </button>
        </div>

        {mode === "factory" && factoryFloor ? (
          <>
            <span className="pill">{factoryFloor.counts.repos} repo line{factoryFloor.counts.repos === 1 ? "" : "s"}</span>
            <span className="pill">{factoryFloor.counts.tickets} ticket{factoryFloor.counts.tickets === 1 ? "" : "s"}</span>
            {factoryFloor.counts.splitTickets > 0 && (
              <span className="live-badge plan">{factoryFloor.counts.splitTickets} split across repos</span>
            )}
            {factoryFloor.counts.unpushed > 0 && (
              <span className="live-badge waiting">⬆ {factoryFloor.counts.unpushed} unpushed</span>
            )}
            {factoryFloor.counts.inCloud > 0 && (
              <span className="live-badge working">☁ {factoryFloor.counts.inCloud} in cloud</span>
            )}
            {matrixLoading && <span className="muted" style={{ fontSize: 11 }}>Scanning repos…</span>}
          </>
        ) : (
          <>
            <span className="pill">{totals.occupied} active agents</span>
            {totals.working > 0 && <span className="live-badge working">{totals.working} working</span>}
            {totals.waiting > 0 && <span className="live-badge waiting">{totals.waiting} need you</span>}
            {totals.plan > 0 && <span className="live-badge plan">{totals.plan} plan ready</span>}
            {totals.limit > 0 && <span className="live-badge limit">{totals.limit} at limit</span>}
          </>
        )}

        <span style={{ flex: 1 }} />

        {mode === "factory" ? (
          <>
            <label className="office-check">
              <input type="checkbox" checked={showAllLinks} onChange={e => setShowAllLinks(e.target.checked)} />
              Show split links
            </label>
            <label className="office-check">
              <input type="checkbox" checked={showShipped} onChange={e => setShowShipped(e.target.checked)} />
              Show shipped ({factoryFloor?.counts.shipped ?? 0})
            </label>
            <button
              type="button"
              className="ghost"
              style={{ padding: "3px 8px", fontSize: 11 }}
              onClick={() => factoryCtrlRef.current?.resetCamera()}
            >
              Reset camera
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="ghost"
              style={{ padding: "3px 8px", fontSize: 11 }}
              onClick={() => {
                const next: PersonaStyleMode = personaMode === "mixed" ? "humans" : "mixed";
                setPersonaMode(next);
                try { localStorage.setItem(PERSONA_MODE_KEY, next); } catch { /* ignore */ }
              }}
              title="Switch between task-adaptive characters (diverse humans, cats, foxes, owls, robots, ghosts, wizards) or diverse humans only"
            >
              {personaMode === "mixed" ? "🐱 Mixed cast" : "🧑‍💻 Humans only"}
            </button>
            <label className="office-check">
              <input type="checkbox" checked={includeReserved} onChange={e => setIncludeReserved(e.target.checked)} />
              In-Progress desks ({totals.reserved})
            </label>
            <button
              type="button"
              className="ghost"
              style={{ padding: "3px 8px", fontSize: 11 }}
              onClick={() => ctrlRef.current?.resetCamera(floors, mode as OfficeMode, activeProjectId)}
            >
              Reset camera
            </button>
          </>
        )}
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
        ) : mode === "factory" ? (
          <div ref={factoryHostRef} className="office-canvas-host" />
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

        {/* Live worker hover card (with clickable screenshot picture thumbnail!) */}
        {mode !== "factory" && hover && (
          <div
            className="office-tooltip office-tooltip-interactive"
            style={{
              left: Math.min((officeHostRef.current?.clientWidth || 800) - 295, Math.max(12, hover.x + 16)),
              top: Math.max(12, hover.y - 18),
            }}
          >
            <div className="office-tooltip-head">
              <span className="mono" style={{ fontWeight: 700 }}>{hover.desk.taskId}</span>
              <span className="pill" style={{ fontSize: 10, padding: "1px 6px" }}>{hover.floorLabel} · {hover.floorName}</span>
            </div>
            <div className="office-tooltip-title">{hover.desk.title}</div>
            <div className="office-tooltip-meta">
              <span className="office-avatar-dot" style={{ background: hover.desk.avatar.shirt }} />
              <span>{hover.desk.occupied ? `${hover.desk.persona.emoji} ${hover.desk.persona.label} (${hover.desk.harness || "Shell"})` : "Unassigned desk"}</span>
              <span>·</span>
              <span style={{ color: (hover.desk.notification?.color || hover.desk.activity.color || stateColorHex(hover.desk.state)), fontWeight: 600 }}>
                {hover.desk.notification ? hover.desk.notification.badge : (hover.desk.occupied ? hover.desk.activity.badge : stateDisplayLabel(hover.desk.state))}
              </span>
            </div>
            {hover.desk.occupied && (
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

        {/* Live Factory crate hover card (shows all repo parts of a split ticket!) */}
        {mode === "factory" && crateHover && (
          <div
            className="office-tooltip"
            style={{
              left: Math.min((factoryHostRef.current?.clientWidth || 800) - 295, Math.max(12, crateHover.x + 16)),
              top: Math.max(12, crateHover.y - 18),
            }}
          >
            <div className="office-tooltip-head">
              <span className="mono" style={{ fontWeight: 700, color: crateHover.crate.color }}>{crateHover.crate.taskId}</span>
              <span className="pill" style={{ fontSize: 10, padding: "1px 6px" }}>{crateHover.crate.repo}</span>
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
          {mode === "factory" ? (
            <>
              <span className="office-legend-item">🏭 Ground = Local branches</span>
              <span className="office-legend-item">☁ Sky Deck = Cloud (origin/* & prod)</span>
              <span className="office-legend-item" style={{ color: "#F59E0B" }}>⬆ Push needed</span>
              <span className="office-legend-item" style={{ color: "#22C55E" }}>✓ Synced</span>
              <span className="muted" style={{ marginLeft: 6 }}>Hover crate: highlight split repo parts · Click crate: open ticket</span>
            </>
          ) : (
            <>
              {Object.values(HARNESS_AVATARS).map(a => (
                <span key={a.key} className="office-legend-item">
                  <span className="office-avatar-dot" style={{ background: a.shirt }} />
                  {a.label}
                </span>
              ))}
              <span className="muted" style={{ marginLeft: 6 }}>
                Drag: pan · Wheel: zoom · Right-click worker: pet/wave · Click bubble: notification · Click desk: terminal{mode === "tower" ? " · Click floor: enter board" : ""}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
