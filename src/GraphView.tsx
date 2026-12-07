import { useState } from "react";
import type { Task } from "./types";
import { PromotionMatrix } from "./PromotionMatrix";
import { CommitGraph } from "./CommitGraph";
import { InFlightView } from "./InFlightView";

type Mode = "flight" | "matrix" | "commits";

/** Graph button: what is in flight, "what is where" (promotion matrix) or the commit graph of one repo. */
export function GraphView({ projectId, tasks, query, statusMeta, onOpen }: {
  projectId: string;
  tasks: Task[];
  query: string;
  statusMeta: Record<string, { label: string; color: string; isDone?: boolean; isCancelled?: boolean } | undefined>;
  onOpen: (taskId: string) => void;
}) {
  const [mode, setMode] = useState<Mode>("flight");
  return (
    <div>
      <div style={{ display: "flex", gap: 4, marginBottom: 8 }} role="tablist" aria-label="Graph mode">
        {([["flight", "In flight", "What is being done now: Working → Review → dev → master → prod"], ["matrix", "Promotion matrix", "Which tickets are on a branch, in dev, in master... across repos"], ["commits", "Commit graph", "git log --graph for one repo, with ticket chips"]] as const).map(([m, label, hint]) => (
          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "primary" : "ghost"} title={hint} onClick={() => setMode(m)}>{label}</button>
        ))}
      </div>
      {mode === "flight"
        ? <InFlightView projectId={projectId} tasks={tasks} query={query} statusMeta={statusMeta} onOpen={onOpen} />
        : mode === "matrix"
        ? <PromotionMatrix projectId={projectId} tasks={tasks} query={query} statusMeta={statusMeta} onOpen={onOpen} />
        : <CommitGraph key={projectId} projectId={projectId} onOpen={onOpen} />}
    </div>
  );
}
