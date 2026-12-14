import {
  CLOUD_ELEVATION,
  FactoryCrate,
  FactoryFloor,
  FactoryLine,
  FactoryStation,
  STATION_SPACING_X,
} from "./factoryState";
import { drawBox, fillPoly } from "./isoDraw";
import { computeFitCamera, IsoCamera, isoProject } from "./officeIso";
import type { ResolvedTheme } from "./theme";

export interface HoverCrateInfo {
  crate: FactoryCrate;
  siblings: FactoryCrate[];
  x: number;
  y: number;
}

export interface FactorySceneCallbacks {
  onHoverCrate: (info: HoverCrateInfo | null) => void;
  onClickCrate: (crate: FactoryCrate) => void;
}

/**
 * 2.5D Isometric Multi-Repo Factory Production Lines Canvas renderer.
 * Zero external dependencies, zero WebGL contexts, 60 FPS pan/zoom, ~14 FPS subtle belt motion,
 * auto-pauses when hidden. Reuses shared `isoDraw` and `officeIso` primitives (DRY).
 */
export class FactorySceneController {
  private container: HTMLElement;
  private callbacks: FactorySceneCallbacks;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private resizeObserver: ResizeObserver;

  private floor: FactoryFloor | null = null;
  private dark = false;
  private showAllLinks = false;

  private viewW = 800;
  private viewH = 560;
  private cam: IsoCamera = { originX: 400, originY: 280, scale: 22 };
  private targetCam: IsoCamera = { originX: 400, originY: 280, scale: 22 };
  private dirty = true;

  private hoveredCrateId: string | null = null;
  private hoveredTaskId: string | null = null;
  private crateHits: Array<{ crate: FactoryCrate; x: number; y: number; r: number }> = [];
  private lastReportedId: string | null = null;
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

