import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, PlanSaveMode } from "./api";
import { BoardStats, CopyMode, DetailTab, GitCommit, PlanComment, PRIORITIES, Priority, PriorityBoardData, Project, ProjectStatus, Task, TaskApproval, TaskEvent, TaskPlan } from "./types";
import { PriorityBoardPanel } from "./PriorityBoardPanel";
import { parseFocusCap, PRIORITY_DOCK_OPEN_KEY, PRIORITY_FOCUS_CAP_KEY, type FocusCap } from "./priorityBoard";
import CalendarView from "./CalendarView";
import { parseWorkspaceView, WORKSPACE_VIEW_KEY, type WorkspaceView } from "./calendarState";
import { TicketTracePanel } from "./TicketTracePanel";
import { TabStrip } from "./TabStrip";
import { escLeavesFullView, tabRenameTarget } from "./tabStripState";
import { CardThumb } from "./CardThumb";
import { CardMenu, MergeDialog } from "./CardMenu";
import { ActivityItem, ageLabel, daysSince, feedTab, isStuck, isUnread, loadFeedSeen, prChip, PullRequest, saveFeedSeen } from "./cardSignals";
import { UpdatesFeed } from "./UpdatesFeed";
import { canArchiveAll, defaultKeep, menuTargets, rangeSelected, toggleSelected } from "./multiSelect";
import { ScreenPreview } from "./ScreenPreviewModal";
import { CARD_SCREENS_CHOICES, CardScreensMode, cardThumbIds, loadCardScreens, saveCardScreens } from "./screenThumbs";
import { DEFAULT_PANEL_WIDTH, PANEL_HEIGHT_KEY, PANEL_WIDTH_KEY, STACKED_MAX_WIDTH, clampPanelHeight, clampPanelWidth, heightFromPointer, parseSavedHeight, parseSavedWidth, widthFromPointer } from "./panelWidth";
import { DEFAULT_RAIL_WIDTH, RAIL_WIDTH_KEY, parseSavedRailWidth, railWidthFromPointer } from "./railWidth";
import { clampDockWidth, DEFAULT_DOCK_WIDTH, DOCK_WIDTH_KEY, dockWidthFromKey, dockWidthFromPointer, parseSavedDockWidth } from "./priorityDockWidth";
import { PriorityBadge } from "./PriorityBadge";
import { PRIORITY_LABELS } from "./priority";
import { TerminalPanel } from "./TerminalPanel";
import { rememberTab, tabForTicket } from "./detailTabMemory";
import { isEditingField, LIVE_REFRESH_MS, liveRefreshAction } from "./liveRefresh";
import { BOARD_FEATURES, BOARD_PRESETS, BoardFeature, featureEnabled, findPreset, presetSummary, visibleDetailTabs } from "./boardPresets";
import { visibleSubtasks } from "./cardClamp";
import { closeAction } from "./closeTicket";
import { APP_MODE_KEY, APP_MODES, AppMode, MODE_CHOICES, modeCopy, needsModeChoice, parseAppMode, showsDevChrome, suggestedMode, withAppMode } from "./appMode";
import { attentionSummary, filterByLiveState, HARNESS_LAUNCHERS, hiddenLiveIds, liveStatus, terminalsToStop, presetPrompt, PREVIEW_LINE_CHOICES, rememberHarness, sameTails, TerminalState, TerminalTail, withRunning } from "./terminalState";
import { ScreensPanel } from "./ScreensPanel";
// The drawing board pulls in Excalidraw (~1 MB); load it only when a Board tab opens.
const BoardPanel = lazy(() => {
  (window as any).EXCALIDRAW_ASSET_PATH = `${window.location.origin}/excalidraw/`;
  return import("./BoardPanel");
});
// The 3D voxel agent office pulls in Three.js; load it only when Office / HQ 3D opens.
const OfficeView = lazy(() => import("./OfficeView"));
import { GraphMode, GraphView } from "./GraphView";
import { EpicPanel } from "./EpicPanel";
import { StepsPanel } from "./StepsPanel";
import { ColumnPanel } from "./ColumnPanel";
import { ResearchPanel } from "./ResearchPanel";
import { TrashPanel } from "./TrashPanel";
import { SHOW_UNDERGROUND_KEY, shownProjects, undergroundCount } from "./underground";
import { stepChip } from "./stepsState";

import { planIsStale, planSaveBlocked } from "./planGuard";
import { InboxView } from "./InboxView";
import { EpicsView } from "./EpicsView";
import { progress as epicProgress, projectMovePlan } from "./epics";
import {
  BoardGroupBy,
  EpicFilterValue,
  NavScope,
  TaskLayout,
  buildEpicSummaries,
  buildEpicSwimlanes,
  buildInboxItems,
  computeRailCounts,
  liveWorkersOnBoard,
  filterTasksByEpic,
  filterTasksForScope,
  isArchivedTask,
  isTerminalStatus,
  nowBoardStatuses,
} from "./viewState";
import { archiveAction, archivableIds, archivePrompt, collapseFinishedColumn, DONE_COLUMN_LIMIT, newestFinishedFirst } from "./doneColumn";
import { renderMarkdown } from "./markdown";
import { PlanHistory } from "./PlanHistory";
import { PlanMarkdown } from "./PlanMarkdown";
import { PlanFullscreenModal } from "./PlanFullscreenModal";
import { formatPlanCommentsPrompt, formatTerminalReviewLine, openPlanComments } from "./planComments";
import { RestoreTerminalsDialog } from "./RestoreTerminalsDialog";
import { AiUsagePanel } from "./AiUsagePanel";
import { parseUsageScope, SessionUsage, summarizeUsage, USAGE_SCOPE_KEY, UsageScope } from "./aiUsage";
import { byIdMap, CARD_KINDS, CardKind, filterByKind, filterTopLevel, loadShowKinds, loadTopLevelOnly, parentLabel, saveShowKinds, saveTopLevelOnly, SHOW_ALL, ShowKinds, subtasksOf } from "./cardFilter";
import { applyCardMove, computeColumnOrder, dropSide } from "./cardOrder";
import { cardChips, chipForTab, ensureBaseline, markSeen, readSeen } from "./ticketChips";
import { buildLatestUpdates, COPY_MODE_INFO, copyModeTooltip, formatRelativeTime, formatTaskCopyText, isCommitLinkedToTask } from "./ticketUpdates";
import { ColumnMigrationItem, computeColumnMigrations, moveWorkflowStatus, normalizeWorkflowStatuses } from "./workflowMigration";
import { addPendingImage, buildNewTaskInput, defaultNewTaskParent, EMPTY_STORED_DRAFT, hasDraftText, imageFiles, NEW_TASK_CREATE_MORE_KEY, NEW_TASK_DRAFT_KEY, parseStoredDraft, PendingImage } from "./newTask";
import { applyTheme, cycleThemePreference, DAY_PHASE_INFO, parseThemePreference, resolveDayPhaseForPref, resolveTheme, THEME_KEY, THEME_OPTIONS, ThemePreference } from "./theme";
import { detectSoundEvents, parseSoundSettings, playSound, SOUND_EVENT_META, SOUND_MODE_OPTIONS, SOUND_SETTINGS_KEY, SoundMode, SoundSettings, SoundSnapshot } from "./soundFx";
import { ExplainPopover } from "./ExplainPopover";

