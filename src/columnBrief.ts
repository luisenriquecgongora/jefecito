/**
 * Column terminal (click a board column): one agent reviews every ticket in that column and
 * merges them, one at a time, through approval gates that the person approves in the column panel.
 * Pure text and summary helpers, tested on their own; ColumnPanel.tsx renders them.
 */
import type { PullRequest } from "./cardSignals";
import type { Project, Task, TaskApproval } from "./types";

export interface ColumnRow {
  task: Task;
  pr: PullRequest | undefined;
  /** Gates waiting on a person for this ticket. */
  pending: TaskApproval[];
}

export interface ColumnSummary {
  rows: ColumnRow[];
  pendingGates: number;
  failing: number;
  noPr: number;
}

/** The column's tickets with their PR and waiting gates; tickets with a gate waiting come first. */
export function columnSummary(tickets: Task[], approvals: TaskApproval[], prs: Record<string, PullRequest>): ColumnSummary {
  const rows = tickets.map(task => ({
    task,
    pr: prs[task.id],
    pending: approvals.filter(a => a.taskId === task.id && a.status === "pending"),
  }));
  rows.sort((a, b) => Number(b.pending.length > 0) - Number(a.pending.length > 0));
  return {
    rows,
    pendingGates: rows.reduce((n, r) => n + r.pending.length, 0),
    failing: rows.filter(r => r.pr?.checks === "FAILURE").length,
    noPr: rows.filter(r => !r.pr).length,
  };
}

function prText(pr: PullRequest | undefined, branch: string): string {
  if (!pr) return branch ? `branch ${branch}, no PR found` : "no branch or PR found";
  const ci = pr.checks ? ` CI ${pr.checks.toLowerCase()}` : "";
  return `PR ${pr.repo}#${pr.number} (${pr.state.toLowerCase()}${pr.draft ? ", draft" : ""}${ci}) ${pr.url}`;
}

/**
 * The column agent's brief. It names the column ticket (the terminal's own ticket), so the
 * terminal accepts it, then lists every ticket with its PR and the merge procedure. The agent
 * never approves a gate: the person does that in the column panel.
 */
export function columnBrief(columnTicket: Task, columnLabel: string, summary: ColumnSummary, project?: Project | null): string {
  const target = (project?.protectedBranches || "").split(",").map(s => s.trim()).filter(Boolean)[0] || "main";
  const lines = [
    `Jefecito column terminal ${columnTicket.id}: the "${columnLabel}" column of board ${project?.name || columnTicket.projectId}.`,
    `Review every ticket in this column and merge the ones that are ready, one at a time. ${summary.rows.length} ticket${summary.rows.length === 1 ? "" : "s"}:`,
    "",
  ];
  for (const r of summary.rows) {
    const gate = r.pending.length ? `  [gate waiting: ${r.pending.map(a => `${a.gateKey} -> ${a.targetBranch || target}`).join(", ")}]` : "";
    lines.push(`- ${r.task.id}: ${r.task.title}`, `    ${prText(r.pr, r.task.branch)}${gate}`);
  }
  lines.push(
    "",
    "For each ticket, in this order:",
    `1. Read it: jefecito show <ID>  (plan:  jefecito plan <ID> --raw;  steps:  jefecito step list <ID>)`,
    "2. Review the change: the diff against its base, the acceptance criteria, and the CI checks. Fix small problems on the ticket's branch; if it needs real work, leave a note (jefecito note <ID> \"...\") and move on.",
    `3. When it is ready, request the merge gate:  jefecito gate request <ID> --gate merge_prod --branch ${target} --summary "what changed + how it was verified"`,
    `4. STOP for that ticket until a person approves it in the column panel. Check:  jefecito gate check <ID> --branch ${target}`,
    "5. Only after it is approved: merge the PR (no force-push, no history rewrite), then move the ticket on and note the merge commit.",
    "",
    "Rules:",
    "- Never approve or reject a gate yourself: approvals come only from the person in the app (the CLI and API refuse to decide gates).",
    "- Never merge a ticket whose gate is not approved, and never merge with failing CI.",
    "- One ticket at a time; while waiting for an approval, review the next ticket.",
    `- When done, give a short table: ticket, verdict (merged / waiting for approval / needs work), PR, note.`,
  );
  return lines.join("\n");
}
