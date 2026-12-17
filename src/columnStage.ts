/**
 * Where a board column's agent patrols in the factory view. The factory's stations are the
 * promotion stages (dev, main, ... with a raised cloud platform for origin/* and prod) and each
 * repo is a line crossing them, so a column agent walks along one station across every repo
 * line: on the ground for local stages, on the cloud platform for remote ones.
 */
import type { FactoryLayer, FactoryStation } from "./factoryState";

export interface ColumnStage {
  stationIndex: number;
  layer: FactoryLayer;
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

/**
 * Maps a column (label and key, e.g. "Review on local dev" / review_in_local_dev) to a station:
 * the station whose stage name appears as a word (the longest match wins), else the last station
 * for "prod". Remote words (origin, cloud, remote, github, deployed, prod) pick the cloud platform
 * when the station has one; otherwise the ground. Null when the column names no stage.
 */
export function columnStage(label: string, key: string, stations: FactoryStation[]): ColumnStage | null {
  const w = new Set([...words(label), ...words(key)]);
  let best: FactoryStation | null = null;
  for (const st of stations) {
    const stWords = words(st.key);
    if (stWords.length && stWords.every(x => w.has(x)) && (!best || st.key.length > best.key.length)) best = st;
  }
  const remote = ["origin", "cloud", "remote", "github", "deployed", "prod", "production"].some(x => w.has(x));
  if (!best && (w.has("prod") || w.has("production")) && stations.length) best = stations[stations.length - 1];
  if (!best) return null;
  const layer: FactoryLayer = (remote || !best.hasLocal) && best.hasCloud ? "cloud" : "ground";
  return { stationIndex: best.index, layer };
}

/** Position along the patrol (0..1 and back), so the agent walks across every repo line. */
export function patrolPhase(t: number, seed: string, period = 9): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const p = (((t / period) + (Math.abs(h) % 100) / 100) % 1 + 1) % 1;
  return p < 0.5 ? p * 2 : 2 - p * 2;
}
