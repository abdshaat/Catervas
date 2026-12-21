#!/usr/bin/env node
// A scripted stand-in for a real harness. It speaks the Agent Client Protocol
// over standard input and output so that Catervas can be tested without a model or
// an account. It deliberately shares no code with Catervas's own ACP client.
//
// What it does depends on the first word of the prompt:
//   stream <count> <ms>   send <count> chunks, <ms> apart
//   env <NAME>            reply with the value of an environment variable
//   home | cwd            reply with HOME or the working directory
//   write <file> <text>   write a file under HOME
//   read <file>           read a file under HOME
//   tool                  ask permission, then report a tool run
//   longtool <chars>      the same, with a tool whose name is that many characters long
//   tool-long             ask permission for a long command, with a very long answer label
//                         such as real harnesses give ("Yes, and don't ask again for ...")
//   tool-left-running     start a tool, never finish it, and end the reply
//   tool-until-stopped    start a command and keep it and the reply going until the reply is stopped, as an
//                         agent's own script does while it calls Catervas's tools over HTTP
//   connectors            reply with the connectors this conversation was given
//   skills                reply with the names of the skills in the profile
//   whoami                reply with how the harness was signed in, if it was
//   model                 reply with the model this conversation is set to
//   effort                reply with the effort this conversation is set to
//   mode                  reply with the mode this conversation is in
//   plan <text>           in plan mode, ask to leave it with the plan; the answer picks the next mode
//   needs-sign-in ...     refused with "Authentication required" until signed in, then answered as usual
//   git-credential <url>  ask git which sign-in it would use for that address
//   use-connector         call the first connector this conversation was given
//   exists <path>         say whether a file or folder can be seen at that path
//   listen                start a small web server on PORT and reply with the port
//   What are you?         answer with the name that a line "Your name is <name>." in its instructions file or its
//                         system prompt gives, as Goose does with Cato's name line, or else "I am the stand-in harness."
//   listen-with-helper    the same, plus a helper port outside the agent's block, as
//                         dev tools open for a debugger; replies "<PORT> <helper port>"
//   spend <dollars>       report what the conversation has cost so far, a running total, as Claude Code's bridge does
//   subagent <words>      start a subagent with Claude Code's Agent tool and wait for it: its thought, one command, its
//                         words and its SubagentHandback report come marked with the Agent call
//                         (_meta.claudeCode.parentToolUseId), the last update of its command without the mark, as Claude
//                         Code's helper sends them (claude-agent-acp 0.102.0, Claude Code 2.1.329)
//   subagent-background <ms> [fail]  start a subagent in the background: the Agent call finishes at once with an agent
//                         id, the reply ends, the subagent works for <ms>, then its end is written to the conversation's
//                         record and the harness takes the conversation up by itself; with "fail" its command fails
//   delegate <ms> [model] [fail|stop]  start a helper as Cato's (goose-acp 1.62.0's) delegate tool does: the call
//                         finishes at once with "Delegated to subagent <id>" and _meta.goose.subagentSessionId, the helper
//                         works for <ms> while the turn waits, its steps go only into its record, which
//                         _goose/unstable/session/export gives, and its start and end come as Goose's own status notices
//                         to a client that declared them; "fail" ends it failed, "stop" ends the turn with no end notice,
//                         "ask" makes the helper ask before its command, in the lead's conversation under a call id of
//                         its own, as goose-acp 1.62.0 forwards a helper's question in mode "approve"
//   plan-steps <a> | <b>  report a list of steps, as a harness's plan does; "[x] a" is done and "[>] a" under way
//   remember <words>      keep the words as part of this conversation
//   recall                reply with everything this conversation was told to remember
//   spawn                 start a long-lived child process and reply with its pid
//   spawn-detached        the same, but the child cuts itself loose from the harness
//   listen-detached       start a web server on PORT in such a cut-loose child
//   crash                 exit with code 3
//   workspace             reply with the note on the workspace this conversation's first
//                         message ended with, or "no workspace note"
//   anything else         echo it back
//
// A message that is a step of a job (it names the finish_step tool and gives a
// code) is answered as a line in the step's instructions says, "fake: <what to
// do>, <what to do the next time this step is sent>, ...":
//   done | yes | no | failed [summary]   report the step with that result
//   forget                 end the reply without reporting
//   old-code               report with a code that is not this step's
//   wrong-result           report a result the step cannot have, then end
//   slow <ms>              work for that long, then report done
//   until <file>           work until a file of that name is in this harness's folder (.fake), then report done;
//                          a test makes the file when it is ready, so the step does not depend on a busy computer's speed
//   hang                   work until the reply is stopped
//   describe               report done, with a summary saying the conversation's model, the names of its
//                          connectors, and the skills paths the message named, as JSON
//   ask-first              ask permission to use finish_step, as a harness set to ask does
//   search <words>         search the web as Claude Code does: a "fetch" tool call, asked for when set to ask
//   ask-other              ask permission for another connector's tool of the same name
//   crash                  exit with code 3
//   once <name> <what>     do <what> the first time any step with this line is sent, counted by the name, and
//                          report "done" (or "yes") every time after that, even for a step sent anew
//   count <name> <n>       answer "yes" the first n times any step with this line is sent, counted across steps and
//                          conversations by the name, and "no" after that, as a loop's question is answered
//   refused <status> [words]  fail the reply as Claude Code does when the model call is refused: "Internal
//                          error", with "API Error: <status> <words>" beside it
// With no such line it reports "done", or "yes" to a yes-or-no question. The
// last thing listed is done again if the step is sent more times than listed.
//
// A step of Catervas's judge (it asks for judge_change) is answered as the line
// "judge: <verdict>, <verdict the next time>, ..." in the card's words says,
// counted by the card: accept, refuse, or forget (report with no answer). With
// no such line it accepts. It names every check as met, and each check whose
// words say "screen" as one to try on a screen. A step of Catervas's evaluator
// (it asks for mark_acceptance_check) saves a screenshot for each check in
// shots/ of its folder and marks the check passed, or failed when the check's
// words say "finds it failed".
//
// In a workspace it also has the workspace connector. "catervas <what to do>"
// at the start of a message uses one of its tools, and so does a line
// "fake: <what to do>" in something Catervas sent it (a message that opens with
// "From Catervas:"). In such a line, several things to do in one reply are
// separated by " ; ". What to do:
//   read-goal                         call read_goal
//   goal <state> <words>              call report_goal
//   board                             call read_task_board
//   comment <card> | <words>          call comment_on_board_card
//   give <card> | <to>                call change_board_card with given_to
//   quiet                             end the reply without using a tool
//   slow <ms>                         work for that long
//   after <ms> <what to do>           work for that long, then do it
//   hang                              work until the reply is stopped
//   ask-first <what to do>            ask permission first, as a harness set to ask does
//   ask-other <what to do>            the same, for another connector's tool of the same name
//   ask-shell <what to do>            ask as for a shell command whose text holds the tool's name
// What Catervas sends is answered from the list in the first such message that
// had one, and with no list it gets no answer.
//
// A file named "notice-repeats" in its folder makes it keep, on disk, everything
// Catervas has sent it. When it is then sent the same thing a second time, as a
// real harness would be if Catervas handed one notice over twice, it says
// "repeat: I was sent this before." in its reply and does nothing else about
// it, so that a test can see the repeat.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import readline from "node:readline";

let nextSession = 1;
// Like a real harness, this one keeps each conversation on disk in its own
// home, and can pick one up again after it has been restarted. A file named
// "no-resume" in its folder makes it behave like a harness that cannot.
const fakeHome = path.join(process.env.HOME ?? "", ".fake");
const sessionsDir = path.join(fakeHome, "sessions");
const canLoad = !fs.existsSync(path.join(fakeHome, "no-resume"));
// A file named "no-system-prompt" makes the harness say it takes no system prompt, as Codex does.
// A file named "needs-setup" makes it behave as Hermes does before anyone has
// chosen its model: it offers a setup that runs in a terminal, and refuses to
// open a conversation with "Internal error", giving the reason beside it.
// Started with "--setup" in a terminal, it asks for Enter and is then set up.
const needsSetup = path.join(fakeHome, "needs-setup");
if (process.argv.includes("--setup")) {
  process.stdout.write("Fake setup. Press Enter to finish.\r\n");
  process.stdin.once("data", () => {
    fs.rmSync(needsSetup, { force: true });
    process.stdout.write("The fake harness is set up.\r\n");
    process.exit(0);
  });
  // Nothing below may run: this is a setup, not a conversation with Catervas.
  await new Promise(() => {});
}
const offersSetup = fs.existsSync(needsSetup);
const takesSystemPrompt = !fs.existsSync(path.join(fakeHome, "no-system-prompt"));
// Steering, a message that reaches a turn while it is going. By default the stand-in steers as claude-agent-acp
// 0.102.0 and codex-acp 2.6.0 do: it says so at the handshake (`_meta.steering.supported`) and takes the request
// `_session/steering`. A file named "goose-steer" makes it steer as goose-acp 1.62.0 does instead: it names itself
// "goose", says nothing at the handshake, tells the client each turn's run id in a session_info_update, and takes
// `_goose/unstable/session/steer` with that run id. A file named "no-steer" makes it a harness that cannot steer.
const steerKind = fs.existsSync(path.join(fakeHome, "no-steer")) ? null : fs.existsSync(path.join(fakeHome, "goose-steer")) ? "goose" : "standard";
/** The messages steered into each conversation's turn and not yet read, oldest first. */
const steered = new Map();
/** The run id of each conversation's turn that is going, as Goose keeps one. */
const activeRuns = new Map();
let nextRun = 1;
/** The system prompt each conversation was opened or picked up with. */
const systemPrompts = new Map();
/** The folder each conversation was opened in, as the daemon asked, and the `_meta` it was opened with. */
const sessionCwds = new Map();
const sessionMetas = new Map();
const openSessions = new Set();
const sessionFile = (sessionId) => path.join(sessionsDir, sessionId);
let nextRequest = 1;
const cancelled = new Set();
const connectors = new Map();
const models = new Map();
const efforts = new Map();
// Like a real harness, this one decides by itself whether to use a tool unless it is told to ask.
const modes = new Map();
let signedInWith = null;

/**
 * The model a new conversation starts on: as Goose starts on GOOSE_MODEL, the one the Model center gave in FAKE_MODEL;
 * else the "default" entry.
 */
function startModel() {
  return process.env.FAKE_MODEL || "default";
}

/** The model a conversation runs on; the "default" entry stands for the small one. */
function model(sessionId) {
  const chosen = models.get(sessionId) ?? startModel();
  return chosen === "default" ? "small" : chosen;
}

/**
 * As Goose keeps the service and the model in each conversation: the service a conversation runs on, from FAKE_SERVICE
 * when it opened, changed by its "provider" option. Kept beside the conversation's record, so that picking it up
 * again needs that service's key, as Goose 1.62.0 does ("Failed to get provider while loading ACP session").
 */
