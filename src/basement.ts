/**
 * Basement level under each office floor (pure layout and status, tested on their own;
 * officeScene.ts draws it). Stairs lead down from the office's front-left entrance to:
 * - the Underground, where hidden (private) boards live,
 * - the Trash room, holding deleted tickets until they are restored or purged,
 * - the Server room, with the local API, the terminal daemon and the database at a glance.
 *
 * In the isometric view a level below is hidden under the office slab except for a band along
 * its front, so the rooms sit side by side in that band.
 */

/** How far below the office floor the basement floor sits. */
export const BASEMENT_DROP = 2.8;
/** Depth of the band the basement rooms occupy, along the office's front edge. */
export const BASEMENT_DEPTH = 4.4;
const STAIRS_W = 2.2;

export type BasementRoomKind = "stairs" | "underground" | "trash" | "server";

export interface BasementRoom {
  kind: BasementRoomKind;
  x0: number;
  x1: number;
}

export interface BasementLayout {
  /** The band spans z0..z1 (front edge of the office) and the full office width. */
  z0: number;
  z1: number;
  rooms: BasementRoom[];
}

/** Rooms left to right under an office `width` wide and `depth` deep (centered on 0, 0). */
export function basementLayout(width: number, depth: number): BasementLayout {
  const hw = width / 2;
  const z1 = depth / 2;
  const z0 = z1 - Math.min(BASEMENT_DEPTH, depth);
  const rest = width - STAIRS_W;
  const third = rest / 3;
  const x = (n: number) => -hw + STAIRS_W + third * n;
  return {
    z0,
    z1,
    rooms: [
      { kind: "stairs", x0: -hw, x1: x(0) },
      { kind: "underground", x0: x(0), x1: x(1) },
      { kind: "trash", x0: x(1), x1: x(2) },
      { kind: "server", x0: x(2), x1: hw },
    ],
  };
}

/** What the server room shows; mirrors the backend's `system_health`. */
export interface SystemHealth {
  apiOk: boolean;
  apiPort?: number | null;
  daemonOk: boolean;
  dbOk: boolean;
  dbBytes: number;
  tickets: number;
  trash: number;
  hiddenBoards: number;
  checkedAt: string;
}

export interface ServerLight {
  key: "api" | "daemon" | "db";
  label: string;
  /** null while the first check has not come back. */
  ok: boolean | null;
}

function mb(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** One rack per service, left to right: API, terminal daemon, database. */
export function serverLights(h: SystemHealth | null): ServerLight[] {
  return [
    { key: "api", label: h ? `API${h.apiPort ? ` :${h.apiPort}` : ""} ${h.apiOk ? "up" : "down"}` : "API …", ok: h ? h.apiOk : null },
    { key: "daemon", label: h ? `Terminals ${h.daemonOk ? "up" : "down"}` : "Terminals …", ok: h ? h.daemonOk : null },
    { key: "db", label: h ? `DB ${mb(h.dbBytes)} ${h.dbOk ? "ok" : "check failed"}` : "DB …", ok: h ? h.dbOk : null },
  ];
}

/** Paper piles drawn in the Trash room: one per deleted ticket, at most `max`. */
export function trashPiles(count: number, max = 8): number {
  return Math.max(0, Math.min(max, Math.floor(count)));
}

/** Room sign text. */
export function basementLabel(kind: BasementRoomKind, h: SystemHealth | null): string {
  if (kind === "stairs") return "🪜 Basement";
  if (kind === "underground") return `⛏ Underground${h ? ` · ${h.hiddenBoards} board${h.hiddenBoards === 1 ? "" : "s"}` : ""}`;
  if (kind === "trash") return `🗑 Trash${h ? ` · ${h.trash}` : ""}`;
  const lights = serverLights(h);
  const down = lights.filter(l => l.ok === false).length;
  return h ? (down ? `🖥 Server room · ${down} down` : "🖥 Server room · all up") : "🖥 Server room";
}
