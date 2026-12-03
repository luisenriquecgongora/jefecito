import type { Priority, ProjectStatus, Task } from "./types";

export type BulkInputFormat = "auto" | "list" | "csv" | "json";
export type DetectedBulkFormat = "list" | "csv" | "json";

export interface BulkDraftTicket {
  rowId: string;
  include: boolean;
  title: string;
  description: string;
  priority: Priority;
  status: string;
  acceptance: string;
  notes: string;
  branch: string;
  repoPath: string;
  owner: string;
  kind: string;
  warnings: string[];
}

export interface BulkColumnMapping {
  header: string;
  field: string | null;
}

export interface BulkParseOptions {
  format?: BulkInputFormat;
  defaultStatus: string;
  defaultPriority: Priority;
  defaultRepoPath: string;
  statuses: ProjectStatus[];
}

export interface BulkParseResult {
  detectedFormat: DetectedBulkFormat;
  drafts: BulkDraftTicket[];
  mappedColumns?: BulkColumnMapping[];
  error?: string;
}

export interface EvaluatedBulkRow {
  rowId: string;
  valid: boolean;
  error?: string;
  duplicateExistingId?: string;
  duplicateInBatch: boolean;
  isDuplicate: boolean;
}

export interface BulkEvaluationSummary {
  rowsById: Record<string, EvaluatedBulkRow>;
  readyCount: number;
  duplicateCount: number;
  invalidCount: number;
}

const FIELD_ALIASES: Record<string, string[]> = {
  title: ["title", "summary", "name", "task", "ticket", "subject", "issue", "item", "headline"],
  description: ["description", "desc", "details", "body", "context", "spec"],
  priority: ["priority", "prio", "p", "severity", "urgency"],
  status: ["status", "state", "column", "stage", "list", "lane"],
  acceptance: ["acceptance", "acceptance_criteria", "acceptancecriteria", "ac", "dod", "criteria"],
  notes: ["notes", "note", "comments", "comment", "log", "worklog"],
  branch: ["branch", "git_branch", "gitbranch"],
  repoPath: ["repo", "repopath", "repo_path", "folder", "path", "cwd", "repository"],
  owner: ["owner", "assignee", "claimed_by", "claimedby", "assigned_to"],
  kind: ["kind", "type", "issue_type", "issuetype", "category"],
};

const STATUS_ALIAS_GROUPS: string[][] = [
  ["backlog", "triage", "inbox", "icebox"],
  ["ready", "todo", "to_do", "open", "queued", "planned"],
  ["in_progress", "doing", "active", "wip", "working", "started"],
  ["blocked", "on_hold", "waiting", "stuck", "paused"],
  ["review", "in_review", "qa", "in_qa", "code_review", "pr_review", "testing", "verify", "verification"],
  ["done", "completed", "complete", "closed", "shipped", "resolved"],
  ["cancelled", "canceled", "wont_do", "dropped", "archived"],
];

let rowSeq = 0;
export function nextBulkRowId(): string {
  rowSeq += 1;
  return `bulk-${Date.now().toString(36)}-${rowSeq}`;
}

