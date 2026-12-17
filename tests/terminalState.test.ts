import test from "node:test";
import assert from "node:assert/strict";
import { briefForOtherTicket, attentionSummary, chunksAfterSnapshot, clipboardKey, freeShell, handoffPrompt, handoffTarget, HARNESS_LAUNCHERS, launchKeystrokes, liveStatus, pasteHasText, withRunning, foldStoppedTerminal, filterByLiveState, hiddenLiveIds, terminalsToStop } from "../src/terminalState.ts";

test("chunks already in the snapshot are dropped, later ones kept in order", () => {
  const pending = [
    { taskId: "T", offset: 10, data: "b" },
    { taskId: "T", offset: 0, data: "a" },
    { taskId: "T", offset: 12, data: "c" },
    { taskId: "U", offset: 20, data: "other ticket" },
  ];
  assert.deepEqual(chunksAfterSnapshot("T", 10, pending).map(c => c.data), ["b", "c"]);
  assert.deepEqual(chunksAfterSnapshot("T", 0, pending).map(c => c.data), ["a", "b", "c"]);
  assert.deepEqual(chunksAfterSnapshot("T", 99, pending), []);
});

test("launching a harness types its command and Enter", () => {
  assert.equal(launchKeystrokes(" claude "), "claude\r");
  assert.ok(HARNESS_LAUNCHERS.some(h => h.key === "agy" && h.command.includes("--mode auto")));
});

test("running set adds once and removes", () => {
  assert.deepEqual(withRunning([], "T", true), ["T"]);
  assert.deepEqual(withRunning(["T"], "T", true), ["T"]);
  assert.deepEqual(withRunning(["T", "U"], "T", false), ["U"]);
});

test("terminal windows carry their ticket in the label", async () => {
  const { taskIdFromWindowLabel, terminalWindowTitle } = await import("../src/terminalState.ts");
  assert.equal(taskIdFromWindowLabel("terminal-JEF-1A2B"), "JEF-1A2B");
  assert.equal(taskIdFromWindowLabel("main"), null);
  assert.equal(taskIdFromWindowLabel(undefined), null);
  assert.equal(terminalWindowTitle("JEF-1", "Fix login"), "JEF-1 · Fix login · Terminal");
  assert.ok(terminalWindowTitle("JEF-1", "x".repeat(80)).includes("..."));
});

test("start-with-prompt quotes the instruction for each shell and harness", async () => {
  const { defaultPromptMode, promptLaunchCommand, quoteForShell } = await import("../src/terminalState.ts");
  assert.equal(defaultPromptMode({ startedAt: null, notes: "" }), "prompt");
  assert.equal(defaultPromptMode({ startedAt: "2026-12-09", notes: "" }), "continuation", "started, creation time unknown");
  assert.equal(defaultPromptMode({ createdAt: "2026-12-09T08:00:00Z", startedAt: "2026-12-09T09:30:00Z" }), "continuation", "picked up later");
  // Born in progress with only background notes (e.g. carrying over uncommitted work): nothing to resume yet.
  const carried = { createdAt: "2026-12-16T08:40:28.867Z", startedAt: "2026-12-16T08:40:28.867Z", notes: "Recovered from the uncommitted checkout; real branch feat/x" };
  assert.equal(defaultPromptMode(carried), "prompt");
  assert.equal(defaultPromptMode(carried, 1), "continuation", "an agent session already ran on it");
  assert.equal(defaultPromptMode({ ...carried, stepDone: 2 }), "continuation", "steps already done");
  assert.equal(defaultPromptMode({ ...carried, notes: "Resume point: finish the migration test" }), "continuation");
  assert.equal(defaultPromptMode({ startedAt: null, notes: "[x] did y" }), "prompt", "notes alone are context, not progress");

  assert.equal(quoteForShell("it's", "powershell.exe"), "'it''s'");
  assert.equal(quoteForShell("it's", "/bin/bash"), "'it'\\''s'");
  assert.equal(quoteForShell('say "hi"', "cmd.exe"), '"say ""hi"""');

  const path = "C:\\Users\\me\\.jefecito\\prompts\\JEF-1.md";
  const claude = promptLaunchCommand("claude", "powershell.exe", path)!;
  assert.ok(claude.startsWith("claude '") && claude.includes(path) && !claude.includes('"'), claude);
  assert.ok(promptLaunchCommand("agy", "pwsh.exe", path)!.startsWith("agy --mode auto -i '"));
  assert.ok(promptLaunchCommand("codex", "/bin/zsh", "/home/me/p.md")!.startsWith("codex '"));
  assert.equal(promptLaunchCommand("unknown", "bash", path), null);
});