function modeLabel(m: AppMode): string {
  return APP_MODES.find(x => x.key === m)?.label || m;
}
function readLocal(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeLocal(key: string, value: string | null) {
  try { if (value === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
import {
  BulkColumnMapping,
  BulkDraftTicket,
  BulkInputFormat,
  DetectedBulkFormat,
  createEmptyBulkDraft,
  evaluateBulkDrafts,
  parseBulkTickets,
} from "./bulkImport";

const WORKFLOW_PRESETS: Record<string, { label: string; devBranch: string; protectedBranches: string; policy: string }> = {
  auto_dev_confirm_prod: {
    label: "Auto → dev, Confirm → master/prod",
    devBranch: "dev",
    protectedBranches: "main,master,prod",
    policy: [
      "- Take full autonomy from planning and implementation through tests and merging into `dev`.",
      "- Run project verification/tests before merging into `dev`; fix failures autonomously.",
      "- HARD STOP: Never merge or push directly to `main`, `master`, or `prod`. Request human confirmation in Jefecito (`jefecito gate request`) and wait for explicit approval before promoting to production.",
    ].join("\n"),
  },
  full_review: {
    label: "Confirm every shared merge",
    devBranch: "",
    protectedBranches: "dev,main,master,prod",
    policy: [
      "- Implement and verify changes on an isolated feature branch (`feat/<ticket-id>-<slug>`).",
      "- HARD STOP: Require explicit human confirmation before merging into any shared branch (`dev`, `main`, `master`, or `prod`).",
    ].join("\n"),
  },
  fast_prototype: {
    label: "Fast solo (gate prod only)",
    devBranch: "dev",
    protectedBranches: "prod,production",
    policy: [
      "- Move fast autonomously across feature branches and `dev`.",
      "- HARD STOP: Ask for confirmation before destructive commands (force-push, DB drops, file purges) or pushing to `prod`/`production`.",
    ].join("\n"),
  },
};

const emptyStats: BoardStats = { total:0, byStatus:{} };
const DEFAULT_STATUSES: ProjectStatus[] = [
  {key:"backlog",label:"Backlog",color:"#9AA3AD",description:"Untriaged work.",position:0,isDone:false,isCancelled:false,wipLimit:0},
  {key:"ready",label:"To Do",color:"#2F5DA9",description:"To do - ready to be picked up.",position:1,isDone:false,isCancelled:false,wipLimit:0},
  {key:"in_progress",label:"In Progress",color:"#C2410C",description:"Actively being worked on.",position:2,isDone:false,isCancelled:false,wipLimit:0},
  {key:"blocked",label:"Blocked",color:"#B42318",description:"Blocked; needs unblock.",position:3,isDone:false,isCancelled:false,wipLimit:0},
  {key:"review",label:"Review",color:"#805AD5",description:"Waiting for review/verification.",position:4,isDone:false,isCancelled:false,wipLimit:0},
  {key:"done",label:"Done",color:"#2F7A4F",description:"Completed.",position:5,isDone:true,isCancelled:false,wipLimit:0},
  {key:"cancelled",label:"Cancelled",color:"#8B949E",description:"Cancelled/won't do.",position:6,isDone:false,isCancelled:true,wipLimit:0},
];

function fmtDate(iso?: string | null) {
  if (!iso) return "-";
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month:"short", day:"2-digit", hour:"2-digit", minute:"2-digit" });
}
function relRepo(p: string) { if (!p) return "no-repo"; const parts = p.replace(/\\/g,"/").split("/").filter(Boolean); return parts.slice(-2).join("/") || p; }
function statusMap(statuses: ProjectStatus[]) { const m: Record<string, ProjectStatus> = {}; for (const st of statuses) m[st.key]=st; return m; }

export default function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [allProjectTasks, setAllProjectTasks] = useState<Task[]>([]);
  const [stats, setStats] = useState<BoardStats>(emptyStats);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("");
  const [showTrash, setShowTrash] = useState(false);
  const [showResearch, setShowResearch] = useState(false);
  /** Board column whose panel (tickets, gates, column terminal) shows when no ticket is open. */
  const [columnPanelKey, setColumnPanelKey] = useState<string | null>(null);
  const [showUnderground, setShowUnderground] = useState(() => readLocal(SHOW_UNDERGROUND_KEY) === "1");
  useEffect(() => { writeLocal(SHOW_UNDERGROUND_KEY, showUnderground ? "1" : null); }, [showUnderground]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [scope, setScope] = useState<NavScope>("tasks");
  const [layout, setLayout] = useState<TaskLayout>("board");
  const [officeStartMode, setOfficeStartMode] = useState<"floor" | "factory" | "tower">("floor");
  const [officeModeVersion, setOfficeModeVersion] = useState(0);
  const [groupBy, setGroupBy] = useState<BoardGroupBy>("none");
  const [epicFilter, setEpicFilter] = useState<EpicFilterValue>("all");
  /** Which kinds of ticket the board shows (epics, tasks, subtasks), saved per board. */
  const [showKinds, setShowKinds] = useState<ShowKinds>(SHOW_ALL);
  /** "Top level only": epics and standalone tasks, nothing that has a parent (per board). */
  const [topLevelOnly, setTopLevelOnly] = useState(false);
  // Screenshot thumbnails on cards (screenThumbs.ts), per board on this device.
  const [cardScreens, setCardScreens] = useState<CardScreensMode>("compare");
  // Several cards selected with Ctrl/⌘-click or Shift-click (multiSelect.ts); right-click acts on all of them.
  const [multiIds, setMultiIds] = useState<string[]>([]);
  const [multiAnchor, setMultiAnchor] = useState<string | null>(null);
  const [cardMenu, setCardMenu] = useState<{ x: number; y: number; ids: string[] } | null>(null);
  const [mergeIds, setMergeIds] = useState<string[] | null>(null);
  useEffect(() => {
    if (!multiIds.length) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "Escape" || cardMenu || mergeIds || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable || t.closest?.(".terminal-host, .board-canvas")))) return;
      setMultiIds([]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [multiIds.length, cardMenu, mergeIds]);
  // Clicking a card thumbnail shows the ticket's screenshots large, over the board.
  const [previewTask, setPreviewTask] = useState<{ id: string; title: string } | null>(null);
  /** Cards whose subtask list is open while subtasks are hidden from the board. */
  const [openSubtasks, setOpenSubtasks] = useState<Set<string>>(new Set());
  const [graphInitialMode, setGraphInitialMode] = useState<GraphMode>("flight");
  const [graphModeVersion, setGraphModeVersion] = useState(0);
  const [collapsedLanes, setCollapsedLanes] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState("");
  const [repoFilter, setRepoFilter] = useState("all");
  const [dbPath, setDbPath] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQ, setPaletteQ] = useState("");
  const [err, setErr] = useState("");
  const [storedDraft] = useState(() => parseStoredDraft(readLocal(NEW_TASK_DRAFT_KEY)));
  const [newTitle, setNewTitle] = useState(storedDraft.title);
  const [newPriority, setNewPriority] = useState<Priority>("normal");
  const [newStatus, setNewStatus] = useState<string>("ready");
  const [newParentId, setNewParentId] = useState("");
  const [newRepo, setNewRepo] = useState("");
  const [newPreferredHarness, setNewPreferredHarness] = useState("");
  const [newPreferredModel, setNewPreferredModel] = useState("");
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [emilianoModels, setEmilianoModels] = useState<Array<{ name: string; size: string; source: string }>>([]);
  const [pullModelDraft, setPullModelDraft] = useState("");
  const [pullingModel, setPullingModel] = useState(false);
  const [explainModel, setExplainModel] = useState<string>(() => readLocal("jefecito.explainModel") || "");
  const [explainReq, setExplainReq] = useState<{ selection: string; context: string; taskTitle: string } | null>(null);
  const [explainCtxMenu, setExplainCtxMenu] = useState<{ x: number; y: number; selection: string; context: string; taskTitle: string } | null>(null);
  const [soundSettings, setSoundSettings] = useState<SoundSettings>(() => parseSoundSettings(readLocal(SOUND_SETTINGS_KEY)));
  const prevSoundSnapRef = useRef<SoundSnapshot | null>(null);
  const [newDescription, setNewDescription] = useState(storedDraft.description);
  const [newAcceptance, setNewAcceptance] = useState(storedDraft.acceptance);
  // Images for the new ticket: kept in memory only (not in the stored draft) and saved to its Screens tab on create.
  const [newImages, setNewImages] = useState<PendingImage[]>([]);
  const [newImageError, setNewImageError] = useState("");
  const newImageInput = useRef<HTMLInputElement>(null);
  const [showNewAcceptance, setShowNewAcceptance] = useState(Boolean(storedDraft.acceptance.trim()));
  const [createMore, setCreateMore] = useState(() => readLocal(NEW_TASK_CREATE_MORE_KEY) === "1");
  const [showWorkflow, setShowWorkflow] = useState(false);
  const [workflowDraft, setWorkflowDraft] = useState<ProjectStatus[]>(DEFAULT_STATUSES.map(s=>({...s,description:(s as any).description||""})));
  const [copyColumnsFromId, setCopyColumnsFromId] = useState<string>("");
  const [copyColumnsNotice, setCopyColumnsNotice] = useState<string>("");
  const [workflowCopiedFromName, setWorkflowCopiedFromName] = useState<string>("");
  const [pendingMigration, setPendingMigration] = useState<{
    projectId: string;
    projectName: string;
    copiedFromName?: string;
    nextStatuses: ProjectStatus[];
    items: ColumnMigrationItem[];
    mapping: Record<string, string>;
  } | null>(null);
  const [gitHistory, setGitHistory] = useState<GitCommit[]>([]);
  const [priorityBoard, setPriorityBoard] = useState<PriorityBoardData>({ goals: [], items: [] });
  const [globalTasks, setGlobalTasks] = useState<Task[]>([]);
  const [priorityDockOpen, setPriorityDockOpen] = useState<boolean>(() => {
    const saved = readLocal(PRIORITY_DOCK_OPEN_KEY);
    if (saved === "1") return true;
    if (saved === "0") return false;
    return typeof window !== "undefined" ? window.innerWidth >= 1280 : true;
  });
  const [priorityFocusCap, setPriorityFocusCap] = useState<FocusCap>(() => parseFocusCap(readLocal(PRIORITY_FOCUS_CAP_KEY)));
  // The Priority Board's left edge can be dragged (priorityDockWidth.ts); remembered per device.
  const [dockWidth, setDockWidth] = useState(() => parseSavedDockWidth(readLocal(DOCK_WIDTH_KEY), window.innerWidth));
  const [resizingDock, setResizingDock] = useState(false);
  useEffect(() => { writeLocal(DOCK_WIDTH_KEY, String(dockWidth)); }, [dockWidth]);
  useEffect(() => {
    const fit = () => setDockWidth(w => clampDockWidth(w, window.innerWidth));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  const startDockResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setResizingDock(true);
    document.body.style.cursor = "col-resize";
    const move = (ev: PointerEvent) => setDockWidth(dockWidthFromPointer(ev.clientX, window.innerWidth));
    const up = () => {
      setResizingDock(false);
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // Boards (board + Priority Board) or the program calendar; the board stays mounted underneath so terminals keep running.
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>(() => parseWorkspaceView(readLocal(WORKSPACE_VIEW_KEY)));
  useEffect(() => { writeLocal(WORKSPACE_VIEW_KEY, workspaceView); }, [workspaceView]);
  const refreshPriorityBoard = useCallback(async () => {
    try {
      const [pb, all] = await Promise.all([api.getPriorityBoard(), api.listTasks()]);
      setPriorityBoard(pb);
      setGlobalTasks(all);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    writeLocal(PRIORITY_DOCK_OPEN_KEY, priorityDockOpen ? "1" : "0");
  }, [priorityDockOpen]);
  useEffect(() => {
    writeLocal(PRIORITY_FOCUS_CAP_KEY, String(priorityFocusCap));
  }, [priorityFocusCap]);
  useEffect(() => {
    void refreshPriorityBoard();
  }, [refreshPriorityBoard]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "p" || e.key === "P")) {
        e.preventDefault();
        setPriorityDockOpen(v => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const pinnedTaskIds = useMemo(
    () => new Set(priorityBoard.items.map(i => i.taskId).filter((id): id is string => Boolean(id))),
    [priorityBoard.items],
  );
  const activePriorityCount = useMemo(
    () => priorityBoard.items.filter(i => !i.completed).length,
    [priorityBoard.items],
  );
  const togglePinTicket = async (task: Task) => {
    const existing = priorityBoard.items.find(i => i.taskId === task.id);
    if (existing) {
      await api.deletePriorityItem(existing.id);
      showToast(`Unpinned ${task.id} from Priority Board`);
    } else {
      await api.addPriorityItem({ kind: "ticket", taskId: task.id, title: task.title, toTop: false });
      setPriorityDockOpen(true);
      showToast(`Pinned ${task.id} to Priority Board`);
    }
    await refreshPriorityBoard();
  };

  const [themePref, setThemePref] = useState<ThemePreference>(() => parseThemePreference(readLocal(THEME_KEY)));
  const [systemDark, setSystemDark] = useState(() => typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const [clockTick, setClockTick] = useState(() => Date.now());
  useEffect(() => {
    if (themePref !== "live") return;
    setClockTick(Date.now());
    const id = setInterval(() => setClockTick(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [themePref]);
  const liveNow = useMemo(() => new Date(clockTick), [clockTick]);
  const livePhase = resolveDayPhaseForPref(themePref, liveNow);
  const resolvedTheme = resolveTheme(themePref, systemDark, liveNow);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSystemDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    writeLocal(THEME_KEY, themePref);
    applyTheme(resolvedTheme, document, livePhase);
  }, [themePref, resolvedTheme, livePhase]);
  const [showHistoryDetail, setShowHistoryDetail] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>("details");
  // Each ticket opens on the tab last chosen on it (Details if none), not on whatever the previous ticket showed.
  const chooseTab = (tab: DetailTab, taskId: string | null = selectedId) => {
    if (taskId) rememberTab(localStorage, taskId, tab);
    setDetailTab(tab);
  };
  useEffect(() => { if (selectedId) setDetailTab(tabForTicket(localStorage, selectedId, visibleDetailTabs(boardView))); }, [selectedId]); // eslint-disable-line
  const [detailFull, setDetailFull] = useState(false); // ticket panel fills the window
  const [panelWidth, setPanelWidth] = useState(() => parseSavedWidth(localStorage.getItem(PANEL_WIDTH_KEY), window.innerWidth, parseSavedRailWidth(localStorage.getItem(RAIL_WIDTH_KEY))));
  // Narrow windows stack the panel under the board (styles.css); there its height is dragged instead.
  // null = the default 40% of the layout.
  const [panelHeight, setPanelHeight] = useState<number | null>(() => {
    const raw = localStorage.getItem(PANEL_HEIGHT_KEY);
    return raw ? parseSavedHeight(raw, window.innerHeight) : null;
  });
  const stackedQuery = `(max-width: ${STACKED_MAX_WIDTH}px)`;
  const [panelStacked, setPanelStacked] = useState(() => window.matchMedia(stackedQuery).matches);
  useEffect(() => {
    const mq = window.matchMedia(stackedQuery);
    const onChange = () => setPanelStacked(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [stackedQuery]);
  const [resizingPanel, setResizingPanel] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  useEffect(() => { localStorage.setItem(PANEL_WIDTH_KEY, String(panelWidth)); }, [panelWidth]);
  useEffect(() => {
    if (panelHeight === null) localStorage.removeItem(PANEL_HEIGHT_KEY);
    else localStorage.setItem(PANEL_HEIGHT_KEY, String(panelHeight));
  }, [panelHeight]);
  const startPanelResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = layoutRef.current?.getBoundingClientRect();
    const right = box?.right ?? window.innerWidth;
    const bottom = box?.bottom ?? window.innerHeight;
    const height = box?.height ?? window.innerHeight;
    e.preventDefault();
    setResizingPanel(true);
    const move = panelStacked
      ? (ev: PointerEvent) => setPanelHeight(heightFromPointer(ev.clientY, bottom, height))
      : (ev: PointerEvent) => setPanelWidth(widthFromPointer(ev.clientX, right, window.innerWidth, sideWidth));
    const up = () => { setResizingPanel(false); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // The left rail can be dragged wider or narrower too (railWidth.ts); remembered per device.
  const [railWidth, setRailWidth] = useState(() => parseSavedRailWidth(localStorage.getItem(RAIL_WIDTH_KEY)));
  const [resizingRail, setResizingRail] = useState(false);
  /** Width the ticket panel must leave for the rail and, when open, the Priority Board. */
  const sideWidth = railWidth + (priorityDockOpen ? dockWidth : 0);
  useEffect(() => { localStorage.setItem(RAIL_WIDTH_KEY, String(railWidth)); }, [railWidth]);
  // Keep the panel inside the window when the window or the rail changes size.
  useEffect(() => {
    const fit = () => {
      setPanelWidth(w => clampPanelWidth(w, window.innerWidth, sideWidth));
      const h = layoutRef.current?.getBoundingClientRect().height;
      if (h) setPanelHeight(v => v === null ? null : clampPanelHeight(v, h));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [sideWidth]);
  const startRailResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const left = layoutRef.current?.getBoundingClientRect().left ?? 0;
    e.preventDefault();
    setResizingRail(true);
    const move = (ev: PointerEvent) => setRailWidth(railWidthFromPointer(ev.clientX, left));
    const up = () => { setResizingRail(false); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const [runningTerminals, setRunningTerminals] = useState<string[]>([]);
  /** Closing or archiving tickets in the app also stops their terminals (terminalsToStop). Returns how many. */
  async function stopTerminalsOf(ids: string[]): Promise<number> {
    const stop = terminalsToStop(ids, terminalTails, runningTerminals);
    await Promise.all(stop.map(id => api.terminalClose(id).catch(() => false)));
    return stop.length;
  }
  const [terminalTails, setTerminalTails] = useState<Record<string, TerminalTail>>({});
  /** Board header live chip the person clicked: show only tickets whose terminal is in this state. */
  const [liveFilter, setLiveFilter] = useState<TerminalState | null>(null);
  /** Header "N stuck" chip clicked: show only stuck tickets (cardSignals.isStuck). */
  const [stuckFilter, setStuckFilter] = useState(false);
  // A clock for ages on cards, ticking once a minute.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNowTick(Date.now()), 60_000); return () => clearInterval(t); }, []);
  /** The startup question about terminals that outlived the last Jefecito; asked once per launch. */
  const [restoreOpen, setRestoreOpen] = useState(true);
  const [screenCount, setScreenCount] = useState(0);
  const [plan, setPlan] = useState<TaskPlan | null>(null);
  const [planComments, setPlanComments] = useState<PlanComment[]>([]);
  const [planDraft, setPlanDraft] = useState<string | null>(null); // null = viewing, string = editing
  const [planReason, setPlanReason] = useState("");
  const [planMode, setPlanMode] = useState<PlanSaveMode>("auto");
  const [planSaving, setPlanSaving] = useState(false);
  const [planFull, setPlanFull] = useState(false); // full-window reading view of the plan
  useEffect(() => { if (!selectedId) setDetailFull(false); }, [selectedId]);
  useEffect(() => {
    if (!detailFull) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      const ok = escLeavesFullView({
        inTerminal: !!t?.closest?.(".terminal-host, .board-canvas"),
        inEditable: !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable),
        overlayOpen: planFull || !!document.querySelector(".screens-viewer, .terminal-panel.expanded, .board-panel.expanded"),
      });
      if (ok) setDetailFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detailFull, planFull]);
  const selectedIdRef = useRef<string | null>(null); // drops plan responses for a ticket no longer selected
  const planHtml = useMemo(() => (plan?.content.trim() ? renderMarkdown(plan.content) : ""), [plan]);
  const [updatesFilter, setUpdatesFilter] = useState<"all"|"note"|"status"|"commit"|"gate">("all");
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [showProjectPaths, setShowProjectPaths] = useState(false);
  const [showRenameProject, setShowRenameProject] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [showNewTask, setShowNewTask] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [projectPrefix, setProjectPrefix] = useState("");
  const [projectPaths, setProjectPaths] = useState("");
  const [newBoardPreset, setNewBoardPreset] = useState("ecosystem");
  const [presetNotice, setPresetNotice] = useState("");
  /** The preset picker opened from board settings, so the column list keeps the settings window to itself. */
  const [showPresetPicker, setShowPresetPicker] = useState(false);
  const [newPathInput, setNewPathInput] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [copyMode, setCopyMode] = useState<CopyMode>("prompt");
  const [showCopyPreview, setShowCopyPreview] = useState(false); // prompt text is long: shown on request
  const [noteDraft, setNoteDraft] = useState("");
  const activeDragRef = useRef<{ type: "task" | "tab" | "col" | null; id: string | null }>({ type: null, id: null });
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragCol, setDragCol] = useState<string | null>(null);
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dragOverTab, setDragOverTab] = useState<{ id: string; side: "left" | "right" } | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  /** Card a task is hovering over while dragging: an insertion line is drawn on that edge. */
  const [dragOverCard, setDragOverCard] = useState<{ id: string; side: "before" | "after" } | null>(null);
  /** Finished columns the person expanded with "Show all" (collapsed by default). */
  const [expandedDoneCols, setExpandedDoneCols] = useState<Record<string, boolean>>({});
  const [dragWorkflowRow, setDragWorkflowRow] = useState<number | null>(null);
  const [dragOverWorkflowRow, setDragOverWorkflowRow] = useState<{ index: number; side: "above" | "below" } | null>(null);
  const [editingCol, setEditingCol] = useState<string | null>(null);
  const [editingColValue, setEditingColValue] = useState("");
  const [tabContextMenu, setTabContextMenu] = useState<{ x: number; y: number; projectId: string } | null>(null);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [tabNameDraft, setTabNameDraft] = useState("");
  const tabRenameCancelled = useRef(false);
  const [showProjectConfig, setShowProjectConfig] = useState(false);
  const [configProjectId, setConfigProjectId] = useState<string>("");
  const [configProjectName, setConfigProjectName] = useState<string>("");
  const [configProjectPrefix, setConfigProjectPrefix] = useState<string>("JEF");
  const [configProjectPrimary, setConfigProjectPrimary] = useState<string>("");
  const [configProjectPaths, setConfigProjectPaths] = useState<string[]>([]);
  const [configNewPath, setConfigNewPath] = useState<string>("");
  const [configWorkflowMode, setConfigWorkflowMode] = useState<string>("custom");
  const [configDevBranch, setConfigDevBranch] = useState<string>("dev");
  const [configProtectedBranches, setConfigProtectedBranches] = useState<string>("main,master,prod");
  const [configWorkflowPolicy, setConfigWorkflowPolicy] = useState<string>("");
  const [exportWorkflowMsg, setExportWorkflowMsg] = useState<string>("");
  const [approvals, setApprovals] = useState<TaskApproval[]>([]);
  const [decisionNote, setDecisionNote] = useState<string>("");
  const [showRequestGate, setShowRequestGate] = useState<boolean>(false);
  const [gateBranchDraft, setGateBranchDraft] = useState<string>("master");
  const [gateSummaryDraft, setGateSummaryDraft] = useState<string>("");
  const [toastMsg, setToastMsg] = useState<string>("");
  const [lastBulkUndo, setLastBulkUndo] = useState<{ ids: string[]; count: number } | null>(null);
  const [showBulkAdd, setShowBulkAdd] = useState(false);
  const [bulkRawText, setBulkRawText] = useState("");
  const [bulkFormat, setBulkFormat] = useState<BulkInputFormat>("auto");
  const [bulkDetectedFormat, setBulkDetectedFormat] = useState<DetectedBulkFormat>("list");
  const [bulkMappedColumns, setBulkMappedColumns] = useState<BulkColumnMapping[] | undefined>(undefined);
  const [bulkParseError, setBulkParseError] = useState("");
  const [bulkDrafts, setBulkDrafts] = useState<BulkDraftTicket[]>([]);
  const [bulkExistingTasks, setBulkExistingTasks] = useState<Task[]>([]);
  const [bulkDefaultStatus, setBulkDefaultStatus] = useState("ready");
  const [bulkDefaultPriority, setBulkDefaultPriority] = useState<Priority>("normal");
  const [bulkDefaultRepo, setBulkDefaultRepo] = useState("");
  const [bulkSkipDuplicates, setBulkSkipDuplicates] = useState(true);
  const [bulkExpandedRowId, setBulkExpandedRowId] = useState<string | null>(null);
  const [bulkDragOver, setBulkDragOver] = useState(false);
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const bulkFileInputRef = useRef<HTMLInputElement | null>(null);

  function showToast(msg: string, clearUndo = true) {
    if (clearUndo) setLastBulkUndo(null);
    setToastMsg(msg);
    setTimeout(() => setToastMsg(cur => (cur === msg ? "" : cur)), clearUndo ? 2800 : 8000);
  }

  function sanitizePrefix(raw: string) {
    return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  }

  function suggestPrefixFromName(name: string) {
    const clean = name.toUpperCase().replace(/[^A-Z0-9]/g, "");
    return clean.slice(0, 3) || "JEF";
  }

  function openProjectConfig(pid: string) {
    const p = projects.find(x => x.id === pid);
    if (!p) return;
    setConfigProjectId(pid);
    setConfigProjectName(p.name);
    setConfigProjectPrefix(p.ticketPrefix || "JEF");
    setConfigProjectPrimary(p.primaryPath || (p.paths[0] || ""));
    setConfigProjectPaths([...p.paths]);
    setConfigNewPath("");
    setConfigWorkflowMode(p.workflowMode || "custom");
    setConfigDevBranch(p.devBranch ?? "dev");
    setConfigProtectedBranches(p.protectedBranches ?? "main,master,prod");
    setConfigWorkflowPolicy(p.workflowPolicy || "");
    setExportWorkflowMsg("");
    setShowProjectConfig(true);
  }

  const selected = useMemo(() => tasks.find(t => t.id === selectedId) || allProjectTasks.find(t => t.id === selectedId) || null, [tasks, allProjectTasks, selectedId]);
  const [editingHeaderTitle, setEditingHeaderTitle] = useState(false);
  const [headerTitleDraft, setHeaderTitleDraft] = useState("");
  useEffect(() => {
    setEditingHeaderTitle(false);
    setHeaderTitleDraft("");
  }, [selectedId]);
  const updateLocalTask = (id: string, fields: Partial<Task>) => {
    setTasks(ts => ts.map(t => (t.id === id ? { ...t, ...fields } : t)));
    setAllProjectTasks(ts => ts.map(t => (t.id === id ? { ...t, ...fields } : t)));
  };
  // Card chips (ticketChips.ts): what is new on a ticket since its tab was last opened on this device.
  const [seenActivity, setSeenActivity] = useState(() => readSeen(localStorage));
  useEffect(() => {
    if (!seenActivity && allProjectTasks.length) setSeenActivity(ensureBaseline(localStorage, allProjectTasks));
  }, [allProjectTasks, seenActivity]);
  useEffect(() => {
    const kind = chipForTab(detailTab);
    if (selected && kind && markSeen(localStorage, selected, kind)) setSeenActivity(readSeen(localStorage));
  }, [selected?.id, selected?.planEventId, selected?.screenEventId, selected?.updateEventId, detailTab]); // eslint-disable-line
  const activeProject = useMemo(() => projects.find(p => p.id === activeProjectId) || projects[0] || null, [projects, activeProjectId]);
  // Boards offered in tabs, the switcher and the HQ tower (Underground boards only when shown).
  const navProjects = useMemo(() => shownProjects(projects, showUnderground, activeProject?.id || null), [projects, showUnderground, activeProject?.id]);
  const hiddenBoards = undergroundCount(projects);
  // Simple boards switch features off (see boardPresets.ts); hidden views fall back to ones that exist.
  // The app mode (appMode.ts) hides dev features on every board, on top of the board's own switches.
  const [appMode, setAppModeState] = useState<AppMode>(() => parseAppMode(readLocal(APP_MODE_KEY)));
  const setAppMode = (m: AppMode) => { writeLocal(APP_MODE_KEY, m); setAppModeState(m); setAskAppMode(false); };
  const [askAppMode, setAskAppMode] = useState(() => needsModeChoice(readLocal(APP_MODE_KEY)));
  const boardView = useMemo(() => withAppMode(activeProject, appMode), [activeProject, appMode]);
  const devChrome = showsDevChrome(appMode);
  const feat = (k: BoardFeature) => featureEnabled(boardView, k);
  useEffect(() => {
    if (!devChrome && repoFilter !== "all") setRepoFilter("all");
    if (!visibleDetailTabs(boardView).includes(detailTab)) setDetailTab("details");
    if ((scope === "epics" && !feat("epics")) || (scope === "delivery" && !feat("git"))) setScope("tasks");
    if (groupBy === "epic" && !feat("epics")) setGroupBy("none");
  }, [boardView, devChrome, detailTab, scope, groupBy]); // eslint-disable-line
  const statuses = useMemo(() => (activeProject?.statuses?.length ? [...activeProject.statuses].sort((a,b)=>a.position-b.position) : DEFAULT_STATUSES), [activeProject]);
  const smap = useMemo(() => statusMap(statuses), [statuses]);
  const boardStatuses = useMemo(() => statuses.map(s=>s.key), [statuses]);
  const doneKeys = useMemo(() => statuses.filter(s => s.isDone || s.isCancelled).map(s=>s.key), [statuses]);
  const menuRef = useRef<{refresh:()=>void;claimNext:()=>void;setScope:(s:NavScope)=>void;setLayout:(l:TaskLayout)=>void;setShowProjectForm:(v:any)=>void;focusNew:()=>void;openProject:()=>void}>({refresh:()=>{},claimNext:()=>{},setScope:()=>{},setLayout:()=>{},setShowProjectForm:()=>{},focusNew:()=>{},openProject:()=>{}});
  function openBoardSettings(targetProject?: Project) {
    const proj = targetProject || activeProject;
    const baseStatuses = proj?.statuses?.length
      ? [...proj.statuses].sort((a, b) => a.position - b.position)
      : statuses;
    setWorkflowDraft(baseStatuses.map(s => ({ ...s, description: (s as any).description || "" })));
    const other = projects.find(p => p.id !== proj?.id);
    setCopyColumnsFromId(other?.id || "");
    setCopyColumnsNotice("");
    setWorkflowCopiedFromName("");
    setPendingMigration(null);
    setPresetNotice("");
    setShowWorkflow(true);
  }

  function applyBulkParse(
    raw: string,
    fmt: BulkInputFormat,
    defStatus: string,
    defPrio: Priority,
    defRepo: string,
    existing: Task[],
    skipDups: boolean,
    projStatuses: ProjectStatus[],
  ) {
    const res = parseBulkTickets(raw, {
      format: fmt,
      defaultStatus: defStatus,
      defaultPriority: defPrio,
      defaultRepoPath: defRepo,
      statuses: projStatuses,
    });
    setBulkDetectedFormat(res.detectedFormat);
    setBulkMappedColumns(res.mappedColumns);
    setBulkParseError(res.error || "");
    if (skipDups && res.drafts.length > 0) {
      const evalRes = evaluateBulkDrafts(res.drafts, existing);
      setBulkDrafts(
        res.drafts.map(d => ({
          ...d,
          include: evalRes.rowsById[d.rowId]?.valid && !evalRes.rowsById[d.rowId]?.isDuplicate,
        })),
      );
    } else {
      setBulkDrafts(res.drafts);
    }
  }

  async function openBulkAdd(targetProject?: Project) {
    const proj = targetProject || activeProject || projects[0];
    const projStatuses = proj?.statuses?.length
      ? [...proj.statuses].sort((a, b) => a.position - b.position)
      : statuses;
    const defStatus =
      projStatuses.find(s => s.key === "ready")?.key ||
      projStatuses.find(s => !s.isDone && !s.isCancelled)?.key ||
      projStatuses[0]?.key ||
      "ready";
    const defRepo = (repoFilter !== "all" ? repoFilter : "") || proj?.primaryPath || "";
    setBulkRawText("");
    setBulkFormat("auto");
    setBulkDetectedFormat("list");
    setBulkMappedColumns(undefined);
    setBulkParseError("");
    setBulkDrafts([]);
    setBulkDefaultStatus(defStatus);
    setBulkDefaultPriority("normal");
    setBulkDefaultRepo(defRepo);
    setBulkSkipDuplicates(true);
    setBulkExpandedRowId(null);
    setBulkSubmitting(false);
    setShowBulkAdd(true);
    if (proj?.id) {
      try {
        const allProjTasks = await api.listTasks(undefined, undefined, undefined, proj.id);
        setBulkExistingTasks(allProjTasks);
      } catch {
        setBulkExistingTasks(tasks);
      }
    } else {
      setBulkExistingTasks(tasks);
    }
  }

  menuRef.current = {
    refresh: () => refresh(),
    claimNext: () => claimNext(),
    setScope: (s: NavScope) => setScope(s),
    setLayout: (l: TaskLayout) => setLayout(l),
    setShowProjectForm: (v:any) => setShowProjectForm(v),
    focusNew: () => setShowNewTask(true),
    openProject: () => { setPaletteOpen(true); setPaletteQ("Switch project:"); },
    openPaths: () => setShowProjectPaths(true),
    openWorkflow: openBoardSettings,
    renameProject: () => { const p = projects.find(x=>x.id===activeProjectId); setRenameValue(p?.name || ""); setShowRenameProject(true); },
  } as any;
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<string>("menu-action", (e) => {
      const a = e.payload;
      if (a === "new_project") menuRef.current.setShowProjectForm(true);
      else if (a === "open_project_dialog") menuRef.current.openProject();
      else if (a === "rename_project") (menuRef.current as any).renameProject();
      else if (a === "project_paths") (menuRef.current as any).openPaths();
      else if (a === "project_workflow") (menuRef.current as any).openWorkflow();
      else if (a === "reload") menuRef.current.refresh();
      else if (a === "view_board") { menuRef.current.setScope("tasks"); menuRef.current.setLayout("board"); }
      else if (a === "view_list") { menuRef.current.setScope("tasks"); menuRef.current.setLayout("list"); }
      else if (a === "view_graph") menuRef.current.setScope("delivery");
      else if (a === "view_epics") menuRef.current.setScope("epics");
      else if (a === "view_now") menuRef.current.setScope("now");
      else if (a === "view_inbox") menuRef.current.setScope("inbox");
      else if (a === "view_archive") menuRef.current.setScope("archive");
      else if (a === "new_task") menuRef.current.focusNew();
      else if (a === "claim_next") menuRef.current.claimNext();
    }).then(u => { unlisten = u; });
    return () => { unlisten?.(); };
  }, []);

  async function refresh(selectId?: string | null, pidOverride?: string) {
    try {
      setErr("");
      const [info, ps, active] = await Promise.all([
        api.dbInfo(),
        api.listProjects(),
        api.getActiveProject(),
      ]);
      const candidate = pidOverride ?? activeProjectId;
      let resolvedPid = "";
      if (candidate && candidate !== "all" && ps.some(p => p.id === candidate)) {
        resolvedPid = candidate;
      } else if (active && active !== "all" && ps.some(p => p.id === active)) {
        resolvedPid = active;
      } else if (ps.length > 0) {
        resolvedPid = ps[0].id;
      }
      if (resolvedPid && resolvedPid !== activeProjectId) {
        setActiveProjectId(resolvedPid);
      }
      if (resolvedPid && active === "all") {
        api.setActiveProject(resolvedPid).catch(() => {});
      }
      const projScope = resolvedPid || undefined;
      const hasServerFilter = repoFilter !== "all" || Boolean(q.trim());
      const [ts, allTs, st, aps] = await Promise.all([
        api.listTasks(undefined, repoFilter === "all" ? undefined : repoFilter, q || undefined, projScope),
        hasServerFilter ? api.listTasks(undefined, undefined, undefined, projScope) : Promise.resolve(null),
        api.stats(projScope),
        api.listTaskApprovals(undefined, projScope, undefined).catch(() => [] as TaskApproval[]),
      ]);
      const fullTasks = allTs ?? ts;
      setTasks(ts); setAllProjectTasks(fullTasks); setStats(st); setDbPath(info); setProjects(ps); setApprovals(aps);
      const sid = selectId !== undefined ? selectId : selectedId;
      if (sid && fullTasks.some(t => t.id === sid)) {
        setSelectedId(sid);
        api.events(sid).then(ev => setEvents(ev)).catch(() => setEvents([]));
        api.gitHistory(sid).then(gh => setGitHistory(gh)).catch(() => setGitHistory([]));
        loadPlan(sid);
      } else if (sid && !fullTasks.some(t => t.id === sid)) {
        setSelectedId(null); setEvents([]); setGitHistory([]); setPlan(null); setPlanComments([]); setPlanDraft(null);
      }
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  useEffect(() => { refresh(); }, []); // eslint-disable-line
  // Agents change tickets from their terminals (CLI / local API); reload the board when the data changes.
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;
  useEffect(() => {
    let live = true;
    let last: string | null = null;
    let deferred = false;
    const tick = async () => {
      try {
        const stamp = await api.dataStamp();
        if (!live) return;
        const typing = isEditingField(document.activeElement as any);
        const action = deferred && !typing ? "reload" : liveRefreshAction(last, stamp, typing);
        last = stamp;
        if (action === "defer") { deferred = true; return; }
        if (action === "reload") { deferred = false; await refresh(selectedRef.current); await refreshPriorityBoard(); }
      } catch { /* the next tick retries */ }
    };
    tick();
    const timer = setInterval(tick, LIVE_REFRESH_MS);
    return () => { live = false; clearInterval(timer); };
  }, []); // eslint-disable-line
  useEffect(() => { api.terminalList().then(setRunningTerminals).catch(() => {}); }, [selectedId]);

  // AI usage panel (Advanced mode, boards with Terminal & agents): poll the agents' own files every minute.
  const showAiUsage = appMode === "advanced" && feat("terminal");
  const [aiUsage, setAiUsage] = useState<SessionUsage[]>([]);
  useEffect(() => {
    if (!showAiUsage) return;
    let live = true;
    const load = () => api.aiUsage().then(r => { if (live) setAiUsage(r); }).catch(() => {});
    load();
    const id = window.setInterval(load, 60_000);
    return () => { live = false; window.clearInterval(id); };
  }, [showAiUsage]);
  // The panel counts the open board's tickets unless switched to every board (remembered on this device).
  const [usageScope, setUsageScope] = useState<UsageScope>(() => parseUsageScope(localStorage.getItem(USAGE_SCOPE_KEY)));
  useEffect(() => { localStorage.setItem(USAGE_SCOPE_KEY, usageScope); }, [usageScope]);
  // Board cards show each running terminal's live status and, if the board wants, its last lines.
  const previewLines = activeProject?.terminalPreviewLines ?? 3;
  const refreshEmilianoModels = useCallback(() => {
    api.listEmilianoModels()
      .then(list => {
        setEmilianoModels(list);
        setLocalModels(list.map(m => m.name));
      })
      .catch(() => {
        api.listLocalModels().then(setLocalModels).catch(() => {});
      });
  }, []);

  useEffect(() => {
    refreshEmilianoModels();
  }, [refreshEmilianoModels]);

  useEffect(() => {
    writeLocal(SOUND_SETTINGS_KEY, JSON.stringify(soundSettings));
  }, [soundSettings]);

  // Play subtle/retro audio cues when agents finish, need help, propose a plan, hit a limit, or request approval.
  useEffect(() => {
    const doneKeys = new Set(statuses.filter(s => s.isDone).map(s => s.key));
    const terminalStates: Record<string, TerminalState> = {};
    for (const [id, tail] of Object.entries(terminalTails)) terminalStates[id] = tail.state;
    const snap: SoundSnapshot = {
      terminalStates,
      pendingGateIds: approvals.filter(a => a.status === "pending").map(a => a.id),
      doneTaskIds: tasks.filter(t => doneKeys.has(t.status)).map(t => t.id),
    };
    const eventsToPlay = detectSoundEvents(prevSoundSnapRef.current, snap);
    prevSoundSnapRef.current = snap;
    if (eventsToPlay.length > 0) {
      playSound(eventsToPlay[0], soundSettings);
    }
  }, [terminalTails, approvals, tasks, statuses, soundSettings]);

  useEffect(() => {
    let live = true;
    const tick = () => api.terminalTails(previewLines)
      .then(t => { if (!live) return; rememberHarness(localStorage, t); setTerminalTails(prev => (sameTails(prev, t) ? prev : t)); })
      .catch(() => {});
    tick();
    const timer = setInterval(tick, 2000);
    return () => { live = false; clearInterval(timer); };
  }, [previewLines]);
  useEffect(() => { setScreenCount(0); if (selectedId) api.listTaskScreens(selectedId).then(s => setScreenCount(s.length)).catch(() => {}); }, [selectedId]);
  useEffect(() => { const t = setTimeout(() => refresh(), 150); return () => clearTimeout(t); }, [q, repoFilter, activeProjectId]); // eslint-disable-line

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen(v => !v); setPaletteQ(""); }
      if (e.key === "Escape") { setPaletteOpen(false); setShowNewTask(false); setPlanFull(false); }
    }
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Keep unsent new-task text so closing the modal (Esc, outside click, Cancel) never loses it.
  useEffect(() => {
    const d = { title: newTitle, description: newDescription, acceptance: newAcceptance };
    writeLocal(NEW_TASK_DRAFT_KEY, hasDraftText(d) ? JSON.stringify(d) : null);
  }, [newTitle, newDescription, newAcceptance]);
  useEffect(() => { writeLocal(NEW_TASK_CREATE_MORE_KEY, createMore ? "1" : null); }, [createMore]);

  function discardNewTaskDraft() {
    setNewTitle(EMPTY_STORED_DRAFT.title);
    setNewDescription(EMPTY_STORED_DRAFT.description);
    setNewAcceptance(EMPTY_STORED_DRAFT.acceptance);
    setShowNewAcceptance(false);
    setNewImages([]);
    setNewImageError("");
  }

  async function addNewTaskImages(files: File[]) {
    let list = newImages;
    let error = "";
    for (const f of files) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(f);
      });
      const res = addPendingImage(list, { name: f.name || "pasted image", dataUrl, bytes: f.size });
      list = res.list;
      error = res.error || error;
    }
    setNewImages(list);
    setNewImageError(error);
  }

  async function selectTask(id: string) {
    setSelectedId(id);
    setShowRequestGate(false);
    setDecisionNote("");
    setUpdatesFilter("all");
    setNoteDraft("");
    api.events(id).then(ev => setEvents(ev)).catch(() => setEvents([]));
    api.gitHistory(id).then(gh => setGitHistory(gh)).catch(() => setGitHistory([]));
    if (id !== selectedId) { setPlan(null); setPlanComments([]); setPlanDraft(null); setPlanReason(""); setPlanFull(false); }
    loadPlan(id);
  }

  function loadPlan(id: string) {
    selectedIdRef.current = id;
    api.getTaskPlan(id)
      .then(p => setPlan(cur => (id === selectedIdRef.current ? p : cur)))
      .catch(() => setPlan(null));
    api.listPlanComments(id)
      .then(list => setPlanComments(cur => (id === selectedIdRef.current ? list : cur)))
      .catch(() => setPlanComments([]));
  }

  // Opening a ticket any other way than selectTask (card chips, terminal shortcuts) must not leave the
  // previous ticket's plan, comments or open edit on screen.
  useEffect(() => {
    if (!planIsStale(selectedId, selectedIdRef.current)) return;
    setPlan(null); setPlanComments([]); setPlanDraft(null); setPlanReason(""); setPlanFull(false);
    if (selectedId) loadPlan(selectedId);
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function savePlan() {
    if (!selected || planDraft === null) return;
    const blocked = planSaveBlocked(selected.id, selectedIdRef.current, plan?.taskId);
    if (blocked) { setErr(blocked); return; }
    setPlanSaving(true);
    try {
      const saved = await api.setTaskPlan(selected.id, planDraft, planReason, planMode);
      setPlan(saved);
      setPlanDraft(null);
      setPlanReason("");
      setPlanMode("auto");
      api.events(selected.id).then(ev => setEvents(ev)).catch(() => {});
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setPlanSaving(false);
    }
  }

  function onPlanClick(e: React.MouseEvent<HTMLDivElement>) {
    const a = (e.target as HTMLElement).closest("a[data-external-link]") as HTMLAnchorElement | null;
    if (!a) return;
    e.preventDefault();
    api.openExternalUrl(a.getAttribute("href") || "").catch(err => setErr(String(err?.message || err)));
  }

  const latestUpdates = useMemo(() => {
    if (!selected) return [];
    return buildLatestUpdates(selected, events, gitHistory, approvals, smap);
  }, [selected, events, gitHistory, approvals, smap]);

  const linkedCommitCount = useMemo(() => {
    if (!selected) return 0;
    return gitHistory.filter(c => isCommitLinkedToTask(c, selected)).length;
  }, [selected, gitHistory]);

  function taskRef(t: Task, mode: CopyMode = "prompt") {
    const p = projects.find(x => x.id === t.projectId);
    return formatTaskCopyText(t, mode, {
      project: p,
      statusMap: smap,
      events: selectedId === t.id ? events : [],
      gitHistory: selectedId === t.id ? gitHistory : [],
      approvals,
    });
  }

  async function copyTaskRef(t: Task, mode: CopyMode = "prompt") {
    const text = taskRef(t, mode);
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    const key = t.id + ":" + mode;
    setCopiedId(key); setTimeout(() => setCopiedId(c => c === key ? "" : c), 1500);
  }

  async function appendTaskNote(taskId: string, rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    try {
      await api.addTaskNote(taskId, trimmed, true, "user", "ui");
      setNoteDraft("");
      showToast("Update posted");
      await refresh(taskId);
    } catch (e: any) {
      setErr(String(e?.message || e));
    }
  }

  async function createTask() {
    const projectId = activeProject?.id || projects[0]?.id || "";
    const proj = projects.find(p=>p.id===projectId);
    const input = buildNewTaskInput(
      { title: newTitle, description: newDescription, acceptance: newAcceptance, priority: newPriority, status: newStatus, repo: newRepo, parentId: newParentId },
      { projectId, statuses, repoFilter, primaryPath: proj?.primaryPath },
    );
    if (!input) return;
    try {
      const t = await api.createTask({
        ...input,
        ...(newPreferredHarness ? { preferredHarness: newPreferredHarness } : {}),
        ...(newPreferredHarness === "emiliano" && newPreferredModel ? { preferredModel: newPreferredModel } : {}),
      });
      const images = feat("screens") ? newImages : [];
      discardNewTaskDraft();
      const failed: string[] = [];
      for (const img of images) {
        try { await api.addTaskScreenData(t.id, img.dataUrl, "other", "", "new-task"); } catch { failed.push(img.name); }
      }
      if (failed.length) setErr(`${t.id} was created, but ${failed.length} image(s) could not be saved: ${failed.join(", ")}`);
      if (createMore) {
        // Keep priority/status/repo for the next one and put the cursor back in Title.
        showToast(`Created ${t.id}`);
        setTimeout(() => document.getElementById("quick-title")?.focus(), 0);
      } else {
        setNewRepo(""); setNewPreferredHarness(""); setNewPreferredModel(""); setShowNewTask(false);
      }
      await refresh(t.id);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  /** Saves a preset's workflow rules, feature switches and card preview on a board (columns are separate). */
  async function applyPresetSettings(projectId: string, presetKey: string) {
    const bp = findPreset(presetKey);
    if (!bp) return;
    const wf = bp.workflow ? WORKFLOW_PRESETS[bp.workflow] : null;
    await api.setProjectWorkflowPolicy(projectId, wf?.policy || "", bp.workflow || "custom", wf?.devBranch || "", wf?.protectedBranches || "");
    await api.setProjectTerminalPreview(projectId, bp.terminalPreviewLines);
    await api.setProjectBoard(projectId, bp.key, bp.disabledFeatures);
  }

  /** Board settings: apply a preset now; its columns go through the usual review / move-tickets step. */
  async function applyBoardPreset(presetKey: string) {
    const bp = findPreset(presetKey);
    if (!bp || !activeProject) return;
    try {
      await applyPresetSettings(activeProject.id, bp.key);
      setWorkflowDraft(bp.columns.map(c => ({ ...c })));
      setWorkflowCopiedFromName(`${bp.label} preset`);
      setPresetNotice(`Applied "${bp.label}": workflow rules and features are saved. Its ${bp.columns.length} columns are loaded below; review them, then move existing tickets.`);
      setShowPresetPicker(false);
      await refresh(selectedId);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  async function toggleBoardFeature(key: BoardFeature, on: boolean) {
    if (!activeProject) return;
    const current = activeProject.disabledFeatures || [];
    const next = on ? current.filter(f => f !== key) : [...current, key];
    try {
      const p = await api.setProjectBoard(activeProject.id, activeProject.boardPreset || "", next);
      if (p) setProjects(ps => ps.map(x => (x.id === p.id ? p : x)));
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  async function createProject() {
    const name = projectName.trim(); if (!name) return;
    try {
      const paths = projectPaths.split(/[\n,]/).map(s=>s.trim()).filter(Boolean);
      const ticketPrefix = sanitizePrefix(projectPrefix) || suggestPrefixFromName(name);
      const p = await api.createProject({ name, paths, ticketPrefix });
      const bp = findPreset(newBoardPreset);
      if (bp) {
        await api.setProjectStatuses(p.id, bp.columns);
        await applyPresetSettings(p.id, bp.key);
      }
      setProjectName(""); setProjectPrefix(""); setProjectPaths(""); setShowProjectForm(false);
      await api.setActiveProject(p.id);
      await refresh(null, p.id);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }
  /** Opens a ticket on its Terminal tab, switching to its board first when it lives on another one. */
  async function openTicketTerminal(id: string) {
    const here = allProjectTasks.find(t => t.id === id) || tasks.find(t => t.id === id);
    if (!here) {
      const t = await api.getTask(id).catch(() => null);
      if (t?.projectId && t.projectId !== activeProjectId) await switchProject(t.projectId);
    }
    setLiveFilter(null);
    setStuckFilter(false);
    rememberTab(localStorage, id, "terminal");
    setSelectedId(id);
    setDetailTab("terminal");
  }
  const describeTicket = useCallback(async (id: string) => {
    const t = allProjectTasks.find(x => x.id === id) || await api.getTask(id).catch(() => null);
    if (!t) return null;
    return { title: t.title, board: projects.find(p => p.id === t.projectId)?.name || "" };
  }, [allProjectTasks, projects]);
  /** Opens a ticket from any board (Priority Board, calendar): switches to its board when needed. */
  async function openAnyTask(taskId: string) {
    const here = allProjectTasks.find(t => t.id === taskId) || tasks.find(t => t.id === taskId);
    if (!here) {
      const fetched = await api.getTask(taskId).catch(() => null);
      if (fetched) {
        if (fetched.projectId && fetched.projectId !== activeProjectId) {
          await switchProject(fetched.projectId);
        } else {
          setAllProjectTasks(prev => (prev.some(x => x.id === fetched.id) ? prev : [...prev, fetched]));
        }
      }
    }
    await selectTask(taskId);
  }

  async function switchProject(id: string) {
    setRepoFilter("all");
    setEpicFilter("all");
    setLiveFilter(null);
    setStuckFilter(false);
    await api.setActiveProject(id);
    setActiveProjectId(id);
    await refresh(null, id);
  }

  async function handleTabReorder(fromId: string, targetId: string, side: "left" | "right") {
    if (!fromId || !targetId || fromId === targetId) return;
    const ids = projects.map(p => p.id);
    const fromIdx = ids.indexOf(fromId);
    if (fromIdx < 0 || !ids.includes(targetId)) return;
    ids.splice(fromIdx, 1);
    const newTargetIdx = ids.indexOf(targetId);
    const insertIdx = side === "right" ? newTargetIdx + 1 : newTargetIdx;
    ids.splice(insertIdx, 0, fromId);
    const nextProjects = ids.map(id => projects.find(p => p.id === id)!).filter(Boolean);
    setProjects(nextProjects);
    try {
      const updated = await api.reorderProjects(ids);
      setProjects(updated);
    } catch (err: any) {
      setErr(String(err?.message || err));
    }
  }

  async function handleMoveTabToEnd(fromId: string) {
    if (!fromId) return;
    const ids = projects.map(p => p.id);
    const fromIdx = ids.indexOf(fromId);
    if (fromIdx < 0 || fromIdx === ids.length - 1) return;
    ids.splice(fromIdx, 1);
    ids.push(fromId);
    const nextProjects = ids.map(id => projects.find(p => p.id === id)!).filter(Boolean);
    setProjects(nextProjects);
    try {
      const updated = await api.reorderProjects(ids);
      setProjects(updated);
    } catch (err: any) {
      setErr(String(err?.message || err));
    }
  }

  async function patch(id: string, p: Partial<Task>) {
    try {
      updateLocalTask(id, p);
      await api.updateTask(id, p);
      await refresh(id);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  /**
   * Drop a card into a column at a precise spot (a card edge or the end) and
   * save the column's manual order. Handles a status change too, so dropping a
   * card between cards in another column moves and positions it in one gesture.
   */
  async function moveCard(targetStatus: string, draggedId: string, targetId?: string, side: "before" | "after" = "after") {
    const dragged = projectTasks.find(t => t.id === draggedId) ?? tasks.find(t => t.id === draggedId);
    if (!dragged) return;
    const pid = dragged.projectId || activeProject?.id;
    if (!pid) return;
    // Destination column order from the full project list so cards hidden by a
    // filter keep their relative spot instead of being shoved to the top.
    const ordered = computeColumnOrder(projectTasks, targetStatus, draggedId, targetId, side);
    if (!ordered) return;
    const statusChanged = dragged.status !== targetStatus;
    const ts = new Date().toISOString();
    // Optimistic: move the card in both filtered and full lists so rapid drags stay in sync.
    setTasks(prev => applyCardMove(prev, targetStatus, draggedId, targetId, side, ordered, ts));
    setAllProjectTasks(prev => applyCardMove(prev, targetStatus, draggedId, targetId, side, ordered, ts));
    try {
      if (statusChanged) await api.updateTask(draggedId, { status: targetStatus });
      await api.reorderTasks(pid, targetStatus, ordered);
      await refresh(selectedId);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  /** Moves tickets to another board; each one takes its subtasks along (see db.rs move_subtree_project). */
  function moveTasksToProject(ids: string[], nextProjectId: string) {
    const dest = projects.find(x => x.id === nextProjectId);
    const plan = projectMovePlan(projectTasks, ids);
    // Defer state/DB mutation off WebView2's native <select> change tick so the popup HWND closes cleanly
    setTimeout(async () => {
      try {
        for (const id of plan.roots) await api.updateTask(id, { projectId: nextProjectId } as any);
        if (activeProject?.id && activeProject.id !== nextProjectId) {
          const what = plan.roots.length === 1 ? plan.roots[0] : `${plan.roots.length} tickets`;
          const extra = plan.total - plan.roots.length;
          showToast(`Moved ${what}${extra ? ` + ${extra} subtask${extra === 1 ? "" : "s"}` : ""} → ${dest?.name || "project"}`);
          setMultiIds([]);
        }
        await refresh(ids.length === 1 ? ids[0] : selectedId);
      } catch (e: any) {
        setErr(String(e?.message || e));
      }
    }, 0);
  }
  function moveTaskProject(id: string, nextProjectId: string) {
    moveTasksToProject([id], nextProjectId);
  }
  async function del(id: string) {
    if (!confirm(`Move ${id} to the Trash? You can restore it from 🗑 Trash in the left bar.`)) return;
    try { await api.deleteTask(id); setSelectedId(null); setEvents([]); await refresh(null); } catch (e: any) { setErr(String(e?.message || e)); }
  }
  async function claimNext() {
    try {
      const repo = repoFilter !== "all" ? repoFilter : undefined;
      const scope = activeProject?.id || undefined;
      const t = await api.nextTask(repo, scope);
      if (!t) { setErr("No ready/backlog task found."); return; }
      await api.claimTask(t.id, "user", "ui", "", 60);
      await patch(t.id, { status: "in_progress" });
      await refresh(t.id);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  const projectTasks = useMemo(() => (allProjectTasks.length || !tasks.length ? allProjectTasks : tasks), [allProjectTasks, tasks]);
  useEffect(() => {
    if (!showNewTask) return;
    setNewParentId(defaultNewTaskParent(selected, new Map(projectTasks.map(t => [t.id, t])), activeProject?.id || ""));
    // Only when the dialog opens: picking another epic inside it must stick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showNewTask]);
  const repos = useMemo(() => {
    const taskRepos = projectTasks.map(t => t.repoPath).filter(Boolean) as string[];
    const projectRepos = activeProject?.paths || [];
    return Array.from(new Set([...taskRepos, ...projectRepos])).sort();
  }, [projectTasks, activeProject]);
  const railCounts = useMemo(() => computeRailCounts(projectTasks, statuses, approvals), [projectTasks, statuses, approvals]);
  const epicSummaries = useMemo(() => buildEpicSummaries(projectTasks, statuses, approvals), [projectTasks, statuses, approvals]);
  const activeEpic = useMemo(
    () => (epicFilter !== "all" && epicFilter !== "__standalone__" ? epicSummaries.find(e => e.epic.id === epicFilter)?.epic || null : null),
    [epicFilter, epicSummaries],
  );
  const scopedTasks = useMemo(
    () => filterTasksForScope(scope, layout, tasks, statuses, approvals),
    [scope, layout, tasks, statuses, approvals],
  );
  // What the board shows before the live chip filter; the header chips count these.
  const boardTasks = useMemo(
    () => filterTopLevel(filterByKind(filterTasksByEpic(scopedTasks, projectTasks, epicFilter), projectTasks, showKinds), projectTasks, topLevelOnly),
    [scopedTasks, projectTasks, epicFilter, showKinds, topLevelOnly],
  );
  const stuckOf = useCallback(
    (t: Task) => isStuck(t, statuses, nowTick, !!terminalTails[t.id]),
    [statuses, nowTick, terminalTails],
  );
  const stuckCount = useMemo(() => boardTasks.filter(stuckOf).length, [boardTasks, stuckOf]);
  const visible = useMemo(() => {
    const live = filterByLiveState(boardTasks, terminalTails, liveFilter);
    return stuckFilter ? live.filter(stuckOf) : live;
  }, [boardTasks, terminalTails, liveFilter, stuckFilter, stuckOf]);
  // Each ticket's pull request and CI state (prs.rs), refreshed every two minutes.
  const [ticketPrs, setTicketPrs] = useState<Record<string, PullRequest>>({});
  useEffect(() => {
    const pid = activeProject?.id;
    setTicketPrs({});
    if (!pid || !feat("git")) return;
    let live = true;
    const load = () => api.ticketPrs(pid).then(r => { if (live) setTicketPrs(r.byTask); }).catch(() => {});
    load();
    const t = setInterval(load, 120_000);
    return () => { live = false; clearInterval(t); };
  }, [activeProject?.id, boardView]); // eslint-disable-line
  // The board's Updates feed (db::board_activity) with unread marks kept on this device.
  const [feed, setFeed] = useState<ActivityItem[]>([]);
  const [feedOpen, setFeedOpen] = useState(false);
  const [feedSeen, setFeedSeen] = useState(0);
  const [feedOpened, setFeedOpened] = useState<Set<number>>(new Set());
  useEffect(() => {
    const pid = activeProject?.id;
    setFeed([]);
    setFeedOpened(new Set());
    if (!pid) return;
    setFeedSeen(loadFeedSeen(localStorage, pid));
    let live = true;
    const load = () => api.boardActivity(pid, 100).then(r => { if (live) setFeed(r); }).catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [activeProject?.id]);
  const feedUnread = useMemo(() => feed.filter(i => isUnread(i, feedSeen, feedOpened)).length, [feed, feedSeen, feedOpened]);
  const taskById = useMemo(() => byIdMap(projectTasks), [projectTasks]);
  const taskDeskSignals = useMemo(() => {
    const out: Record<string, { pendingGate?: string | null; unreadPlan?: boolean; unreadScreens?: boolean; unreadUpdates?: boolean }> = {};
    for (const t of tasks) {
      const pending = approvals.find(a => a.taskId === t.id && a.status === "pending");
      const chips = cardChips(seenActivity, t, { mode: appMode, plan: feat("plan"), screens: feat("screens") });
      const unreadPlan = chips.some(c => c.kind === "plan");
      const unreadScreens = chips.some(c => c.kind === "screens");
      const unreadUpdates = chips.some(c => c.kind === "updates");
      if (pending || unreadPlan || unreadScreens || unreadUpdates) {
        out[t.id] = {
          pendingGate: pending ? (pending.targetBranch || pending.gateKey) : null,
          unreadPlan,
          unreadScreens,
          unreadUpdates,
        };
      }
    }
    return out;
  }, [tasks, approvals, seenActivity, appMode, activeProject?.disabledFeatures]);

  const officeOpen = scope === "hq" || (layout === "office" && (scope === "tasks" || scope === "now"));
  const aiUsageRows = useMemo(
    () => summarizeUsage(aiUsage, terminalTails, usageScope === "board" ? new Set(projectTasks.map(t => t.id)) : undefined),
    [aiUsage, terminalTails, usageScope, projectTasks],
  );
  const doneStatusKeys = useMemo(() => new Set(statuses.filter(s => s.isDone).map(s => s.key)), [statuses]);
  useEffect(() => {
    if (activeProject?.id) setShowKinds(loadShowKinds(activeProject.id));
    if (activeProject?.id) setTopLevelOnly(loadTopLevelOnly(activeProject.id));
    if (activeProject?.id) setCardScreens(loadCardScreens(localStorage, activeProject.id));
    setMultiIds([]);
  }, [activeProject?.id]);
  const setShowKind = (key: CardKind, on: boolean) => {
    const next = { ...showKinds, [key]: on };
    setShowKinds(next);
    if (activeProject?.id) saveShowKinds(activeProject.id, next);
  };
  const inboxItems = useMemo(() => {
    const items = buildInboxItems(tasks, statuses, approvals);
    if (epicFilter === "all") return items;
    const allowed = new Set(filterTasksByEpic(tasks, projectTasks, epicFilter).map(t => t.id));
    return items.filter(i => allowed.has(i.task.id));
  }, [tasks, projectTasks, statuses, approvals, epicFilter]);
  const swimlanes = useMemo(
    () => (layout === "board" && groupBy === "epic" && (scope === "tasks" || scope === "now")
      ? buildEpicSwimlanes(visible, projectTasks, statuses, approvals)
      : []),
    [layout, groupBy, scope, visible, projectTasks, statuses, approvals],
  );

  const grouped = useMemo(() => {
    const m: Record<string, Task[]> = {};
    for (const s of statuses) m[s.key] = [];
    for (const t of visible) (m[t.status] ||= []).push(t);
    return m;
  }, [visible, statuses]);

  const commands = [
    { name: "New task", hint: "modal", run: () => setShowNewTask(true) },
    { name: "Toggle Priority Board", hint: "Alt+P · right rail", run: () => setPriorityDockOpen(v => !v) },
    { name: "Bulk add / import tasks", hint: "list/csv/json", run: () => openBulkAdd() },
    { name: "Claim next task", hint: "next/claim/start", run: claimNext },
    { name: "New project", hint: "workspace", run: () => setShowProjectForm(true) },
    { name: "Rename project", hint: "workspace", run: () => { const p=projects.find(x=>x.id===activeProjectId); setRenameValue(p?.name||""); setShowRenameProject(true); } },
    { name: "Project paths / location", hint: "folder ref", run: () => setShowProjectPaths(true) },
    { name: "Board settings: Configure columns & workflow", hint: "settings/columns", run: openBoardSettings },
    ...APP_MODES.map(m => ({ name: `App mode: ${m.label}`, hint: m.hint, run: () => setAppMode(m.key) })),
    ...THEME_OPTIONS.map(t => ({ name: `Theme: ${t.label}`, hint: t.hint, run: () => setThemePref(t.key) })),
    { name: "Open logs folder", hint: "jefecito.log / diagnostics", run: () => api.openLogsFolder() },
    { name: "View: Inbox", hint: "gates/blocked/triage", run: () => setScope("inbox") },
    { name: "View: Now", hint: "in-motion", run: () => setScope("now") },
    { name: "View: Epics", hint: "feature rollups", run: () => setScope("epics") },
    { name: "View: Tasks (Board)", hint: "kanban", run: () => { setScope("tasks"); setLayout("board"); } },
    { name: "View: Tasks (List)", hint: "table", run: () => { setScope("tasks"); setLayout("list"); } },
    ...(feat("terminal") ? [
      { name: "View: Office 3D (This board floor)", hint: "3d desks", run: () => { setScope("tasks"); setLayout("office"); } },
      { name: "View: HQ 3D Building (All boards)", hint: "all floors", run: () => setScope("hq") },
    ] : []),
    { name: "View: Delivery (Graph)", hint: "in flight / matrix / commits", run: () => setScope("delivery") },
    { name: "View: Archive", hint: "done/cancelled", run: () => setScope("archive") },
    { name: groupBy === "epic" ? "Board: Turn off epic swimlanes" : "Board: Group by epic swimlanes", hint: "swimlanes", run: () => { setGroupBy(g => (g === "epic" ? "none" : "epic")); setLayout("board"); if (scope !== "tasks" && scope !== "now") setScope("tasks"); } },
    ...(epicFilter !== "all" ? [{ name: "Clear epic filter", hint: "all epics", run: () => setEpicFilter("all") }] : []),
    ...navProjects.map(pj => ({ name: `Switch project: ${pj.name}`, hint: "project", run: () => switchProject(pj.id) })),
    ...repos.slice(0,8).map(r => ({ name: `Filter repo: ${relRepo(r)}`, hint: "repo", run: () => setRepoFilter(r) })),
    { name: "Clear repo filter", hint: "all", run: () => setRepoFilter("all") },
  ].filter(c => c.name.toLowerCase().includes(paletteQ.toLowerCase()));

  return (
    <div className={`app mode-${appMode}`} onClick={() => { if(paletteOpen) setPaletteOpen(false); if(tabContextMenu) setTabContextMenu(null); if(explainCtxMenu) setExplainCtxMenu(null); }}>
      <div
        className="project-tabs-strip"
        onDragOver={e => {
          if (dragTabId) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }
        }}
        onDrop={e => {
          if (dragTabId) {
            e.preventDefault();
            handleMoveTabToEnd(dragTabId);
            activeDragRef.current = { type: null, id: null };
            setDragTabId(null);
            setDragOverTab(null);
          }
        }}
      >
        {navProjects.map(pj => {
          const isPjActive = activeProject?.id === pj.id;
          const isDraggingThis = dragTabId === pj.id;
          const isOverThis = dragOverTab?.id === pj.id;
          const overSide = isOverThis ? dragOverTab.side : null;

          return (
            <div
              key={pj.id}
              className={`project-tab ${isPjActive ? "active" : ""} ${pj.hidden ? "underground" : ""} ${isDraggingThis ? "tab-dragging" : ""} ${overSide === "left" ? "tab-drag-left" : overSide === "right" ? "tab-drag-right" : ""}`}
              draggable={renamingTabId !== pj.id}
              onDragStart={e => {
                activeDragRef.current = { type: "tab", id: pj.id };
                setDragTabId(pj.id);
                e.dataTransfer.setData("text/project-id", pj.id);
                e.dataTransfer.setData("text/plain", pj.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                activeDragRef.current = { type: null, id: null };
                setDragTabId(null);
                setDragOverTab(null);
              }}
              onDragOver={e => {
                if (dragTabId) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragTabId !== pj.id) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const mid = rect.left + rect.width / 2;
                    const side = e.clientX < mid ? "left" : "right";
                    if (dragOverTab?.id !== pj.id || dragOverTab?.side !== side) {
                      setDragOverTab({ id: pj.id, side });
                    }
                  } else {
                    if (dragOverTab !== null) setDragOverTab(null);
                  }
                }
              }}
              onDragLeave={e => {
                if (dragOverTab?.id === pj.id && e.currentTarget === e.target) {
                  setDragOverTab(null);
                }
              }}
              onDrop={async e => {
                e.preventDefault();
                e.stopPropagation();
                const fromId = activeDragRef.current.type === "tab" ? activeDragRef.current.id : (dragTabId || e.dataTransfer.getData("text/project-id") || e.dataTransfer.getData("text/plain"));
                const side = dragOverTab?.side || "left";
                activeDragRef.current = { type: null, id: null };
                setDragTabId(null);
                setDragOverTab(null);
                if (fromId && fromId !== pj.id) {
                  await handleTabReorder(fromId, pj.id, side);
                }
              }}
              onClick={() => { if (renamingTabId !== pj.id) switchProject(pj.id); }}
              onDoubleClick={() => { tabRenameCancelled.current = false; setRenamingTabId(pj.id); setTabNameDraft(pj.name); }}
              onContextMenu={e => { e.preventDefault(); setTabContextMenu({ x:e.clientX, y:e.clientY, projectId:pj.id }); }}
              title={`${pj.name}\nPrefix: ${pj.ticketPrefix || "JEF"}-*\nPrimary: ${pj.primaryPath || "(none)"}\nDrag left or right to reorder • Double-click to rename • Right-click for options`}
            >
              <span className="tab-icon">📁</span>
              {renamingTabId === pj.id ? (
                <input
                  className="tab-rename-input"
                  autoFocus
                  aria-label="Project name"
                  value={tabNameDraft}
                  size={Math.max(6, tabNameDraft.length + 1)}
                  onFocus={e => e.currentTarget.select()}
                  onChange={e => setTabNameDraft(e.target.value)}
                  onClick={e => e.stopPropagation()}
                  onDoubleClick={e => e.stopPropagation()}
                  onKeyDown={e => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.blur();
                    else if (e.key === "Escape") { tabRenameCancelled.current = true; setRenamingTabId(null); }
                  }}
                  onBlur={async () => {
                    if (tabRenameCancelled.current) return;
                    const name = tabRenameTarget(tabNameDraft, pj.name);
                    setRenamingTabId(null);
                    if (!name) return;
                    try { await api.renameProject(pj.id, name); await refresh(selectedId); } catch (err: any) { setErr(String(err?.message || err)); }
                  }}
                />
              ) : (
                <span className="tab-title">{pj.name}</span>
              )}
              {isPjActive && <span className="tab-badge">{stats.total}</span>}
              {isPjActive && (
                <span
                  className="tab-dots"
                  title="Configure project"
                  onClick={e => { e.stopPropagation(); setTabContextMenu({ x:e.clientX, y:e.clientY, projectId:pj.id }); }}
                >
                  ⚙
                </span>
              )}
            </div>
          );
        })}

        <button className="add-tab-btn" title="Create new project..." onClick={()=>setShowProjectForm(true)}>+</button>
        {hiddenBoards > 0 && (
          <button
            type="button"
            className={`underground-toggle ${showUnderground ? "on" : ""}`}
            aria-pressed={showUnderground}
            title={showUnderground ? "Hide the Underground boards again" : `Show ${hiddenBoards} Underground board${hiddenBoards === 1 ? "" : "s"} (private, hidden by default)`}
            onClick={() => setShowUnderground(v => !v)}
          >
            ⛏ {hiddenBoards}
          </button>
        )}
        <div className="project-tabs-actions" onClick={e => e.stopPropagation()}>
          <button
            type="button"
            className="ghost theme-toggle-btn"
            style={priorityDockOpen ? { borderColor: "var(--accent)", color: "var(--accent)", background: "var(--accent-soft)" } : undefined}
            onClick={() => setPriorityDockOpen(v => !v)}
            title="Toggle global right-side Priority Board across all boards (Alt+P)"
            aria-pressed={priorityDockOpen}
          >
            📌 {activePriorityCount > 0 ? activePriorityCount : "Priorities"}
          </button>
          <button
            type="button"
            className="ghost theme-toggle-btn"
            onClick={() => {
              const nextMode: SoundMode = soundSettings.mode === "off" ? "subtle" : "off";
              const next = { ...soundSettings, mode: nextMode };
              setSoundSettings(next);
              if (nextMode !== "off") playSound("waiting", next, { force: true });
            }}
            title={`Sound alerts: ${soundSettings.mode} (click to ${soundSettings.mode === "off" ? "enable subtle chimes" : "mute"} · configure in Settings)`}
            aria-label={soundSettings.mode === "off" ? "Enable sound alerts" : "Mute sound alerts"}
          >
            {soundSettings.mode === "off" ? "🔇" : soundSettings.mode === "retro" ? "🔊 8-bit" : "🔊"}
          </button>
          <button
            type="button"
            className="ghost theme-toggle-btn"
            onClick={() => setThemePref(cycleThemePreference(themePref))}
            title={
              themePref === "live" && livePhase
                ? `Live theme (${DAY_PHASE_INFO[livePhase].label} · follows hour of day) — click to switch to Light`
                : themePref === "dark"
                  ? "Dark theme — click to switch to Live (hour of day)"
                  : "Light theme — click to switch to Dark"
            }
            aria-label="Cycle colour theme between Light, Dark, and Live time of day"
          >
            {themePref === "live" && livePhase
              ? `${DAY_PHASE_INFO[livePhase].icon} Live · ${DAY_PHASE_INFO[livePhase].label}`
              : resolvedTheme === "dark"
                ? "☾ Dark"
                : "☀ Light"}
          </button>
        </div>
      </div>

      <div className="topbar" onClick={e => e.stopPropagation()}>
        <div className="brand"><span className="brand-mark" /> Jefecito <small>{modeCopy(appMode).subtitle}</small></div>
        <div className="seg-toggle app-mode-toggle" role="group" aria-label="App mode">
          {APP_MODES.map(m => (
            <button key={m.key} type="button" className={appMode === m.key ? "active" : ""} title={m.hint} onClick={() => setAppMode(m.key)}>{m.label}</button>
          ))}
        </div>
        <div className="search"><input placeholder={modeCopy(appMode).searchPlaceholder} value={q} onChange={e => setQ(e.target.value)} /></div>
        {devChrome && (
        <select value={repoFilter} onChange={e => setRepoFilter(e.target.value)}>
          <option value="all">All repos</option>
          {repos.map(r => <option key={r} value={r}>{relRepo(r)}</option>)}
        </select>
        )}
        {(epicSummaries.length > 0 || epicFilter !== "all") && (
          <select value={epicFilter} onChange={e => setEpicFilter(e.target.value)} title="Filter by epic">
            <option value="all">All epics</option>
            <option value="__standalone__">Standalone tasks</option>
            {epicSummaries.map(s => (
              <option key={s.epic.id} value={s.epic.id}>
                {s.epic.id} · {s.epic.title.slice(0, 28)}{s.epic.title.length > 28 ? "…" : ""}
              </option>
            ))}
          </select>
        )}
        <button className="ghost" onClick={() => openBoardSettings()} title="Configure board columns & workflow">⚙ Settings</button>
        {devChrome && <button className="ghost" onClick={() => setShowProjectPaths(true)}>Paths</button>}
        <button className="ghost" onClick={() => openBulkAdd()} title="Mass add or import tickets from list, Markdown, CSV, or JSON">+ Bulk</button>
        <button className="primary" onClick={() => setShowNewTask(true)}>+ Task</button>
        <div className="seg-toggle workspace-toggle" role="group" aria-label="Workspace view">
          <button type="button" className={workspaceView === "boards" ? "active" : ""} title="Boards and the Priority Board's goals" onClick={() => setWorkspaceView("boards")}>▦ Boards</button>
          <button type="button" className={workspaceView === "calendar" ? "active" : ""} title="Program calendar: periods with their goals and tickets" onClick={() => { setWorkspaceView("calendar"); refreshPriorityBoard(); }}>📅 Calendar</button>
        </div>
      </div>

      {cardMenu && (() => {
        const targets = cardMenu.ids.map(id => taskById.get(id)).filter((x): x is Task => !!x);
        if (!targets.length) return null;
        const finished = new Set(statuses.filter(s => s.isDone || s.isCancelled).map(s => s.key));
        const after = async (work: Promise<unknown>[]) => { try { await Promise.all(work); } catch (e: any) { setErr(String(e?.message || e)); } refresh(selectedId); };
        return (
          <CardMenu
            x={cardMenu.x}
            y={cardMenu.y}
            targets={targets}
            statuses={statuses}
            epics={feat("epics") ? projectTasks.filter(t => t.kind === "epic" && !t.archivedAt) : []}
            projects={projects}
            onClose={() => setCardMenu(null)}
            actions={{
              setStatus: status => after(targets.map(t => api.updateTask(t.id, { status }))),
              setPriority: priority => after(targets.map(t => api.updateTask(t.id, { priority }))),
              setEpic: epicId => after(targets.map(t => api.setTaskParent(t.id, epicId))),
              setProject: projectId => moveTasksToProject(targets.map(t => t.id), projectId),
              archive: canArchiveAll(targets, finished) && !targets.some(t => t.archivedAt)
                ? () => after([stopTerminalsOf(targets.map(t => t.id)), api.setTasksArchived(targets.map(t => t.id), true)]).then(() => setMultiIds([]))
                : null,
              merge: targets.length > 1 ? () => setMergeIds(targets.map(t => t.id)) : null,
              clear: () => setMultiIds([]),
            }}
          />
        );
      })()}
      {mergeIds && (() => {
        const tasksToMerge = mergeIds.map(id => taskById.get(id)).filter((x): x is Task => !!x);
        const keep0 = defaultKeep(tasksToMerge);
        if (tasksToMerge.length < 2 || !keep0) return null;
        const cancelled = statuses.find(s => s.isCancelled);
        return (
          <MergeDialog
            tasks={tasksToMerge}
            initialKeep={keep0}
            cancelledLabel={cancelled?.label || "Cancelled"}
            onCancel={() => setMergeIds(null)}
            onConfirm={async keepId => {
              const others = mergeIds.filter(id => id !== keepId);
              const r = await api.mergeTasks(keepId, others);
              await stopTerminalsOf(r?.merged ?? []);
              setMergeIds(null);
              setMultiIds([]);
              await refresh(keepId);
            }}
          />
        );
      })()}
      {multiIds.length > 1 && !cardMenu && !mergeIds && (
        <div className="multi-bar" role="status">
          <b>{multiIds.length} selected</b>
          <span className="muted">Right-click a selected card for actions · Ctrl-click to add or remove · Shift-click for a range</span>
          <button className="ghost" onClick={() => setMergeIds(multiIds)}>Merge…</button>
          <button className="ghost" onClick={() => setMultiIds([])} title="Esc">Clear</button>
        </div>
      )}
      {previewTask && (
        <ScreenPreview
          taskId={previewTask.id}
          title={previewTask.title}
          onClose={() => setPreviewTask(null)}
          onOpenTab={() => { const id = previewTask.id; setPreviewTask(null); chooseTab("screens", id); selectTask(id); }}
        />
      )}

      <div className={`workspace-frame ${workspaceView === "calendar" ? "show-calendar" : ""}`}>
      {workspaceView === "calendar" && (
        <CalendarView
          goals={priorityBoard.goals}
          tasks={globalTasks.length > 0 ? globalTasks : projectTasks}
          projects={projects}
          onOpenTask={taskId => { setWorkspaceView("boards"); openAnyTask(taskId); }}
        />
      )}
      <div ref={layoutRef} className={`layout ${selected || (columnPanelKey && scope === "tasks") ? "" : "no-detail"} ${resizingPanel || resizingRail || resizingDock ? "resizing" : ""} ${resizingPanel && panelStacked ? "resizing-rows" : ""}`} style={{ ["--detail-w" as any]: `${panelWidth}px`, ["--rail-w" as any]: `${railWidth}px`, ...(panelHeight === null ? {} : { ["--detail-h" as any]: `${panelHeight}px` }) }}>
        <div
          className="rail-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the left bar"
          aria-valuenow={railWidth}
          title="Drag to resize the left bar · double-click to reset"
          onPointerDown={startRailResize}
          onDoubleClick={() => setRailWidth(DEFAULT_RAIL_WIDTH)}
        />
        <aside className="rail">
          {([
            ["inbox", "Inbox", railCounts.inbox, railCounts.inboxGates > 0 ? `${railCounts.inboxGates} confirmation gate(s) waiting` : "Confirmation gates, blocked tickets, and untriaged backlog"],
            ["now", "Now", railCounts.now, "Active work in motion (in progress, review, blocked, or claimed)"],
            ["epics", "Epics", railCounts.epics, "Feature rollups and child task progress"],
            ["tasks", "Tasks", railCounts.tasks, "All open tickets (switch between Board, List and Office 3D in header)"],
            ["delivery", "Delivery", null, "In flight, promotion matrix, and commit graph across repos"],
            ["hq", "HQ 3D", liveWorkersOnBoard(projectTasks.map(t => t.id), runningTerminals, Object.keys(terminalTails)), "3D voxel building of all boards (floors) and live agents (desks). The count is this board's workers"],
          ] as const).filter(([k]) => (k !== "epics" || feat("epics")) && (k !== "delivery" || feat("git")) && (k !== "hq" || feat("terminal"))).map(([k, label, count, hint]) => (
            <button
              key={k}
              className={`nav-item ${scope === k ? "active" : ""}`}
              title={hint}
              onClick={() => {
                if (k === "hq") { setOfficeStartMode("floor"); setOfficeModeVersion(v => v + 1); }
                setScope(k);
              }}
            >
              <span>{label}</span>
              {count !== null && (
                <span className={`nav-count ${k === "inbox" && railCounts.inboxGates > 0 ? "alert" : ""}`}>
                  {k === "inbox" && railCounts.inboxGates > 0 ? `⏳ ${count}` : count}
                </span>
              )}
            </button>
          ))}
          <div className="rail-sep" />
          <button
            className={`nav-item ${scope === "archive" ? "active" : ""}`}
            title="Completed and cancelled tickets"
            onClick={() => setScope("archive")}
          >
            <span>Archive</span>
            <span className="nav-count">{railCounts.archive}</span>
          </button>
          <button
            className="nav-item"
            title="Deleted tickets: restore them, or delete for good"
            onClick={() => setShowTrash(true)}
          >
            <span>🗑 Trash</span>
          </button>
          {err && <div style={{marginTop:8, padding:8, border:"1px solid #E8B4AE", background:"#FDF1EF", color:"#8A1C13", borderRadius:4, fontSize:11}}>{err}</div>}
          {showAiUsage && (
            <AiUsagePanel
              rows={aiUsageRows}
              scope={usageScope}
              onScope={setUsageScope}
              onOpenTask={openTicketTerminal}
              describe={describeTicket}
            />
          )}
        </aside>

        <main className="main">
          <div className="main-head">
            <div className="main-head-left">
              <strong style={{fontSize:14}}>{({inbox:"Inbox",now:"Now",epics:"Epics",tasks:"Tasks",delivery:"Delivery",hq:"HQ 3D",archive:"Archive"} as Record<NavScope, string>)[scope]}</strong>
              {scope === "inbox" && <span className="pill">{inboxItems.length} needing attention</span>}
              {scope === "epics" && <span className="pill">{railCounts.epics} active</span>}
              {(scope === "now" || scope === "tasks" || scope === "archive") && <span className="pill">{visible.length} tasks</span>}
              <span className="pill">{activeProject?.name || "Project"}</span>
              <button
                type="button"
                className={`updates-button ${feedUnread ? "has-unread" : ""}`}
                aria-expanded={feedOpen}
                onClick={() => setFeedOpen(o => !o)}
                title="What agents and scripts did on this board: plans, notes, screenshots, column moves, approval requests"
              >🔔 Updates{feedUnread ? <b> {feedUnread}</b> : null}</button>
              {(stuckCount > 0 || stuckFilter) && (
                <button
                  type="button"
                  className={`live-badge stuck ${stuckFilter ? "active" : ""}`}
                  aria-pressed={stuckFilter}
                  onClick={() => setStuckFilter(f => !f)}
                  title={`In an active column with no activity for 3+ days and no terminal running. ${stuckFilter ? "Click to show every ticket again." : "Click to show only these tickets."}`}
                >{stuckCount} stuck{stuckFilter ? " ×" : ""}</button>
              )}
              {feedOpen && activeProject && (
                <UpdatesFeed
                  items={feed}
                  seen={feedSeen}
                  opened={feedOpened}
                  statusLabel={key => statuses.find(s => s.key === key)?.label || key}
                  onClose={() => setFeedOpen(false)}
                  onMarkAll={() => {
                    const top = feed.reduce((m, i) => Math.max(m, i.id), feedSeen);
                    setFeedSeen(top);
                    setFeedOpened(new Set());
                    saveFeedSeen(localStorage, activeProject.id, top);
                  }}
                  onOpen={item => {
                    setFeedOpened(s => new Set(s).add(item.id));
                    const tab = feedTab(item.eventType);
                    rememberTab(localStorage, item.taskId, tab);
                    if (selectedId === item.taskId) setDetailTab(tab); else selectTask(item.taskId);
                    setFeedOpen(false);
                  }}
                />
              )}
              {feat("terminal") && (() => {
                const shownIds = boardTasks.map(t => t.id);
                const c = attentionSummary(terminalTails, shownIds);
                if (!c.working && !c.waiting && !c.plan && !c.limit && !c.idle && !liveFilter) return null;
                const chip = (state: TerminalState, label: string, hint: string) => {
                  const n = c[state];
                  if (!n && liveFilter !== state) return null;
                  const hidden = hiddenLiveIds(terminalTails, tasks.map(t => t.id), shownIds, state);
                  const active = liveFilter === state;
                  return (
                    <button
                      type="button"
                      className={`live-badge ${state} ${active ? "active" : ""}`}
                      aria-pressed={active}
                      onClick={() => setLiveFilter(active ? null : state)}
                      title={`${hint}. ${active ? "Click to show every ticket again." : "Click to show only these tickets."}${hidden.length ? ` Not counted, not on this view (archived, filtered or folded): ${hidden.join(", ")}.` : ""}`}
                    >
                      {n} {label}{active ? " ×" : ""}
                    </button>
                  );
                };
                return (
                  <span className="live-summary" title="Live status of the ticket terminals on this view">
                    {chip("limit", "at limit", "Stopped at a usage or rate limit: hand these tickets to another harness")}
                    {chip("waiting", "need you", "Stopped on a question or confirmation")}
                    {chip("plan", "plan ready", "Proposed a plan and waiting for approval")}
                    {chip("working", "working", "Printing output right now")}
                    {chip("idle", "idle", "Terminal open but quiet")}
                  </span>
                );
              })()}
              {epicFilter !== "all" && (
                <span className="pill" style={{ borderColor: "#D6BCFA", color: "#6B46C1", display: "inline-flex", alignItems: "center", gap: 4 }}>
                  {epicFilter === "__standalone__" ? "Standalone" : `Epic: ${activeEpic?.id || epicFilter}`}
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: "0 2px", fontSize: 11, lineHeight: 1, border: 0, color: "#6B46C1" }}
                    onClick={() => setEpicFilter("all")}
                    title="Clear epic filter"
                  >
                    ×
                  </button>
                </span>
              )}
              {repoFilter !== "all" && <span className="pill">{relRepo(repoFilter)}</span>}
            </div>
            <div className="kbar">
              {(scope === "tasks" || scope === "now") && (
                <>
                  <div className="seg-toggle" role="group" aria-label="Task layout">
                    <button type="button" className={layout === "board" ? "active" : ""} onClick={() => setLayout("board")}>Board</button>
                    <button type="button" className={layout === "list" ? "active" : ""} onClick={() => setLayout("list")}>List</button>
                    {feat("terminal") && (
                      <button
                        type="button"
                        className={layout === "office" ? "active" : ""}
                        onClick={() => { setOfficeStartMode("floor"); setOfficeModeVersion(v => v + 1); setLayout("office"); }}
                        title="3D voxel office floor for this board's active terminals"
                      >
                        Office 3D
                      </button>
                    )}
                  </div>
                  {layout === "board" && epicSummaries.length > 0 && feat("epics") && (
                    <button
                      type="button"
                      className={groupBy === "epic" ? "primary" : "ghost"}
                      style={{ padding: "4px 9px", fontSize: 12 }}
                      onClick={() => setGroupBy(g => (g === "epic" ? "none" : "epic"))}
                      title="Group board columns into horizontal swimlanes by epic"
                    >
                      {groupBy === "epic" ? "Swimlanes: Epic" : "Swimlanes"}
                    </button>
                  )}
                </>
              )}
              {(scope === "tasks" || scope === "now") && (
                <div className="show-kinds" role="group" aria-label="Show on the board">
                  <span className="muted">Show</span>
                  {CARD_KINDS.filter(k => k.key !== "epic" || feat("epics")).map(k => (
                    <label key={k.key}>
                      <input type="checkbox" checked={showKinds[k.key]} onChange={e => setShowKind(k.key, e.target.checked)} />
                      {k.label}
                    </label>
                  ))}
                  <label className="show-top-level" title="Only tickets without a parent: epics and tasks that stand alone. Hides tasks inside an epic and subtasks.">
                    <input
                      type="checkbox"
                      checked={topLevelOnly}
                      onChange={e => { setTopLevelOnly(e.target.checked); if (activeProject?.id) saveTopLevelOnly(activeProject.id, e.target.checked); }}
                    />
                    Top level only
                  </label>
                </div>
              )}
              {scope === "delivery" && feat("git") && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => { setOfficeStartMode("factory"); setOfficeModeVersion(v => v + 1); setScope("hq"); }}
                  title="Open 3D multi-repo Factory Production Lines (Local floor -> Cloud sky deck)"
                >
                  🏭 3D Factory
                </button>
              )}
              <button className="ghost" onClick={() => { setPaletteOpen(true); setPaletteQ(""); }}>Ctrl+K</button>
            </div>
          </div>
          <div className={`content ${officeOpen ? "office-mode" : ""}`}>
            {officeOpen ? (
              <Suspense fallback={<div className="board-loading muted" style={{padding:20}}>Opening 3D voxel office…</div>}>
                <OfficeView
                  onOpenTrash={() => setShowTrash(true)}
                  onOpenResearch={() => setShowResearch(true)}
                  proposalsWaiting={allProjectTasks.filter(t => t.kind === "proposal" && t.projectId === activeProjectId && !t.archivedAt).length}
                  curiosityEnabled={Boolean(activeProject?.curiosityEnabled)}
                  onToggleUnderground={() => setShowUnderground(v => !v)}
                  ticketPrs={ticketPrs}
                  pendingGates={approvals.filter(a => a.status === "pending" && a.projectId === activeProjectId).length}
                  projects={navProjects}
                  activeProjectId={activeProjectId}
                  activeProjectTasks={projectTasks}
                  terminalTails={terminalTails}
                  runningTerminals={runningTerminals}
                  selectedTaskId={selectedId}
                  taskSignals={taskDeskSignals}
                  theme={resolvedTheme}
                  dayPhase={livePhase}
                  initialMode={officeStartMode}
                  modeVersion={officeModeVersion}
                  showFactory={feat("git")}
                  onSelectProject={pid => { void switchProject(pid); }}
                  onOpenTicketTerminal={openTicketTerminal}
                  onOpenTaskTab={async (taskId, tab) => {
                    const here = allProjectTasks.find(t => t.id === taskId) || tasks.find(t => t.id === taskId);
                    if (!here) {
                      const fetched = await api.getTask(taskId).catch(() => null);
                      if (fetched) {
                        if (fetched.projectId && fetched.projectId !== activeProjectId) {
                          await switchProject(fetched.projectId);
                        } else {
                          setAllProjectTasks(prev => (prev.some(x => x.id === fetched.id) ? prev : [...prev, fetched]));
                        }
                      }
                    }
                    rememberTab(localStorage, taskId, tab);
                    await selectTask(taskId);
                    setDetailTab(tab);
                  }}
                  onPreviewScreens={(taskId, title) => {
                    const t = tasks.find(x => x.id === taskId);
                    if (t && markSeen(localStorage, t, "screens")) setSeenActivity(readSeen(localStorage));
                    setPreviewTask({ id: taskId, title });
                  }}
                />
              </Suspense>
            ) : scope === "delivery" ? (activeProject
              ? <GraphView
                  projectId={activeProject.id}
                  tasks={tasks}
                  query={q || (activeEpic ? activeEpic.id : "")}
                  statusMeta={smap}
                  onOpen={selectTask}
                  initialMode={graphInitialMode}
                  modeVersion={graphModeVersion}
                />
              : <div className="empty">Open a project to see its delivery graph.</div>
            ) : scope === "inbox" ? (
              <InboxView
                items={inboxItems}
                statuses={statuses}
                statusMap={smap}
                allTasks={projectTasks}
                selectedId={selectedId}
                onSelect={selectTask}
                onMoveStatus={(id, status) => patch(id, { status })}
                onDecideGate={async (ap, decision) => {
                  await api.decideTaskApproval(ap.id, decision, "");
                  showToast(decision === "approved" ? `Approved ${ap.gateKey} (${ap.targetBranch || ap.id})` : `Requested changes on ${ap.id}`);
                  await refresh(selectedId);
                }}
                onOpenTasks={() => setScope("tasks")}
              />
            ) : scope === "epics" ? (activeProject
              ? <EpicsView
                  projectId={activeProject.id}
                  allTasks={projectTasks}
                  filteredTasks={tasks}
                  statuses={statuses}
                  statusMap={smap}
                  approvals={approvals}
                  selectedId={selectedId}
                  defaultRepoPath={(repoFilter !== "all" ? repoFilter : "") || activeProject.primaryPath || ""}
                  onSelect={selectTask}
                  onChanged={sid => refresh(sid)}
                  onMoveStatus={(id, status) => patch(id, { status })}
                  onOpenBoardForEpic={epicId => { setEpicFilter(epicId); setScope("tasks"); setLayout("board"); }}
                  onOpenDeliveryForEpic={epicId => {
                    setEpicFilter(epicId);
                    setGraphInitialMode("matrix");
                    setGraphModeVersion(v => v + 1);
                    setScope("delivery");
                  }}
                  onOpenStandalone={() => { setEpicFilter("__standalone__"); setScope("tasks"); setLayout("board"); }}
                />
              : <div className="empty">Open a project to manage epics.</div>
            ) : (() => {
              const orphan = visible.filter(t => !smap[t.status]);
              const cols = (scope === "tasks" ? boardStatuses : scope === "now" ? nowBoardStatuses(statuses, visible) : doneKeys) as string[];
              const renderCols = orphan.length ? [...cols, "__orphan__"] : cols;
              const isBoardView = layout === "board" && (scope === "tasks" || scope === "now");
              const empty = visible.length === 0 && !isBoardView;
              // Cards can be dropped between each other to set a column's manual order,
              // except inside epic swimlanes where columns are per-lane (status only).
              const canReorderCards = groupBy !== "epic";

              const renderCard = (t: Task, isOrphan: boolean) => (
                <div
                  key={t.id}
                  data-task-id={t.id}
                  className={`card ${selectedId===t.id?"selected":""} ${multiIds.includes(t.id)?"multi":""} ${dragId===t.id?"dragging":""} ${canReorderCards && dragId && dragOverCard?.id===t.id ? (dragOverCard.side==="before"?"drop-before":"drop-after") : ""}`}
                  draggable
                  onDragStart={e => {
                    activeDragRef.current = { type: "task", id: t.id };
                    setDragId(t.id);
                    setDragCol(null);
                    setDragOverCard(null);
                    e.dataTransfer.setData("text/task-id", t.id);
                    e.dataTransfer.setData("text/plain", t.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    activeDragRef.current = { type: null, id: null };
                    setDragId(null);
                    setDragOverCol(null);
                    setDragOverCard(null);
                  }}
                  onDragOver={e => {
                    if (isOrphan) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (!canReorderCards || activeDragRef.current.type !== "task" || activeDragRef.current.id === t.id) return;
                    e.stopPropagation();
                    const side = dropSide(e.clientY, e.currentTarget.getBoundingClientRect());
                    if (dragOverCard?.id !== t.id || dragOverCard?.side !== side) setDragOverCard({ id: t.id, side });
                  }}
                  onDragLeave={e => {
                    if (e.currentTarget === e.target && dragOverCard?.id === t.id) setDragOverCard(null);
                  }}
                  onDrop={async e => {
                    if (!canReorderCards || isOrphan) return;
                    const rawPlain = e.dataTransfer.getData("text/plain");
                    if (activeDragRef.current.type === "col" || rawPlain?.startsWith("jefecito-col:")) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const draggedId = activeDragRef.current.type === "task" ? activeDragRef.current.id : (e.dataTransfer.getData("text/task-id") || dragId || rawPlain);
                    const side = dragOverCard?.id === t.id ? dragOverCard.side : dropSide(e.clientY, e.currentTarget.getBoundingClientRect());
                    activeDragRef.current = { type: null, id: null };
                    setDragId(null);
                    setDragCol(null);
                    setDragOverCard(null);
                    setDragOverCol(null);
                    if (draggedId) await moveCard(t.status, draggedId, t.id, side);
                  }}
                  onClick={e => {
                    if (e.ctrlKey || e.metaKey) { setMultiIds(m => toggleSelected(m, t.id, selectedId)); setMultiAnchor(t.id); return; }
                    if (e.shiftKey) {
                      const ordered = Array.from(document.querySelectorAll<HTMLElement>(".card[data-task-id]")).map(el => el.dataset.taskId!);
                      setMultiIds(rangeSelected(ordered, multiAnchor ?? selectedId, t.id));
                      return;
                    }
                    setMultiIds([]);
                    setMultiAnchor(t.id);
                    selectTask(t.id);
                  }}
                  onContextMenu={e => {
                    e.preventDefault();
                    const ids = menuTargets(multiIds, t.id);
                    if (!multiIds.includes(t.id)) setMultiIds([]);
                    setCardMenu({ x: e.clientX, y: e.clientY, ids });
                  }}
                >
                  {(() => {
                    const title = <div className="card-title" title={t.title}>{t.kind === "epic" && <span className="badge" style={{marginRight:4,borderColor:"#7c3aed",color:"#7c3aed"}}>epic</span>}{t.kind === "proposal" && <span className="badge" title="Research proposal from an agent: accept it in the Research lab" style={{marginRight:4,borderColor:"#059669",color:"#059669"}}>🔬 proposal</span>}{t.title}</div>;
                    const thumb = feat("screens") ? cardThumbIds(t, cardScreens) : null;
                    if (!thumb) return title;
                    return (
                      <div className="card-title-row">
                        {title}
                        <CardThumb main={thumb.main} before={thumb.before} onOpen={() => setPreviewTask({ id: t.id, title: t.title })} />
                      </div>
                    );
                  })()}
                  {(() => {
                    const pr = epicProgress(t);
                    if (!pr) return null;
                    return (
                      <div title={`${pr.done} of ${pr.total} children done`} style={{display:"flex",alignItems:"center",gap:6,fontSize:11,margin:"2px 0"}}>
                        <div style={{flex:1,height:4,background:"var(--border)",borderRadius:2}}><div style={{width:`${pr.pct}%`,height:4,background:"var(--green)",borderRadius:2}} /></div>
                        <span className="muted">{pr.done}/{pr.total}</span>
                      </div>
                    );
                  })()}
                  {!showKinds.subtask && t.kind !== "epic" && (() => {
                    const sub = subtasksOf(t.id, projectTasks, s => doneStatusKeys.has(s));
                    if (!sub.items.length) return null;
                    const open = openSubtasks.has(t.id);
                    return (
                      <div className="subtask-chip-wrap">
                        <button
                          type="button"
                          className="subtask-chip"
                          aria-expanded={open}
                          onClick={e => {
                            e.stopPropagation();
                            setOpenSubtasks(prev => { const n = new Set(prev); if (open) n.delete(t.id); else n.add(t.id); return n; });
                          }}
                        >
                          {open ? "▾" : "▸"} {sub.items.length} subtask{sub.items.length === 1 ? "" : "s"} · {sub.done} done
                        </button>
                        {open && (
                          <ul className="subtask-list">
                            {visibleSubtasks(sub.items).shown.map(s => (
                              <li key={s.id} className={doneStatusKeys.has(s.status) ? "done" : ""} onClick={e => { e.stopPropagation(); selectTask(s.id); }} title={`Open ${s.id}: ${s.title}`}>
                                <span className="mono muted">{s.id}</span> {s.title}
                              </li>
                            ))}
                            {visibleSubtasks(sub.items).hidden > 0 && <li className="subtask-more muted" title="Open the ticket to see every subtask">+{visibleSubtasks(sub.items).hidden} more</li>}
                          </ul>
                        )}
                      </div>
                    );
                  })()}
                  <div className="card-meta">
                    {stepChip(t) && <span className={`card-steps ${t.stepDone === t.stepCount ? "all-done" : ""}`} title={`${t.stepDone || 0} of ${t.stepCount} steps done`}>{stepChip(t)}</span>}
                    {t.parentId && groupBy !== "epic" && <span className="card-parent" title={`Part of ${t.parentId}${taskById.get(t.parentId)?.title ? ": " + taskById.get(t.parentId)?.title : ""}`}>{parentLabel(t, taskById)}</span>}
                    <PriorityBadge priority={t.priority} quiet />
                    <span className="mono">{t.id}</span>
                    {feat("git") && t.repoPath && <span title={t.repoPath}>{relRepo(t.repoPath)}</span>}
                    {feat("git") && (() => {
                      const pr = ticketPrs[t.id];
                      const chip = prChip(pr, t.branch);
                      if (!chip) return null;
                      return pr
                        ? <button type="button" className={`pr-chip ${chip.tone}`} title={`${chip.title} · click to open on GitHub`} onClick={e => { e.stopPropagation(); api.openExternalUrl(pr.url).catch(() => {}); }}>{chip.text}</button>
                        : <span className={`pr-chip ${chip.tone}`} title={chip.title}>{chip.text}</span>;
                    })()}
                    {(() => {
                      const st = statuses.find(s => s.key === t.status);
                      if (!st || st.isDone || st.isCancelled) return null;
                      const days = daysSince(t.statusSince || t.createdAt, nowTick);
                      const stuck = stuckOf(t);
                      if (days < 1 && !stuck) return null;
                      const quiet = daysSince(t.lastActivityAt || t.updatedAt, nowTick);
                      return (
                        <span className={`age-badge ${stuck ? "stuck" : ""}`} title={`In ${st.label} for ${days} day${days === 1 ? "" : "s"}; last activity ${quiet === 0 ? "today" : `${quiet} day${quiet === 1 ? "" : "s"} ago`}${stuck ? ". Stuck: no activity and no terminal running" : ""}`}>
                          {stuck ? "⚠ stuck " : "⏱ "}{ageLabel(days)}
                        </span>
                      );
                    })()}
                    {isOrphan && <span className="badge" style={{borderColor:"#F2C6C2",background:"#FFF1F0",color:"#B42318"}}>{t.status}</span>}
                  </div>
                  {(() => {
                    const chips = cardChips(seenActivity, t, { mode: appMode, plan: feat("plan"), screens: feat("screens") });
                    if (!chips.length) return null;
                    return (
                      <div className="card-meta">
                        {chips.map(c => (
                          <button key={c.kind} type="button" className={`news-chip ${c.kind}`} title={`${c.title} · click to open it`}
                            onClick={e => { e.stopPropagation(); rememberTab(localStorage, t.id, c.tab); setSelectedId(t.id); setDetailTab(c.tab); }}>
                            {c.label}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                  {t.claimedBy && <div className="card-meta"><span className="badge" style={{borderColor:"#F0C9B5",background:"#FFF4ED",color:"#9A3412"}}>claimed: {t.claimedBy}</span></div>}
                  {feat("terminal") && t.preferredHarness && (
                    <div className="card-meta">
                      <span
                        className="badge"
                        style={t.preferredHarness === "emiliano" || t.preferredHarness === "local"
                          ? { borderColor: "#99F6E4", background: "#F0FDFA", color: "#0F766E" }
                          : { borderColor: "#C7D2FE", background: "#EEF2FF", color: "#3730A3" }}
                        title="Assigned target harness / model for this ticket"
                      >
                        {t.preferredHarness === "emiliano" || t.preferredHarness === "local"
                          ? `🤖 Emiliano${t.preferredModel ? ` · ${t.preferredModel}` : ""}`
                          : `⚡ ${HARNESS_LAUNCHERS.find(h => h.key === t.preferredHarness)?.label || t.preferredHarness}`}
                      </span>
                    </div>
                  )}
                  {feat("terminal") && terminalTails[t.id] && (() => {
                    const tail = terminalTails[t.id];
                    const st = liveStatus(tail);
                    const open = (e: { stopPropagation: () => void }) => { e.stopPropagation(); rememberTab(localStorage, t.id, "terminal"); setSelectedId(t.id); setDetailTab("terminal"); };
                    return (
                      <>
                        <div className="card-meta"><button type="button" className={`live-badge ${st.tone}`} title={`${st.title} · click to open the terminal`} onClick={open}>{st.label}</button></div>
                        {previewLines > 0 && tail.lines.length > 0 && (
                          <pre className="card-term" title="Live terminal output · click to open the terminal" onClick={open}>{tail.lines.join("\n")}</pre>
                        )}
                      </>
                    );
                  })()}
                  {(() => {
                    const pending = approvals.find(a => a.taskId === t.id && a.status === "pending");
                    if (!pending) return null;
                    return (
                      <div className="card-meta">
                        <span className="gate-card-badge">⏳ Confirm {pending.targetBranch || pending.gateKey}</span>
                      </div>
                    );
                  })()}
                </div>
              );

              if (empty) {
                return <div className="empty">No tasks in this view. Add one above or clear filters.</div>;
              }
              if (!isBoardView) {
                return (
                  <table className="table">
                    <thead><tr><th>ID</th><th>Title</th><th>Status</th><th>P</th><th>Repo</th><th>Harness</th><th>Updated</th>{scope==="archive" && <th>Board</th>}</tr></thead>
                    <tbody>
                      {(scope==="archive" ? newestFinishedFirst(visible) : visible).map(t => (
                        <tr key={t.id} className={selectedId===t.id?"selected":""} onClick={() => selectTask(t.id)}>
                          <td className="mono">{t.id}</td>
                          <td>
                            {t.kind === "epic" && <span className="badge" style={{marginRight:6,borderColor:"#7c3aed",color:"#7c3aed"}}>epic</span>}
                            {t.kind === "proposal" && <span className="badge" style={{marginRight:6,borderColor:"#059669",color:"#059669"}}>🔬 proposal</span>}
                            {t.parentId && <span className="mono muted" style={{marginRight:6}} title={`Part of ${t.parentId}`}>↳</span>}
                            {t.title}
                            {(() => { const pr = epicProgress(t); return pr ? <span className="badge" style={{marginLeft:6}} title="children done">{pr.done}/{pr.total}</span> : null; })()}
                            {t.claimedBy && <span className="badge" style={{marginLeft:6}}>claimed</span>}
                          </td>
                          <td><span className="status-dot" style={{background:smap[t.status]?.color||"#999"}} />{smap[t.status]?.label||t.status}</td>
                          <td><PriorityBadge priority={t.priority} quiet /></td>
                          <td className="mono" title={t.repoPath}>{relRepo(t.repoPath)}</td>
                          <td className="mono">{t.sourceHarness || "-"}</td>
                          <td className="mono muted">{fmtDate(t.updatedAt)}</td>
                          {scope==="archive" && (
                            <td className="archive-board-cell">
                              {isArchivedTask(t, smap[t.status]) ? (
                                <>
                                  <span className="muted" title={`Sent to Archive ${t.archivedAt}`}>Archived {fmtDate(t.archivedAt)}</span>
                                  <button
                                    className="ghost"
                                    title="Put this ticket back on the board (it keeps its status)"
                                    onClick={async e => { e.stopPropagation(); await api.setTasksArchived([t.id], false); await refresh(selectedId); }}
                                  >
                                    ↩ Restore
                                  </button>
                                </>
                              ) : <span className="muted">On board</span>}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              }

              if (groupBy === "epic" && swimlanes.length > 0) {
                return (
                  <div className="swimlanes">
                    {swimlanes.map(lane => {
                      const isLaneOpen = !collapsedLanes[lane.id];
                      const laneGrouped: Record<string, Task[]> = {};
                      for (const s of cols) laneGrouped[s] = [];
                      const laneOrphan: Task[] = [];
                      for (const t of lane.tasks) {
                        if (!smap[t.status]) laneOrphan.push(t);
                        else (laneGrouped[t.status] ||= []).push(t);
                      }
                      const laneCols = laneOrphan.length ? [...cols, "__orphan__"] : cols;
                      return (
                        <div key={lane.id} className="swimlane">
                          <div className="swimlane-head">
                            <div className="swimlane-head-left">
                              <button
                                type="button"
                                className="ghost epic-chevron"
                                onClick={() => setCollapsedLanes(c => ({ ...c, [lane.id]: isLaneOpen }))}
                                title={isLaneOpen ? "Collapse swimlane" : "Expand swimlane"}
                              >
                                {isLaneOpen ? "▾" : "▸"}
                              </button>
                              {lane.epic ? (
                                <>
                                  <span className="badge" style={{ borderColor: "#7c3aed", color: "#7c3aed" }}>epic</span>
                                  <button
                                    type="button"
                                    className="ghost mono"
                                    style={{ padding: "1px 5px", fontSize: 11, border: 0 }}
                                    onClick={() => selectTask(lane.epic!.id)}
                                  >
                                    {lane.epic.id}
                                  </button>
                                  <strong style={{ cursor: "pointer" }} onClick={() => selectTask(lane.epic!.id)}>{lane.label}</strong>
                                  <span className="pill">{lane.doneCount}/{lane.totalCount} done · {lane.pct}%</span>
                                  {lane.pendingGates > 0 && <span className="gate-card-badge">⏳ {lane.pendingGates} gate{lane.pendingGates > 1 ? "s" : ""}</span>}
                                </>
                              ) : (
                                <>
                                  <strong>{lane.label}</strong>
                                  <span className="pill">{lane.tasks.length}</span>
                                </>
                              )}
                            </div>
                            {lane.epic && (
                              <button
                                type="button"
                                className="ghost"
                                style={{ padding: "2px 8px", fontSize: 11 }}
                                onClick={() => setEpicFilter(lane.epic!.id)}
                              >
                                Focus
                              </button>
                            )}
                          </div>
                          {isLaneOpen && (
                            <div className="swimlane-body">
                              <div className="kanban">
                                {laneCols.map(status => {
                                  const isOrphan = status === "__orphan__";
                                  const label = isOrphan ? "Unknown status" : (smap[status]?.label || status);
                                  const color = isOrphan ? "#B42318" : (smap[status]?.color || "#999");
                                  const items = isOrphan ? laneOrphan : (laneGrouped[status] || []);
                                  const dropKey = `${lane.id}:${status}`;
                                  return (
                                    <div
                                      key={status}
                                      className={`col ${dragOverCol === dropKey ? "drag-over" : ""}`}
                                      onDragOver={e => { if (!isOrphan) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
                                      onDragEnter={e => { if (!isOrphan) { e.preventDefault(); setDragOverCol(dropKey); } }}
                                      onDragLeave={e => { if (e.currentTarget === e.target) setDragOverCol(null); }}
                                      onDrop={async e => {
                                        e.preventDefault();
                                        setDragOverCol(null);
                                        if (isOrphan) return;
                                        const rawPlain = e.dataTransfer.getData("text/plain");
                                        const taskId = activeDragRef.current.type === "task" ? activeDragRef.current.id : (e.dataTransfer.getData("text/task-id") || dragId || (!rawPlain?.startsWith("jefecito-col:") ? rawPlain : ""));
                                        if (!taskId || rawPlain?.startsWith("jefecito-col:")) return;
                                        activeDragRef.current = { type: null, id: null };
                                        setDragId(null);
                                        setDragCol(null);
                                        const curTask = projectTasks.find(t => t.id === taskId);
                                        if (!curTask) return;
                                        const targetParent = lane.epic ? lane.epic.id : null;
                                        const shouldReparent = curTask.kind !== "epic" && !(curTask.childCount || 0) && (curTask.parentId || null) !== targetParent;
                                        if (curTask.status !== status) {
                                          setTasks(prev => prev.map(t => t.id === taskId ? { ...t, status: status as any, updatedAt: new Date().toISOString() } : t));
                                          await patch(taskId, { status });
                                        }
                                        if (shouldReparent) {
                                          try {
                                            await api.setTaskParent(taskId, targetParent);
                                            await refresh(selectedId);
                                          } catch (reparentErr: any) {
                                            setErr(String(reparentErr?.message || reparentErr));
                                          }
                                        }
                                      }}
                                    >
                                      <div className="col-head">
                                        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                          <span className="status-dot" style={{ background: color }} />
                                          <span>{label}</span>
                                        </span>
                                        <span className="count">{items.length}</span>
                                      </div>
                                      <div
                                        className="col-body"
                                        onDragOver={e => { if (!isOrphan) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
                                        onDragEnter={e => { if (!isOrphan) { e.preventDefault(); setDragOverCol(dropKey); } }}
                                      >
                                        {items.map(t => renderCard(t, isOrphan))}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              }

              return (
              <div className="kanban">
                {renderCols.map(status => {
                  const isOrphan = status === "__orphan__";
                  const label = isOrphan ? "Unknown status" : (smap[status]?.label||status);
                  const color = isOrphan ? "#B42318" : (smap[status]?.color||"#999");
                  const items = isOrphan ? orphan : (grouped[status]||[]);
                  const isFinishedCol = scope==="tasks" && !isOrphan && isTerminalStatus(smap[status]);
                  const archiveIds = isFinishedCol ? archivableIds(items) : [];
                  const expanded = Boolean(expandedDoneCols[status]);
                  const folded = isFinishedCol ? collapseFinishedColumn(items, expanded || !!liveFilter) : { shown: items, hiddenCount: 0 };
                  return (
                  <div
                    className={`col ${dragOverCol === status ? "drag-over" : ""}`}
                    key={status}
                    onDragOver={e => {
                      if (!isOrphan) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                      }
                      if (dragOverCard) setDragOverCard(null);
                    }}
                    onDragEnter={e => {
                      if (!isOrphan) {
                        e.preventDefault();
                        setDragOverCol(status);
                      }
                    }}
                    onDragLeave={e => {
                      if (e.currentTarget === e.target) {
                        setDragOverCol(null);
                      }
                    }}
                    onDrop={async e => {
                      e.preventDefault();
                      setDragOverCol(null);
                      if (isOrphan) return;

                      // 1. Check for Task Card Drop FIRST
                      const rawPlain = e.dataTransfer.getData("text/plain");
                      const taskId = activeDragRef.current.type === "task" ? activeDragRef.current.id : (e.dataTransfer.getData("text/task-id") || dragId || (!rawPlain?.startsWith("jefecito-col:") ? rawPlain : ""));
                      if (taskId && !rawPlain?.startsWith("jefecito-col:")) {
                        activeDragRef.current = { type: null, id: null };
                        setDragId(null);
                        setDragCol(null);
                        setDragOverCard(null);
                        // Dropped on the column body (not on a card): append to the end.
                        await moveCard(status, taskId);
                        return;
                      }

                      // 2. Otherwise check for Column Header Reorder
                      const colKey = activeDragRef.current.type === "col" ? activeDragRef.current.id : (dragCol || e.dataTransfer.getData("text/col-key") || (rawPlain?.startsWith("jefecito-col:") ? rawPlain.replace("jefecito-col:", "") : null));
                      if (colKey && activeProject && scope === "tasks") {
                        activeDragRef.current = { type: null, id: null };
                        setDragCol(null);
                        if (colKey === status) return;
                        const all = [...statuses];
                        const from = all.findIndex(x => x.key === colKey);
                        const to = all.findIndex(x => x.key === status);
                        if (from < 0 || to < 0 || from === to) return;
                        const [m] = all.splice(from, 1);
                        all.splice(to, 0, m);
                        await api.setProjectStatuses(activeProject.id, all.map((x, i) => ({ ...x, position: i })));
                        await refresh(selectedId);
                        return;
                      }
                    }}
                  >
                    <div
                      className="col-head"
                      title={isOrphan?"Task status not in this project's workflow":(smap[status]?.description||"")}
                      draggable={scope==="tasks" && !isOrphan && editingCol!==status}
                      onDragStart={e=>{ if(editingCol===status) return; activeDragRef.current={type:"col",id:status}; e.dataTransfer.setData("text/col-key",status); e.dataTransfer.setData("text/plain","jefecito-col:"+status); e.dataTransfer.effectAllowed="move"; setDragCol(status); }}
                      onDragEnd={()=>{ activeDragRef.current={type:null,id:null}; setDragCol(null); }}
                      onDragOver={e => {
                        if (!isOrphan) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                        }
                      }}
                      style={scope==="tasks" && !isOrphan && editingCol!==status ? {cursor:"grab"} : {}}
                    >
                      <span style={{display:"flex",alignItems:"center",gap:6}}>
                        {scope==="tasks" && !isOrphan && <span className="col-grip" title="Drag to reorder">⋮⋮</span>}
                        <span className="status-dot" style={{background:color}} />
                        {editingCol===status ? (
                          <input
                            autoFocus
                            value={editingColValue}
                            onChange={e=>setEditingColValue(e.target.value)}
                            onBlur={async ()=>{
                              if(!activeProject||!editingCol) return;
                              const v=editingColValue.trim();
                              setEditingCol(null);
                              if(!v) return;
                              const next=statuses.map(s=>s.key===editingCol?{...s,label:v}:s);
                              await api.setProjectStatuses(activeProject.id,next.map((s,i)=>({...s,position:i})));
                              await refresh(selectedId);
                            }}
                            onKeyDown={async e=>{
                              if(e.key==='Enter'){ (e.target as HTMLInputElement).blur(); }
                              if(e.key==='Escape'){ setEditingCol(null); }
                            }}
                            style={{width:120,fontSize:12,padding:"2px 4px"}}
                          />
                        ) : (
                          <span
                            onDoubleClick={()=>{
                              if(!isOrphan && activeProject){
                                setEditingCol(status);
                                setEditingColValue(label);
                              }
                            }}
                            title="Double-click to rename"
                          >
                            {label}
                          </span>
                        )}
                      </span>
                      <span style={{display:"flex",alignItems:"center",gap:6}}>
                        <span
                          className="count"
                          style={(!isOrphan && (smap[status]?.wipLimit||0)>0 && items.length>(smap[status]?.wipLimit||0))?{color:"#B42318",fontWeight:700}:{}}
                        >
                          {items.length}{(!isOrphan && (smap[status]?.wipLimit||0)>0)?`/${smap[status]?.wipLimit}`:""}
                        </span>
                        {scope==="tasks" && !isOrphan && (
                          <button
                            type="button"
                            className={`ghost col-terminal-btn ${columnPanelKey===status ? "active" : ""}`}
                            title="Column panel: every ticket here with its PR and gates, and one terminal to review and merge them all"
                            aria-label={`Open the ${label} column panel`}
                            onClick={e => { e.stopPropagation(); setSelectedId(null); setColumnPanelKey(status); }}
                          >⌨</button>
                        )}
                        {isFinishedCol && archiveIds.length > 0 && (
                          <button
                            className="ghost col-archive-btn"
                            title={`Send these ${archiveIds.length} finished ticket(s) to Archive. Nothing is deleted; restore them from Archive.`}
                            onClick={async (e)=>{
                              e.stopPropagation();
                              if(!confirm(archivePrompt(archiveIds.length, label))) return;
                              await api.setTasksArchived(archiveIds, true);
                              const stopped = await stopTerminalsOf(archiveIds);
                              if (stopped) showToast(`Archived ${archiveIds.length} · stopped ${stopped} terminal${stopped === 1 ? "" : "s"}`);
                              await refresh(selectedId);
                            }}
                          >
                            → Archive
                          </button>
                        )}
                        {scope==="tasks" && !isOrphan && activeProject && (
                          <button
                            className="ghost"
                            title="Remove column"
                            style={{padding:"0 4px",fontSize:12,lineHeight:1,color:"var(--muted)"}}
                            onClick={async (e)=>{
                              e.stopPropagation();
                              if(items.length>0){
                                alert(`Cannot remove "${label}" because it has ${items.length} task(s). Move or remove all tickets in this column first.`);
                                return;
                              }
                              if(!confirm(`Remove column "${label}"? This cannot be undone.`)) return;
                              const remaining=statuses.filter(s=>s.key!==status);
                              if(!remaining.length) return;
                              await api.setProjectStatuses(activeProject.id, remaining.map((s,i)=>({...s,position:i})));
                              await refresh(selectedId);
                            }}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    </div>
                    <div
                      className="col-body"
                      onDragOver={e => {
                        if (!isOrphan) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                        }
                      }}
                      onDragEnter={e => {
                        if (!isOrphan) {
                          e.preventDefault();
                          setDragOverCol(status);
                        }
                      }}
                    >
                      {folded.shown.map(t => renderCard(t, isOrphan))}
                      {folded.hiddenCount > 0 && (
                        <button className="ghost col-show-all" onClick={() => setExpandedDoneCols(m => ({ ...m, [status]: true }))}>
                          Show all ({items.length})
                        </button>
                      )}
                      {isFinishedCol && expanded && items.length > DONE_COLUMN_LIMIT && (
                        <button className="ghost col-show-all" onClick={() => setExpandedDoneCols(m => ({ ...m, [status]: false }))}>
                          Show recent only
                        </button>
                      )}
                    </div>
                  </div>
                );})}
                {scope==="tasks" && activeProject && <div className="col add-col"><div className="col-head"><span>Add column</span></div><div className="col-body" style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:8,paddingTop:16}}><button className="ghost" onClick={async ()=>{ const n=statuses.length+1; const key=`status_${n}`; const next=[...statuses,{key,label:`Status ${n}`,color:"#7A7F87",description:"",position:statuses.length,isDone:false,isCancelled:false,wipLimit:0}].map((s,i)=>({...s,position:i})); await api.setProjectStatuses(activeProject.id,next); await refresh(selectedId); }}>+ Add column</button><button className="ghost" style={{fontSize:11,color:"var(--muted)"}} onClick={() => openBoardSettings()}>⚙ Configure board</button></div></div>}
              </div>
              );
            })()}
          </div>
        </main>

        {!selected && columnPanelKey && activeProject && scope === "tasks" && (() => {
          const column = statuses.find(st => st.key === columnPanelKey);
          if (!column) return null;
          return (
            <aside className="detail">
              <ColumnPanel
                project={activeProject}
                column={column}
                tickets={projectTasks.filter(t => t.status === column.key && !t.archivedAt && t.kind !== "column")}
                approvals={approvals}
                prs={ticketPrs}
                onClose={() => setColumnPanelKey(null)}
                onOpenTicket={id => selectTask(id)}
                onDecided={async (ap, decision) => {
                  await api.decideTaskApproval(ap.id, decision, "");
                  showToast(decision === "approved" ? `Approved ${ap.gateKey} for ${ap.taskId}` : `Rejected ${ap.gateKey} for ${ap.taskId}`);
                  await refresh(null);
                }}
                onRunningChange={(id, alive) => setRunningTerminals(r => withRunning(r, id, alive))}
              />
            </aside>
          );
        })()}

        {selected && (
          <>
          {!detailFull && (
            <div
              className="detail-resizer"
              role="separator"
              aria-orientation={panelStacked ? "horizontal" : "vertical"}
              aria-label="Resize ticket panel"
              aria-valuenow={panelStacked ? panelHeight ?? undefined : panelWidth}
              title={panelStacked ? "Drag to make the ticket taller or shorter · double-click to reset" : "Drag to make the ticket wider or narrower · double-click to reset"}
              onPointerDown={startPanelResize}
              onDoubleClick={() => panelStacked ? setPanelHeight(null) : setPanelWidth(clampPanelWidth(DEFAULT_PANEL_WIDTH, window.innerWidth, sideWidth))}
            />
          )}
          <aside
            className={`detail ${detailFull ? "detail-full" : ""}`}
            onContextMenu={e => {
              const sel = window.getSelection()?.toString().trim() || "";
              if (sel.length < 2) return;
              e.preventDefault();
              const anchor = window.getSelection()?.anchorNode?.textContent || "";
              setExplainCtxMenu({
                x: Math.min(window.innerWidth - 230, Math.max(12, e.clientX)),
                y: Math.min(window.innerHeight - 60, Math.max(12, e.clientY)),
                selection: sel,
                context: anchor.slice(0, 600),
                taskTitle: selected.title,
              });
            }}
          >
            <div className="detail-head stacked">
              <div style={{minWidth:0, flex:1}}>
                <div className="mono muted" style={{fontSize:11, marginBottom:4}}>{selected.id}</div>
                {editingHeaderTitle ? (
                  <textarea
                    autoFocus
                    rows={2}
                    ref={el => {
                      if (!el) return;
                      el.style.height = "auto";
                      el.style.height = `${Math.max(44, el.scrollHeight)}px`;
                    }}
                    value={headerTitleDraft}
                    onChange={e => {
                      setHeaderTitleDraft(e.target.value);
                      e.currentTarget.style.height = "auto";
                      e.currentTarget.style.height = `${Math.max(44, e.currentTarget.scrollHeight)}px`;
                    }}
                    onBlur={() => {
                      const next = headerTitleDraft.replace(/\s+/g, " ").trim();
                      setEditingHeaderTitle(false);
                      if (next && next !== selected.title) {
                        updateLocalTask(selected.id, { title: next });
                        patch(selected.id, { title: next });
                      }
                    }}
                    onKeyDown={e => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        e.currentTarget.blur();
                      } else if (e.key === "Escape") {
                        setEditingHeaderTitle(false);
                      }
                    }}
                    style={{ width: "100%", fontSize: 15, fontWeight: 600, lineHeight: 1.35, padding: "4px 7px", resize: "vertical", overflow: "hidden" }}
                    aria-label="Edit ticket title"
                  />
                ) : (
                  <h2
                    onClick={() => { setHeaderTitleDraft(selected.title); setEditingHeaderTitle(true); }}
                    onDoubleClick={() => { setHeaderTitleDraft(selected.title); setEditingHeaderTitle(true); }}
                    title="Click or double-click to edit title"
                    style={{margin:0, fontSize:16, lineHeight:1.3, wordBreak:"break-word", cursor:"text"}}
                  >{selected.title}</h2>
                )}
              </div>
              <div className="detail-actions">
                <button
                  type="button"
                  className="ghost"
                  style={pinnedTaskIds.has(selected.id) ? { borderColor: "var(--accent)", color: "var(--accent)", background: "var(--accent-soft)" } : undefined}
                  onClick={() => void togglePinTicket(selected)}
                  title={pinnedTaskIds.has(selected.id) ? "Pinned in Priority Board (click to unpin)" : "Pin this ticket to your global Priority Board"}
                >
                  {pinnedTaskIds.has(selected.id) ? "📌 Pinned" : "📌 Pin"}
                </button>
                {(() => {
                  const close = closeAction(selected.status, projects.find(p => p.id === selected.projectId)?.statuses || statuses, events);
                  return close ? (
                    <button
                      className={close.reopen ? "ghost" : "close-ticket"}
                      title={close.hint}
                      onClick={async () => {
                        await patch(selected.id, { status: close.status });
                        const stopped = close.reopen ? 0 : await stopTerminalsOf([selected.id]);
                        showToast(`${selected.id} ${close.reopen ? "reopened" : "closed"}${stopped ? " · terminal stopped" : ""}`);
                      }}
                    >{close.label}</button>
                  ) : null;
                })()}
                {(() => {
                  const st = (projects.find(p => p.id === selected.projectId)?.statuses || statuses).find(s => s.key === selected.status);
                  const arch = archiveAction(selected, isTerminalStatus(st));
                  return arch ? (
                    <button
                      className="ghost"
                      title={arch.hint}
                      onClick={async () => {
                        await api.setTasksArchived([selected.id], arch.archive);
                        if (arch.archive) await stopTerminalsOf([selected.id]);
                        await refresh(selected.id);
                        showToast(`${selected.id} ${arch.archive ? "sent to Archive" : "back on the board"}`);
                      }}
                    >{arch.label}</button>
                  ) : null;
                })()}
                <button
                  className="ghost"
                  title={detailFull ? "Back to the side panel (Esc)" : "Full view: show this ticket across the whole window"}
                  aria-pressed={detailFull}
                  onClick={() => setDetailFull(v => !v)}
                  style={{padding:"2px 8px", fontSize:15, lineHeight:1}}
                >{detailFull ? "⤡" : "⤢"}</button>
                <button className="ghost" title="Close" onClick={() => { setSelectedId(null); setEvents([]); }} style={{padding:"2px 8px", fontSize:18, lineHeight:1}}>×</button>
              </div>
            </div>
            {(() => {
              const taskApprovals = approvals.filter(a => a.taskId === selected.id);
              const pendingGates = taskApprovals.filter(a => a.status === "pending");
              const selectedProj = projects.find(p => p.id === selected.projectId);
              const defaultGateBranch = (selectedProj?.protectedBranches || "master").split(",").map(s => s.trim()).filter(Boolean)[0] || "master";
              return (
                <>
                  {pendingGates.map(ap => (
                    <div key={ap.id} className="decision-pack">
                      <div style={{display:"flex", justifyContent:"space-between", alignItems:"center", gap:6}}>
                        <span style={{fontWeight:700, fontSize:12, color:"#92400E"}}>⏳ Human Confirmation Gate</span>
                        <span className="mono" style={{fontSize:10, color:"#92400E"}}>{ap.id}</span>
                      </div>
                      <div style={{fontSize:11, color:"#78350F", display:"flex", flexWrap:"wrap", gap:6}}>
                        <span className="pill" style={{borderColor:"#F59E0B", background:"#FFF", color:"#92400E"}}>{ap.gateKey}</span>
                        {ap.targetBranch && <span className="pill" style={{borderColor:"#F59E0B", background:"#FFF", color:"#92400E"}}>branch: {ap.targetBranch}</span>}
                        {ap.commitSha && <span className="pill" style={{borderColor:"#F59E0B", background:"#FFF", color:"#92400E"}}>sha: {ap.commitSha}</span>}
                      </div>
                      {ap.summary && <div style={{fontSize:12, color:"#451A03", whiteSpace:"pre-wrap"}}>{ap.summary}</div>}
                      {ap.diffStat && (
                        <pre className="mono" style={{margin:0, padding:"6px 8px", fontSize:10, background:"#FFFFFF", border:"1px solid #FDE68A", borderRadius:5, maxHeight:110, overflow:"auto", whiteSpace:"pre-wrap"}}>{ap.diffStat}</pre>
                      )}
                      <input
                        value={decisionNote}
                        onChange={e => setDecisionNote(e.target.value)}
                        placeholder="Optional approval / feedback note..."
                        style={{fontSize:11, background:"#FFFFFF", borderColor:"#F59E0B"}}
                      />
                      <div style={{display:"flex", gap:6}}>
                        <button
                          type="button"
                          className="primary"
                          style={{flex:1, background:"#15803D", borderColor:"#15803D", fontSize:12}}
                          onClick={async () => {
                            await api.decideTaskApproval(ap.id, "approved", decisionNote);
                            setDecisionNote("");
                            showToast(`Approved ${ap.gateKey} (${ap.targetBranch || ap.id})`);
                            await refresh(selected.id);
                          }}
                        >
                          ✓ Approve {ap.targetBranch ? `→ ${ap.targetBranch}` : ""}
                        </button>
                        <button
                          type="button"
                          className="ghost"
                          style={{color:"var(--red)", borderColor:"#E8B4AE", background:"#FFFFFF", fontSize:12}}
                          onClick={async () => {
                            await api.decideTaskApproval(ap.id, "rejected", decisionNote);
                            setDecisionNote("");
                            showToast(`Requested changes on ${ap.id}`);
                            await refresh(selected.id);
                          }}
                        >
                          ✕ Request Changes
                        </button>
                      </div>
                    </div>
                  ))}
                  {showRequestGate && (
                    <div style={{padding:"8px 10px", border:"1px solid var(--border)", borderRadius:6, background:"#FBFAF7", display:"grid", gap:6}}>
                      <div style={{fontSize:11, fontWeight:600}}>Create Manual Approval Checkpoint</div>
                      <input
                        className="mono"
                        value={gateBranchDraft}
                        onChange={e => setGateBranchDraft(e.target.value)}
                        placeholder={`Target branch (e.g. ${defaultGateBranch})`}
                        style={{fontSize:11}}
                      />
                      <input
                        value={gateSummaryDraft}
                        onChange={e => setGateSummaryDraft(e.target.value)}
                        placeholder="What needs human confirmation? (e.g. Ready to merge dev -> master)"
                        style={{fontSize:11}}
                      />
                      <div style={{display:"flex", gap:6, justifyContent:"flex-end"}}>
                        <button type="button" className="ghost" style={{fontSize:11, padding:"3px 8px"}} onClick={() => setShowRequestGate(false)}>Cancel</button>
                        <button
                          type="button"
                          className="primary"
                          style={{fontSize:11, padding:"3px 8px"}}
                          onClick={async () => {
                            await api.requestTaskApproval(selected.id, "merge_prod", gateBranchDraft.trim() || defaultGateBranch, gateSummaryDraft.trim() || "Awaiting human confirmation");
                            setGateSummaryDraft("");
                            setShowRequestGate(false);
                            showToast(`Created approval gate for ${selected.id}`);
                            await refresh(selected.id);
                          }}
                        >
                          Create Gate
                        </button>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
            <TabStrip activeKey={`${selected.id}:${detailTab}`} label="Ticket detail sections">
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "details"}
                className={`detail-tab ${detailTab === "details" ? "active" : ""}`}
                onClick={() => chooseTab("details")}
              >
                <span>Details</span>
              </button>
              {feat("plan") && (<button
                type="button"
                role="tab"
                aria-selected={detailTab === "plan"}
                className={`detail-tab ${detailTab === "plan" ? "active" : ""}`}
                onClick={() => chooseTab("plan")}
                title="Plan or proposal for this ticket (Markdown)"
              >
                <span>Plan</span>
                {plan?.content.trim() ? <span className="detail-tab-badge">●</span> : null}
              </button>)}
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "updates"}
                className={`detail-tab ${detailTab === "updates" ? "active" : ""}`}
                onClick={() => chooseTab("updates")}
              >
                <span title="Latest Updates">Updates</span>
                <span className="detail-tab-badge">{latestUpdates.length}</span>
              </button>
              {feat("git") && (<button
                type="button"
                role="tab"
                aria-selected={detailTab === "git"}
                className={`detail-tab ${detailTab === "git" ? "active" : ""}`}
                onClick={() => chooseTab("git")}
              >
                <span title="Git &amp; Log">Git</span>
                <span className="detail-tab-badge">{linkedCommitCount}</span>
              </button>)}
              {feat("terminal") && (<button
                type="button"
                role="tab"
                aria-selected={detailTab === "terminal"}
                className={`detail-tab ${detailTab === "terminal" ? "active" : ""}`}
                onClick={() => chooseTab("terminal")}
                title="A shell in this ticket's repo, for running claude, agy or any harness"
              >
                <span>Terminal</span>
                {terminalTails[selected.id]
                  ? <span className={`live-badge small ${terminalTails[selected.id].state}`} title={liveStatus(terminalTails[selected.id]).title}>{liveStatus(terminalTails[selected.id]).label}</span>
                  : runningTerminals.includes(selected.id) ? <span className="detail-tab-badge" title="Shell running">●</span> : null}
              </button>)}
              {feat("screens") && (<button
                type="button"
                role="tab"
                aria-selected={detailTab === "screens"}
                className={`detail-tab ${detailTab === "screens" ? "active" : ""}`}
                onClick={() => chooseTab("screens")}
                title="Before / after screenshots of this ticket's UI change"
              >
                <span>Screens</span>
                {screenCount > 0 ? <span className="detail-tab-badge">{screenCount}</span> : null}
              </button>)}
              {feat("board") && (<button
                type="button"
                role="tab"
                aria-selected={detailTab === "board"}
                className={`detail-tab ${detailTab === "board" ? "active" : ""}`}
                onClick={() => chooseTab("board")}
                title="A free canvas for this ticket: sketches, notes and images"
              >
                <span>Board</span>
              </button>)}
            </TabStrip>

            {detailTab === "details" && (
              <>
                <div style={{display:"flex", gap:8, alignItems:"center"}}>
                  <select value={copyMode} onChange={e=>setCopyMode(e.target.value as CopyMode)} style={{flex:1}} title={copyModeTooltip(copyMode)}>
                    {(Object.keys(COPY_MODE_INFO) as CopyMode[]).map(m => (
                      <option key={m} value={m} title={copyModeTooltip(m)}>{COPY_MODE_INFO[m].label}</option>
                    ))}
                  </select>
                  <button className="ghost" onClick={() => copyTaskRef(selected, copyMode)}>{copiedId===selected.id+":"+copyMode?"Copied":"Copy"}</button>
                  <button
                    type="button"
                    className="ghost"
                    aria-expanded={showCopyPreview}
                    title={showCopyPreview ? "Hide the text that Copy puts on the clipboard" : "Show the text that Copy puts on the clipboard"}
                    onClick={() => setShowCopyPreview(v => !v)}
                  >
                    {showCopyPreview ? "Hide preview" : "Preview"}
                  </button>
                  {feat("gates") && (<button
                    type="button"
                    className="ghost"
                    title="Request a human confirmation gate for this ticket"
                    onClick={() => {
                      const sp = projects.find(p => p.id === selected.projectId);
                      const defB = (sp?.protectedBranches || "master").split(",").map(s => s.trim()).filter(Boolean)[0] || "master";
                      setGateBranchDraft(defB);
                      setShowRequestGate(v => !v);
                    }}
                  >
                    ⏳ Gate
                  </button>)}
                </div>
                <div style={{fontSize:11, color:"var(--muted)", marginTop:-4}} title={COPY_MODE_INFO[copyMode].contains}>
                  <strong>Use when:</strong> {COPY_MODE_INFO[copyMode].useWhen}
                </div>
                {showCopyPreview && <div className="field">
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:2}}>
                    <label>{copyMode === "continuation" ? "Continuation prompt preview" : "Copy preview"}</label>
                    <span className="pill" style={{fontSize:9,color:"#137333",borderColor:"#CEEAD6",background:"#E6F4EA",fontWeight:600}}>● Live Synced</span>
                  </div>
                  <textarea rows={copyMode === "continuation" ? 9 : 6} readOnly className="mono" value={taskRef(selected, copyMode)} style={{fontSize:11, whiteSpace:"pre-wrap"}} />
                </div>}
                <div className="grid2">
                  <div className="field"><label>Status</label>
                    <select value={selected.status} onChange={e => patch(selected.id, { status: e.target.value as any })}>
                      {statuses.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  </div>
                  <div className="field"><label>Priority</label>
                    <select value={selected.priority} onChange={e => patch(selected.id, { priority: e.target.value as any })}>
                      {PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                    </select>
                  </div>
                </div>
                <div className="field"><label>Project</label>
                  <select
                    value={selected.projectId}
                    onChange={e => {
                      const nextPid = e.target.value;
                      e.currentTarget.blur();
                      moveTaskProject(selected.id, nextPid);
                    }}
                  >
                    {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
                <StepsPanel task={selected} onChanged={() => refresh(selected.id)} />
                <EpicPanel
                  task={selected}
                  statusMeta={smap}
                  onChanged={() => refresh(selected.id)}
                  onOpen={selectTask}
                  onKind={kind => patch(selected.id, { kind })}
                />
                <div className="field"><label>Title</label><textarea rows={2} value={selected.title} onChange={e => updateLocalTask(selected.id, { title: e.target.value })} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); } }} onBlur={e => { const next = e.target.value.replace(/\s+/g, " ").trim(); if (next) { updateLocalTask(selected.id, { title: next }); patch(selected.id, { title: next }); } }} style={{ resize: "vertical", lineHeight: 1.35 }} /></div>
                <div className="field"><label>Description</label><textarea rows={3} value={selected.description} onChange={e => updateLocalTask(selected.id, { description: e.target.value })} onBlur={e => patch(selected.id,{description:e.target.value})} /></div>
                <div className="grid2">
                  <div className="field"><label>Repo path</label>
                  <div style={{display:"flex",gap:6}}>
                    <input className="mono" value={selected.repoPath} onChange={e => updateLocalTask(selected.id, { repoPath: e.target.value })} onBlur={e => patch(selected.id,{repoPath:e.target.value})} style={{flex:1}} />
                    <button className="ghost" onClick={async ()=>{ try{ const { open } = await import("@tauri-apps/plugin-dialog"); const picked = await open({directory:true,multiple:false,title:"Select task repo/folder", defaultPath:selected.repoPath||activeProject?.primaryPath||undefined}); const np=Array.isArray(picked)?picked[0]:picked; if(np){ const v=String(np); updateLocalTask(selected.id, { repoPath: v }); await patch(selected.id,{repoPath:v}); } }catch(e){ console.error(e); setErr(String(e)); } }}>Browse</button>
                  </div>
                </div>
                  <div className="field"><label>Branch</label><input className="mono" value={selected.branch} onChange={e => updateLocalTask(selected.id, { branch: e.target.value })} onBlur={e => patch(selected.id,{branch:e.target.value})} /></div>
                </div>
                <div className="grid2">
                  <div className="field"><label>Harness</label><input className="mono" value={selected.sourceHarness} onChange={e => updateLocalTask(selected.id, { sourceHarness: e.target.value })} onBlur={e => patch(selected.id,{sourceHarness:e.target.value})} /></div>
                  <div className="field"><label>Owner / Claimed by</label><input className="mono" value={selected.claimedBy} onChange={e => updateLocalTask(selected.id, { claimedBy: e.target.value })} onBlur={e => patch(selected.id,{claimedBy:e.target.value})} /></div>
                </div>
                {feat("terminal") && (
                  <div className="grid2">
                    <div className="field">
                      <label>Assigned agent (routing)</label>
                      <select
                        value={selected.preferredHarness === "local" ? "emiliano" : (selected.preferredHarness || "")}
                        onChange={e => {
                          const nextH = e.target.value;
                          const nextM = nextH === "emiliano" ? (selected.preferredModel || localModels[0] || "") : "";
                          patch(selected.id, { preferredHarness: nextH, preferredModel: nextM } as any);
                        }}
                      >
                        <option value="">Auto (any harness)</option>
                        {HARNESS_LAUNCHERS.map(h => <option key={h.key} value={h.key}>{h.label}</option>)}
                      </select>
                    </div>
                    {(selected.preferredHarness === "emiliano" || selected.preferredHarness === "local") && (
                      <div className="field">
                        <label>Emiliano local model</label>
                        <select
                          value={selected.preferredModel || ""}
                          onChange={e => patch(selected.id, { preferredModel: e.target.value } as any)}
                        >
                          {localModels.length === 0 && !selected.preferredModel && <option value="">Default Ollama model</option>}
                          {selected.preferredModel && !localModels.includes(selected.preferredModel) && (
                            <option value={selected.preferredModel}>{selected.preferredModel}</option>
                          )}
                          {localModels.map(m => <option key={m} value={m}>{m}</option>)}
                        </select>
                      </div>
                    )}
                  </div>
                )}
                <div className="field"><label>Acceptance</label><textarea rows={2} value={selected.acceptance} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,acceptance:e.target.value}:t))} onBlur={e => patch(selected.id,{acceptance:e.target.value})} /></div>
                <div className="field"><label>Notes / log (analysis, files, commands, screenshots paths, resume point)</label><textarea rows={6} value={selected.notes} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,notes:e.target.value}:t))} onBlur={e => patch(selected.id,{notes:e.target.value})} /></div>
                <div className="field"><label>Quick note append</label>
                  <div style={{display:"flex", gap:8}}>
                    <input
                      value={noteDraft}
                      onChange={e=>setNoteDraft(e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter") appendTaskNote(selected.id, noteDraft); }}
                      placeholder="Progress note, screenshot path, blocker, resume point..."
                    />
                    <button onClick={() => appendTaskNote(selected.id, noteDraft)}>Append</button>
                  </div>
                </div>
                <div style={{display:"flex", gap:8, flexWrap:"wrap"}}>
                  <button onClick={() => patch(selected.id,{status: statuses.find(x=>x.key==="in_progress")?.key || statuses[0]?.key || "in_progress"})}>Start</button>
                  <button onClick={() => patch(selected.id,{status: statuses.find(x=>x.key==="blocked")?.key || selected.status})}>Block</button>
                  <button onClick={() => patch(selected.id,{status: statuses.find(x=>x.key==="review")?.key || selected.status})}>Review</button>
                  <button className="primary" onClick={() => patch(selected.id,{status: statuses.find(x=>x.isDone)?.key || "done"})}>Done</button>
                  <button className="ghost" style={{color:"var(--red)"}} onClick={() => del(selected.id)}>Delete</button>
                </div>
              </>
            )}

            {detailTab === "updates" && (() => {
              const filteredUpdates = updatesFilter === "all"
                ? latestUpdates
                : latestUpdates.filter(u => u.category === updatesFilter);
              const counts = {
                all: latestUpdates.length,
                note: latestUpdates.filter(u => u.category === "note").length,
                status: latestUpdates.filter(u => u.category === "status").length,
                commit: latestUpdates.filter(u => u.category === "commit").length,
                gate: latestUpdates.filter(u => u.category === "gate").length,
              };
              const lastRel = formatRelativeTime(selected.updatedAt);
              return (
                <div className="updates-pane">
                  <div className="updates-summary-card">
                    <div style={{display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, flexWrap:"wrap"}}>
                      <div style={{display:"flex", alignItems:"center", gap:6, fontSize:12, fontWeight:600}}>
                        <span className="status-dot" style={{background: smap[selected.status]?.color || "#999", marginRight:0}} />
                        <span>{smap[selected.status]?.label || selected.status}</span>
                        <PriorityBadge priority={selected.priority} />
                      </div>
                      <span className="mono muted" style={{fontSize:10}} title={selected.updatedAt}>
                        {lastRel ? `Updated ${lastRel}` : fmtDate(selected.updatedAt)}
                      </span>
                    </div>
                    <div style={{display:"flex", justifyContent:"space-between", alignItems:"center", gap:8}}>
                      <span className="muted" style={{fontSize:11}}>
                        {latestUpdates.length} update{latestUpdates.length === 1 ? "" : "s"} · {linkedCommitCount} linked commit{linkedCommitCount === 1 ? "" : "s"}
                      </span>
                      <button
                        type="button"
                        className="primary"
                        style={{fontSize:11, padding:"4px 9px"}}
                        onClick={() => copyTaskRef(selected, "continuation")}
                      >
                        {copiedId === selected.id + ":continuation" ? "✓ Copied continuation" : "Copy continuation prompt"}
                      </button>
                    </div>
                  </div>

                  <div className="field">
                    <label>Post latest update</label>
                    <div style={{display:"flex", gap:6}}>
                      <input
                        value={noteDraft}
                        onChange={e => setNoteDraft(e.target.value)}
                        onKeyDown={e => { if (e.key === "Enter") appendTaskNote(selected.id, noteDraft); }}
                        placeholder="Progress update, decision, blocker, or resume point..."
                      />
                      <button type="button" onClick={() => appendTaskNote(selected.id, noteDraft)}>Post</button>
                    </div>
                  </div>

                  <div className="update-filters">
                    {([
                      ["all", "All", counts.all],
                      ["note", "Notes", counts.note],
                      ["status", "Status", counts.status],
                      ["commit", "Commits", counts.commit],
                      ["gate", "Gates", counts.gate],
                    ] as const).map(([key, label, count]) => (
                      <button
                        key={key}
                        type="button"
                        className={`preset-pill ${updatesFilter === key ? "active" : ""}`}
                        style={{fontSize:10, padding:"3px 8px"}}
                        onClick={() => setUpdatesFilter(key)}
                      >
                        {label} <span className="mono" style={{opacity:0.8}}>{count}</span>
                      </button>
                    ))}
                  </div>

                  <div className="updates-feed">
                    {filteredUpdates.length === 0 ? (
                      <div className="muted" style={{fontSize:12, padding:"14px 10px", border:"1px dashed var(--border)", borderRadius:6, textAlign:"center"}}>
                        No updates in this filter yet. Post a progress note above or update the ticket status.
                      </div>
                    ) : (
                      filteredUpdates.map(item => {
                        const rel = formatRelativeTime(item.timestamp);
                        return (
                          <div key={item.id} className={`update-card cat-${item.category}`}>
                            <div className="update-card-head">
                              <div style={{display:"flex", alignItems:"center", gap:6, minWidth:0, flex:1}}>
                                {item.badge && (
                                  <span className={`update-badge tone-${item.badgeTone || "neutral"}`}>{item.badge}</span>
                                )}
                                <span className="update-title">{item.title}</span>
                              </div>
                              <span className="mono muted update-time" title={fmtDate(item.timestamp)}>
                                {rel || fmtDate(item.timestamp)}
                              </span>
                            </div>
                            {item.body && <div className="update-body">{item.body}</div>}
                            {item.meta && <div className="mono muted update-meta">{item.meta}</div>}
                            <div className="update-footer muted">
                              <span className="mono">{item.actor}/{item.harness}</span>
                              <span>·</span>
                              <span className="mono">{fmtDate(item.timestamp)}</span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })()}

            {detailTab === "plan" && (
              <div className="plan-panel">
                <div className="section-title" style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:6}}>
                  <span>Plan</span>
                  {planDraft === null ? (
                    <span style={{display:"flex",gap:6,alignItems:"center"}}>
                      {openPlanComments(planComments).length > 0 && (
                        <button className="ghost" style={{padding:"2px 8px",fontSize:11}} title="Review inline comments in full screen" onClick={() => setPlanFull(true)}>
                          💬 {openPlanComments(planComments).length}
                        </button>
                      )}
                      {planHtml && (
                        <button className="ghost" style={{padding:"2px 8px",fontSize:11}} title="Open the plan in full screen to highlight and comment (Esc to close)" onClick={() => setPlanFull(true)}>
                          ⛶ Full view
                        </button>
                      )}
                      <button className="ghost" style={{padding:"2px 8px",fontSize:11}} onClick={() => setPlanDraft(plan?.content || "")}>
                        {plan?.content.trim() ? "Edit" : "Write plan"}
                      </button>
                    </span>
                  ) : (
                    <span style={{display:"flex",gap:6}}>
                      <button className="ghost" style={{padding:"2px 8px",fontSize:11}} disabled={planSaving} onClick={() => { setPlanDraft(null); setPlanReason(""); setPlanMode("auto"); }}>Cancel</button>
                      <button className="primary" style={{padding:"2px 8px",fontSize:11}} disabled={planSaving} onClick={savePlan}>{planSaving ? "Saving…" : "Save"}</button>
                    </span>
                  )}
                </div>
                {planDraft !== null && plan?.content.trim() && (
                  <div className="plan-save-row">
                    <input
                      className="plan-reason"
                      value={planReason}
                      maxLength={500}
                      placeholder="Why does the plan change? (kept with this version)"
                      onChange={e => setPlanReason(e.target.value)}
                    />
                    <select className="plan-mode" value={planMode} onChange={e => setPlanMode(e.target.value as PlanSaveMode)}
                      title="Amend: a correction of the current plan (1.1, 1.2). New plan: a different approach (Plan 2). Auto: by how much changed.">
                      <option value="auto">Auto</option>
                      <option value="amend">Amendment</option>
                      <option value="new">New plan</option>
                    </select>
                  </div>
                )}
                {planDraft !== null ? (
                  <textarea
                    className="plan-editor mono"
                    autoFocus
                    rows={22}
                    value={planDraft}
                    placeholder={"# Proposal\n\nMarkdown: headings, lists, tables, **bold**, `code`, links."}
                    onChange={e => setPlanDraft(e.target.value)}
                    onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); savePlan(); } }}
                  />
                ) : planHtml ? (
                  <PlanHistory taskId={selected.id} stamp={`${plan!.updatedAt}:${plan!.content.length}`}>
                    <PlanMarkdown
                      className="markdown-body"
                      html={planHtml}
                      onClick={onPlanClick}
                      comments={planComments}
                      onHighlightClick={() => setPlanFull(true)}
                    />
                    <div className="muted" style={{fontSize:11, marginTop:8}}>
                      Updated {fmtDate(plan!.updatedAt)} by {plan!.updatedBy || "?"}/{plan!.updatedHarness || "?"}
                    </div>
                  </PlanHistory>
                ) : (
                  <div className="muted" style={{fontSize:12, lineHeight:1.5}}>
                    No plan yet. Write one here, or attach a Markdown file from a terminal:
                    <div className="mono" style={{marginTop:6, fontSize:11}}>jefecito plan {selected.id} --file plan.md</div>
                  </div>
                )}
              </div>
            )}

            {detailTab === "terminal" && (
              <TerminalPanel key={selected.id} task={selected} onRunningChange={(id, alive) => setRunningTerminals(r => withRunning(r, id, alive))} buildPrompt={mode => presetPrompt(mode, m => taskRef(selected, m), selected.id)} />
            )}

            {detailTab === "screens" && (
              <ScreensPanel taskId={selected.id} onCount={setScreenCount} />
            )}

            {detailTab === "board" && (
              <Suspense fallback={<div className="board-loading muted">Opening the board…</div>}>
                <BoardPanel key={selected.id} taskId={selected.id} theme={resolvedTheme} onScreensChanged={() => api.listTaskScreens(selected.id).then(l => setScreenCount(l.length)).catch(() => {})} />
              </Suspense>
            )}

            {detailTab === "git" && (
              <>
                <TicketTracePanel taskId={selected.id} />
                <div>
                  <div className="section-title" style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                    <span>Branch &amp; commit history</span>
                    <button className="ghost" style={{padding:"2px 6px",fontSize:11}} onClick={()=>setShowHistoryDetail(v=>!v)}>{showHistoryDetail?"Compact":"Full detail"}</button>
                  </div>
                  <div className="muted" style={{fontSize:11, marginBottom:6}}>Task branch: <span className="mono">{selected.branch || "(none)"}</span> · Repo: <span className="mono">{selected.repoPath || "(no repo path)"}</span></div>
                  {gitHistory.length === 0 ? <div className="muted" style={{fontSize:11, marginBottom:8}}>No branch or commits for this ticket yet.</div> : (
                    <div style={{display:"grid", gap:6, marginBottom:8}}>
                      <div style={{display:"flex", gap:6, flexWrap:"wrap"}}>{Array.from(new Set(gitHistory.map(c => c.branch).filter(Boolean))).map(b => <span key={b} className="pill mono">{b}</span>)}</div>
                      <div style={{display:"grid", gap:4, maxHeight: showHistoryDetail ? 420 : 220, overflow:"auto", paddingRight:2}}>
                        {(showHistoryDetail ? gitHistory : gitHistory.slice(0,12)).map(c => {
                          const isBase = !!c.isBase;
                          const isLinked = isCommitLinkedToTask(c, selected);
                          return (
                            <div
                              key={c.hash+c.branch}
                              style={{
                                display:"grid",
                                gridTemplateColumns:"auto 1fr",
                                gap:8,
                                alignItems:"start",
                                padding:"6px 8px",
                                borderBottom:"1px solid var(--border)",
                                borderRadius: 4,
                                background: isLinked ? "var(--surface-tint)" : "transparent",
                                borderLeft: isLinked ? "3px solid var(--accent)" : isBase ? "3px solid var(--border)" : "none",
                                opacity: isBase ? 0.8 : 1,
                              }}
                            >
                              <div style={{display:"flex", flexDirection:"column", alignItems:"center", gap:2, minWidth:54}}>
                                <span className="mono" style={{fontSize:10, color: isBase ? "var(--muted)" : "var(--accent)", fontWeight: isLinked ? 700 : 500}}>{c.shortHash || c.short_hash}</span>
                                <span style={{width:1, flex:1, background:"var(--border)", minHeight:10}} />
                              </div>
                              <div style={{minWidth:0}}>
                                <div style={{fontSize:12, fontWeight:500, lineHeight:1.3}}>
                                  {isLinked && <span className="badge p1" style={{marginRight:6, fontWeight:600, fontSize:9}}>LINKED</span>}
                                  {isBase && <span className="badge" style={{marginRight:6, fontWeight:600, fontSize:9}}>BRANCH BASE</span>}
                                  {c.subject}
                                </div>
                                <div className="muted" style={{fontSize:10, marginTop:2}}>{c.branch ? <span className="mono">{c.branch}</span> : null}{c.refs ? `${c.branch ? " · " : ""}${c.refs}` : ""} · {c.author} · {fmtDate(c.date)}</div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {!showHistoryDetail && gitHistory.length > 12 && <div className="muted" style={{fontSize:11}}>{gitHistory.length - 12} more commits - open Full detail.</div>}
                    </div>
                  )}
                </div>
                <div>
                  <div className="section-title">Event log</div>
                  <div className="events">
                    {events.length === 0 ? <div className="muted" style={{fontSize:11}}>No events yet.</div> : events.map(ev => (
                      <div className="event" key={ev.id}>
                        <div><span className="mono">{ev.eventType}</span> {ev.fromStatus || ev.toStatus ? <span className="muted">({smap[ev.fromStatus||""]?.label || ev.fromStatus || "-"} → {smap[ev.toStatus||""]?.label || ev.toStatus || "-"})</span> : null}</div>
                        <div className="muted">{ev.actor}/{ev.harness} · {fmtDate(ev.createdAt)} {ev.note ? `· ${ev.note}` : ""}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </aside>
          </>
        )}
      </div>
      {priorityDockOpen && (
        <PriorityBoardPanel
          board={priorityBoard}
          allTasks={globalTasks.length > 0 ? globalTasks : projectTasks}
          projects={projects}
          terminalTails={terminalTails}
          selectedTaskId={selectedId}
          focusCap={priorityFocusCap}
          onChangeFocusCap={setPriorityFocusCap}
          onReload={refreshPriorityBoard}
          onOpenTask={openAnyTask}
          onPromoteToTicket={(title, note) => {
            setNewTitle(title);
            setNewDescription(note);
            setShowNewTask(true);
          }}
          onClose={() => setPriorityDockOpen(false)}
          width={dockWidth}
          onResizeStart={startDockResize}
          onResetWidth={() => setDockWidth(clampDockWidth(DEFAULT_DOCK_WIDTH, window.innerWidth))}
          onResizeKey={key => { const w = dockWidthFromKey(key, dockWidth, window.innerWidth); if (w === null) return false; setDockWidth(w); return true; }}
        />
      )}
      </div>

      {planFull && selected && plan && planHtml && (
        <PlanFullscreenModal
          taskId={selected.id}
          taskTitle={selected.title}
          plan={plan}
          planHtml={planHtml}
          comments={planComments}
          terminalRunning={runningTerminals.includes(selected.id)}
          fmtDate={fmtDate}
          onPlanClick={onPlanClick}
          onEdit={() => { setPlanFull(false); setDetailTab("plan"); setPlanDraft(plan.content || ""); }}
          onClose={() => setPlanFull(false)}
          onAddComment={async (quote, prefix, suffix, section, body) => {
            const created = await api.addPlanComment(selected.id, quote, prefix, suffix, section, body);
            if (created) setPlanComments(prev => [...prev, created]);
            return created;
          }}
          onToggleStatus={async (commentId, nextStatus) => {
            const updated = await api.setPlanCommentStatus(commentId, nextStatus);
            if (updated) setPlanComments(prev => prev.map(c => (c.id === commentId ? updated : c)));
          }}
          onDeleteComment={async (commentId) => {
            const ok = await api.deletePlanComment(commentId);
            if (ok) setPlanComments(prev => prev.filter(c => c.id !== commentId));
          }}
          onCopyPrompt={async () => {
            const prompt = formatPlanCommentsPrompt(selected.id, planComments);
            if (!prompt) return;
            await navigator.clipboard.writeText(prompt);
            showToast(`Copied review prompt for ${openPlanComments(planComments).length} plan comment(s)`);
          }}
          onExplain={(quote, context) => setExplainReq({ selection: quote, context, taskTitle: selected.title })}
          onSendToTerminal={async () => {
            const open = openPlanComments(planComments);
            if (open.length === 0) return;
            const fullPrompt = formatPlanCommentsPrompt(selected.id, planComments);
            try { await navigator.clipboard.writeText(fullPrompt); } catch { /* clipboard optional */ }
            const isRunning = runningTerminals.includes(selected.id);
            if (isRunning) {
              const line = formatTerminalReviewLine(selected.id, open.length);
              await api.terminalWrite(selected.id, line + "\r");
              setPlanFull(false);
              chooseTab("terminal", selected.id);
              showToast(`Sent ${open.length} plan comment(s) to ${selected.id}'s terminal`);
            } else {
              setPlanFull(false);
              chooseTab("terminal", selected.id);
              showToast(`Copied review prompt (${open.length} comments) — start a harness in Terminal and paste`);
            }
          }}
        />
      )}

      {paletteOpen && (
        <div className="palette-overlay" onClick={() => setPaletteOpen(false)}>
          <div className="palette" onClick={e => e.stopPropagation()}>
            <input autoFocus placeholder="Type a command..." value={paletteQ} onChange={e => setPaletteQ(e.target.value)} onKeyDown={e => { if (e.key==="Enter" && commands[0]) { commands[0].run(); setPaletteOpen(false); } }} />
            <div className="palette-list">
              {commands.map((c,i) => (
                <button key={c.name} className={`palette-item ${i===0?"active":""}`} onClick={() => { c.run(); setPaletteOpen(false); }}>
                  <span>{c.name}</span><span className="hint">{c.hint}</span>
                </button>
              ))}
              {commands.length===0 && <div className="muted" style={{padding:10}}>No commands</div>}
            </div>
          </div>
        </div>
      )}

      {showNewTask && (() => {
        const targetProj = activeProject || projects[0];
        const effectiveNewStatus = statuses.some(s => s.key === newStatus) ? newStatus : (statuses[0]?.key || "");
        const quickPaths = Array.from(new Set([
          ...(targetProj?.primaryPath ? [targetProj.primaryPath] : []),
          ...(targetProj?.paths || []),
          ...repos,
        ])).filter(Boolean);
        return (
        <div className="palette-overlay" onClick={() => setShowNewTask(false)}>
          <div
            className="palette"
            style={{width:"min(760px,calc(100vw - 24px))"}}
            onClick={e=>e.stopPropagation()}
            onPaste={e => { if (!feat("screens")) return; const files = imageFiles(e.clipboardData.items); if (files.length) { e.preventDefault(); addNewTaskImages(files); } }}
            onDragOver={e => { if (feat("screens")) e.preventDefault(); }}
            onDrop={e => { if (!feat("screens")) return; const files = imageFiles(e.dataTransfer.items); if (files.length) { e.preventDefault(); addNewTaskImages(files); } }}
          >
            <div style={{padding:"12px 16px", borderBottom:"1px solid var(--border)", fontWeight:600, display:"flex", justifyContent:"space-between", alignItems:"center", flexShrink:0}}>
              <span>New task</span>
              <span className="pill">{activeProject?.name || "Project"}</span>
            </div>
            <div style={{padding:16, display:"grid", gap:10, overflowY:"auto", minHeight:0, flex:1}}>
              <div className="field"><label>Title</label><input id="quick-title" autoFocus value={newTitle} onChange={e=>setNewTitle(e.target.value)} onKeyDown={e=>e.key==="Enter"&&createTask()} placeholder="Task title..." /></div>
              <div className="field">
                <label>Description <span style={{color:"var(--muted)", fontWeight:400}}>(optional · Ctrl+Enter to create)</span></label>
                <textarea
                  rows={4}
                  value={newDescription}
                  onChange={e=>setNewDescription(e.target.value)}
                  onKeyDown={e=>{ if (e.key==="Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); createTask(); } }}
                  placeholder="Context, goal, constraints... (Markdown ok)"
                />
              </div>
              {feat("screens") && (
                <div className="field new-task-images">
                  <label>Images <span style={{color:"var(--muted)", fontWeight:400}}>(optional · paste Ctrl+V, drop, or add files; saved to the Screens tab)</span></label>
                  <div className="new-task-image-row">
                    {newImages.map(img => (
                      <figure key={img.dataUrl} className="new-task-image" title={img.name}>
                        <img src={img.dataUrl} alt={img.name} />
                        <button type="button" className="ghost" aria-label={`Remove ${img.name}`} onClick={() => setNewImages(list => list.filter(x => x.dataUrl !== img.dataUrl))}>×</button>
                      </figure>
                    ))}
                    <button type="button" className="ghost new-task-image-add" onClick={() => newImageInput.current?.click()}>+ Add images</button>
                    <input ref={newImageInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={e => { const files = Array.from(e.target.files || []); e.target.value = ""; if (files.length) addNewTaskImages(files); }} />
                  </div>
                  {newImageError && <span className="screens-error">{newImageError}</span>}
                </div>
              )}
              {showNewAcceptance ? (
                <div className="field">
                  <label>Acceptance criteria <span style={{color:"var(--muted)", fontWeight:400}}>(how an agent or reviewer knows it's done)</span></label>
                  <textarea
                    rows={3}
                    value={newAcceptance}
                    onChange={e=>setNewAcceptance(e.target.value)}
                    onKeyDown={e=>{ if (e.key==="Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); createTask(); } }}
                    placeholder={"- [ ] Behaviour X works\n- [ ] Test covers Y"}
                  />
                </div>
              ) : (
                <div>
                  <button type="button" className="ghost" style={{fontSize:12}} onClick={() => setShowNewAcceptance(true)}>+ Acceptance criteria</button>
                </div>
              )}
              <div className="grid2">
                <div className="field"><label>Priority</label><select value={newPriority} onChange={e=>setNewPriority(e.target.value as Priority)}>{PRIORITIES.map(p=><option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}</select></div>
                <div className="field"><label>Status</label><select value={effectiveNewStatus} onChange={e=>setNewStatus(e.target.value)}>{statuses.map(s=><option key={s.key} value={s.key}>{s.label}</option>)}</select></div>
              </div>
              {feat("epics") && projectTasks.some(t => t.kind === "epic" && !t.archivedAt) && (
                <div className="field"><label>Epic <span style={{color:"var(--muted)", fontWeight:400}}>(links the new ticket as its subtask)</span></label>
                  <select value={newParentId} onChange={e=>setNewParentId(e.target.value)}>
                    <option value="">None (top level)</option>
                    {projectTasks.filter(t => t.kind === "epic" && (!t.archivedAt || t.id === newParentId)).map(t => <option key={t.id} value={t.id}>{t.id} · {t.title}</option>)}
                  </select>
                </div>
              )}
              {feat("terminal") && (
                <div className="grid2">
                  <div className="field">
                    <label>Assign agent (optional)</label>
                    <select
                      value={newPreferredHarness}
                      onChange={e => {
                        const v = e.target.value;
                        setNewPreferredHarness(v);
                        if (v === "emiliano" && !newPreferredModel && localModels[0]) setNewPreferredModel(localModels[0]);
                      }}
                    >
                      <option value="">Auto (any harness)</option>
                      {HARNESS_LAUNCHERS.map(h => <option key={h.key} value={h.key}>{h.label}</option>)}
                    </select>
                  </div>
                  {newPreferredHarness === "emiliano" && (
                    <div className="field">
                      <label>Emiliano local model</label>
                      <select value={newPreferredModel} onChange={e => setNewPreferredModel(e.target.value)}>
                        {localModels.length === 0 && <option value="">Default Ollama model</option>}
                        {localModels.map(m => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </div>
                  )}
                </div>
              )}
              <div className="field">
                <label>Repo / folder (defaults to project primary)</label>
                <div style={{display:"flex", gap:8, alignItems:"center"}}>
                  <input
                    className="mono"
                    style={{flex:1}}
                    value={newRepo}
                    onChange={e=>setNewRepo(e.target.value)}
                    placeholder={targetProj?.primaryPath || "Repo/folder path"}
                  />
                  <button
                    type="button"
                    className="ghost"
                    style={{flexShrink:0}}
                    onClick={async () => {
                      try {
                        const { open } = await import("@tauri-apps/plugin-dialog");
                        const picked = await open({
                          directory: true,
                          multiple: false,
                          title: "Select task repo/folder",
                          defaultPath: newRepo.trim() || targetProj?.primaryPath || undefined,
                        });
                        const np = Array.isArray(picked) ? picked[0] : picked;
                        if (np) setNewRepo(String(np));
                      } catch (e) {
                        console.error(e);
                        setErr(String(e));
                      }
                    }}
                  >
                    Browse...
                  </button>
                  {newRepo && (
                    <button type="button" className="ghost" style={{flexShrink:0}} title="Reset to project default" onClick={() => setNewRepo("")}>
                      Clear
                    </button>
                  )}
                </div>
                {quickPaths.length > 0 && (
                  <div style={{display:"flex", gap:6, flexWrap:"wrap", marginTop:6}}>
                    {quickPaths.slice(0, 8).map(p => (
                      <button
                        key={p}
                        type="button"
                        className="ghost mono"
                        title={p}
                        style={{
                          fontSize:11,
                          padding:"2px 7px",
                          borderColor: newRepo === p ? "var(--accent)" : undefined,
                          background: newRepo === p ? "var(--accent-soft)" : undefined,
                          color: newRepo === p ? "var(--accent)" : "var(--muted)",
                        }}
                        onClick={() => setNewRepo(p)}
                      >
                        {relRepo(p)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div style={{display:"flex", gap:8, justifyContent:"flex-end", alignItems:"center", padding:"10px 16px", borderTop:"1px solid var(--border)", background:"var(--panel)", flexShrink:0}}>
                {hasDraftText({ title: newTitle, description: newDescription, acceptance: newAcceptance }) && (
                  <>
                    <span style={{fontSize:11, color:"var(--muted)"}} title="Unsent text is kept if you close this window">Draft saved</span>
                    <button type="button" className="ghost" style={{fontSize:12}} onClick={discardNewTaskDraft}>Discard</button>
                  </>
                )}
                <label style={{display:"flex", gap:6, alignItems:"center", fontSize:12, color:"var(--muted)", marginLeft:"auto", cursor:"pointer"}} title="Keep this window open after creating, to add several tasks in a row">
                  <input type="checkbox" checked={createMore} onChange={e=>setCreateMore(e.target.checked)} />
                  Create more
                </label>
                <button className="ghost" onClick={()=>setShowNewTask(false)}>Cancel</button>
                <button className="primary" onClick={createTask}>Create task</button>
            </div>
          </div>
        </div>
        );
      })()}

      {showProjectForm && (
        <div className="palette-overlay" onClick={() => setShowProjectForm(false)}>
          <div className="palette" style={{width:"min(760px,calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:14, borderBottom:"1px solid var(--border)", fontWeight:600}}>New project</div>
            <div style={{padding:14, display:"grid", gap:10}}>
              <div className="field">
                <label>Board preset</label>
                <div className="board-preset-cards">
                  {BOARD_PRESETS.map(bp => (
                    <button type="button" key={bp.key} className={`board-preset-card ${newBoardPreset === bp.key ? "active" : ""}`} onClick={() => setNewBoardPreset(bp.key)} aria-pressed={newBoardPreset === bp.key}>
                      <strong>{bp.label}</strong>
                      <span className="muted">{bp.forWhat}</span>
                      <span className="mono muted board-preset-cols">{bp.columns.map(c => c.label).join(" · ")}</span>
                      <span className="board-preset-mode">Suits {modeLabel(suggestedMode(bp))}</span>
                    </button>
                  ))}
                  <button type="button" className={`board-preset-card ${newBoardPreset === "" ? "active" : ""}`} onClick={() => setNewBoardPreset("")} aria-pressed={newBoardPreset === ""}>
                    <strong>Blank default</strong>
                    <span className="muted">The standard columns, every feature on; configure later</span>
                  </button>
                </div>
              </div>
              <div style={{display:"grid", gridTemplateColumns:"1fr 220px", gap:10}}>
                <div className="field"><label>Name</label><input autoFocus value={projectName} onChange={e=>setProjectName(e.target.value)} placeholder="Project name..." /></div>
                <div className="field">
                  <div style={{display:"flex", justifyContent:"space-between", alignItems:"center"}}>
                    <label>Ticket Prefix</label>
                    <span className="mono muted" style={{fontSize:10}}>{sanitizePrefix(projectPrefix) || suggestPrefixFromName(projectName)}-A1B2</span>
                  </div>
                  <input
                    className="mono"
                    value={projectPrefix}
                    onChange={e=>setProjectPrefix(sanitizePrefix(e.target.value))}
                    placeholder={suggestPrefixFromName(projectName)}
                    maxLength={8}
                  />
                </div>
              </div>
              <div className="field">
                <div style={{display:"flex", justifyContent:"space-between", alignItems:"center"}}>
                  <label>Folder paths (comma/newline, first becomes primary)</label>
                  <button
                    type="button"
                    className="ghost"
                    style={{fontSize:11, padding:"2px 8px"}}
                    onClick={async () => {
                      try {
                        const { open } = await import("@tauri-apps/plugin-dialog");
                        const picked = await open({ directory: true, multiple: false, title: "Select project folder" });
                        const np = Array.isArray(picked) ? picked[0] : picked;
                        if (np) {
                          const v = String(np);
                          setProjectPaths(prev => prev.trim() ? `${prev.trim()}\n${v}` : v);
                        }
                      } catch (e) { console.error(e); setErr(String(e)); }
                    }}
                  >
                    + Browse folder...
                  </button>
                </div>
                <textarea rows={3} className="mono" value={projectPaths} onChange={e=>setProjectPaths(e.target.value)} placeholder="C:\path\to\repo" />
              </div>
              <div style={{display:"flex", gap:8, justifyContent:"flex-end"}}>
                <button className="ghost" onClick={()=>setShowProjectForm(false)}>Cancel</button>
                <button className="primary" onClick={createProject}>Create project</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showRenameProject && (
        <div className="palette-overlay" onClick={() => setShowRenameProject(false)}>
          <div className="palette" style={{width:"min(560px,calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:14, borderBottom:"1px solid var(--border)", fontWeight:600}}>Rename project</div>
            <div style={{padding:14, display:"grid", gap:10}}>
              <div className="field"><label>Project name</label><input autoFocus value={renameValue} onChange={e=>setRenameValue(e.target.value)} onKeyDown={async e=>{ if(e.key==="Enter"){ const p=projects.find(x=>x.id===activeProjectId); if(p&&renameValue.trim()){ await api.renameProject(p.id, renameValue.trim()); setShowRenameProject(false); await refresh(); } } }} /></div>
              <div style={{display:"flex", gap:8, justifyContent:"flex-end"}}>
                <button className="ghost" onClick={()=>setShowRenameProject(false)}>Cancel</button>
                <button className="primary" onClick={async ()=>{ const p=projects.find(x=>x.id===activeProjectId); if(!p||!renameValue.trim()) return; await api.renameProject(p.id, renameValue.trim()); setShowRenameProject(false); await refresh(); }}>Rename</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {restoreOpen && projects.length > 0 && (
        <RestoreTerminalsDialog
          projects={projects}
          tails={terminalTails}
          onDone={msg => { setRestoreOpen(false); if (msg) showToast(msg); }}
        />
      )}

      {showWorkflow && (() => {
        const otherProjects = projects.filter(p => p.id !== activeProject?.id);
        const selectedCopySourceId = otherProjects.some(p => p.id === copyColumnsFromId)
          ? copyColumnsFromId
          : (otherProjects[0]?.id || "");
        const handleSaveWorkflow = async (forceMigrationReview = false) => {
          if (!activeProject) return;
          const clean = normalizeWorkflowStatuses(workflowDraft);
          if (clean.length === 0) {
            setErr("Add at least one valid column before saving.");
            return;
          }
          try {
            const allProjectTasks = await api.listTasks(undefined, undefined, undefined, activeProject.id);
            const includeOccupied = forceMigrationReview || Boolean(workflowCopiedFromName);
            const affected = computeColumnMigrations(allProjectTasks, statuses, clean, includeOccupied);
            if (affected.length > 0) {
              const initialMap: Record<string, string> = {};
              for (const item of affected) {
                initialMap[item.fromKey] = item.suggestedToKey || clean[0].key;
              }
              setPendingMigration({
                projectId: activeProject.id,
                projectName: activeProject.name,
                copiedFromName: workflowCopiedFromName || undefined,
                nextStatuses: clean,
                items: affected,
                mapping: initialMap,
              });
              return;
            }
            await api.setProjectStatuses(activeProject.id, clean);
            setShowWorkflow(false);
            showToast("Board columns updated");
            await refresh(selectedId);
          } catch (e: any) {
            setErr(String(e?.message || e));
          }
        };
        return (
        <div className="palette-overlay" onClick={() => setShowWorkflow(false)}>
          <div className="modal" style={{width:"min(960px, calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:"12px 16px", borderBottom:"1px solid var(--border)", display:"flex", justifyContent:"space-between", alignItems:"center", flexShrink:0}}>
              <div>
                <strong style={{fontSize:14}}>Board &amp; Workflow Settings</strong>
                <span className="pill" style={{marginLeft:8}}>{activeProject?.name || "Project"}</span>
              </div>
              <div style={{display:"flex", gap:6, alignItems:"center"}}>
                <button className="ghost" style={{fontSize:11, padding:"3px 8px"}} onClick={()=>{ setRenameValue(activeProject?.name||""); setShowRenameProject(true); }}>Rename board</button>
                <button className="ghost" style={{fontSize:11, padding:"3px 8px"}} onClick={()=>setShowProjectPaths(true)}>Paths</button>
                <button className="ghost" style={{fontSize:11, padding:"3px 8px"}} onClick={()=>api.openLogsFolder()} title="Open diagnostics & error logs folder (jefecito.log)">Logs</button>
                <button className="ghost" style={{fontSize:14, padding:"0 6px", lineHeight:1}} onClick={()=>setShowWorkflow(false)}>×</button>
              </div>
            </div>
            <div style={{padding:"12px 16px", display:"flex", flexDirection:"column", flex:1, minHeight:0, overflow:"hidden"}}>
              <div style={{fontSize:12, color:"var(--muted)", marginBottom:10, flexShrink:0}}>
                Configure columns, WIP limits, descriptions, and workflow rules. Reorder columns by dragging the <strong>⠿</strong> handle, with the <strong>▲ / ▼</strong> buttons, or by dragging column headers directly on the board. Done &amp; cancelled columns appear in Archive.
              </div>
              <div className="board-preset-bar">
                <span className="muted">Board preset</span>
                <strong>{presetSummary(activeProject)}</strong>
                <button type="button" className="ghost" onClick={() => setShowPresetPicker(true)}>Choose preset…</button>
                {activeProject && suggestedMode(activeProject) !== appMode && (
                  <button type="button" className="ghost" title={APP_MODES.find(m => m.key === suggestedMode(activeProject))?.hint} onClick={() => setAppMode(suggestedMode(activeProject))}>
                    This board suits {modeLabel(suggestedMode(activeProject))}: switch app mode
                  </button>
                )}
              </div>
              {presetNotice && (
                <div className="workflow-copy-notice" style={{display:"flex", alignItems:"center", justifyContent:"space-between", gap:8, flexWrap:"wrap", flexShrink:0, marginBottom:8}}>
                  <span>{presetNotice}</span>
                  <button type="button" className="primary" style={{fontSize:11, padding:"4px 10px", flexShrink:0}} onClick={() => { setPresetNotice(""); handleSaveWorkflow(true); }}>Next: Move Tickets →</button>
                </div>
              )}
              {otherProjects.length > 0 && (
                <div className="workflow-copy-bar" style={{flexShrink:0}}>
                  <div style={{display:"flex", alignItems:"center", gap:8, flexWrap:"wrap", flex:1}}>
                    <span style={{fontSize:11, fontWeight:600, color:"var(--text)", whiteSpace:"nowrap"}}>Copy columns from project:</span>
                    <select
                      value={selectedCopySourceId}
                      onChange={e => { setCopyColumnsFromId(e.target.value); setCopyColumnsNotice(""); setWorkflowCopiedFromName(""); }}
                      style={{width:"auto", minWidth:210, fontSize:12, padding:"4px 8px"}}
                    >
                      {otherProjects.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({(p.statuses || []).length} columns)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="ghost"
                      style={{fontSize:11, padding:"4px 10px"}}
                      onClick={() => {
                        const src = otherProjects.find(p => p.id === selectedCopySourceId);
                        if (!src || !src.statuses?.length) return;
                        const cloned = [...src.statuses]
                          .sort((a, b) => a.position - b.position)
                          .map((s, idx) => ({ ...s, description: s.description || "", position: idx }));
                        setWorkflowDraft(cloned);
                        setWorkflowCopiedFromName(src.name);
                        setCopyColumnsNotice(`Loaded ${cloned.length} columns from "${src.name}".`);
                      }}
                    >
                      Copy columns
                    </button>
                  </div>
                  {copyColumnsNotice && (
                    <div className="workflow-copy-notice" style={{display:"flex", alignItems:"center", justifyContent:"space-between", gap:8, flexWrap:"wrap"}}>
                      <span>{copyColumnsNotice} Review columns below or continue to map existing tickets.</span>
                      <button
                        type="button"
                        className="primary"
                        style={{fontSize:11, padding:"4px 10px", flexShrink:0}}
                        onClick={() => handleSaveWorkflow(true)}
                      >
                        Next: Move Tickets →
                      </button>
                    </div>
                  )}
                </div>
              )}
              <div style={{display:"grid", gridTemplateColumns:"76px 110px 140px 1fr 90px 60px 54px 54px 32px", gap:8, marginBottom:8, fontSize:11, color:"var(--muted)", fontWeight:600, flexShrink:0, paddingRight:6}}>
                <div>Order</div><div>Key</div><div>Label</div><div>Description</div><div>Color</div><div>WIP</div><div>Done</div><div>Cancel</div><div></div>
              </div>
              <div style={{flex:1, minHeight:120, overflowY:"auto", display:"flex", flexDirection:"column", gap:6, paddingRight:4}}>
                {workflowDraft.map((st,i)=>(
                  <div
                    key={i}
                    onDragOver={e => {
                      if (dragWorkflowRow === null) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      const rect = e.currentTarget.getBoundingClientRect();
                      const side = e.clientY < rect.top + rect.height / 2 ? "above" : "below";
                      if (dragOverWorkflowRow?.index !== i || dragOverWorkflowRow?.side !== side) setDragOverWorkflowRow({ index: i, side });
                    }}
                    onDrop={e => {
                      if (dragWorkflowRow === null) return;
                      e.preventDefault();
                      const insertBefore = (dragOverWorkflowRow?.index === i && dragOverWorkflowRow.side === "below") ? i + 1 : i;
                      setWorkflowDraft(moveWorkflowStatus(workflowDraft, dragWorkflowRow, insertBefore));
                      setDragWorkflowRow(null);
                      setDragOverWorkflowRow(null);
                    }}
                    style={{
                      display:"grid", gridTemplateColumns:"76px 110px 140px 1fr 90px 60px 54px 54px 32px", gap:8, alignItems:"center",
                      opacity: dragWorkflowRow === i ? 0.4 : 1,
                      boxShadow: dragOverWorkflowRow?.index === i && dragWorkflowRow !== i
                        ? (dragOverWorkflowRow.side === "above" ? "inset 0 2px 0 0 var(--accent)" : "inset 0 -2px 0 0 var(--accent)")
                        : undefined,
                    }}
                  >
                    <div style={{display:"flex", gap:2, alignItems:"center"}}>
                      <span
                        draggable
                        onDragStart={e => {
                          setDragWorkflowRow(i);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", String(i));
                          const row = e.currentTarget.parentElement?.parentElement;
                          if (row) e.dataTransfer.setDragImage(row, 12, row.offsetHeight / 2);
                        }}
                        onDragEnd={() => { setDragWorkflowRow(null); setDragOverWorkflowRow(null); }}
                        title="Drag to reorder"
                        style={{cursor:"grab", color:"var(--muted)", padding:"0 3px", fontSize:14, userSelect:"none", lineHeight:1}}
                      >⠿</span>
                      <button className="ghost" disabled={i===0} style={{padding:"2px 5px", fontSize:10, lineHeight:1, opacity:i===0?0.3:1}} onClick={()=>{ if(i===0) return; const v=[...workflowDraft]; const [item]=v.splice(i,1); v.splice(i-1,0,item); setWorkflowDraft(v); }} title="Move left/up">▲</button>
                      <button className="ghost" disabled={i===workflowDraft.length-1} style={{padding:"2px 5px", fontSize:10, lineHeight:1, opacity:i===workflowDraft.length-1?0.3:1}} onClick={()=>{ if(i===workflowDraft.length-1) return; const v=[...workflowDraft]; const [item]=v.splice(i,1); v.splice(i+1,0,item); setWorkflowDraft(v); }} title="Move right/down">▼</button>
                    </div>
                    <input value={st.key} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], key:e.target.value.toLowerCase().replace(/[^a-z0-9_]/g,"_")}; setWorkflowDraft(v); }} placeholder="key" style={{fontFamily:"var(--mono)", fontSize:11}} />
                    <input value={st.label} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], label:e.target.value}; setWorkflowDraft(v); }} placeholder="Label" style={{fontSize:12}} />
                    <input value={st.description||""} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], description:e.target.value}; setWorkflowDraft(v); }} placeholder="Description for agents/UI" style={{fontSize:11}} />
                    <div style={{display:"flex", alignItems:"center", gap:4}}>
                      <span className="status-dot" style={{background:st.color||"#7A7F87", flexShrink:0}} />
                      <input value={st.color} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], color:e.target.value}; setWorkflowDraft(v); }} placeholder="#hex" style={{fontSize:11, padding:"4px 6px"}} />
                    </div>
                    <input type="number" min={0} value={st.wipLimit||0} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], wipLimit:Math.max(0,parseInt(e.target.value||"0",10)||0)}; setWorkflowDraft(v); }} title="WIP limit (0=none)" style={{fontSize:11, padding:"4px 6px"}} />
                    <label style={{fontSize:11, display:"flex", alignItems:"center", gap:3}}><input type="checkbox" checked={st.isDone} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], isDone:e.target.checked, isCancelled:e.target.checked?false:v[i].isCancelled}; setWorkflowDraft(v); }} /> done</label>
                    <label style={{fontSize:11, display:"flex", alignItems:"center", gap:3}}><input type="checkbox" checked={st.isCancelled} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], isCancelled:e.target.checked, isDone:e.target.checked?false:v[i].isDone}; setWorkflowDraft(v); }} /> cancel</label>
                    <button className="ghost" title="Remove column" style={{color:"var(--red)", fontWeight:700, padding:"2px 6px", fontSize:13}} onClick={()=>{ if(!confirm(`Remove column "${st.label}" from workflow draft? Save settings to apply.`)) return; setWorkflowDraft(workflowDraft.filter((_,j)=>j!==i)); }}>×</button>
                  </div>
                ))}
              </div>
            </div>
            <div className="board-setting-row">
              <label htmlFor="term-preview-lines">Terminal preview on cards</label>
              <select
                id="term-preview-lines"
                style={{width:"auto", fontSize:12, padding:"3px 8px"}}
                value={activeProject?.terminalPreviewLines ?? 3}
                onChange={async e => {
                  if (!activeProject) return;
                  const p = await api.setProjectTerminalPreview(activeProject.id, Number(e.target.value));
                  if (p) setProjects(ps => ps.map(x => (x.id === p.id ? p : x)));
                }}
              >
                {PREVIEW_LINE_CHOICES.map(n => <option key={n} value={n}>{n === 0 ? "Off" : `Last ${n} line${n > 1 ? "s" : ""}`}</option>)}
              </select>
              <span className="muted">Cards of tickets with a running terminal show its latest output. Saved right away.</span>
            </div>
            <div className="board-setting-row">
              <label htmlFor="card-screens">Screenshots on cards</label>
              <select
                id="card-screens"
                style={{width:"auto", fontSize:12, padding:"3px 8px"}}
                value={cardScreens}
                onChange={e => {
                  const mode = e.target.value as CardScreensMode;
                  setCardScreens(mode);
                  if (activeProject) saveCardScreens(localStorage, activeProject.id, mode);
                }}
              >
                {CARD_SCREENS_CHOICES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
              <span className="muted">A small picture on the right of cards with screenshots. Before → after fades from the old screen to the new one while you hover the card. Saved right away on this device.</span>
            </div>
            <div className="board-setting-row">
              <label htmlFor="sound-mode">🔊 Sound notifications</label>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <select
                  id="sound-mode"
                  style={{ width: "auto", fontSize: 12, padding: "3px 8px" }}
                  value={soundSettings.mode}
                  onChange={e => setSoundSettings(s => ({ ...s, mode: e.target.value as SoundMode }))}
                >
                  {SOUND_MODE_OPTIONS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
                {soundSettings.mode !== "off" && (
                  <>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--muted)" }}>
                      Vol
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={soundSettings.volume}
                        onChange={e => setSoundSettings(s => ({ ...s, volume: Number(e.target.value) }))}
                        style={{ width: 72 }}
                      />
                    </label>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--muted)", cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={soundSettings.onlyUnfocused}
                        onChange={e => setSoundSettings(s => ({ ...s, onlyUnfocused: e.target.checked }))}
                        style={{ width: "auto" }}
                      />
                      Only when unfocused
                    </label>
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 11, padding: "2px 8px" }}
                      onClick={() => playSound("finished", soundSettings, { force: true })}
                    >
                      Test chime
                    </button>
                  </>
                )}
              </div>
              {soundSettings.mode !== "off" && (
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
                  {SOUND_EVENT_META.map(ev => (
                    <label key={ev.key} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--muted)", cursor: "pointer" }} title={ev.hint}>
                      <input
                        type="checkbox"
                        checked={soundSettings.events[ev.key]}
                        onChange={e => setSoundSettings(s => ({ ...s, events: { ...s.events, [ev.key]: e.target.checked } }))}
                        style={{ width: "auto" }}
                      />
                      {ev.label}
                    </label>
                  ))}
                </div>
              )}
              <span className="muted">Zero-dependency Web Audio chimes saved on this device so you hear when agents finish, need help, or hit a limit.</span>
            </div>
            {feat("terminal") && (
              <div className="board-setting-row">
                <label>🤖 Emiliano Local Models</label>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span className="muted" style={{ fontSize: 11 }}>Fast “What is this?” model:</span>
                  <select
                    style={{ width: "auto", fontSize: 12, padding: "3px 8px" }}
                    value={explainModel}
                    onChange={e => { setExplainModel(e.target.value); writeLocal("jefecito.explainModel", e.target.value); }}
                  >
                    <option value="">Auto (fastest local model)</option>
                    {localModels.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                  <input
                    className="mono"
                    style={{ width: 170, fontSize: 11, padding: "3px 7px" }}
                    placeholder="Pull model (e.g. qwen3:4b)"
                    value={pullModelDraft}
                    onChange={e => setPullModelDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="ghost"
                    style={{ fontSize: 11, padding: "3px 8px" }}
                    disabled={pullingModel || !pullModelDraft.trim()}
                    onClick={async () => {
                      const target = pullModelDraft.trim();
                      setPullingModel(true);
                      try {
                        await api.pullLocalModel(target);
                        setPullModelDraft("");
                        refreshEmilianoModels();
                        showToast(`Downloaded ${target} for Emiliano`);
                      } catch (e: any) {
                        setErr(String(e?.message || e));
                      } finally {
                        setPullingModel(false);
                      }
                    }}
                  >
                    {pullingModel ? "Pulling…" : "⬇ Download"}
                  </button>
                </div>
                {emilianoModels.length > 0 ? (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                    {emilianoModels.map(m => (
                      <span key={m.name} className="pill" style={{ fontSize: 10 }}>
                        {m.name}{m.size ? ` · ${m.size}` : ""}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="muted">No local Ollama models detected yet. Install Ollama or download a model above for Emiliano.</span>
                )}
              </div>
            )}
            <div style={{display:"flex", justifyContent:"space-between", alignItems:"center", padding:"12px 16px", borderTop:"1px solid var(--border)", flexShrink:0, background:"var(--panel)"}}>
              <button className="ghost" onClick={()=>{ const n=workflowDraft.length+1; setWorkflowDraft([...workflowDraft,{key:`status_${n}`,label:`Status ${n}`,color:"#7A7F87",description:"",position:workflowDraft.length,isDone:false,isCancelled:false,wipLimit:0}]); }}>+ Add column</button>
              <div style={{display:"flex", gap:8}}>
                <button className="ghost" onClick={()=>setShowWorkflow(false)}>Cancel</button>
                <button className="primary" onClick={() => handleSaveWorkflow(false)}>
                  {workflowCopiedFromName ? "Next: Move Tickets →" : "Save settings"}
                </button>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {explainCtxMenu && (
        <div
          className="context-menu"
          style={{ left: explainCtxMenu.x, top: explainCtxMenu.y, zIndex: 92 }}
          onClick={e => e.stopPropagation()}
        >
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              const req = explainCtxMenu;
              setExplainCtxMenu(null);
              setExplainReq({ selection: req.selection, context: req.context, taskTitle: req.taskTitle });
            }}
          >
            <span className="icon">💡</span>
            <span>What is this? (Emiliano Local)</span>
          </button>
        </div>
      )}

      {explainReq && (
        <ExplainPopover
          selection={explainReq.selection}
          context={explainReq.context}
          taskTitle={explainReq.taskTitle}
          localModels={localModels}
          defaultModel={explainModel}
          onChangeDefaultModel={m => { setExplainModel(m); writeLocal("jefecito.explainModel", m); }}
          onClose={() => setExplainReq(null)}
        />
      )}

      {askAppMode && (
        <div className="palette-overlay" style={{zIndex:70}}>
          <div className="modal mode-choice" role="dialog" aria-label="How will you use Jefecito?">
            <div className="mode-choice-head">
              <strong>How will you use Jefecito?</strong>
              <span className="muted">Pick one to start. You can switch any time with the Light / Advanced toggle in the top bar.</span>
            </div>
            <div className="mode-choice-cards">
              {MODE_CHOICES.map(c => (
                <button key={c.key} type="button" className="mode-choice-card" onClick={() => setAppMode(c.key)}>
                  <span className="mode-choice-tag">{APP_MODES.find(m => m.key === c.key)?.label}</span>
                  <strong>{c.title}</strong>
                  <span>{c.body}</span>
                  <span className="muted">{c.examples}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {showWorkflow && showPresetPicker && (
        <div className="palette-overlay" style={{zIndex:60}} onClick={() => setShowPresetPicker(false)}>
          <div className="modal" style={{width:"min(860px, calc(100vw - 24px))"}} onClick={e => e.stopPropagation()} role="dialog" aria-label="Choose a board preset">
            <div style={{padding:"12px 16px", borderBottom:"1px solid var(--border)", display:"flex", justifyContent:"space-between", alignItems:"center", flexShrink:0}}>
              <strong style={{fontSize:14}}>Choose a board preset</strong>
              <button className="ghost" style={{fontSize:14, padding:"0 6px", lineHeight:1}} onClick={() => setShowPresetPicker(false)} aria-label="Close">×</button>
            </div>
            <div className="board-presets" style={{overflowY:"auto", borderTop:"none"}}>
              <span className="muted" style={{fontSize:12}}>A preset sets columns, workflow rules and features in one step. Applying copies it onto this board only; you review the columns and move tickets before anything changes on the board.</span>
              <div className="board-preset-cards">
                {BOARD_PRESETS.map(bp => (
                  <div key={bp.key} className={`board-preset-card ${activeProject?.boardPreset === bp.key ? "active" : ""}`}>
                    <strong>{bp.label}{activeProject?.boardPreset === bp.key ? " · current" : ""}</strong>
                    <span className="muted">{bp.forWhat}</span>
                    <span className="mono muted board-preset-cols">{bp.columns.map(c => c.label).join(" · ")}</span>
                    <span className="board-preset-mode">Suits {modeLabel(suggestedMode(bp))}</span>
                    <button type="button" className="ghost" onClick={() => applyBoardPreset(bp.key)}>Apply</button>
                  </div>
                ))}
              </div>
              <div className="board-feature-toggles">
                <span className="muted">Features on this board (saved right away):</span>
                {BOARD_FEATURES.map(f => (
                  <label key={f.key} title={f.hint}>
                    <input type="checkbox" checked={featureEnabled(activeProject, f.key)} onChange={e => toggleBoardFeature(f.key, e.target.checked)} />
                    {f.label}
                  </label>
                ))}
                {appMode === "light" && <span className="muted">Light mode hides Git, Terminal and Gates on every board. Switch to Advanced in the top bar to see them.</span>}
              </div>
            </div>
            <div style={{display:"flex", justifyContent:"flex-end", padding:"10px 16px", borderTop:"1px solid var(--border)", flexShrink:0}}>
              <button className="ghost" onClick={() => setShowPresetPicker(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {pendingMigration && (() => {
        const totalTicketsInView = pendingMigration.items.reduce((sum, item) => sum + item.ticketCount, 0);
        const movingTicketsCount = pendingMigration.items.reduce((sum, item) => {
          const target = pendingMigration.mapping[item.fromKey] || pendingMigration.nextStatuses[0]?.key || "";
          return sum + (target !== item.fromKey ? item.ticketCount : 0);
        }, 0);
        return (
        <div className="palette-overlay" style={{zIndex:70}} onClick={() => setPendingMigration(null)}>
          <div className="modal" style={{width:"min(740px, calc(100vw - 24px))"}} onClick={e => e.stopPropagation()}>
            <div style={{padding:"12px 16px", borderBottom:"1px solid var(--border)", display:"flex", justifyContent:"space-between", alignItems:"center", flexShrink:0}}>
              <div style={{display:"flex", alignItems:"center", gap:8, flexWrap:"wrap"}}>
                <strong style={{fontSize:14}}>Move Tickets to New Columns</strong>
                <span className="pill">{pendingMigration.projectName}</span>
                <span className="pill" style={{color:"#9A3412", borderColor:"#F0C9B5", background:"#FFF4ED", fontWeight:600}}>
                  {totalTicketsInView} ticket{totalTicketsInView === 1 ? "" : "s"} in {pendingMigration.items.length} column{pendingMigration.items.length === 1 ? "" : "s"}
                </span>
              </div>
              <button className="ghost" style={{fontSize:14, padding:"0 6px", lineHeight:1}} onClick={() => setPendingMigration(null)}>×</button>
            </div>
            <div style={{padding:"12px 16px", display:"flex", flexDirection:"column", gap:10, flex:1, minHeight:0, overflow:"hidden"}}>
              <div style={{fontSize:12, color:"var(--muted)", lineHeight:1.45, flexShrink:0}}>
                {pendingMigration.copiedFromName
                  ? `You copied columns from "${pendingMigration.copiedFromName}". Review every column that currently has tickets and choose where each group should live in the new board.`
                  : "The columns below currently contain tickets and are being removed or re-keyed in your new configuration. Choose which new column each group of tickets should move to before applying."}
              </div>
              <div className="migration-header" style={{flexShrink:0}}>
                <div>Current Column (with tickets)</div>
                <div />
                <div>Move Tickets To</div>
              </div>
              <div className="migration-list" style={{flex:1, minHeight:0}}>
                {pendingMigration.items.map(item => (
                  <div key={item.fromKey} className="migration-row">
                    <div className="migration-source">
                      <div style={{display:"flex", alignItems:"center", gap:6, flexWrap:"wrap"}}>
                        <span className="status-dot" style={{background: item.fromColor, marginRight:0}} />
                        <strong style={{fontSize:12}}>{item.fromLabel}</strong>
                        <span className="mono muted" style={{fontSize:10}}>({item.fromKey})</span>
                        <span className="pill" style={{fontSize:10, fontWeight:600}}>
                          {item.ticketCount} ticket{item.ticketCount === 1 ? "" : "s"}
                        </span>
                        {item.isRemoved ? (
                          <span className="update-badge tone-warn">REMOVED</span>
                        ) : (
                          <span className="update-badge tone-success">KEPT</span>
                        )}
                      </div>
                      <div className="mono muted" style={{fontSize:10, marginTop:3}}>
                        {item.sampleTicketIds.join(", ")}
                        {item.ticketCount > item.sampleTicketIds.length ? ` +${item.ticketCount - item.sampleTicketIds.length} more` : ""}
                      </div>
                    </div>
                    <div className="migration-arrow">→</div>
                    <div>
                      <select
                        value={pendingMigration.mapping[item.fromKey] || pendingMigration.nextStatuses[0]?.key || ""}
                        onChange={e => {
                          const nextVal = e.target.value;
                          setPendingMigration(prev => prev ? ({
                            ...prev,
                            mapping: { ...prev.mapping, [item.fromKey]: nextVal },
                          }) : null);
                        }}
                        style={{fontSize:12}}
                      >
                        {pendingMigration.nextStatuses.map(ns => (
                          <option key={ns.key} value={ns.key}>
                            {ns.label} ({ns.key})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div style={{display:"flex", justifyContent:"space-between", alignItems:"center", padding:"12px 16px", borderTop:"1px solid var(--border)", flexShrink:0, background:"var(--panel)"}}>
              <button type="button" className="ghost" onClick={() => setPendingMigration(null)}>← Back to settings</button>
              <div style={{display:"flex", gap:8}}>
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    try {
                      await api.migrateProjectStatuses(
                        pendingMigration.projectId,
                        pendingMigration.nextStatuses,
                        pendingMigration.mapping,
                      );
                      setPendingMigration(null);
                      setWorkflowCopiedFromName("");
                      setShowWorkflow(false);
                      showToast(
                        movingTicketsCount > 0
                          ? `Saved columns & moved ${movingTicketsCount} ticket${movingTicketsCount === 1 ? "" : "s"}`
                          : "Saved new board columns",
                      );
                      await refresh(selectedId);
                    } catch (e: any) {
                      setErr(String(e?.message || e));
                    }
                  }}
                >
                  {movingTicketsCount > 0
                    ? `Apply & Move ${movingTicketsCount} Ticket${movingTicketsCount === 1 ? "" : "s"}`
                    : "Apply New Columns"}
                </button>
              </div>
            </div>
          </div>
        </div>
        );
      })()}


      {showProjectPaths && (
        <div className="palette-overlay" onClick={() => setShowProjectPaths(false)}>
          <div className="palette" style={{width:"min(860px,calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:14, borderBottom:"1px solid var(--border)", fontWeight:600}}>Project paths / location</div>
            <div style={{padding:14, display:"grid", gap:10}}>
              {(() => { const p = projects.find(x=>x.id===activeProjectId) || projects[0]; if (!p) return <div className="muted">No project.</div>; return (<>
                <div className="muted" style={{fontSize:12}}><strong>{p.name}</strong> — primary folder used by “Copy ref” when task repo is empty. Moving/changing here updates Jefecito reference only (does not move files on disk).</div>
                <div style={{display:"flex", gap:8}}>
                  <input value={newPathInput} onChange={e=>setNewPathInput(e.target.value)} placeholder="Add folder/repo path..." style={{flex:1}} />
                  <button className="ghost" onClick={async ()=>{ try{ const { open } = await import("@tauri-apps/plugin-dialog"); const picked = await open({directory:true,multiple:false,title:"Select project folder"}); if(picked) setNewPathInput(String(picked)); }catch(e){ console.error(e); setErr(String(e)); } }}>Browse...</button>
                  <button className="primary" onClick={async ()=>{ if(!newPathInput.trim()) return; await api.addProjectPath(p.id,newPathInput.trim()); setNewPathInput(""); await refresh(); }}>Add</button>
                </div>
                <div style={{display:"grid", gap:8, maxHeight:360, overflow:"auto"}}>
                  {p.paths.length===0 && <div className="muted">No paths. Add a folder reference so copied task refs tell coding agents where to work.</div>}
                  {p.paths.map(path => {
                    const isPrimary = p.primaryPath === path;
                    return (
                    <div key={path} className={`path-row ${isPrimary ? "is-primary" : ""}`} style={{display:"grid", gridTemplateColumns:"minmax(0,1fr) auto auto auto auto auto", gap:6, alignItems:"center"}}>
                      <div className="mono path-text" title={path} style={{fontSize:12,padding:"2px 4px",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{path}</div>
                      {isPrimary ? <span className="primary-badge">★ PRIMARY</span> : <span className="pill">path</span>}
                      <button className="ghost" onClick={async ()=>{ try{ const { open } = await import("@tauri-apps/plugin-dialog"); const picked = await open({directory:true,multiple:false,title:"Select replacement folder", defaultPath:path}); const np = Array.isArray(picked)?picked[0]:picked; if(np && String(np)!==path){ await api.updateProjectPath(p.id,path,String(np)); await refresh(); } }catch(e){ console.error(e); setErr(String(e)); } }}>Edit</button>
                      <button className="ghost" disabled={isPrimary} style={isPrimary ? {opacity:0.45, cursor:"default"} : undefined} onClick={async ()=>{ await api.setPrimaryProjectPath(p.id,path); await refresh(); }}>Set primary</button>
                      <button className="ghost" onClick={async ()=>{ await navigator.clipboard?.writeText(path); }}>Copy</button>
                      <button className="ghost" style={{color:"var(--red)"}} onClick={async ()=>{ if(!confirm(`Remove path from project?
${path}`)) return; await api.removeProjectPath(p.id,path); await refresh(); }}>Remove</button>
                    </div>
                    );
                  })}
                </div>
              </>); })()}
              <div style={{display:"flex", justifyContent:"flex-end"}}><button className="ghost" onClick={()=>setShowProjectPaths(false)}>Close</button></div>
            </div>
          </div>
        </div>
      )}

      {tabContextMenu && (
        <div
          className="context-menu"
          style={{
            top: Math.min(tabContextMenu.y, window.innerHeight - 240),
            left: Math.min(tabContextMenu.x, window.innerWidth - 220),
          }}
          onClick={e=>e.stopPropagation()}
        >
          <div style={{padding:"6px 10px 4px", fontSize:11, fontWeight:700, color:"var(--muted)", textTransform:"uppercase"}}>
            {projects.find(p=>p.id===tabContextMenu.projectId)?.name || "Project"}
          </div>
          <button className="context-menu-item" onClick={()=>{ const pid=tabContextMenu.projectId; setTabContextMenu(null); openProjectConfig(pid); }}>
            <span className="icon">⚙</span>
            <span>Configure project...</span>
          </button>
          <button className="context-menu-item" onClick={()=>{ const p=projects.find(x=>x.id===tabContextMenu.projectId); setTabContextMenu(null); setRenameValue(p?.name||""); setShowRenameProject(true); }}>
            <span className="icon">✏</span>
            <span>Rename project...</span>
          </button>
          <button className="context-menu-item" onClick={()=>{ const pid=tabContextMenu.projectId; setTabContextMenu(null); switchProject(pid); setShowProjectPaths(true); }}>
            <span className="icon">📁</span>
            <span>Paths &amp; folders...</span>
          </button>
          <button className="context-menu-item" onClick={()=>{ const pid=tabContextMenu.projectId; const target=projects.find(x=>x.id===pid); setTabContextMenu(null); switchProject(pid); openBoardSettings(target); }}>
            <span className="icon">📋</span>
            <span>Workflow &amp; columns...</span>
          </button>
          {(() => {
            const target = projects.find(x => x.id === tabContextMenu.projectId);
            if (!target) return null;
            return (
              <button
                className="context-menu-item"
                title={target.hidden ? "Show this board in the tabs, switcher and HQ tower again" : "Hide this board: it leaves the tabs, switcher and HQ tower until you show the Underground. Tickets are untouched."}
                onClick={async () => {
                  setTabContextMenu(null);
                  try {
                    const p = await api.setProjectHidden(target.id, !target.hidden);
                    if (p) setProjects(ps => ps.map(x => (x.id === p.id ? p : x)));
                    showToast(target.hidden ? `${target.name} is back up from the Underground` : `${target.name} moved to the Underground (⛏ in the tab bar shows it)`);
                  } catch (e: any) { setErr(String(e?.message || e)); }
                }}
              >
                <span className="icon">⛏</span>
                <span>{target.hidden ? "Bring up from the Underground" : "Move to the Underground"}</span>
              </button>
            );
          })()}
          <div className="context-menu-divider" />
          <button className="context-menu-item" onClick={()=>{ const pid=tabContextMenu.projectId; setTabContextMenu(null); switchProject(pid); setShowNewTask(true); }}>
            <span className="icon">➕</span>
            <span>New task in project</span>
          </button>
          <button className="context-menu-item" onClick={()=>{ const pid=tabContextMenu.projectId; const target=projects.find(x=>x.id===pid); setTabContextMenu(null); switchProject(pid); openBulkAdd(target); }}>
            <span className="icon">📥</span>
            <span>Bulk add / import tasks...</span>
          </button>
        </div>
      )}

      {showProjectConfig && (() => {
        const previewPrefix = sanitizePrefix(configProjectPrefix) || "JEF";
        const sortedPaths = [...configProjectPaths].sort((a, b) => {
          if (a === configProjectPrimary) return -1;
          if (b === configProjectPrimary) return 1;
          return a.localeCompare(b);
        });
        const parsedProtected = configProtectedBranches.split(",").map(s => s.trim()).filter(Boolean);
        return (
        <div className="palette-overlay" onClick={() => setShowProjectConfig(false)}>
          <div className="modal" style={{width:"min(820px, calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:"14px 18px", borderBottom:"1px solid var(--border)", display:"flex", justifyContent:"space-between", alignItems:"center", flexShrink:0}}>
              <div style={{display:"flex", alignItems:"center", gap:8}}>
                <strong style={{fontSize:15}}>Configure Project</strong>
                <span className="pill">{projects.find(p=>p.id===configProjectId)?.name || "Project"}</span>
                <span className="pill" style={{color:"var(--accent)", borderColor:"#E59F7B", background:"#FFF6F0", fontWeight:600}}>{previewPrefix}-*</span>
              </div>
              <button className="ghost" style={{fontSize:14, padding:"2px 8px", lineHeight:1}} onClick={()=>setShowProjectConfig(false)}>×</button>
            </div>
            <div style={{padding:18, display:"grid", gap:14, overflowY:"auto"}}>
              <div style={{display:"grid", gridTemplateColumns:"1fr 240px", gap:12, alignItems:"start"}}>
                <div className="field">
                  <label style={{fontWeight:600}}>Project Name</label>
                  <input
                    value={configProjectName}
                    onChange={e=>setConfigProjectName(e.target.value)}
                    placeholder="Project name..."
                    style={{fontSize:13}}
                  />
                </div>

                <div className="field">
                  <div style={{display:"flex", justifyContent:"space-between", alignItems:"center"}}>
                    <label style={{fontWeight:600}}>Ticket ID Prefix</label>
                    <span className="mono" style={{fontSize:10, color:"var(--accent)", fontWeight:600}}>{previewPrefix}-A1B2C3D4</span>
                  </div>
                  <input
                    className="mono"
                    value={configProjectPrefix}
                    onChange={e=>setConfigProjectPrefix(sanitizePrefix(e.target.value))}
                    placeholder="JEF"
                    maxLength={8}
                    style={{fontSize:13, fontWeight:600, letterSpacing:"0.04em"}}
                  />
                  <div className="muted" style={{fontSize:10}}>2–8 alphanumeric chars · applies to new tickets</div>
                </div>
              </div>

              <div className="field">
                <div style={{display:"flex", alignItems:"center", justifyContent:"space-between", gap:8}}>
                  <label style={{fontWeight:600}}>Associated Folders &amp; Repositories</label>
                  <span className="muted" style={{fontSize:11}}>★ Primary is the default folder for new tickets &amp; agent prompts</span>
                </div>
                <div style={{display:"flex", gap:8, marginBottom:8}}>
                  <input
                    value={configNewPath}
                    onChange={e=>setConfigNewPath(e.target.value)}
                    onKeyDown={e=>{
                      if (e.key === "Enter") {
                        const p = configNewPath.trim();
                        if(p && !configProjectPaths.includes(p)) {
                          setConfigProjectPaths([...configProjectPaths, p]);
                          if(!configProjectPrimary.trim()) setConfigProjectPrimary(p);
                          setConfigNewPath("");
                        }
                      }
                    }}
                    placeholder="Add folder/repo path..."
                    style={{flex:1, fontFamily:"var(--mono)", fontSize:12}}
                  />
                  <button
                    type="button"
                    className="ghost"
                    style={{flexShrink:0}}
                    onClick={async ()=>{
                      try {
                        const { open } = await import("@tauri-apps/plugin-dialog");
                        const picked = await open({ directory: true, multiple: false, title: "Select folder to add", defaultPath: configProjectPrimary || undefined });
                        const np = Array.isArray(picked) ? picked[0] : picked;
                        if(np) {
                          const v = String(np);
                          if (!configProjectPaths.includes(v)) {
                            setConfigProjectPaths(prev => [...prev, v]);
                            if (!configProjectPrimary.trim()) setConfigProjectPrimary(v);
                          }
                          setConfigNewPath("");
                        }
                      } catch(e) { console.error(e); setErr(String(e)); }
                    }}
                  >
                    + Browse...
                  </button>
                  <button
                    type="button"
                    className="primary"
                    style={{flexShrink:0}}
                    onClick={()=>{
                      const p = configNewPath.trim();
                      if(p && !configProjectPaths.includes(p)) {
                        setConfigProjectPaths([...configProjectPaths, p]);
                        if(!configProjectPrimary.trim()) setConfigProjectPrimary(p);
                        setConfigNewPath("");
                      }
                    }}
                  >
                    Add
                  </button>
                </div>

                <div style={{maxHeight:185, overflow:"auto", display:"flex", flexDirection:"column", gap:6}}>
                  {sortedPaths.length === 0 && (
                    <div className="muted" style={{fontSize:12, padding:8, border:"1px dashed var(--border)", borderRadius:6}}>
                      No associated folder paths. Click + Browse... or paste a path above.
                    </div>
                  )}
                  {sortedPaths.map(p => {
                    const isPrimary = configProjectPrimary.trim() === p;
                    return (
                    <div key={p} className={`path-row ${isPrimary ? "is-primary" : ""}`}>
                      <div style={{display:"flex", alignItems:"center", gap:8, minWidth:0, flex:1}}>
                        {isPrimary && <span className="primary-badge">★ PRIMARY</span>}
                        <span className="mono path-text" title={p} style={{fontSize:11, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap"}}>{p}</span>
                      </div>
                      <div style={{display:"flex", gap:4, flexShrink:0}}>
                        <button
                          type="button"
                          className="ghost"
                          style={{
                            fontSize:11,
                            padding:"2px 7px",
                            background: isPrimary ? "#FFFFFF" : undefined,
                            borderColor: isPrimary ? "#E59F7B" : undefined,
                            color: isPrimary ? "#7C2D12" : undefined,
                          }}
                          title="Change this folder"
                          onClick={async ()=>{
                            try {
                              const { open } = await import("@tauri-apps/plugin-dialog");
                              const picked = await open({ directory: true, multiple: false, title: "Select replacement folder", defaultPath: p });
                              const np = Array.isArray(picked) ? picked[0] : picked;
                              if (np) {
                                const v = String(np);
                                setConfigProjectPaths(prev => Array.from(new Set(prev.map(x => (x === p ? v : x)))));
                                if (isPrimary) setConfigProjectPrimary(v);
                              }
                            } catch(e) { console.error(e); setErr(String(e)); }
                          }}
                        >
                          Browse...
                        </button>
                        {!isPrimary && (
                          <button type="button" className="ghost" style={{fontSize:11, padding:"2px 6px"}} onClick={()=>setConfigProjectPrimary(p)}>Set primary</button>
                        )}
                        <button
                          type="button"
                          className="ghost"
                          style={{color:"var(--red)", fontSize:11, padding:"2px 6px"}}
                          onClick={()=>{
                            const next = configProjectPaths.filter(x=>x!==p);
                            setConfigProjectPaths(next);
                            if (isPrimary) setConfigProjectPrimary(next[0] || "");
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                    );
                  })}
                </div>
              </div>

              <div className="policy-box">
                <div style={{display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:8, flexWrap:"wrap"}}>
                  <div>
                    <div style={{fontWeight:650, fontSize:12}}>Agent Workflow &amp; Approval Gates (Textual Policy)</div>
                    <div className="muted" style={{fontSize:11}}>
                      Guides coding agents on what they can do autonomously vs. where they must stop for your confirmation. Keeps all Kanban columns intact.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="ghost"
                    style={{fontSize:11, padding:"3px 8px", flexShrink:0}}
                    title="Write .jefecito/WORKFLOW.md into this project's Primary Working Directory"
                    onClick={async () => {
                      if (!configProjectId) return;
                      try {
                        await api.setProjectWorkflowPolicy(configProjectId, configWorkflowPolicy, configWorkflowMode, configDevBranch, configProtectedBranches);
                        const written = await api.exportProjectWorkflowMd(configProjectId);
                        setExportWorkflowMsg(`Exported to ${written}`);
                        showToast("Exported .jefecito/WORKFLOW.md");
                      } catch (e: any) {
                        setExportWorkflowMsg(`Export failed: ${String(e?.message || e)}`);
                      }
                    }}
                  >
                    Export .jefecito/WORKFLOW.md
                  </button>
                </div>

                <div style={{display:"flex", gap:6, flexWrap:"wrap", alignItems:"center"}}>
                  <span className="muted" style={{fontSize:10, fontWeight:600, textTransform:"uppercase"}}>Presets:</span>
                  {Object.entries(WORKFLOW_PRESETS).map(([key, preset]) => (
                    <button
                      key={key}
                      type="button"
                      className={`preset-pill ${configWorkflowMode === key ? "active" : ""}`}
                      onClick={() => {
                        setConfigWorkflowMode(key);
                        setConfigDevBranch(preset.devBranch);
                        setConfigProtectedBranches(preset.protectedBranches);
                        setConfigWorkflowPolicy(preset.policy);
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid2">
                  <div className="field">
                    <label>Autonomous Integration Branch</label>
                    <input
                      className="mono"
                      value={configDevBranch}
                      onChange={e => { setConfigDevBranch(e.target.value); setConfigWorkflowMode("custom"); }}
                      placeholder="e.g. dev (leave blank if none)"
                      style={{fontSize:12}}
                    />
                  </div>
                  <div className="field">
                    <label>Protected Branches (Human Confirmation Required)</label>
                    <input
                      className="mono"
                      value={configProtectedBranches}
                      onChange={e => { setConfigProtectedBranches(e.target.value); setConfigWorkflowMode("custom"); }}
                      placeholder="main, master, prod"
                      style={{fontSize:12}}
                    />
                  </div>
                </div>

                <div className="field">
                  <label>Textual Agent Rules (injected into copied prompts &amp; WORKFLOW.md)</label>
                  <textarea
                    rows={4}
                    value={configWorkflowPolicy}
                    onChange={e => { setConfigWorkflowPolicy(e.target.value); setConfigWorkflowMode("custom"); }}
                    placeholder="e.g. Agent takes all work autonomously until merge to dev (after tests pass). HARD STOP: require explicit human confirmation before merging to master/prod."
                    style={{fontSize:12, lineHeight:1.45}}
                  />
                </div>

                <div style={{display:"flex", gap:6, flexWrap:"wrap", alignItems:"center"}}>
                  {configDevBranch.trim() && (
                    <span className="policy-chip auto">● AUTO: Work &amp; merge → {configDevBranch.trim()}</span>
                  )}
                  {parsedProtected.length > 0 && (
                    <span className="policy-chip gate">◆ HUMAN GATE: Confirm → {parsedProtected.join(", ")}</span>
                  )}
                  {exportWorkflowMsg && (
                    <span className="mono muted" style={{fontSize:10}}>{exportWorkflowMsg}</span>
                  )}
                </div>
              </div>

              <div style={{padding:"10px 12px", background:"#FBFAF7", border:"1px solid var(--border)", borderRadius:6, display:"flex", justifyContent:"space-between", alignItems:"center"}}>
                <div>
                  <div style={{fontWeight:600, fontSize:12}}>Board Columns &amp; Statuses</div>
                  <div className="muted" style={{fontSize:11}}>Configure Kanban columns, WIP limits, and stage labels for this project.</div>
                </div>
                <button
                  type="button"
                  className="ghost"
                  onClick={()=>{
                    setShowProjectConfig(false);
                    switchProject(configProjectId);
                    openBoardSettings();
                  }}
                >
                  ⚙ Configure Columns
                </button>
              </div>

              <div style={{display:"flex", justifyContent:"flex-end", gap:8, paddingTop:10, borderTop:"1px solid var(--border)"}}>
                <button type="button" className="ghost" onClick={()=>setShowProjectConfig(false)}>Cancel</button>
                <button
                  type="button"
                  className="primary"
                  onClick={async ()=>{
                    if(!configProjectId) return;
                    const name = configProjectName.trim();
                    if(name) {
                      await api.renameProject(configProjectId, name);
                    }
                    await api.setProjectPrefix(configProjectId, sanitizePrefix(configProjectPrefix) || "JEF");
                    await api.setProjectWorkflowPolicy(
                      configProjectId,
                      configWorkflowPolicy,
                      configWorkflowMode,
                      configDevBranch,
                      configProtectedBranches
                    );
                    const primary = configProjectPrimary.trim();
                    const desiredPaths = Array.from(new Set([...configProjectPaths, ...(primary ? [primary] : [])]));
                    const existing = projects.find(x=>x.id===configProjectId)?.paths || [];
                    for(const p of desiredPaths) {
                      if(!existing.includes(p)) await api.addProjectPath(configProjectId, p);
                    }
                    for(const p of existing) {
                      if(!desiredPaths.includes(p)) await api.removeProjectPath(configProjectId, p);
                    }
                    if(primary) {
                      await api.setPrimaryProjectPath(configProjectId, primary);
                    }
                    setShowProjectConfig(false);
                    showToast("Project settings saved");
                    await refresh();
                  }}
                >
                  Save Project Settings
                </button>
              </div>
            </div>
          </div>
        </div>
        );
      })()}
      {showBulkAdd && (() => {
        const targetProj = activeProject || projects[0];
        const projStatuses = targetProj?.statuses?.length
          ? [...targetProj.statuses].sort((a, b) => a.position - b.position)
          : statuses;
        const evalSummary = evaluateBulkDrafts(bulkDrafts, bulkExistingTasks);
        const selectedValidRows = bulkDrafts.filter(d => d.include && evalSummary.rowsById[d.rowId]?.valid);
        const allValidSelected = bulkDrafts.length > 0 && bulkDrafts.every(d => !evalSummary.rowsById[d.rowId]?.valid || d.include);
        const handleBulkFile = async (file: File) => {
          const text = await file.text();
          const ext = file.name.toLowerCase();
          const hinted: BulkInputFormat =
            ext.endsWith(".json") ? "json" : (ext.endsWith(".csv") || ext.endsWith(".tsv")) ? "csv" : "auto";
          setBulkRawText(text);
          setBulkFormat(hinted);
          applyBulkParse(text, hinted, bulkDefaultStatus, bulkDefaultPriority, bulkDefaultRepo, bulkExistingTasks, bulkSkipDuplicates, projStatuses);
        };
        const handleCommitBulk = async () => {
          if (!targetProj || selectedValidRows.length === 0 || bulkSubmitting) return;
          setBulkSubmitting(true);
          try {
            const payload = selectedValidRows.map(d => ({
              projectId: targetProj.id,
              title: d.title.trim(),
              description: d.description.trim(),
              status: projStatuses.some(s => s.key === d.status) ? d.status : bulkDefaultStatus,
              priority: d.priority,
              kind: d.kind || "task",
              repoPath: d.repoPath.trim() || bulkDefaultRepo,
              branch: d.branch.trim(),
              owner: d.owner.trim(),
              acceptance: d.acceptance.trim(),
              notes: d.notes.trim(),
            }));
            const created = await api.createTasksBulk(payload);
            setShowBulkAdd(false);
            setBulkSubmitting(false);
            if (created.length > 0) {
              setLastBulkUndo({ ids: created.map(t => t.id), count: created.length });
              showToast(`Created ${created.length} ticket${created.length === 1 ? "" : "s"} in ${targetProj.name}`, false);
              await refresh(created[0].id);
            } else {
              await refresh(selectedId);
            }
          } catch (e: any) {
            setBulkSubmitting(false);
            setErr(String(e?.message || e));
          }
        };
        return (
        <div className="palette-overlay" onClick={() => setShowBulkAdd(false)}>
          <div
            className="modal"
            style={{width:"min(1040px, calc(100vw - 24px))"}}
            onClick={e => e.stopPropagation()}
          >
            <div style={{padding:"12px 16px", borderBottom:"1px solid var(--border)", display:"flex", justifyContent:"space-between", alignItems:"center", flexShrink:0}}>
              <div style={{display:"flex", alignItems:"center", gap:8, flexWrap:"wrap"}}>
                <strong style={{fontSize:14}}>Mass Add &amp; Import Tickets</strong>
                <span className="pill">{targetProj?.name || "Project"}</span>
                {bulkRawText.trim() && (
                  <span className="pill" style={{color:"var(--blue)", borderColor:"#C9D7EA", background:"#F3F7FC", fontWeight:600}}>
                    Detected: {bulkDetectedFormat === "list" ? "Markdown / List" : bulkDetectedFormat.toUpperCase()}
                  </span>
                )}
              </div>
              <button type="button" className="ghost" style={{fontSize:14, padding:"0 6px", lineHeight:1}} onClick={() => setShowBulkAdd(false)}>×</button>
            </div>

            <div style={{padding:16, display:"flex", flexDirection:"column", gap:12, overflowY:"auto", minHeight:0}}>
              <div
                className={`bulk-dropzone ${bulkDragOver ? "drag-over" : ""}`}
                onDragOver={e => { e.preventDefault(); setBulkDragOver(true); }}
                onDragLeave={() => setBulkDragOver(false)}
                onDrop={async e => {
                  e.preventDefault();
                  setBulkDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) await handleBulkFile(file);
                }}
              >
                <div style={{display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, flexWrap:"wrap", marginBottom:6}}>
                  <div style={{display:"flex", alignItems:"center", gap:8, flexWrap:"wrap"}}>
                    <span style={{fontSize:11, fontWeight:600, color:"var(--muted)"}}>Paste list / Markdown / CSV / TSV / JSON or drop a file</span>
                    <select
                      value={bulkFormat}
                      onChange={e => {
                        const nextFmt = e.target.value as BulkInputFormat;
                        setBulkFormat(nextFmt);
                        applyBulkParse(bulkRawText, nextFmt, bulkDefaultStatus, bulkDefaultPriority, bulkDefaultRepo, bulkExistingTasks, bulkSkipDuplicates, projStatuses);
                      }}
                      style={{width:"auto", fontSize:11, padding:"3px 7px"}}
                    >
                      <option value="auto">Auto-detect</option>
                      <option value="list">List / Markdown</option>
                      <option value="csv">CSV / TSV</option>
                      <option value="json">JSON</option>
                    </select>
                  </div>
                  <div style={{display:"flex", gap:6, alignItems:"center"}}>
                    <input
                      ref={bulkFileInputRef}
                      type="file"
                      accept=".csv,.tsv,.json,.md,.txt"
                      style={{display:"none"}}
                      onChange={async e => {
                        const file = e.target.files?.[0];
                        if (file) await handleBulkFile(file);
                        e.target.value = "";
                      }}
                    />
                    <button type="button" className="ghost" style={{fontSize:11, padding:"3px 8px"}} onClick={() => bulkFileInputRef.current?.click()}>
                      📂 Import file...
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      style={{fontSize:11, padding:"3px 8px"}}
                      onClick={() => {
                        const sample = [
                          "- [ ] [P1] Add OAuth callback retry handling",
                          "  - Log transient 502 errors with backoff",
                          "  - AC: Integration tests pass with mocked timeout",
                          "- [ ] [P2] Export board summary as Markdown",
                          "- [x] Set up CI workflow baseline (P3)",
                        ].join("\n");
                        setBulkRawText(sample);
                        setBulkFormat("auto");
                        applyBulkParse(sample, "auto", bulkDefaultStatus, bulkDefaultPriority, bulkDefaultRepo, bulkExistingTasks, bulkSkipDuplicates, projStatuses);
                      }}
                    >
                      Load example
                    </button>
                    {(bulkRawText || bulkDrafts.length > 0) && (
                      <button
                        type="button"
                        className="ghost"
                        style={{fontSize:11, padding:"3px 8px", color:"var(--muted)"}}
                        onClick={() => {
                          setBulkRawText("");
                          setBulkDrafts([]);
                          setBulkMappedColumns(undefined);
                          setBulkParseError("");
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  rows={5}
                  className="mono"
                  style={{fontSize:11, whiteSpace:"pre-wrap", background:"var(--panel)"}}
                  value={bulkRawText}
                  onChange={e => {
                    const v = e.target.value;
                    setBulkRawText(v);
                    applyBulkParse(v, bulkFormat, bulkDefaultStatus, bulkDefaultPriority, bulkDefaultRepo, bulkExistingTasks, bulkSkipDuplicates, projStatuses);
                  }}
                  placeholder={"- [ ] [P1] Implement feature X\n  - Sub-detail goes into description\n  - AC: Acceptance criteria\n- [ ] Fix bug Y\n\nOr paste CSV / spreadsheet rows / JSON array directly..."}
                />
                {bulkParseError && (
                  <div style={{marginTop:6, padding:"5px 8px", borderRadius:5, background:"#FDF1EF", border:"1px solid #E8B4AE", color:"#8A1C13", fontSize:11}}>
                    {bulkParseError}
                  </div>
                )}
                {bulkMappedColumns && bulkMappedColumns.length > 0 && (
                  <div style={{display:"flex", gap:5, flexWrap:"wrap", alignItems:"center", marginTop:6}}>
                    <span className="muted" style={{fontSize:10, fontWeight:600}}>Auto-mapped columns:</span>
                    {bulkMappedColumns.map((m, i) => (
                      <span
                        key={i}
                        className="pill"
                        style={m.field
                          ? {fontSize:10, color:"#137333", borderColor:"#B7DFC2", background:"#E6F4EA"}
                          : {fontSize:10, color:"#92400E", borderColor:"#F59E0B", background:"#FEF3C7"}}
                      >
                        {m.header || `col${i + 1}`} → {m.field || "ignored"}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="bulk-defaults-bar">
                <div className="field" style={{minWidth:130}}>
                  <label>Default Status</label>
                  <select value={bulkDefaultStatus} onChange={e => setBulkDefaultStatus(e.target.value)} style={{fontSize:12, padding:"4px 7px"}}>
                    {projStatuses.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                </div>
                <div className="field" style={{minWidth:90}}>
                  <label>Default Priority</label>
                  <select value={bulkDefaultPriority} onChange={e => setBulkDefaultPriority(e.target.value as Priority)} style={{fontSize:12, padding:"4px 7px"}}>
                    {PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                  </select>
                </div>
                <div className="field" style={{flex:1, minWidth:180}}>
                  <label>Default Repo / Folder</label>
                  <input className="mono" value={bulkDefaultRepo} onChange={e => setBulkDefaultRepo(e.target.value)} placeholder={targetProj?.primaryPath || "Optional repo path"} style={{fontSize:11, padding:"5px 7px"}} />
                </div>
                <div style={{display:"flex", alignItems:"flex-end", gap:8, flexWrap:"wrap"}}>
                  <button
                    type="button"
                    className="ghost"
                    style={{fontSize:11, padding:"5px 8px"}}
                    disabled={bulkDrafts.length === 0}
                    onClick={() => {
                      setBulkDrafts(prev => prev.map(d => ({
                        ...d,
                        status: bulkDefaultStatus,
                        priority: bulkDefaultPriority,
                        repoPath: bulkDefaultRepo,
                      })));
                    }}
                  >
                    Apply to all rows
                  </button>
                  <label style={{display:"flex", alignItems:"center", gap:5, fontSize:11, cursor:"pointer", paddingBottom:5}}>
                    <input
                      type="checkbox"
                      checked={bulkSkipDuplicates}
                      style={{width:"auto"}}
                      onChange={e => {
                        const nextSkip = e.target.checked;
                        setBulkSkipDuplicates(nextSkip);
                        setBulkDrafts(prev => {
                          const ev = evaluateBulkDrafts(prev, bulkExistingTasks);
                          return prev.map(d => {
                            const info = ev.rowsById[d.rowId];
                            if (!info?.isDuplicate) return d;
                            return { ...d, include: !nextSkip };
                          });
                        });
                      }}
                    />
                    <span>Skip duplicates</span>
                  </label>
                </div>
              </div>

              <div style={{display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, flexWrap:"wrap"}}>
                <div style={{display:"flex", alignItems:"center", gap:6, flexWrap:"wrap"}}>
                  <strong style={{fontSize:12}}>Staging Preview</strong>
                  <span className="pill" style={{color:"#137333", borderColor:"#B7DFC2", background:"#E6F4EA", fontWeight:600}}>
                    {selectedValidRows.length} ready
                  </span>
                  {evalSummary.duplicateCount > 0 && (
                    <span className="pill" style={{color:"#92400E", borderColor:"#F59E0B", background:"#FEF3C7", fontWeight:600}}>
                      {evalSummary.duplicateCount} duplicate{evalSummary.duplicateCount === 1 ? "" : "s"}
                    </span>
                  )}
                  {evalSummary.invalidCount > 0 && (
                    <span className="pill" style={{color:"#8A1C13", borderColor:"#E8B4AE", background:"#FDF1EF", fontWeight:600}}>
                      {evalSummary.invalidCount} invalid
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="ghost"
                  style={{fontSize:11, padding:"3px 9px"}}
                  onClick={() => {
                    const empty = createEmptyBulkDraft({
                      defaultStatus: bulkDefaultStatus,
                      defaultPriority: bulkDefaultPriority,
                      defaultRepoPath: bulkDefaultRepo,
                    });
                    setBulkDrafts(prev => [...prev, empty]);
                  }}
                >
                  + Add row
                </button>
              </div>

              <div className="bulk-staging-wrap">
                {bulkDrafts.length === 0 ? (
                  <div className="muted" style={{fontSize:12, padding:"18px 12px", textAlign:"center"}}>
                    Paste tickets above, import a file, or click <strong>+ Add row</strong> to build a batch. You can edit any row inline before creating.
                  </div>
                ) : (
                  <table className="table bulk-table">
                    <thead>
                      <tr>
                        <th style={{width:30}}>
                          <input
                            type="checkbox"
                            style={{width:"auto"}}
                            checked={allValidSelected}
                            onChange={e => {
                              const checked = e.target.checked;
                              setBulkDrafts(prev => prev.map(d => ({
                                ...d,
                                include: evalSummary.rowsById[d.rowId]?.valid ? checked : false,
                              })));
                            }}
                          />
                        </th>
                        <th>Title &amp; Details</th>
                        <th style={{width:140}}>Status</th>
                        <th style={{width:76}}>Priority</th>
                        <th style={{width:86}}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bulkDrafts.map(row => {
                        const info = evalSummary.rowsById[row.rowId];
                        const isExpanded = bulkExpandedRowId === row.rowId;
                        const rowInvalid = info && !info.valid;
                        return (
                          <tr key={row.rowId} className={rowInvalid ? "bulk-row-invalid" : (!row.include ? "bulk-row-skipped" : "")}>
                            <td style={{verticalAlign:"middle"}}>
                              <input
                                type="checkbox"
                                style={{width:"auto"}}
                                checked={row.include}
                                disabled={rowInvalid}
                                onChange={e => {
                                  const checked = e.target.checked;
                                  setBulkDrafts(prev => prev.map(d => d.rowId === row.rowId ? { ...d, include: checked } : d));
                                }}
                              />
                            </td>
                            <td>
                              <input
                                value={row.title}
                                placeholder="Ticket title (required)..."
                                style={{
                                  fontSize:12,
                                  padding:"4px 7px",
                                  borderColor: rowInvalid ? "#B42318" : undefined,
                                  background: rowInvalid ? "#FFF5F5" : undefined,
                                }}
                                onChange={e => {
                                  const val = e.target.value;
                                  setBulkDrafts(prev => prev.map(d => d.rowId === row.rowId ? { ...d, title: val, include: val.trim() ? d.include : false } : d));
                                }}
                              />
                              <div style={{display:"flex", gap:5, flexWrap:"wrap", alignItems:"center", marginTop:4}}>
                                {rowInvalid && <span className="update-badge tone-danger">MISSING TITLE</span>}
                                {info?.duplicateExistingId && (
                                  <span className="update-badge tone-warn" title={`Matches existing ticket ${info.duplicateExistingId}`}>
                                    EXISTS: {info.duplicateExistingId}
                                  </span>
                                )}
                                {info?.duplicateInBatch && (
                                  <span className="update-badge tone-warn">DUP IN BATCH</span>
                                )}
                                {row.warnings.map((w, wi) => (
                                  <span key={wi} className="update-badge tone-warn">{w}</span>
                                ))}
                                {!isExpanded && (row.description || row.acceptance) && (
                                  <span className="muted" style={{fontSize:10, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", maxWidth:360}}>
                                    {row.description || row.acceptance}
                                  </span>
                                )}
                              </div>
                              {isExpanded && (
                                <div style={{display:"grid", gap:6, marginTop:6, padding:8, background:"#FAF8F4", border:"1px solid var(--border)", borderRadius:5}}>
                                  <div className="field">
                                    <label>Description</label>
                                    <textarea
                                      rows={2}
                                      value={row.description}
                                      style={{fontSize:11, padding:"4px 6px"}}
                                      onChange={e => setBulkDrafts(prev => prev.map(d => d.rowId === row.rowId ? { ...d, description: e.target.value } : d))}
                                    />
                                  </div>
                                  <div className="grid2">
                                    <div className="field">
                                      <label>Acceptance criteria</label>
                                      <input
                                        value={row.acceptance}
                                        style={{fontSize:11, padding:"4px 6px"}}
                                        onChange={e => setBulkDrafts(prev => prev.map(d => d.rowId === row.rowId ? { ...d, acceptance: e.target.value } : d))}
                                      />
                                    </div>
                                    <div className="field">
                                      <label>Repo / folder</label>
                                      <input
                                        className="mono"
                                        value={row.repoPath}
                                        style={{fontSize:11, padding:"4px 6px"}}
                                        onChange={e => setBulkDrafts(prev => prev.map(d => d.rowId === row.rowId ? { ...d, repoPath: e.target.value } : d))}
                                      />
                                    </div>
                                  </div>
                                </div>
                              )}
                            </td>
                            <td>
                              <select
                                value={row.status}
                                style={{fontSize:11, padding:"4px 6px"}}
                                onChange={e => setBulkDrafts(prev => prev.map(d => d.rowId === row.rowId ? { ...d, status: e.target.value } : d))}
                              >
                                {projStatuses.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                              </select>
                            </td>
                            <td>
                              <select
                                value={row.priority}
                                style={{fontSize:11, padding:"4px 6px"}}
                                onChange={e => setBulkDrafts(prev => prev.map(d => d.rowId === row.rowId ? { ...d, priority: e.target.value as Priority } : d))}
                              >
                                {PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                              </select>
                            </td>
                            <td>
                              <div style={{display:"flex", gap:4}}>
                                <button
                                  type="button"
                                  className="ghost"
                                  style={{fontSize:10, padding:"3px 6px"}}
                                  onClick={() => setBulkExpandedRowId(isExpanded ? null : row.rowId)}
                                >
                                  {isExpanded ? "Hide" : "Edit"}
                                </button>
                                <button
                                  type="button"
                                  className="ghost"
                                  title="Remove row"
                                  style={{fontSize:12, padding:"2px 6px", color:"var(--red)"}}
                                  onClick={() => setBulkDrafts(prev => prev.filter(d => d.rowId !== row.rowId))}
                                >
                                  ×
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div style={{display:"flex", justifyContent:"space-between", alignItems:"center", paddingTop:10, borderTop:"1px solid var(--border)", flexShrink:0}}>
                <span className="muted" style={{fontSize:11}}>
                  All selected tickets are created atomically in a single transaction with bulk audit metadata.
                </span>
                <div style={{display:"flex", gap:8}}>
                  <button type="button" className="ghost" onClick={() => setShowBulkAdd(false)}>Cancel</button>
                  <button
                    type="button"
                    className="primary"
                    disabled={selectedValidRows.length === 0 || bulkSubmitting}
                    onClick={handleCommitBulk}
                  >
                    {bulkSubmitting ? "Creating..." : `Create ${selectedValidRows.length} Ticket${selectedValidRows.length === 1 ? "" : "s"}`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {showTrash && (
        <TrashPanel
          projectId={activeProject?.id || null}
          projectName={activeProject?.name || "This board"}
          onClose={() => setShowTrash(false)}
          onRestored={id => { showToast(`${id} restored`); refresh(id); }}
        />
      )}

      {showResearch && activeProject && (
        <ResearchPanel
          project={activeProject}
          proposals={allProjectTasks.filter(t => t.kind === "proposal" && t.projectId === activeProject.id && !t.archivedAt)}
          onClose={() => setShowResearch(false)}
          onSaved={p => { setProjects(ps => ps.map(x => (x.id === p.id ? p : x))); showToast(p.curiosityEnabled ? "Curiosity on: agents may file proposals" : "Curiosity off"); }}
          onChanged={() => refresh(selectedId)}
          onOpen={id => { setShowResearch(false); selectTask(id); }}
        />
      )}

      {toastMsg && (
        <div className="toast-banner">
          <span>{toastMsg}</span>
          {lastBulkUndo && (
            <button
              type="button"
              className="toast-undo-btn"
              onClick={async () => {
                const undo = lastBulkUndo;
                setLastBulkUndo(null);
                try {
                  for (const id of undo.ids) {
                    await api.deleteTask(id);
                  }
                  showToast(`Undid bulk import (${undo.count} ticket${undo.count === 1 ? "" : "s"} removed)`);
                  await refresh(null);
                } catch (e: any) {
                  setErr(String(e?.message || e));
                }
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