export function normalizeTitleKey(title: string): string {
  return (title || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeHeaderKey(header: string): string {
  return (header || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s\-/]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

export function mapColumnHeader(header: string): string | null {
  const norm = normalizeHeaderKey(header);
  if (!norm) return null;
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    if (aliases.includes(norm)) return field;
  }
  return null;
}

export function normalizePriority(raw: unknown, fallback: Priority): { value: Priority; matched: boolean } {
  if (raw === null || raw === undefined) return { value: fallback, matched: true };
  const s = String(raw).trim().toLowerCase();
  if (!s) return { value: fallback, matched: true };
  if (["p0", "0", "urgent", "critical", "blocker", "sev0", "sev1", "highest"].includes(s)) return { value: "P0", matched: true };
  if (["p1", "1", "high", "important", "major"].includes(s)) return { value: "P1", matched: true };
  if (["p2", "2", "medium", "med", "normal", "default", "moderate"].includes(s)) return { value: "P2", matched: true };
  if (["p3", "3", "low", "minor", "trivial", "lowest"].includes(s)) return { value: "P3", matched: true };
  return { value: fallback, matched: false };
}

export function normalizeStatus(
  raw: unknown,
  statuses: ProjectStatus[],
  fallback: string,
): { value: string; matched: boolean } {
  const validFallback = statuses.some(s => s.key === fallback) ? fallback : (statuses[0]?.key || fallback || "ready");
  if (raw === null || raw === undefined) return { value: validFallback, matched: true };
  const s = String(raw).trim();
  if (!s) return { value: validFallback, matched: true };

  const lower = s.toLowerCase();
  const snake = lower.replace(/[\s\-]+/g, "_");

  const exact = statuses.find(st => st.key.toLowerCase() === lower || st.key.toLowerCase() === snake || st.label.toLowerCase() === lower);
  if (exact) return { value: exact.key, matched: true };

  const group = STATUS_ALIAS_GROUPS.find(g => g.includes(snake) || g.includes(lower));
  if (group) {
    if (group.includes("done")) {
      const doneCol = statuses.find(st => st.isDone);
      if (doneCol) return { value: doneCol.key, matched: true };
    }
    if (group.includes("cancelled")) {
      const cancelCol = statuses.find(st => st.isCancelled);
      if (cancelCol) return { value: cancelCol.key, matched: true };
    }
    const byGroup = statuses.find(st => {
      const sk = st.key.toLowerCase();
      const sl = st.label.toLowerCase().replace(/[\s\-]+/g, "_");
      return group.includes(sk) || group.includes(sl);
    });
    if (byGroup) return { value: byGroup.key, matched: true };
  }

  return { value: validFallback, matched: false };
}

function detectDelimiter(firstLine: string): "," | "\t" | ";" {
  const counts: Record<"," | "\t" | ";", number> = {
    "\t": (firstLine.match(/\t/g) || []).length,
    ",": (firstLine.match(/,/g) || []).length,
    ";": (firstLine.match(/;/g) || []).length,
  };
  if (counts["\t"] > 0 && counts["\t"] >= counts[","] && counts["\t"] >= counts[";"]) return "\t";
  if (counts[";"] > counts[","]) return ";";
  return ",";
}

export function parseCsvRecords(raw: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const text = raw.replace(/^\uFEFF/, "");

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter(r => r.some(c => c.trim().length > 0));
}

export function detectInputFormat(raw: string): DetectedBulkFormat {
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return "list";
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
      // Fall through if not valid JSON
    }
  }

  const lines = trimmed.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length === 0) return "list";
  const first = lines[0];

  // Tab-separated paste from Excel / Google Sheets
  if (first.includes("\t")) {
    return "csv";
  }

  // CSV / semicolon table with recognizable header row
  const delim = detectDelimiter(first);
  if (first.includes(delim)) {
    const firstCells = parseCsvRecords(first, delim)[0] || [];
    if (firstCells.length >= 2) {
      const mappedCount = firstCells.filter(h => mapColumnHeader(h) !== null).length;
      if (mappedCount >= 2 || (mappedCount >= 1 && firstCells.some(h => mapColumnHeader(h) === "title"))) {
        return "csv";
      }
    }
  }

  return "list";
}

function createDraftFromRecord(
  rec: Record<string, unknown>,
  opts: BulkParseOptions,
): BulkDraftTicket {
  const warnings: string[] = [];
  const rawTitle = rec.title ?? rec.summary ?? rec.name ?? rec.task ?? rec.ticket ?? rec.subject ?? "";
  const title = String(rawTitle ?? "").trim();

  const rawPriority = rec.priority ?? rec.prio ?? rec.p ?? rec.severity ?? rec.urgency;
  const prioRes = normalizePriority(rawPriority, opts.defaultPriority);
  if (rawPriority !== undefined && String(rawPriority).trim() !== "" && !prioRes.matched) {
    warnings.push(`Unknown priority "${String(rawPriority).trim()}" → ${prioRes.value}`);
  }

  const rawStatus = rec.status ?? rec.state ?? rec.column ?? rec.stage;
  const statusRes = normalizeStatus(rawStatus, opts.statuses, opts.defaultStatus);
  if (rawStatus !== undefined && String(rawStatus).trim() !== "" && !statusRes.matched) {
    warnings.push(`Unknown status "${String(rawStatus).trim()}" → ${statusRes.value}`);
  }

  const repoVal = String(rec.repoPath ?? rec.repo_path ?? rec.repo ?? rec.folder ?? rec.path ?? "").trim() || opts.defaultRepoPath;

  return {
    rowId: nextBulkRowId(),
    include: true,
    title,
    description: String(rec.description ?? rec.desc ?? rec.details ?? rec.body ?? "").trim(),
    priority: prioRes.value,
    status: statusRes.value,
    acceptance: String(rec.acceptance ?? rec.acceptance_criteria ?? rec.ac ?? rec.dod ?? "").trim(),
    notes: String(rec.notes ?? rec.note ?? rec.comments ?? "").trim(),
    branch: String(rec.branch ?? rec.git_branch ?? "").trim(),
    repoPath: repoVal,
    owner: String(rec.owner ?? rec.assignee ?? rec.claimed_by ?? "").trim(),
    kind: String(rec.kind ?? rec.type ?? rec.issue_type ?? "task").trim() || "task",
    warnings,
  };
}