test("tail snapshots compare by what the board shows", async () => {
  const { sameTails } = await import("../src/terminalState.ts");
  const t = (lines: string[], state = "working", harness: string | null = "Claude", quietSecs = 0) => ({ lines, state, harness, quietSecs }) as any;
  assert.ok(sameTails({ A: t(["x", "y"]) }, { A: t(["x", "y"], "working", "Claude", 9) }), "quiet time alone is ignored");
  assert.ok(!sameTails({ A: t(["x"]) }, { A: t(["x", "y"]) }));
  assert.ok(!sameTails({ A: t(["x"]) }, { A: t(["x"], "waiting") }));
  assert.ok(!sameTails({ A: t(["x"]) }, { A: t(["x"], "working", "Codex") }));
  assert.ok(!sameTails({ A: t(["x"]) }, { B: t(["x"]) }));
  assert.ok(!sameTails({}, { A: t([]) }));
});

test("live status badges and the board summary", async () => {
  const { attentionSummary, liveStatus } = await import("../src/terminalState.ts");
  const t = (state: string, harness: string | null) => ({ lines: [], state, harness, quietSecs: 5 }) as any;
  assert.equal(liveStatus(t("waiting", "Claude")).label, "Claude · needs you");
  assert.equal(liveStatus(t("plan", "Codex")).label, "Codex · plan ready");
  assert.equal(liveStatus(t("working", null)).label, "Shell · working");
  assert.equal(liveStatus(t("idle", null)).label, "Shell open");
  assert.equal(liveStatus(t("idle", "Antigravity")).tone, "idle");
  const tails = { A: t("waiting", "Claude"), B: t("plan", "Codex"), C: t("waiting", "agy"), OTHER: t("working", "Claude") };
  assert.deepEqual(attentionSummary(tails, ["A", "B", "C", "D"]), { working: 0, waiting: 2, plan: 1, limit: 0, idle: 0 });
});

test("verify preset asks for evidence against acceptance criteria", async () => {
  const { presetPrompt, verificationPrompt } = await import("../src/terminalState.ts");
  const v = verificationPrompt("ID: JEF-1\nTitle: Fix login", "JEF-1");
  assert.ok(v.startsWith("ID: JEF-1"));
  assert.ok(v.includes("Acceptance Criteria") && v.includes("jefecito review JEF-1") && v.includes("jefecito block JEF-1"));
  const asked: string[] = [];
  const fmt = (m: string) => { asked.push(m); return `<${m}>`; };
  assert.equal(presetPrompt("continuation", fmt, "JEF-1"), "<continuation>");
  assert.ok(presetPrompt("verify", fmt, "JEF-1").startsWith("<ref>"));
  assert.deepEqual(asked, ["continuation", "ref"]);
});

