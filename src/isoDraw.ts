import { IsoCamera, isoProject } from "./officeIso";

const SHADE_CACHE = new Map<string, readonly [string, string, string]>();

export function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `rgb(${r},${g},${b})`;
}

/** Cached [leftFace, rightFace, topFace] shaded colors — avoids per-frame hex parsing. */
export function shadeTriplet(hex: string): readonly [string, string, string] {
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

export function fillPoly(
  ctx: CanvasRenderingContext2D,
  pts: Array<{ x: number; y: number }>,
  fill: string,
  stroke?: string,
) {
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
 * DRY isometric voxel cube primitive shared by both Agent Office and Factory Production Lines.
 * Draws the 3 visible faces (front-left, front-right, top) for an axis-aligned box centered at
 * (cx, cz) resting on elevation `y0` with dimensions (sx, sy, sz).
 */
export function drawBox(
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
  alpha = 1,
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
  const prevAlpha = ctx.globalAlpha;
  if (alpha < 1) ctx.globalAlpha = prevAlpha * alpha;
  fillPoly(ctx, [tLeft, tFront, bFront, bLeft], leftCol, outline);
  fillPoly(ctx, [tFront, tRight, bRight, bFront], rightCol, outline);
  fillPoly(ctx, [tBack, tRight, tFront, tLeft], topCol, outline);
  if (alpha < 1) ctx.globalAlpha = prevAlpha;
}
