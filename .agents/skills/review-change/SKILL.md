---
name: review-change
description: Review a change in Jefecito before it is committed or merged. Use when asked to review, check, or sign off on changes, or before reporting a task as done.
---

# Review a change

Review against `AGENTS.md`. Report findings as: file:line, what is wrong, a concrete failure scenario, and the fix. Do not report style preferences linters do not enforce.

## 1. Gather the change
- Local work: `git status` and `git diff` (staged and unstaged). Inspect visually with `python scripts/visual-diff.py --open` when useful.
- A branch: `git log --oneline <base>..HEAD` and `git diff <base>...HEAD`.

## 2. Verify, do not trust
Run `python scripts/verify.py`. A change is not done while it fails or prints "NOT COMPLETE" for a check the change touches.

## 3. Correctness
- Behavior changes come with a test when practical; if not, document manual verification clearly.
- Task/project workflow changes preserve per-project status behavior and migrations.
- Tauri command, API, CLI, and UI contracts stay aligned.
- Git history/path handling degrades gracefully when repo path or git data is missing.
- Changes that rewire parts/data flow update `docs/ARCHITECTURE.md`.

## 4. Repository invariants
- No `.env`, API keys, tokens, DB files, or `api.json` in diffs.
- No destructive commands without explicit approval.
- No build artifacts/`node_modules`/`src-tauri/target` committed.

## 5. Commits
- Format `<type>(<scope>): <subject>` with types/scopes in `AGENTS.md`.
- Atomic commits; max 5 staged files (lockfiles/docs excluded); config not mixed with source.
- No AI/tool mentions in commit messages.

## 6. Verdict
End with one line: `ready`, `ready after fixes listed above`, or `not ready: <reason>`.
