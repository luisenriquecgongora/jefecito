import { ReactNode, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { renderMarkdown } from "./markdown";
import { diffLines, diffStats, foldUnchanged } from "./planDiff";
import { groupVersions, latestVersion, previousVersion, versionLabel } from "./planVersions";
import type { PlanVersion } from "./types";

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/**
 * The Plan tab's version strip: one subtab per plan (Plan 1, Plan 2...) with its amendments
 * (Amend 1.1, 1.2...) nested under the open one. The newest version shows `children` (the live
 * plan, with comments and edit); an older one shows its saved text. "Changes" shows what that
 * version added and removed against the one saved before it, with the reason given.
 */
export function PlanHistory({ taskId, stamp, children }: { taskId: string; stamp: string; children: ReactNode }) {
  const [versions, setVersions] = useState<PlanVersion[]>([]);
  const [pickedId, setPickedId] = useState<number | null>(null); // null = the newest
  const [showDiff, setShowDiff] = useState(false);
  const [texts, setTexts] = useState<Record<number, string>>({});

  useEffect(() => { setPickedId(null); setShowDiff(false); setTexts({}); setVersions([]); }, [taskId]);
  useEffect(() => {
    let live = true;
    api.listPlanVersions(taskId).then(list => { if (live) setVersions(list); }).catch(() => {});
    return () => { live = false; };
  }, [taskId, stamp]);

  const groups = useMemo(() => groupVersions(versions), [versions]);
  const latest = latestVersion(versions);
  const picked = versions.find(v => v.id === pickedId) ?? latest;
  const prev = picked ? previousVersion(versions, picked.id) : null;
  const isLatest = !!picked && picked.id === latest?.id;
  const needed = [picked && !isLatest ? picked.id : null, showDiff && picked ? picked.id : null, showDiff && prev ? prev.id : null]
    .filter((id): id is number => id !== null && texts[id] === undefined);

  useEffect(() => {
    let live = true;
    for (const id of needed) {
      api.getPlanVersion(id).then(v => { if (live && v) setTexts(t => ({ ...t, [id]: v.content ?? "" })); }).catch(() => {});
    }
    return () => { live = false; };
  }, [needed.join(",")]);

  if (versions.length < 1 || !picked) return <>{children}</>;
  const group = groups.find(g => g.major === picked.major) ?? groups[groups.length - 1];
  const pick = (v: PlanVersion) => setPickedId(v.id === latest?.id ? null : v.id);

  const pickedText = texts[picked.id];
  const prevText = prev ? texts[prev.id] : "";
  const diff = showDiff && pickedText !== undefined && prevText !== undefined ? foldUnchanged(diffLines(prevText, pickedText)) : null;
  const stats = diff ? diffStats(diff) : null;

  return (
    <div className="plan-history">
      <div className="plan-version-tabs" role="tablist" aria-label="Plan versions">
        {groups.map(g => (
          <button key={g.major} role="tab" aria-selected={g.major === group.major}
            className={`plan-version-tab${g.major === group.major ? " active" : ""}`}
            title={`${g.base ? versionLabel(g.base) : `Plan ${g.major}`}${g.amendments.length ? ` and ${g.amendments.length} amendment${g.amendments.length === 1 ? "" : "s"}` : ""}`}
            onClick={() => pick(g.latest)}>
            Plan {g.major}{g.amendments.length > 0 && <span className="plan-version-count">+{g.amendments.length}</span>}
          </button>
        ))}
      </div>
      {(group.amendments.length > 0 || versions.length > 1) && (
        <div className="plan-amend-row">
          {group.base && (
            <button className={`plan-amend-chip${picked.id === group.base.id ? " active" : ""}`} onClick={() => pick(group.base!)}>{versionLabel(group.base)}</button>
          )}
          {group.amendments.map(a => (
            <button key={a.id} className={`plan-amend-chip${picked.id === a.id ? " active" : ""}`} title={a.reason || "no reason given"} onClick={() => pick(a)}>
              {versionLabel(a)}
            </button>
          ))}
          {prev && (
            <button className={`plan-amend-chip plan-diff-toggle${showDiff ? " active" : ""}`} onClick={() => setShowDiff(d => !d)}
              title={`Show what ${versionLabel(picked)} changed against ${versionLabel(prev)}`}>
              ± Changes
            </button>
          )}
        </div>
      )}
      <div className="plan-version-meta muted">
        <strong>{versionLabel(picked)}</strong> · {when(picked.createdAt)} · {picked.author || "?"}/{picked.harness || "?"}
        {picked.reason ? <> · <span className="plan-version-reason">{picked.reason}</span></> : <> · <em>no reason given</em></>}
        {!isLatest && <> · <button className="link-button" onClick={() => setPickedId(null)}>back to the current plan</button></>}
      </div>
      {showDiff && prev ? (
        diff ? (
          <div className="plan-diff mono" aria-label={`Changes from ${versionLabel(prev)} to ${versionLabel(picked)}`}>
            <div className="plan-diff-head muted">{versionLabel(prev)} → {versionLabel(picked)}: <span className="plan-diff-add">+{stats!.added}</span> <span className="plan-diff-del">−{stats!.removed}</span></div>
            {diff.map((l, i) => l.kind === "skip"
              ? <div key={i} className="plan-diff-skip muted">⋯ {l.count} unchanged line{l.count === 1 ? "" : "s"}</div>
              : <div key={i} className={`plan-diff-line ${l.kind}`}><span className="plan-diff-sign">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}</span>{l.text || " "}</div>)}
          </div>
        ) : <div className="muted" style={{ fontSize: 12 }}>Loading changes…</div>
      ) : isLatest ? (
        children
      ) : pickedText === undefined ? (
        <div className="muted" style={{ fontSize: 12 }}>Loading {versionLabel(picked)}…</div>
      ) : (
        <div className="markdown-body plan-old-version" dangerouslySetInnerHTML={{ __html: renderMarkdown(pickedText) }} />
      )}
    </div>
  );
}
