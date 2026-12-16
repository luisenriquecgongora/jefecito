import type { PlanComment } from "./types";

/** Only unresolved review comments on a ticket's plan. */
export function openPlanComments(comments: readonly PlanComment[]): PlanComment[] {
  return comments.filter(c => c.status !== "resolved");
}

function commonSuffixLen(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function commonPrefixLen(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Finds the character range [start, end) in `fullText` that best matches `comment.quote`,
 * using `prefix` and `suffix` to disambiguate repeated phrases.
 */
export function findCommentMatch(
  fullText: string,
  comment: Pick<PlanComment, "quote" | "prefix" | "suffix">,
): { start: number; end: number } | null {
  const quote = comment.quote;
  if (!quote || !fullText) return null;

  const hits: number[] = [];
  let idx = fullText.indexOf(quote);
  while (idx !== -1) {
    hits.push(idx);
    idx = fullText.indexOf(quote, idx + 1);
  }
  if (hits.length === 0) return null;
  if (hits.length === 1) return { start: hits[0], end: hits[0] + quote.length };

  const prefix = comment.prefix || "";
  const suffix = comment.suffix || "";
  let bestIdx = hits[0];
  let bestScore = -1;
  for (const pos of hits) {
    const before = fullText.slice(Math.max(0, pos - prefix.length), pos);
    const after = fullText.slice(pos + quote.length, pos + quote.length + suffix.length);
    const score = commonSuffixLen(before, prefix) + commonPrefixLen(after, suffix);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = pos;
    }
  }
  return { start: bestIdx, end: bestIdx + quote.length };
}

/**
 * Full Markdown review prompt listing every open comment with its section and quoted passage.
 * Suitable for copying to clipboard or pasting into an agent chat.
 */
export function formatPlanCommentsPrompt(taskId: string, comments: readonly PlanComment[]): string {
  const open = openPlanComments(comments);
  if (open.length === 0) return "";
  const lines = [
    `Please update the plan for ticket ${taskId} to address my ${open.length} review comment${open.length === 1 ? "" : "s"} below:`,
    "",
  ];
  open.forEach((c, i) => {
    const heading = c.section ? ` (${c.section})` : "";
    lines.push(`${i + 1}. [${c.id}]${heading}`);
    lines.push(`   > "${c.quote.replace(/\s+/g, " ").trim()}"`);
    lines.push(`   Comment: ${c.body.trim()}`);
    lines.push("");
  });
  lines.push(
    `Save the updated plan with \`jefecito plan ${taskId} --file <plan.md> --amend --reason "<what the comments changed>"\` and mark the comments resolved with \`jefecito plan-comments ${taskId} --resolve-all\`.`,
  );
  return lines.join("\n");
}

/**
 * Single-line instruction safe to send directly into an already-running harness chat in the
 * ticket terminal. The agent reads the exact quotes & comments via `jefecito plan-comments`.
 */
export function formatTerminalReviewLine(taskId: string, openCount: number): string {
  const plural = openCount === 1 ? "comment" : "comments";
  return `Please read my ${openCount} open review ${plural} on ticket ${taskId}'s plan using \`jefecito plan-comments ${taskId}\`, update the plan accordingly with \`jefecito plan ${taskId} --file <plan.md> --amend --reason "<what changed>"\`, and resolve them with \`jefecito plan-comments ${taskId} --resolve-all\`.`;
}