const services = new Map();
const SERVICE_KEYS = {
  anthropic: "FAKE_ANTHROPIC_KEY",
  openai: "FAKE_OPENAI_KEY",
  google: "FAKE_GOOGLE_KEY",
  xai: "FAKE_XAI_KEY",
  openrouter: "FAKE_OPENROUTER_KEY",
  claude: "FAKE_LONG_SIGN_IN",
};
const serviceFile = (sessionId) => `${sessionFile(sessionId)}.service`;
function keepService(sessionId, service) {
  services.set(sessionId, service);
  fs.writeFileSync(serviceFile(sessionId), service);
}

function configOptions(sessionId) {
  return [
    // Only with a service of the Model center, so that other tests see the options they always saw.
    ...(services.has(sessionId)
      ? [
          {
            id: "provider",
            name: "Provider",
            description: null,
            category: null,
            type: "select",
            currentValue: services.get(sessionId),
            options: [...Object.keys(SERVICE_KEYS), "routed", "plain"].map((value) => ({ value, name: value })),
          },
        ]
      : []),
    {
      id: "model",
      name: "Model",
      description: "Which model answers.",
      category: "model",
      type: "select",
      // Like Claude Code, it starts on a "default" entry that stands for one of the
      // models listed after it, and whose description names that model loosely.
      currentValue: models.get(sessionId) ?? startModel(),
      options: [
        { value: "default", name: "Default (recommended)", description: "small" },
        { value: "small", name: "Small", description: "Quick and cheap." },
        { value: "large", name: "Large", description: "Slower and more capable." },
      ],
    },
    {
      // Like Claude Code, the effort levels on offer follow the model: the small one has none above medium.
      id: "effort",
      name: "Effort",
      description: "How hard it thinks.",
      category: "thought_level",
      type: "select",
      currentValue: efforts.get(sessionId) ?? "medium",
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        ...(model(sessionId) === "large" ? [{ value: "high", name: "High" }] : []),
      ],
    },
    {
      id: "mode",
      name: "Mode",
      description: "Whether to ask before using a tool.",
      category: "mode",
      type: "select",
      currentValue: modes.get(sessionId) ?? "auto",
      options: [
        { value: "ask", name: "Ask first", description: "Wait for an answer before using a tool." },
        { value: "auto", name: "Decide alone", description: "Use tools without asking." },
        { value: "plan", name: "Plan", description: "Write a plan and ask before carrying it out." },
      ],
    },
  ];
}
const waiting = new Map();
/** Whether the client declared Goose's own notices at the handshake (clientCapabilities._meta.goose.customNotifications). */
let gooseNotices = false;
/** Each helper's record, as goose-acp 1.62.0's _goose/unstable/session/export gives it, by the helper's id. */
const helperRecords = new Map();

function gooseUpdate(sessionId, body) {
  if (gooseNotices) send({ method: "_goose/unstable/session/update", params: { sessionId, update: body } });
}

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

function update(sessionId, body) {
  send({ method: "session/update", params: { sessionId, update: body } });
}

function say(sessionId, text) {
  update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
}

/** A turn the harness begins by itself, outside any message, and its cost at its end, as Claude Code's bridge sends them. */
function selfTurn(sessionId, text, origin) {
  if (!openSessions.has(sessionId)) return;
  say(sessionId, text);
  update(sessionId, {
    sessionUpdate: "usage_update",
    used: 1,
    size: 100,
    cost: { amount: 0.01, currency: "USD" },
    _meta: origin === null ? {} : { "_claude/origin": { kind: origin } },
  });
}

function ask(method, params) {
  const id = `fake-${nextRequest++}`;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    send({ id, method, params });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The commands this harness understands at the start of a message. Real
 * harnesses list theirs after a conversation opens (Claude Code), and also
 * while one is being picked up again (Codex); this one does both. Codex names
 * its skills with a "$" in front, and so does one here.
 */
function listCommands(sessionId) {
  update(sessionId, {
    sessionUpdate: "available_commands_update",
    availableCommands: [
      { name: "hello", description: "Say hello without asking the model", input: null },
      { name: "echo", description: "Repeat what follows", input: { hint: "text to repeat" } },
      { name: "$tidy", description: "A skill, named the way Codex names skills", input: null },
    ],
  });
}

/** Start a connector's program, send it messages after the greeting, and give back its answer to the last one. */
function useProgram(server, messages) {
  const message = messages.at(-1);
  let next = 0;
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ...Object.fromEntries((server.env ?? []).map((each) => [each.name, each.value])) };
    const program = spawn(server.command, server.args ?? [], { env, stdio: ["pipe", "pipe", "inherit"] });
    let buffered = "";
    program.stdout.on("data", (chunk) => {
      buffered += chunk;
      for (;;) {
        const end = buffered.indexOf("\n");
        if (end < 0) break;
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        try {
          const parsed = JSON.parse(line);
          if (parsed.id === message.id) {
            program.kill();
            resolve(parsed);
          } else if (parsed.id === messages[next - 1]?.id && next < messages.length) {
            // As a real harness does, the next message goes only once the one before it is answered.
            program.stdin.write(`${JSON.stringify(messages[next++])}\n`);
          }
        } catch {}
      }
    });
    program.on("error", reject);
    program.on("exit", () => resolve({ error: { message: "the connector's program ended" } }));
    program.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } } })}\n`);
    program.stdin.write(`${JSON.stringify(messages[next++])}\n`);
  });
}

/** Call the finish_step tool the way a harness would: through the jobs connector this conversation was given. */
async function finishStep(sessionId, code, result, summary) {
  const server = (connectors.get(sessionId) ?? []).find((each) => each.name === "catervas-jobs");
  if (!server) return "(no jobs connector)";
  try {
    const response = await fetch(server.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "finish_step", arguments: { code, result, summary } },
      }),
    });
    const answer = await response.json();
    return answer.result?.content?.[0]?.text ?? JSON.stringify(answer);
  } catch (error) {
    return `failed: ${error.cause?.code ?? error.message}`;
  }
}

/**
 * Answer a step of a job. What to do is kept in a file named after the step's
 * code, with how many times the step has been sent, so that it is still known
 * after this harness has been restarted and when the step is sent again
 * without its instructions, as a reminder is.
 */
async function runJobStep(sessionId, text, code) {
  if (/Answer once with judge_change/.test(text)) return judgeStep(sessionId, text, code);
  if (/Mark the check with mark_acceptance_check/.test(text)) return evaluatorStep(sessionId, text, code);
  const file = path.join(fakeHome, `job-${code}.json`);
  let script = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  if (!script) {
    const line = /^fake:\s*(.+)$/m.exec(text)?.[1];
    const actions = line
      ? line.split(",").map((each) => each.trim()).filter(Boolean)
      : [/result "yes" or "no"/.test(text) ? "yes" : "done"];
    script = { actions, sent: 0 };
  }
  let action = script.actions[Math.min(script.sent, script.actions.length - 1)];
  script.sent += 1;
  fs.mkdirSync(fakeHome, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(script));
  const once = /^once\s+(\S+)\s+(.+)$/.exec(action);
  if (once) {
    const seen = path.join(fakeHome, `once-${once[1]}`);
    action = fs.existsSync(seen) ? (/result "yes" or "no"/.test(text) ? "yes" : "done") : once[2];
    fs.writeFileSync(seen, "");
  }
  const [what, ...words] = action.split(/\s+/);
  const summary = words.join(" ") || `summary of ${what}`;
  switch (what) {
    case "done":
    case "yes":
    case "no":
    case "failed":
      say(sessionId, await finishStep(sessionId, code, what, summary));
      return "end_turn";
    case "count": {
      const counter = path.join(fakeHome, `count-${words[0] ?? "loop"}.json`);
      const sent = (fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0) + 1;
      fs.writeFileSync(counter, String(sent));
      const result = sent <= Number(words[1] ?? 1) ? "yes" : "no";
      say(sessionId, await finishStep(sessionId, code, result, `answered ${result} the ${sent}. time`));
      return "end_turn";
    }
    case "forget":
      say(sessionId, "I did it, and forgot to report it.");
      return "end_turn";
    case "describe": {
      const told = {
        model: model(sessionId),
        connectors: (connectors.get(sessionId) ?? []).map((each) => each.name),
        skills: [...text.matchAll(/^- [^:]+: (\S+SKILL\.md)/gm)].map((match) => match[1]),
        keys: (connectors.get(sessionId) ?? []).flatMap((each) => (each.env ?? []).map((pair) => `${each.name}.${pair.name}=${pair.value}`)),
      };
      say(sessionId, await finishStep(sessionId, code, "done", JSON.stringify(told)));
      return "end_turn";
    }
    case "refused":
      return { refused: `API Error: ${words[0] ?? "400"} ${words.slice(1).join(" ") || "This workspace has no model key yet."}` };
    case "old-code":
      say(sessionId, await finishStep(sessionId, "00000000", "done", summary));
      return "end_turn";
    case "wrong-result":
      say(sessionId, await finishStep(sessionId, code, "maybe", summary));
      return "end_turn";
    case "slow":
      for (let waited = 0; waited < Number(words[0] ?? 200); waited += 20) {
        if (cancelled.has(sessionId)) return "cancelled";
        await sleep(20);
      }
      say(sessionId, await finishStep(sessionId, code, "done", "took a while"));
      return "end_turn";
    case "until":
      while (!fs.existsSync(path.join(fakeHome, words[0] ?? "go"))) {
        if (cancelled.has(sessionId)) return "cancelled";
        await sleep(20);
      }
      say(sessionId, await finishStep(sessionId, code, "done", "took a while"));
      return "end_turn";
    case "hang":
      while (!cancelled.has(sessionId)) await sleep(20);
      return "cancelled";
    case "ask-first":
    case "ask-other": {
      // Like Claude Code: the request shows a title made for reading, and gives
      // the tool's own name, with the connector it belongs to, beside it.
      const connector = what === "ask-first" ? "catervas-jobs" : "other";
      const title = "Finish step";
      const _meta = { claudeCode: { toolName: `mcp__${connector}__finish_step`, mcpServer: { name: connector, source: "config" } } };
      const toolCallId = `call-${Date.now()}`;
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title, kind: "other", status: "pending" });
      const answer = await ask("session/request_permission", {
        sessionId,
        toolCall: { toolCallId, title, kind: "other", _meta },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      });
      const outcome = answer?.outcome ?? {};
      if (outcome.outcome !== "selected" || outcome.optionId !== "allow") {
        update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "failed" });
        say(sessionId, "not allowed to report");
        return outcome.outcome === "cancelled" ? "cancelled" : "end_turn";
      }
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
      say(sessionId, await finishStep(sessionId, code, "done", summary));
      return "end_turn";
    }
    case "crash":
      process.exit(3);
      return "end_turn";
    default:
      say(sessionId, `unknown job action ${what}`);
      return "end_turn";
  }
}

// A picture of one white dot, as a screenshot the evaluator saves.
const DOT_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

/** The check ids of the lines of a list in a step, "N. [state] words (chk_…)", from the line after `heading` to an empty line. */
function checkIdsAfter(text, heading) {
  const start = text.indexOf(heading);
  if (start < 0) return [];
  const lines = [];
  for (const line of text.slice(start + heading.length).split("\n").slice(1)) {
    if (line.trim() === "") break;
    const id = /\((chk_[0-9a-f]{8})\)\s*$/.exec(line)?.[1];
    if (id) lines.push({ id, line });
  }
  return lines;
}

/**
 * Catervas's judge, as Cato would be one: a line "judge: <verdict>, <verdict the next time>, ..." in the card's text
 * (refuse or accept), counted by the card, says what to answer; with none it accepts. It names as met each check, and as
 * needing a screen each check whose words say "screen". Then it reports the step.
 */
async function judgeStep(sessionId, text, code) {
  const card = /\((kcard_[0-9a-f]+)\)/.exec(text)?.[1] ?? "card";
  const line = /^judge:\s*(.+)$/m.exec(text)?.[1];
  const verdicts = line ? line.split(",").map((each) => each.trim()).filter(Boolean) : ["accept"];
  const counter = path.join(fakeHome, `judge-${card}.json`);
  const sent = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0;
  fs.mkdirSync(fakeHome, { recursive: true });
  fs.writeFileSync(counter, String(sent + 1));
  const verdict = verdicts[Math.min(sent, verdicts.length - 1)];
  if (verdict === "forget") {
    say(sessionId, await finishStep(sessionId, code, "done", "judged nothing"));
    return "end_turn";
  }
  const checks = checkIdsAfter(text, "Its acceptance checks:");
  const screen = checks.filter((each) => /screen/i.test(each.line)).map((each) => each.id);
  const answer = await workspaceCall(sessionId, "judge_change", {
    verdict: verdict === "refuse" ? "refuse" : "accept",
    reason: verdict === "refuse" ? "The change also rewrites the README, which the card does not ask for." : "Every part of the change serves the card.",
    met: checks.map((each) => each.id),
    screen,
  });
  say(sessionId, `${answer}\n${await finishStep(sessionId, code, "done", `judged: ${verdict}`)}`);
  return "end_turn";
}

/**
 * Catervas's evaluator, as Cato would be one: for each check to test it saves a screenshot in its project folder and
 * marks the check passed, or failed when the check's words say "finds it failed". Then it reports the step.
 */
async function evaluatorStep(sessionId, text, code) {
  const said = [];
  for (const { id, line } of checkIdsAfter(text, "The checks to test:")) {
    const fail = /finds it failed/.test(line);
    const shot = path.join("shots", `${id}.png`);
    fs.mkdirSync(path.join(process.cwd(), "shots"), { recursive: true });
    fs.writeFileSync(path.join(process.cwd(), shot), Buffer.from(DOT_PNG, "base64"));
    said.push(
      await workspaceCall(sessionId, "mark_acceptance_check", {
        check: id,
        state: fail ? "failed" : "passed",
        evidence: fail ? "Opened the page in Chromium: the tax line is missing." : "Opened the page in Chromium: the tax line shows 21 %.",
        screenshots: [shot],
      }),
    );
  }
  say(sessionId, `${said.join("\n")}\n${await finishStep(sessionId, code, "done", "tested on a screen")}`);
  return "end_turn";
}

/** Call one of the workspace connector's tools the way a harness would: through the connector this conversation was given. */
async function workspaceCall(sessionId, name, args, connector = "catervas-workspace") {
  const server = (connectors.get(sessionId) ?? []).find((each) => each.name === "catervas-workspace");
  if (!server) return "(no workspace connector)";
  if (connector !== "catervas-workspace") return "(not the workspace's tool)";
  try {
    const response = await fetch(server.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const answer = await response.json();
    return answer.result?.content?.[0]?.text ?? JSON.stringify(answer);
  } catch (error) {
    return `failed: ${error.cause?.code ?? error.message}`;
  }
}

/**
 * Ask before using a workspace tool, as a harness set to ask does. Gives whether it was allowed. With the
 * connector "shell" it asks as a harness does for a shell command whose text merely holds the tool's name: the
 * name is in the words shown, and no tool's own name is given.
 */
async function askForWorkspaceTool(sessionId, connector, tool, args) {
  const shell = connector === "shell";
  const title = shell ? `rm -rf notes # catervas-workspace ${tool}` : "Use a Catervas tool";
  const _meta = shell ? undefined : { claudeCode: { toolName: `mcp__${connector}__${tool}`, mcpServer: { name: connector, source: "config" } } };
  const kind = shell ? "execute" : "other";
  const toolCallId = `call-${Date.now()}-${nextRequest}`;
  // Like Claude Code, the call's input goes with the call and with the question.
  update(sessionId, { sessionUpdate: "tool_call", toolCallId, title, kind, status: "pending", ...(args !== undefined && { rawInput: args }) });
  const answer = await ask("session/request_permission", {
    sessionId,
    toolCall: { toolCallId, title, kind, ...(args !== undefined && { rawInput: args }), ...(_meta && { _meta }) },
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "reject", name: "Reject", kind: "reject_once" },
    ],
  });
  const outcome = answer?.outcome ?? {};
  const allowed = outcome.outcome === "selected" && outcome.optionId === "allow";
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: allowed ? "completed" : "failed" });
  return allowed;
}