function parseJsonInput(raw: string, opts: BulkParseOptions): BulkParseResult {
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, "").trim());
    let list: unknown[] = [];
    if (Array.isArray(parsed)) {
      list = parsed;
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      const nested = obj.tasks ?? obj.tickets ?? obj.items ?? obj.issues;
      if (Array.isArray(nested)) {
        list = nested;
      } else {
        list = [obj];
      }
    }
    const drafts: BulkDraftTicket[] = list.map(item => {
      if (typeof item === "string") {
        return createDraftFromRecord({ title: item }, opts);
      }
      if (item && typeof item === "object") {
        return createDraftFromRecord(item as Record<string, unknown>, opts);
      }
      return createDraftFromRecord({ title: "" }, opts);
    });
    return { detectedFormat: "json", drafts };
  } catch (e: any) {
    return {
      detectedFormat: "json",
      drafts: [],
      error: `Invalid JSON: ${String(e?.message || e)}`,
    };
  }
}

function parseCsvInput(raw: string, opts: BulkParseOptions): BulkParseResult {
  const firstNonEmpty = raw.replace(/^\uFEFF/, "").split(/\r?\n/).find(l => l.trim().length > 0) || "";
  const delimiter = detectDelimiter(firstNonEmpty);
  const rows = parseCsvRecords(raw, delimiter);
  if (rows.length === 0) return { detectedFormat: "csv", drafts: [] };

  const headerRow = rows[0];
  const mappings: BulkColumnMapping[] = headerRow.map(h => ({
    header: h.trim(),
    field: mapColumnHeader(h),
  }));
  const hasHeader = mappings.some(m => m.field !== null);

  if (hasHeader) {
    const dataRows = rows.slice(1);
    const drafts = dataRows.map(cells => {
      const rec: Record<string, string> = {};
      mappings.forEach((m, idx) => {
        if (m.field && cells[idx] !== undefined) {
          rec[m.field] = cells[idx];
        }
      });
      return createDraftFromRecord(rec, opts);
    });
    return { detectedFormat: "csv", drafts, mappedColumns: mappings };
  }

  // Headerless TSV/CSV paste: col0 = title, col1 = priority or description, col2 = status or description
  const drafts = rows.map(cells => {
    const rec: Record<string, string> = { title: cells[0] || "" };
    if (cells[1]) {
      const maybePrio = normalizePriority(cells[1], opts.defaultPriority);
      if (maybePrio.matched) rec.priority = cells[1];
      else rec.description = cells[1];
    }
    if (cells[2]) {
      const maybeStatus = normalizeStatus(cells[2], opts.statuses, opts.defaultStatus);
      if (maybeStatus.matched) rec.status = cells[2];
      else rec.description = rec.description ? `${rec.description}\n${cells[2]}` : cells[2];
    }
    return createDraftFromRecord(rec, opts);
  });
  return { detectedFormat: "csv", drafts };
}

function parseInlineMetadata(
  rawLine: string,
  opts: BulkParseOptions,
): { title: string; priority: Priority; status: string } {
  let text = rawLine.trim();
  let priority: Priority = opts.defaultPriority;
  let status = normalizeStatus(undefined, opts.statuses, opts.defaultStatus).value;

  // Markdown checkbox: [ ] or [x]
  const checkMatch = text.match(/^\[([ xX])\]\s+(.*)$/);
  if (checkMatch) {
    if (checkMatch[1].toLowerCase() === "x") {
      const doneCol = opts.statuses.find(s => s.isDone);
      if (doneCol) status = doneCol.key;
    }
    text = checkMatch[2].trim();
  }

  // Inline priority prefix/tag: [P0], (P1), P1:, P2 -
  const prioPrefix = text.match(/^(?:\[(P[0-3])\]|\((P[0-3])\)|(P[0-3])[:\-])\s+(.*)$/i);
  if (prioPrefix) {
    const code = (prioPrefix[1] || prioPrefix[2] || prioPrefix[3]).toUpperCase() as Priority;
    priority = code;
    text = prioPrefix[4].trim();
  } else {
    const prioSuffix = text.match(/^(.*?)\s+(?:\[(P[0-3])\]|\((P[0-3])\))$/i);
    if (prioSuffix) {
      priority = (prioSuffix[2] || prioSuffix[3]).toUpperCase() as Priority;
      text = prioSuffix[1].trim();
    }
  }

  // Inline status hint: [status:review] or @review (only when matching a project status)
  const statusTag = text.match(/\[status:([^\]]+)\]/i);
  if (statusTag) {
    const res = normalizeStatus(statusTag[1], opts.statuses, status);
    if (res.matched) status = res.value;
    text = text.replace(statusTag[0], "").trim();
  }

  return { title: text, priority, status };
}

