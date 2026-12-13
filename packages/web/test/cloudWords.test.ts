import { describe, expect, it } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import { choicesNotYet, conversationNote, newAgentChoices, optionsWords, plainRefusal, repeatsRefusal, signInAddress, terminalNote } from "../src/cloudWords";
import { stateOf } from "../src/Home";
import { statusOf } from "../src/ui";
import type { AgentView } from "@catervas/daemon";
import { isChanging, wakeButtons } from "../src/wake";

// Faults from the browser trial on the cloud test copy, 21 November 2026. Each is fixed for an agent that sleeps
// (the cloud's), and each test also checks that an agent on a person's own computer keeps its old words.
const sleeper = { name: "Ada", asleep: true };
const computer = { name: "Ada" };
const LIMIT = "This workspace has used its spending limit for the month ($1.00 of $1.00), so Catervas refused the call to the model.";

describe("Home's agent list (fault 1)", () => {
  it("offers to wake a sleeping agent or put it to sleep, not to start or stop it", () => {
    expect(wakeButtons({ asleep: true })).toEqual({ wake: "Wake up", sleep: "Put to sleep" });
    expect(isChanging({ state: "stopped", asleep: true, waiting: 1 })).toBe(true);
    expect(wakeButtons({})).toBeNull();
  });
});

describe("making an agent (fault 2)", () => {
  it("offers no 'None' workspace, no saved file and no question of where it runs where the host runs agents itself", () => {
    expect(newAgentChoices({ hostedAgents: true })).toEqual({ noWorkspace: false, fromFile: false, askWhere: false });
    expect(newAgentChoices(EVERYTHING_OFFERED)).toEqual({ noWorkspace: true, fromFile: true, askWhere: true });
  });
});

describe("a conversation after a sleep (fault 3)", () => {
  it("says that the next message carries it on, not that it ended", () => {
    expect(conversationNote(sleeper, { live: false, resumable: true })).toBe(
      "Ada has slept since this conversation. Your next message wakes it and carries the conversation on.",
    );
    expect(conversationNote(sleeper, { live: false, resumable: false })).toMatch(/cannot pick this conversation up again/);
    expect(conversationNote(sleeper, { live: true, resumable: false })).toBeNull();
  });

  it("keeps the old words on a person's own computer", () => {
    expect(conversationNote(computer, { live: false, resumable: false })).toBe("This conversation ended when the agent was stopped. Your next message starts a new one.");
    expect(conversationNote(computer, { live: false, resumable: true })).toBe("The agent was restarted since this conversation. Your next message carries it on.");
  });
});