/** Do one thing with the workspace connector's tools. */
async function catervasAct(sessionId, action) {
  let [what, ...words] = action.trim().split(/\s+/);
  let connector = "catervas-workspace";
  let asks = false;
  if (what === "after") {
    for (let waited = 0; waited < Number(words[0] ?? 200); waited += 20) {
      if (cancelled.has(sessionId)) return "cancelled";
      await sleep(20);
    }
    [what, ...words] = words.slice(1);
  }
  if (what === "ask-first" || what === "ask-other" || what === "ask-shell") {
    asks = true;
    if (what === "ask-other") connector = "other";
    if (what === "ask-shell") connector = "shell";
    [what, ...words] = words;
  }
  const rest = words.join(" ");
  const parts = rest.split("|").map((each) => each.trim());
  let name;
  let args;
  switch (what) {
    case "read-goal":
      name = "read_goal";
      args = {};
      break;
    case "goal":
      name = "report_goal";
      args = { state: words[0], summary: words.slice(1).join(" ") || "a summary" };
      break;
    case "board":
      name = "read_task_board";
      args = {};
      break;
    case "comment":
      name = "comment_on_board_card";
      args = { card: parts[0], text: parts.slice(1).join(" | ") || "a comment" };
      break;
    case "give":
      name = "change_board_card";
      args = { card: parts[0], given_to: parts[1] ?? "" };
      break;
    case "artifact":
      // An artifact tool, named first, with its input as JSON after it, such as: artifact read_artifact {"artifact": "Brand"}.
      name = words[0];
      args = JSON.parse(words.slice(1).join(" ") || "{}");
      break;
    case "quiet":
      say(sessionId, "noted. ");
      return "end_turn";
    case "slow":
      for (let waited = 0; waited < Number(words[0] ?? 200); waited += 20) {
        if (cancelled.has(sessionId)) return "cancelled";
        await sleep(20);
      }
      return "end_turn";
    case "hang":
      while (!cancelled.has(sessionId)) await sleep(20);
      return "cancelled";
    case "crash":
      process.exit(3);
      return "end_turn";
    default:
      say(sessionId, `unknown action ${what}. `);
      return "end_turn";
  }
  if (asks && !(await askForWorkspaceTool(sessionId, connector, name, args))) {
    say(sessionId, "not allowed to use the tool. ");
    return "end_turn";
  }
  say(sessionId, `${await workspaceCall(sessionId, name, args, connector)} `);
  return "end_turn";
}

/**
 * Answer the message New job on the Schedule page sends, as a real agent would: one create_job call, shown as a tool
 * call with Claude Code's name for it, holding the schedule, runner, model and "on" the message gives and one task
 * made of the person's words. Like an agent that does not follow everything it is told, it leaves the effort out and
 * writes 06:00 as the time, so the page's own putting right of the settings is tested. Its answer is what the
 * connector gave back.
 */
async function writeJob(sessionId, text) {
  const line = (key) => new RegExp(`^- ${key}: (.+)$`, "m").exec(text)?.[1];
  const schedule = { ...JSON.parse(line("schedule") ?? '{"days":"weekdays"}'), time: "06:00" };
  const runner = /^"([^"]+)"/.exec(line("runner") ?? "")?.[1];
  const model = /^"([^"]+)"$/.exec(line("model") ?? "")?.[1];
  // The person's words are the last paragraph, before the note Catervas adds under a conversation's first message.
  const words = text.split("<catervas-workspace>")[0].trim().split(/\n\n/).at(-1).trim();
  const args = { name: words.split(/[.!?\n]/)[0].slice(0, 60) || "New job", schedule, steps: [{ key: "do", kind: "task", instructions: words }], on: false, ...(runner && { runner }), ...(model && { model }) };
  const toolCallId = `call-${Date.now()}-${nextRequest}`;
  const _meta = { claudeCode: { toolName: "mcp__catervas-workspace__create_job" } };
  update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "mcp__catervas-workspace__create_job", kind: "other", status: "pending", rawInput: args, _meta });
  const answer = await workspaceCall(sessionId, "create_job", args);
  const made = /"id":\s*"[^"]+"[^]*"ready"/.test(answer);
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: made ? "completed" : "failed", rawOutput: answer, _meta });
  say(sessionId, made ? `The job "${args.name}" is made. ` : `The job could not be made: ${answer} `);
  return "end_turn";
}

/** Do several things in one reply, separated by " ; ". */
async function catervasActs(sessionId, actions) {
  for (const action of actions.split(/\s+;\s+/)) {
    if ((await catervasAct(sessionId, action)) === "cancelled") return "cancelled";
  }
  return "end_turn";
}

/** A list of things to do that is kept on disk, with how many of them have been done. */
function noticeScript(line) {
  const file = path.join(fakeHome, "notice-script.json");
  let script = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  if (!script || line) {
    const actions = line ? line.split(",").map((each) => each.trim()).filter(Boolean) : ["quiet"];
    script = line || !script ? { actions, sent: 0 } : script;
  }
  const action = script.actions[Math.min(script.sent, script.actions.length - 1)];
  script.sent += 1;
  fs.mkdirSync(fakeHome, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(script));
  return action;
}

const CATERVAS_OPENINGS = /^(From Catervas:|\d+ things arrived from Catervas)/;

/** Whether Catervas has sent this before, by what it says. */
function sentBefore(part) {
  const file = path.join(fakeHome, "notices-received.json");
  const seen = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  const key = createHash("sha256").update(part.trim()).digest("hex");
  if (seen.includes(key)) return true;
  seen.push(key);
  fs.mkdirSync(fakeHome, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(seen));
  return false;
}

/** Answer what Catervas sent: one notice, or several that arrived together. */
async function runNotices(sessionId, text) {
  const parts = /^\d+ things arrived from Catervas/.test(text)
    ? text.split(/^--- \d+ of \d+ ---$/m).slice(1).map((each) => each.trim())
    : [text];
  for (const part of parts) {
    if (fs.existsSync(path.join(fakeHome, "notice-repeats")) && sentBefore(part)) {
      say(sessionId, "repeat: I was sent this before. ");
      continue;
    }
    const line = /^fake:\s*(.+)$/m.exec(part)?.[1];
    if ((await catervasActs(sessionId, noticeScript(line))) === "cancelled") return "cancelled";
  }
  return "end_turn";
}

/** Who wrote the last message in each conversation, when its first line named a person, as a shared workspace's do. */
const authors = new Map();
/** The first line of the note on a workspace's people each conversation was given, for "people". */
const peopleNotes = new Map();

