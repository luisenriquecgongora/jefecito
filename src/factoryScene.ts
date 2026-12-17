import {
  CLOUD_ELEVATION,
  crateForPass,
  FACTORY_CORRIDOR_W,
  FactoryCrate,
  FactoryFloor,
  FactoryLine,
  FactoryStation,
  lineIsMoving,
  STATION_SPACING_X,
  ticketColor,
} from "./factoryState";
import { drawBox } from "./isoDraw";
import { IsoCamera, isoProject } from "./officeIso";
import type { OfficeDesk } from "./officeState";
import { objectFor, objectVoxels, type TicketObjectKind } from "./ticketObjects";

export interface HoverCrateInfo {
  crate: FactoryCrate;
  siblings: FactoryCrate[];
  x: number;
  y: number;
}

export interface CrateHit {
  crate: FactoryCrate;
  projectId: string;
  x: number;
  y: number;
  r: number;
  labelRect?: { x: number; y: number; w: number; h: number };
}

/** Screen-space top face of a repo's conveyor belt, for click tests (pointInPolygon). */
export interface BeltHit {
  projectId: string;
  repo: string;
  poly: { x: number; y: number }[];
}

export interface RenderFactoryZoneParams {
  ctx: CanvasRenderingContext2D;
  cam: IsoCamera;
  projectId: string;
  factory: FactoryFloor;
  /** World X offset of the Factory wing on the unified 3D floor. */
  offsetX: number;
  /** World Y elevation of the floor. */
  floorY: number;
  t: number;
  dark: boolean;
  hoveredCrateId: string | null;
  hoveredTaskId: string | null;
  selectedTaskId: string | null;
  showAllLinks: boolean;
  /** Desks on the same floor so active workers stream animated feature boxes onto the rolling belts. */
  desks: readonly OfficeDesk[];
  /** Right world-X edge of the Office slab so feeder tracks route strictly through the open aisle & walkway corridor. */
  officeRightX?: number;
  crateHits: CrateHit[];
  /** Filled with one quad per belt so a click on a belt can open its branch tree. */
  beltHits?: BeltHit[];
  /** Compact mode when stacked in full HQ Building tower view (reduces label clutter). */
  compact?: boolean;
  /** Depth of the corridor joining the Office to this wing; a deeper factory gets a short wall where the two meet. */
  joinDepth?: number;
}

function hashPhase(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (Math.abs(h) % 628) / 100;
}

type TrackStyle = "dash" | "dots" | "stars" | "chevrons" | "diamonds" | "dash-dot";
const TRACK_STYLES: TrackStyle[] = ["dash", "dots", "stars", "chevrons", "diamonds", "dash-dot"];

function lineStyleForKey(key: string): TrackStyle {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 33 + key.charCodeAt(i)) | 0;
  return TRACK_STYLES[Math.abs(h) % TRACK_STYLES.length];
}

/**
 * Draws a polyline using a distinct visual pattern (dashes, dots, pixel stars, directional chevrons,
 * diamond beads, or dash-dot) so parallel/nearby tracks are immediately distinguishable at a glance.
 */
function drawStyledPolyline(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<{ x: number; y: number }>,
  style: TrackStyle,
  color: string,
  lineWidth: number,
  t: number,
  animated: boolean,
  alpha = 1,
) {
  if (pts.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (style === "dash" || style === "dash-dot") {
    ctx.setLineDash(style === "dash" ? [6, 5] : [9, 4, 2, 4]);
    ctx.lineDashOffset = animated ? -t * 24 : 0;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Subtle translucent base guide thread so glyph tracks remain visually connected
  ctx.save();
  ctx.globalAlpha = alpha * 0.28;
  ctx.lineWidth = Math.max(1, lineWidth * 0.65);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
  ctx.restore();

  // Walk evenly spaced glyph markers along the polyline
  const step = style === "dots" ? 11 : 16;
  const phase = animated ? (t * 26) % step : 0;
  let carry = step - phase;
  const r = Math.max(2.2, lineWidth * 1.15);

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) continue;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    let d = carry;
    while (d <= len) {
      const mx = a.x + ux * d;
      const my = a.y + uy * d;
      if (style === "dots") {
        ctx.beginPath();
        ctx.arc(mx, my, r * 0.78, 0, Math.PI * 2);
        ctx.fill();
      } else if (style === "diamonds") {
        ctx.beginPath();
        ctx.moveTo(mx + ux * r * 1.25, my + uy * r * 1.25);
        ctx.lineTo(mx + nx * r * 0.9, my + ny * r * 0.9);
        ctx.lineTo(mx - ux * r * 1.25, my - uy * r * 1.25);
        ctx.lineTo(mx - nx * r * 0.9, my - ny * r * 0.9);
        ctx.closePath();
        ctx.fill();
      } else if (style === "chevrons") {
        ctx.beginPath();
        ctx.moveTo(mx - ux * r + nx * r * 0.95, my - uy * r + ny * r * 0.95);
        ctx.lineTo(mx + ux * r * 0.9, my + uy * r * 0.9);
        ctx.lineTo(mx - ux * r - nx * r * 0.95, my - uy * r - ny * r * 0.95);
        ctx.stroke();
      } else if (style === "stars") {
        // Crisp 4-point pixel sparkle star (✦)
        const s = r * 1.4;
        const inner = r * 0.45;
        ctx.beginPath();
        ctx.moveTo(mx, my - s);
        ctx.lineTo(mx + inner, my - inner);
        ctx.lineTo(mx + s, my);
        ctx.lineTo(mx + inner, my + inner);
        ctx.lineTo(mx, my + s);
        ctx.lineTo(mx - inner, my + inner);
        ctx.lineTo(mx - s, my);
        ctx.lineTo(mx - inner, my - inner);
        ctx.closePath();
        ctx.fill();
      }
      d += step;
    }
    carry = d - len;
  }
  ctx.restore();
}