describe("the terminal's line (fault 4)", () => {
  it("says in the cloud that nothing needs signing in, and keeps the old line elsewhere", () => {
    // Every model access is the workspace's (owner, 13 December 2026), so the terminal signs nothing in, anywhere.
    expect(terminalNote(sleeper)).toMatch(/uses the workspace's Model center, so nothing needs signing in here/);
    expect(terminalNote(computer)).toMatch(/uses the workspace's Model center, so nothing needs signing in here/);
    expect(terminalNote(computer)).not.toMatch(/signs in/);
  });
});

describe("a refusal at the spending limit (fault 5)", () => {
  it("shows Catervas's sentence alone, whether the agent program wraps it or not", () => {
    expect(plainRefusal(sleeper, `API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"${LIMIT}"}}`)).toBe(LIMIT);
    expect(plainRefusal(sleeper, `API Error: 400 ${LIMIT}`)).toBe(LIMIT);
  });

  it("leaves every other text, and every text on a person's own computer, exactly as it is", () => {
    expect(plainRefusal(sleeper, "Here is the page you asked for.")).toBe("Here is the page you asked for.");
    expect(plainRefusal(computer, `API Error: 400 ${LIMIT}`)).toBe(`API Error: 400 ${LIMIT}`);
    expect(plainRefusal(sleeper, "API Error: 400")).toBe("API Error: 400");
  });
});

describe("the trial's second run, 21 November 2026", () => {
  it("puts sleeping agents under Asleep on Home, and keeps Stopped for an agent on a person's own computer", () => {
    const agent = (over: Partial<AgentView>) => ({ name: "Ada", state: "stopped", activity: "idle", error: null, ...over }) as AgentView;
    expect(stateOf(statusOf(agent({ asleep: true })))).toBe("Asleep");
    expect(stateOf(statusOf(agent({ asleep: true, waiting: 1 })))).toBe("Working");
    expect(stateOf(statusOf(agent({})))).toBe("Stopped");
  });

  it("reads the limit's sentence out of Claude Code's error line, with its own \"Internal error:\" in front", () => {
    expect(plainRefusal(sleeper, `Internal error: API Error: 400 ${LIMIT}`)).toBe(LIMIT);
  });

  it("leaves out an error line that only repeats the refusal the agent has just said, in the cloud only", () => {
    expect(repeatsRefusal(sleeper, `Internal error: API Error: 400 ${LIMIT}`, `API Error: 400 ${LIMIT}`)).toBe(true);
    expect(repeatsRefusal(sleeper, `Internal error: API Error: 400 ${LIMIT}`, LIMIT)).toBe(true);
    // A different error, an error with no reply before it, and any error on a person's own computer stay.
    expect(repeatsRefusal(sleeper, "Internal error: API Error: 500 Overloaded", LIMIT)).toBe(false);
    expect(repeatsRefusal(sleeper, `Internal error: API Error: 400 ${LIMIT}`, null)).toBe(false);
    expect(repeatsRefusal(computer, `Internal error: API Error: 400 ${LIMIT}`, LIMIT)).toBe(false);
  });
});

describe("the mode, the model and the effort in the cloud", () => {
  const model = { id: "model", name: "Model", description: null, category: "model", value: "sonnet", choices: [{ value: "sonnet", name: "Sonnet", description: null }] };
  it("says under the message box when the choices come, until the agent program has listed them", () => {
    expect(choicesNotYet({ ...sleeper, options: [] })).toBe("The mode, the model and the effort can be chosen here once Ada has woken for its first conversation. Your first message wakes it.");
    expect(choicesNotYet({ ...sleeper, options: [model] })).toBeNull();
    // An agent on a person's own computer keeps its old place: nothing until a conversation is open.
    expect(choicesNotYet({ ...computer, options: [] })).toBeNull();
  });

  it("says in Settings that a change made while asleep is used at the next waking, and what is in force", () => {
    const words = optionsWords({ ...sleeper, options: [model] })!;
    expect(words.info).toContain("While it sleeps, the change is kept and used when it next wakes.");
    expect(words.info).toContain("the models are the ones the workspace's model key can use");
    expect(words.asleep).toBe("Ada is asleep. These are the choices it will use when it wakes.");
    expect(optionsWords({ ...sleeper, asleep: false, options: [model] })!.asleep).toBeNull();
    expect(optionsWords({ ...sleeper, options: [] })!.none).toBe("Its options appear here once Ada has woken for its first conversation. Your first message to it in the chat wakes it.");
    expect(optionsWords({ ...computer, options: [model] })).toBeNull();
  });

  it("shows the plain sentence the cloud host puts in place of the provider's refusal of a model", () => {
    const words = "This workspace's model key cannot use the model claude-opus-5-5, so the agent could not answer. Choose another model under the message box, or ask an Owner of the workspace to add a key that can use it, on the workspace's Model and spending tab.";
    const shown = `API Error: 404 ${JSON.stringify({ type: "error", error: { type: "not_found_error", message: words } })}`;
    expect(plainRefusal(sleeper, shown)).toBe(words);
    expect(repeatsRefusal(sleeper, shown, shown)).toBe(true);
  });
});

describe("Claude Code's own sign-in page in a terminal", () => {
  it("offers Anthropic's sign-in page from what Claude Code prints, and no other address", () => {
    const page = "https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c&response_type=code&state=abc";
    // As Claude Code prints it: a terminal link around the address, then the address again.
    expect(signInAddress(`If the browser didn't open, visit: \x1b]8;;${page}\x07${page}\x1b]8;;\x07\r\nPaste code here if prompted > `)).toBe(page);
    expect(signInAddress("visit: https://claude.com/cai/oauth/auth")).toBeNull();
    expect(signInAddress("visit: https://evil.example/oauth/authorize?code=true")).toBeNull();
  });
});