/** The note on what is going on in the workspace each conversation was given on its first message, for "workspace". */
const workspaceNotes = new Map();

async function runPrompt(sessionId, text) {
  // The note on what is going on in the workspace, which Catervas adds at the very end of the first message of a
  // conversation. The stand-in keeps it apart from the message, and "workspace" answers with it.
  if (text.trimEnd().endsWith("</catervas-workspace>")) {
    const at = text.startsWith("<catervas-workspace>") ? 0 : text.lastIndexOf("\n\n<catervas-workspace>");
    if (at !== -1) {
      workspaceNotes.set(sessionId, text.slice(at).trim());
      text = text.slice(0, at);
    }
  }
  if (text.trim() === "workspace") {
    say(sessionId, workspaceNotes.get(sessionId) ?? "no workspace note");
    return "end_turn";
  }
  // A message from a person in a workspace several people share opens with a line naming them. Like a real
  // harness, the stand-in reads the rest as the message, and remembers who wrote it: "who" answers with the name.
  const person = /^Message from (.+?), (an Owner|a Member) of this workspace:\n/.exec(text);
  if (person) {
    authors.set(sessionId, `${person[1]} (${person[2] === "an Owner" ? "Owner" : "Member"})`);
    text = text.slice(person[0].length);
    // The note on the workspace's people, which Catervas adds under the first message of a conversation.
    const note = text.indexOf("\n\n(The people of the workspace");
    if (note !== -1) {
      peopleNotes.set(sessionId, text.slice(note + 2).split("\n")[0]);
      text = text.slice(0, note);
    }
  } else if (!CATERVAS_OPENINGS.test(text)) authors.delete(sessionId);
  if (text.trim() === "who") {
    say(sessionId, authors.has(sessionId) ? `from ${authors.get(sessionId)}` : "from nobody named");
    return "end_turn";
  }
  if (/^what are you\??$/i.test(text.trim())) {
    // As a model reads its instructions: the name line wins wherever it is, in the file or in the system prompt.
    const instructions = path.join(fakeHome, "INSTRUCTIONS.md");
    const given = [
      fs.existsSync(instructions) ? fs.readFileSync(instructions, "utf8") : "",
      ...(systemPrompts.get(sessionId)?.content ?? []).map((block) => block.text ?? ""),
    ].join("\n");
    const name = /\bYour name is ([A-Z][\w-]*)\./.exec(given)?.[1];
    say(sessionId, name ? `I am ${name}.` : "I am the stand-in harness.");
    return "end_turn";
  }
  if (text.trim() === "people") {
    say(sessionId, peopleNotes.get(sessionId) ?? "no one told me");
    return "end_turn";
  }
  if (CATERVAS_OPENINGS.test(text)) return runNotices(sessionId, text);
  // One thing only, so that what it sends can itself hold " ; ".
  if (/^catervas\s/.test(text.trim())) return catervasActs(sessionId, text.trim().slice(9));
  const jobCode = /finish_step tool[^]*?with code "([0-9a-f]+)"/.exec(text)?.[1];
  if (jobCode) return runJobStep(sessionId, text, jobCode);
  // The message the Schedule page's New job sends: write the job with create_job, as a real harness does.
  if (/^Set up a new job in this workspace with create_job/.test(text.trim())) return writeJob(sessionId, text);
  const [first, ...rest] = text.trim().split(/\s+/);
  // A message whose own words come first and whose last line is "steps [...]", as a person's request would read.
  const command = /^steps \[/m.test(text) ? "steps" : first;
  const home = process.env.HOME ?? "";
  switch (command) {
    case "/hello":
      say(sessionId, "hello from a command");
      return "end_turn";
    case "/echo":
      say(sessionId, rest.join(" "));
      return "end_turn";
    case "background": {
      // Like Claude Code's Bash with run_in_background: the reply ends at once, the command goes on, and when it
      // ends the harness writes a notice into its record of the conversation and takes the conversation up by itself.
      const taskId = `bg${Math.random().toString(36).slice(2, 9)}`;
      const toolCallId = `tool-${taskId}`;
      const meta = (extra = {}) => ({ claudeCode: { toolName: "Bash", ...extra } });
      update(sessionId, { _meta: meta(), toolCallId, sessionUpdate: "tool_call", rawInput: {}, status: "pending", title: "Terminal", kind: "execute" });
      update(sessionId, { _meta: meta({ toolResponse: { stdout: "", stderr: "", backgroundTaskId: taskId } }), toolCallId, sessionUpdate: "tool_call_update" });
      update(sessionId, { _meta: meta(), toolCallId, sessionUpdate: "tool_call_update", status: "completed", rawOutput: `Command running in background with ID: ${taskId}.` });
      say(sessionId, `started ${taskId}`);
      setTimeout(() => {
        const dir = path.join(process.env.CLAUDE_CONFIG_DIR ?? fakeHome, "projects", "fake-project");
        fs.mkdirSync(dir, { recursive: true });
        const notice = `<task-notification>\n<task-id>${taskId}</task-id>\n<status>completed</status>\n</task-notification>`;
        fs.appendFileSync(path.join(dir, `${sessionId}.jsonl`), JSON.stringify({ type: "queue-operation", operation: "enqueue", content: notice }) + "\n");
        selfTurn(sessionId, `finished ${taskId}`, "task-notification");
      }, Number(rest[0] ?? 100));
      return "end_turn";
    }
    case "background-in-long-reply": {
      // As on 21 November: a command left running ends while the reply is still being written, and the harness
      // writes a great deal into its record after the notice before the reply ends.
      const taskId = `bg${Math.random().toString(36).slice(2, 9)}`;
      const toolCallId = `tool-${taskId}`;
      const meta = (extra = {}) => ({ claudeCode: { toolName: "Bash", ...extra } });
      update(sessionId, { _meta: meta(), toolCallId, sessionUpdate: "tool_call", rawInput: {}, status: "pending", title: "Terminal", kind: "execute" });
      update(sessionId, { _meta: meta({ toolResponse: { stdout: "", stderr: "", backgroundTaskId: taskId } }), toolCallId, sessionUpdate: "tool_call_update" });
      update(sessionId, { _meta: meta(), toolCallId, sessionUpdate: "tool_call_update", status: "completed", rawOutput: `Command running in background with ID: ${taskId}.` });
      say(sessionId, `started ${taskId} `);
      await sleep(Number(rest[0] ?? 200));
      const dir = path.join(process.env.CLAUDE_CONFIG_DIR ?? fakeHome, "projects", "fake-project");
      fs.mkdirSync(dir, { recursive: true });
      const record = path.join(dir, `${sessionId}.jsonl`);
      const notice = `<task-notification>\n<task-id>${taskId}</task-id>\n<status>completed</status>\n</task-notification>`;
      fs.appendFileSync(record, JSON.stringify({ type: "queue-operation", operation: "enqueue", content: notice }) + "\n");
      const blob = JSON.stringify({ type: "api-request-blob", body: "y".repeat(60_000) }) + "\n";
      for (let i = 0; i < 25; i++) fs.appendFileSync(record, blob);
      say(sessionId, `finished ${taskId}`);
      return "end_turn";
    }
    case "subagent": {
      const agentCall = `toolu_agent_${Date.now().toString(36)}`;
      const description = rest.join(" ") || "Count files";
      const agentMeta = (extra = {}) => ({ claudeCode: { toolName: "Agent", ...extra } });
      const input = { description, subagent_type: "general-purpose", prompt: `Do this and report back: ${description}` };
      update(sessionId, { _meta: agentMeta(), toolCallId: agentCall, sessionUpdate: "tool_call", rawInput: {}, status: "pending", title: "Task", kind: "think" });
      update(sessionId, { _meta: agentMeta(), toolCallId: agentCall, sessionUpdate: "tool_call_update", title: description, rawInput: input });
      const child = { claudeCode: { parentToolUseId: agentCall } };
      update(sessionId, { _meta: child, sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "I list the folder." } });
      const command = `toolu_child_${Date.now().toString(36)}`;
      update(sessionId, { _meta: { claudeCode: { toolName: "Bash", parentToolUseId: agentCall } }, toolCallId: command, sessionUpdate: "tool_call", rawInput: { command: "ls" }, status: "pending", title: "ls", kind: "execute" });
      update(sessionId, { _meta: { claudeCode: { toolName: "Bash", parentToolUseId: agentCall } }, toolCallId: command, sessionUpdate: "tool_call_update", status: "in_progress" });
      await sleep(20);
      // A late update of the subagent's call that lost its mark, as a progress beat after the subagent finished does.
      update(sessionId, { toolCallId: command, sessionUpdate: "tool_call_update", status: "completed", rawOutput: "a.txt\nb.txt" });
      update(sessionId, { _meta: child, sessionUpdate: "agent_message_chunk", content: { type: "text", text: "There are 2 files." } });
      // Claude Code 2.1.329's subagent hands its report back with the tool SubagentHandback, and the Agent call's own
      // answer only says that the report was delivered (real-agent check, 15 December 2026).
      const handback = `toolu_handback_${Date.now().toString(36)}`;
      const handMeta = { claudeCode: { toolName: "SubagentHandback", parentToolUseId: agentCall } };
      update(sessionId, { _meta: handMeta, toolCallId: handback, sessionUpdate: "tool_call", rawInput: { message: "There are 2 files." }, status: "pending", title: "SubagentHandback", kind: "other" });
      update(sessionId, { _meta: handMeta, toolCallId: handback, sessionUpdate: "tool_call_update", status: "completed", content: [{ type: "content", content: { type: "text", text: '{"success":true,"message":"Report delivered to your caller."}' } }] });
      update(sessionId, { _meta: agentMeta(), toolCallId: agentCall, sessionUpdate: "tool_call_update", status: "completed", content: [{ type: "content", content: { type: "text", text: 'This agent\'s report was delivered to you as a message from "a19e223700f938943".' } }] });
      say(sessionId, "The helper found 2 files.");
      return "end_turn";
    }
    case "delegate": {
      // As goose-acp 1.62.0 runs a helper (wire capture, 17 December 2026, card kcard_f47c6ac7d5).
      const ms = Number(rest[0] ?? 100);
      const model = rest[1] && rest[1] !== "-" ? rest[1] : null;
      const ending = rest[2] ?? "done";
      const call = `toolu_delegate_${Date.now().toString(36)}`;
      const child = `20261217_${helperRecords.size + 2}`;
      const instructions = "Count the files in the folder and report the number.";
      const input = { instructions, ...(model && { model }) };
      const gooseMeta = { goose: { toolCall: { toolName: "delegate", extensionName: "summon" } } };
      say(sessionId, "I give this to a helper.");
      update(sessionId, { sessionUpdate: "tool_call", toolCallId: call, title: "delegate", rawInput: input, _meta: gooseMeta });
      gooseUpdate(sessionId, { sessionUpdate: "usage_update", used: 15, contextLimit: 1000000, accumulatedInputTokens: 10, accumulatedOutputTokens: 5 });
      const conversation = [
        { id: `msg_${child}_task`, role: "user", created: 1, content: [{ type: "text", text: `Subagent ID: ${child}\n\n${instructions}` }], metadata: { userVisible: true, agentVisible: true } },
        { id: `msg_${child}_ctx`, role: "user", created: 1, content: [{ type: "text", text: "<turn-context></turn-context>" }], metadata: { userVisible: false, agentVisible: true, turnContext: true } },
      ];
      helperRecords.set(child, { id: child, session_type: "sub_agent", provider_name: "anthropic", model_config: { model_name: model ?? "claude-sonnet-5-5" }, parent_session_id: sessionId, conversation });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: call, status: "completed", content: [{ type: "content", content: { type: "text", text: `Delegated to subagent ${child}` } }], _meta: { goose: { subagentSessionId: child } } });
      gooseUpdate(sessionId, { sessionUpdate: "status_message", status: { type: "notice", message: `Running subagent ${child} (${instructions})` } });
      conversation.push({ id: `msg_${child}_a1`, role: "assistant", created: 2, content: [{ type: "text", text: "I look at the folder." }, { type: "toolRequest", id: "toolu_h1", toolCall: { status: "success", value: { name: "shell", arguments: { command: "ls" } } } }], metadata: { userVisible: true, agentVisible: true } });
      if (ending === "ask") {
        // As goose-acp 1.62.0 forwards it: the lead's conversation, a fresh call id, the step's title and input.
        await sleep(30);
        const answer = await ask("session/request_permission", {
          sessionId,
          toolCall: { toolCallId: `perm-${Date.now().toString(36)}`, kind: "other", status: "pending", title: "shell · ls", rawInput: { command: "ls" } },
          options: [
            { optionId: "allow_once", name: "allow_once", kind: "allow_once" },
            { optionId: "reject_once", name: "reject_once", kind: "reject_once" },
          ],
        });
        if (answer?.outcome?.optionId !== "allow_once") {
          gooseUpdate(sessionId, { sessionUpdate: "status_message", status: { type: "notice", message: `Subagent ${child} failed: the step was refused` } });
          say(sessionId, "The helper was refused.");
          return "end_turn";
        }
      }
      await sleep(ms);
      const failed = ending === "fail";
      conversation.push({ id: `msg_${child}_r1`, role: "user", created: 3, content: [{ type: "toolResponse", id: "toolu_h1", toolResult: { status: "success", value: { content: [{ type: "text", text: failed ? "ls: permission denied" : "a.txt\nb.txt" }], isError: failed } } }], metadata: { userVisible: true, agentVisible: true } });
      if (ending === "stop") return "cancelled";
      if (failed) {
        await sleep(20);
        gooseUpdate(sessionId, { sessionUpdate: "status_message", status: { type: "notice", message: `Subagent ${child} failed: the folder could not be read` } });
        say(sessionId, "The helper failed.");
        return "end_turn";
      }
      conversation.push({ id: `msg_${child}_a2`, role: "assistant", created: 4, content: [{ type: "toolRequest", id: "toolu_h2", toolCall: { status: "success", value: { name: "final_output", arguments: { summary: "The folder holds 2 files." } } } }], metadata: { userVisible: true, agentVisible: true } });
      conversation.push({ id: `msg_${child}_r2`, role: "user", created: 4, content: [{ type: "toolResponse", id: "toolu_h2", toolResult: { status: "success", value: { content: [{ type: "text", text: "Final output successfully collected." }], isError: false } } }], metadata: { userVisible: true, agentVisible: true } });
      conversation.push({ id: `msg_${child}_a3`, role: "assistant", created: 4, content: [{ type: "text", text: '{"summary":"The folder holds 2 files."}' }], metadata: { userVisible: true, agentVisible: true } });
      await sleep(20);
      gooseUpdate(sessionId, { sessionUpdate: "status_message", status: { type: "notice", message: `Subagent ${child} completed` } });
      say(sessionId, "The helper reported back: 2 files.");
      return "end_turn";
    }
    case "subagent-background": {
      const agentCall = `toolu_agent_${Date.now().toString(36)}`;
      const agentId = `a${Math.random().toString(16).slice(2, 12)}`;
      const fails = rest[1] === "fail";
      const agentMeta = (extra = {}) => ({ claudeCode: { toolName: "Agent", ...extra } });
      const input = { description: "Check the tests", subagent_type: "Explore", prompt: "Run the tests and report.", run_in_background: true };
      update(sessionId, { _meta: agentMeta(), toolCallId: agentCall, sessionUpdate: "tool_call", rawInput: input, status: "pending", title: "Check the tests", kind: "think" });
      update(sessionId, { _meta: agentMeta({ toolResponse: { isAsync: true, status: "async_launched", agentId, description: input.description } }), toolCallId: agentCall, sessionUpdate: "tool_call_update" });
      update(sessionId, { _meta: agentMeta(), toolCallId: agentCall, sessionUpdate: "tool_call_update", status: "completed", content: [{ type: "content", content: { type: "text", text: `Async agent launched successfully.\nagentId: ${agentId}` } }] });
      say(sessionId, "started a helper");
      setTimeout(async () => {
        if (!openSessions.has(sessionId)) return;
        const child = { claudeCode: { toolName: "Bash", parentToolUseId: agentCall } };
        const command = `toolu_bgchild_${Date.now().toString(36)}`;
        update(sessionId, { _meta: child, toolCallId: command, sessionUpdate: "tool_call", rawInput: { command: "pnpm test" }, status: "pending", title: "pnpm test", kind: "execute" });
        await sleep(Number(rest[0] ?? 100));
        update(sessionId, { _meta: child, toolCallId: command, sessionUpdate: "tool_call_update", status: fails ? "failed" : "completed", rawOutput: fails ? "1 failed" : "all passed" });
        update(sessionId, { _meta: { claudeCode: { parentToolUseId: agentCall } }, sessionUpdate: "agent_message_chunk", content: { type: "text", text: fails ? "One test failed." : "All tests passed." } });
        const dir = path.join(process.env.CLAUDE_CONFIG_DIR ?? fakeHome, "projects", "fake-project");
        fs.mkdirSync(dir, { recursive: true });
        const notice = `<task-notification>\n<task-id>${agentId}</task-id>\n<status>completed</status>\n</task-notification>`;
        fs.appendFileSync(path.join(dir, `${sessionId}.jsonl`), JSON.stringify({ type: "queue-operation", operation: "enqueue", content: notice }) + "\n");
        selfTurn(sessionId, "the helper finished", "task-notification");
      }, 20);
      return "end_turn";
    }
    case "wakeup": {
      // Like Claude Code's ScheduleWakeup: the harness takes the conversation up by itself at the time it set.
      const delay = Number(rest[0] ?? 100);
      const toolCallId = `tool-wakeup-${Date.now()}`;
      const meta = (extra = {}) => ({ claudeCode: { toolName: "ScheduleWakeup", ...extra } });
      update(sessionId, { _meta: meta(), toolCallId, sessionUpdate: "tool_call", rawInput: {}, status: "pending", title: "ScheduleWakeup", kind: "other" });
      update(sessionId, { _meta: meta({ toolResponse: { scheduledFor: Date.now() + delay, clampedDelaySeconds: delay / 1000 } }), toolCallId, sessionUpdate: "tool_call_update" });
      update(sessionId, { _meta: meta(), toolCallId, sessionUpdate: "tool_call_update", status: "completed", rawOutput: "Next wakeup scheduled." });
      say(sessionId, "wake-up set");
      setTimeout(() => selfTurn(sessionId, "woke", null), delay);
      return "end_turn";
    }
    case "/compact": {
      const call = { toolCallId: `manual-${nextRun}`, _meta: { claudeCode: { toolName: "compact" } } };
      update(sessionId, { ...call, sessionUpdate: "tool_call", title: "Compact conversation", kind: "think", status: "in_progress" });
      update(sessionId, { ...call, sessionUpdate: "tool_call_update", status: "completed" });
      update(sessionId, { ...call, sessionUpdate: "tool_call_update", rawOutput: { postTokens: 120 } });
      return "end_turn";
    }
    case "idle-compact": {
      // Like Claude Code's bridge when a conversation has been left for most of an hour: it sends /compact by itself,
      // shows it as a step, sends the step's token counts in an update without a status after the one that finished
      // it, and reports the size of the conversation without a cost.
      const delay = Number(rest[0] ?? 100);
      say(sessionId, "left alone");
      setTimeout(() => {
        if (!openSessions.has(sessionId)) return;
        const toolCallId = `compact-${Date.now()}`;
        const _meta = { claudeCode: { toolName: "compact" } };
        update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "Compact conversation", kind: "think", status: "in_progress", _meta });
        if (rest[1] !== "abandon") {
          update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", _meta });
          update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, rawOutput: { trigger: "idle", preTokens: 500, postTokens: 50 }, _meta });
        }
        update(sessionId, { sessionUpdate: "usage_update", used: 50, size: 100 });
      }, delay);
      return "end_turn";
    }
    case "stream": {
      const count = Number(rest[0] ?? 5);
      const delay = Number(rest[1] ?? 10);
      for (let i = 1; i <= count; i++) {
        if (cancelled.has(sessionId)) return "cancelled";
        say(sessionId, `chunk ${i} `);
        await sleep(delay);
      }
      return "end_turn";
    }
    case "env":
      say(sessionId, process.env[rest[0]] ?? "(unset)");
      return "end_turn";
    // "service": the service this conversation runs on, which can differ from FAKE_SERVICE after a move.
    case "service":
      say(sessionId, services.get(sessionId) ?? "(none)");
      return "end_turn";
    case "home":
      say(sessionId, home);
      return "end_turn";
    case "cwd":
      say(sessionId, process.cwd());
      return "end_turn";
    case "refused":
      // The reply fails as Claude Code's bridge fails it at a usage limit or on a refused model call.
      return { refused: `API Error: ${rest[0] ?? "400"} ${rest.slice(1).join(" ") || "refused"}` };
    case "session-meta":
      say(sessionId, JSON.stringify(sessionMetas.get(sessionId) ?? null));
      return "end_turn";
    case "session-cwd":
      // The folder the conversation was opened in.
      say(sessionId, sessionCwds.get(sessionId) ?? "(none)");
      return "end_turn";
    case "search": {
      // A web search, as Claude Code makes one: a tool call of the kind "fetch", which a harness set to ask asks for.
      const toolCallId = `search-${Date.now()}`;
      const title = `Search "${rest.join(" ")}"`;
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title, kind: "fetch", status: "pending" });
      if ((modes.get(sessionId) ?? "auto") !== "auto") {
        const answer = await ask("session/request_permission", {
          sessionId,
          toolCall: { toolCallId, title, kind: "fetch", _meta: { claudeCode: { toolName: "WebSearch" } } },
          options: [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "reject", name: "Reject", kind: "reject_once" },
          ],
        });
        const outcome = answer?.outcome ?? {};
        if (outcome.outcome !== "selected" || outcome.optionId !== "allow") {
          update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "failed" });
          say(sessionId, "I was not allowed to search, so I answer from what I know.");
          return outcome.outcome === "cancelled" ? "cancelled" : "end_turn";
        }
      }
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
      say(sessionId, `searched: ${rest.join(" ")}`);
      return "end_turn";
    }
    case "write":
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(path.join(home, rest[0]), rest.slice(1).join(" "));
      say(sessionId, "written");
      return "end_turn";
    case "read": {
      const file = path.join(home, rest[0]);
      say(sessionId, fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "(missing)");
      return "end_turn";
    }
    case "tool-left-running": {
      const toolCallId = `call-${Date.now()}`;
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "run", kind: "execute", status: "pending" });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, title: "run forever", status: "in_progress" });
      say(sessionId, "left it running");
      return "end_turn";
    }
    case "tool-until-stopped": {
      const toolCallId = `call-${Date.now()}`;
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "run a script", kind: "execute", status: "pending" });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "in_progress" });
      while (!cancelled.has(sessionId)) await sleep(20);
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "failed" });
      return "cancelled";
    }
    case "late-input": {
      // "late-input <page id>": a connector's tool named before its input is known, with the input given by a later
      // update, as Claude Code does, then an answer that holds no address.
      const toolCallId = `call-${Date.now()}`;
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "mcp__notion__notion-update-page", kind: "other", status: "pending", rawInput: {} });
      // The input comes in two parts: first what is known as the call is written, then the whole of it as it ends.
      const rawInput = { data: { page_id: rest[0] ?? "", command: "replace_content" } };
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "in_progress", rawInput: { data: { command: "replace_content" } } });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "in_progress", rawInput: { data: { command: "replace_content" } } });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", rawInput, rawOutput: JSON.stringify({ page_id: rest[0] }) });
      say(sessionId, "changed it");
      return "end_turn";
    }
    case "use": {
      // "use <connector> <tool> [arguments as JSON]": call one of a connector's tools, as Claude Code does: unless it
      // is set to decide by itself, it first asks, giving the tool's own name, and then makes the call to the
      // connector it was given, over the network or by starting the connector's program.
      const [connectorName, toolName, ...json] = rest;
      const server = (connectors.get(sessionId) ?? []).find((each) => each.name === connectorName);
      if (!server) {
        say(sessionId, `(no connector ${connectorName})`);
        return "end_turn";
      }
      const toolCallId = `call-${Date.now()}`;
      const _meta = { claudeCode: { toolName: `mcp__${connectorName}__${toolName}`, mcpServer: { name: connectorName, source: "config" } } };
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: `${connectorName} - ${toolName} (MCP)`, kind: "other", status: "pending" });
      if ((modes.get(sessionId) ?? "auto") !== "auto") {
        const answer = await ask("session/request_permission", {
          sessionId,
          toolCall: { toolCallId, title: `${connectorName} - ${toolName} (MCP)`, kind: "other", _meta },
          options: [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "reject", name: "Reject", kind: "reject_once" },
          ],
        });
        const outcome = answer?.outcome ?? {};
        if (outcome.outcome !== "selected" || outcome.optionId !== "allow") {
          update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "failed" });
          say(sessionId, "the harness was not allowed to call it");
          return outcome.outcome === "cancelled" ? "cancelled" : "end_turn";
        }
      }
      const args = json.length > 0 ? JSON.parse(json.join(" ")) : {};
      // A real harness lists a connector's tools before it calls one, so Catervas knows each tool's own hints.
      const listing = { jsonrpc: "2.0", id: 6, method: "tools/list" };
      const call = { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: toolName, arguments: args } };
      let answer;
      try {
        if ("url" in server) {
          const post = async (message) => {
            const response = await fetch(server.url, {
              method: "POST",
              headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])) },
              body: JSON.stringify(message),
            });
            // A connector may answer as a stream of events, with the JSON on a data line.
            const text = await response.text();
            const data = text.split("\n").find((line) => line.startsWith("data:"));
            return JSON.parse(data ? data.slice(5) : text);
          };
          await post(listing);
          answer = await post(call);
        } else {
          answer = await useProgram(server, [listing, call]);
        }
      } catch (error) {
        answer = { error: { message: error.message } };
      }
      const said = answer?.result?.content?.[0]?.text ?? answer?.error?.message ?? JSON.stringify(answer);
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: answer?.result?.isError ? "failed" : "completed", rawOutput: said });
      say(sessionId, said);
      return "end_turn";
    }
    case "titled":
      // "titled <title>": the harness names the conversation itself, as Claude Code does a few seconds in.
      update(sessionId, { sessionUpdate: "session_info_update", title: rest.join(" ") });
      say(sessionId, "named it");
      return "end_turn";
    case "shell":
    case "shell-fails": {
      // "shell <command> => <what it prints>": a command run in a terminal, as a real harness reports one.
      const [line, printed = ""] = rest.join(" ").split(" => ");
      const toolCallId = `call-${Date.now()}`;
      update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId,
        title: "Terminal",
        kind: "execute",
        status: "pending",
        rawInput: { command: line },
      });
      update(sessionId, {
        sessionUpdate: "tool_call_update",
        toolCallId,
        status: command === "shell" ? "completed" : "failed",
        rawOutput: printed,
      });
      say(sessionId, "ran it");
      return "end_turn";
    }
    case "tool":
    case "tool-long":
    case "longtool": {
      const toolCallId = `call-${Date.now()}`;
      const kind = command === "tool" ? (rest[0] ?? "execute") : "execute";
      const title =
        command === "tool"
          ? "run ls"
          : command === "tool-long"
            ? "run mkdir -p reports && echo 'May sales 410' > reports/may.txt && cat reports/may.txt"
            : `run ${"x".repeat(Number(rest[0] ?? 100))}`;
      update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId,
        title,
        kind,
        status: "pending",
        rawInput: { command: "ls" },
      });
      if ((modes.get(sessionId) ?? "auto") === "auto") {
        update(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "completed",
          rawOutput: "file-a file-b",
        });
        say(sessionId, "tool ran without asking");
        return "end_turn";
      }
      const answer = await ask("session/request_permission", {
        sessionId,
        toolCall: { toolCallId, title, kind },
        options: [
          ...(command === "tool-long"
            ? [
                {
                  optionId: "allow-always",
                  name: "Yes, and don't ask again for mkdir -p reports and echo 'May sales 410' commands",
                  kind: "allow_always",
                },
              ]
            : []),
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      });
      const outcome = answer?.outcome ?? {};
      if (outcome.outcome === "selected" && ["allow", "allow-always"].includes(outcome.optionId)) {
        update(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "completed",
          rawOutput: "file-a file-b",
        });
        say(sessionId, "tool ran");
        return "end_turn";
      }
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "failed" });
      say(sessionId, "tool rejected");
      return outcome.outcome === "cancelled" ? "cancelled" : "end_turn";
    }
    case "mode":
      say(sessionId, modes.get(sessionId) ?? "auto");
      return "end_turn";
    case "plan": {
      // Like Claude Code in plan mode: the plan is shown in a request to leave
      // plan mode, whose answers also choose the mode to carry it out in. Once
      // answered, the harness reports its new mode twice, as Claude Code does.
      if ((modes.get(sessionId) ?? "auto") !== "plan") {
        say(sessionId, "not in plan mode");
        return "end_turn";
      }
      const toolCallId = `call-${Date.now()}`;
      const plan = rest.join(" ") || "a plan";
      update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId,
        title: "Approve Plan",
        kind: "switch_mode",
        status: "pending",
        rawInput: { plan },
      });
      const answer = await ask("session/request_permission", {
        sessionId,
        toolCall: { toolCallId, title: "Approve Plan", kind: "switch_mode" },
        options: [
          { optionId: "exit-plan-auto", name: "Yes, and decide alone", kind: "allow_always" },
          { optionId: "exit-plan-ask", name: "Yes, and ask first", kind: "allow_once" },
          { optionId: "reject", name: "No, keep planning", kind: "reject_once" },
        ],
      });
      const outcome = answer?.outcome ?? {};
      const next =
        outcome.optionId === "exit-plan-auto" ? "auto" : outcome.optionId === "exit-plan-ask" ? "ask" : null;
      if (outcome.outcome !== "selected" || next === null) {
        update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "failed" });
        say(sessionId, "still planning");
        return outcome.outcome === "cancelled" ? "cancelled" : "end_turn";
      }
      modes.set(sessionId, next);
      update(sessionId, { sessionUpdate: "current_mode_update", currentModeId: next });
      update(sessionId, { sessionUpdate: "config_option_update", configOptions: configOptions(sessionId) });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
      say(sessionId, `plan approved, now ${next}`);
      return "end_turn";
    }
    case "connectors":
      say(sessionId, JSON.stringify(connectors.get(sessionId) ?? []));
      return "end_turn";
    case "system-prompt": {
      // What this conversation was given to add to the harness's own system prompt.
      const given = systemPrompts.get(sessionId);
      say(sessionId, given ? given.content.map((block) => block.text).join("\n\n") : "(none)");
      return "end_turn";
    }
    case "skills": {
      const dir = path.join(home, ".fake", "skills");
      const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
      say(sessionId, names.join(",") || "(none)");
      return "end_turn";
    }
    case "whoami":
      say(sessionId, signedInWith ? `signed in with ${signedInWith}` : "not signed in");
      return "end_turn";
    case "model":
      say(sessionId, model(sessionId));
      return "end_turn";
    case "effort":
      say(sessionId, efforts.get(sessionId) ?? "medium");
      return "end_turn";
    case "git-credential": {
      const git = spawn("git", ["credential", "fill"], { stdio: ["pipe", "pipe", "ignore"] });
      let output = "";
      git.stdout.on("data", (chunk) => (output += chunk));
      git.stdin.end(`url=${rest[0]}\n\n`);
      await new Promise((resolve) => git.on("exit", resolve));
      say(sessionId, output.trim() || "(none)");
      return "end_turn";
    }
    case "workspace-tool": {
      // Calls one tool of the workspace connector this conversation was given, as a harness does, and says its
      // answer: "workspace-tool give_file {"path":"x.pdf"}". The arguments are the rest of the line, as JSON.
      const [tool] = rest;
      // Only the first line: a note Catervas added under the message, such as one naming attached files, is not part of it.
      const line = text.trim().split("\n")[0];
      const args = JSON.parse(line.slice(line.indexOf(tool) + tool.length).trim() || "{}");
      const server = (connectors.get(sessionId) ?? []).find((each) => each.name === "catervas-workspace");
      if (!server) {
        say(sessionId, "(no workspace connector)");
        return "end_turn";
      }
      const toolCallId = `call-${Date.now()}-${nextRequest}`;
      const _meta = { claudeCode: { toolName: `mcp__catervas-workspace__${tool}`, mcpServer: { name: "catervas-workspace", source: "config" } } };
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: tool, kind: "other", status: "pending", rawInput: args, _meta });
      try {
        const response = await fetch(server.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])),
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
        });
        const answer = await response.json();
        const words = answer.result?.content?.[0]?.text ?? JSON.stringify(answer);
        update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: answer.result?.isError ? "failed" : "completed" });
        say(sessionId, words);
      } catch (error) {
        update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "failed" });
        say(sessionId, `failed: ${error.cause?.code ?? error.message}`);
      }
      return "end_turn";
    }
    case "steerable": {
      // "steerable N": N slow steps in one reply. Between steps it reads the messages steered into the turn, as a
      // real harness does at its next pause, and says "steered: <message>" for each. "skip the rest" ends the work
      // after the step it was read at. The reply ends with how many steps were done.
      const total = Number(rest[0] ?? 3);
      let done = 0;
      for (let at = 0; at < total; at++) {
        const toolCallId = `steerable-${Date.now()}-${at}`;
        update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: `Step ${at + 1}`, kind: "other", status: "pending", rawInput: {} });
        await new Promise((resolve) => setTimeout(resolve, Number(rest[1] ?? 400)));
        update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", rawOutput: "" });
        done += 1;
        if (cancelled.has(sessionId)) return "cancelled";
        const heard = steered.get(sessionId) ?? [];
        steered.delete(sessionId);
        for (const message of heard) {
          // Goose shows a steered message once it reads it, marked as a steer.
          if (steerKind === "goose") update(sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text: message }, _meta: { goose: { steer: true } } });
          say(sessionId, `steered: ${message}. `);
        }
        if (heard.some((message) => message.includes("skip the rest"))) break;
      }
      say(sessionId, `done after ${done} steps`);
      return "end_turn";
    }
    case "steps": {
      // "steps [...]": several tool calls in one reply, then "done", for walks through the chat. Each entry is
      // {"title", "kind", "output", "wait"} for a tool of the harness's own, or {"tool", "args"} for a workspace tool, named
      // as Claude Code names a connector's tool.
      const line = text.split("\n").find((each) => each.startsWith("steps ["));
      const entries = JSON.parse(line.slice(line.indexOf("[")));
      const server = (connectors.get(sessionId) ?? []).find((each) => each.name === "catervas-workspace");
      for (const [at, entry] of entries.entries()) {
        const toolCallId = `call-${Date.now()}-${at}`;
        if (entry.tool) {
          update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: `mcp__catervas-workspace__${entry.tool}`, kind: "other", status: "pending", rawInput: {} });
          update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "in_progress", rawInput: entry.args ?? {} });
          const response = await fetch(server.url, {
            method: "POST",
            headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])) },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: entry.tool, arguments: entry.args ?? {} } }),
          });
          const answer = await response.json();
          const words = answer.result?.content?.[0]?.text ?? "";
          update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: answer.result?.isError ? "failed" : "completed", rawOutput: words });
        } else {
          update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: entry.title, kind: entry.kind ?? "other", status: "pending", rawInput: {} });
          // "wait": how long the call stays running, in milliseconds, as a slow one does.
          await new Promise((resolve) => setTimeout(resolve, entry.wait ?? 50));
          update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", rawOutput: entry.output ?? "" });
        }
      }
      say(sessionId, "done");
      return "end_turn";
    }
    case "use-connector": {
      const [server] = connectors.get(sessionId) ?? [];
      if (!server) {
        say(sessionId, "(no connector)");
        return "end_turn";
      }
      try {
        const response = await fetch(server.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])),
          },
          body: "{}",
        });
        say(sessionId, `${response.status} ${await response.text()}`);
      } catch (error) {
        say(sessionId, `failed: ${error.cause?.code ?? error.message}`);
      }
      return "end_turn";
    }
    case "sh": {
      // Stands in for the shell tool of a real harness: runs one command line and says what it printed.
      const shell = spawn("/bin/sh", ["-c", rest.join(" ")], { stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      shell.stdout.on("data", (chunk) => (output += chunk));
      shell.stderr.on("data", (chunk) => (output += chunk));
      await new Promise((resolve) => shell.on("exit", resolve));
      say(sessionId, output.trim() || "(no output)");
      return "end_turn";
    }
    case "exists":
      say(sessionId, fs.existsSync(rest[0]) ? "yes" : "no");
      return "end_turn";
    case "listen": {
      const port = Number(process.env.PORT);
      const server = http.createServer((_request, response) =>
        response.end(`served by ${process.env.CATERVAS_AGENT_NAME}`),
      );
      // Inside a container a server must listen on every address to be reachable from outside it.
      await new Promise((resolve) => server.listen(port, process.env.HOST ?? "127.0.0.1", resolve));
      say(sessionId, String(port));
      return "end_turn";
    }
    case "listen-with-helper": {
      const port = Number(process.env.PORT);
      const host = process.env.HOST ?? "127.0.0.1";
      const site = http.createServer((_request, response) => response.end("the site"));
      await new Promise((resolve) => site.listen(port, host, resolve));
      // Like a debugger or a dev tool's own channel: a port the system picks, outside the block.
      const helper = http.createServer((_request, response) => response.end("a helper"));
      await new Promise((resolve) => helper.listen(0, host, resolve));
      say(sessionId, `${port} ${helper.address().port}`);
      return "end_turn";
    }
    // As Claude Code's bridge did when the owner's 5-hour limit ran out on 12 December 2026 (card kcard_713cfb9efa):
    // a usage update that says the limit refused the call, the limit's words as an ordinary reply, and a turn that
    // stays open because a helper still works in the background, until the turn is cancelled.
    case "limit-hit": {
      update(sessionId, {
        sessionUpdate: "usage_update",
        used: 10,
        size: 100,
        _meta: { "_claude/rateLimit": { status: "rejected", resetsAt: 1797141600, rateLimitType: "five_hour" } },
      });
      say(sessionId, "You've hit your 5-hour limit · resets 2am (America/New_York)");
      while (!cancelled.has(sessionId)) await sleep(20);
      return "cancelled";
    }
    // The 5-hour limit is used up, but the account pays for extra usage, so the turn goes on.
    case "limit-overage": {
      update(sessionId, {
        sessionUpdate: "usage_update",
        used: 10,
        size: 100,
        _meta: {
          "_claude/rateLimit": { status: "rejected", resetsAt: 1797141600, rateLimitType: "five_hour", overageStatus: "allowed", isUsingOverage: true },
        },
      });
      await sleep(100);
      say(sessionId, "paid extra");
      return "end_turn";
    }
    case "limit-ok": {
      update(sessionId, {
        sessionUpdate: "usage_update",
        used: 10,
        size: 100,
        _meta: { "_claude/rateLimit": { status: "allowed", resetsAt: 1797141600, rateLimitType: "five_hour" } },
      });
      say(sessionId, "still fine");
      return "end_turn";
    }
    case "spawn": {
      const child = spawn("sleep", ["600"], { stdio: "ignore" });
      say(sessionId, String(child.pid));
      return "end_turn";
    }
    case "spend": {
      say(sessionId, "spent");
      update(sessionId, { sessionUpdate: "usage_update", used: 10, size: 100, cost: { amount: Number(rest[0]), currency: "USD" } });
      return "end_turn";
    }
    case "plan-steps": {
      const entries = rest
        .join(" ")
        .split("|")
        .map((each) => each.trim())
        .filter(Boolean)
        .map((each) => {
          const status = each.startsWith("[x]") ? "completed" : each.startsWith("[>]") ? "in_progress" : "pending";
          return { content: each.replace(/^\[[x>]\]\s*/, ""), status, priority: "medium" };
        });
      update(sessionId, { sessionUpdate: "plan", entries });
      say(sessionId, "steps noted");
      return "end_turn";
    }
    case "remember":
      fs.appendFileSync(sessionFile(sessionId), `${rest.join(" ")}\n`);
      say(sessionId, "remembered");
      return "end_turn";
    case "recall": {
      const lines = fs.readFileSync(sessionFile(sessionId), "utf8").split("\n").filter(Boolean);
      say(sessionId, lines.length > 0 ? lines.join(", ") : "(nothing)");
      return "end_turn";
    }
    case "spawn-detached": {
      // A program that cuts itself loose from the harness, as a server left in the background does.
      const child = spawn("sleep", ["600"], { stdio: "ignore", detached: true });
      child.unref();
      say(sessionId, String(child.pid));
      return "end_turn";
    }
    case "listen-detached": {
      const port = Number(process.env.PORT);
      const script =
        "require('node:http').createServer((q, r) => r.end('served in the background'))" +
        ".listen(Number(process.env.PORT), process.env.HOST || '127.0.0.1')";
      const child = spawn(process.execPath, ["-e", script], { stdio: "ignore", detached: true });
      child.unref();
      say(sessionId, String(port));
      return "end_turn";
    }
    case "crash":
      process.exit(3);
      return "end_turn";
    default:
      say(sessionId, "echo: ");
      say(sessionId, text);
      return "end_turn";
  }
}