function drawConveyorBelt(
  ctx: CanvasRenderingContext2D,
  cam: IsoCamera,
  line: FactoryLine,
  stations: readonly FactoryStation[],
  offsetX: number,
  floorY: number,
  t: number,
  dark: boolean,
  hit?: { projectId: string; hits: BeltHit[] },
) {
  const groundStations = stations.filter(s => s.hasLocal);
  if (groundStations.length === 0) return;

  const minX = offsetX + groundStations[0].x - 1.3;
  const maxX = offsetX + groundStations[groundStations.length - 1].x + 1.3;
  const beltW = maxX - minX;
  const centerX = (minX + maxX) / 2;
  const outline = dark ? "rgba(0,0,0,0.45)" : "rgba(31,35,40,0.22)";

  // Steel rolling-machine conveyor frame + dark moving track
  drawBox(ctx, cam, centerX, floorY, line.z, beltW, 0.24, 1.8, dark ? "#293241" : "#94A3B8", outline);
  if (hit) {
    const yTop = floorY + 0.32;
    hit.hits.push({
      projectId: hit.projectId,
      repo: line.repo,
      poly: [
        isoProject(minX, yTop, line.z - 0.9, cam),
        isoProject(maxX, yTop, line.z - 0.9, cam),
        isoProject(maxX, yTop, line.z + 0.9, cam),
        isoProject(minX, yTop, line.z + 0.9, cam),
      ].map(p => ({ x: p.x, y: p.y })),
    });
  }
  drawBox(ctx, cam, centerX, floorY + 0.24, line.z, beltW - 0.16, 0.08, 1.46, dark ? "#171C24" : "#334155");

  // Belt chevrons (left -> right). They move only while the repo carries tickets; an idle belt stands still and dims.
  const moving = lineIsMoving(line);
  const step = 1.05;
  const phase = moving ? (t * 1.25) % step : 0;
  ctx.save();
  ctx.strokeStyle = moving
    ? (dark ? "rgba(148,163,184,0.38)" : "rgba(226,232,240,0.52)")
    : (dark ? "rgba(148,163,184,0.14)" : "rgba(226,232,240,0.22)");
  ctx.lineWidth = Math.max(1, cam.scale * 0.06);
  for (let x = minX + 0.45 + phase; x < maxX - 0.35; x += step) {
    const pTop = isoProject(x - 0.2, floorY + 0.33, line.z - 0.44, cam);
    const pMid = isoProject(x + 0.16, floorY + 0.33, line.z, cam);
    const pBot = isoProject(x - 0.2, floorY + 0.33, line.z + 0.44, cam);
    ctx.beginPath();
    ctx.moveTo(pTop.x, pTop.y);
    ctx.lineTo(pMid.x, pMid.y);
    ctx.lineTo(pBot.x, pBot.y);
    ctx.stroke();
  }
  ctx.restore();

  // Station processing bays + rolling machine gantry arches only for branches this repo actually has
  for (const st of groundStations) {
    if (st.key !== "workbench" && line.localStages.length > 0 && !line.localStages.includes(st.key)) continue;
    const sx = offsetX + st.x;
    const isLineFinal = st.key === line.localStages[line.localStages.length - 1] || st.isFinalLocal;
    const padCol = st.key === "workbench"
      ? (dark ? "#312E81" : "#C7D2FE")
      : isLineFinal
        ? (dark ? "#14532D" : "#BBF7D0")
        : (dark ? "#1E3A5F" : "#BAE6FD");
    drawBox(ctx, cam, sx, floorY + 0.26, line.z, 2.2, 0.08, 1.9, padCol, outline);

    // Compact rolling-machine archway pillars on dev / main / master bays
    if (st.key !== "workbench" && cam.scale >= 12) {
      drawBox(ctx, cam, sx - 0.85, floorY + 0.24, line.z - 0.88, 0.16, 1.05, 0.16, dark ? "#475569" : "#64748B", outline);
      drawBox(ctx, cam, sx - 0.85, floorY + 0.24, line.z + 0.88, 0.16, 1.05, 0.16, dark ? "#475569" : "#64748B", outline);
      drawBox(ctx, cam, sx - 0.85, floorY + 1.24, line.z, 0.22, 0.18, 1.92, isLineFinal ? "#22C55E" : "#38BDF8", outline);
    }
  }

  // Repo nameplate anchored at the left entry of the production line
  const signPt = isoProject(minX - 0.55, floorY + 0.42, line.z, cam);
  ctx.save();
  const fontSize = Math.max(9, Math.min(11, Math.round(cam.scale * 0.4)));
  ctx.font = `700 ${fontSize}px monospace`;
  const tag = line.repo.length > 14 ? `${line.repo.slice(0, 13)}…` : line.repo;
  const tw = ctx.measureText(tag).width + 12;
  const bh = fontSize + 7;
  ctx.fillStyle = dark ? "#161B24" : "#1F2937";
  ctx.fillRect(signPt.x - tw, signPt.y - bh / 2, tw, bh);
  ctx.fillStyle = "#38BDF8";
  ctx.fillRect(signPt.x - 4, signPt.y - bh / 2, 4, bh);
  ctx.fillStyle = "#F8FAFC";
  ctx.textBaseline = "middle";
  ctx.fillText(tag, signPt.x - tw + 5, signPt.y + 0.5);
  ctx.restore();
}