function parseListInput(raw: string, opts: BulkParseOptions): BulkParseResult {
  const lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);
  const drafts: BulkDraftTicket[] = [];
  let current: BulkDraftTicket | null = null;
  let currentIndent = 0;

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    // Skip markdown section headings (# Sprint 12)
    if (/^\s*#{1,6}\s+/.test(rawLine)) continue;

    const indent = rawLine.match(/^(\s*)/)?.[1].length || 0;
    const trimmed = rawLine.trim();
    const bulletMatch = trimmed.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);

    // Indented sub-bullet or indented continuation attaches to current ticket description/acceptance
    if (current && indent >= currentIndent + 2) {
      const subText = bulletMatch ? bulletMatch[1].trim() : trimmed;
      const acMatch = subText.match(/^(?:ac|acceptance)\s*:\s*(.*)$/i);
      if (acMatch) {
        current.acceptance = current.acceptance
          ? `${current.acceptance}\n- ${acMatch[1].trim()}`
          : `- ${acMatch[1].trim()}`;
      } else {
        const lineOut = bulletMatch ? `- ${subText}` : subText;
        current.description = current.description
          ? `${current.description}\n${lineOut}`
          : lineOut;
      }
      continue;
    }

    const content = bulletMatch ? bulletMatch[1] : trimmed;
    const meta = parseInlineMetadata(content, opts);
    if (!meta.title) continue;

    current = {
      rowId: nextBulkRowId(),
      include: true,
      title: meta.title,
      description: "",
      priority: meta.priority,
      status: meta.status,
      acceptance: "",
      notes: "",
      branch: "",
      repoPath: opts.defaultRepoPath,
      owner: "",
      kind: "task",
      warnings: [],
    };
    currentIndent = indent;
    drafts.push(current);
  }

  return { detectedFormat: "list", drafts };
}

export function parseBulkTickets(raw: string, opts: BulkParseOptions): BulkParseResult {
  const trimmed = (raw || "").trim();
  if (!trimmed) {
    return { detectedFormat: "list", drafts: [] };
  }
  const chosen: DetectedBulkFormat =
    opts.format && opts.format !== "auto" ? opts.format : detectInputFormat(trimmed);

  if (chosen === "json") return parseJsonInput(trimmed, opts);
  if (chosen === "csv") return parseCsvInput(trimmed, opts);
  return parseListInput(trimmed, opts);
}

export function evaluateBulkDrafts(
  drafts: BulkDraftTicket[],
  existingProjectTasks: Task[],
): BulkEvaluationSummary {
  const existingByTitle = new Map<string, string>();
  for (const t of existingProjectTasks) {
    const key = normalizeTitleKey(t.title);
    if (key && !existingByTitle.has(key)) {
      existingByTitle.set(key, t.id);
    }
  }

  const seenBatchTitles = new Set<string>();
  const rowsById: Record<string, EvaluatedBulkRow> = {};
  let readyCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  for (const row of drafts) {
    const key = normalizeTitleKey(row.title);
    const valid = key.length > 0;
    const error = valid ? undefined : "Title is required";
    const duplicateExistingId = valid ? existingByTitle.get(key) : undefined;
    const duplicateInBatch = valid ? seenBatchTitles.has(key) : false;
    if (valid) seenBatchTitles.add(key);

    const isDuplicate = Boolean(duplicateExistingId || duplicateInBatch);
    rowsById[row.rowId] = {
      rowId: row.rowId,
      valid,
      error,
      duplicateExistingId,
      duplicateInBatch,
      isDuplicate,
    };

    if (!valid) {
      invalidCount += 1;
    } else {
      if (isDuplicate) duplicateCount += 1;
      if (row.include) readyCount += 1;
    }
  }

  return { rowsById, readyCount, duplicateCount, invalidCount };
}

export function createEmptyBulkDraft(opts: Pick<BulkParseOptions, "defaultStatus" | "defaultPriority" | "defaultRepoPath">): BulkDraftTicket {
  return {
    rowId: nextBulkRowId(),
    include: true,
    title: "",
    description: "",
    priority: opts.defaultPriority,
    status: opts.defaultStatus,
    acceptance: "",
    notes: "",
    branch: "",
    repoPath: opts.defaultRepoPath,
    owner: "",
    kind: "task",
    warnings: [],
  };
}
