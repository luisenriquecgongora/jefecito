import {
  BeltHit,
  CrateHit,
  HoverCrateInfo,
  renderFactoryZone,
  drawTicketObject,
  renderInterFloorCloudFlows,
  TowerFactoryNode,
} from "./factoryScene";
import { CLOUD_ELEVATION, factoryJoinLayout, FACTORY_CORRIDOR_W, pointInPolygon, ticketColor, type FactoryCrate, type FactoryFloor } from "./factoryState";
import { columnStage, patrolPhase } from "./columnStage";
import { drawBox, fillPoly } from "./isoDraw";
import { outsideLayout, type OutsideLayout, type Parcel, type ResearchLab, type SkillLike } from "./outside";
import { BASEMENT_DROP, basementLabel, basementLayout, serverLights, trashPiles, type BasementRoomKind, type SystemHealth } from "./basement";
import {
  computeFitCamera,
  floorFootprintPoly,
  hitTestDesks,
  hitTestFloors,
  IsoCamera,
  isoProject,
} from "./officeIso";
import { FLOOR_HEIGHT, OfficeDesk, OfficeFloor, OfficeMode, stateColorHex } from "./officeState";
import { giveTicketObjects, objectFor } from "./ticketObjects";
import { boardMoves, carHeight, elevatorDoor, elevatorTrip, type BoardMove } from "./elevator";
import { assignBreaks, chillRoomLayout, type BreakSeat, type ChillRoomLayout } from "./chillRoom";
import { greetArrival, newPet, petRoomFor, stepPet, type Pet, type PetDesk, type PetRoom } from "./officePets";
import { DAY_PHASE_INFO, type DayPhase, type ResolvedTheme } from "./theme";

export interface HoverDeskInfo {
  desk: OfficeDesk;
  floorName: string;
  floorLabel: string;
  x: number;
  y: number;
}

export interface OfficeSceneCallbacks {
  onHoverDesk: (info: HoverDeskInfo | null) => void;
  onClickDesk: (desk: OfficeDesk) => void;
  onClickBubble?: (desk: OfficeDesk) => void;
  onClickFloor: (projectId: string) => void;
  onHoverCrate?: (info: HoverCrateInfo | null) => void;
  onClickCrate?: (crate: FactoryCrate) => void;
  /** A repo's conveyor belt was clicked (opens its branch tree). */
  onClickBelt?: (projectId: string, repo: string) => void;
  /** A basement room was clicked (Trash opens the Trash panel, Underground shows hidden boards). */
  /** Basement rooms, and the Research lab outside ("lab"). */
  onClickBasement?: (room: BasementRoomKind | "lab") => void;
  loadScreenImage?: (screenId: string) => Promise<string>;
}

/** Minimal renderer contract (DIP) so OfficeView stays independent of the drawing backend. */
export interface OfficeRenderer {
  setTheme(theme: ResolvedTheme, dayPhase?: DayPhase | null): void;
  resetCamera(floors: readonly OfficeFloor[], mode: OfficeMode, activeProjectId?: string): void;
  focusFloor(floorIndex: number): void;
  sync(floors: readonly OfficeFloor[], mode: OfficeMode, activeProjectId: string, resetView: boolean): void;
  dispose(): void;
}

function hashPhase(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (Math.abs(h) % 628) / 100;
}

/**
 * Ultra-lightweight 2.5D Isometric Pixel-Art Canvas controller (Option A).
 * Zero external dependencies, zero WebGL contexts, capped at 12 FPS, auto-pauses when
 * hidden, and cleanly supports both single-floor Board view and multi-floor HQ Building view.
 */
/** A running column terminal (ColumnPanel), shown as an agent patrolling its column's stage. */
export interface ColumnAgent {
  projectId: string;
  taskId: string;
  statusKey: string;
  label: string;
  /** The agent is producing output right now (else it idles at the end of its patrol). */
  working: boolean;
}

/** Data for the street outside (shaped by outside.ts in OfficeView). */
export interface OutsideData {
  parcels: Parcel[];
  openPrs: number;
  delivered: number;
  officers: number;
  gates: number;
  dependabot: number | null;
  secrets: number | null;
  classrooms: SkillLike[];
  /** Skill name -> ticket ids whose agent is using it right now. */
  students: Record<string, string[]>;
  /** Research lab: the curiosity switch and proposals (null until loaded). */
  research: ResearchLab | null;
}

export class OfficeSceneController implements OfficeRenderer {
  private container: HTMLElement;
  private callbacks: OfficeSceneCallbacks;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private resizeObserver: ResizeObserver;

  private floors: OfficeFloor[] = [];
  private visibleFloors: OfficeFloor[] = [];
  private hasAnimatedAgents = false;
  private mode: OfficeMode = "floor";
  private activeProjectId = "";
  private dark = false;
  private dayPhase: DayPhase | null = null;

  private viewW = 800;
  private viewH = 560;
  private cam: IsoCamera = { originX: 400, originY: 280, scale: 26 };
  private targetCam: IsoCamera = { originX: 400, originY: 280, scale: 26 };
  private framedScopes = new Set<string>();
  private dirty = true;

  private hoveredDeskId: string | null = null;
  private hoveredFloorId: string | null = null;
  private selectedDeskId: string | null = null;
  private factoryFloors: Record<string, FactoryFloor> = {};
  private showAllLinks = false;
  private hoveredCrateId: string | null = null;
  private hoveredCrateTaskId: string | null = null;
  private crateHits: CrateHit[] = [];
  private beltHits: BeltHit[] = [];
  private basementHits: Array<{ kind: BasementRoomKind | "lab"; poly: { x: number; y: number }[] }> = [];
  private basementHealth: SystemHealth | null = null;
  private outside: OutsideData | null = null;
  private columnAgents: ColumnAgent[] = [];
  /** Workers currently walking into the Factory wing — deferred until after the Factory slab & belts render! */
  private deferredFactoryWalkers: Array<{ desk: OfficeDesk; floor: OfficeFloor }> = [];
  private lastReportedCrateId: string | null = null;
  private bubbleHits: Array<{ desk: OfficeDesk; floor: OfficeFloor; x: number; y: number; w: number; h: number }> = [];
  /** Cached screenshot thumbnails for dominant floating photo bubbles above characters' heads. */
  private screenImgCache = new Map<string, HTMLImageElement | "loading" | "error">();
  /** Live world positions & meaningful walk routes (enter/leave/factory box delivery) — zero random desk shuffling. */
  private agentPos = new Map<string, {
    x: number;
    z: number;
    walking: boolean;
    dirX: number;
    dirZ: number;
    /** `waitSecs` holds the worker at that point first; `hidden` while waiting = inside the elevator. */
    waypoints: Array<{ x: number; z: number; carrying: string | null; label: string; waitSecs?: number; hidden?: boolean }>;
    carrying: string | null;
    walkLabel: string;
    lastDesk: OfficeDesk;
  }>();
  /** Workers walking out to the Kitchen/Arcade Lounge or Exit doorway after being archived or stopped. */
  private leavingAgents: Array<{
    projectId: string;
    desk: OfficeDesk;
    x: number;
    z: number;
    targetX: number;
    targetZ: number;
    dirX: number;
    dirZ: number;
    label: string;
    dwellSecs: number;
    alpha: number;
  }> = [];
  /** Tracks floors already seeded so initial load doesn't trigger fake arrival walks. */
  private seededFloors = new Set<string>();
  /** Tracks previous Factory crate locations per ticket so real stage/line moves trigger a box-carrying walk. */
  private prevCrateState = new Map<string, { sig: string; x: number; z: number }>();
  private seededFactories = new Set<string>();
  private hasWalkingAgents = false;
  /** Which board each ticket was on at the last sync, to notice tickets that moved to another board. */
  private taskBoard = new Map<string, string>();
  /** Elevator rides in the building view (wall-clock seconds). */
  private rides: Array<{ fromY: number; toY: number; start: number; secs: number }> = [];
  /** Workers currently in the chill & game room, drawn after its furniture (see drawFloor). */
  private deferredRoomGuests: Array<{ desk: OfficeDesk; floor: OfficeFloor; x: number; z: number }> = [];
  /** Who sits where in each floor's chill & game room (key `${projectId}:${taskId}`). */
  private breakSeats = new Map<string, BreakSeat>();
  /** The office dog and cat on each floor shown in floor view (officePets.ts decides what they do). */
  private pets = new Map<string, Pet[]>();
  /** Interactive pet/wave reaction timestamps (taskId -> performance.now() start ms). */
  private emotes = new Map<string, number>();
  private lastReportedDeskId: string | null = null;
  private lastReportedX = -1;
  private lastReportedY = -1;
  private pointerDown = false;
  private dragMoved = false;
  private lastX = 0;
  private lastY = 0;

