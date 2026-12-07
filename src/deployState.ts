import type { Deployment } from "./types";

export interface CommitDeploy { env: string; at: string; source: string; live: boolean }

/**
 * Deployments keyed by the commit hash they point at (SHA prefixes match either
 * way). `deployments` must be newest first: the first per environment is live.
 */
export function deploymentsByCommit(deployments: Deployment[], hashes: string[]): Map<string, CommitDeploy[]> {
  const out = new Map<string, CommitDeploy[]>();
  const seenEnv = new Set<string>();
  for (const d of deployments) {
    const live = !seenEnv.has(d.environment);
    seenEnv.add(d.environment);
    const sha = d.commitSha.toLowerCase();
    const hash = hashes.find(h => h.startsWith(sha) || sha.startsWith(h));
    if (!hash) continue;
    out.set(hash, [...(out.get(hash) || []), { env: d.environment, at: d.deployedAt, source: d.source, live }]);
  }
  return out;
}
