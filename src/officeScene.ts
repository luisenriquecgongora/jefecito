import {
  computeFitCamera,
  floorFootprintPoly,
  hitTestDesks,
  hitTestFloors,
  IsoCamera,
  isoProject,
} from "./officeIso";
import { FLOOR_HEIGHT, OfficeDesk, OfficeFloor, OfficeMode, stateColorHex } from "./officeState";
import type { ResolvedTheme } from "./theme";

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
  onClickFloor: (projectId: string) => void;
}

/** Minimal renderer contract (DIP) so OfficeView stays independent of the drawing backend. */
export interface OfficeRenderer {
  setTheme(theme: ResolvedTheme): void;
  resetCamera(floors: readonly OfficeFloor[], mode: OfficeMode, activeProjectId?: string): void;
  focusFloor(floorIndex: number): void;
  sync(floors: readonly OfficeFloor[], mode: OfficeMode, activeProjectId: string, resetView: boolean): void;
  dispose(): void;
}

const SHADE_CACHE = new Map<string, readonly [string, string, string]>();

function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `rgb(${r},${g},${b})`;
}

/** Cached [leftFace, rightFace, topFace] shaded colors — avoids per-frame hex parsing. */
function shadeTriplet(hex: string): readonly [string, string, string] {
  const cached = SHADE_CACHE.get(hex);
  if (cached) return cached;
  const triplet: readonly [string, string, string] = [
    shadeHex(hex, 0.84),
    shadeHex(hex, 0.68),
    shadeHex(hex, 1.06),
  ];
  SHADE_CACHE.set(hex, triplet);
  return triplet;
}

function hashPhase(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (Math.abs(h) % 628) / 100;
}

function fillPoly(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>, fill: string, stroke?: string) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/**
 * DRY isometric voxel cube primitive: draws the 3 visible faces (top, front-left, front-right)
 * for any axis-aligned box centered at (cx, cz) resting on elevation `y0` with size (sx, sy, sz).
 */
function drawBox(
  ctx: CanvasRenderingContext2D,
  cam: IsoCamera,
  cx: number,
  y0: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  baseHex: string,
  outline?: string,
) {
  const x0 = cx - sx / 2;
  const x1 = cx + sx / 2;
  const z0 = cz - sz / 2;
  const z1 = cz + sz / 2;
  const y1 = y0 + sy;

  const tBack = isoProject(x0, y1, z0, cam);
  const tRight = isoProject(x1, y1, z0, cam);
  const tFront = isoProject(x1, y1, z1, cam);
  const tLeft = isoProject(x0, y1, z1, cam);

  const bRight = isoProject(x1, y0, z0, cam);
  const bFront = isoProject(x1, y0, z1, cam);
  const bLeft = isoProject(x0, y0, z1, cam);

  const [leftCol, rightCol, topCol] = shadeTriplet(baseHex);
  // Left-front face (+Z facing)
  fillPoly(ctx, [tLeft, tFront, bFront, bLeft], leftCol, outline);
  // Right-front face (+X facing)
  fillPoly(ctx, [tFront, tRight, bRight, bFront], rightCol, outline);
  // Top face (+Y facing)
  fillPoly(ctx, [tBack, tRight, tFront, tLeft], topCol, outline);
}

