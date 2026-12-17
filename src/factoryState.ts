import { cellState, fullyPromoted } from "./matrixState.ts";
import type { TerminalTail } from "./terminalState";
import type { PromotionMatrix, Task } from "./types";

export type FactoryLayer = "ground" | "cloud";
export type SyncParity = "workbench" | "local_only" | "cloud_only" | "synced";

export interface FactoryStation {
  index: number;
  key: string;
  label: string;
  x: number;
  hasLocal: boolean;
  hasCloud: boolean;
  isFinalLocal: boolean;
  isCloudOnly: boolean;
}

export interface FactoryCrate {
  id: string;
  taskId: string;
  title: string;
  repo: string;
  lineIndex: number;
  stationIndex: number;
  stationKey: string;
  stageLabel: string;
  layer: FactoryLayer;
  parity: SyncParity;
  color: string;
  harness: string | null;
  shipped: boolean;
  x: number;
  y: number;
  z: number;
}

export interface FactorySplitLink {
  taskId: string;
  color: string;
  from: FactoryCrate;
  to: FactoryCrate;
}

export interface FactoryLine {
  repo: string;
  lineIndex: number;
  z: number;
  localStages: string[];
  remoteStages: string[];
  crates: FactoryCrate[];
}

export interface FactoryFloor {
  stations: FactoryStation[];
  lines: FactoryLine[];
  crates: FactoryCrate[];
  splitLinks: FactorySplitLink[];
  width: number;
  depth: number;
  counts: {
    repos: number;
    tickets: number;
    splitTickets: number;
    unpushed: number;
    inCloud: number;
    shipped: number;
  };
}

export const CLOUD_ELEVATION = 2.45;

/** A repo's conveyor runs only while it carries tickets (in any of its stages, ground or cloud). */
/** Which crate a moving packet shows on pass `n`: the crates take turns, one per trip. */
export function crateForPass<T>(crates: T[], n: number): T | undefined {
  return crates.length ? crates[((Math.floor(n) % crates.length) + crates.length) % crates.length] : undefined;
}

export function lineIsMoving(line: Pick<FactoryLine, "crates">): boolean {
  return line.crates.length > 0;
}
export const STATION_SPACING_X = 4.2;
export const LINE_SPACING_Z = 3.8;

const CRATE_PALETTE = [
  "#F97316", "#3B82F6", "#10B981", "#A855F7",
  "#EC4899", "#06B6D4", "#EAB308", "#EF4444",
];

export function ticketColor(taskId: string): string {
  let h = 0;
  for (let i = 0; i < taskId.length; i++) h = (h * 31 + taskId.charCodeAt(i)) | 0;
  return CRATE_PALETTE[Math.abs(h) % CRATE_PALETTE.length];
}

function repoBasename(p: string): string {
  const clean = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return clean.split("/").pop() || clean || "repo";
}

/**
 * Builds the 2.5D Isometric Multi-Repo Factory Floor from Jefecito's live PromotionMatrix,
 * tasks, and terminal tails. Each repo gets one parallel conveyor line; each stage has a
 * Ground (local) bay and/or floating Cloud (`origin/*` / `prod`) platform directly above it.
 */
