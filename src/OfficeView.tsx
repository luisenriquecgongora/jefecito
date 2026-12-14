import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { HoverDeskInfo, OfficeSceneController } from "./officeScene";
import {
  buildFloor,
  buildOfficeTower,
  HARNESS_AVATARS,
  OfficeDesk,
  OfficeMode,
  stateColorHex,
  stateDisplayLabel,
} from "./officeState";
import type { TerminalTail } from "./terminalState";
import type { ResolvedTheme } from "./theme";
import type { Project, Task } from "./types";

interface OfficeViewProps {
  projects: Project[];
  activeProjectId: string;
  activeProjectTasks: Task[];
  terminalTails: Record<string, TerminalTail>;
  runningTerminals: string[];
  theme: ResolvedTheme;
  initialMode: OfficeMode;
  onSelectProject: (projectId: string) => void;
  onOpenTicketTerminal: (taskId: string) => void;
}

export default function OfficeView({
  projects,
  activeProjectId,
  activeProjectTasks,
  terminalTails,
  runningTerminals,
  theme,
  initialMode,
  onSelectProject,
  onOpenTicketTerminal,
}: OfficeViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<OfficeSceneController | null>(null);
  const [mode, setMode] = useState<OfficeMode>(initialMode);
  const [includeReserved, setIncludeReserved] = useState(true);
  const [allTasks, setAllTasks] = useState<Task[] | null>(null);
  const [hover, setHover] = useState<HoverDeskInfo | null>(null);
  const [webglError, setWebglError] = useState("");
  const prevThemeRef = useRef<ResolvedTheme>(theme);

  useEffect(() => { setMode(initialMode); }, [initialMode]);

  // Load tasks across every board when viewing the full HQ Tower building.
  useEffect(() => {
    if (mode !== "tower") return;
    let alive = true;
    api.listTasks()
      .then(list => { if (alive) setAllTasks(list); })
      .catch(() => {});
    return () => { alive = false; };
  }, [mode, projects.length, runningTerminals.length]);

  const tasksForScene = useMemo(() => {
    if (mode === "tower" && allTasks) return allTasks;
    return activeProjectTasks;
  }, [mode, allTasks, activeProjectTasks]);

  const floors = useMemo(() => {
    if (mode === "tower") {
      return buildOfficeTower(projects, tasksForScene, terminalTails, runningTerminals, includeReserved);
    }
    const idx = Math.max(0, projects.findIndex(p => p.id === activeProjectId));
    const proj = projects[idx];
    if (!proj) return [];
    return [buildFloor(proj, activeProjectTasks, terminalTails, runningTerminals, idx, includeReserved)];
  }, [mode, projects, activeProjectId, activeProjectTasks, tasksForScene, terminalTails, runningTerminals, includeReserved]);

  const activeFloor = useMemo(
    () => floors.find(f => f.projectId === activeProjectId) || floors[0] || null,
    [floors, activeProjectId],
  );

  const callbacksRef = useRef({ onSelectProject, onOpenTicketTerminal });
  callbacksRef.current = { onSelectProject, onOpenTicketTerminal };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    setWebglError("");
    try {
      const ctrl = new OfficeSceneController(
        el,
        {
          onHoverDesk: info => setHover(info),
          onClickDesk: (desk: OfficeDesk) => callbacksRef.current.onOpenTicketTerminal(desk.taskId),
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
      setWebglError(String(e?.message || e || "WebGL unavailable"));
      return undefined;
    }
  }, []);

  useEffect(() => {
    const ctrl = ctrlRef.current;
    if (!ctrl) return;
    const themeChanged = prevThemeRef.current !== theme;
    prevThemeRef.current = theme;
    if (themeChanged) ctrl.setTheme(theme);
    ctrl.sync(floors, mode, activeProjectId, false);
  }, [floors, mode, activeProjectId, theme]);

  // Initial camera framing once floors are ready
  const framedRef = useRef(false);
  useEffect(() => {
    if (!ctrlRef.current || floors.length === 0 || framedRef.current) return;
    framedRef.current = true;
    ctrlRef.current.resetCamera(floors, mode, activeProjectId);
  }, [floors, mode, activeProjectId]);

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
            onClick={() => { setMode("floor"); }}
          >
            This floor{activeFloor ? ` (${activeFloor.floorLabel})` : ""}
          </button>
          <button
            type="button"
            className={mode === "tower" ? "active" : ""}
            onClick={() => { setMode("tower"); }}
          >
            HQ Building ({projects.length} floors)
          </button>
        </div>

        <span className="pill">{totals.occupied} active agents</span>
        {totals.working > 0 && <span className="live-badge working">{totals.working} working</span>}
        {totals.waiting > 0 && <span className="live-badge waiting">{totals.waiting} need you</span>}
        {totals.plan > 0 && <span className="live-badge plan">{totals.plan} plan ready</span>}
        {totals.limit > 0 && <span className="live-badge limit">{totals.limit} at limit</span>}

        <span style={{ flex: 1 }} />

        <label className="office-check">
          <input type="checkbox" checked={includeReserved} onChange={e => setIncludeReserved(e.target.checked)} />
          In-Progress desks ({totals.reserved})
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
            <div className="muted" style={{ marginBottom: 10 }}>Canvas unavailable ({webglError}). Showing floor directory:</div>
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
          <div ref={hostRef} className="office-canvas-host" />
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
                  onClick={() => {
                    if (mode === "tower") {
                      ctrlRef.current?.focusFloor(f.floorIndex);
                    } else {
                      onSelectProject(f.projectId);
                    }
                  }}
                  onDoubleClick={() => {
                    onSelectProject(f.projectId);
                    setMode("floor");
                  }}
                  title={mode === "tower" ? "Click to focus floor · Double-click to enter board" : `Switch to ${f.name}`}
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

        {/* Live hover preview card */}
        {hover && (
          <div
            className="office-tooltip"
            style={{
              left: Math.min((hostRef.current?.clientWidth || 800) - 290, Math.max(12, hover.x + 16)),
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
              <span>{hover.desk.occupied ? (hover.desk.harness || "Shell") : "Unassigned desk"}</span>
              <span>·</span>
              <span style={{ color: hover.desk.activity.color || stateColorHex(hover.desk.state), fontWeight: 600 }}>
                {hover.desk.occupied ? hover.desk.activity.badge : stateDisplayLabel(hover.desk.state)}
              </span>
            </div>
            {hover.desk.activity.detail && (
              <div className="mono muted" style={{ fontSize: 10, marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {hover.desk.activity.detail}
              </div>
            )}
            {hover.desk.lines.length > 0 && (
              <pre className="office-tooltip-term">{hover.desk.lines.slice(-3).join("\n")}</pre>
            )}
            <div className="muted" style={{ fontSize: 10, marginTop: 4 }}>Click desk to open terminal</div>
          </div>
        )}

        {/* Compact avatar legend & controls hint */}
        <div className="office-legend">
          {Object.values(HARNESS_AVATARS).map(a => (
            <span key={a.key} className="office-legend-item">
              <span className="office-avatar-dot" style={{ background: a.shirt }} />
              {a.label}
            </span>
          ))}
          <span className="muted" style={{ marginLeft: 6 }}>
            Drag: pan · Wheel: zoom · Click desk: terminal{mode === "tower" ? " · Click floor: enter board" : ""}
          </span>
        </div>
      </div>
    </div>
  );
}
