import type { DetailTab } from "./types";

const KEY = "jefecito.detailTabByTicket";
const MAX_TICKETS = 300;

type Store = Pick<Storage, "getItem" | "setItem">;

function read(store: Store): Record<string, DetailTab> {
  try {
    const v = JSON.parse(store.getItem(KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** The tab a ticket opens on: the one last chosen on that ticket, otherwise Details. */
export function tabForTicket(store: Store, taskId: string, known: readonly DetailTab[]): DetailTab {
  const tab = read(store)[taskId];
  return tab && known.includes(tab) ? tab : "details";
}

/** Records the tab chosen on a ticket; keeps only the most recent tickets. */
export function rememberTab(store: Store, taskId: string, tab: DetailTab): void {
  const map = read(store);
  delete map[taskId];
  map[taskId] = tab;
  const ids = Object.keys(map);
  for (const old of ids.slice(0, Math.max(0, ids.length - MAX_TICKETS))) delete map[old];
  store.setItem(KEY, JSON.stringify(map));
}