export function buildFactoryFloor(
  matrix: PromotionMatrix | null,
  tasks: readonly Task[],
  tails: Record<string, TerminalTail>,
  opts: { showShipped?: boolean; maxShipped?: number } = {},
): FactoryFloor {
  const showShipped = Boolean(opts.showShipped);
  const maxShipped = opts.maxShipped ?? 10;
  const envSet = new Set(matrix?.environments || []);
  const allMatrixStages = matrix?.stages?.length ? matrix.stages : ["dev", "main"];

  // Discover all repos: manifest/scanned repos first, else from matrix cells or tasks.
  const repoMap = new Map<string, { localStages: string[]; remoteStages: string[] }>();
  for (const r of matrix?.repos || []) {
    repoMap.set(r.name, { localStages: r.localStages, remoteStages: r.remoteStages });
  }
  // When live repos were scanned, hide phantom stage columns that no repo actually has (e.g. unused main/master/prod).
  const activeStages = matrix?.repos?.length
    ? allMatrixStages.filter(
        s => envSet.has(s) || [...repoMap.values()].some(r => r.localStages.includes(s) || r.remoteStages.includes(s)),
      )
    : allMatrixStages;
  const rawStages = activeStages.length > 0 ? activeStages : allMatrixStages;
  const branchStages = rawStages.filter(s => !envSet.has(s));
  const lastBranchStage = branchStages[branchStages.length - 1] || "";
  for (const row of matrix?.rows || []) {
    for (const r of row.branchIn) {
      if (!repoMap.has(r)) repoMap.set(r, { localStages: branchStages, remoteStages: rawStages });
    }
    for (const c of row.cells) {
      for (const r of [...c.expectedIn, ...c.presentIn]) {
        if (!repoMap.has(r)) repoMap.set(r, { localStages: branchStages, remoteStages: rawStages });
      }
    }
  }
  if (repoMap.size === 0) {
    for (const t of tasks) {
      if (t.repoPath) {
        const name = repoBasename(t.repoPath);
        if (!repoMap.has(name)) repoMap.set(name, { localStages: branchStages, remoteStages: rawStages });
      }
    }
  }
  if (repoMap.size === 0) {
    repoMap.set("workspace", { localStages: branchStages, remoteStages: rawStages });
  }

  const repoNames = [...repoMap.keys()];
  const stationKeys = ["workbench", ...rawStages];
  const halfSpanX = ((stationKeys.length - 1) * STATION_SPACING_X) / 2;

  const stations: FactoryStation[] = stationKeys.map((key, idx) => {
    const isWb = key === "workbench";
    const isCloudOnly = envSet.has(key);
    const anyRemote = !isWb && (isCloudOnly || [...repoMap.values()].some(r => r.remoteStages.includes(key)) || !matrix?.repos?.length);
    return {
      index: idx,
      key,
      label: isWb ? "Workbench" : key,
      x: idx * STATION_SPACING_X - halfSpanX,
      hasLocal: !isCloudOnly,
      hasCloud: anyRemote,
      isFinalLocal: key === lastBranchStage,
      isCloudOnly,
    };
  });

  const halfSpanZ = ((repoNames.length - 1) * LINE_SPACING_Z) / 2;
  const lines: FactoryLine[] = repoNames.map((repo, idx) => {
    const meta = repoMap.get(repo)!;
    return {
      repo,
      lineIndex: idx,
      z: idx * LINE_SPACING_Z - halfSpanZ,
      localStages: meta.localStages,
      remoteStages: meta.remoteStages,
      crates: [],
    };
  });
  const lineByRepo = new Map(lines.map(l => [l.repo, l]));
  const taskById = new Map(tasks.map(t => [t.id.toUpperCase(), t]));

  // Slot counters so multiple crates at the same (repo, station, layer) neatly tile/stack.
  const slotCounts = new Map<string, number>();
  const rawCrates: FactoryCrate[] = [];
  const placedTaskIds = new Set<string>();
  let shippedShown = 0;
  let shippedTotal = 0;

  const pushCrate = (
    taskId: string,
    repo: string,
    stationIndex: number,
    parity: SyncParity,
    shipped: boolean,
  ) => {
    const line = lineByRepo.get(repo);
    const station = stations[stationIndex];
    if (!line || !station) return;
    const layer: FactoryLayer =
      parity === "synced" || parity === "cloud_only" || station.isCloudOnly ? "cloud" : "ground";
    const slotKey = `${repo}::${stationIndex}::${layer}`;
    const slot = slotCounts.get(slotKey) || 0;
    slotCounts.set(slotKey, slot + 1);

    const colOffset = ((slot % 2) - 0.5) * 0.92;
    const rowOffset = (Math.floor((slot % 4) / 2) - 0.5) * 0.88;
    const stackY = Math.floor(slot / 4) * 0.68;
    const baseY = layer === "cloud" ? CLOUD_ELEVATION + 0.16 : 0.34;
    const task = taskById.get(taskId.toUpperCase());
    const tail = tails[task?.id || taskId];

    const crate: FactoryCrate = {
      id: `${taskId}::${repo}`,
      taskId: task?.id || taskId,
      title: task?.title || taskId,
      repo,
      lineIndex: line.lineIndex,
      stationIndex,
      stationKey: station.key,
      stageLabel:
        parity === "workbench"
          ? "Workbench (feature)"
          : layer === "cloud"
            ? (station.isCloudOnly ? `Cloud ${station.label}` : `Cloud origin/${station.label}`)
            : `Local ${station.label}`,
      layer,
      parity,
      color: ticketColor(taskId.toUpperCase()),
      harness: tail?.harness || task?.preferredHarness || null,
      shipped,
      x: station.x + (slot === 0 ? 0 : colOffset),
      y: baseY + stackY,
      z: line.z + (slot === 0 ? 0 : rowOffset),
    };
    line.crates.push(crate);
    rawCrates.push(crate);
    placedTaskIds.add(crate.taskId.toUpperCase());
  };

  for (const row of matrix?.rows || []) {
    const id = row.taskId.toUpperCase();
    const task = taskById.get(id);
    if (task?.archivedAt) continue;
    const isShipped = fullyPromoted(row);
    if (isShipped) {
      shippedTotal += 1;
      if (!showShipped || shippedShown >= maxShipped) continue;
      shippedShown += 1;
    }

    const reposForRow = new Set<string>(row.branchIn);
    for (const c of row.cells) {
      for (const r of c.presentIn) reposForRow.add(r);
      if (cellState(c) === "partial") {
        for (const r of c.expectedIn) reposForRow.add(r);
      }
    }

    for (const repo of [...reposForRow].sort()) {
      let bestIdx = -1;
      let bestParity: SyncParity = "workbench";
      for (let i = 0; i < row.cells.length; i++) {
        const c = row.cells[i];
        const inUnion = c.presentIn.includes(repo);
        const inLocal = c.localPresentIn ? c.localPresentIn.includes(repo) : inUnion && !envSet.has(c.stage);
        const inRemote = c.remotePresentIn ? c.remotePresentIn.includes(repo) : inUnion;
        if (!inUnion && !inLocal && !inRemote) continue;
        bestIdx = i;
        bestParity = inLocal && inRemote ? "synced" : inRemote ? "cloud_only" : "local_only";
      }
      if (bestIdx >= 0) {
        pushCrate(id, repo, bestIdx + 1, bestParity, isShipped);
      } else {
        pushCrate(id, repo, 0, "workbench", false);
      }
    }
  }

  // Also place active running terminals that have no git commits yet onto Station 0 (Workbench).
  for (const t of tasks) {
    if (t.archivedAt) continue;
    const up = t.id.toUpperCase();
    if (placedTaskIds.has(up)) continue;
    if (!tails[t.id] && t.status !== "in_progress" && t.status !== "review") continue;
    const candidateRepo = t.repoPath ? repoBasename(t.repoPath) : repoNames[0];
    const targetRepo = lineByRepo.has(candidateRepo) ? candidateRepo : repoNames[0];
    pushCrate(t.id, targetRepo, 0, "workbench", false);
  }

  // Build cross-repo links for tickets split across 2+ repo production lines.
  const byTicket = new Map<string, FactoryCrate[]>();
  for (const c of rawCrates) {
    const key = c.taskId.toUpperCase();
    const list = byTicket.get(key) || [];
    list.push(c);
    byTicket.set(key, list);
  }
  const splitLinks: FactorySplitLink[] = [];
  let splitTickets = 0;
  for (const [taskId, parts] of byTicket.entries()) {
    if (parts.length < 2) continue;
    splitTickets += 1;
    const sorted = [...parts].sort((a, b) => a.lineIndex - b.lineIndex);
    for (let i = 0; i < sorted.length - 1; i++) {
      splitLinks.push({ taskId, color: sorted[0].color, from: sorted[i], to: sorted[i + 1] });
    }
  }

  const width = Math.max(14, stationKeys.length * STATION_SPACING_X + 3.4);
  const depth = Math.max(8, repoNames.length * LINE_SPACING_Z + 3.6);
  const unpushed = rawCrates.filter(c => c.parity === "local_only").length;
  const inCloud = rawCrates.filter(c => c.layer === "cloud").length;

  return {
    stations,
    lines,
    crates: rawCrates,
    splitLinks,
    width,
    depth,
    counts: {
      repos: lines.length,
      tickets: byTicket.size,
      splitTickets,
      unpushed,
      inCloud,
      shipped: shippedTotal,
    },
  };
}