test("the last harness per ticket is remembered for resuming", async () => {
  const { lastHarness, rememberHarness, RESUME_LAUNCHERS } = await import("../src/terminalState.ts");
  const data: Record<string, string> = {};
  const store = { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
  rememberHarness(store, { A: { harness: "Claude" }, B: { harness: null } });
  rememberHarness(store, { B: { harness: "Codex" } });
  rememberHarness(store, { A: { harness: null } });
  assert.equal(lastHarness(store, "A"), "Claude", "a quiet shell does not forget the harness");
  assert.equal(lastHarness(store, "B"), "Codex");
  assert.equal(lastHarness(store, "C"), null);
  data["jefecito.lastHarness"] = "not json";
  assert.equal(lastHarness(store, "A"), null);
  assert.deepEqual(RESUME_LAUNCHERS.map(r => r.last), ["claude --continue", "codex resume --last", "agy --mode auto --continue", "opencode --continue", "emiliano chat --policy local --provider ollama", "grok --continue"]);
});

test("Emiliano (Local) harness supports model selection and assigned ticket routing", async () => {
  const { startCommand, promptLaunchCommand, resumeCommand, defaultHarnessKey } = await import("../src/terminalState.ts");
  assert.equal(startCommand("emiliano", undefined, "qwen2.5-coder:3b"), "emiliano chat --policy local --provider ollama --model qwen2.5-coder:3b");
  assert.equal(startCommand("emiliano"), "emiliano chat --policy local --provider ollama");
  assert.ok(promptLaunchCommand("emiliano", "powershell.exe", "C:\\p\\t.md", undefined, "llama3.2:3b")?.includes("--policy local --provider ollama --model llama3.2:3b"));
  assert.equal(resumeCommand("emiliano", null, undefined, "qwen2.5-coder:3b"), "emiliano chat --policy local --provider ollama --model qwen2.5-coder:3b");
  assert.equal(defaultHarnessKey([], "Claude", "emiliano"), "emiliano");
  assert.equal(defaultHarnessKey([], "Claude", "local"), "emiliano");
});

test("terminal uses VS Code's dark palette and contrast", async () => {
  const { TERMINAL_OPTIONS, TERMINAL_THEME } = await import("../src/terminalState.ts");
  const keys = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
  for (const k of [...keys, ...keys.map(k => "bright" + k[0].toUpperCase() + k.slice(1))]) {
    assert.match((TERMINAL_THEME as any)[k], /^#[0-9A-F]{6}$/, k);
  }
  assert.equal(TERMINAL_THEME.red, "#CD3131");
  assert.equal(TERMINAL_OPTIONS.minimumContrastRatio, 4.5);
  assert.ok(TERMINAL_OPTIONS.allowProposedApi, "required by the Unicode 11 addon");
});

test("start, send and resume name the ticket's own conversation", async () => {
  const { defaultHarnessKey, promptLaunchCommand, resumeCommand, startCommand } = await import("../src/terminalState.ts");
  const id = "0ff4d9ba-ad1b-46fe-9312-669ffcab8b84";
  assert.equal(startCommand("claude", id), `claude --session-id ${id}`);
  assert.equal(startCommand("agy", ""), "agy --mode auto");
  assert.equal(startCommand("codex"), "codex");
  assert.ok(promptLaunchCommand("claude", "powershell.exe", "C:/p.md", id)!.startsWith(`claude --session-id ${id} '`));
  assert.ok(promptLaunchCommand("agy", "powershell.exe", "C:/p.md", id)!.startsWith("agy --mode auto -i '"), "only Claude can take a chosen id");

  assert.equal(resumeCommand("claude", id), `claude --resume ${id}`);
  assert.equal(resumeCommand("codex", id), `codex resume ${id}`);
  assert.equal(resumeCommand("agy", id), `agy --mode auto --conversation ${id}`);
  assert.equal(resumeCommand("agy", null), "agy --mode auto --continue", "unknown id: the folder's most recent");
  assert.equal(resumeCommand("claude", "x; rm -rf /"), "claude --continue", "ids that are not plain are never typed");
  assert.equal(resumeCommand("claude", id, "unused"), `claude --session-id ${id}`, "never saved by Claude: start it fresh under the same id");
  assert.equal(resumeCommand("claude", id, "launched"), `claude --resume ${id}`);
  assert.equal(resumeCommand("codex", id, "unused"), `codex resume ${id}`, "only Claude sessions can be unused");

  const s = (harness: string) => ({ harness, sessionId: "", taskId: "T", cwd: "", startedAt: "", updatedAt: "", source: "" });
  assert.equal(defaultHarnessKey([s("agy"), s("claude")], "Claude"), "agy", "the ticket's latest recorded session wins");
  assert.equal(defaultHarnessKey([], "Codex"), "codex");
  assert.equal(defaultHarnessKey([], null), "claude");
});

test("clipboard shortcuts go to the browser, other keys to the shell", () => {
  const k = (key: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean } = {}, type = "keydown") =>
    ({ type, key, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: !!mods.meta });
  assert.equal(clipboardKey(k("v", { ctrl: true }), false), "paste", "Ctrl+V pastes instead of sending ^V");
  assert.equal(clipboardKey(k("V", { ctrl: true, shift: true }), false), "paste");
  assert.equal(clipboardKey(k("Insert", { shift: true }), false), "paste");
  assert.equal(clipboardKey(k("c", { ctrl: true }), true), "copy", "Ctrl+C copies a selection");
  assert.equal(clipboardKey(k("c", { ctrl: true }), false), null, "Ctrl+C without a selection still interrupts");
  assert.equal(clipboardKey(k("C", { ctrl: true, shift: true }), false), "copy");
  assert.equal(clipboardKey(k("v", { ctrl: true }, "keyup"), false), null);
  assert.equal(clipboardKey(k("v", { ctrl: true, alt: true }), false), null, "Ctrl+Alt+V stays with the shell");
  assert.equal(clipboardKey(k("v"), false), null);
});

test("a paste without text is an image for the harness", () => {
  assert.equal(pasteHasText(["text/plain"]), true);
  assert.equal(pasteHasText(["Files", "image/png"]), false);
  assert.equal(pasteHasText([]), false);
});

test("a stuck harness hands over to Claude, or to Codex when Claude is stuck", () => {
  assert.equal(handoffTarget("agy"), "claude");
  assert.equal(handoffTarget("codex"), "claude");
  assert.equal(handoffTarget("claude"), "codex");
});

test("the hand-off message keeps the ticket prompt and points at the saved conversation", () => {
  const m = handoffPrompt("Continue PLA-1.\n", "C:/db/handoffs/PLA-1-agy.md", "Antigravity");
  assert.ok(m.startsWith("Continue PLA-1.\n\n## Hand-off"));
  assert.ok(m.includes("previous agent (Antigravity)"));
  assert.ok(m.includes("\n\nC:/db/handoffs/PLA-1-agy.md\n\n"));
  assert.ok(m.includes("Do not redo finished work"));
});

test("a limit shows on the card and counts on the board", () => {
  const t = { lines: ["You've hit your usage limit"], state: "limit" as const, quietSecs: 30, harness: "Antigravity" };
  assert.equal(liveStatus(t).label, "Antigravity · limit reached");
  assert.match(liveStatus(t).title, /hand the ticket/);
  assert.equal(attentionSummary({ A: t }, ["A"]).limit, 1);
});

test("a launch first stops a harness that would swallow the command", async () => {
  const sent: string[] = [];
  let running: string | null = "Antigravity";
  const stopped = await freeShell(async () => running, async k => { sent.push(k); if (sent.length === 2) running = null; }, async () => {});
  assert.equal(stopped, "Antigravity");
  assert.deepEqual(sent, ["\x03", "\x03"]);
});

test("an idle shell gets no extra keys", async () => {
  const sent: string[] = [];
  assert.equal(await freeShell(async () => null, async k => { sent.push(k); }, async () => {}), null);
  assert.deepEqual(sent, []);
});

test("a harness that will not exit blocks the launch", async () => {
  const agySent: string[] = [];
  await assert.rejects(freeShell(async () => "Antigravity", async k => { agySent.push(k); }, async () => {}), /still running .* nothing was sent/);
  assert.deepEqual(agySent, ["\x03", "\x03", "\x04"], "Antigravity uses Ctrl+D instead of leaking /quit into PowerShell");
  const claudeSent: string[] = [];
  await assert.rejects(freeShell(async () => "Claude", async k => { claudeSent.push(k); }, async () => {}), /still running .* nothing was sent/);
  assert.deepEqual(claudeSent, ["\x03", "\x03", "/quit\r"]);
});

test("a stopped terminal folds to one bar until its output is asked for", () => {
  assert.equal(foldStoppedTerminal("exited", false), true);
  assert.equal(foldStoppedTerminal("exited", true), false);
  assert.equal(foldStoppedTerminal("running", false), false);
  assert.equal(foldStoppedTerminal("connecting", false), false);
});

test("header live chips filter the board and name tickets the view hides", () => {
  const tail = (state: "working" | "waiting" | "idle") => ({ lines: [], state, quietSecs: 0, harness: "Claude" });
  const tails = { A: tail("waiting"), B: tail("idle"), C: tail("waiting"), D: tail("waiting") };
  const shown = [{ id: "A" }, { id: "B" }, { id: "E" }];
  assert.deepEqual(filterByLiveState(shown, tails, "waiting").map(t => t.id), ["A"]);
  assert.deepEqual(filterByLiveState(shown, tails, null).map(t => t.id), ["A", "B", "E"], "no filter keeps everything");
  // C is on the board but archived/folded; D is not on this board at all.
  assert.deepEqual(hiddenLiveIds(tails, ["A", "B", "C", "E"], ["A", "B", "E"], "waiting"), ["C"]);
});

test("closing or archiving stops only the terminals that are open", () => {
  const tails = { A: { lines: [], state: "idle" as const, quietSecs: 0, harness: null } };
  assert.deepEqual(terminalsToStop(["A", "B", "C"], tails, ["C"]), ["A", "C"]);
  assert.deepEqual(terminalsToStop(["B"], tails, []), [], "no terminal, nothing to stop");
});

test("OpenCode and Grok start, take a first prompt and resume", async () => {
  const m = await import("../src/terminalState.ts");
  assert.equal(m.startCommand("opencode"), "opencode");
  assert.equal(m.startCommand("grok"), "grok");
  assert.match(m.promptLaunchCommand("opencode", "powershell", "C:/p.md")!, /^opencode --prompt /);
  assert.match(m.promptLaunchCommand("grok", "powershell", "C:/p.md")!, /^grok /);
  assert.equal(m.resumeCommand("opencode"), "opencode --continue");
  assert.equal(m.resumeCommand("opencode", "ses_abc"), "opencode --session ses_abc");
  assert.equal(m.resumeCommand("grok"), "grok --continue");
  assert.equal(m.resumeCommand("grok", "1234-abcd"), "grok --resume 1234-abcd");
});

test("wheel accumulator handles smooth trackpad deltas, notched ticks and direction flips", async () => {
  const { createWheelAccumulator } = await import("../src/terminalState.ts");
  const acc = createWheelAccumulator(32, 6);
  // Small trackpad events (< 50px) accumulate instead of being swallowed like xterm 6.0.0.
  assert.equal(acc.consume(-12, 0, 30), 0);
  assert.equal(acc.consume(-12, 0, 30), 0);
  assert.equal(acc.consume(-12, 0, 30), -1);
  // Reversing direction drops leftover negative remainder immediately.
  assert.equal(acc.consume(32, 0, 30), 1);
  // Notched Windows wheel tick (100px) yields 3 steps, and large bursts cap at 6.
  assert.equal(acc.consume(100, 0, 30), 3);
  assert.equal(acc.consume(500, 0, 30), 6);
  // Line and page delta modes.
  assert.equal(acc.consume(-2, 1, 30), -2);
  assert.equal(acc.consume(1, 2, 24), 6, "page scroll is capped at maxSteps");
});

test("wheel report sequences match OpenCode SGR mouse mode, alt-screen arrows and normal scrollback", async () => {
  const { wheelCellCoords, wheelReportSequence } = await import("../src/terminalState.ts");
  // Normal buffer with mouse off -> null so xterm Viewport scrolls locally (Claude / shell).
  assert.equal(
    wheelReportSequence({ steps: -3, col: 10, row: 5, mouseMode: "none", sgrMouse: false, altScreen: false, appCursor: false }),
    null,
  );
  // OpenCode: ANY mouse mode + SGR 1006 -> emits one SGR wheel report per step.
  assert.equal(
    wheelReportSequence({ steps: -2, col: 15, row: 8, mouseMode: "any", sgrMouse: true, altScreen: true, appCursor: false }),
    "\x1b[<64;15;8M\x1b[<64;15;8M",
  );
  assert.equal(
    wheelReportSequence({ steps: 1, col: 15, row: 8, mouseMode: "any", sgrMouse: true, altScreen: true, appCursor: false, ctrlKey: true }),
    "\x1b[<81;15;8M",
  );
  // Alt screen without mouse capture -> Up/Down cursor keys respecting DECCKM.
  assert.equal(
    wheelReportSequence({ steps: -2, col: 1, row: 1, mouseMode: "none", sgrMouse: false, altScreen: true, appCursor: false }),
    "\x1b[A\x1b[A",
  );
  assert.equal(
    wheelReportSequence({ steps: 1, col: 1, row: 1, mouseMode: "none", sgrMouse: false, altScreen: true, appCursor: true }),
    "\x1bOB",
  );
  // Sub-step accumulation returns "" (swallow DOM wheel without emitting yet).
  assert.equal(
    wheelReportSequence({ steps: 0, col: 5, row: 5, mouseMode: "any", sgrMouse: true, altScreen: true, appCursor: false }),
    "",
  );
  // Coordinates clamp to 1..cols / 1..rows.
  assert.deepEqual(wheelCellCoords(150, 60, { left: 100, top: 20, width: 200, height: 100 }, 80, 25), { col: 21, row: 11 });
  assert.deepEqual(wheelCellCoords(0, 0, { left: 100, top: 20, width: 200, height: 100 }, 80, 25), { col: 1, row: 1 });
  assert.deepEqual(wheelCellCoords(999, 999, { left: 100, top: 20, width: 200, height: 100 }, 80, 25), { col: 80, row: 25 });
});

test("terminal writer serializes async writes and coalesces queued ?1003h motion packets", async () => {
  const { createTerminalWriter } = await import("../src/terminalState.ts");
  const sent: string[] = [];
  const gates: Array<() => void> = [];
  const writer = createTerminalWriter(data => new Promise<void>(resolve => {
    sent.push(data);
    gates.push(resolve);
  }));
  writer.send("\x1b[<35;1;1M"); // in-flight immediately
  writer.send("\x1b[<35;2;2M"); // queued motion
  writer.send("\x1b[<35;3;3M"); // replaces previous queued motion
  writer.send("\x1b[<64;3;3M"); // wheel up MUST NOT be dropped
  writer.send("a");             // keystroke MUST stay in order
  assert.deepEqual(sent, ["\x1b[<35;1;1M"]);
  gates.shift()!();
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(sent, ["\x1b[<35;1;1M", "\x1b[<35;3;3M\x1b[<64;3;3Ma"]);
  gates.shift()!();
  writer.dispose();
});

test("briefForOtherTicket catches another ticket's brief before Send", () => {
  const otherBrief = "# CONTINUATION & HANDOFF PROMPT — PLA-A90DFD56\nYou are resuming work on PLA-A90DFD56.";
  assert.deepEqual(briefForOtherTicket(otherBrief, "PLA-4B98F727"), ["PLA-A90DFD56"]);
  assert.deepEqual(briefForOtherTicket(otherBrief, "PLA-A90DFD56"), [], "its own brief is fine");
  assert.deepEqual(briefForOtherTicket("Work on PLA-4B98F727; it depends on PLA-A90DFD56.", "PLA-4B98F727"), [], "naming this ticket is enough");
  assert.deepEqual(briefForOtherTicket("fix the login bug", "PLA-4B98F727"), [], "no ticket named: free text is allowed");
});
