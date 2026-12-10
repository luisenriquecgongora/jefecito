import { useEffect, useState } from "react";
import { api } from "./api";
import { ProjectStatus, Task } from "./types";
import { TerminalPanel } from "./TerminalPanel";
import { formatTaskCopyText } from "./ticketUpdates";
import { presetPrompt, PromptMode } from "./terminalState";

/** The ticket's prompt for a mode, with the same context the main window uses (project, events, commits, gates). */
async function buildTicketPrompt(task: Task, mode: PromptMode): Promise<string> {
  const [projects, events, gitHistory, approvals] = await Promise.all([
    api.listProjects(),
    api.events(task.id).catch(() => []),
    api.gitHistory(task.id).catch(() => []),
    api.listTaskApprovals(task.id).catch(() => []),
  ]);
  const project = projects.find(p => p.id === task.projectId) || null;
  const statusMap: Record<string, ProjectStatus> = {};
  for (const st of project?.statuses || []) statusMap[st.key] = st;
  return presetPrompt(mode, m => formatTaskCopyText(task, m, { project, statusMap, events, gitHistory, approvals }), task.id);
}

/** What a stand-alone terminal window renders: the ticket's shell filling the window. */
export function TerminalWindow({ taskId }: { taskId: string }) {
  const [task, setTask] = useState<Task | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.getTask(taskId)
      .then(t => (t ? setTask(t) : setError(`Ticket ${taskId} not found`)))
      .catch(e => setError(String(e?.message || e)));
  }, [taskId]);
  return (
    <div className="terminal-window">
      <div className="terminal-window-head">
        <span className="mono muted">{taskId}</span>
        <span className="terminal-window-title">{task?.title || ""}</span>
      </div>
      {error && <div className="terminal-error">{error}</div>}
      {task && (
        <TerminalPanel
          task={task}
          standalone
          onRunningChange={() => {}}
          buildPrompt={async mode => buildTicketPrompt((await api.getTask(task.id)) || task, mode)}
        />
      )}
    </div>
  );
}