  constructor(container: HTMLElement, callbacks: FactorySceneCallbacks, theme: ResolvedTheme) {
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

  public setShowAllLinks(show: boolean) {
    this.showAllLinks = show;
    this.dirty = true;
  }

  public sync(floor: FactoryFloor, resetView = false) {
    const prevEmpty = !this.floor;
    const dimChanged = this.floor && (this.floor.width !== floor.width || this.floor.depth !== floor.depth);
    this.floor = floor;
    this.dirty = true;
    if (prevEmpty || resetView || dimChanged) {
      this.resetCamera();
    }
  }

  public resetCamera() {
    if (!this.floor) return;
    const fakeFloor = { y: 0.7, width: this.floor.width, depth: this.floor.depth };
    this.targetCam = computeFitCamera(Math.max(1, this.viewW), Math.max(1, this.viewH), [fakeFloor]);
    // Nudge slightly down to give headroom for the floating Cloud Sky Deck
    this.targetCam.originY += Math.round(this.targetCam.scale * 1.15);
    this.dirty = true;
  }

  private handleResize() {
    this.viewW = Math.max(1, this.container.clientWidth);
    this.viewH = Math.max(1, this.container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.viewW * dpr);
    this.canvas.height = Math.round(this.viewH * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    if (this.floor) this.resetCamera();
    this.dirty = true;
  }

  private isCameraMoving(): boolean {
    return (
      Math.abs(this.targetCam.originX - this.cam.originX) > 0.25 ||
      Math.abs(this.targetCam.originY - this.cam.originY) > 0.25 ||
      Math.abs(this.targetCam.scale - this.cam.scale) > 0.03
    );
  }

  private drawConveyorBelt(line: FactoryLine, stations: readonly FactoryStation[], t: number) {
    const ctx = this.ctx;
    const cam = this.cam;
    const groundStations = stations.filter(s => s.hasLocal);
    if (groundStations.length === 0) return;

    const minX = groundStations[0].x - 1.3;
    const maxX = groundStations[groundStations.length - 1].x + 1.3;
    const beltW = maxX - minX;
    const centerX = (minX + maxX) / 2;
    const outline = this.dark ? "rgba(0,0,0,0.45)" : "rgba(31,35,40,0.22)";

    // Steel conveyor frame & dark rubber belt track
    drawBox(ctx, cam, centerX, 0, line.z, beltW, 0.24, 1.8, this.dark ? "#293241" : "#94A3B8", outline);
    drawBox(ctx, cam, centerX, 0.24, line.z, beltW - 0.16, 0.08, 1.46, this.dark ? "#171C24" : "#334155");

    // Animated belt chevrons moving left -> right
    const step = 1.1;
    const phase = (t * 1.1) % step;
    ctx.save();
    ctx.strokeStyle = this.dark ? "rgba(148,163,184,0.34)" : "rgba(226,232,240,0.45)";
    ctx.lineWidth = Math.max(1, cam.scale * 0.06);
    for (let x = minX + 0.5 + phase; x < maxX - 0.35; x += step) {
      const pTop = isoProject(x - 0.2, 0.33, line.z - 0.45, cam);
      const pMid = isoProject(x + 0.15, 0.33, line.z, cam);
      const pBot = isoProject(x - 0.2, 0.33, line.z + 0.45, cam);
      ctx.beginPath();
      ctx.moveTo(pTop.x, pTop.y);
      ctx.lineTo(pMid.x, pMid.y);
      ctx.lineTo(pBot.x, pBot.y);
      ctx.stroke();
    }
    ctx.restore();

    // Station pads along the belt
    for (const st of groundStations) {
      const padCol = st.key === "workbench"
        ? (this.dark ? "#312E81" : "#C7D2FE")
        : st.isFinalLocal
          ? (this.dark ? "#14532D" : "#BBF7D0")
          : (this.dark ? "#1E3A5F" : "#BAE6FD");
      drawBox(ctx, cam, st.x, 0.26, line.z, 2.2, 0.08, 1.9, padCol, outline);
    }

    // Repo nameplate anchored to the left entry of the production line
    const signPt = isoProject(minX - 0.8, 0.35, line.z, cam);
    ctx.save();
    const fontSize = Math.max(9, Math.min(12, Math.round(cam.scale * 0.42)));
    ctx.font = `700 ${fontSize}px monospace`;
    const tag = line.repo.length > 16 ? `${line.repo.slice(0, 15)}…` : line.repo;
    const tw = ctx.measureText(tag).width + 14;
    const bh = fontSize + 8;
    ctx.fillStyle = this.dark ? "#161B24" : "#1F2937";
    ctx.fillRect(signPt.x - tw, signPt.y - bh / 2, tw, bh);
    ctx.fillStyle = "#38BDF8";
    ctx.fillRect(signPt.x - 4, signPt.y - bh / 2, 4, bh);
    ctx.fillStyle = "#F8FAFC";
    ctx.textBaseline = "middle";
    ctx.fillText(tag, signPt.x - tw + 6, signPt.y + 0.5);
    ctx.restore();
  }

  private drawCloudPad(line: FactoryLine, st: FactoryStation, t: number) {
    if (!st.hasCloud) return;
    const ctx = this.ctx;
    const cam = this.cam;
    const cratesHere = line.crates.filter(c => c.stationIndex === st.index);
    const hasUnpushed = cratesHere.some(c => c.parity === "local_only");
    const hasCloudCrate = cratesHere.some(c => c.layer === "cloud");
    const hasPull = cratesHere.some(c => c.parity === "cloud_only");

    // Vertical sync beam connecting Ground Bay -> Floating Cloud Pad
    const beamTop = isoProject(st.x, CLOUD_ELEVATION, line.z, cam);
    const beamBot = isoProject(st.x, 0.36, line.z, cam);
    ctx.save();
    const beamColor = hasUnpushed
      ? "#F59E0B"
      : hasPull
        ? "#38BDF8"
        : hasCloudCrate
          ? "#22C55E"
          : (this.dark ? "rgba(148,163,184,0.22)" : "rgba(100,116,139,0.25)");
    ctx.strokeStyle = beamColor;
    ctx.lineWidth = hasUnpushed || hasCloudCrate ? Math.max(2, cam.scale * 0.09) : 1;
    ctx.setLineDash(hasUnpushed || hasPull ? [4, 4] : [2, 3]);
    ctx.lineDashOffset = hasUnpushed ? t * 18 : hasPull ? -t * 18 : 0;
    ctx.beginPath();
    ctx.moveTo(beamBot.x, beamBot.y);
    ctx.lineTo(beamTop.x, beamTop.y);
    ctx.stroke();
    ctx.restore();

    // Floating translucent voxel cloud platform + fluffy cloud puffs underneath
    const cloudCol = st.isCloudOnly
      ? (this.dark ? "#0EA5E9" : "#7DD3FC")
      : st.isFinalLocal
        ? (this.dark ? "#38BDF8" : "#E0F2FE")
        : (this.dark ? "#64748B" : "#F1F5F9");
    const outline = this.dark ? "rgba(186,230,253,0.45)" : "rgba(14,165,233,0.42)";
    drawBox(ctx, cam, st.x - 0.55, CLOUD_ELEVATION - 0.16, line.z + 0.3, 0.72, 0.18, 0.72, "#E2E8F0", undefined, 0.65);
    drawBox(ctx, cam, st.x + 0.55, CLOUD_ELEVATION - 0.16, line.z - 0.25, 0.68, 0.18, 0.68, "#E2E8F0", undefined, 0.65);
    drawBox(ctx, cam, st.x, CLOUD_ELEVATION, line.z, 2.35, 0.16, 1.95, cloudCol, outline, 0.88);

    // Unpushed / Pull badge floating on the sync beam
    if ((hasUnpushed || hasPull) && cam.scale >= 14) {
      const midX = (beamTop.x + beamBot.x) / 2;
      const midY = (beamTop.y + beamBot.y) / 2;
      const badge = hasUnpushed ? "⬆ Push" : "⬇ Pull";
      ctx.save();
      ctx.font = `700 ${Math.max(8, Math.round(cam.scale * 0.34))}px monospace`;
      const tw = ctx.measureText(badge).width + 8;
      ctx.fillStyle = hasUnpushed ? "#B45309" : "#0369A1";
      ctx.fillRect(midX - tw / 2, midY - 7, tw, 14);
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(badge, midX, midY + 0.5);
      ctx.restore();
    }
  }

  private drawCrate(crate: FactoryCrate, t: number) {
    const ctx = this.ctx;
    const cam = this.cam;
    const isHovered = this.hoveredCrateId === crate.id;
    const isSibling = Boolean(this.hoveredTaskId && this.hoveredTaskId === crate.taskId);
    const bob = isHovered || isSibling ? Math.abs(Math.sin(t * 7)) * 0.12 : (crate.layer === "cloud" ? Math.sin(t * 2.5 + crate.lineIndex) * 0.04 : 0);
    const outline = isHovered || isSibling ? "#FFFFFF" : (this.dark ? "rgba(0,0,0,0.45)" : "rgba(31,35,40,0.28)");

    drawBox(ctx, cam, crate.x, crate.y + bob, crate.z, 0.78, 0.62, 0.78, crate.color, outline);
    // Tiny bright shipping tape stripe on top of crate
    drawBox(ctx, cam, crate.x, crate.y + 0.62 + bob, crate.z, 0.22, 0.03, 0.78, "#FEF3C7");

    const centerPt = isoProject(crate.x, crate.y + 0.38 + bob, crate.z, cam);
    this.crateHits.push({ crate, x: centerPt.x, y: centerPt.y, r: Math.max(12, cam.scale * 0.55) });

    if (cam.scale >= 14) {
      const shortId = crate.taskId.length > 10 ? crate.taskId.slice(-6) : crate.taskId;
      ctx.save();
      const fs = Math.max(8, Math.min(11, Math.round(cam.scale * 0.34)));
      ctx.font = `700 ${fs}px monospace`;
      const tw = ctx.measureText(shortId).width + 8;
      const ty = centerPt.y - Math.max(12, cam.scale * 0.62);
      ctx.fillStyle = isHovered || isSibling ? crate.color : (this.dark ? "rgba(15,23,42,0.9)" : "rgba(255,253,250,0.94)");
      ctx.strokeStyle = crate.color;
      ctx.lineWidth = isHovered || isSibling ? 2 : 1;
      ctx.fillRect(centerPt.x - tw / 2, ty - fs / 2 - 2, tw, fs + 4);
      ctx.strokeRect(centerPt.x - tw / 2, ty - fs / 2 - 2, tw, fs + 4);
      ctx.fillStyle = isHovered || isSibling ? "#FFFFFF" : (this.dark ? "#F8FAFC" : "#1F2328");
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(shortId, centerPt.x, ty + 0.5);
      ctx.restore();
    }
  }

  private drawStationHeaders(floor: FactoryFloor) {
    const ctx = this.ctx;
    const cam = this.cam;
    const frontZ = floor.depth / 2 + 0.35;
    const backZ = -floor.depth / 2 - 0.25;
    for (const st of floor.stations) {
      // Ground column label (front edge)
      if (st.hasLocal) {
        const pt = isoProject(st.x, 0, frontZ, cam);
        const label = st.isFinalLocal ? `📦 Local ${st.label}` : st.key === "workbench" ? "🧑‍💻 Workbench" : `🏭 Local ${st.label}`;
        ctx.save();
        ctx.font = `700 ${Math.max(9, Math.min(12, Math.round(cam.scale * 0.38)))}px monospace`;
        const tw = ctx.measureText(label).width + 10;
        ctx.fillStyle = this.dark ? "#1E293B" : "#E5E0D5";
        ctx.fillRect(pt.x - tw / 2, pt.y - 8, tw, 16);
        ctx.fillStyle = this.dark ? "#E2E8F0" : "#1F2328";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, pt.x, pt.y + 0.5);
        ctx.restore();
      }
      // Cloud column label (sky deck)
      if (st.hasCloud) {
        const cpt = isoProject(st.x, CLOUD_ELEVATION + 0.85, backZ, cam);
        const clabel = st.isCloudOnly ? `🌐 Cloud ${st.label}` : `☁ origin/${st.label}`;
        ctx.save();
        ctx.font = `700 ${Math.max(9, Math.min(12, Math.round(cam.scale * 0.38)))}px monospace`;
        const tw = ctx.measureText(clabel).width + 10;
        ctx.fillStyle = this.dark ? "#0C4A6E" : "#E0F2FE";
        ctx.strokeStyle = "#38BDF8";
        ctx.lineWidth = 1;
        ctx.fillRect(cpt.x - tw / 2, cpt.y - 8, tw, 16);
        ctx.strokeRect(cpt.x - tw / 2, cpt.y - 8, tw, 16);
        ctx.fillStyle = this.dark ? "#E0F2FE" : "#0369A1";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(clabel, cpt.x, cpt.y + 0.5);
        ctx.restore();
      }
    }
  }

  private render() {
    const floor = this.floor;
    const w = this.viewW;
    const h = this.viewH;
    if (!floor || w <= 0 || h <= 0) return;

    if (this.isCameraMoving()) {
      this.cam.originX += (this.targetCam.originX - this.cam.originX) * 0.28;
      this.cam.originY += (this.targetCam.originY - this.cam.originY) * 0.28;
      this.cam.scale += (this.targetCam.scale - this.cam.scale) * 0.28;
    } else {
      this.cam.originX = this.targetCam.originX;
      this.cam.originY = this.targetCam.originY;
      this.cam.scale = this.targetCam.scale;
    }

    const ctx = this.ctx;
    ctx.fillStyle = this.dark ? "#0F141D" : "#ECEAE3";
    ctx.fillRect(0, 0, w, h);
    this.crateHits = [];

    const outline = this.dark ? "rgba(0,0,0,0.38)" : "rgba(31,35,40,0.16)";
    // Base factory slab
    drawBox(ctx, this.cam, 0, -0.34, 0, floor.width, 0.34, floor.depth, this.dark ? "#1B2230" : "#DED7CA", outline);

    // Subtle zone divider line between Workbench and Stage conveyors
    if (floor.stations.length > 1) {
      const divX = (floor.stations[0].x + floor.stations[1].x) / 2;
      const p0 = isoProject(divX, 0.02, -floor.depth / 2 + 0.4, this.cam);
      const p1 = isoProject(divX, 0.02, floor.depth / 2 - 0.4, this.cam);
      ctx.save();
      ctx.strokeStyle = this.dark ? "rgba(255,255,255,0.12)" : "rgba(31,35,40,0.16)";
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      ctx.restore();
    }

    // 1. Ground conveyor belts (back to front)
    for (const line of floor.lines) {
      this.drawConveyorBelt(line, floor.stations, this.animTime);
    }

    // 2. Ground crates
    const groundCrates = floor.crates
      .filter(c => c.layer === "ground")
      .sort((a, b) => (a.x + a.z) - (b.x + b.z) || a.y - b.y);
    for (const c of groundCrates) this.drawCrate(c, this.animTime);

    // 3. Cloud sync beams & floating Cloud Platforms
    for (const line of floor.lines) {
      for (const st of floor.stations) {
        if (st.hasCloud) this.drawCloudPad(line, st, this.animTime);
      }
    }

    // 4. Cloud crates
    const cloudCrates = floor.crates
      .filter(c => c.layer === "cloud")
      .sort((a, b) => (a.x + a.z) - (b.x + b.z) || a.y - b.y);
    for (const c of cloudCrates) this.drawCrate(c, this.animTime);

    // 5. Glowing isometric split-ticket links across parallel repo lines
    for (const link of floor.splitLinks) {
      const active = this.hoveredTaskId === link.taskId;
      if (!active && !this.showAllLinks) continue;
      const p0 = isoProject(link.from.x, link.from.y + 0.72, link.from.z, this.cam);
      const p1 = isoProject(link.to.x, link.to.y + 0.72, link.to.z, this.cam);
      const midX = (p0.x + p1.x) / 2;
      const midY = Math.min(p0.y, p1.y) - (active ? 26 : 16);
      ctx.save();
      ctx.strokeStyle = link.color;
      ctx.lineWidth = active ? 2.5 : 1.5;
      ctx.globalAlpha = active ? 0.95 : 0.45;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -this.animTime * 22;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(midX, midY, p1.x, p1.y);
      ctx.stroke();
      ctx.restore();
    }

    // 6. Station column headers
    this.drawStationHeaders(floor);
    this.dirty = false;
  }

  private loop = (nowMs: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    if (document.hidden) return;

    const moving = this.isCameraMoving();
    if (this.dirty || moving) {
      const dt = Math.min(0.1, (nowMs - this.lastFrameMs) / 1000 || 0.016);
      this.lastFrameMs = nowMs;
      this.animTime += dt;
      this.render();
      return;
    }

    // Gentle 14 FPS belt & cloud sync beam animation
    if (nowMs - this.lastFrameMs < 72) return;
    const dt = Math.min(0.12, (nowMs - this.lastFrameMs) / 1000 || 0.072);
    this.lastFrameMs = nowMs;
    this.animTime += dt;
    this.render();
  };

  private hitTestCrate(x: number, y: number): FactoryCrate | null {
    for (let i = this.crateHits.length - 1; i >= 0; i--) {
      const h = this.crateHits[i];
      const dx = x - h.x;
      const dy = y - h.y;
      if (dx * dx + dy * dy <= h.r * h.r) return h.crate;
    }
    return null;
  }

  private reportHover(info: HoverCrateInfo | null) {
    const nextId = info?.crate.id ?? null;
    if (nextId === null && this.lastReportedId === null) return;
    if (
      nextId !== null &&
      nextId === this.lastReportedId &&
      Math.abs((info?.x ?? 0) - this.lastReportedX) < 6 &&
      Math.abs((info?.y ?? 0) - this.lastReportedY) < 6
    ) {
      return;
    }
    this.lastReportedId = nextId;
    this.lastReportedX = info?.x ?? -1;
    this.lastReportedY = info?.y ?? -1;
    this.callbacks.onHoverCrate(info);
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
      this.hoveredCrateId = null;
      this.hoveredTaskId = null;
      this.reportHover(null);
      this.dirty = true;
      return;
    }

    const pt = this.localCoords(e);
    const hit = this.hitTestCrate(pt.x, pt.y);
    if (hit && this.floor) {
      if (this.hoveredCrateId !== hit.id) {
        this.hoveredCrateId = hit.id;
        this.hoveredTaskId = hit.taskId;
        this.dirty = true;
      }
      this.canvas.style.cursor = "pointer";
      const siblings = this.floor.crates.filter(c => c.taskId === hit.taskId);
      this.reportHover({ crate: hit, siblings, x: pt.x, y: pt.y });
      return;
    }

    if (this.hoveredCrateId !== null) {
      this.hoveredCrateId = null;
      this.hoveredTaskId = null;
      this.dirty = true;
    }
    this.reportHover(null);
    this.canvas.style.cursor = "grab";
  };

  private onPointerUp = (e: PointerEvent) => {
    const moved = this.dragMoved;
    this.pointerDown = false;
    if (moved) return;
    const pt = this.localCoords(e);
    const hit = this.hitTestCrate(pt.x, pt.y);
    if (hit) this.callbacks.onClickCrate(hit);
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.9 : 1.11;
    this.targetCam.scale = Math.max(9, Math.min(54, this.targetCam.scale * factor));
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

export { STATION_SPACING_X };