/**
 * Ultra-lightweight 2.5D Isometric Pixel-Art Canvas controller (Option A).
 * Zero external dependencies, zero WebGL contexts, capped at 12 FPS, auto-pauses when
 * hidden, and cleanly supports both single-floor Board view and multi-floor HQ Building view.
 */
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

  private viewW = 800;
  private viewH = 560;
  private cam: IsoCamera = { originX: 400, originY: 280, scale: 26 };
  private targetCam: IsoCamera = { originX: 400, originY: 280, scale: 26 };
  private dirty = true;

  private hoveredDeskId: string | null = null;
  private hoveredFloorId: string | null = null;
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

  constructor(container: HTMLElement, callbacks: OfficeSceneCallbacks, theme: ResolvedTheme) {
    this.container = container;
    this.callbacks = callbacks;
    this.dark = theme === "dark";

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

  public setTheme(theme: ResolvedTheme) {
    this.dark = theme === "dark";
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
    this.targetCam = computeFitCamera(w, h, targetFloors);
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
    this.hasAnimatedAgents = this.visibleFloors.some(f => f.desks.some(d => d.occupied));
    this.dirty = true;

    if (resetView || modeChanged || projectChanged) {
      this.resetCamera(floors, mode, activeProjectId);
    }
  }

  private handleResize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.viewW = w;
    this.viewH = h;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    if (this.visibleFloors.length > 0) {
      this.targetCam = computeFitCamera(w, h, this.visibleFloors);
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

      // Left-wall coffee counter + brewer
      drawBox(ctx, cam, -hw + 0.65, y, -hd + 2.0, 0.65, 0.8, 1.5, trimColor, outline);
      drawBox(ctx, cam, -hw + 0.65, y + 0.8, -hd + 1.65, 0.38, 0.45, 0.42, "#334155", outline);
    }

    // Desks are pre-sorted back-to-front in sync()
    for (const desk of floor.desks) {
      this.drawDesk(desk, y, t, detailed);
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

  private drawDesk(desk: OfficeDesk, floorY: number, t: number, detailed: boolean) {
    const ctx = this.ctx;
    const cam = this.cam;
    const dx = desk.x;
    const dz = desk.z;
    const outline = this.dark ? "rgba(0,0,0,0.4)" : "rgba(31,35,40,0.22)";
    const isHovered = this.hoveredDeskId === desk.taskId;

    // Hover diamond ring under desk
    if (isHovered) {
      const poly = floorFootprintPoly(2.2, 2.1, floorY + 0.02, cam);
      const offset = isoProject(dx, floorY + 0.02, dz, cam);
      const origin = isoProject(0, floorY + 0.02, 0, cam);
      const shifted = poly.map(p => ({ x: p.x + (offset.x - origin.x), y: p.y + (offset.y - origin.y) }));
      fillPoly(ctx, shifted, "rgba(234, 106, 53, 0.18)", "#EA6A35");
    }

    const deskTop = this.dark ? "#6B523F" : "#C59B6D";
    const deskLeg = this.dark ? "#334155" : "#64748B";
    const chair = this.dark ? "#374151" : "#475569";

    // Desk legs + tabletop (legs skipped at very low zoom for crisp speed)
    if (detailed) {
      drawBox(ctx, cam, dx - 0.78, floorY, dz - 0.5, 0.1, 0.7, 0.1, deskLeg);
      drawBox(ctx, cam, dx + 0.78, floorY, dz - 0.5, 0.1, 0.7, 0.1, deskLeg);
      drawBox(ctx, cam, dx - 0.78, floorY, dz + 0.2, 0.1, 0.7, 0.1, deskLeg);
      drawBox(ctx, cam, dx + 0.78, floorY, dz + 0.2, 0.1, 0.7, 0.1, deskLeg);
    }
    drawBox(ctx, cam, dx, floorY + 0.7, dz - 0.15, 1.8, 0.12, 0.92, deskTop, outline);

    // Monitor + animated pixel code/terminal display
    if (detailed) drawBox(ctx, cam, dx, floorY + 0.82, dz - 0.42, 0.22, 0.18, 0.12, "#1E293B");
    drawBox(ctx, cam, dx, floorY + 0.98, dz - 0.42, 0.92, 0.56, 0.1, "#0F172A", outline);
    const act = desk.activity;
    const isActiveWork = desk.occupied && act.kind !== "idle" && act.kind !== "empty";
    const screenAccent = desk.occupied ? (act.color || stateColorHex(desk.state)) : "#1E293B";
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

    // Occupied desk: blocky animated pixel character
    if (desk.occupied) {
      const av = desk.avatar;
      const p = t + hashPhase(desk.taskId);
      const kind = act.kind;
      const isTyping = kind === "shell" || kind === "build" || kind === "test" || kind === "edit" || kind === "working";
      const isThinking = kind === "think" || kind === "search";
      const bob =
        kind === "waiting" ? Math.abs(Math.sin(p * 6)) * 0.15
          : isTyping ? Math.abs(Math.sin(p * 10)) * 0.055
            : isThinking ? Math.sin(p * 3.5) * 0.04
              : kind === "plan" ? 0.08
                : kind === "limit" ? -0.06
                  : Math.sin(p * 1.8) * 0.015;

      // Distinct expressive arm motions per live action
      const armL =
        kind === "waiting" ? 0.48 + Math.sin(p * 9) * 0.16
          : isTyping ? 0.14 + Math.sin(p * 14) * 0.11
            : isThinking ? 0.06
              : 0;
      const armR =
        kind === "waiting" ? 0.48 + Math.cos(p * 9) * 0.16
          : isTyping ? 0.14 + Math.cos(p * 14) * 0.11
            : isThinking ? 0.3 + Math.sin(p * 3) * 0.04
              : kind === "plan" ? 0.36
                : 0;
      const armReachZ = isTyping ? -0.14 : 0;
      const baseY = floorY + 0.54 + bob;

      // Legs + Torso + Accent chest band
      drawBox(ctx, cam, dx, floorY + 0.46, dz + 0.42, 0.48, 0.16, 0.36, "#1E293B");
      drawBox(ctx, cam, dx, baseY, dz + 0.62, 0.54, 0.58, 0.32, av.shirt, outline);
      drawBox(ctx, cam, dx, baseY + 0.22, dz + 0.61, 0.3, 0.12, 0.34, av.accent);

      // Left & right blocky arms (reaching toward keyboard when typing/running commands)
      drawBox(ctx, cam, dx - 0.36, baseY + 0.14 + armL, dz + 0.52 + armReachZ, 0.16, 0.38, 0.16, av.shirt, outline);
      drawBox(ctx, cam, dx + 0.36, baseY + 0.14 + armR, dz + 0.52 + armReachZ, 0.16, 0.38, 0.16, av.shirt, outline);

      // Plan-ready prop: worker holds up a bright pixel plan sheet
      if (kind === "plan") {
        drawBox(ctx, cam, dx + 0.46, baseY + 0.56, dz + 0.42, 0.34, 0.42, 0.05, "#F8FAFC", "#A855F7");
      }

      // Head + hair cap
      const headY = baseY + 0.58;
      drawBox(ctx, cam, dx, headY, dz + 0.62, 0.48, 0.44, 0.46, av.skin, outline);
      drawBox(ctx, cam, dx, headY + 0.36, dz + 0.62, 0.52, 0.14, 0.5, av.hair, outline);

      // Harness accessory
      if (av.accessory === "antenna") {
        drawBox(ctx, cam, dx, headY + 0.5, dz + 0.62, 0.08, 0.22, 0.08, "#38BDF8");
        drawBox(ctx, cam, dx, headY + 0.72, dz + 0.62, 0.16, 0.14, 0.16, isActiveWork ? screenAccent : "#E0F2FE");
      } else if (av.accessory === "headphones") {
        drawBox(ctx, cam, dx - 0.28, headY + 0.14, dz + 0.62, 0.08, 0.2, 0.18, av.accent);
        drawBox(ctx, cam, dx + 0.28, headY + 0.14, dz + 0.62, 0.08, 0.2, 0.18, av.accent);
      } else if (av.accessory === "visor") {
        drawBox(ctx, cam, dx, headY + 0.26, dz + 0.4, 0.52, 0.1, 0.12, av.accent);
      }

      // Chair backrest behind seated avatar
      drawBox(ctx, cam, dx, floorY + 0.54, dz + 0.9, 0.58, 0.56, 0.1, chair, outline);

      // Floating live action bubble (or compact diamond beacon when zoomed far out)
      if (kind !== "idle" && kind !== "empty") {
        const pulseY = floorY + 2.24 + Math.sin(p * (kind === "waiting" || kind === "limit" ? 6 : 3.5)) * 0.1;
        const bPt = isoProject(dx, pulseY, dz + 0.35, cam);
        if (detailed) {
          const dots = isTyping || isThinking ? ".".repeat((Math.floor(p * 3) % 3) + 1) : "";
          const label = `${act.badge}${dots}`;
          ctx.save();
          const fontSize = Math.max(9, Math.min(12, Math.round(cam.scale * 0.38)));
          ctx.font = `600 ${fontSize}px monospace`;
          const padX = 7;
          const tw = ctx.measureText(label).width + padX * 2 + 8;
          const bh = fontSize + 8;
          const bx = Math.round(bPt.x - tw / 2);
          const by = Math.round(bPt.y - bh);

          // Crisp retro speech pill with colored accent border & pointer triangle
          ctx.fillStyle = this.dark ? "rgba(18, 22, 30, 0.94)" : "rgba(255, 253, 250, 0.96)";
          ctx.strokeStyle = screenAccent;
          ctx.lineWidth = 1.5;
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

          // Live colored status pip + action label
          ctx.fillStyle = screenAccent;
          ctx.fillRect(bx + 5, by + Math.round(bh / 2) - 3, 5, 6);
          ctx.fillStyle = this.dark ? "#F1F5F9" : "#1F2328";
          ctx.textBaseline = "middle";
          ctx.fillText(label, bx + 14, by + bh / 2 + 0.5);
          ctx.restore();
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
            screenAccent,
            "#FFFFFF",
          );
          if (kind === "waiting" || kind === "limit") {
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
    } else {
      // Empty reserved desk: backrest visible
      drawBox(ctx, cam, dx, floorY + 0.54, dz + 0.9, 0.58, 0.56, 0.1, chair, outline);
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

    this.ctx.fillStyle = this.dark ? "#11141B" : "#EFECE5";
    this.ctx.fillRect(0, 0, w, h);

    // Draw floors bottom-to-top, culling floors completely outside the vertical viewport
    for (const floor of this.visibleFloors) {
      const topPt = isoProject(-floor.width / 2, floor.y + FLOOR_HEIGHT, -floor.depth / 2, this.cam);
      const botPt = isoProject(floor.width / 2, floor.y - 0.5, floor.depth / 2, this.cam);
      if (botPt.y < -80 || topPt.y > h + 80) continue;
      this.drawFloor(floor, this.animTime);
    }
    this.dirty = false;
  }

  private loop = (nowMs: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    if (document.hidden) return;

    const moving = this.isCameraMoving();
    if (this.dirty || moving) {
      // Full 60 FPS responsiveness while panning, zooming, or hovering
      const dt = Math.min(0.1, (nowMs - this.lastFrameMs) / 1000 || 0.016);
      this.lastFrameMs = nowMs;
      if (this.hasAnimatedAgents) this.animTime += dt;
      this.render();
      return;
    }

    // Idle animation: ~15 FPS only when animated agents are present (0 FPS when empty!)
    if (!this.hasAnimatedAgents || nowMs - this.lastFrameMs < 65) return;
    const dt = Math.min(0.12, (nowMs - this.lastFrameMs) / 1000 || 0.065);
    this.lastFrameMs = nowMs;
    this.animTime += dt;
    this.render();
  };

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
      this.reportHover(null);
      this.dirty = true;
      return;
    }

    const pt = this.localCoords(e);
    const deskHit = hitTestDesks(pt.x, pt.y, this.visibleFloors, this.cam);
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
      this.canvas.style.cursor = "grab";
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    const moved = this.dragMoved;
    this.pointerDown = false;
    if (moved) return;
    const pt = this.localCoords(e);
    const deskHit = hitTestDesks(pt.x, pt.y, this.visibleFloors, this.cam);
    if (deskHit) {
      this.callbacks.onClickDesk(deskHit.desk);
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

  private bindEvents() {
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.remove();
  }
}
