import type { OfficeDesk, OfficeFloor } from "./officeState";

/**
 * Pure 2.5D isometric projection & hit-testing helpers (zero DOM / Canvas dependency).
 * Follows a classic 2:1 pixel-art dimetric ratio (tileW = 2 * tileH) for crisp integer edges.
 */
export interface IsoCamera {
  originX: number;
  originY: number;
  scale: number; // pixels per world unit
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** Projects 3D world coordinates (x, y up, z) to 2D isometric screen pixels. */
export function isoProject(x: number, y: number, z: number, cam: IsoCamera): ScreenPoint {
  const isoX = (x - z) * 0.866;
  const isoY = (x + z) * 0.433 - y * 0.92;
  return {
    x: cam.originX + isoX * cam.scale,
    y: cam.originY + isoY * cam.scale,
  };
}

/** Projects the 4 top corners of a rectangular horizontal slab at world elevation `y`. */
export function floorFootprintPoly(
  w: number,
  d: number,
  y: number,
  cam: IsoCamera,
): [ScreenPoint, ScreenPoint, ScreenPoint, ScreenPoint] {
  const hw = w / 2;
  const hd = d / 2;
  return [
    isoProject(-hw, y, -hd, cam), // back
    isoProject(hw, y, -hd, cam),  // right
    isoProject(hw, y, hd, cam),   // front
    isoProject(-hw, y, hd, cam),  // left
  ];
}

/** Standard point-in-polygon ray test for isometric diamond picking. */
export function pointInPolygon(px: number, py: number, poly: readonly ScreenPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface DeskHit {
  desk: OfficeDesk;
  floor: OfficeFloor;
  screen: ScreenPoint;
}

/**
 * Picks the front-most desk under screen pointer `(px, py)`.
 * Floors are checked top-down and desks front-to-back (higher x+z first) so nearer
 * desks always win clicks cleanly.
 */
export function hitTestDesks(
  px: number,
  py: number,
  floors: readonly OfficeFloor[],
  cam: IsoCamera,
): DeskHit | null {
  const hitR = Math.max(18, cam.scale * 0.92);
  // Check top floors first, then front-most desks (largest x + z).
  const orderedFloors = [...floors].sort((a, b) => b.y - a.y);
  for (const floor of orderedFloors) {
    const orderedDesks = [...floor.desks].sort((a, b) => (b.x + b.z) - (a.x + a.z));
    for (const desk of orderedDesks) {
      const center = isoProject(desk.x, floor.y + 0.9, desk.z, cam);
      const dx = px - center.x;
      const dy = py - center.y;
      if (Math.abs(dx) <= hitR && Math.abs(dy) <= hitR * 1.05) {
        return { desk, floor, screen: center };
      }
    }
  }
  return null;
}

/** Picks the top-most floor slab under `(px, py)` (used in HQ Building mode to enter a board). */
export function hitTestFloors(
  px: number,
  py: number,
  floors: readonly OfficeFloor[],
  cam: IsoCamera,
): OfficeFloor | null {
  const orderedFloors = [...floors].sort((a, b) => b.y - a.y);
  for (const floor of orderedFloors) {
    const poly = floorFootprintPoly(floor.width, floor.depth, floor.y, cam);
    if (pointInPolygon(px, py, poly)) return floor;
  }
  return null;
}

/** Computes a balanced camera framing for either a single floor or stacked multi-floor tower. */
export function computeFitCamera(
  viewportW: number,
  viewportH: number,
  floors: readonly Pick<OfficeFloor, "y" | "width" | "depth">[],
): IsoCamera {
  if (floors.length === 0) {
    return { originX: viewportW / 2, originY: viewportH / 2, scale: 26 };
  }
  const maxW = Math.max(...floors.map(f => f.width));
  const maxD = Math.max(...floors.map(f => f.depth));
  const minY = Math.min(...floors.map(f => f.y));
  const maxY = Math.max(...floors.map(f => f.y)) + 3.2;

  const spanX = (maxW + maxD) * 0.88 + 2.5;
  const spanY = (maxW + maxD) * 0.44 + (maxY - minY) * 0.95 + 2.5;
  const availW = Math.max(200, viewportW - 220); // leave breathing room for elevator panel
  const availH = Math.max(180, viewportH - 80);
  const scale = Math.max(11, Math.min(44, Math.min(availW / spanX, availH / spanY)));

  const midY = (minY + maxY) / 2 - 0.6;
  const originX = viewportW / 2 + 54;
  const originY = viewportH / 2 + midY * 0.92 * scale;
  return { originX, originY, scale };
}