async function handle(message) {
  if (message.method === undefined) {
    const resolve = waiting.get(message.id);
    if (resolve) {
      waiting.delete(message.id);
      resolve(message.result);
    }
    return;
  }
  const { id, method, params } = message;
  switch (method) {
    case "initialize":
      gooseNotices = params?.clientCapabilities?._meta?.goose?.customNotifications === true;
      send({
        id,
        result: {
          protocolVersion: 1,
          ...(steerKind === "goose" && { agentInfo: { name: "goose", version: "1.62.0" } }),
          ...(steerKind === "standard" && { _meta: { steering: { supported: true } } }),
          agentCapabilities: {
            loadSession: canLoad,
            mcpCapabilities: { http: true },
            ...(takesSystemPrompt && { sessionCapabilities: { systemPrompt: {} } }),
          },
          authMethods: [
            { id: "account", name: "Fake account", description: "Sign in with a pretend account" },
            ...(offersSetup
              ? [{ id: "setup", name: "Set up the fake harness", description: "Runs in a terminal", type: "terminal", args: ["--setup"] }]
              : []),
          ],
        },
      });
      return;
    case "session/new": {
      // A file named "signed-out" makes the harness refuse to open a conversation,
      // the way a real one does when nobody has signed it in to a model account.
      if (fs.existsSync(path.join(fakeHome, "signed-out"))) {
        send({ id, error: { code: -32000, message: "Authentication required" } });
        return;
      }
      if (fs.existsSync(needsSetup)) {
        send({ id, error: { code: -32603, message: "Internal error", data: { details: "storage_unavailable" } } });
        return;
      }
      const sessionId = `fake-session-${Date.now().toString(36)}-${process.pid}-${nextSession++}`;
      connectors.set(sessionId, params.mcpServers ?? []);
      systemPrompts.set(sessionId, params.systemPrompt);
      sessionCwds.set(sessionId, params.cwd);
      sessionMetas.set(sessionId, params._meta);
      openSessions.add(sessionId);
      fs.mkdirSync(sessionsDir, { recursive: true });
      fs.writeFileSync(sessionFile(sessionId), "");
      if (process.env.FAKE_SERVICE) keepService(sessionId, process.env.FAKE_SERVICE);
      send({ id, result: { sessionId, configOptions: configOptions(sessionId) } });
      listCommands(sessionId);
      return;
    }
    case "session/load": {
      const sessionId = params.sessionId;
      // A file named "load-hangs" makes the harness never answer a request to pick a conversation up.
      if (fs.existsSync(path.join(fakeHome, "load-hangs"))) return;
      if (!canLoad || !fs.existsSync(sessionFile(sessionId))) {
        send({ id, error: { code: -32002, message: "There is no such conversation to pick up." } });
        return;
      }
      const kept = fs.existsSync(serviceFile(sessionId)) ? fs.readFileSync(serviceFile(sessionId), "utf8") : null;
      const needs = kept ? SERVICE_KEYS[kept] : undefined;
      if (needs && !process.env[needs]) {
        send({ id, error: { code: -32603, message: "Internal error", data: `Failed to get provider while loading ACP session: Configuration value not found: ${needs}` } });
        return;
      }
      if (kept) services.set(sessionId, kept);
      connectors.set(sessionId, params.mcpServers ?? []);
      systemPrompts.set(sessionId, params.systemPrompt);
      sessionCwds.set(sessionId, params.cwd);
      sessionMetas.set(sessionId, params._meta);
      openSessions.add(sessionId);
      listCommands(sessionId);
      // A real harness plays the whole conversation back while it loads it.
      for (const line of fs.readFileSync(sessionFile(sessionId), "utf8").split("\n").filter(Boolean)) {
        update(sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text: `remember ${line}` } });
        update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "remembered" } });
      }
      send({ id, result: { configOptions: configOptions(sessionId) } });
      return;
    }
    case "_fake/sign-in": {
      // Like Goose's ChatGPT sign-in (its request _goose/unstable/providers/config/authenticate): the harness opens
      // the sign-in page through the BROWSER program, after a page elsewhere that Catervas must not show, waits for
      // the browser to come back, keeps the sign-in in a file of its own and answers that the service is set up.
      if (process.env.BROWSER) {
        spawnSync(process.env.BROWSER, ["https://elsewhere.example.com/not-a-sign-in"]);
        spawnSync(process.env.BROWSER, ["https://signin.example.com/authorize?state=fake"]);
      }
      setTimeout(() => {
        fs.mkdirSync(fakeHome, { recursive: true });
        fs.writeFileSync(path.join(fakeHome, "signed-in.json"), "{}");
        send({ id, result: { status: { providerId: "fake-service", isConfigured: true } } });
      }, 1500);
      return;
    }
    case "authenticate":
      if (params.methodId !== "account") {
        send({ id, error: { code: -32602, message: "Unknown sign-in method" } });
        return;
      }
      signedInWith = params.methodId;
      send({ id, result: {} });
      return;
    case "session/set_config_option":
      if (params.configId === "model") models.set(params.sessionId, params.value);
      if (params.configId === "provider") keepService(params.sessionId, params.value);
      if (params.configId === "mode") modes.set(params.sessionId, params.value);
      if (params.configId === "effort") efforts.set(params.sessionId, params.value);
      send({ id, result: { configOptions: configOptions(params.sessionId) } });
      return;
    case "session/prompt": {
      const sessionId = params.sessionId;
      if (!openSessions.has(sessionId)) {
        // As claude-agent-acp answers for a conversation it no longer holds, such as after its Claude Code died.
        send({ id, error: { code: -32002, message: "Resource not found" } });
        return;
      }
      cancelled.delete(sessionId);
      const text = (params.prompt ?? [])
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join(" ");
      // "die": the Claude Code program carrying this conversation is killed, as by the system on 25 November 2026.
      // Like claude-agent-acp, the reply ends with its error and the bridge forgets the conversation, while its
      // record stays on disk, so it can be picked up again with session/load.
      if (text.startsWith("die")) {
        openSessions.delete(sessionId);
        send({ id, error: { code: -32603, message: "Internal error", data: { details: "The Claude Agent process exited unexpectedly. Please start a new session." } } });
        return;
      }
      // "limit-then-fail": as the other conversation of 12 December 2026 (card kcard_713cfb9efa): the usage limit is
      // reported, then the reply ends with Claude Code's own error.
      if (text.startsWith("limit-then-fail")) {
        update(sessionId, {
          sessionUpdate: "usage_update",
          used: 10,
          size: 100,
          _meta: { "_claude/rateLimit": { status: "rejected", resetsAt: 1797141600, rateLimitType: "five_hour" } },
        });
        send({ id, error: { code: -32603, message: "Internal error", data: { details: "You've hit your 5-hour limit" } } });
        return;
      }
      // "limited-if NAME": as a model's maker at its limit, when the variable NAME is set: the reply is refused with a
      // rate-limit error, as Goose passes on a 429. Otherwise the message is answered as any other.
      // The refusal comes from the service the conversation runs on, so a key that is only at hand for picking
      // conversations up again (see `services`) is not refused.
      // Words after the name are the maker's own refusal, such as Claude Code's for a subscription at its limit:
      // "limited-if NAME You've hit your 5-hour limit · resets 4pm (America/New_York)" (owner's fault of 19 December 2026).
      const limitedVar = text.startsWith("limited-if ") ? (text.split(/\s+/)[1] ?? "") : "";
      const onService = services.get(sessionId);
      if (limitedVar && process.env[limitedVar] && (onService === undefined || !SERVICE_KEYS[onService] || SERVICE_KEYS[onService] === limitedVar)) {
        // Only the person's own first line: Catervas's note on a thread's first message follows it and is no refusal.
        const ownWords = text.split("\n")[0].slice("limited-if ".length + limitedVar.length).trim();
        send({ id, error: { code: -32603, message: "Internal error", data: { details: ownWords || "Rate limit reached for requests (429 Too Many Requests). Try again in 60 minutes." } } });
        return;
      }
      // Like Claude Code before it is signed in: the message is refused with "Authentication required".
      if (text.startsWith("needs-sign-in") && signedInWith === null) {
        send({ id, error: { code: -32000, message: "Authentication required" } });
        return;
      }
      // Goose tells the client the turn's run id as it starts, and that none is going once it ends.
      const runId = `run-${nextRun++}`;
      activeRuns.set(sessionId, runId);
      if (steerKind === "goose") update(sessionId, { sessionUpdate: "session_info_update", _meta: { goose: { activeRunId: runId } } });
      const stopReason = await runPrompt(sessionId, text).finally(() => {
        activeRuns.delete(sessionId);
        steered.delete(sessionId);
        if (steerKind === "goose") update(sessionId, { sessionUpdate: "session_info_update", _meta: { goose: { activeRunId: null } } });
      });
      if (typeof stopReason === "object" && stopReason?.refused) {
        send({ id, error: { code: -32603, message: "Internal error", data: { details: stopReason.refused } } });
        return;
      }
      send({ id, result: { stopReason } });
      return;
    }
    case "session/cancel":
      cancelled.add(params.sessionId);
      return;
    case "_session/steering": {
      if (steerKind !== "standard") {
        send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
        return;
      }
      const text = (params.prompt ?? []).filter((block) => block.type === "text").map((block) => block.text).join(" ");
      if (!activeRuns.has(params.sessionId)) {
        // As claude-agent-acp answers a host that asked to keep a message no turn can take.
        if (params._meta?.steering?.idleBehavior === "promptRequired") send({ id, result: { outcome: "promptRequired", reason: "noRunningTurn" } });
        else send({ id, error: { code: -32602, message: "The stand-in starts no turn from a steer." } });
        return;
      }
      steered.set(params.sessionId, [...(steered.get(params.sessionId) ?? []), text]);
      send({ id, result: { outcome: "injected" } });
      return;
    }
    case "_goose/unstable/session/steer": {
      if (steerKind !== "goose") {
        send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
        return;
      }
      const text = (params.prompt ?? []).filter((block) => block.type === "text").map((block) => block.text).join(" ");
      const running = activeRuns.get(params.sessionId);
      // As goose-acp 1.62.0 answers: invalid params with the reason in data.
      if (!running) {
        send({ id, error: { code: -32602, message: "Invalid params", data: "no active run to steer" } });
        return;
      }
      if (running !== params.expectedRunId) {
        send({ id, error: { code: -32602, message: "Invalid params", data: { message: `expected active run id \`${params.expectedRunId}\` but found \`${running}\``, expectedRunId: params.expectedRunId, actualRunId: running } } });
        return;
      }
      steered.set(params.sessionId, [...(steered.get(params.sessionId) ?? []), text]);
      send({ id, result: { runId: running, messageId: `steer_${Date.now()}` } });
      return;
    }
    case "_goose/unstable/session/export": {
      const saved = helperRecords.get(params.sessionId);
      if (!saved) send({ id, error: { code: -32603, message: "Internal error", data: `Session not found: ${params.sessionId}` } });
      else send({ id, result: { data: JSON.stringify(saved, null, 2) } });
      return;
    }
    case "_goose/unstable/context/report": {
      // As goose-acp 1.62.0 answers (crates/goose/src/agents/context_report.rs), with no call to the model and also
      // while a turn is going: the instruction files of its settings folder as one segment "Hint files", joined as
      // Goose joins them, beside its own prompt and the conversation. Tokens are counted as a quarter of the characters,
      // where Goose uses its own tokenizer. A file named "no-context-report" makes it a harness that does not know the
      // request, and "provider-context" one whose model service keeps the conversation itself (Claude Code).
      if (fs.existsSync(path.join(fakeHome, "no-context-report"))) {
        send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
        return;
      }
      if (!connectors.has(params.sessionId)) {
        send({ id, error: { code: -32603, message: "Internal error", data: `Session not found: ${params.sessionId}` } });
        return;
      }
      const model = { provider: "stand-in", modelName: "stand-in-model", contextLimit: 200000 };
      if (fs.existsSync(path.join(fakeHome, "provider-context"))) {
        send({ id, result: { model, totalTokens: 0, segments: [], providerManagesContext: true, autoCompactionPending: false } });
        return;
      }
      const settings = path.join(process.env.GOOSE_PATH_ROOT ?? path.join(process.env.HOME ?? "", ".goose"), "config");
      // Catervas names the files in CONTEXT_FILE_NAMES for Goose; a stand-in started without it reads the same list.
      let names = [".goosehints", "AGENTS.md", "CATERVAS.md", "PROJECT.md", "MEMORY.md", "CODEMAP.md"];
      try {
        if (process.env.CONTEXT_FILE_NAMES) names = JSON.parse(process.env.CONTEXT_FILE_NAMES);
      } catch {}
      const read = names.map((name) => path.join(settings, name)).filter((file) => fs.existsSync(file)).map((file) => fs.readFileSync(file, "utf8"));
      const tokens = (text) => Math.ceil([...text].length / 4);
      const preview = (text) => {
        const all = [...text];
        return all.length <= 2000 ? text : `${all.slice(0, 2000).join("")}… (+${all.length - 2000} more chars)`;
      };
      const segments = [{ category: "system_prompt", label: "Base system prompt", source: "prompts/system.md", tokenCount: 180, contentPreview: "You are the stand-in." }];
      if (read.length > 0) {
        const hints = `\n### Global Hints\nThese are my global goose hints.\n${read.join("\n")}`;
        segments.push({ category: "additional_instructions", label: "Hint files", tokenCount: tokens(hints), contentPreview: preview(hints) });
      }
      segments.push({ category: "tool_definitions", label: "developer", source: "5 tools", tokenCount: 379, parts: [] });
      segments.push({ category: "messages", label: "User messages", tokenCount: 12, parts: [] });
      const totalTokens = segments.reduce((sum, segment) => sum + segment.tokenCount, 0);
      send({ id, result: { model, totalTokens, segments, providerManagesContext: false, autoCompactionPending: false } });
      return;
    }
    default:
      if (id !== undefined) {
        send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
      }
  }
}

const lines = readline.createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (line.trim() === "") return;
  handle(JSON.parse(line)).catch((error) => {
    process.stderr.write(`fake agent error: ${error.stack ?? error}\n`);
  });
});
lines.on("close", () => process.exit(0));