/** Even-odd test: is (x, y) inside the polygon? Used to hit-test belts drawn as screen-space quads. */
export function pointInPolygon(x: number, y: number, poly: ReadonlyArray<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** World-X gap between the Office slab's right edge and the Factory wing: the corridor joining them. */
export const FACTORY_CORRIDOR_W = 2.6;

export interface FactoryJoin {
  /** Corridor spans x0..x1 (Office right edge to Factory left edge), centered on z = 0. */
  x0: number;
  x1: number;
  /** Corridor depth: the shallower of the two rooms, so it never sticks out past either. */
  depth: number;
  /** Office is deeper than the corridor: a short wall closes the step at the Office's right edge. */
  officeStep: boolean;
  /** Factory is deeper than the corridor: a short wall closes the step at the Factory's left edge. */
  factoryStep: boolean;
}

/** Where the corridor that joins a floor's Office to its Factory wing goes. Both rooms are centered on z = 0. */
export function factoryJoinLayout(officeWidth: number, officeDepth: number, factoryDepth: number): FactoryJoin {
  const depth = Math.min(officeDepth, factoryDepth);
  const x0 = officeWidth / 2;
  return {
    x0,
    x1: x0 + FACTORY_CORRIDOR_W,
    depth,
    officeStep: officeDepth > depth + 0.1,
    factoryStep: factoryDepth > depth + 0.1,
  };
}
