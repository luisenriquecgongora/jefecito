"""Claude Code PostToolUse hook: store an approved plan (ExitPlanMode) in the Jefecito ticket's Plan tab.

Jefecito starts every ticket terminal with JEFECITO_TASK_ID set, so the hook knows the ticket.
Outside a ticket terminal, or when the CLI fails, it does nothing: it never blocks the agent.

Install (user settings, ~/.claude/settings.json), next to any hooks you already have:
  "hooks": {"PostToolUse": [{"matcher": "ExitPlanMode", "hooks": [
    {"type": "command", "command": "python \"<jefecito>/scripts/agent-hooks/plan_to_ticket.py\""}]}]}
"""
import json
import os
import pathlib
import subprocess
import sys

CLI = pathlib.Path(__file__).resolve().parents[2] / "cli" / "jefecito.py"


def plan_from_event(event):
    """The plan text from a PostToolUse event, or '' when it is not an ExitPlanMode call with a plan."""
    if not isinstance(event, dict) or event.get("tool_name") != "ExitPlanMode":
        return ""
    plan = (event.get("tool_input") or {}).get("plan") or ""
    return plan if isinstance(plan, str) else ""


def main():
    task_id = os.environ.get("JEFECITO_TASK_ID", "").strip()
    try:
        event = json.load(sys.stdin)
    except Exception:
        return 0
    plan = plan_from_event(event)
    if not task_id or not plan.strip():
        return 0
    try:
        subprocess.run([sys.executable, str(CLI), "plan", task_id, "--file", "-", "--actor", "agent", "--harness", "claude"],
                       input=plan, text=True, encoding="utf-8", capture_output=True, timeout=20,
                       env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    except Exception:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