function drawCloudPad(
  ctx: CanvasRenderingContext2D,
  cam: IsoCamera,
  line: FactoryLine,
  st: FactoryStation,
  offsetX: number,
  floorY: number,
  t: number,
  dark: boolean,
  isFinalLineCloud = false,
) {
  if (!st.hasCloud) return;
  const sx = offsetX + st.x;
  const cloudY = floorY + CLOUD_ELEVATION;
  const cratesHere = line.crates.filter(c => c.stationIndex === st.index);
  const hasUnpushed = cratesHere.some(c => c.parity === "local_only");
  const hasCloudCrate = cratesHere.some(c => c.layer === "cloud");
  const hasPull = cratesHere.some(c => c.parity === "cloud_only");

  // Vertical sync beam connecting Ground Bay -> Floating Cloud Pad
  const beamTop = isoProject(sx, cloudY, line.z, cam);
  const beamBot = isoProject(sx, floorY + 0.36, line.z, cam);
  ctx.save();
  const beamColor = hasUnpushed
    ? "#F59E0B"
    : hasPull
      ? "#38BDF8"
      : hasCloudCrate
        ? "#22C55E"
        : (dark ? "rgba(148,163,184,0.22)" : "rgba(100,116,139,0.25)");
  ctx.strokeStyle = beamColor;
  ctx.lineWidth = hasUnpushed || hasCloudCrate ? Math.max(2, cam.scale * 0.085) : 1;
  ctx.setLineDash(hasUnpushed || hasPull ? [4, 4] : [2, 3]);
  ctx.lineDashOffset = hasUnpushed ? t * 18 : hasPull ? -t * 18 : 0;
  ctx.beginPath();
  ctx.moveTo(beamBot.x, beamBot.y);
  ctx.lineTo(beamTop.x, beamTop.y);
  ctx.stroke();
  ctx.restore();

  // True puffy 3D Cloud shape hovering smoothly over the local stage (no floating square!)
  const floatBob = Math.sin(t * 1.35 + st.index * 1.1 + line.lineIndex * 0.7) * 0.09;
  const cy = cloudY + floatBob;
  const cPt = isoProject(sx, cy, line.z, cam);
  const s = cam.scale;

  const isProdCloud = st.isCloudOnly || isFinalLineCloud;
  const puffShadow = isProdCloud
    ? (dark ? "#0369A1" : "#38BDF8")
    : (dark ? "#475569" : "#94A3B8");
  const puffMid = isProdCloud
    ? (dark ? "#0EA5E9" : "#BAE6FD")
    : (dark ? "#CBD5E1" : "#F1F5F9");
  const puffTop = isProdCloud
    ? (dark ? "#7DD3FC" : "#F0F9FF")
    : (dark ? "#F1F5F9" : "#FFFFFF");
  const rimCol = isProdCloud
    ? (dark ? "#38BDF8" : "#0284C7")
    : (dark ? "rgba(186,230,253,0.75)" : "rgba(14,165,233,0.48)");

  // Fluffy overlapping elliptical cloud lobes relative to the projected cloud center
  const lobes: Array<[number, number, number, number]> = [
    [-1.12, 0.08, 0.74, 0.44],  // far-left puff
    [-0.56, -0.22, 0.82, 0.56], // upper-left billow
    [0.08, -0.32, 0.94, 0.62],  // tall center crown billow
    [0.74, -0.14, 0.78, 0.50],  // upper-right billow
    [1.16, 0.12, 0.68, 0.42],   // far-right puff
    [-0.36, 0.24, 0.88, 0.40],  // front-left cushion
    [0.44, 0.24, 0.88, 0.40],   // front-right cushion
  ];

  ctx.save();
  // 1. Soft 3D cloud underside shadow belly
  ctx.fillStyle = puffShadow;
  ctx.globalAlpha = dark ? 0.82 : 0.62;
  for (const [ox, oy, rx, ry] of lobes) {
    ctx.beginPath();
    ctx.ellipse(cPt.x + ox * s, cPt.y + (oy + 0.24) * s, rx * s, ry * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Crisp sky-blue outer silhouette contour (drawn slightly larger behind the white puffs)
  ctx.fillStyle = rimCol;
  ctx.globalAlpha = 0.92;
  const pad = Math.max(1.5, s * 0.075);
  for (const [ox, oy, rx, ry] of lobes) {
    ctx.beginPath();
    ctx.ellipse(cPt.x + ox * s, cPt.y + oy * s, rx * s + pad, ry * s + pad, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. Seamless mid-tone fluffy cloud body (no internal seam lines)
  ctx.fillStyle = puffMid;
  ctx.globalAlpha = 0.98;
  for (const [ox, oy, rx, ry] of lobes) {
    ctx.beginPath();
    ctx.ellipse(cPt.x + ox * s, cPt.y + oy * s, rx * s, ry * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Sunlit plush top billows so the cloud feels rounded & 3D
  ctx.fillStyle = puffTop;
  ctx.globalAlpha = 0.96;
  for (const [ox, oy, rx, ry] of [
    [-0.56, -0.24, 0.68, 0.42],
    [0.08, -0.34, 0.78, 0.48],
    [0.72, -0.16, 0.64, 0.38],
    [-0.08, 0.04, 1.05, 0.34],
  ] as const) {
    ctx.beginPath();
    ctx.ellipse(cPt.x + ox * s, cPt.y + oy * s, rx * s, ry * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  if ((hasUnpushed || hasPull) && cam.scale >= 12) {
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

/** Draws the object standing at (x, y, z), `size` world units tall-and-wide. */
export function drawTicketObject(
  ctx: CanvasRenderingContext2D,
  cam: IsoCamera,
  kind: TicketObjectKind,
  x: number,
  y: number,
  z: number,
  size: number,
  tint: string,
  outline?: string,
) {
  // Lower voxels first so upper parts paint over them.
  const voxels = objectVoxels(kind, tint).sort((a, b) => a[1] - b[1]);
  for (const [vx, vy, vz, w, h, d, color] of voxels) {
    drawBox(ctx, cam, x + vx * size, y + vy * size, z + vz * size, w * size, h * size, d * size, color, outline);
  }
}

/**
 * A ticket's parcel: a low pallet in the ticket's colour carrying the ticket's object (objectFor),
 * the same thing on its agent's desk, in a worker's hands and on the belt. `scale` 1 is a belt crate.
 */
export function drawTicketParcel(
  ctx: CanvasRenderingContext2D,
  cam: IsoCamera,
  taskId: string,
  x: number,
  y: number,
  z: number,
  scale: number,
  color: string,
  outline: string,
  objectOutline?: string,
) {
  drawBox(ctx, cam, x, y, z, 0.78 * scale, 0.12 * scale, 0.78 * scale, color, outline);
  drawTicketObject(ctx, cam, objectFor(taskId), x, y + 0.12 * scale, z, 0.72 * scale, color, objectOutline);
}

function drawCrate(
  ctx: CanvasRenderingContext2D,
  cam: IsoCamera,
  projectId: string,
  crate: FactoryCrate,
  offsetX: number,
  floorY: number,
  t: number,
  dark: boolean,
  hoveredCrateId: string | null,
  hoveredTaskId: string | null,
  selectedTaskId: string | null,
  crateHits: CrateHit[],
) {
  const cx = offsetX + crate.x;
  const cy = floorY + crate.y;
  const isHovered = hoveredCrateId === crate.id;
  const isSelected = Boolean(selectedTaskId && selectedTaskId === crate.taskId);
  const isSibling = isSelected || Boolean(hoveredTaskId && hoveredTaskId === crate.taskId);
  const bob = isHovered || isSibling
    ? Math.abs(Math.sin(t * 7)) * 0.14
    : (crate.layer === "cloud" ? Math.sin(t * 1.35 + crate.stationIndex * 1.1 + crate.lineIndex * 0.7) * 0.08 : 0);
  // Subtle forward conveyor pulse for ground crates
  const beltSlide = crate.layer === "ground" && !isHovered ? Math.sin(t * 2 + crate.lineIndex) * 0.06 : 0;
  const outline = isHovered || isSibling ? "#FFFFFF" : (dark ? "rgba(0,0,0,0.45)" : "rgba(31,35,40,0.28)");

  // A low pallet in the ticket's colour carrying the ticket's object (the same one on its agent's desk).
  drawTicketParcel(ctx, cam, crate.taskId, cx + beltSlide, cy + bob, crate.z, 1, crate.color, outline, isHovered || isSibling ? outline : undefined);

  const centerPt = isoProject(cx + beltSlide, cy + 0.38 + bob, crate.z, cam);
  const hitEntry: CrateHit = { crate, projectId, x: centerPt.x, y: centerPt.y, r: Math.max(15, cam.scale * 0.72) };

  if (cam.scale >= 12 || isSelected) {
    const shortId = crate.taskId.length > 10 ? crate.taskId.slice(-6) : crate.taskId;
    ctx.save();
    const fs = Math.max(8, Math.min(11, Math.round(cam.scale * 0.34)));
    ctx.font = `700 ${fs}px monospace`;
    const label = isSelected ? `▶ ${shortId}` : shortId;
    const tw = ctx.measureText(label).width + 8;
    const ty = centerPt.y - Math.max(12, cam.scale * 0.6);
    const lx = centerPt.x - tw / 2;
    const ly = ty - fs / 2 - 2;
    const lh = fs + 4;
    ctx.fillStyle = isSelected ? "#EA6A35" : isHovered || isSibling ? crate.color : (dark ? "rgba(15,23,42,0.9)" : "rgba(255,253,250,0.94)");
    ctx.strokeStyle = isSelected ? "#FFFFFF" : crate.color;
    ctx.lineWidth = isHovered || isSibling ? 2 : 1;
    ctx.fillRect(lx, ly, tw, lh);
    ctx.strokeRect(lx, ly, tw, lh);
    ctx.fillStyle = isHovered || isSibling ? "#FFFFFF" : (dark ? "#F8FAFC" : "#1F2328");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, centerPt.x, ty + 0.5);
    ctx.restore();
    hitEntry.labelRect = { x: lx - 3, y: ly - 3, w: tw + 6, h: lh + 6 };
  }
  crateHits.push(hitEntry);
}

/**
 * Renders the complete Multi-Repo Factory Production Lines wing on the SAME 3D floor right
 * beside the Agent Office, including animated feature boxes streaming from active workers
 * onto the rolling conveyor machines!
 */
/** Height of the factory's back wall: the same as the Office's, so the walls line up. */
export const FACTORY_WALL_H = 2.4;

export function renderFactoryZone(params: RenderFactoryZoneParams) {
  const {
    ctx,
    cam,
    projectId,
    factory,
    offsetX,
    floorY,
    t,
    dark,
    hoveredCrateId,
    hoveredTaskId,
    selectedTaskId,
    showAllLinks,
    desks,
    officeRightX = offsetX - factory.width / 2 - FACTORY_CORRIDOR_W,
    crateHits,
    beltHits,
    compact = false,
    joinDepth,
  } = params;

  const outline = dark ? "rgba(0,0,0,0.38)" : "rgba(31,35,40,0.16)";
  // Industrial factory floor slab seamlessly adjoining the Agent Office
  drawBox(ctx, cam, offsetX, floorY - 0.36, 0, factory.width, 0.36, factory.depth, dark ? "#19202D" : "#D6CFC1", outline);

  // Back wall, continuing the Office's back wall across the corridor, so the wing reads as part of the same floor.
  const wallColor = dark ? "#232B38" : "#DDD6C8";
  const hd = factory.depth / 2;
  const leftX = offsetX - factory.width / 2;
  drawBox(ctx, cam, offsetX, floorY, -hd + 0.14, factory.width, FACTORY_WALL_H, 0.24, wallColor, outline);
  if (joinDepth !== undefined && factory.depth > joinDepth + 0.1) {
    // Deeper than the corridor: close the step between the corridor's back wall and this one.
    const z0 = -hd;
    const z1 = -joinDepth / 2 + 0.26;
    drawBox(ctx, cam, leftX + 0.12, floorY, (z0 + z1) / 2, 0.24, FACTORY_WALL_H, z1 - z0, wallColor, outline);
  }

  // Subtle conveyor zone floor header sign ("🏭 PRODUCTION LINES")
  const bannerPt = isoProject(offsetX, floorY - 0.08, factory.depth / 2 + 0.72, cam);
  ctx.save();
  ctx.font = `700 ${Math.max(9, Math.min(12, Math.round(cam.scale * 0.4)))}px monospace`;
  const bText = `🏭 FACTORY LINES (${factory.lines.length} REPO${factory.lines.length === 1 ? "" : "S"})`;
  const btw = ctx.measureText(bText).width + 14;
  ctx.fillStyle = dark ? "#0F172A" : "#2D2A26";
  ctx.fillRect(bannerPt.x - btw / 2, bannerPt.y - 9, btw, 18);
  ctx.fillStyle = "#38BDF8";
  ctx.fillRect(bannerPt.x - btw / 2, bannerPt.y - 9, 4, 18);
  ctx.fillStyle = "#F8FAFC";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(bText, bannerPt.x + 2, bannerPt.y + 0.5);
  ctx.restore();

  // 1. Feeder tracks & animated feature boxes routed strictly through open row aisles & the Office->Factory corridor
  const entryX = offsetX + (factory.stations[0]?.x ?? -factory.width / 2 + 2) - 1.25;
  const corridorMinX = officeRightX + 0.4;
  const corridorSpan = Math.max(0.6, entryX - corridorMinX - 0.35);
  let laneIdx = 0;
  for (const desk of desks) {
    if (!desk.occupied) continue;
    const activeWork = desk.activity.kind !== "idle" && desk.activity.kind !== "empty";
    const isHighlighted = selectedTaskId === desk.taskId || hoveredTaskId === desk.taskId;
    // Only draw tracks for actively working or selected/hovered workers so idle desks never clutter the floor
    if (!activeWork && !isHighlighted) continue;
    const matchingCrate = factory.crates.find(c => c.taskId === desk.taskId);
    const targetLine = matchingCrate
      ? factory.lines[matchingCrate.lineIndex]
      : factory.lines[0];
    if (!targetLine) continue;

    const slot = laneIdx++;
    const startX = desk.x + 0.82;
    const startZ = desk.z + 0.52;
    // Step cleanly into the open horizontal aisle between desk rows (never cutting across neighboring desks)
    const aisleZ = desk.z + 1.52 + ((slot % 3) - 1) * 0.14;
    // Turn vertically inside a unique staggered lane in the open walkway between Office and Factory
    const corridorX = corridorMinX + (((slot % 5) + 0.5) / 5) * corridorSpan;
    const endX = entryX;
    const endZ = targetLine.z;

    const pts = [
      { x: startX, z: startZ },
      { x: startX, z: aisleZ },
      { x: corridorX, z: aisleZ },
      { x: corridorX, z: endZ },
      { x: endX, z: endZ },
    ];
    const screenPts = pts.map(pt => isoProject(pt.x, floorY + 0.06, pt.z, cam));
    const col = ticketColor(desk.taskId);
    const style = lineStyleForKey(desk.taskId);

    // Distinct per-ticket aisle-routed feeder track (dashes, dots, stars, chevrons, diamonds, dash-dot)
    drawStyledPolyline(
      ctx,
      screenPts,
      style,
      col,
      isHighlighted ? 2.4 : 1.7,
      t,
      activeWork,
      isHighlighted ? 0.96 : (dark ? 0.72 : 0.68),
    );

    // Animated moving pixel feature box riding cleanly along the open aisle & walkway onto the conveyor!
    if (activeWork) {
      const segLens: number[] = [];
      let totalLen = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
        segLens.push(len);
        totalLen += len;
      }
      const progress = ((t * 0.36) + hashPhase(desk.taskId)) % 1;
      let targetDist = progress * totalLen;
      let bx = pts[0].x;
      let bz = pts[0].z;
      for (let i = 0; i < segLens.length; i++) {
        const len = segLens[i] || 0.001;
        if (targetDist <= len || i === segLens.length - 1) {
          const u = Math.max(0, Math.min(1, targetDist / len));
          bx = pts[i].x + (pts[i + 1].x - pts[i].x) * u;
          bz = pts[i].z + (pts[i + 1].z - pts[i].z) * u;
          break;
        }
        targetDist -= len;
      }
      const hop = Math.abs(Math.sin(progress * Math.PI * 5)) * 0.14;
      // The ticket's own parcel rides the feeder, the same one that lands on the belt.
      drawTicketParcel(ctx, cam, desk.taskId, bx, floorY + 0.06 + hop, bz, 0.6, col, "#FFFFFF");
    }
  }

  // 2. Parallel conveyor belts (back to front)
  for (const line of factory.lines) {
    drawConveyorBelt(ctx, cam, line, factory.stations, offsetX, floorY, t, dark, beltHits ? { projectId, hits: beltHits } : undefined);
  }

  // 3. Ground crates
  const groundCrates = factory.crates
    .filter(c => c.layer === "ground")
    .sort((a, b) => (a.x + a.z) - (b.x + b.z) || a.y - b.y);
  for (const c of groundCrates) {
    drawCrate(ctx, cam, projectId, c, offsetX, floorY, t, dark, hoveredCrateId, hoveredTaskId, selectedTaskId, crateHits);
  }

  // 4. Vertical sync beams, 3D fluffy Cloud platforms & Cloud-to-Cloud sky lanes (only for branches each repo actually has!)
  const cloudStations = factory.stations.filter(s => s.hasCloud);
  for (const line of factory.lines) {
    const lineClouds = line.remoteStages.length > 0
      ? cloudStations.filter(st => st.isCloudOnly || line.remoteStages.includes(st.key))
      : cloudStations;
    for (let i = 0; i < lineClouds.length; i++) {
      const st = lineClouds[i];
      drawCloudPad(ctx, cam, line, st, offsetX, floorY, t, dark, i === lineClouds.length - 1);
    }
    // Animated cloud-to-cloud arcs & flying items moving from cloud -> next cloud on this repo's real remotes
    for (let i = 0; i < lineClouds.length - 1; i++) {
      const a = lineClouds[i];
      const b = lineClouds[i + 1];
      const ax = offsetX + a.x;
      const bx = offsetX + b.x;
      const cy = floorY + CLOUD_ELEVATION + 0.32;
      const p0 = isoProject(ax + 0.65, cy, line.z, cam);
      const p1 = isoProject(bx - 0.65, cy, line.z, cam);
      const midX = (p0.x + p1.x) / 2;
      const midY = Math.min(p0.y, p1.y) - Math.max(10, cam.scale * 0.62);

      // Pick representative crate moving along this line's clouds (if any)
      const lineCloudCrates = line.crates.filter(
        c => c.stationIndex === a.index || c.stationIndex === b.index,
      );
      const activeHop = lineCloudCrates.length > 0;
      const activeSelected = Boolean(selectedTaskId && lineCloudCrates.some(c => c.taskId === selectedTaskId));

      ctx.save();
      ctx.strokeStyle = activeSelected
        ? "#F97316"
        : activeHop
          ? (dark ? "rgba(56,189,248,0.72)" : "rgba(2,132,199,0.68)")
          : (dark ? "rgba(148,163,184,0.22)" : "rgba(56,189,248,0.32)");
      ctx.lineWidth = activeSelected ? 2.4 : activeHop ? 1.6 : 1;
      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = -t * 20;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(midX, midY, p1.x, p1.y);
      ctx.stroke();
      ctx.restore();

      // Animated item packet soaring from cloud A -> cloud B
      if (activeHop) {
        // One of the crates on these clouds flies each trip, taking turns: the real ticket's parcel.
        const trip = (t * 0.42) + hashPhase(`${line.repo}:${a.key}->${b.key}`);
        const sample = crateForPass(lineCloudCrates, trip)!;
        const u = trip % 1;
        const wx = (ax + 0.65) + ((bx - 0.65) - (ax + 0.65)) * u;
        const wy = cy + Math.sin(u * Math.PI) * 0.72;
        drawTicketParcel(ctx, cam, sample.taskId, wx, wy - 0.14, line.z, 0.5, sample.color, "#FFFFFF");
      }
    }
  }

  // 5. Cloud crates
  const cloudCrates = factory.crates
    .filter(c => c.layer === "cloud")
    .sort((a, b) => (a.x + a.z) - (b.x + b.z) || a.y - b.y);
  for (const c of cloudCrates) {
    drawCrate(ctx, cam, projectId, c, offsetX, floorY, t, dark, hoveredCrateId, hoveredTaskId, selectedTaskId, crateHits);
  }

  // 6. Glowing split-ticket arcs across parallel repo lines (each ticket gets its own distinct pattern + color!)
  for (const link of factory.splitLinks) {
    const active = hoveredTaskId === link.taskId || selectedTaskId === link.taskId;
    if (!active && !showAllLinks) continue;
    const p0 = isoProject(offsetX + link.from.x, floorY + link.from.y + 0.72, link.from.z, cam);
    const p1 = isoProject(offsetX + link.to.x, floorY + link.to.y + 0.72, link.to.z, cam);
    const midX = (p0.x + p1.x) / 2;
    const midY = Math.min(p0.y, p1.y) - (active ? 26 : 16);
    const arcPts: Array<{ x: number; y: number }> = [];
    const steps = 14;
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const inv = 1 - u;
      arcPts.push({
        x: inv * inv * p0.x + 2 * inv * u * midX + u * u * p1.x,
        y: inv * inv * p0.y + 2 * inv * u * midY + u * u * p1.y,
      });
    }
    drawStyledPolyline(
      ctx,
      arcPts,
      lineStyleForKey(link.taskId),
      link.color,
      active ? 2.4 : 1.6,
      t,
      true,
      active ? 0.96 : 0.52,
    );
  }

  // 7. Station headers (Ground front edge & Cloud sky deck; kept crisp in single-floor or zoomed-in tower mode)
  if (!compact || cam.scale >= 12) {
    const frontZ = factory.depth / 2 + 0.25;
    const backZ = -factory.depth / 2 - 0.2;
    for (const st of factory.stations) {
      const sx = offsetX + st.x;
      if (st.hasLocal) {
        const pt = isoProject(sx, floorY, frontZ, cam);
        const label = st.isFinalLocal ? `📦 Local ${st.label}` : st.key === "workbench" ? "🧑‍💻 Entry" : `🏭 Local ${st.label}`;
        ctx.save();
        ctx.font = `700 ${Math.max(8, Math.min(11, Math.round(cam.scale * 0.36)))}px monospace`;
        const tw = ctx.measureText(label).width + 8;
        ctx.fillStyle = dark ? "#1E293B" : "#E5E0D5";
        ctx.fillRect(pt.x - tw / 2, pt.y - 7, tw, 15);
        ctx.fillStyle = dark ? "#E2E8F0" : "#1F2328";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, pt.x, pt.y + 0.5);
        ctx.restore();
      }
      if (st.hasCloud) {
        const cpt = isoProject(sx, floorY + CLOUD_ELEVATION + 0.92, backZ, cam);
        const clabel = st.isCloudOnly ? `☁ Cloud ${st.label}` : `☁ origin/${st.label}`;
        ctx.save();
        ctx.font = `700 ${Math.max(8, Math.min(11, Math.round(cam.scale * 0.36)))}px monospace`;
        const tw = ctx.measureText(clabel).width + 8;
        ctx.fillStyle = dark ? "#0C4A6E" : "#E0F2FE";
        ctx.strokeStyle = "#38BDF8";
        ctx.lineWidth = 1;
        ctx.fillRect(cpt.x - tw / 2, cpt.y - 7, tw, 15);
        ctx.strokeRect(cpt.x - tw / 2, cpt.y - 7, tw, 15);
        ctx.fillStyle = dark ? "#E0F2FE" : "#0369A1";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(clabel, cpt.x, cpt.y + 0.5);
        ctx.restore();
      }
    }
  }
}

export interface TowerFactoryNode {
  projectId: string;
  floorY: number;
  offsetX: number;
  factory: FactoryFloor;
}

/**
 * In full HQ Building (tower) mode, animates glowing cloud-to-cloud delivery arcs connecting
 * stacked floors' Cloud Sky Decks so you can watch items moving across clouds building-wide!
 */
export function renderInterFloorCloudFlows(
  ctx: CanvasRenderingContext2D,
  cam: IsoCamera,
  nodes: readonly TowerFactoryNode[],
  t: number,
  dark: boolean,
) {
  if (nodes.length < 2) return;
  for (let i = 0; i < nodes.length - 1; i++) {
    const lo = nodes[i];
    const hi = nodes[i + 1];
    const loCloudSt = lo.factory.stations.filter(s => s.hasCloud);
    const hiCloudSt = hi.factory.stations.filter(s => s.hasCloud);
    if (loCloudSt.length === 0 || hiCloudSt.length === 0) continue;

    const loSt = loCloudSt[loCloudSt.length - 1];
    const hiSt = hiCloudSt[hiCloudSt.length - 1];
    const loLine = lo.factory.lines[0];
    const hiLine = hi.factory.lines[0];
    if (!loLine || !hiLine) continue;

    const x0 = lo.offsetX + loSt.x + 0.85;
    const y0 = lo.floorY + CLOUD_ELEVATION + 0.35;
    const z0 = loLine.z;
    const x1 = hi.offsetX + hiSt.x + 0.85;
    const y1 = hi.floorY + CLOUD_ELEVATION + 0.35;
    const z1 = hiLine.z;

    const p0 = isoProject(x0, y0, z0, cam);
    const p1 = isoProject(x1, y1, z1, cam);
    const bulgeX = Math.max(p0.x, p1.x) + Math.max(22, cam.scale * 1.4);
    const midY = (p0.y + p1.y) / 2;

    ctx.save();
    ctx.strokeStyle = dark ? "rgba(56,189,248,0.52)" : "rgba(14,165,233,0.48)";
    ctx.lineWidth = Math.max(1.4, cam.scale * 0.08);
    ctx.setLineDash([5, 5]);
    ctx.lineDashOffset = -t * 22;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(bulgeX, midY, p1.x, p1.y);
    ctx.stroke();
    ctx.restore();

    // Animated glowing cloud-packet gliding from floor i's cloud to floor i+1's cloud
    const u = ((t * 0.34) + i * 0.37) % 1;
    const inv = 1 - u;
    const px = inv * inv * p0.x + 2 * inv * u * bulgeX + u * u * p1.x;
    const py = inv * inv * p0.y + 2 * inv * u * midY + u * u * p1.y;
    const color = lo.factory.crates[0]?.color || hi.factory.crates[0]?.color || "#38BDF8";
    const sz = Math.max(4, Math.min(8, Math.round(cam.scale * 0.28)));
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 1.2;
    ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
    ctx.strokeRect(px - sz / 2, py - sz / 2, sz, sz);
    ctx.restore();
  }
}

export { STATION_SPACING_X };