  private rafId = 0;
  private lastFrameMs = 0;
  private animTime = 0;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: OfficeSceneCallbacks, theme: ResolvedTheme, dayPhase: DayPhase | null = null) {
    this.container = container;
    this.callbacks = callbacks;
    this.dark = theme === "dark";
    this.dayPhase = dayPhase;

    this.canvas = document.createElement("canvas");
    this.canvas.style.display = "block";
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    this.canvas.style.imageRendering = "pixelated";
    this.container.appendChild(this.canvas);

    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    this.ctx = ctx;

    this.handleResize();
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.loop(performance.now());
  }

  public setTheme(theme: ResolvedTheme, dayPhase: DayPhase | null = null) {
    this.dark = theme === "dark";
    this.dayPhase = dayPhase;
    this.dirty = true;
  }

  /** Highlights the 3D desk/worker corresponding to the currently open ticket panel. */
  public setSelectedTask(taskId: string | null) {
    if (this.selectedDeskId === taskId) return;
    this.selectedDeskId = taskId;
    this.dirty = true;
  }

  /** Smoothly pans the camera to center on a specific ticket's desk. */
  public focusDesk(taskId: string) {
    for (const floor of this.visibleFloors) {
      const desk = floor.desks.find(d => d.taskId === taskId);
      if (!desk) continue;
      const scale = Math.max(24, Math.min(38, this.targetCam.scale));
      const dx = (desk.x - desk.z) * 0.866 * scale;
      const dy = ((desk.x + desk.z) * 0.5 - (floor.y + 0.9) * 0.92) * scale;
      this.targetCam = {
        originX: this.viewW / 2 - dx,
        originY: this.viewH / 2 - dy,
        scale,
      };
      this.dirty = true;
      return;
    }
  }

  /** Lazily loads and caches a ticket screenshot data URL into an HTMLImageElement for 3D bubble rendering. */
  private getScreenImage(screenId: string): HTMLImageElement | null {
    const cached = this.screenImgCache.get(screenId);
    if (cached === "loading" || cached === "error") return null;
    if (cached) return cached.complete && cached.naturalWidth > 0 ? cached : null;
    if (!this.callbacks.loadScreenImage) return null;
    this.screenImgCache.set(screenId, "loading");
    this.callbacks.loadScreenImage(screenId)
      .then(url => {
        if (this.disposed) return;
        const img = new Image();
        img.onload = () => {
          if (this.disposed) return;
          this.screenImgCache.set(screenId, img);
          this.dirty = true;
        };
        img.onerror = () => {
          this.screenImgCache.set(screenId, "error");
        };
        img.src = url;
      })
      .catch(() => {
        this.screenImgCache.set(screenId, "error");
      });
    return null;
  }

  /** Triggers an interactive happy jump + floating pixel emote on a worker. */
  public triggerEmote(taskId: string) {
    this.emotes.set(taskId, performance.now());
    this.dirty = true;
  }

  /** Attaches or updates per-floor Multi-Repo Factory Production Lines wings across single-floor & HQ Building views. */
  /** Column terminals that are running: their agents patrol their column's stage in the factory. */
  public setColumnAgents(agents: ColumnAgent[]) {
    this.columnAgents = agents;
    this.dirty = true;
  }

  /** What the buildings across the street show: PR parcels, police desk and alerts, skill classrooms. */
  public setOutside(data: OutsideData | null) {
    this.outside = data;
    this.dirty = true;
  }

  /** Live numbers for the basement: server room lights, Trash and Underground counts. */
  public setBasement(health: SystemHealth | null) {
    this.basementHealth = health;
    this.dirty = true;
  }

  public setFactoryFloors(factories: Record<string, FactoryFloor>, showAllLinks = false) {
    const hasAny = Object.keys(factories).length > 0;
    this.factoryFloors = factories;
    this.showAllLinks = showAllLinks;
    this.giveObjects();
    if (!hasAny) {
      this.hoveredCrateId = null;
      this.hoveredCrateTaskId = null;
      this.crateHits = [];
      this.beltHits = [];
      this.reportCrateHover(null);
      this.dirty = true;
      return;
    }

    // Detect real Factory progress (new box delivered or crate moved station-to-station / line-to-line)
    // and dispatch the responsible worker to physically carry the box over to the Factory belt!
    for (const fl of this.visibleFloors) {
      const fac = factories[fl.projectId];
      if (!fac) continue;
      const offsetX = this.factoryOffsetFor(fl, fac);
      const byTask = new Map<string, FactoryCrate[]>();
      for (const c of fac.crates) {
        if (c.layer !== "ground") continue;
        const arr = byTask.get(c.taskId) || [];
        arr.push(c);
        byTask.set(c.taskId, arr);
      }

      const alreadySeeded = this.seededFactories.has(fl.projectId);
      for (const [taskId, crates] of byTask.entries()) {
        const sorted = [...crates].sort((a, b) => b.stationIndex - a.stationIndex || a.lineIndex - b.lineIndex);
        const lead = sorted[0];
        const sig = sorted.map(c => `${c.repo}@${c.stationIndex}`).join("|");
        const worldX = offsetX + lead.x;
        // Stand neatly on the Factory floor aisle right in front of the conveyor belt (not inside the belt frame!)
        const worldZ = lead.z + 0.72;
        const stateKey = `${fl.projectId}:${taskId}`;
        const prev = this.prevCrateState.get(stateKey);
        this.prevCrateState.set(stateKey, { sig, x: worldX, z: worldZ });

        if (!alreadySeeded || (prev && prev.sig === sig)) continue;
        const agent = this.agentPos.get(stateKey);
        if (!agent) continue;
        const boxCol = ticketColor(taskId);
        const desk = fl.desks.find(d => d.taskId === taskId);
        if (!desk) continue;

        if (prev && Math.hypot(worldX - prev.x, worldZ - prev.z) > 0.35) {
          // Box moved station-to-station or line-to-line: worker walks to old station, carries box to new station, returns to desk!
          agent.waypoints = [
            { x: prev.x, z: prev.z, carrying: null, label: "🚶 To belt" },
            { x: worldX, z: worldZ, carrying: boxCol, label: "📦 Moving box" },
            { x: desk.x, z: desk.z, carrying: null, label: "🚶 Returning" },
          ];
        } else {
          // Fresh work landed on a Factory belt: worker carries a feature box from desk -> belt, then returns!
          agent.waypoints = [
            { x: worldX, z: worldZ, carrying: boxCol, label: "📦 Delivering" },
            { x: desk.x, z: desk.z, carrying: null, label: "🚶 Returning" },
          ];
        }
        agent.walking = true;
        agent.carrying = agent.waypoints[0].carrying;
        agent.walkLabel = agent.waypoints[0].label;
        this.hasWalkingAgents = true;
      }
      this.seededFactories.add(fl.projectId);
    }
    this.dirty = true;
  }

  /** Computes the world X center of a floor's Factory wing adjoining the right edge of its Office slab. */
  private factoryOffsetFor(floor: Pick<OfficeFloor, "width">, factory: FactoryFloor): number {
    return floor.width / 2 + FACTORY_CORRIDOR_W + factory.width / 2;
  }

  /**
   * Basement under the office (see basement.ts): stairs down from the entrance, the Underground
   * (hidden boards), the Trash room (deleted tickets) and the Server room (API, terminal daemon,
   * database). Only the band along the office's front edge shows below the slab, so that is where
   * the rooms are.
   */
  private drawBasement(floor: OfficeFloor, t: number) {
    const ctx = this.ctx;
    const cam = this.cam;
    const dark = this.dark;
    const L = basementLayout(floor.width, floor.depth);
    const by = floor.y - BASEMENT_DROP;
    const hw = floor.width / 2;
    const bd = L.z1 - L.z0;
    const zc = (L.z0 + L.z1) / 2;
    const roomH = BASEMENT_DROP - 0.36;
    const outline = dark ? "rgba(0,0,0,0.4)" : "rgba(31,35,40,0.18)";
    const concrete = dark ? "#171C25" : "#C9C2B5";
    const wall = dark ? "#212835" : "#D6CFC2";
    const soil = dark ? "#2B2219" : "#8B6B4A";
    const h = this.basementHealth;
    const detailed = cam.scale >= 14;

    drawBox(ctx, cam, 0, by - 0.36, zc, floor.width, 0.36, bd, concrete, outline);
    drawBox(ctx, cam, 0, by, L.z0 + 0.12, floor.width, roomH, 0.24, wall, outline);
    drawBox(ctx, cam, -hw + 0.12, by, zc, 0.24, roomH, bd, soil, outline);

    const front = L.z1 - 1.2;
    const tags: Array<{ text: string; x: number; y: number; alert: boolean }> = [];
    for (const room of L.rooms) {
      const rw = room.x1 - room.x0;
      const cx = (room.x0 + room.x1) / 2;
      if (room.kind !== "stairs") drawBox(ctx, cam, room.x0, by, zc, 0.16, 1.0, bd, wall, outline);
      if (detailed) {
        if (room.kind === "stairs") {
          // Steps down from the office entrance (front-left) to the basement floor.
          const steps = 8;
          for (let i = 0; i < steps; i++) {
            const sh = roomH * (1 - i / steps);
            drawBox(ctx, cam, room.x0 + 0.4 + i * ((rw - 0.6) / steps), by, front, (rw - 0.6) / steps + 0.02, sh, 1.1, dark ? "#475569" : "#A8A29E", outline);
          }
        } else if (room.kind === "underground") {
          // Tunnel mouth, rails and one crate per hidden board under a flickering lantern.
          drawBox(ctx, cam, cx, by, L.z0 + 0.5, Math.min(1.6, rw * 0.6), 1.5, 0.3, "#0B0F17", outline);
          drawBox(ctx, cam, cx - 0.3, by + 0.01, zc + 0.4, 0.06, 0.04, bd - 1.0, "#78716C");
          drawBox(ctx, cam, cx + 0.3, by + 0.01, zc + 0.4, 0.06, 0.04, bd - 1.0, "#78716C");
          const crates = Math.min(4, h?.hiddenBoards ?? 0);
          for (let i = 0; i < crates; i++) {
            drawBox(ctx, cam, room.x0 + 0.6 + (i % 2) * 0.6, by + Math.floor(i / 2) * 0.5, front + 0.3, 0.5, 0.5, 0.5, "#92400E", outline);
          }
          const on = 0.75 + 0.25 * Math.sin(t * 7) * Math.sin(t * 3.1);
          drawBox(ctx, cam, cx + 0.8, by + 1.6, front - 0.2, 0.16, 0.22, 0.16, `rgba(250, 204, 21, ${on.toFixed(2)})`);
        } else if (room.kind === "trash") {
          // A dumpster, plus a crumpled-paper pile for each deleted ticket.
          drawBox(ctx, cam, cx - 0.4, by, front - 0.3, 1.3, 0.85, 0.9, dark ? "#14532D" : "#15803D", outline);
          drawBox(ctx, cam, cx - 0.4, by + 0.85, front - 0.3, 1.36, 0.08, 0.96, dark ? "#166534" : "#16A34A", outline);
          const piles = trashPiles(h?.trash ?? 0);
          for (let i = 0; i < piles; i++) {
            const px = cx + 0.5 + ((i * 37) % 5) * 0.16 - 0.3;
            const pz = front + 0.2 + ((i * 53) % 4) * 0.18 - 0.2;
            drawBox(ctx, cam, px, by, pz, 0.2, 0.16, 0.2, dark ? "#E2E8F0" : "#F8FAFC", outline);
          }
        } else {
          // One rack per service, with a status light: green up, red down, grey not checked yet.
          const lights = serverLights(h);
          lights.forEach((light, i) => {
            const rx = room.x0 + (rw / (lights.length + 1)) * (i + 1);
            drawBox(ctx, cam, rx, by, front + 0.2, 0.62, 1.2, 0.7, dark ? "#0F172A" : "#1E293B", outline);
            for (let row = 0; row < 3; row++) {
              const blink = (Math.floor(t * 3 + i * 1.7 + row) % 3) !== 0;
              drawBox(ctx, cam, rx + 0.32, by + 0.25 + row * 0.28, front + 0.05, 0.02, 0.05, 0.1, blink ? "#38BDF8" : "#0E7490");
            }
            const col = light.ok === null ? "#94A3B8" : light.ok ? "#22C55E" : "#EF4444";
            drawBox(ctx, cam, rx, by + 1.2, front + 0.2, 0.26, 0.14, 0.26, col, outline);
          });
        }
      }
      // Room sign along the basement's front edge, and the clickable front opening.
      const tagPt = isoProject(cx, by - 0.2, L.z1 + 0.35, cam);
      tags.push({ text: basementLabel(room.kind, h), x: tagPt.x, y: tagPt.y, alert: room.kind === "server" && serverLights(h).some(l => l.ok === false) });
      const poly = [
        isoProject(room.x0, by, L.z1, cam),
        isoProject(room.x1, by, L.z1, cam),
        isoProject(room.x1, floor.y - 0.36, L.z1, cam),
        isoProject(room.x0, floor.y - 0.36, L.z1, cam),
      ];
      if (room.kind === "trash" || room.kind === "underground") this.basementHits.push({ kind: room.kind, poly });
    }
    // Signs last, so no wall of the next room covers them.
    for (const tag of tags) this.drawBasementTag(tag.text, tag.x, tag.y, tag.alert);
  }

  /**
   * Outside the building (see outside.ts): grass, a street with pavements and trees, and across it
   * the University (a classroom per skill), the Police station (officers for waiting gates, the
   * alert board), the Post office (a parcel per open PR, a van with today's deliveries) and the Park.
   */
  private drawOutside(floor: OfficeFloor, t: number) {
    const ctx = this.ctx;
    const cam = this.cam;
    const dark = this.dark;
    const y = floor.y;
    const L = this.outsideFor(floor);
    const data = this.outside;
    const detailed = cam.scale >= 14;
    const outline = dark ? "rgba(0,0,0,0.38)" : "rgba(31,35,40,0.16)";
    const grass = dark ? "#16261C" : "#A7C98B";
    const x0 = L.road.x0 - L.pavementW - 0.8;
    const x1 = L.maxX;
    const depth = L.z1 - L.z0;

    drawBox(ctx, cam, (x0 + x1) / 2, y - 0.36, 0, x1 - x0, 0.34, depth, grass, outline);
    const pave = dark ? "#2A303B" : "#D4D0C8";
    drawBox(ctx, cam, L.road.x0 - L.pavementW / 2, y - 0.02, 0, L.pavementW, 0.04, depth, pave, outline);
    drawBox(ctx, cam, L.road.x1 + L.pavementW / 2, y - 0.02, 0, L.pavementW, 0.04, depth, pave, outline);
    drawBox(ctx, cam, (L.road.x0 + L.road.x1) / 2, y - 0.04, 0, L.road.x1 - L.road.x0, 0.04, depth, dark ? "#111318" : "#4B5563", outline);
    if (detailed) {
      const mid = (L.road.x0 + L.road.x1) / 2;
      for (let z = L.z0 + 0.6; z < L.z1 - 0.6; z += 1.4) drawBox(ctx, cam, mid, y, z, 0.1, 0.01, 0.7, "#FACC15");
      for (let z = L.z0 + 1.0; z < L.z1 - 0.5; z += 3.0) this.drawTree(L.road.x0 - L.pavementW / 2, y, z, 0.9);
    }

    const tags: Array<{ text: string; x: number; y: number; alert: boolean }> = [];
    const wallLight = dark ? "#2B3343" : "#EDE7DC";
    for (const lot of L.lots) {
      const cx = (lot.x0 + lot.x1) / 2;
      const cz = (lot.z0 + lot.z1) / 2;
      const lw = lot.x1 - lot.x0;
      const ld = lot.z1 - lot.z0;
      if (lot.kind === "park") {
        drawBox(ctx, cam, cx, y - 0.01, cz, lw, 0.02, ld, dark ? "#1A3324" : "#86B86B", outline);
        if (detailed) {
          drawBox(ctx, cam, cx, y + 0.01, cz, 0.7, 0.01, ld - 0.4, dark ? "#3B3226" : "#D6C29A");
          this.drawTree(lot.x0 + 0.7, y, lot.z0 + 0.7, 1.1);
          this.drawTree(lot.x1 - 0.7, y, lot.z0 + 0.9, 1.0);
          this.drawTree(lot.x1 - 0.8, y, lot.z1 - 0.8, 1.2);
          drawBox(ctx, cam, lot.x0 + 0.9, y, lot.z1 - 0.9, 0.9, 0.3, 0.35, "#92400E", outline);
        }
        tags.push({ text: "🌳 Park", ...this.tagAt(lot.x1 + 0.3, y, cz), alert: false });
        continue;
      }
      // Cutaway building: a tall wall on the street side with a coloured trim; the back wall stays
      // low (except for the back-most building) so it never hides the building behind it.
      const trim = lot.kind === "police" ? "#1D4ED8" : lot.kind === "post" ? "#DC2626" : lot.kind === "lab" ? "#059669" : "#7C3AED";
      const backH = lot.z0 <= L.z0 + 0.01 ? 1.9 : 0.5;
      drawBox(ctx, cam, cx, y - 0.02, cz, lw, 0.1, ld, dark ? "#1F2531" : "#E5DED1", outline);
      drawBox(ctx, cam, cx, y, lot.z0 + 0.1, lw, backH, 0.2, wallLight, outline);
      drawBox(ctx, cam, lot.x0 + 0.1, y, cz, 0.2, 1.9, ld, wallLight, outline);
      drawBox(ctx, cam, lot.x0 + 0.1, y + 1.9, cz, 0.26, 0.22, ld, trim, outline);

      if (lot.kind === "university") {
        const rooms = data?.classrooms ?? [];
        const cols = 2;
        const rows = Math.max(1, Math.ceil(rooms.length / cols));
        const cellW = (lw - 0.4) / cols;
        const cellD = (ld - 0.4) / rows;
        rooms.forEach((skill, i) => {
          const rx = lot.x0 + 0.3 + cellW * (i % cols) + cellW / 2;
          const rz = lot.z0 + 0.3 + cellD * Math.floor(i / cols) + cellD / 2;
          const students = data?.students[skill.name] ?? [];
          drawBox(ctx, cam, rx, y + 0.04, rz, cellW - 0.25, 0.02, cellD - 0.25, students.length ? (dark ? "#4C1D95" : "#DDD6FE") : (dark ? "#2E2A44" : "#F1EEF9"), outline);
          if (detailed) {
            drawBox(ctx, cam, rx - cellW / 2 + 0.3, y + 0.5, rz, 0.05, 0.5, Math.min(0.9, cellD - 0.5), "#14532D", outline);
            students.slice(0, 3).forEach((taskId, k) => this.drawMiniPerson(rx + 0.1 + k * 0.35, y + 0.05, rz + 0.1, ticketColor(taskId), null));
            const p = isoProject(rx, y + 0.08, rz + cellD / 2 - 0.15, cam);
            ctx.save();
            ctx.font = `600 ${Math.max(8, Math.min(11, Math.round(cam.scale * 0.3)))}px monospace`;
            ctx.textAlign = "center";
            ctx.fillStyle = dark ? "#E9D5FF" : "#4C1D95";
            ctx.fillText(skill.name.length > 16 ? `${skill.name.slice(0, 15)}…` : skill.name, p.x, p.y);
            ctx.restore();
          }
        });
        const busy = Object.values(data?.students ?? {}).reduce((n, l) => n + l.length, 0);
        tags.push({ text: `🎓 University · ${rooms.length} skill${rooms.length === 1 ? "" : "s"}${busy ? ` · ${busy} in class` : ""}`, ...this.tagAt(lot.x1 + 0.3, y, cz), alert: false });
      } else if (lot.kind === "lab") {
        const lab = data?.research ?? null;
        if (detailed) {
          // Bench with flasks along the back, the curiosity lever by the side wall, proposals on the desk.
          drawBox(ctx, cam, cx + 0.3, y, lot.z0 + 0.55, lw * 0.55, 0.7, 0.5, dark ? "#334155" : "#CBD5E1", outline);
          const flask = lab?.on ? ["#34D399", "#60A5FA", "#F472B6"] : ["#64748B", "#94A3B8", "#64748B"];
          flask.forEach((c, k) => drawBox(ctx, cam, cx - 0.4 + k * 0.5, y + 0.7, lot.z0 + 0.55, 0.16, 0.26 + 0.06 * k, 0.16, c, outline));
          const lx = lot.x0 + 0.6;
          drawBox(ctx, cam, lx, y, cz, 0.36, 0.5, 0.36, dark ? "#1F2937" : "#475569", outline);
          drawBox(ctx, cam, lx, y + 0.5, cz + (lab?.on ? -0.1 : 0.1), 0.08, 0.45, 0.08, "#E5E7EB", outline);
          drawBox(ctx, cam, lx, y + 0.95, cz + (lab?.on ? -0.1 : 0.1), 0.18, 0.12, 0.18, lab?.on ? "#22C55E" : "#6B7280");
          for (let k = 0; k < Math.min(6, lab?.waiting ?? 0); k++) drawBox(ctx, cam, cx + 0.6, y + 0.55 + k * 0.05, cz + 0.3, 0.42, 0.03, 0.3, "#FEF3C7", outline);
          if ((lab?.waiting ?? 0) > 0) drawBox(ctx, cam, cx + 0.6, y, cz + 0.3, 0.6, 0.55, 0.45, dark ? "#3F3F46" : "#D6D3D1", outline);
        }
        tags.push({ text: lab ? lab.label : "🔬 Research lab", ...this.tagAt(lot.x1 + 0.3, y, cz), alert: Boolean(lab && lab.waiting > 0) });
        this.basementHits.push({
          kind: "lab",
          poly: [isoProject(lot.x0, y, lot.z0, cam), isoProject(lot.x1, y, lot.z0, cam), isoProject(lot.x1, y, lot.z1, cam), isoProject(lot.x0, y, lot.z1, cam)],
        });
      } else if (lot.kind === "police") {
        if (detailed) {
          drawBox(ctx, cam, cx + 0.4, y, cz + 0.4, 0.5, 0.8, ld * 0.6, dark ? "#1E3A8A" : "#93C5FD", outline);
          for (let i = 0; i < (data?.officers ?? 0); i++) this.drawMiniPerson(cx - 0.3, y, lot.z0 + 0.8 + i * 0.6, "#1E3A8A", "#0F172A");
          const known = (data?.dependabot ?? 0) + (data?.secrets ?? 0);
          drawBox(ctx, cam, lot.x0 + 0.24, y + 0.9, cz, 0.04, 0.7, Math.min(1.6, ld - 0.6), known ? "#FEE2E2" : "#F8FAFC", outline);
          if (known > 0 || (data?.gates ?? 0) > 0) {
            const blue = Math.floor(t * 3) % 2 === 0;
            drawBox(ctx, cam, lot.x0 + 0.1, y + 2.12, cz - 0.3, 0.22, 0.14, 0.22, blue ? "#3B82F6" : "#1E3A8A");
            drawBox(ctx, cam, lot.x0 + 0.1, y + 2.12, cz + 0.3, 0.22, 0.14, 0.22, blue ? "#7F1D1D" : "#EF4444");
          }
        }
        const fmt = (n: number | null) => (n === null ? "?" : String(n));
        const alerts = data ? ` · deps ${fmt(data.dependabot)} · secrets ${fmt(data.secrets)}` : "";
        const gates = data?.gates ? ` · ${data.gates} gate${data.gates === 1 ? "" : "s"} waiting` : "";
        tags.push({ text: `🚓 Police${gates}${alerts}`, ...this.tagAt(lot.x1 + 0.3, y, cz), alert: Boolean(data && ((data.dependabot ?? 0) + (data.secrets ?? 0) > 0)) });
      } else {
        const parcels = data?.parcels ?? [];
        if (detailed) {
          drawBox(ctx, cam, cx - 0.4, y, cz, 0.5, 0.75, ld * 0.7, dark ? "#7F1D1D" : "#FCA5A5", outline);
          const tone: Record<string, string> = { failing: "#EF4444", running: "#F59E0B", passing: "#22C55E", none: "#A8A29E" };
          parcels.forEach((pc, i) => {
            const px = cx - 0.55 + (i % 3) * 0.22;
            const pz = lot.z0 + 0.6 + Math.floor(i / 3) * 0.3;
            drawBox(ctx, cam, px, y + 0.75, pz, 0.2, pc.draft ? 0.12 : 0.18, 0.2, tone[pc.tone], outline, pc.draft ? 0.6 : 1);
          });
          // The van out front carries today's deliveries (merged PRs).
          const vx = L.road.x1 - 0.55;
          const vz = cz;
          drawBox(ctx, cam, vx, y, vz, 0.8, 0.7, 1.4, "#F8FAFC", outline);
          drawBox(ctx, cam, vx, y + 0.7, vz - 0.2, 0.8, 0.04, 0.9, "#DC2626");
          for (let i = 0; i < Math.min(6, data?.delivered ?? 0); i++) drawBox(ctx, cam, vx - 0.18 + (i % 2) * 0.36, y + 0.74 + Math.floor(i / 2) * 0.18, vz - 0.3, 0.3, 0.16, 0.3, "#B45309", outline);
        }
        const failing = parcels.filter(p => p.tone === "failing").length;
        const counts = data ? ` · ${data.openPrs} open${failing ? ` · ${failing} failing` : ""}${data.delivered ? ` · ${data.delivered} delivered today` : ""}` : "";
        tags.push({ text: `📮 Post office${counts}`, ...this.tagAt(lot.x1 + 0.3, y, cz), alert: failing > 0 });
      }
    }

    // Pets out in the park (or walking there), over everything outside.
    if (detailed) {
      const out = (this.pets.get(floor.projectId) || []).filter(p => p.x > floor.width / 2 + 0.5).sort((a, b) => (a.x + a.z) - (b.x + b.z));
      for (const pet of out) this.drawPet(pet, y, t);
    }
    for (const tag of tags) this.drawBasementTag(tag.text, tag.x, tag.y, tag.alert, "left");
  }

  /**
   * Column agents in the factory: each running column terminal walks along its column's stage
   * (columnStage.ts), crossing every repo line, on the ground or the cloud platform.
   */
  private drawColumnAgents(floor: OfficeFloor, factory: FactoryFloor, offsetX: number, t: number) {
    const agents = this.columnAgents.filter(a => a.projectId === floor.projectId);
    if (!agents.length || this.cam.scale < 10) return;
    const half = factory.depth / 2 - 0.9;
    agents.forEach((a, i) => {
      const stage = columnStage(a.label, a.statusKey, factory.stations);
      const station = stage ? factory.stations.find(s => s.index === stage.stationIndex) : undefined;
      if (!stage || !station) return;
      const y = floor.y + (stage.layer === "cloud" ? CLOUD_ELEVATION + 0.25 : 0);
      const phase = a.working ? patrolPhase(t, a.taskId) : 0;
      const x = offsetX + station.x + 1.05 + i * 0.35;
      const z = -half + phase * half * 2;
      // A magnifier glow while it works, then the figure in the column's ticket colour with a visor.
      if (a.working) drawBox(this.ctx, this.cam, x, y + 0.01, z, 0.7, 0.01, 0.7, "#FACC15", undefined, 0.35);
      this.drawMiniPerson(x, y, z, ticketColor(a.taskId), "#FACC15");
      const p = isoProject(x, y + 1.25, z, this.cam);
      this.drawBasementTag(`⌨ ${a.label}${a.working ? " · reviewing" : " · waiting"}`, p.x, p.y, false);
    });
  }

  private tagAt(x: number, y: number, z: number): { x: number; y: number } {
    const p = isoProject(x, y, z, this.cam);
    return { x: p.x, y: p.y };
  }

  private drawTree(x: number, y: number, z: number, size: number) {
    const outline = this.dark ? "rgba(0,0,0,0.35)" : "rgba(31,35,40,0.16)";
    drawBox(this.ctx, this.cam, x, y, z, 0.18 * size, 0.7 * size, 0.18 * size, "#78350F", outline);
    drawBox(this.ctx, this.cam, x, y + 0.6 * size, z, 0.8 * size, 0.7 * size, 0.8 * size, this.dark ? "#14532D" : "#22C55E", outline);
    drawBox(this.ctx, this.cam, x, y + 1.25 * size, z, 0.45 * size, 0.35 * size, 0.45 * size, this.dark ? "#166534" : "#4ADE80", outline);
  }

  /** A small standing figure (students, officers); `hat` draws a cap in that colour. */
  private drawMiniPerson(x: number, y: number, z: number, body: string, hat: string | null) {
    const outline = this.dark ? "rgba(0,0,0,0.35)" : "rgba(31,35,40,0.16)";
    drawBox(this.ctx, this.cam, x, y, z, 0.2, 0.35, 0.16, "#1E293B");
    drawBox(this.ctx, this.cam, x, y + 0.35, z, 0.3, 0.35, 0.2, body, outline);
    drawBox(this.ctx, this.cam, x, y + 0.7, z, 0.24, 0.24, 0.24, "#F2C9A0", outline);
    if (hat) drawBox(this.ctx, this.cam, x, y + 0.94, z, 0.28, 0.08, 0.28, hat);
  }

  private drawBasementTag(text: string, x0: number, y: number, alert: boolean, align: "center" | "left" = "center") {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = `700 ${Math.max(9, Math.min(12, Math.round(this.cam.scale * 0.36)))}px monospace`;
    const tw = ctx.measureText(text).width + 12;
    const x = align === "left" ? x0 + tw / 2 : x0;
    ctx.fillStyle = this.dark ? "#0F172A" : "#2D2A26";
    ctx.fillRect(x - tw / 2, y - 8, tw, 16);
    ctx.fillStyle = alert ? "#EF4444" : "#A16207";
    ctx.fillRect(x - tw / 2, y - 8, 3, 16);
    ctx.fillStyle = "#F8FAFC";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + 1, y + 0.5);
    ctx.restore();
  }

  private hitTestBasement(x: number, y: number): BasementRoomKind | "lab" | null {
    if (this.mode === "tower" || !this.callbacks.onClickBasement) return null;
    for (const hit of this.basementHits) if (pointInPolygon(x, y, hit.poly)) return hit.kind;
    return null;
  }

  /**
   * Joins the Office and its Factory wing into one room: a full-depth corridor in the Office's floor colour,
   * the back wall carried across it, and a hazard-striped threshold with a sign at the Factory doorway.
   * Returns the corridor depth so the Factory can close the step if it is deeper.
   */
  private drawFactoryCorridor(floor: OfficeFloor, factory: FactoryFloor): number {
    const ctx = this.ctx;
    const cam = this.cam;
    const y = floor.y;
    const join = factoryJoinLayout(floor.width, floor.depth, factory.depth);
    const cx = (join.x0 + join.x1) / 2;
    const hd = join.depth / 2;
    const slabColor = this.dark ? "#1E2430" : "#DED7CA";
    const wallColor = this.dark ? "#262E3D" : "#E8E2D6";
    const outline = this.dark ? "rgba(0,0,0,0.35)" : "rgba(31,35,40,0.16)";
    const wallH = 2.4;

    // Slightly wider than the gap so no seam shows against either slab.
    drawBox(ctx, cam, cx, y - 0.36, 0, FACTORY_CORRIDOR_W + 0.04, 0.36, join.depth, slabColor, outline);
    if (join.officeStep) {
      // The Office is deeper: wall from its back corner forward to the corridor's back wall.
      const z0 = -floor.depth / 2;
      const z1 = -hd + 0.26;
      drawBox(ctx, cam, join.x0 + 0.12, y, (z0 + z1) / 2, 0.24, wallH, z1 - z0, wallColor, outline);
    }
    drawBox(ctx, cam, cx, y, -hd + 0.14, FACTORY_CORRIDOR_W, wallH, 0.24, wallColor, outline);

    if (cam.scale < 14) return join.depth;

    // Hazard-striped threshold on the corridor floor, just before the Factory doorway.
    const stripeX = join.x1 - 0.22;
    const seg = 0.5;
    const count = Math.floor((join.depth - 0.6) / seg);
    const startZ = -((count - 1) * seg) / 2;
    for (let i = 0; i < count; i++) {
      const col = i % 2 === 0 ? "#FACC15" : (this.dark ? "#0F172A" : "#1F2937");
      drawBox(ctx, cam, stripeX, y + 0.005, startZ + i * seg, 0.3, 0.02, seg, col);
    }

    // "Factory" sign on the corridor's back wall, pointing through the doorway.
    drawBox(ctx, cam, cx, y + 1.45, -hd + 0.3, 1.9, 0.5, 0.06, this.dark ? "#0F172A" : "#2D2A26", outline);
    const signPt = isoProject(cx, y + 1.7, -hd + 0.34, cam);
    ctx.save();
    ctx.font = `700 ${Math.max(9, Math.min(12, Math.round(cam.scale * 0.36)))}px monospace`;
    ctx.fillStyle = "#F8FAFC";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("🏭 FACTORY →", signPt.x, signPt.y);
    ctx.restore();
    return join.depth;
  }

  /** Smoothly pans the camera to focus on the Factory Production Lines wing on the active floor. */
  public focusFactory() {
    const floor = this.visibleFloors.find(f => f.projectId === this.activeProjectId) || this.visibleFloors[0];
    if (!floor) return;
    const factory = this.factoryFloors[floor.projectId];
    if (!factory) return;
    const offsetX = this.factoryOffsetFor(floor, factory);
    const w = Math.max(1, this.viewW);
    const h = Math.max(1, this.viewH);
    const spanX = (factory.width + factory.depth) * 0.88 + 3.2;
    const spanY = (factory.width + factory.depth) * 0.44 + 7.2;
    const scale = Math.max(14, Math.min(30, Math.min(w / spanX, h / spanY)));
    const dx = offsetX * 0.866 * scale;
    const dy = (offsetX * 0.433 - (floor.y + 1.6) * 0.92) * scale;
    this.targetCam = {
      originX: w / 2 - dx,
      originY: h / 2 - dy,
      scale,
    };
    this.dirty = true;
  }

  public resetCamera(floors: readonly OfficeFloor[], mode: OfficeMode, activeProjectId?: string) {
    const w = Math.max(1, this.viewW);
    const h = Math.max(1, this.viewH);
    const targetFloors =
      mode === "tower"
        ? floors
        : (() => {
            const match = floors.find(f => f.projectId === activeProjectId) || floors[0];
            return match ? [{ ...match, y: 0 }] : [];
          })();

    const anyFactory = targetFloors.some(f => Boolean(this.factoryFloors[f.projectId]));
    // A single floor always uses this fit: the street outside widens it to the right.
    if ((anyFactory || mode !== "tower") && targetFloors.length > 0) {
      let minX = Infinity;
      let maxX = -Infinity;
      let maxD = 0;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const f of targetFloors) {
        const fac = this.factoryFloors[f.projectId];
        minX = Math.min(minX, -f.width / 2);
        maxX = Math.max(maxX, fac ? this.factoryOffsetFor(f, fac) + fac.width / 2 : f.width / 2);
        if (mode !== "tower") maxX = Math.max(maxX, this.outsideFor(f).maxX);
        maxD = Math.max(maxD, f.depth, fac ? fac.depth : 0);
        minY = Math.min(minY, f.y - (mode === "tower" ? 0 : BASEMENT_DROP));
        maxY = Math.max(maxY, f.y + (fac ? 3.8 : 2.8));
      }
      const totalW = maxX - minX;
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      const spanX = (totalW + maxD) * 0.88 + 3.4;
      const spanY = (totalW + maxD) * 0.44 + (maxY - minY) * 0.96 + 4.4;
      const scale = Math.max(8, Math.min(30, Math.min(w / spanX, h / spanY)));
      const dx = centerX * 0.866 * scale;
      const dy = (centerX * 0.433 - centerY * 0.92) * scale;
      this.targetCam = {
        originX: w / 2 - dx,
        originY: h / 2 - dy,
        scale,
      };
      this.dirty = true;
      return;
    }

    // The basement under a single floor is part of the view.
    const fitFloors = mode === "tower" ? targetFloors : [...targetFloors, ...targetFloors.map(f => ({ ...f, y: f.y - BASEMENT_DROP }))];
    this.targetCam = computeFitCamera(w, h, fitFloors);
    this.dirty = true;
  }

  public focusFloor(floorIndex: number) {
    const w = Math.max(1, this.viewW);
    const h = Math.max(1, this.viewH);
    const scale = Math.max(22, Math.min(36, this.targetCam.scale));
    const yCenter = floorIndex * FLOOR_HEIGHT + 1.1;
    this.targetCam = {
      originX: w / 2 + 54,
      originY: h / 2 + yCenter * 0.92 * scale,
      scale,
    };
    this.dirty = true;
  }

  public sync(floors: readonly OfficeFloor[], mode: OfficeMode, activeProjectId: string, resetView: boolean) {
    const modeChanged = mode !== this.mode;
    const projectChanged = mode === "floor" && activeProjectId !== this.activeProjectId;
    this.floors = [...floors];
    this.mode = mode;
    this.activeProjectId = activeProjectId;
    const rawVisible =
      mode === "tower"
        ? [...floors]
        : (() => {
            const match = floors.find(f => f.projectId === activeProjectId) || floors[0];
            return match ? [{ ...match, y: 0 }] : [];
          })();

    // Pre-sort floors bottom-to-top and desks back-to-front once on sync (not per frame).
    this.visibleFloors = rawVisible
      .sort((a, b) => a.y - b.y)
      .map(f => ({
        ...f,
        desks: [...f.desks].sort((a, b) => (a.x + a.z) - (b.x + b.z)),
      }));
    this.hasAnimatedAgents = this.visibleFloors.some(f => f.desks.some(d => d.occupied || d.done));
    // Pets live on the floor you are looking at (not in the zoomed-out building view).
    if (mode === "tower") {
      this.pets.clear();
    } else {
      for (const key of [...this.pets.keys()]) if (!this.visibleFloors.some(f => f.projectId === key)) this.pets.delete(key);
      for (const fl of this.visibleFloors) {
        if (!this.pets.has(fl.projectId)) this.pets.set(fl.projectId, [newPet("dog", this.petRoom(fl)), newPet("cat", this.petRoom(fl))]);
      }
    }

    // Meaningful walks only:
    // - First paint of a floor seats everyone immediately (zero startup stampede)
    // - Newly started workers walk in from the floor doorway to their permanent desk
    // - Closed (Done) unarchived workers rest proudly at their desk with a golden star
    // - Archived / stopped workers stroll to the Kitchen/Arcade Lounge or Exit doorway for a break
    const liveKeys = new Set<string>();
    const floorById = new Map(this.visibleFloors.map(f => [f.projectId, f]));
    let anyWalking = this.leavingAgents.length > 0;
    this.breakSeats.clear();
    // Tickets that moved to another board ride the elevator to its floor (building view, where both floors show).
    const boardNow = new Map<string, string>();
    for (const f of floors) for (const d of f.desks) boardNow.set(d.taskId, f.projectId);
    const moves = new Map<string, BoardMove>(
      mode === "tower" && !modeChanged ? boardMoves(this.taskBoard, boardNow).map(m => [m.taskId, m] as const) : [],
    );
    this.taskBoard = boardNow;
    const nowSecs = performance.now() / 1000;
    for (const fl of this.visibleFloors) {
      const floorSeeded = this.seededFloors.has(fl.projectId) && !modeChanged && !projectChanged;
      const doorX = -fl.width / 2 + 1.15;
      const doorZ = fl.depth / 2 - 0.9;
      // Workers at their usage limit, idle for a while, or done go to the chill & game room (chillRoom.ts).
      const seats = mode === "tower"
        ? new Map<string, BreakSeat>()
        : assignBreaks(fl.desks.map(d => ({ taskId: d.taskId, occupied: d.occupied, done: d.done, kind: d.activity.kind, quietSecs: d.quietSecs })), chillRoomLayout(fl.width, fl.depth));
      for (const d of fl.desks) {
        if (!d.occupied && !d.done) continue;
        const key = `${fl.projectId}:${d.taskId}`;
        liveKeys.add(key);
        const seat = seats.get(d.taskId);
        if (seat) this.breakSeats.set(key, seat);
        const home = seat ? { x: seat.x, z: seat.z } : { x: d.x, z: d.z };
        const cur = this.agentPos.get(key);
        if (!cur || modeChanged || projectChanged) {
          const move = moves.get(d.taskId);
          const fromFloor = move ? floorById.get(move.from) : undefined;
          if (floorSeeded && d.occupied && move && fromFloor) {
            // Moved here from another board: walk to the elevator there, ride, step out here, walk to the new desk.
            const fromDoor = elevatorDoor(fromFloor.width, fromFloor.depth);
            const prevPos = this.agentPos.get(`${move.from}:${d.taskId}`);
            const trip = elevatorTrip(prevPos ?? fromDoor, fromDoor, fl.floorIndex - fromFloor.floorIndex);
            const door = elevatorDoor(fl.width, fl.depth);
            this.rides.push({ fromY: fromFloor.y, toY: fl.y, start: nowSecs + trip.walkSecs, secs: trip.rideSecs });
            this.agentPos.set(key, {
              x: door.x,
              z: door.z,
              walking: true,
              dirX: 1,
              dirZ: 0,
              waypoints: [
                { x: door.x, z: door.z, carrying: null, label: "🛗 In the elevator", waitSecs: trip.walkSecs + trip.rideSecs, hidden: true },
                { x: home.x, z: home.z, carrying: null, label: `🛗 Moved from ${fromFloor.name}` },
              ],
              carrying: null,
              walkLabel: "🛗 In the elevator",
              lastDesk: d,
            });
            anyWalking = true;
          } else if (floorSeeded && d.occupied) {
            // Newly entered worker: stroll in from the doorway to their assigned desk!
            this.agentPos.set(key, {
              x: doorX,
              z: doorZ,
              walking: true,
              dirX: 1,
              dirZ: 0,
              waypoints: [{ x: home.x, z: home.z, carrying: null, label: "🚪 Arriving" }],
              carrying: null,
              walkLabel: "🚪 Arriving",
              lastDesk: d,
            });
            anyWalking = true;
            const floorPets = this.pets.get(fl.projectId);
            if (floorPets) this.pets.set(fl.projectId, floorPets.map(p => greetArrival(p, this.petRoom(fl), d.title)));
          } else {
            this.agentPos.set(key, {
              x: home.x,
              z: home.z,
              walking: false,
              dirX: 0,
              dirZ: 0,
              waypoints: [],
              carrying: null,
              walkLabel: "",
              lastDesk: d,
            });
          }
        } else {
          cur.lastDesk = d;
          if (cur.waypoints.length > 0) {
            // Keep the final return waypoint locked onto where they belong now (desk or chill-room seat).
            const last = cur.waypoints[cur.waypoints.length - 1];
            if (!last.carrying) {
              last.x = home.x;
              last.z = home.z;
            }
            anyWalking = true;
          } else {
            const dist = Math.hypot(home.x - cur.x, home.z - cur.z);
            if (dist > 0.08) {
              const label = seat ? seat.label : "🚶 Back to the desk";
              cur.waypoints = [{ x: home.x, z: home.z, carrying: null, label }];
              cur.walking = true;
              cur.walkLabel = label;
              anyWalking = true;
            }
          }
        }
      }
      this.seededFloors.add(fl.projectId);
    }

    // Any worker who just archived or left walks to the Kitchen/Coffee Lounge, Mini Arcade, or Exit!
    for (const [k, prev] of this.agentPos.entries()) {
      if (liveKeys.has(k)) continue;
      const pid = k.split(":")[0];
      const fl = floorById.get(pid);
      if (fl && !modeChanged && !projectChanged) {
        const spots = [
          { x: -fl.width / 2 + 1.45, z: -fl.depth / 2 + 2.0, label: "☕ Coffee break!", dwell: 2.2 },
          { x: -fl.width / 2 + 1.45, z: -fl.depth / 2 + 4.1, label: "🎮 Arcade break!", dwell: 2.2 },
          { x: -fl.width / 2 + 1.15, z: fl.depth / 2 - 0.9, label: "👋 Off duty!", dwell: 0.5 },
        ];
        const move = moves.get(prev.lastDesk.taskId);
        const toFloor = move ? floorById.get(move.to) : undefined;
        const lift = elevatorDoor(fl.width, fl.depth);
        const pick = move && toFloor
          ? { x: lift.x, z: lift.z, label: `🛗 Moving to ${toFloor.name}`, dwell: 0.2 }
          : spots[Math.floor(hashPhase(prev.lastDesk.taskId) * 10) % spots.length];
        const dist = Math.hypot(pick.x - prev.x, pick.z - prev.z);
        if (dist > 0.2) {
          this.leavingAgents.push({
            projectId: pid,
            desk: prev.lastDesk,
            x: prev.x,
            z: prev.z,
            targetX: pick.x,
            targetZ: pick.z,
            dirX: (pick.x - prev.x) / dist,
            dirZ: (pick.z - prev.z) / dist,
            label: pick.label,
            dwellSecs: pick.dwell,
            alpha: 1,
          });
          anyWalking = true;
        }
      }
      this.agentPos.delete(k);
    }
    this.hasWalkingAgents = anyWalking;
    this.giveObjects();
    this.dirty = true;

    // Only auto-frame the very first time a board/mode is opened (never auto-zoom on refreshes or panel opens).
    const scopeKey = mode === "tower" ? "tower" : `floor:${activeProjectId}`;
    if (resetView || !this.framedScopes.has(scopeKey)) {
      if (this.visibleFloors.length > 0) {
        this.framedScopes.add(scopeKey);
        this.resetCamera(floors, mode, activeProjectId);
      }
    }
  }

  private handleResize() {
    const prevW = this.viewW;
    const prevH = this.viewH;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.viewW = w;
    this.viewH = h;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    // Keep the user's current zoom untouched when the ticket panel opens/closes; only gently recenter viewport delta.
    if (this.framedScopes.size > 0 && prevW > 0 && prevH > 0) {
      const dx = (w - prevW) / 2;
      const dy = (h - prevH) / 2;
      this.cam.originX += dx;
      this.cam.originY += dy;
      this.targetCam.originX += dx;
      this.targetCam.originY += dy;
    }
    this.dirty = true;
  }

  private drawFloor(floor: OfficeFloor, t: number) {
    const ctx = this.ctx;
    const cam = this.cam;
    const w = floor.width;
    const d = floor.depth;
    const y = floor.y;
    const isHoveredFloor = this.mode === "tower" && this.hoveredFloorId === floor.projectId && !this.hoveredDeskId;

    const slabColor = this.dark ? "#1E2430" : "#DED7CA";
    const wallColor = this.dark ? "#262E3D" : "#E8E2D6";
    const trimColor = this.dark ? "#384357" : "#C6BCA9";
    const tileStroke = this.dark ? "rgba(255,255,255,0.05)" : "rgba(31,35,40,0.08)";
    const outline = this.dark ? "rgba(0,0,0,0.35)" : "rgba(31,35,40,0.16)";

    // Base floor slab
    const detailed = cam.scale >= 14;
    drawBox(ctx, cam, 0, y - 0.36, 0, w, 0.36, d, isHoveredFloor ? (this.dark ? "#2B3447" : "#EFE7DA") : slabColor, outline);

    // Subtle isometric pixel tile grid on the floor surface (skipped when zoomed way out)
    const hw = w / 2;
    const hd = d / 2;
    if (detailed) {
      ctx.strokeStyle = tileStroke;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = -Math.floor(hw) + 1; gx < hw; gx += 1.5) {
        const p0 = isoProject(gx, y, -hd, cam);
        const p1 = isoProject(gx, y, hd, cam);
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
      }
      for (let gz = -Math.floor(hd) + 1; gz < hd; gz += 1.5) {
        const p0 = isoProject(-hw, y, gz, cam);
        const p1 = isoProject(hw, y, gz, cam);
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
      }
      ctx.stroke();
    }

    // L-shaped cutaway back walls (-Z and -X)
    const wallH = 2.4;
    drawBox(ctx, cam, 0, y, -hd + 0.14, w, wallH, 0.24, wallColor, outline);
    drawBox(ctx, cam, -hw + 0.14, y, 0, 0.24, wallH, d, wallColor, outline);

    this.drawElevator(floor);

    // Windows to the street: one in the back wall right of the whiteboard, one in the left wall past the kitchen.
    if (detailed) {
      const backFrom = 0.5;
      const backTo = hw - 1.7;
      if (backTo - backFrom >= 1.2) this.drawWindow("back", (backFrom + backTo) / 2, backTo - backFrom, floor, t);
      const sideFrom = -hd + 5.0;
      const sideTo = hd - 2.8; // stops short of the elevator doors
      if (sideTo - sideFrom >= 1.2) this.drawWindow("left", (sideFrom + sideTo) / 2, sideTo - sideFrom, floor, t);
    }

    // Decorative props (only drawn when zoomed in enough to see them)
    if (detailed) {
      // Back-wall whiteboard with tiny pixel sticky notes
      const wbW = 2.4;
      drawBox(ctx, cam, -1.2, y + 0.95, -hd + 0.3, wbW, 1.15, 0.08, this.dark ? "#CBD5E1" : "#FFFFFF", outline);
      for (const [ox, col] of [[-0.7, "#FDE047"], [-0.15, "#93C5FD"], [0.4, "#86EFAC"], [0.85, "#FDA4AF"]] as const) {
        drawBox(ctx, cam, -1.2 + ox, y + 1.52, -hd + 0.36, 0.35, 0.3, 0.04, col);
      }

      // Back-right potted voxel plant
      drawBox(ctx, cam, hw - 1.0, y, -hd + 0.9, 0.52, 0.48, 0.52, "#B45309", outline);
      drawBox(ctx, cam, hw - 1.0, y + 0.48, -hd + 0.9, 0.72, 0.58, 0.72, "#16A34A", outline);
      drawBox(ctx, cam, hw - 1.0, y + 1.06, -hd + 0.9, 0.42, 0.36, 0.42, "#22C55E", outline);

      // Left-wall Kitchen / Coffee Lounge + cozy rug tucked cleanly along the wall + Mini Pixel Arcade cabinet!
      drawBox(ctx, cam, -hw + 1.02, y + 0.01, -hd + 3.05, 1.24, 0.03, 3.1, this.dark ? "#312E81" : "#E0E7FF", outline, 0.72);
      drawBox(ctx, cam, -hw + 0.65, y, -hd + 2.0, 0.65, 0.8, 1.5, trimColor, outline);
      drawBox(ctx, cam, -hw + 0.65, y + 0.8, -hd + 1.65, 0.38, 0.45, 0.42, "#334155", outline);
      const steamFrac = (t * 0.7) % 1;
      const sPt = isoProject(-hw + 0.65, y + 1.32 + steamFrac * 0.6, -hd + 1.65, cam);
      ctx.save();
      ctx.fillStyle = this.dark ? `rgba(226,232,240,${(1 - steamFrac) * 0.38})` : `rgba(148,163,184,${(1 - steamFrac) * 0.45})`;
      ctx.fillRect(sPt.x - 2, sPt.y - 2, 4, 4);
      ctx.restore();

      // Mini retro Arcade / Playground cabinet beside the kitchen counter
      drawBox(ctx, cam, -hw + 0.65, y, -hd + 4.05, 0.62, 1.38, 0.72, "#1E1B4B", outline);
      drawBox(ctx, cam, -hw + 0.96, y + 0.76, -hd + 4.05, 0.06, 0.42, 0.52, Math.floor(t * 2) % 2 === 0 ? "#22D3EE" : "#F472B6");
      drawBox(ctx, cam, -hw + 0.96, y + 0.56, -hd + 4.05, 0.16, 0.08, 0.54, "#F59E0B");

      // Recently archived workers hanging out in the Kitchen / Arcade Lounge (never occupying desks!)
      const leavingIds = new Set(this.leavingAgents.map(l => l.desk.taskId));
      for (const guest of floor.lounge || []) {
        if (leavingIds.has(guest.taskId)) continue;
        const p = t + hashPhase(guest.taskId);
        const gx = -hw + 1.32;
        const gz = guest.spot === "coffee" ? -hd + 1.95 : guest.spot === "arcade" ? -hd + 4.05 : -hd + 3.0;
        const bounce = Math.abs(Math.sin(p * (guest.spot === "arcade" ? 4.5 : 2.0))) * 0.05;
        const gy = y + 0.52 + bounce;
        const pers = guest.persona;
        drawBox(ctx, cam, gx - 0.12, y + 0.02, gz, 0.16, 0.48, 0.18, "#1E293B");
        drawBox(ctx, cam, gx + 0.12, y + 0.02, gz, 0.16, 0.48, 0.18, "#1E293B");
        drawBox(ctx, cam, gx, gy, gz, 0.48, 0.52, 0.28, pers.outfit, outline);
        drawBox(ctx, cam, gx, gy + 0.52, gz, 0.42, 0.38, 0.4, pers.skin, outline);
        if (guest.spot === "coffee") {
          drawBox(ctx, cam, gx - 0.26, gy + 0.24, gz - 0.12, 0.14, 0.16, 0.14, "#F8FAFC", "#92400E");
        }
        const iconPt = isoProject(gx, gy + 1.25, gz, cam);
        ctx.save();
        ctx.font = `700 ${Math.max(10, Math.min(13, Math.round(cam.scale * 0.4)))}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(guest.spot === "coffee" ? "☕" : guest.spot === "arcade" ? "🎮" : "✨", iconPt.x, iconPt.y);
        ctx.restore();
      }

      // Front-left office entrance/exit doorway mat (where workers arrive & depart)
      drawBox(ctx, cam, -hw + 1.15, y + 0.01, hd - 0.9, 1.25, 0.04, 0.85, this.dark ? "#334155" : "#C4B5A0", outline);
    }

    // Desks are pre-sorted back-to-front in sync(); pets are drawn in the same back-to-front order.
    // Pets out in the park (or on their way) are drawn with the outside, after the factory.
    const floorPets = detailed ? [...(this.pets.get(floor.projectId) || [])].filter(p => p.x <= w / 2 + 0.5).sort((a, b) => (a.x + a.z) - (b.x + b.z)) : [];
    let pi = 0;
    for (const desk of floor.desks) {
      while (pi < floorPets.length && floorPets[pi].x + floorPets[pi].z < desk.x + desk.z) this.drawPet(floorPets[pi++], y, t);
      this.drawDesk(desk, floor, y, t, detailed);
    }
    const room = this.mode !== "tower" && detailed ? chillRoomLayout(w, d) : null;
    // Pets inside the chill room are drawn with its guests, after its furniture.
    const roomPets: Pet[] = [];
    while (pi < floorPets.length) {
      const p = floorPets[pi++];
      if (room && p.z > room.z0 - 0.2) roomPets.push(p);
      else this.drawPet(p, y, t);
    }

    // Furniture only when zoomed in; the workers sitting in the room are drawn at every zoom.
    if (room) this.drawChillRoom(room, floor, t);
    {
      const guests = this.deferredRoomGuests.filter(g => g.floor.projectId === floor.projectId);
      const items: Array<{ key: number; draw: () => void }> = [
        ...guests.map(g => ({ key: g.x + g.z, draw: () => this.drawDesk(g.desk, g.floor, y, t, detailed, "factory-walker") })),
        ...roomPets.map(p => ({ key: p.x + p.z, draw: () => this.drawPet(p, y, t) })),
      ];
      for (const it of items.sort((a, b) => a.key - b.key)) it.draw();
    }
    this.deferredRoomGuests = this.deferredRoomGuests.filter(g => g.floor.projectId !== floor.projectId);

    // Workers currently strolling to the Kitchen/Arcade Lounge or Exit after archiving/finishing
    for (const leaver of this.leavingAgents) {
      if (leaver.projectId !== floor.projectId) continue;
      const p = t + hashPhase(leaver.desk.taskId);
      const atSpot = Math.hypot(leaver.targetX - leaver.x, leaver.targetZ - leaver.z) <= 0.15;
      const stride = atSpot ? 0 : Math.sin(p * 14);
      const ly = y + 0.56 + (atSpot ? Math.abs(Math.sin(p * 5)) * 0.08 : Math.abs(stride) * 0.12);
      const pers = leaver.desk.persona;
      const a = Math.max(0.15, leaver.alpha);
      drawBox(ctx, cam, leaver.x - 0.14, y + 0.04 + Math.max(0, stride * 0.14), leaver.z + 0.62 + stride * 0.14, 0.18, 0.5, 0.2, "#1E293B", undefined, a);
      drawBox(ctx, cam, leaver.x + 0.14, y + 0.04 + Math.max(0, -stride * 0.14), leaver.z + 0.62 - stride * 0.14, 0.18, 0.5, 0.2, "#1E293B", undefined, a);
      drawBox(ctx, cam, leaver.x, ly, leaver.z + 0.62, 0.52, 0.56, 0.3, pers.outfit, outline, a);
      drawBox(ctx, cam, leaver.x, ly + 0.56, leaver.z + 0.62, 0.46, 0.42, 0.44, pers.skin, outline, a);
      if (detailed) {
        const bPt = isoProject(leaver.x, ly + 1.45, leaver.z + 0.4, cam);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.font = "600 9px monospace";
        const tag = leaver.label;
        const tw = ctx.measureText(tag).width + 10;
        ctx.fillStyle = this.dark ? "rgba(18,22,30,0.92)" : "rgba(255,253,250,0.95)";
        ctx.strokeStyle = atSpot ? "#FACC15" : "#94A3B8";
        ctx.fillRect(bPt.x - tw / 2, bPt.y - 14, tw, 15);
        ctx.strokeRect(bPt.x - tw / 2, bPt.y - 14, tw, 15);
        ctx.fillStyle = this.dark ? "#E2E8F0" : "#1F2328";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(tag, bPt.x, bPt.y - 6.5);
        ctx.restore();
      }
    }

    // Front-edge floor alert strip (glows with highest urgency state on this floor)
    const alertColor =
      floor.alert === "limit" ? "#EF4444"
        : floor.alert === "waiting" ? "#F59E0B"
          : floor.alert === "plan" ? "#A855F7"
            : floor.alert === "working" ? "#22C55E"
              : this.dark ? "#334155" : "#BDB3A4";
    drawBox(ctx, cam, 0, y - 0.14, hd + 0.05, w - 0.4, 0.14, 0.12, alertColor);

    // Structural corner pillar stubs (full height in Tower mode so floors visibly stack)
    if (this.mode === "tower") {
      const colH = FLOOR_HEIGHT - 0.36;
      drawBox(ctx, cam, -hw + 0.16, y, -hd + 0.16, 0.28, colH, 0.28, trimColor, outline);
      drawBox(ctx, cam, hw - 0.16, y, -hd + 0.16, 0.28, colH, 0.28, trimColor, outline);
      drawBox(ctx, cam, -hw + 0.16, y, hd - 0.16, 0.28, colH, 0.28, trimColor, outline);
    }

    // Crisp floor sign badge anchored to the front-left corner
    const badgePt = isoProject(-hw + 0.4, y - 0.08, hd + 0.55, cam);
    ctx.save();
    ctx.font = `700 ${Math.max(9, Math.round(cam.scale * 0.42))}px monospace`;
    const tag = `${floor.floorLabel} · ${floor.name.length > 16 ? `${floor.name.slice(0, 15)}…` : floor.name}`;
    const tw = ctx.measureText(tag).width + 14;
    const bh = Math.max(16, Math.round(cam.scale * 0.72));
    ctx.fillStyle = this.dark ? "#161B24" : "#2D2A26";
    ctx.fillRect(badgePt.x - 4, badgePt.y - bh / 2, tw, bh);
    ctx.fillStyle = alertColor;
    ctx.fillRect(badgePt.x - 4, badgePt.y - bh / 2, 4, bh);
    ctx.fillStyle = "#F8FAFC";
    ctx.textBaseline = "middle";
    ctx.fillText(tag, badgePt.x + 5, badgePt.y + 0.5);
    ctx.restore();
  }

  private drawDesk(
    desk: OfficeDesk,
    floor: OfficeFloor,
    floorY: number,
    t: number,
    detailed: boolean,
    phase: "office" | "factory-walker" = "office",
  ) {
    const ctx = this.ctx;
    const cam = this.cam;
    const dx = desk.x;
    const dz = desk.z;
    const outline = this.dark ? "rgba(0,0,0,0.4)" : "rgba(31,35,40,0.22)";
    const isHovered = this.hoveredDeskId === desk.taskId;
    const isSelected = this.selectedDeskId === desk.taskId;
    const act = desk.activity;
    const isRestingDone = Boolean(desk.done && !desk.occupied);
    const isActiveWork = desk.occupied && act.kind !== "idle" && act.kind !== "empty";
    const screenAccent = isRestingDone ? "#22C55E" : desk.occupied ? (act.color || stateColorHex(desk.state)) : "#1E293B";
    const chair = this.dark ? "#374151" : "#475569";

    if (phase === "office") {
      // Selected ticket spotlight ring (persistent while ticket is open!) + hover ring
      if (isSelected) {
        const pulse = 0.08 * Math.sin(t * 5);
        const outer = floorFootprintPoly(2.55 + pulse, 2.45 + pulse, floorY + 0.02, cam);
        const inner = floorFootprintPoly(2.25, 2.15, floorY + 0.03, cam);
        const offset = isoProject(dx, floorY + 0.02, dz, cam);
        const origin = isoProject(0, floorY + 0.02, 0, cam);
        const shift = (poly: Array<{ x: number; y: number }>) =>
          poly.map(p => ({ x: p.x + (offset.x - origin.x), y: p.y + (offset.y - origin.y) }));
        fillPoly(ctx, shift(outer), "rgba(234, 106, 53, 0.14)", "#FDBA74");
        fillPoly(ctx, shift(inner), "rgba(234, 106, 53, 0.28)", "#EA6A35");
      } else if (isHovered) {
        const poly = floorFootprintPoly(2.2, 2.1, floorY + 0.02, cam);
        const offset = isoProject(dx, floorY + 0.02, dz, cam);
        const origin = isoProject(0, floorY + 0.02, 0, cam);
        const shifted = poly.map(p => ({ x: p.x + (offset.x - origin.x), y: p.y + (offset.y - origin.y) }));
        fillPoly(ctx, shifted, "rgba(234, 106, 53, 0.18)", "#EA6A35");
      }

      const deskTop = this.dark ? "#6B523F" : "#C59B6D";
      const deskLeg = this.dark ? "#334155" : "#64748B";

      // Desk legs + tabletop (legs skipped at very low zoom for crisp speed)
      if (detailed) {
        drawBox(ctx, cam, dx - 0.78, floorY, dz - 0.5, 0.1, 0.7, 0.1, deskLeg);
        drawBox(ctx, cam, dx + 0.78, floorY, dz - 0.5, 0.1, 0.7, 0.1, deskLeg);
        drawBox(ctx, cam, dx - 0.78, floorY, dz + 0.2, 0.1, 0.7, 0.1, deskLeg);
        drawBox(ctx, cam, dx + 0.78, floorY, dz + 0.2, 0.1, 0.7, 0.1, deskLeg);
      }
      drawBox(ctx, cam, dx, floorY + 0.7, dz - 0.15, 1.8, 0.12, 0.92, deskTop, outline);
      // The ticket's object on the right of the desk; the same object rides this ticket's box on the factory belt.
      if (detailed && desk.taskId) drawTicketObject(ctx, cam, objectFor(desk.taskId), dx + 0.62, floorY + 0.82, dz + 0.05, 0.34, ticketColor(desk.taskId));

      // Monitor + animated pixel code/terminal display
      if (detailed) drawBox(ctx, cam, dx, floorY + 0.82, dz - 0.42, 0.22, 0.18, 0.12, "#1E293B");
      drawBox(ctx, cam, dx, floorY + 0.98, dz - 0.42, 0.92, 0.56, 0.1, "#0F172A", outline);
      drawBox(ctx, cam, dx, floorY + 1.04, dz - 0.36, 0.78, 0.42, 0.04, isActiveWork ? "#0B1220" : screenAccent);
      if (detailed && isActiveWork) {
        // Animated scrolling pixel code/command bars on the monitor screen
        const p = t + hashPhase(desk.taskId);
        const scrollStep = Math.floor(p * 6);
        const topLeft = isoProject(dx - 0.34, floorY + 1.4, dz - 0.33, cam);
        const topRight = isoProject(dx + 0.34, floorY + 1.4, dz - 0.33, cam);
        const botLeft = isoProject(dx - 0.34, floorY + 1.07, dz - 0.33, cam);
        ctx.save();
        ctx.strokeStyle = screenAccent;
        ctx.lineWidth = Math.max(1.5, cam.scale * 0.08);
        for (let row = 0; row < 4; row++) {
          const fracY = (row + 0.5) / 4;
          const lx = topLeft.x + (botLeft.x - topLeft.x) * fracY;
          const ly = topLeft.y + (botLeft.y - topLeft.y) * fracY;
          const rx = topRight.x + (botLeft.x - topLeft.x) * fracY;
          const ry = topRight.y + (botLeft.y - topLeft.y) * fracY;
          const len = 0.28 + (((scrollStep + row * 3) % 5) / 5) * 0.62;
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(lx + (rx - lx) * len, ly + (ry - ly) * len);
          ctx.stroke();
        }
        // Blinking pixel cursor on the bottom-most bar
        if (Math.floor(p * 4) % 2 === 0) {
          ctx.fillStyle = "#F8FAFC";
          ctx.fillRect(botLeft.x + 1, botLeft.y - 3, Math.max(2, cam.scale * 0.1), Math.max(2, cam.scale * 0.1));
        }
        ctx.restore();
      }

      // Signature dual monitor for OpenCode
      if (detailed && desk.occupied && desk.avatar.accessory === "dual-screen") {
        drawBox(ctx, cam, dx + 0.64, floorY + 0.96, dz - 0.3, 0.52, 0.44, 0.08, "#0F172A", outline);
        drawBox(ctx, cam, dx + 0.64, floorY + 1.01, dz - 0.25, 0.42, 0.34, 0.04, screenAccent);
      }

      // Keyboard & chair
      if (detailed) {
        drawBox(ctx, cam, dx, floorY + 0.82, dz + 0.04, 0.64, 0.05, 0.22, "#334155");
        drawBox(ctx, cam, dx, floorY, dz + 0.68, 0.14, 0.44, 0.14, "#1E293B");
      }
      drawBox(ctx, cam, dx, floorY + 0.44, dz + 0.68, 0.6, 0.1, 0.54, chair, outline);
    }

    // Occupied OR Done-resting desk: diverse, task-adaptive, interactive pixel character
    let bubbleTopScreenY: number | null = null;
    const posKey = `${floor.projectId}:${desk.taskId}`;
    const pos = this.agentPos.get(posKey);
    const inFactoryZone = Boolean(pos && pos.walking && pos.x > floor.width / 2 - 0.4);
    const inChillRoom = Boolean(pos && this.mode !== "tower" && pos.z > chillRoomLayout(floor.width, floor.depth).z0 - 0.3);
    const inElevator = Boolean(pos && pos.walking && pos.waypoints[0]?.hidden && (pos.waypoints[0].waitSecs ?? 0) > 0);
    if (phase === "office" && inElevator) {
      // Still riding the elevator up or down to this floor: only the empty chair shows.
      drawBox(ctx, cam, dx, floorY + 0.54, dz + 0.9, 0.58, 0.56, 0.1, chair, outline);
    } else if (phase === "office" && inFactoryZone && (desk.occupied || isRestingDone)) {
      // Worker has walked across into the Factory wing: draw chair backrest here and defer character until AFTER the Factory slab renders!
      drawBox(ctx, cam, dx, floorY + 0.54, dz + 0.9, 0.58, 0.56, 0.1, chair, outline);
      this.deferredFactoryWalkers.push({ desk, floor });
    } else if (phase === "office" && inChillRoom && pos && (desk.occupied || isRestingDone)) {
      // Worker is in the chill & game room: empty chair here, character drawn after the room's furniture.
      drawBox(ctx, cam, dx, floorY + 0.54, dz + 0.9, 0.58, 0.56, 0.1, chair, outline);
      this.deferredRoomGuests.push({ desk, floor, x: pos.x, z: pos.z });
    } else if (desk.occupied || isRestingDone) {
      const av = desk.avatar;
      const persona = desk.persona;
      const p = t + hashPhase(desk.taskId);
      const kind = act.kind;
      const ax = pos ? pos.x : dx;
      const az = (pos ? pos.z : dz) + (isRestingDone && !pos?.walking ? 0.1 : 0);
      const walking = Boolean(pos?.walking);
      const emoteStart = this.emotes.get(desk.taskId);
      const emoteAge = emoteStart ? (performance.now() - emoteStart) / 1000 : -1;
      const reacting = emoteAge >= 0 && emoteAge < 1.8;
      if (emoteStart && emoteAge >= 1.8) this.emotes.delete(desk.taskId);

      const isTyping = !walking && (kind === "shell" || kind === "build" || kind === "test" || kind === "edit" || kind === "working");
      const isThinking = !walking && (kind === "think" || kind === "search");
      const reactJump = reacting ? Math.abs(Math.sin(emoteAge * 10)) * 0.24 : 0;
      const walkStride = walking ? Math.sin(p * 14) : 0;
      const walkBounce = walking ? 0.12 + Math.abs(walkStride) * 0.14 : 0;
      const bob =
        reactJump + walkBounce + (
          walking ? 0
            : persona.species === "ghost" ? Math.sin(p * 3.2) * 0.12 + 0.14
              : kind === "waiting" ? Math.abs(Math.sin(p * 6)) * 0.15
                : isTyping ? Math.abs(Math.sin(p * 10)) * 0.055
                  : isThinking ? Math.sin(p * 3.5) * 0.04
                    : kind === "plan" ? 0.08
                      : kind === "limit" ? -0.06
                        : Math.sin(p * 1.8) * 0.015
        );

      const armL =
        walking ? walkStride * 0.18
          : reacting || kind === "waiting" ? 0.48 + Math.sin(p * 10) * 0.16
            : isTyping ? 0.14 + Math.sin(p * 14) * 0.11
              : isThinking ? 0.06
                : 0;
      const armR =
        walking ? -walkStride * 0.18
          : reacting || kind === "waiting" ? 0.48 + Math.cos(p * 10) * 0.16
            : isTyping ? 0.14 + Math.cos(p * 14) * 0.11
              : isThinking ? 0.3 + Math.sin(p * 3) * 0.04
                : kind === "plan" ? 0.36
                  : 0;
      const armReachZ = isTyping && !reacting ? -0.14 : 0;
      const baseY = floorY + 0.54 + bob;
      const sp = persona.species;

      // Subtle trailing pixel dust puffs when walking between desks
      if (walking && pos && detailed) {
        const dustPt = isoProject(ax - pos.dirX * 0.36, floorY + 0.08, az + 0.62 - pos.dirZ * 0.36, cam);
        ctx.save();
        ctx.fillStyle = this.dark ? "rgba(148,163,184,0.42)" : "rgba(120,113,108,0.34)";
        ctx.fillRect(dustPt.x - 3, dustPt.y - 2, 5, 4);
        ctx.restore();
      }

      if (sp === "ghost") {
        // Translucent floating debug spirit (no legs, wavy bottom tail, glowing eyes)
        drawBox(ctx, cam, ax, baseY + 0.05, az + 0.6, 0.58, 0.88, 0.46, persona.outfit, outline, 0.84);
        drawBox(ctx, cam, ax - 0.18, baseY - 0.08, az + 0.6, 0.16, 0.16, 0.18, persona.outfit, undefined, 0.72);
        drawBox(ctx, cam, ax + 0.18, baseY - 0.08, az + 0.6, 0.16, 0.16, 0.18, persona.outfit, undefined, 0.72);
        drawBox(ctx, cam, ax - 0.34, baseY + 0.28 + armL * 0.6, az + 0.52 + armReachZ, 0.14, 0.24, 0.14, persona.skin, undefined, 0.8);
        drawBox(ctx, cam, ax + 0.34, baseY + 0.28 + armR * 0.6, az + 0.52 + armReachZ, 0.14, 0.24, 0.14, persona.skin, undefined, 0.8);
        // Glowing eyes
        drawBox(ctx, cam, ax - 0.12, baseY + 0.64, az + 0.36, 0.09, 0.1, 0.05, "#0F172A");
        drawBox(ctx, cam, ax + 0.12, baseY + 0.64, az + 0.36, 0.09, 0.1, 0.05, "#0F172A");
      } else {
        // Legs (animated alternating stride when walking, seated lap when at desk) + Torso
        const legCol = sp === "robot" ? "#334155" : "#1E293B";
        if (walking) {
          const swing = walkStride * 0.16;
          drawBox(ctx, cam, ax - 0.14, floorY + 0.04 + Math.max(0, swing), az + 0.62 + swing, 0.18, 0.52, 0.2, legCol, outline);
          drawBox(ctx, cam, ax + 0.14, floorY + 0.04 + Math.max(0, -swing), az + 0.62 - swing, 0.18, 0.52, 0.2, legCol, outline);
        } else {
          drawBox(ctx, cam, ax, floorY + 0.46, az + 0.42, 0.48, 0.16, 0.36, legCol);
        }
        drawBox(ctx, cam, ax, baseY, az + 0.62, 0.54, 0.58, 0.32, persona.outfit, outline);
        drawBox(ctx, cam, ax, baseY + 0.22, az + 0.61, 0.3, 0.12, 0.34, persona.accent);

        // Swishing pixel tail for Cat and Fox!
        if (sp === "cat" || sp === "fox") {
          const wag = Math.sin(p * (walking || isTyping || reacting ? 9 : 3)) * 0.16;
          drawBox(ctx, cam, ax + wag, baseY + 0.18, az + 0.86, 0.14, 0.32, 0.18, persona.skin, outline);
          if (sp === "fox") {
            drawBox(ctx, cam, ax + wag * 1.2, baseY + 0.44, az + 0.9, 0.15, 0.12, 0.16, "#FFF7ED");
          }
        }

        // Left & right arms / paws / wings (held forward when carrying a Factory feature box!)
        const carryingBox = walking ? pos?.carrying || null : null;
        const armColor = sp === "cat" || sp === "fox" || sp === "owl" ? persona.skin : persona.outfit;
        const carryReachZ = carryingBox ? -0.22 : armReachZ + (walking ? walkStride * 0.14 : 0);
        const carryReachZR = carryingBox ? -0.22 : armReachZ - (walking ? walkStride * 0.14 : 0);
        drawBox(ctx, cam, ax - 0.36, baseY + 0.14 + (carryingBox ? 0.12 : armL), az + 0.52 + carryReachZ, 0.16, 0.38, 0.16, armColor, outline);
        drawBox(ctx, cam, ax + 0.36, baseY + 0.14 + (carryingBox ? 0.12 : armR), az + 0.52 + carryReachZR, 0.16, 0.38, 0.16, armColor, outline);

        // Glowing pixel feature box carried by the worker to/across the Factory production line!
        if (carryingBox) {
          // Carrying the ticket's object (on a small pallet in its colour) out to the factory.
          drawBox(ctx, cam, ax, baseY + 0.24, az + 0.16, 0.56, 0.08, 0.56, carryingBox, "#FFFFFF");
          drawTicketObject(ctx, cam, objectFor(desk.taskId), ax, baseY + 0.32, az + 0.16, 0.5, carryingBox);
        }

        // Plan-ready prop: worker holds up a bright pixel plan sheet
        if (kind === "plan" && !walking) {
          drawBox(ctx, cam, ax + 0.46, baseY + 0.56, az + 0.42, 0.34, 0.42, 0.05, "#F8FAFC", "#A855F7");
        }

        // Head
        const headY = baseY + 0.58;
        drawBox(ctx, cam, ax, headY, az + 0.62, 0.48, 0.44, 0.46, persona.skin, outline);

        if (sp === "cat" || sp === "fox") {
          // Pointy animal ears + cute snout/nose
          drawBox(ctx, cam, ax - 0.17, headY + 0.42, az + 0.62, 0.13, 0.18, 0.13, persona.hair, outline);
          drawBox(ctx, cam, ax + 0.17, headY + 0.42, az + 0.62, 0.13, 0.18, 0.13, persona.hair, outline);
          drawBox(ctx, cam, ax, headY + 0.12, az + 0.38, sp === "fox" ? 0.22 : 0.14, 0.11, 0.12, sp === "fox" ? "#FFF7ED" : "#FDA4AF");
        } else if (sp === "owl") {
          // Owl ear tufts + big golden eyes + beak
          drawBox(ctx, cam, ax - 0.2, headY + 0.42, az + 0.62, 0.12, 0.14, 0.12, persona.hair, outline);
          drawBox(ctx, cam, ax + 0.2, headY + 0.42, az + 0.62, 0.12, 0.14, 0.12, persona.hair, outline);
          drawBox(ctx, cam, ax - 0.12, headY + 0.22, az + 0.38, 0.13, 0.13, 0.05, "#FDE047");
          drawBox(ctx, cam, ax + 0.12, headY + 0.22, az + 0.38, 0.13, 0.13, 0.05, "#FDE047");
          drawBox(ctx, cam, ax, headY + 0.11, az + 0.36, 0.1, 0.09, 0.09, "#F59E0B");
        } else if (sp === "robot") {
          // Glowing LED eye bar + pulsing antenna
          drawBox(ctx, cam, ax, headY + 0.22, az + 0.38, 0.38, 0.11, 0.06, isActiveWork ? screenAccent : "#38BDF8");
          drawBox(ctx, cam, ax, headY + 0.44, az + 0.62, 0.08, 0.2, 0.08, "#64748B");
          drawBox(ctx, cam, ax, headY + 0.64, az + 0.62, 0.16, 0.14, 0.16, isActiveWork ? screenAccent : "#99F6E4");
        } else if (sp === "wizard") {
          // Stepped pointy wizard hat with golden band!
          drawBox(ctx, cam, ax, headY + 0.38, az + 0.62, 0.68, 0.08, 0.66, "#312E81", outline);
          drawBox(ctx, cam, ax, headY + 0.46, az + 0.62, 0.44, 0.1, 0.44, "#FACC15");
          drawBox(ctx, cam, ax, headY + 0.56, az + 0.62, 0.36, 0.24, 0.36, "#4F46E5", outline);
          drawBox(ctx, cam, ax, headY + 0.8, az + 0.64, 0.2, 0.2, 0.2, "#6366F1", outline);
        } else {
          // Diverse human hairstyles!
          drawBox(ctx, cam, ax, headY + 0.36, az + 0.62, 0.52, 0.14, 0.5, persona.hair, outline);
          if (persona.hairStyle === "ponytail") {
            drawBox(ctx, cam, ax, headY + 0.08, az + 0.9, 0.22, 0.38, 0.18, persona.hair, outline);
          } else if (persona.hairStyle === "bob") {
            drawBox(ctx, cam, ax - 0.26, headY + 0.08, az + 0.64, 0.1, 0.32, 0.44, persona.hair, outline);
            drawBox(ctx, cam, ax + 0.26, headY + 0.08, az + 0.64, 0.1, 0.32, 0.44, persona.hair, outline);
          } else if (persona.hairStyle === "afro") {
            drawBox(ctx, cam, ax, headY + 0.36, az + 0.64, 0.66, 0.3, 0.64, persona.hair, outline);
          } else if (persona.hairStyle === "bun") {
            drawBox(ctx, cam, ax, headY + 0.5, az + 0.72, 0.22, 0.18, 0.22, persona.hair, outline);
          } else if (persona.hairStyle === "curly") {
            drawBox(ctx, cam, ax, headY + 0.42, az + 0.62, 0.58, 0.2, 0.56, persona.hair, outline);
          }
          if (persona.glasses) {
            drawBox(ctx, cam, ax, headY + 0.22, az + 0.38, 0.38, 0.08, 0.06, "#1E293B");
          }
          // Harness signature accessory on human teammates
          if (av.accessory === "antenna") {
            drawBox(ctx, cam, ax, headY + 0.52, az + 0.62, 0.08, 0.2, 0.08, "#38BDF8");
            drawBox(ctx, cam, ax, headY + 0.72, az + 0.62, 0.14, 0.12, 0.14, isActiveWork ? screenAccent : "#E0F2FE");
          } else if (av.accessory === "headphones") {
            drawBox(ctx, cam, ax - 0.28, headY + 0.14, az + 0.62, 0.08, 0.2, 0.18, av.accent);
            drawBox(ctx, cam, ax + 0.28, headY + 0.14, az + 0.62, 0.08, 0.2, 0.18, av.accent);
          } else if (av.accessory === "visor" && !persona.glasses) {
            drawBox(ctx, cam, ax, headY + 0.26, az + 0.4, 0.52, 0.1, 0.12, av.accent);
          }
        }
      }

      // Chair backrest stays anchored at the desk (skip during factory-walker overlay pass)
      if (phase === "office" && (sp !== "ghost" || walking)) {
        drawBox(ctx, cam, dx, floorY + 0.54, dz + 0.9, 0.58, 0.56, 0.1, chair, outline);
      }

      // Interactive rising pixel emote when petted/waved at!
      if (reacting) {
        const rise = emoteAge * 0.8;
        const ePt = isoProject(ax + 0.32, floorY + 2.1 + rise, az + 0.35, cam);
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - emoteAge / 1.8);
        ctx.font = `700 ${Math.max(12, Math.round(cam.scale * 0.52))}px sans-serif`;
        ctx.fillStyle = "#F43F5E";
        ctx.fillText(persona.emote, ePt.x, ePt.y);
        ctx.restore();
      }

      // Golden floating ⭐ Star right above the head of a resting Done worker!
      if (isRestingDone && !walking) {
        const starY = floorY + 2.26 + Math.sin(p * 2.6) * 0.08;
        const sPt = isoProject(ax, starY, az + 0.42, cam);
        ctx.save();
        ctx.font = `700 ${Math.max(13, Math.min(20, Math.round(cam.scale * 0.62)))}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        // Soft golden glow behind the star
        ctx.fillStyle = "rgba(250, 204, 21, 0.28)";
        ctx.beginPath();
        ctx.arc(sPt.x, sPt.y, Math.max(9, cam.scale * 0.42), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FACC15";
        ctx.fillText("⭐", sPt.x, sPt.y + 1);
        ctx.restore();
      }

      // Floating live notification / dominant screenshot picture / walking / action bubble (clickable!)
      const notif = desk.notification;
      const isNewScreen = notif?.kind === "screens";
      const screenIdForBubble = isNewScreen
        ? (notif?.screenId || desk.cardScreenId || null)
        : (!notif && !walking && !isRestingDone && desk.cardScreenId ? desk.cardScreenId : null);
      const bubbleAccent = notif ? notif.color : walking ? "#38BDF8" : screenIdForBubble ? "#06B6D4" : screenAccent;
      const showBubble = !isRestingDone && (walking || Boolean(notif) || Boolean(screenIdForBubble) || (kind !== "idle" && kind !== "empty"));
      if (showBubble) {
        const pulseY = floorY + 2.24 + walkBounce + Math.sin(p * (notif?.kind === "approval" || kind === "waiting" || kind === "limit" ? 6 : 3.5)) * 0.1;
        const bPt = isoProject(ax, pulseY, az + 0.35, cam);
        if (detailed && screenIdForBubble) {
          // Dominant Polaroid-style floating screenshot frame right above the character's head!
          const img = this.getScreenImage(screenIdForBubble);
          const scaleMul = isNewScreen ? 3.25 : 2.15;
          const imgW = Math.max(isNewScreen ? 64 : 46, Math.min(isNewScreen ? 104 : 68, Math.round(cam.scale * scaleMul)));
          const imgH = Math.round(imgW * 0.62);
          const pad = 4;
          const headerH = isNewScreen ? 14 : 0;
          const fw = imgW + pad * 2;
          const fh = imgH + pad * 2 + headerH;
          const fx = Math.max(8, Math.min(this.viewW - fw - 8, Math.round(bPt.x - fw / 2)));
          const fy = Math.max(8, Math.min(this.viewH - fh - 14, Math.round(bPt.y - fh - 4)));
          bubbleTopScreenY = fy;

          ctx.save();
          // Subtle drop shadow so the screenshot pops right above the character's head
          ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
          ctx.fillRect(fx + 2, fy + 3, fw, fh);

          // Crisp photo frame + glowing cyan border
          ctx.fillStyle = this.dark ? "#0F172A" : "#FFFFFF";
          ctx.strokeStyle = isNewScreen ? "#06B6D4" : (this.dark ? "#38BDF8" : "#0284C7");
          ctx.lineWidth = isNewScreen || isHovered ? 2.4 : 1.5;
          ctx.fillRect(fx, fy, fw, fh);
          ctx.strokeRect(fx, fy, fw, fh);

          // Pointer tail aimed straight down at the worker's head
          ctx.beginPath();
          ctx.moveTo(bPt.x - 5, fy + fh);
          ctx.lineTo(bPt.x + 5, fy + fh);
          ctx.lineTo(bPt.x, fy + fh + 6);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // "🖼 NEW SHOT" header strip when unread/new screenshot arrives
          if (isNewScreen) {
            ctx.fillStyle = "#06B6D4";
            ctx.fillRect(fx + 1, fy + 1, fw - 2, headerH);
            ctx.fillStyle = "#FFFFFF";
            ctx.font = "700 9px monospace";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText("🖼 NEW SHOT", fx + fw / 2, fy + headerH / 2 + 1);
          }

          // Render actual screenshot thumbnail inside the frame (cover-cropped cleanly)
          const ix = fx + pad;
          const iy = fy + headerH + pad;
          if (img) {
            const prevSmooth = ctx.imageSmoothingEnabled;
            ctx.imageSmoothingEnabled = true;
            const srcRatio = img.naturalWidth / img.naturalHeight;
            const dstRatio = imgW / imgH;
            let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
            if (srcRatio > dstRatio) {
              sw = img.naturalHeight * dstRatio;
              sx = (img.naturalWidth - sw) / 2;
            } else {
              sh = img.naturalWidth / dstRatio;
              sy = (img.naturalHeight - sh) / 2;
            }
            ctx.drawImage(img, sx, sy, sw, sh, ix, iy, imgW, imgH);
            ctx.imageSmoothingEnabled = prevSmooth;
          } else {
            ctx.fillStyle = this.dark ? "#1E293B" : "#E2E8F0";
            ctx.fillRect(ix, iy, imgW, imgH);
            ctx.fillStyle = "#06B6D4";
            ctx.font = "700 10px monospace";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText("🖼 …", ix + imgW / 2, iy + imgH / 2);
          }
          ctx.restore();

          this.bubbleHits.push({ desk, floor, x: fx - 3, y: fy - 3, w: fw + 6, h: fh + 10 });
        } else if (detailed) {
          const dots = !notif && (walking || isTyping || isThinking) ? ".".repeat((Math.floor(p * 3) % 3) + 1) : "";
          const label = notif ? notif.badge : walking ? `${pos?.walkLabel || "🚶 Moving"}${dots}` : `${act.badge}${dots}`;
          ctx.save();
          const fontSize = Math.max(9, Math.min(12, Math.round(cam.scale * 0.38)));
          ctx.font = `600 ${fontSize}px monospace`;
          const padX = 7;
          const tw = ctx.measureText(label).width + padX * 2 + 8;
          const bh = fontSize + 8;
          const bx = Math.max(8, Math.min(this.viewW - tw - 8, Math.round(bPt.x - tw / 2)));
          const by = Math.max(8, Math.min(this.viewH - bh - 12, Math.round(bPt.y - bh)));
          bubbleTopScreenY = by;

          // Crisp retro speech pill with colored accent border & pointer triangle
          ctx.fillStyle = this.dark ? "rgba(18, 22, 30, 0.95)" : "rgba(255, 253, 250, 0.97)";
          ctx.strokeStyle = bubbleAccent;
          ctx.lineWidth = isHovered ? 2 : 1.5;
          ctx.fillRect(bx, by, tw, bh);
          ctx.strokeRect(bx, by, tw, bh);

          // Downward pointer notch
          ctx.beginPath();
          ctx.moveTo(bPt.x - 4, by + bh);
          ctx.lineTo(bPt.x + 4, by + bh);
          ctx.lineTo(bPt.x, by + bh + 5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Live colored status pip + notification/action label
          ctx.fillStyle = bubbleAccent;
          ctx.fillRect(bx + 5, by + Math.round(bh / 2) - 3, 5, 6);
          ctx.fillStyle = this.dark ? "#F1F5F9" : "#1F2328";
          ctx.textBaseline = "middle";
          ctx.fillText(label, bx + 14, by + bh / 2 + 0.5);
          ctx.restore();

          this.bubbleHits.push({ desk, floor, x: bx - 3, y: by - 3, w: tw + 6, h: bh + 9 });
        } else {
          const r = Math.max(5, cam.scale * 0.28);
          fillPoly(
            ctx,
            [
              { x: bPt.x, y: bPt.y - r },
              { x: bPt.x + r, y: bPt.y },
              { x: bPt.x, y: bPt.y + r },
              { x: bPt.x - r, y: bPt.y },
            ],
            bubbleAccent,
            "#FFFFFF",
          );
          if (notif?.kind === "approval" || kind === "waiting" || kind === "limit") {
            ctx.fillStyle = "#FFFFFF";
            ctx.font = `bold ${Math.max(8, Math.round(r * 1.25))}px monospace`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText("!", bPt.x, bPt.y + 0.5);
            ctx.textAlign = "left";
          }
        }
      } else if (detailed && desk.quietSecs >= 15) {
        // Gentle floating "z" only when truly idle so idle vs. working is unmistakable
        const zPt = isoProject(dx + 0.25, floorY + 2.08 + Math.sin(p * 1.6) * 0.08, dz + 0.4, cam);
        ctx.save();
        ctx.font = `600 ${Math.max(9, Math.round(cam.scale * 0.34))}px monospace`;
        ctx.fillStyle = this.dark ? "rgba(148,163,184,0.65)" : "rgba(100,116,139,0.7)";
        ctx.fillText("z", zPt.x, zPt.y);
        ctx.restore();
      }
    } else if (phase === "office") {
      // Empty reserved desk: backrest visible
      drawBox(ctx, cam, dx, floorY + 0.54, dz + 0.9, 0.58, 0.56, 0.1, chair, outline);
    }

    // Persistent ticket ID nameplate + pulsing marker on the currently selected desk!
    if (phase === "office" && isSelected) {
      const tagPt = isoProject(dx, floorY + 0.06, dz + 1.18, cam);
      const label = `▶ ${desk.taskId}`;
      ctx.save();
      const fs = Math.max(9, Math.min(12, Math.round(cam.scale * 0.38)));
      ctx.font = `700 ${fs}px monospace`;
      const tw = ctx.measureText(label).width + 12;
      const bh = fs + 7;
      ctx.fillStyle = "#EA6A35";
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 1.5;
      ctx.fillRect(Math.round(tagPt.x - tw / 2), Math.round(tagPt.y - bh / 2), tw, bh);
      ctx.strokeRect(Math.round(tagPt.x - tw / 2), Math.round(tagPt.y - bh / 2), tw, bh);
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, tagPt.x, tagPt.y + 0.5);

      // Subtle pulsing downward arrow cleanly above any screenshot/speech bubble (never overlapping thumbnails!)
      const rawArrow = isoProject(dx, floorY + 2.72 + Math.sin(t * 6) * 0.12, dz + 0.55, cam);
      const arrowY = bubbleTopScreenY !== null
        ? Math.max(12, Math.min(rawArrow.y, bubbleTopScreenY - 6 + Math.sin(t * 6) * 2.5))
        : rawArrow.y;
      ctx.fillStyle = "#EA6A35";
      ctx.beginPath();
      ctx.moveTo(rawArrow.x - 6, arrowY - 7);
      ctx.lineTo(rawArrow.x + 6, arrowY - 7);
      ctx.lineTo(rawArrow.x, arrowY + 1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private isCameraMoving(): boolean {
    return (
      Math.abs(this.targetCam.originX - this.cam.originX) > 0.25 ||
      Math.abs(this.targetCam.originY - this.cam.originY) > 0.25 ||
      Math.abs(this.targetCam.scale - this.cam.scale) > 0.03
    );
  }

  private render() {
    const w = this.viewW;
    const h = this.viewH;
    if (w <= 0 || h <= 0) return;

    // Smooth camera lerp with clean settle snap
    if (this.isCameraMoving()) {
      this.cam.originX += (this.targetCam.originX - this.cam.originX) * 0.28;
      this.cam.originY += (this.targetCam.originY - this.cam.originY) * 0.28;
      this.cam.scale += (this.targetCam.scale - this.cam.scale) * 0.28;
    } else {
      this.cam.originX = this.targetCam.originX;
      this.cam.originY = this.targetCam.originY;
      this.cam.scale = this.targetCam.scale;
    }

    const phaseInfo = this.dayPhase ? DAY_PHASE_INFO[this.dayPhase] : null;
    this.ctx.fillStyle = phaseInfo ? phaseInfo.skyBg : (this.dark ? "#11141B" : "#EFECE5");
    this.ctx.fillRect(0, 0, w, h);
    if (phaseInfo?.stars) {
      this.ctx.save();
      for (let i = 0; i < 28; i++) {
        const sx = ((i * 197 + 41) % 997) / 997 * w;
        const sy = ((i * 313 + 73) % 991) / 991 * (h * 0.55);
        const alpha = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(this.animTime * 1.8 + i * 1.3));
        this.ctx.fillStyle = `rgba(226, 232, 240, ${alpha.toFixed(2)})`;
        this.ctx.fillRect(Math.round(sx), Math.round(sy), i % 3 === 0 ? 3 : 2, i % 3 === 0 ? 3 : 2);
      }
      this.ctx.restore();
    }
    this.bubbleHits = [];
    this.crateHits = [];
    this.beltHits = [];
    this.basementHits = [];
    this.deferredFactoryWalkers = [];

    // Draw floors bottom-to-top (each floor has its Office + Factory wing seamlessly on the SAME floor!)
    const towerFactoryNodes: TowerFactoryNode[] = [];
    for (const floor of this.visibleFloors) {
      const floorFactory = this.factoryFloors[floor.projectId];
      const topPt = isoProject(-floor.width / 2, floor.y + FLOOR_HEIGHT, -floor.depth / 2, this.cam);
      const farX = floorFactory ? this.factoryOffsetFor(floor, floorFactory) + floorFactory.width / 2 : floor.width / 2;
      const farD = floorFactory ? Math.max(floor.depth, floorFactory.depth) : floor.depth;
      const botPt = isoProject(farX, floor.y - 0.5, farD / 2, this.cam);
      if (this.mode === "tower" && (botPt.y < -120 || topPt.y > h + 120)) continue;
      this.deferredFactoryWalkers = [];
      // The basement sits under the office slab, so it is drawn first (single-floor view only).
      if (this.mode !== "tower") this.drawBasement(floor, this.animTime);
      this.drawFloor(floor, this.animTime);

      if (floorFactory) {
        const joinDepth = this.drawFactoryCorridor(floor, floorFactory);
        const offsetX = this.factoryOffsetFor(floor, floorFactory);
        renderFactoryZone({
          ctx: this.ctx,
          cam: this.cam,
          projectId: floor.projectId,
          factory: floorFactory,
          offsetX,
          floorY: floor.y,
          t: this.animTime,
          dark: this.dark,
          hoveredCrateId: this.hoveredCrateId,
          hoveredTaskId: this.hoveredCrateTaskId || this.hoveredDeskId,
          selectedTaskId: this.selectedDeskId,
          showAllLinks: this.showAllLinks,
          desks: floor.desks,
          officeRightX: floor.width / 2,
          crateHits: this.crateHits,
          beltHits: this.beltHits,
          compact: this.mode === "tower",
          joinDepth,
        });
        if (this.mode === "tower") {
          towerFactoryNodes.push({ projectId: floor.projectId, floorY: floor.y, offsetX, factory: floorFactory });
        } else {
          this.drawColumnAgents(floor, floorFactory, offsetX, this.animTime);
        }
      }

      // Draw workers currently walking in the Factory wing RIGHT ON TOP OF the Factory floor & belts!
      const detailed = this.cam.scale >= 14;
      for (const fw of this.deferredFactoryWalkers) {
        this.drawDesk(fw.desk, fw.floor, fw.floor.y, this.animTime, detailed, "factory-walker");
      }
      if (this.mode !== "tower") this.drawOutside(floor, this.animTime);
    }

    // In HQ Building mode, animate cloud-to-cloud sky lanes connecting stacked floors' clouds!
    if (this.mode === "tower" && towerFactoryNodes.length >= 2) {
      renderInterFloorCloudFlows(this.ctx, this.cam, towerFactoryNodes, this.animTime, this.dark);
    }
    this.dirty = false;
  }

  /**
   * A window set in the back (-Z) or left (-X) wall: sky in the colour of the time of day, a strip of
   * street skyline whose windows light up after dark, a frame and a centre bar. `at` is the centre
   * along the wall and `span` its width.
   */
  private drawWindow(wall: "back" | "left", at: number, span: number, floor: OfficeFloor, t: number) {
    const { ctx, cam } = this;
    const y = floor.y;
    const hw = floor.width / 2;
    const hd = floor.depth / 2;
    const phase = this.dayPhase ?? (this.dark ? "night" : "day");
    const sky: Record<DayPhase, string> = { dawn: "#F9C9A9", morning: "#BAE6FD", day: "#A5D8FF", golden: "#FCC98A", dusk: "#6B5CA5", night: "#101A33" };
    const city: Record<DayPhase, string> = { dawn: "#9C8AA5", morning: "#7C93AE", day: "#7891AC", golden: "#A0796A", dusk: "#3B3466", night: "#1E2742" };
    const lit = phase === "dusk" || phase === "night";
    const frame = this.dark ? "#4B5568" : "#B8AC96";
    const sill = 0.85;
    const paneH = 1.15;
    // Place a box along the wall: `u` runs along it, `h` up from the floor, `out` how far it stands off the wall.
    const put = (u: number, h: number, w: number, hgt: number, out: number, color: string, stroke?: string) => {
      if (wall === "back") drawBox(ctx, cam, at + u, y + h, -hd + 0.27 + out / 2, w, hgt, out, color, stroke);
      else drawBox(ctx, cam, -hw + 0.27 + out / 2, y + h, at + u, out, hgt, w, color, stroke);
    };
    put(0, sill - 0.08, span + 0.16, paneH + 0.16, 0.03, frame);
    put(0, sill, span, paneH, 0.035, sky[phase]);
    // Street skyline: a row of buildings of varying height, seeded by the floor so it stays put.
    const seed = hashPhase(`${floor.projectId}:${wall}`);
    const n = Math.max(3, Math.round(span / 0.45));
    const bw = span / n;
    for (let i = 0; i < n; i++) {
      const bh = 0.18 + ((Math.sin(seed * 7.1 + i * 2.3) + 1) / 2) * 0.42;
      const u = -span / 2 + bw * (i + 0.5);
      put(u, sill, bw * 0.86, bh, 0.04, city[phase]);
      if (lit && bh > 0.3 && Math.sin(seed + i * 1.7 + Math.floor(t / 4)) > -0.2) {
        put(u, sill + bh * 0.55, bw * 0.22, 0.06, 0.045, "#FDE68A");
      }
    }
    // Sun or moon in the corner of the first pane.
    if (phase !== "day") put(span * 0.3, sill + paneH * 0.72, 0.13, 0.13, 0.042, lit ? "#E2E8F0" : "#FDE047");
    // Frame bars: centre mullion and sill.
    put(0, sill, 0.06, paneH, 0.05, frame);
    put(0, sill - 0.08, span + 0.2, 0.06, 0.12, frame, this.dark ? "rgba(0,0,0,0.35)" : "rgba(31,35,40,0.16)");
  }

  /**
   * Elevator doors in the left wall behind the entrance. In the building view also the shaft outside
   * the wall and the car, which rides between floors when a ticket moves to another board.
   */
  private drawElevator(floor: OfficeFloor) {
    const { ctx, cam } = this;
    const y = floor.y;
    const hw = floor.width / 2;
    const door = elevatorDoor(floor.width, floor.depth);
    const outline = this.dark ? "rgba(0,0,0,0.4)" : "rgba(31,35,40,0.2)";
    const steel = this.dark ? "#64748B" : "#A8B3C2";
    const now = performance.now() / 1000;
    this.rides = this.rides.filter(r => now < r.start + r.secs + 0.5);
    const ride = this.rides.find(r => now >= r.start && now <= r.start + r.secs + 0.5);
    const lowest = Math.min(...this.visibleFloors.map(f => f.y));
    const carY = ride ? carHeight(ride.fromY, ride.toY, now - ride.start, ride.secs) : lowest;
    if (this.mode === "tower") {
      drawBox(ctx, cam, -hw - 0.45, y - 0.36, door.z, 0.7, FLOOR_HEIGHT, 1.2, this.dark ? "rgba(51,65,85,0.55)" : "rgba(203,213,225,0.6)", outline);
      if (carY >= y - 0.36 && carY < y - 0.36 + FLOOR_HEIGHT) {
        drawBox(ctx, cam, -hw - 0.45, carY, door.z, 0.6, 1.6, 1.0, this.dark ? "#CBD5E1" : "#F1F5F9", outline);
      }
    }
    const here = Math.abs(carY - y) < 0.3;
    drawBox(ctx, cam, -hw + 0.28, y, door.z, 0.04, 1.85, 1.25, steel, outline);
    const open = here && Boolean(ride);
    const gap = open ? 0.28 : 0.01;
    for (const side of [-1, 1]) drawBox(ctx, cam, -hw + 0.31, y, door.z + side * (0.27 + gap / 2), 0.03, 1.7, 0.52 - gap / 2, this.dark ? "#94A3B8" : "#CBD5E1", outline);
    drawBox(ctx, cam, -hw + 0.31, y + 1.9, door.z, 0.03, 0.12, 0.3, here ? "#22C55E" : "#F59E0B");
  }

  /** Furniture of the chill & game room: rug, low partition, arcade machines, party table, sofa, pet bed, sign. */
  private drawChillRoom(room: ChillRoomLayout, floor: OfficeFloor, t: number) {
    const { ctx, cam } = this;
    const y = floor.y;
    const outline = this.dark ? "rgba(0,0,0,0.38)" : "rgba(31,35,40,0.18)";
    const width = room.x1 - room.x0;
    const depth = room.z1 - room.z0;
    const cx = (room.x0 + room.x1) / 2;
    // Rug and a low glass partition between the desks and the room (open at the corridor end).
    drawBox(ctx, cam, cx, y + 0.005, room.zMid + 0.1, width - 0.2, 0.02, depth - 0.5, this.dark ? "#2E2A4A" : "#EDE4F7");
    drawBox(ctx, cam, cx + 0.6, y, room.z0, width - 1.2, 0.55, 0.08, this.dark ? "rgba(148,163,184,0.35)" : "rgba(148,163,184,0.45)", outline);
    // Arcade machines with blinking screens.
    room.arcades.forEach((a, i) => {
      drawBox(ctx, cam, a.x, y, a.z, 0.62, 1.38, 0.6, i === 0 ? "#1E1B4B" : "#4C1D95", outline);
      const blink = Math.floor(t * 2 + i) % 2 === 0;
      drawBox(ctx, cam, a.x, y + 0.76, a.z + 0.31, 0.5, 0.42, 0.04, blink ? "#22D3EE" : "#F472B6");
      drawBox(ctx, cam, a.x, y + 0.58, a.z + 0.34, 0.5, 0.08, 0.14, "#F59E0B");
    });
    // Party table with a cake and a balloon on a string.
    drawBox(ctx, cam, room.table.x, y, room.table.z, 0.1, 0.62, 0.1, "#64748B");
    drawBox(ctx, cam, room.table.x, y + 0.62, room.table.z, 0.9, 0.08, 0.9, this.dark ? "#7C5A3E" : "#D6B48C", outline);
    drawBox(ctx, cam, room.table.x, y + 0.7, room.table.z, 0.34, 0.16, 0.34, "#FDF2F8", outline);
    drawBox(ctx, cam, room.table.x, y + 0.86, room.table.z, 0.04, 0.1, 0.04, "#FACC15");
    const sway = Math.sin(t * 1.4) * 0.06;
    drawBox(ctx, cam, room.table.x + 0.42 + sway, y + 1.6, room.table.z - 0.3, 0.24, 0.3, 0.24, "#EF4444");
    drawBox(ctx, cam, room.table.x + 0.42, y + 0.7, room.table.z - 0.3, 0.015, 0.9, 0.015, "#94A3B8");
    // Sofa: seat, back and arms.
    const sofaCol = this.dark ? "#3B4A6B" : "#7C9CC9";
    drawBox(ctx, cam, room.sofa.x, y, room.sofa.z - 0.2, room.sofa.width, 0.36, 0.6, sofaCol, outline);
    drawBox(ctx, cam, room.sofa.x, y + 0.36, room.sofa.z + 0.05, room.sofa.width, 0.45, 0.16, sofaCol, outline);
    for (const s of [-1, 1]) drawBox(ctx, cam, room.sofa.x + s * (room.sofa.width / 2 + 0.06), y, room.sofa.z - 0.2, 0.14, 0.52, 0.6, sofaCol, outline);
    // Pet bed (officePets.ts sends Byte and Pixel here at night).
    const bed = this.petRoom(floor).bed;
    drawBox(ctx, cam, bed.x, y, bed.z, 1.05, 0.1, 0.7, "#92400E", outline);
    drawBox(ctx, cam, bed.x, y + 0.1, bed.z, 0.9, 0.06, 0.55, this.dark ? "#475569" : "#FCA5A5");
    // Sign.
    const signPt = isoProject(cx + 0.6, y + 0.85, room.z0, cam);
    ctx.save();
    ctx.font = `700 ${Math.max(9, Math.min(12, Math.round(cam.scale * 0.38)))}px monospace`;
    ctx.textAlign = "center";
    ctx.fillStyle = this.dark ? "#C4B5FD" : "#6D28D9";
    ctx.fillText("🛋 CHILL & GAMES", signPt.x, signPt.y);
    ctx.restore();
  }

  /** One object per ticket on each visible floor, desks and belt boxes together (ticketObjects.ts). */
  private giveObjects() {
    const groups = this.visibleFloors.map(f => [
      ...f.desks.map(d => d.taskId),
      ...(this.factoryFloors[f.projectId]?.crates || []).map(c => c.taskId),
    ].filter(Boolean));
    giveTicketObjects(groups, typeof localStorage === "undefined" ? undefined : localStorage);
  }

  private petRoom(floor: OfficeFloor): PetRoom {
    const room = petRoomFor(floor.width, floor.depth, this.dayPhase === "night");
    if (this.mode === "tower") return room;
    const park = this.outsideFor(floor).lots.find(l => l.kind === "park");
    return park ? { ...room, park: { x0: park.x0, x1: park.x1, z0: park.z0, z1: park.z1 } } : room;
  }

  /** The street and lots to the right of a floor (past its factory wing, if any). */
  private outsideFor(floor: OfficeFloor): OutsideLayout {
    const fac = this.factoryFloors[floor.projectId];
    const rightX = fac ? this.factoryOffsetFor(floor, fac) + fac.width / 2 : floor.width / 2;
    return outsideLayout(rightX, Math.max(floor.depth, fac ? fac.depth : 0), 4.8);
  }

  /** What the pets know about each desk on a floor. */
  private petDesks(floor: OfficeFloor): PetDesk[] {
    return floor.desks.map(d => {
      const k = d.activity.kind;
      return {
        taskId: d.taskId,
        title: d.title,
        x: d.x,
        z: d.z,
        occupied: d.occupied,
        needsYou: k === "waiting" || k === "limit" || d.notification?.kind === "approval",
        busy: !["idle", "empty", "waiting", "limit", "plan"].includes(k),
        quietSecs: d.quietSecs,
      };
    });
  }

  private stepPets(dt: number) {
    for (const fl of this.visibleFloors) {
      const list = this.pets.get(fl.projectId);
      if (!list) continue;
      const room = this.petRoom(fl);
      const desks = this.petDesks(fl);
      this.pets.set(fl.projectId, list.map(p => stepPet(p, dt, desks, room)));
    }
  }

  /** A small voxel dog or cat; `t` drives the wagging tail and walking bob. */
  private drawPet(pet: Pet, y: number, t: number) {
    const { ctx, cam } = this;
    const outline = this.dark ? "rgba(0,0,0,0.4)" : "rgba(31,35,40,0.22)";
    const dog = pet.kind === "dog";
    const fur = dog ? "#B7793F" : "#F59E0B";
    const dark = dog ? "#7C4A1E" : "#B45309";
    const resting = !pet.walking && (pet.activity === "sleep" || pet.activity === "nap" || pet.activity === "window");
    const onDesk = !pet.walking && (pet.activity === "nap" || pet.activity === "keyboard");
    const by = y + (onDesk ? 0.72 : 0) + (pet.walking ? Math.abs(Math.sin(t * 12)) * 0.05 : 0);
    const f = pet.facing;
    const len = dog ? 0.5 : 0.4;
    const bodyH = resting ? 0.14 : dog ? 0.2 : 0.16;
    const legH = resting ? 0 : 0.12;
    if (legH > 0) {
      const stride = pet.walking ? Math.sin(t * 14) * 0.05 : 0;
      for (const [lx, sgn] of [[len * 0.32, 1], [-len * 0.32, -1]] as const) {
        drawBox(ctx, cam, pet.x + lx + stride * sgn, by, pet.z - 0.06, 0.07, legH, 0.07, dark);
        drawBox(ctx, cam, pet.x + lx - stride * sgn, by, pet.z + 0.06, 0.07, legH, 0.07, dark);
      }
    }
    drawBox(ctx, cam, pet.x, by + legH, pet.z, len, bodyH, dog ? 0.22 : 0.18, fur, outline);
    // Head (lowered and tucked in when sleeping)
    const hx = pet.x + f * (len / 2 + 0.06);
    const hy = by + legH + (resting ? 0.02 : bodyH * 0.6);
    drawBox(ctx, cam, hx, hy, pet.z, 0.18, 0.17, 0.18, fur, outline);
    if (dog) {
      drawBox(ctx, cam, hx, hy + 0.11, pet.z - 0.07, 0.05, 0.1, 0.05, dark); // floppy ears
      drawBox(ctx, cam, hx, hy + 0.11, pet.z + 0.07, 0.05, 0.1, 0.05, dark);
      drawBox(ctx, cam, hx + f * 0.1, hy + 0.02, pet.z, 0.06, 0.07, 0.08, "#3F2A14"); // snout
    } else {
      drawBox(ctx, cam, hx, hy + 0.17, pet.z - 0.05, 0.05, 0.07, 0.04, dark); // pointy ears
      drawBox(ctx, cam, hx, hy + 0.17, pet.z + 0.05, 0.05, 0.07, 0.04, dark);
    }
    // Tail: the dog wags (fast when greeting or comforting), the cat's stands up and sways.
    const tx = pet.x - f * (len / 2 + 0.04);
    if (dog) {
      const happy = pet.activity === "greet" || pet.activity === "comfort" || pet.activity === "visit";
      const wag = resting ? 0 : Math.sin(t * (happy ? 22 : 8)) * 0.07;
      drawBox(ctx, cam, tx, by + legH + bodyH * 0.7, pet.z + wag, 0.07, 0.07, 0.16, dark);
    } else {
      const sway = resting ? 0 : Math.sin(t * 2.5) * 0.04;
      drawBox(ctx, cam, tx, by + legH + bodyH * 0.6, pet.z + sway, 0.05, resting ? 0.05 : 0.26, 0.05, dark);
    }
    // A small sign of what it is up to.
    const icon = pet.activity === "sleep" || pet.activity === "nap" ? "💤"
      : pet.activity === "comfort" ? "❤"
      : pet.activity === "greet" ? "👋"
      : pet.activity === "kitchen" ? "🦴"
      : pet.activity === "keyboard" ? "⌨"
      : pet.activity === "window" ? "☀"
      : "";
    if (icon && !pet.walking) {
      const pt = isoProject(pet.x, by + 0.62 + Math.sin(t * 2) * 0.04, pet.z, cam);
      ctx.save();
      ctx.font = `${Math.max(9, Math.round(cam.scale * 0.32))}px sans-serif`;
      ctx.textAlign = "center";
      ctx.globalAlpha = 0.9;
      ctx.fillText(icon, pt.x, pt.y);
      ctx.restore();
    }
  }

  /** Advances workers along meaningful multi-stop routes (arriving, leaving, or carrying boxes to/across Factory lines). */
  private stepAgents(dt: number) {
    if (!this.hasWalkingAgents) return;
    const speed = 3.4; // world units per second
    const maxStep = speed * dt;
    let stillWalking = false;

    for (const fl of this.visibleFloors) {
      for (const d of fl.desks) {
        if (!d.occupied) continue;
        const pos = this.agentPos.get(`${fl.projectId}:${d.taskId}`);
        if (!pos || !pos.walking) continue;
        const target = pos.waypoints[0];
        if (!target) {
          pos.x = d.x;
          pos.z = d.z;
          pos.walking = false;
          pos.carrying = null;
          pos.walkLabel = "";
          continue;
        }
        pos.carrying = target.carrying;
        pos.walkLabel = target.label;
        if (target.waitSecs && target.waitSecs > 0) {
          target.waitSecs -= dt;
          pos.x = target.x;
          pos.z = target.z;
          stillWalking = true;
          continue;
        }
        const dx = target.x - pos.x;
        const dz = target.z - pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= maxStep + 0.05) {
          pos.x = target.x;
          pos.z = target.z;
          pos.waypoints.shift();
          if (pos.waypoints.length === 0) {
            pos.walking = false;
            pos.carrying = null;
            pos.walkLabel = "";
          } else {
            pos.carrying = pos.waypoints[0].carrying;
            pos.walkLabel = pos.waypoints[0].label;
            stillWalking = true;
          }
        } else {
          pos.dirX = dx / dist;
          pos.dirZ = dz / dist;
          pos.x += pos.dirX * maxStep;
          pos.z += pos.dirZ * maxStep;
          stillWalking = true;
        }
      }
    }

    // Advance workers strolling to the Kitchen/Arcade Lounge or Exit doorway, let them linger, then retire cleanly.
    if (this.leavingAgents.length > 0) {
      const remaining = [];
      for (const l of this.leavingAgents) {
        const dx = l.targetX - l.x;
        const dz = l.targetZ - l.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= maxStep + 0.08) {
          l.x = l.targetX;
          l.z = l.targetZ;
          l.dwellSecs -= dt;
          if (l.dwellSecs <= 0) continue; // break finished, retire cleanly (0 FPS!)
          l.alpha = Math.min(1, l.dwellSecs / 0.7);
          remaining.push(l);
          stillWalking = true;
          continue;
        }
        l.dirX = dx / dist;
        l.dirZ = dz / dist;
        l.x += l.dirX * maxStep;
        l.z += l.dirZ * maxStep;
        l.alpha = 1;
        remaining.push(l);
        stillWalking = true;
      }
      this.leavingAgents = remaining;
    }

    this.hasWalkingAgents = stillWalking;
  }

  private loop = (nowMs: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    if (document.hidden) return;

    const hasFactoryAnim = this.visibleFloors.some(f => Boolean(this.factoryFloors[f.projectId]));
    const moving = this.isCameraMoving() || this.emotes.size > 0 || this.hasWalkingAgents;
    if (this.dirty || moving) {
      // Full 60 FPS responsiveness while panning, zooming, hovering, or walking between desks
      const dt = Math.min(0.1, (nowMs - this.lastFrameMs) / 1000 || 0.016);
      this.lastFrameMs = nowMs;
      if (this.hasAnimatedAgents || hasFactoryAnim || this.hasWalkingAgents) this.animTime += dt;
      this.stepAgents(dt);
      this.stepPets(dt);
      this.render();
      return;
    }

    // Idle animation: ~15 FPS when animated agents, factory conveyors, or a selected spotlight is visible (0 FPS when empty!)
    const hasSelectionPulse = Boolean(this.selectedDeskId && this.visibleFloors.some(f => f.desks.some(d => d.taskId === this.selectedDeskId)));
    const hasPets = this.pets.size > 0 && this.cam.scale >= 14;
    if ((!this.hasAnimatedAgents && !hasSelectionPulse && !hasFactoryAnim && !hasPets) || nowMs - this.lastFrameMs < 65) return;
    const dt = Math.min(0.12, (nowMs - this.lastFrameMs) / 1000 || 0.065);
    this.lastFrameMs = nowMs;
    this.animTime += dt;
    this.stepPets(dt);
    this.render();
  };

  private reportCrateHover(info: HoverCrateInfo | null) {
    const nextId = info?.crate.id ?? null;
    if (nextId === null && this.lastReportedCrateId === null) return;
    this.lastReportedCrateId = nextId;
    this.callbacks.onHoverCrate?.(info);
  }

  private hitTestBelt(x: number, y: number): BeltHit | null {
    if (!this.callbacks.onClickBelt) return null;
    for (let i = this.beltHits.length - 1; i >= 0; i--) {
      if (pointInPolygon(x, y, this.beltHits[i].poly)) return this.beltHits[i];
    }
    return null;
  }

  private hitTestCrate(x: number, y: number): CrateHit | null {
    for (let i = this.crateHits.length - 1; i >= 0; i--) {
      const h = this.crateHits[i];
      if (h.labelRect) {
        const r = h.labelRect;
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return h;
      }
      if (Math.hypot(x - h.x, y - h.y) <= h.r) return h;
    }
    return null;
  }

  private reportHover(info: HoverDeskInfo | null) {
    const nextId = info?.desk.taskId ?? null;
    if (nextId === null && this.lastReportedDeskId === null) return;
    if (
      nextId !== null &&
      nextId === this.lastReportedDeskId &&
      Math.abs((info?.x ?? 0) - this.lastReportedX) < 6 &&
      Math.abs((info?.y ?? 0) - this.lastReportedY) < 6
    ) {
      return;
    }
    this.lastReportedDeskId = nextId;
    this.lastReportedX = info?.x ?? -1;
    this.lastReportedY = info?.y ?? -1;
    this.callbacks.onHoverDesk(info);
  }

  private localCoords(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onPointerDown = (e: PointerEvent) => {
    this.pointerDown = true;
    this.dragMoved = false;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.canvas.setPointerCapture?.(e.pointerId);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.pointerDown) {
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.targetCam.originX += dx;
      this.targetCam.originY += dy;
      this.cam.originX += dx;
      this.cam.originY += dy;
      this.hoveredDeskId = null;
      this.hoveredCrateId = null;
      this.hoveredCrateTaskId = null;
      this.reportHover(null);
      this.reportCrateHover(null);
      this.dirty = true;
      return;
    }

    const pt = this.localCoords(e);
    const crateHit = this.hitTestCrate(pt.x, pt.y);
    if (crateHit) {
      const ownerFactory = this.factoryFloors[crateHit.projectId];
      if (ownerFactory) {
        if (this.hoveredDeskId !== null) {
          this.hoveredDeskId = null;
          this.reportHover(null);
        }
        if (this.hoveredCrateId !== crateHit.crate.id) {
          this.hoveredCrateId = crateHit.crate.id;
          this.hoveredCrateTaskId = crateHit.crate.taskId;
          this.dirty = true;
        }
        this.canvas.style.cursor = "pointer";
        this.reportCrateHover({
          crate: crateHit.crate,
          siblings: ownerFactory.crates.filter(c => c.taskId === crateHit.crate.taskId),
          x: pt.x,
          y: pt.y,
        });
        return;
      }
    }
    if (this.hoveredCrateId !== null) {
      this.hoveredCrateId = null;
      this.hoveredCrateTaskId = null;
      this.dirty = true;
    }
    this.reportCrateHover(null);

    const bubbleHit = this.hitTestBubble(pt.x, pt.y);
    const deskHit = bubbleHit || hitTestDesks(pt.x, pt.y, this.visibleFloors, this.cam);
    if (deskHit) {
      if (this.hoveredDeskId !== deskHit.desk.taskId || this.hoveredFloorId !== deskHit.floor.projectId) {
        this.hoveredDeskId = deskHit.desk.taskId;
        this.hoveredFloorId = deskHit.floor.projectId;
        this.dirty = true;
      }
      this.canvas.style.cursor = "pointer";
      this.reportHover({
        desk: deskHit.desk,
        floorName: deskHit.floor.name,
        floorLabel: deskHit.floor.floorLabel,
        x: pt.x,
        y: pt.y,
      });
      return;
    }

    if (this.hoveredDeskId !== null) {
      this.hoveredDeskId = null;
      this.dirty = true;
    }
    this.reportHover(null);
    if (this.mode === "tower") {
      const floorHit = hitTestFloors(pt.x, pt.y, this.visibleFloors, this.cam);
      const nextFloorId = floorHit?.projectId || null;
      if (this.hoveredFloorId !== nextFloorId) {
        this.hoveredFloorId = nextFloorId;
        this.dirty = true;
      }
      this.canvas.style.cursor = floorHit ? "pointer" : "grab";
    } else {
      if (this.hoveredFloorId !== null) {
        this.hoveredFloorId = null;
        this.dirty = true;
      }
      this.canvas.style.cursor = this.hitTestBelt(pt.x, pt.y) || this.hitTestBasement(pt.x, pt.y) ? "pointer" : "grab";
    }
  };

  private hitTestBubble(x: number, y: number): { desk: OfficeDesk; floor: OfficeFloor } | null {
    for (let i = this.bubbleHits.length - 1; i >= 0; i--) {
      const b = this.bubbleHits[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return { desk: b.desk, floor: b.floor };
      }
    }
    return null;
  }

  private onPointerUp = (e: PointerEvent) => {
    const moved = this.dragMoved;
    this.pointerDown = false;
    if (moved) return;
    const pt = this.localCoords(e);
    const crateHit = this.hitTestCrate(pt.x, pt.y);
    if (crateHit) {
      this.callbacks.onClickCrate?.(crateHit.crate);
      return;
    }
    const bubbleHit = this.hitTestBubble(pt.x, pt.y);
    if (bubbleHit) {
      if (this.callbacks.onClickBubble) this.callbacks.onClickBubble(bubbleHit.desk);
      else this.callbacks.onClickDesk(bubbleHit.desk);
      return;
    }
    const deskHit = hitTestDesks(pt.x, pt.y, this.visibleFloors, this.cam);
    if (deskHit) {
      this.callbacks.onClickDesk(deskHit.desk);
      return;
    }
    const beltHit = this.mode !== "tower" ? this.hitTestBelt(pt.x, pt.y) : null;
    if (beltHit) {
      this.callbacks.onClickBelt?.(beltHit.projectId, beltHit.repo);
      return;
    }
    const basementHit = this.hitTestBasement(pt.x, pt.y);
    if (basementHit) {
      this.callbacks.onClickBasement?.(basementHit);
      return;
    }
    if (this.mode === "tower") {
      const floorHit = hitTestFloors(pt.x, pt.y, this.visibleFloors, this.cam);
      if (floorHit) this.callbacks.onClickFloor(floorHit.projectId);
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.9 : 1.11;
    this.targetCam.scale = Math.max(9, Math.min(60, this.targetCam.scale * factor));
    this.dirty = true;
  };

  private onContextMenu = (e: MouseEvent) => {
    const rect = this.canvas.getBoundingClientRect();
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const deskHit = hitTestDesks(pt.x, pt.y, this.visibleFloors, this.cam);
    if (deskHit && deskHit.desk.occupied) {
      e.preventDefault();
      this.triggerEmote(deskHit.desk.taskId);
    }
  };

  private bindEvents() {
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("contextmenu", this.onContextMenu);
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
    this.canvas.remove();
  }
}
