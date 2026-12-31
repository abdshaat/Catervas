import { useGitHubSignIn } from "./GitHubSignIn";
import { GitHubMark } from "./WorkspaceGitHub";
import {
  AgentProgramSymbol,
  ConnectorsSymbol,
  DetailsSymbol,
  GeneralSymbol,
  InstructionsSymbol,
  ManageSymbol,
  SafetySymbol,
  SkillsSymbol,
} from "./placeSymbols";
import {
  Bot,
  Box,
  ChevronRight,
  Copy,
  Download,
  FileCode,
  FileText,
  GitPullRequest,
  Info,
  KeyRound,
  Layers,
  Power,
  Settings2,
  ShieldCheck,
  Tag,
  Eye,
  EyeOff,
  Trash2,
  Wrench,
  Hash,
  ExternalLink,
  Plus,
  X,
} from "lucide-react";
import { draftKey, keepDraft, readDraft } from "./drafts";
import { useEffect, useId, useRef, useState } from "react";
import { useFadeOnChange, useSlidingPill } from "./motion";
import { DEFAULT_PR_TEMPLATE, PR_TEMPLATE_LIMIT, PR_TEMPLATE_PRESETS, presetFor, type ApprovalPolicy } from "@catervas/core";
import type {
  AgentUsage,
  AgentView,
  ChatKeyView,
  HarnessFileView,
  SkillCatalogEntry,
  SkillInfo,
  SlackStatus,
} from "@catervas/daemon";
import { Chooser } from "./Chooser";
import { Markdown } from "./Markdown";
import { skillLibrary } from "./skillLibrary";
import { OpenedSkill, SkillLibrary } from "./Skills";
import { choiceWarning, modeOf, modeWords } from "./modeWords";
import { changesBuiltIn, forReading, ownPart, withOwnPart } from "./ownInstructions";
import { parseSettings, preApproves, withSetting, type FormValue } from "./settingsForm";
import { Terminal } from "./Terminal";
import { addedFileName, addedFileProblem } from "./addedFiles";
import { store, useCatervas, type SettingsSection, type State, type Toolchain } from "./store";
import { Button, buttonClass, ConfirmButton, FIELD, ROW, rowTone, useHarnessName } from "./ui";

/**
 * Whatever holds a GitHub account and skills: one agent, or a group
 * of agents that share them. The same controls serve both.
 */
export type Holder = Pick<AgentView, "id" | "name" | "skills" | "github"> & {
  /** For an agent: the repositories in its workspace. A group has none. */
  repositories?: string[];
  /** For an agent in a group: the group, and what the agent has from it. */
  group?: AgentView["group"];
  inheritedSkills?: string[];
  githubInherited?: boolean;
};

/** A form's button becomes the main button once there is something to send. */
const lead = (ready: boolean) => (ready ? "primary" : "plain");

const POLICIES: { id: ApprovalPolicy; title: string; detail: string }[] = [
  {
    id: "ask",
    title: "Ask every time",
    detail: "Each question of the agent waits for your answer. Its mode decides what it asks about.",
  },
  {
    id: "auto-read",
    title: "Allow reading, ask for the rest",
    detail: "Questions about reading and searching files get a yes at once. The others wait for you.",
  },
  {
    id: "auto-all",
    title: "Allow everything",
    detail: "Each question gets a yes at once. The agent never waits for you.",
  },
];

type SectionId = SettingsSection;

/** Settings are split into these few sections, so only one short set of cards shows at a time. */
const SECTIONS: { id: SectionId; label: string; icon: React.ReactNode }[] = [
  { id: "details", label: "Details", icon: <DetailsSymbol size={17} /> },
  { id: "general", label: "General", icon: <GeneralSymbol size={17} /> },
  { id: "instructions", label: "Instructions", icon: <InstructionsSymbol size={17} /> },
  { id: "access", label: "Access", icon: <ConnectorsSymbol size={17} /> },
  { id: "safety", label: "Safety", icon: <SafetySymbol size={17} /> },
  { id: "manage", label: "Manage", icon: <ManageSymbol size={17} /> },
];

export function Settings({
  agent,
  startSection = "general",
  toolchains,
  github,
  onOpenSkills,
  askedAt = 0,
  confirmDelete = false,
}: {
  agent: AgentView;
  /** The section to open on, such as Harness when the chat sent the person to sign in. */
  startSection?: SectionId;
  toolchains: Toolchain[];
  /** True when a change was made that takes effect only when the agent next starts. */
  github: State["github"];
  /** Opens the agent's Skills tab. */
  onOpenSkills: () => void;
  /** Changes each time a section is asked for, so that the same section can be asked for again. */
  askedAt?: number;
  /** True when "Delete…" asked, so that the delete question is already showing. */
  confirmDelete?: boolean;
}) {
  const [name, setName] = useState(agent.name);
  const [nameSaved, setNameSaved] = useState(false);
  const [section, setSection] = useState<SectionId>(startSection);
  // A menu can ask again for a section while the settings are open.
  useEffect(() => setSection(startSection), [startSection, askedAt]);
  const show = (id: SectionId) => section === id;
  const sectionNav = useRef<HTMLElement>(null);
  const sectionPill = useSlidingPill(sectionNav, section);
  const sectionBody = useFadeOnChange<HTMLDivElement>(section);
  const [files, setFiles] = useHarnessFiles(agent.id);
  // Settings that let the harness act on its own mean Catervas's question never comes.
  const preApproving = files.some((file) => {
    if (file.format !== "json" || file.content === null) return false;
    const parsed = parseSettings(file.content);
    return "settings" in parsed && preApproves(parsed.settings);
  });
  const harnessName = useHarnessName();
  const [confirming, setConfirming] = useState(confirmDelete);
  const { removing: removingNow } = useCatervas();
  const removing = removingNow[agent.id] === true;
  useEffect(() => setName(agent.name), [agent.id, agent.name]);
  // Opened from "Delete…" in a menu, the question is already showing; otherwise it waits to be asked.
  useEffect(() => setConfirming(confirmDelete), [agent.id, confirmDelete, askedAt]);

  const visible = (id: string) => agent.toolchains === null || agent.toolchains.includes(id);
  function toggleToolchain(id: string) {
    const all = toolchains.map((toolchain) => toolchain.id);
    const current = agent.toolchains ?? all;
    const next = current.includes(id) ? current.filter((other) => other !== id) : [...current, id];
    void store.update(agent.id, { toolchains: next.length === all.length ? null : next });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <nav
        ref={sectionNav}
        aria-label="Sections of the settings"
        className="scroll-hint relative flex shrink-0 gap-1 overflow-x-auto px-4 pt-3 md:w-44 md:flex-col md:overflow-visible md:pt-4 md:pr-0 md:pl-6"
      >
        <span ref={sectionPill} aria-hidden className="slide-pill" />
        {SECTIONS.map((each) => (
          <button
            key={each.id}
            aria-current={section === each.id ? "true" : undefined}
            data-chosen={section === each.id ? "" : undefined}
            onClick={() => setSection(each.id)}
            // The open section's pill slides behind it, so the row itself stays clear.
            className={`${ROW} relative !w-auto shrink-0 md:!w-full ${section === each.id ? "font-medium text-ink" : rowTone(false)}`}
          >
            {each.icon}
            {each.label}
          </button>
        ))}
      </nav>
      <div ref={sectionBody} className="min-h-0 flex-1 overflow-y-auto">
      <div className="max-w-3xl space-y-4 px-4 pt-4 pb-10 md:px-6">
        {show("details") && <Details agent={agent} />}

        {show("general") && agent.made && (
        <Section title="Made for one job" icon={<Bot size={15} aria-hidden />}>
          <p className="text-[13px]">{agent.made.purpose}</p>
          <p className="mt-1.5 text-[12px] text-ink-2">
            {agent.made.by} made it on {new Date(agent.made.at).toLocaleDateString()}. You can read and change its role under
            Instructions, in {agent.harness.id === "codex" ? "its settings file, as developer_instructions" : "the file Role"}.
          </p>
        </Section>
        )}

        {show("general") && <>
        <Section
          title="Model"
          icon={<KeyRound size={15} aria-hidden />}
          info="This agent's keys, Claude tokens and ChatGPT plans are in its own Model center, in the workspace's Settings. No other agent uses them. Choose the model under the chat's message box."
        >
          <AgentModel agent={agent} />
        </Section>
        <Section title="Name" icon={<Tag size={15} aria-hidden />}>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() === "" || name.trim() === agent.name) return;
              void store.update(agent.id, { name: name.trim() }).then((ok) => {
                if (!ok) return;
                setName(name.trim());
                setNameSaved(true);
              });
            }}
          >
            <label htmlFor="agent-name" className="sr-only">
              Agent name
            </label>
            <input
              id="agent-name"
              value={name}
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setName(event.target.value);
                setNameSaved(false);
              }}
              className={`${FIELD} max-w-64 min-w-0 flex-1`}
            />
            <Button
              type="submit"
              variant={lead(name.trim() !== "" && name.trim() !== agent.name)}
              disabled={name.trim() === "" || name.trim() === agent.name}
            >
              Save
            </Button>
            {nameSaved && name.trim() === agent.name && (
              <span className="self-center text-[12px] text-ink-3" role="status">
                Saved.
              </span>
            )}
          </form>
        </Section>

        <Section
          title="Workspace"
          icon={<Layers size={15} aria-hidden />}
          info="An agent's workspace is chosen when the agent is made and cannot be changed afterwards. An agent in a workspace uses the workspace's GitHub account and skills, in addition to its own, which stay private to it."
        >
          {agent.group ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-[13px]">
                In <span className="font-medium">{agent.group.name}</span>
              </p>
              <Button variant="quiet" onClick={() => store.showGroup(agent.group!.id)}>
                Open {agent.group.name}
              </Button>
            </div>
          ) : (
            <p className="max-w-prose text-[13px] text-ink-3">
              Not in a workspace. To use one, make a new agent inside it.
            </p>
          )}
        </Section>

        <PrTemplateSection agent={agent} />

        </>}

        {show("instructions") && (
          <>
            <InstructionFiles agent={agent} files={files} onSaved={setFiles} />
            {/* The program's own settings files, which were in the Agent program section until 13 December 2026. */}
            <HarnessFiles
              agent={agent}
              files={files.filter((file) => file.format !== "text")}
              onSaved={setFiles}
              harnessName={harnessName(agent.harness.id)}
            />
          </>
        )}

        {show("access") && <>
        <Section
          title="GitHub"
          icon={<GitHubMark size={15} />}
          info={
            "The GitHub account this agent acts as. Its commits carry that account's name." +
            (agent.group ? ` With no account of its own, it acts as the account of the workspace “${agent.group.name}”.` : "")
          }
        >
          <GitHubSection agent={agent} github={github} />
        </Section>

        {/* The agent connects services with its own program (owner, 25 December 2026), so there is nothing to manage here. */}
        <Section
          title="Services"
          icon={<ConnectorsSymbol size={17} />}
          info="The agent's own program makes the connection and keeps the sign-in in this agent's own folder, so another workspace can use another account of the same service."
        >
          <ConnectedServices agent={agent} />
          <OnItsTab
            words={`Ask ${agent.name} in the chat to connect a service, such as Notion or Vercel. It gives you the sign-in link. Ask it there to remove one too.`}
            button="Open the chat"
            onOpen={() => void store.selectAgent(agent.id, "chat")}
          />
        </Section>

        <Section title="Skills" icon={<SkillsSymbol size={17} />}>
          <OnItsTab words={skillsWords(agent)} button="Open the Skills tab" onOpen={onOpenSkills} />
        </Section>

        <Section
          title="Slack"
          icon={<Hash size={15} aria-hidden />}
          info="This agent gets its own Slack app, in any Slack workspace you choose. You talk to it in a direct message with its bot. Other agents are not connected by this; each can have its own app. Only the person who pairs with the bot is listened to; anyone else who writes to it is ignored."
        >
          <SlackSection agent={agent} />
        </Section>

        <OtherPrograms agent={agent} />
        </>}

        {show("safety") && <>
        <Section
          title="Approvals"
          icon={<ShieldCheck size={15} aria-hidden />}
          hint="Applies on the next start."
        >
          <fieldset className="space-y-2.5">
            <legend className="sr-only">When the agent needs permission</legend>
            {POLICIES.map((policy) => (
              <label key={policy.id} className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="radio"
                  name="approvals"
                  className="mt-1"
                  checked={agent.approvals === policy.id}
                  onChange={() => void store.update(agent.id, { approvals: policy.id })}
                />
                <span>
                  <span className="block text-[13px] font-medium">{policy.title}</span>
                  <span className="block text-[13px] text-ink-2">{policy.detail}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <ModeOfNewThreads agent={agent} />
          <AllowedForGood agent={agent} />
          {agent.approvals !== "auto-all" && preApproving && (
            <p className="notice mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1">
                Its {harnessName(agent.harness.id)} settings file allows some actions in advance. Those go
                ahead without asking you here, whatever is chosen above.
              </span>
              <Button dense onClick={() => setSection("instructions")}>
                Open the settings file
              </Button>
            </p>
          )}
          {agent.approvals === "auto-all" && agent.runtime.type === "local" && (
            <p className="notice mt-3 px-3 py-2 text-[13px]">
              This agent runs directly on your machine as you. With everything allowed, it can change
              or delete any file you can.
            </p>
          )}
        </Section>

        </>}

        {show("general") && (
        <Section
          title="Runs jobs only"
          icon={<Power size={15} aria-hidden />}
          hint="No chat of its own: it starts for a run of its jobs and stops when the run ends."
        >
          <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
            <input
              type="checkbox"
              checked={agent.jobsOnly}
              onChange={(event) => void store.update(agent.id, { jobsOnly: event.target.checked })}
            />
            Only run jobs
          </label>
          <p className="mt-1.5 text-[12px] text-ink-2">
            You approve or deny what it asks in the run's conversation. Past runs are on its Schedule tab.
          </p>
        </Section>
        )}

        {show("general") && !agent.jobsOnly && (
        <Section
          title="Start with Catervas"
          icon={<Power size={15} aria-hidden />}
        >
          <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
            <input
              type="checkbox"
              
              checked={agent.autostart}
              onChange={(event) => void store.update(agent.id, { autostart: event.target.checked })}
            />
            Start automatically
          </label>
        </Section>
        )}

        {show("safety") && agent.group && !agent.retired && (
        <Section
          title="Can make agents"
          icon={<Bot size={15} aria-hidden />}
          hint="Applies on the next start."
          info="On for each agent that you make. Each agent it makes is for one job and has its own chat, folder and sign-ins. None of them can make agents by itself, and none gets more rights than this agent has. You delete them, start their loops and sign them in."
        >
          <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
            <input
              type="checkbox"
              checked={agent.makesAgents === true}
              onChange={(event) => void store.update(agent.id, { makesAgents: event.target.checked })}
            />
            Let it make and set up other agents in {agent.group.name}
          </label>
          <p className="mt-1.5 text-[12px] text-ink-2">
            {agent.approvals === "auto-all"
              ? "It does this without asking you, because it has full access. It still asks before it makes an agent with full access."
              : "It asks you each time, and shows what the new agent is and what it can reach."}
          </p>
        </Section>
        )}

        {show("safety") && <>

        {agent.runtime.type === "docker" && (
          <Section
            title="Container limits"
            icon={<Box size={15} aria-hidden />}
            hint="Applies on the next start."
          >
            <ContainerLimits agent={agent} />
          </Section>
        )}

        {toolchains.length > 0 && agent.runtime.type === "local" && (
          <Section
            title="Toolchains"
            icon={<Wrench size={15} aria-hidden />}
            hint="Programming tools on this machine it may use."
          >
            <ul className="space-y-2">
              {toolchains.map((toolchain) => (
                <li key={toolchain.id}>
                  <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
                    <input
                      type="checkbox"
                      
                      checked={visible(toolchain.id)}
                      onChange={() => toggleToolchain(toolchain.id)}
                    />
                    {toolchain.name}
                  </label>
                </li>
              ))}
            </ul>
          </Section>
        )}

        </>}

        {show("manage") && <>
        <Section
          title="Save as a file"
          icon={<Download size={15} aria-hidden />}
          hint="To make the same agent again, here or elsewhere."
          info="The file holds the agent's settings, instructions and skills. It holds no keys."
        >
          <Button onClick={() => void store.exportAgent(agent)}>Save {agent.name} as a file</Button>
        </Section>

        {agent.retired === undefined && (
          <Section
            title="Duplicate"
            icon={<Copy size={15} aria-hidden />}
            hint="Same settings, fresh history, no project files."
          >
            <Button onClick={() => void store.duplicate(agent.id)}>
              Duplicate {agent.name}
            </Button>
          </Section>
        )}

        <div className="pt-6">
          <Section
            title="Delete this agent"
            icon={<Trash2 size={15} aria-hidden />}
            tone="danger"
            hint="Removes everything it has, for good."
            info="The agent's whole folder is removed: its settings, its own connections, its conversation history, and the files it was working on. This cannot be undone."
          >
            {!confirming ? (
              <Button variant="danger" onClick={() => setConfirming(true)}>
                Delete {agent.name}…
              </Button>
            ) : (
              <div className="space-y-3" role="group" aria-label="Confirm deleting this agent">
                <p className="max-w-prose text-[13px]">
                  Everything in{" "}
                  <span className="font-mono text-[12px] break-all">
                    {agent.workspacePath.replace(/[\\/]workspace$/, "")}
                  </span>{" "}
                  will be removed, including the files {agent.name} was working on. Work that has not
                  been pushed to its repository will be lost.
                </p>
                <div className="flex gap-2">
                  <Button variant="quiet" disabled={removing} onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                  <Button variant="danger" disabled={removing} onClick={() => void store.remove(agent.id)}>
                    {removing ? `Deleting ${agent.name}…` : `Delete ${agent.name}`}
                  </Button>
                </div>
              </div>
            )}
          </Section>
        </div>
        </>}
      </div>
      </div>
    </div>
  );
}

/**
 * Where this agent's model comes from: its own Model center (owner, 20 December 2026). It names the key the agent
 * uses or will use, says why when there is none, and opens the Model center on this agent's tab.
 */
function AgentModel({ agent }: { agent: AgentView }) {
  const { modelCenters } = useCatervas();
  const groupId = agent.group?.id ?? null;
  useEffect(() => {
    if (groupId !== null) void store.loadModelCenter(agent.id);
  }, [groupId, agent.id, agent.state]);
  if (groupId === null) {
    return <p className="text-[13px] text-ink-2">This agent is in no workspace, so it has no Model center and cannot use a model.</p>;
  }
  const center = modelCenters[agent.id];
  // A program with a setup of its own does not use the Model center: its setup is in the workspace's Settings, under the agent's name.
  if ((agent.setup?.length ?? 0) > 0) {
    return <p className="text-[13px] text-ink-2">{agent.name}'s program keeps its model in a setup of its own, in the workspace's Settings, under its name.</p>;
  }
  const mine = center?.agent;
  const source = mine?.sourceId ? center?.sources.find((each) => each.id === mine.sourceId) : undefined;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 flex-1 text-[13px] text-ink-2">
        {center === undefined
          ? "Reading this agent's Model center…"
          : source
            ? `It uses "${source.label}" from its Model center.`
            : (mine?.why ?? "Its Model center has no key that its program can use. Add one there.")}
      </p>
      <Button dense onClick={() => store.openModelCenter(groupId, agent.id)}>
        Open the Model center
      </Button>
    </div>
  );
}

function TerminalSetup({ agent }: { agent: AgentView }) {
  const [setup, setSetup] = useState<string | null>(null);
  const [setupDone, setSetupDone] = useState(false);
  const running = agent.state === "running";
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-ink-2">
        {agent.name}'s program cannot use the Model center yet. It keeps its model in a
        setup of its own.
      </p>
      <div className="flex flex-wrap gap-2">
        {(agent.setup ?? []).map((method) => (
          <Button
            key={method.id}
            dense
            title={method.description ?? undefined}
            onClick={() => {
              setSetupDone(false);
              setSetup(method.id);
            }}
          >
            {method.name}
          </Button>
        ))}
      </div>
      {setup && (
        <Terminal
          key={setup}
          agent={agent}
          signIn={setup}
          onEnded={() => {
            setSetupDone(true);
            // The running harness read its setup when it started, so it is started again.
            if (running) void store.lifecycle(agent.id, "restart");
          }}
        />
      )}
      {setupDone && (
        <p className="text-[13px] text-ink-2" role="status">
          The setup ended{running ? `, and ${agent.name} starts again so that it uses the setup` : ""}. Send a message to
          check that it works.
        </p>
      )}
    </div>
  );
}

export function GitHubSection(props: { agent: Holder; github: State["github"]; autoStart?: boolean }) {
  // One card for each agent or workspace: a sign-in that was begun for one is never given to another.
  return <GitHubAccountOf key={props.agent.id} {...props} />;
}

function GitHubAccountOf({ agent, github, autoStart = false }: { agent: Holder; github: State["github"]; autoStart?: boolean }) {
  const { groups } = useCatervas();
  const [repos, setRepos] = useState<{ fullName: string }[] | null>(null);
  const [cloning, setCloning] = useState(false);
  // Counts sign-ins renewed here, so that the repositories are asked for again afterwards.
  const [renewed, setRenewed] = useState(0);
  const accountId = agent.github?.id;
  const hasWorkspace = agent.repositories !== undefined;

  const { panel, begin, chooseAccount } = useGitHubSignIn(account => {
    if (account.id === accountId) setRenewed(count => count + 1);
    else void store.actAs(agent.id, account.id);
  }, autoStart, { id: agent.id, words: `${agent.repositories === undefined ? "the workspace" : "the agent"} “${agent.name}”` });

  useEffect(() => {
    setRepos(null);
    // Repositories are only listed for an agent, which has a workspace to copy one into.
    if (accountId && hasWorkspace) void store.repositories(accountId).then((list) => setRepos(list ?? []));
  }, [accountId, hasWorkspace, renewed]);

  const chooser = panel ?? (
    <div className="space-y-2">
      {github.accounts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {github.accounts
            // The account the agent already has from its group is not offered as a different one.
            .filter((account) => !(agent.githubInherited && account.id === agent.github?.id))
            .map((account) => (
            <Button key={account.id} onClick={() => chooseAccount(account)}>
              Use {account.login}
            </Button>
          ))}
        </div>
      )}
      {github.available ? (
        <Button variant={github.accounts.length === 0 ? "plain" : "quiet"} onClick={() => void begin()}>
          {github.accounts.length === 0 ? "Connect GitHub" : "Connect a different account"}
        </Button>
      ) : (
        <p className="text-[13px] text-ink-3">
          GitHub sign-in is not set up for this installation yet.
        </p>
      )}
    </div>
  );

  // Only an agent has a workspace to copy repositories into.
  const repositories = agent.repositories;
  if (agent.github) {
    // An agent acting as its workspace's account is offered only the repositories the workspace connected, when it chose.
    const connected = agent.githubInherited ? (groups.find((each) => each.id === agent.group?.id)?.connectedRepositories ?? null) : null;
    const available =
      repositories === undefined
        ? []
        : (repos ?? [])
            .filter((repo) => !repositories.includes(repo.fullName.split("/")[1] ?? ""))
            .filter((repo) => connected === null || connected.some((name) => name.toLowerCase() === repo.fullName.toLowerCase()));
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px]">
            Acting as <span className="font-medium">{agent.github.login}</span>
            {agent.githubInherited && agent.group && (
              <span className="ml-2 text-[12px] text-ink-3">from the workspace “{agent.group.name}”</span>
            )}
            <span className="block truncate text-[12px] text-ink-3">{agent.github.email}</span>
          </p>
          {github.available && !panel && (
            <Button variant="quiet" onClick={() => void begin()}>
              Sign in again
            </Button>
          )}
          {!agent.githubInherited && (
            <ConfirmButton confirmLabel="Disconnect GitHub" onConfirm={() => void store.actAs(agent.id, null)}>
              Disconnect
            </ConfirmButton>
          )}
        </div>
        {/* The code to confirm while the account is being signed in again; an
            inherited account shows it in the chooser further down instead. */}
        {panel && !agent.githubInherited && chooser}
        {repositories !== undefined && repositories.length > 0 && (
          <ul className="divide-y divide-line">
            {repositories.map((name) => (
              <li key={name} className="py-2 font-mono text-[12px]">
                {name}
              </li>
            ))}
          </ul>
        )}
        {available.length > 0 && (
          <Chooser
            look="field"
            label="Repository to work on"
            value=""
            placeholder={cloning ? "Copying…" : "Add a repository to work on…"}
            disabled={cloning}
            className="w-72 max-w-full"
            choices={available.map((repo) => ({ value: repo.fullName, name: repo.fullName }))}
            onChange={async (fullName) => {
              setCloning(true);
              await store.clone(agent.id, fullName);
              setCloning(false);
            }}
          />
        )}
        {agent.githubInherited && (
          <div className="space-y-2 border-t border-line pt-3">
            <p className="text-[12px] text-ink-2">
              To have this agent act as a different account, which only it uses:
            </p>
            {chooser}
          </div>
        )}
      </div>
    );
  }

  return chooser;
}

export function Skills({
  agent,
  library,
  catalog,
}: {
  agent: Holder;
  library: SkillInfo[];
  /** The ready-made skills that ship with Catervas. */
  catalog: SkillCatalogEntry[];
}) {
  const [browsing, setBrowsing] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const openedEntry =
    opened === null
      ? undefined
      : skillLibrary({ catalog, shelf: library, own: agent.skills, inherited: agent.inheritedSkills }).find((entry) => entry.name === opened);
  const inherited = (agent.inheritedSkills ?? []).filter((name) => !agent.skills.includes(name));
  return (
    <div className="space-y-3">
      {agent.skills.length > 0 && (
        <ul className="divide-y divide-line">
          {agent.skills.map((name) => (
            <li key={name} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <button type="button" aria-haspopup="dialog" onClick={() => setOpened(name)} className="max-w-full truncate text-left text-[13px] font-medium hover:underline">
                  {name}
                </button>
              </span>
              <ConfirmButton
                aria-label={`Remove ${name}`}
                confirmLabel={`Remove ${name}`}
                onConfirm={() => void store.detachSkill(agent.id, name)}
              >
                Remove
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
      {inherited.length > 0 && (
        <ul className="divide-y divide-line">
          {inherited.map((name) => (
            <li key={name} className="py-2 text-[13px]">
              <button type="button" aria-haspopup="dialog" onClick={() => setOpened(name)} className="font-medium hover:underline">
                {name}
              </button>
              {agent.group && (
                <span className="ml-2 text-[12px] text-ink-3">from the workspace “{agent.group.name}”</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {agent.skills.length === 0 && inherited.length === 0 && (
        <p className="text-[13px] text-ink-3">No skills are switched on yet.</p>
      )}
      <Button
        icon={<SkillsSymbol size={16} />}
        aria-expanded={browsing}
        onClick={() => setBrowsing(!browsing)}
      >
        {browsing ? "Close the skill library" : "Open the skill library"}
      </Button>
      {openedEntry && <OpenedSkill key={openedEntry.name} entry={openedEntry} holderId={agent.id} shelf={library} onClose={() => setOpened(null)} />}
      {browsing && <SkillLibrary holder={agent} shelf={library} catalog={catalog} />}
    </div>
  );
}

/** The harness's own files for an agent, loaded once and shared by the cards that show them. */
function useHarnessFiles(agentId: string): [HarnessFileView[], (files: HarnessFileView[]) => void] {
  const [files, setFiles] = useState<HarnessFileView[]>([]);
  useEffect(() => {
    let current = true;
    setFiles([]);
    void store.harnessFiles(agentId).then((found) => {
      if (current) setFiles(found);
    });
    return () => {
      current = false;
    };
  }, [agentId]);
  return [files, setFiles];
}

/** One card for each of the harness's files: writing for instructions, a form for settings. */
function HarnessFiles({
  agent,
  files,
  onSaved,
  harnessName,
}: {
  agent: AgentView;
  files: HarnessFileView[];
  onSaved: (files: HarnessFileView[]) => void;
  harnessName: string;
}) {
  return (
    <>
      {files.map((file) =>
        file.format === "json" ? (
          <SettingsFileCard
            key={`${agent.id}-${file.id}`}
            agent={agent}
            file={file}
            onSaved={onSaved}
            harnessName={harnessName}
          />
        ) : file.format === "toml" || file.format === "yaml" ? (
          <PlainFileCard key={`${agent.id}-${file.id}`} agent={agent} file={file} onSaved={onSaved} harnessName={harnessName} />
        ) : (
          <InstructionsCard key={`${agent.id}-${file.id}`} agent={agent} file={file} onSaved={onSaved} />
        ),
      )}
    </>
  );
}

/**
 * The agent's instruction files: the program's own instructions file, such as
 * Claude Code's CLAUDE.md, and the files a person adds beside it, such as
 * RULES.md. The program reads all of them at the start of every conversation.
 */
function InstructionFiles({
  agent,
  files,
  onSaved,
}: {
  agent: AgentView;
  files: HarnessFileView[];
  onSaved: (files: HarnessFileView[]) => void;
}) {
  const harness = useCatervas().harnesses.find((each) => each.id === agent.harness.id);
  // Only a program that reads a folder of extra instructions is offered added files.
  const canAdd = harness?.extraFiles === true;
  const own = files.filter((file) => file.format === "text" && !file.extra);
  const added = files.filter((file) => file.extra);
  return (
    <>
      {own.map((file) => (
        <InstructionsCard key={`${agent.id}-${file.id}`} agent={agent} file={file} onSaved={onSaved} />
      ))}
      {added.map((file) => (
        <InstructionsCard key={`${agent.id}-${file.id}`} agent={agent} file={file} onSaved={onSaved} removable />
      ))}
      {canAdd && <AddFileCard agent={agent} taken={added.map((file) => file.label)} onSaved={onSaved} />}
    </>
  );
}

/** A form that adds a new instruction file, such as RULES.md, which then opens as a card of its own above. */
function AddFileCard({
  agent,
  taken,
  onSaved,
}: {
  agent: AgentView;
  taken: string[];
  onSaved: (files: HarnessFileView[]) => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const name = addedFileName(typed);
  const problem = addedFileProblem(name, taken);
  const ready = name !== "" && problem === null && !busy;
  const fieldId = useId();
  return (
    <Section
      title="Add a file"
      icon={<Plus size={15} aria-hidden />}
      hint="More instructions it reads at the start of every conversation, such as RULES.md."
      info="Each file is kept in the agent's own folder, beside its main instructions, and is read at the start of every conversation. Use a file for one subject, such as rules it must always follow or how a project is laid out. Changing these files changes nothing for any other agent."
    >
      <form
        className="flex flex-wrap items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          setBusy(true);
          // A file with no text is no file at all, so it starts with a heading of its own name.
          void store
            .saveHarnessFile(agent.id, encodeURIComponent(`extra:${name}`), `# ${name.replace(/\.md$/i, "")}\n\n`)
            .then((next) => {
              setBusy(false);
              if (!next) return;
              onSaved(next);
              setTyped("");
            });
        }}
      >
        <label htmlFor={fieldId} className="sr-only">
          Name of the new file
        </label>
        <div className="min-w-0 flex-1">
          <input
            id={fieldId}
            value={typed}
            placeholder="RULES.md"
            maxLength={64}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={problem !== null || undefined}
            aria-describedby={problem ? `${fieldId}-problem` : undefined}
            onChange={(event) => setTyped(event.target.value)}
            className={`${FIELD} w-64 max-w-full`}
          />
          {problem && (
            <p id={`${fieldId}-problem`} className="mt-1 text-[12px] text-fail-ink">
              {problem}
            </p>
          )}
        </div>
        <Button type="submit" variant={lead(ready)} disabled={!ready}>
          Add {name === "" ? "file" : name}
        </Button>
      </form>
    </Section>
  );
}

/** A file's text being changed, and saving it. */
function useFileSave(agent: AgentView, file: Pick<HarnessFileView, "id" | "content"> & { builtIn?: string | undefined }, onSaved: (files: HarnessFileView[]) => void) {
  // Unsaved writing lives outside the panel (drafts.ts), so it outlasts a change of section or a closed panel.
  const key = draftKey(agent.id, `file:${file.id}`);
  // Where the text of Catervas stands in the file, the person writes only their own words beside it.
  const { builtIn } = file;
  const shown = (text: string) => (builtIn === undefined ? text : ownPart(text, builtIn));
  const kept = shown(file.content ?? "");
  const [draft, setDraftState] = useState<string | null>(() => {
    const left = readDraft(key);
    return left === null ? null : shown(left);
  });
  const setDraft = (next: string | null) => {
    keepDraft(key, next === null || next === kept ? null : next);
    setDraftState(next);
  };
  const [saved, setSaved] = useState(false);
  const text = draft ?? kept;
  const changed = draft !== null && draft !== kept;
  return {
    text,
    changed,
    saved,
    edit: (next: string) => {
      setSaved(false);
      setDraft(next);
    },
    discard: () => setDraft(null),
    /** Saves the draft, or the text given, such as the draft with a variable that was typed but not yet added. */
    save: async (override?: string) => {
      const next = await store.saveHarnessFile(agent.id, encodeURIComponent(file.id), override ?? (builtIn === undefined ? (draft ?? "") : withOwnPart(text, builtIn)));
      if (!next) return;
      onSaved(next);
      setDraft(null);
      setSaved(true);
    },
  };
}

function SaveRow({
  changed,
  saved,
  onSave,
  onDiscard,
  blocked = false,
  savedText = "Saved. It applies to the next conversation.",
  children,
}: {
  changed: boolean;
  saved: boolean;
  onSave: () => void;
  onDiscard: () => void;
  /** True when the text cannot be saved as it is. */
  blocked?: boolean;
  /** What to say once the text is saved: when the change takes effect. */
  savedText?: string;
  /** Further actions, shown at the end of the row. */
  children?: React.ReactNode;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button variant={lead(changed && !blocked)} disabled={!changed || blocked} onClick={onSave}>
        Save
      </Button>
      {changed && (
        <Button variant="quiet" onClick={onDiscard}>
          Discard changes
        </Button>
      )}
      {saved && !changed && (
        <span className="text-[12px] text-ink-3" role="status">
          {savedText}
        </span>
      )}
      {children && <span className="ml-auto flex items-center gap-2">{children}</span>}
    </div>
  );
}

/**
 * Writing in Markdown, with a preview of how it is formatted. The instructions
 * file and the pull request template are both written here.
 */
function MarkdownEditor({
  id,
  label,
  value,
  placeholder,
  empty,
  maxLength,
  invalid,
  describedBy,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  /** What the preview says when nothing is written. */
  empty: string;
  maxLength?: number;
  invalid?: boolean;
  /** The id of a line that says what is wrong with the text, or how much room is left. */
  describedBy?: string;
  onChange: (next: string) => void;
}) {
  const [view, setView] = useState<"write" | "preview">("write");
  const switchRow = useRef<HTMLDivElement>(null);
  const switchPill = useSlidingPill(switchRow, view);
  return (
    <>
      <div
        ref={switchRow}
        role="tablist"
        aria-label={`${label}: write or preview`}
        className="relative mb-2 inline-flex gap-0.5 rounded-lg border border-line p-0.5"
      >
        <span ref={switchPill} aria-hidden className="slide-pill" />
        {(["write", "preview"] as const).map((each) => (
          <button
            key={each}
            role="tab"
            aria-selected={view === each}
            data-chosen={view === each ? "" : undefined}
            onClick={() => setView(each)}
            className={`relative h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors ${
              view === each ? "text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
            }`}
          >
            {each === "write" ? "Write" : "Preview"}
          </button>
        ))}
      </div>
      {view === "write" ? (
        <>
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
          <textarea
            id={id}
            value={value}
            rows={Math.min(18, Math.max(6, value.split("\n").length + 1))}
            placeholder={placeholder}
            maxLength={maxLength}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            className={`${FIELD} block resize-y text-[13px] leading-relaxed`}
            onChange={(event) => onChange(event.target.value)}
          />
        </>
      ) : (
        <div className="min-h-24 rounded-md border border-line bg-sunken px-4 py-3">
          {value.trim() === "" ? <p className="text-[13px] text-ink-3">{empty}</p> : <Markdown text={value} />}
        </div>
      )}
    </>
  );
}

/**
 * The shape of the description the agent writes for each pull request it
 * opens. Every agent starts with Catervas's template. It can start again from one
 * of the ready-made templates, be written by hand, or be left empty for none.
 * Catervas tells the agent the template each time it starts.
 */
function PrTemplateSection({ agent }: { agent: AgentView }) {
  const saved = agent.prTemplate ?? DEFAULT_PR_TEMPLATE;
  const key = draftKey(agent.id, "pr-template");
  const [draft, setDraftState] = useState<string | null>(() => readDraft(key));
  const setDraft = (next: string | null) => {
    keepDraft(key, next === null || next === saved ? null : next);
    setDraftState(next);
  };
  const [justSaved, setJustSaved] = useState(false);
  // Unsaved writing that choosing a ready-made template replaced, so it can be brought back.
  const [replaced, setReplaced] = useState<string | null>(null);
  useEffect(() => {
    // Another agent: its own unsaved writing, if any, comes back.
    setDraftState(readDraft(draftKey(agent.id, "pr-template")));
    setJustSaved(false);
    setReplaced(null);
  }, [agent.id]);
  const text = draft ?? saved;
  const changed = draft !== null && draft !== saved;
  const preset = presetFor(text);
  const forbidden = text.includes("catervas:briefing");
  const nearLimit = text.length > PR_TEMPLATE_LIMIT * 0.9;
  const noteId = `pr-template-note-${agent.id}`;
  const state =
    preset?.id === "none"
      ? "No template. It writes each pull request in its own way."
      : preset
        ? `${preset.name} template.`
        : "Its own template.";
  const edit = (next: string) => {
    setJustSaved(false);
    setReplaced(null);
    setDraft(next);
  };
  const choose = (next: string) => {
    // Writing of the person's own that has not been saved would be lost, so it is kept for Undo.
    setReplaced(changed && !preset ? text : null);
    setJustSaved(false);
    setDraft(next);
  };
  return (
    <Section
      title="Pull request template"
      icon={<GitPullRequest size={15} aria-hidden />}
      hint="What it writes in each pull request it opens. Applies on the next start."
      info="Catervas gives the agent this template each time it starts, and the agent writes every pull request description in its shape. If a repository has a template of its own, the agent follows that one and adds what this one asks for. Choosing a ready-made template puts its text in the box, where you can change it before saving."
    >
      <fieldset className="mb-4">
        <legend className="mb-2 text-[12px] font-medium text-ink-2">Start from</legend>
        {/* Columns follow the panel's own width, not the window's: the panel is narrower than the window. */}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-2">
          {PR_TEMPLATE_PRESETS.map((each) => (
            <label
              key={each.id}
              className="flex cursor-pointer items-start gap-2.5 rounded-md border border-line px-3 py-2.5 transition-colors hover:bg-hover has-[:checked]:border-line-strong has-[:checked]:bg-active"
            >
              <input
                type="radio"
                name={`pr-template-preset-${agent.id}`}
                className="mt-0.5"
                checked={preset?.id === each.id}
                onChange={() => choose(each.text)}
              />
              <span className="min-w-0">
                <span className="block text-[13px] font-medium">{each.name}</span>
                <span className="block text-[12px] leading-snug text-ink-3">{each.description}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="mb-2 text-[12px] text-ink-3" aria-live="polite">
        {state}
        {changed && " Not saved yet."}
      </p>
      {replaced !== null && (
        <p className="notice mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-[13px]">
          <span className="min-w-0 flex-1">Your unsaved writing was replaced.</span>
          <Button
            dense
            onClick={() => {
              setDraft(replaced);
              setReplaced(null);
            }}
          >
            Undo
          </Button>
        </p>
      )}
      <MarkdownEditor
        id={`pr-template-${agent.id}`}
        label="Pull request template"
        value={text}
        placeholder="Leave empty for no template, or write the headings each pull request should have. For example: ## What changed"
        empty="No template. The agent writes each pull request in its own way."
        maxLength={PR_TEMPLATE_LIMIT}
        invalid={forbidden}
        describedBy={forbidden || nearLimit ? noteId : undefined}
        onChange={edit}
      />
      {forbidden ? (
        <p id={noteId} className="mt-1.5 text-[12px] text-fail-ink">
          The text “catervas:briefing” is kept for Catervas's own use. Take it out to save.
        </p>
      ) : (
        nearLimit && (
          <p id={noteId} className="mt-1.5 text-[12px] text-ink-3">
            {(PR_TEMPLATE_LIMIT - text.length).toLocaleString()} characters left.
          </p>
        )
      )}
      <SaveRow
        changed={changed}
        saved={justSaved}
        blocked={forbidden}
        savedText="Saved. It applies when the agent next starts."
        onSave={() => {
          // The draft is kept: once the agent's new template arrives it matches, so nothing shows as unsaved.
          setReplaced(null);
          void store.update(agent.id, { prTemplate: text }).then((done) => setJustSaved(done));
        }}
        onDiscard={() => {
          setReplaced(null);
          setDraft(null);
        }}
      />
    </Section>
  );
}

/** The instructions file, as writing with a preview of how it is formatted. */
function InstructionsCard({
  agent,
  file,
  onSaved,
  removable = false,
}: {
  agent: AgentView;
  file: HarnessFileView;
  onSaved: (files: HarnessFileView[]) => void;
  /** True for a file the person added, such as RULES.md, which can be deleted. */
  removable?: boolean;
}) {
  /** Whether the person changes the text of Catervas too, so that the box holds the whole file. */
  const [whole, setWhole] = useState(() => changesBuiltIn(readDraft(draftKey(agent.id, `file:${file.id}`)), file.builtIn));
  const builtIn = whole ? undefined : file.builtIn;
  const editing = useFileSave(agent, { ...file, builtIn }, onSaved);
  return (
    <Section
      title={file.label}
      icon={<FileText size={15} aria-hidden />}
      hint={file.description}
      info="This is the agent's own copy, so changing it changes nothing for any other agent or for your own setup. Headings, lists and code are written as in a chat message."
    >
      {file.problem !== null ? (
        <p className="text-[12px] text-ink-2">{file.problem}</p>
      ) : (
        <>
          <MarkdownEditor
            id={`file-${agent.id}-${file.id}`}
            label={file.label}
            value={editing.text}
            placeholder="Tell this agent who it is and how to work. For example: You look after the billing service. Keep changes small and explain each one."
            empty="Nothing written yet."
            onChange={editing.edit}
          />
          {builtIn !== undefined && (
            <details className="mt-3 text-[13px]">
              <summary className="cursor-pointer text-ink-2">Catervas also tells it how to write to you</summary>
              <div className="mt-2 max-h-80 overflow-y-auto rounded-md border border-line px-3.5 py-3">
                <Markdown text={forReading(builtIn)} />
              </div>
              <Button
                variant="quiet"
                onClick={() => {
                  if (editing.changed) editing.edit(withOwnPart(editing.text, builtIn));
                  setWhole(true);
                }}
              >
                Change this text
              </Button>
            </details>
          )}
          <SaveRow
            changed={editing.changed}
            saved={editing.saved}
            onSave={() => void editing.save()}
            onDiscard={editing.discard}
          >
            {removable && (
              <ConfirmButton
                dense
                confirmLabel={`Delete ${file.label}`}
                question="Its text is gone for good."
                onConfirm={() => {
                  editing.discard();
                  void editing.save("");
                }}
              >
                <Trash2 size={13} aria-hidden /> Delete
              </ConfirmButton>
            )}
          </SaveRow>
        </>
      )}
    </Section>
  );
}

/**
 * A settings file written in TOML or YAML, such as Codex's config.toml: a plain box in a fixed-width typeface, with no preview,
 * saved only when Catervas's check of the text finds nothing wrong. Until
 * 2026-11-17 these files opened in the editor meant for instructions, whose
 * preview drew a comment as a large heading, and broken text was saved.
 */
function PlainFileCard({
  agent,
  file,
  onSaved,
  harnessName,
}: {
  agent: AgentView;
  file: HarnessFileView;
  onSaved: (files: HarnessFileView[]) => void;
  harnessName: string;
}) {
  const editing = useFileSave(agent, file, onSaved);
  const language = file.format === "toml" ? "TOML" : "YAML";
  return (
    <Section
      title={file.label}
      icon={<FileCode size={15} aria-hidden />}
      hint={file.description}
      info={`This is ${harnessName}'s own settings file for this agent, written in ${language}. Changing it changes nothing for any other agent or for your own setup. Catervas checks the text before saving it, so that a typing mistake cannot stop ${harnessName} from starting.`}
    >
      {file.problem !== null ? (
        <p className="text-[12px] text-ink-2">{file.problem}</p>
      ) : (
        <>
          <label htmlFor={`file-${agent.id}-${file.id}`} className="sr-only">
            {file.label}, written in {language}
          </label>
          <textarea
            id={`file-${agent.id}-${file.id}`}
            value={editing.text}
            onChange={(event) => editing.edit(event.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            rows={Math.min(24, Math.max(8, editing.text.split("\n").length + 1))}
            placeholder={`Nothing set yet. ${harnessName} uses its own defaults.`}
            className={`${FIELD} w-full resize-y font-mono text-[12.5px] leading-relaxed [font-variant-ligatures:none]`}
          />
          <SaveRow
            changed={editing.changed}
            saved={editing.saved}
            onSave={() => void editing.save()}
            onDiscard={editing.discard}
          />
        </>
      )}
    </Section>
  );
}

/**
 * A JSON settings file: the settings the harness describes as a form, with
 * the file itself under Advanced. Both edit the same text, so they always
 * agree, and the form leaves every key it does not show exactly as it was.
 */
function SettingsFileCard({
  agent,
  file,
  onSaved,
  harnessName,
}: {
  agent: AgentView;
  file: HarnessFileView;
  onSaved: (files: HarnessFileView[]) => void;
  harnessName: string;
}) {
  const editing = useFileSave(agent, file, onSaved);
  const parsed = parseSettings(editing.text);
  const form = file.form ?? [];
  const settings = "settings" in parsed ? parsed.settings : {};
  const set = (key: string, value: FormValue) => editing.edit(withSetting(editing.text, key, value));
  // A variable typed into the two boxes but not yet added with "+" is saved too, rather than quietly left out.
  const [pending, setPending] = useState<Record<string, [string, string]>>({});
  const [formRound, setFormRound] = useState(0);
  const withPending = () =>
    Object.entries(pending).reduce((text, [key, [name, value]]) => {
      const now = parseSettings(text);
      const current = "settings" in now ? now.settings[key] : undefined;
      const pairs = current !== null && typeof current === "object" && !Array.isArray(current) ? current : {};
      return withSetting(text, key, { ...(pairs as Record<string, string>), [name]: value });
    }, editing.text);
  const hasPending = Object.keys(pending).length > 0;
  // The Advanced box opens by itself when the file has a mistake, and never closes by itself, so typing in it keeps its place.
  const mistake = "mistake" in parsed;
  const [advancedOpen, setAdvancedOpen] = useState(mistake);
  useEffect(() => {
    if (mistake) setAdvancedOpen(true);
  }, [mistake]);
  const fieldId = (key: string) => `setting-${agent.id}-${key}`;
  const rawId = `file-${agent.id}-${file.id}`;
  return (
    <Section
      title={`${harnessName} settings`}
      icon={<Settings2 size={15} aria-hidden />}
      hint={form.length > 0 ? "Common settings. The whole file is under Advanced." : file.description}
      info="This is the agent's own copy of its agent program's settings file. The controls change only their own settings; everything else in the file stays as it is. A change applies to the next conversation."
    >
      {file.problem !== null ? (
        <p className="text-[12px] text-ink-2">{file.problem}</p>
      ) : (
        <>
          {form.length > 0 && "mistake" in parsed && (
            <p className="notice mb-3 px-3 py-2 text-[13px] [overflow-wrap:anywhere]">
              The file has a mistake, so these controls are paused until it is fixed under Advanced:{" "}
              {parsed.mistake}
            </p>
          )}
          {form.length > 0 && (
            <fieldset disabled={"mistake" in parsed} className="divide-y divide-line disabled:opacity-60">
              <legend className="sr-only">{harnessName} settings</legend>
              {form.map((field) => (
                <div key={field.key} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-2.5 first:pt-0">
                  <label htmlFor={fieldId(field.key)} className="min-w-0 flex-1 basis-48">
                    <span className="block text-[13px] font-medium">{field.label}</span>
                    {field.hint && <span className="block text-[12px] text-ink-3">{field.hint}</span>}
                  </label>
                  <div className="w-full sm:w-64">
                    <FormControl
                      key={formRound}
                      id={fieldId(field.key)}
                      field={field}
                      value={settings[field.key]}
                      onChange={(next) => set(field.key, next)}
                      onPending={(pair) =>
                        setPending((now) => {
                          const { [field.key]: _left, ...rest } = now;
                          return pair === null ? rest : { ...rest, [field.key]: pair };
                        })
                      }
                    />
                  </div>
                </div>
              ))}
            </fieldset>
          )}
          {form.length > 0 ? (
            <details
              className="group/adv mt-3 rounded-md border border-line"
              open={advancedOpen}
              onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
            >
              <summary className="flex h-9 cursor-pointer list-none items-center gap-2 px-3 text-[13px] font-medium text-ink-2 select-none hover:text-ink [&::-webkit-details-marker]:hidden">
                <ChevronRight size={14} aria-hidden className="transition-transform group-open/adv:rotate-90" />
                Advanced: the settings file
              </summary>
              <div className="border-t border-line p-3">
                <RawFile id={rawId} label={`${harnessName} settings file`} text={editing.text} onChange={editing.edit} />
              </div>
            </details>
          ) : (
            <RawFile id={rawId} label={file.label} text={editing.text} onChange={editing.edit} />
          )}
          <SaveRow
            changed={editing.changed || hasPending}
            saved={editing.saved}
            blocked={mistake}
            onSave={() =>
              void editing.save(hasPending ? withPending() : undefined).then(() => {
                setPending({});
                setFormRound((round) => round + 1);
              })
            }
            onDiscard={() => {
              editing.discard();
              setPending({});
              setFormRound((round) => round + 1);
            }}
          />
        </>
      )}
    </Section>
  );
}

function RawFile({
  id,
  label,
  text,
  onChange,
}: {
  id: string;
  label: string;
  text: string;
  onChange: (text: string) => void;
}) {
  return (
    <>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <textarea
        id={id}
        value={text}
        rows={Math.min(18, Math.max(5, text.split("\n").length + 1))}
        spellCheck={false}
        placeholder="{ }"
        className={`${FIELD} block resize-y font-mono text-[12px] leading-relaxed`}
        onChange={(event) => onChange(event.target.value)}
      />
    </>
  );
}

type FormFieldView = NonNullable<HarnessFileView["form"]>[number];

/** The control for one setting. "Harness default" removes the setting, so the harness's own default applies. */
function FormControl({
  id,
  field,
  value,
  onChange,
  onPending,
}: {
  id: string;
  field: FormFieldView;
  value: unknown;
  onChange: (value: FormValue) => void;
  /** Told of a name and value typed but not yet added, or null when there is none. */
  onPending?: (pair: [string, string] | null) => void;
}) {
  if (field.kind === "toggle") {
    return (
      <Chooser
        look="field"
        label={field.label}
        id={id}
        value={value === undefined ? "" : value === true ? "on" : "off"}
        onChange={(next) => onChange(next === "" ? undefined : next === "on")}
        choices={[
          { value: "", name: "Program default" },
          { value: "on", name: "On" },
          { value: "off", name: "Off" },
        ]}
      />
    );
  }
  if (field.kind === "choice") {
    const chosen = typeof value === "string" ? value : "";
    const choices = field.choices ?? [];
    return (
      <Chooser
        look="field"
        label={field.label}
        id={id}
        value={chosen}
        onChange={(next) => onChange(next || undefined)}
        choices={[
          { value: "", name: "Program default" },
          ...choices.map(({ value, label }) => ({ value, name: label })),
          ...(chosen && !choices.some((choice) => choice.value === chosen) ? [{ value: chosen, name: chosen }] : []),
        ]}
      />
    );
  }
  if (field.kind === "text") {
    return (
      <input
        id={id}
        value={typeof value === "string" ? value : ""}
        autoComplete="off"
        placeholder="Program default"
        className={FIELD}
        onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.value)}
      />
    );
  }
  const pairs =
    value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return <PairsControl id={id} pairs={pairs} onChange={onChange} onPending={onPending} />;
}

/** Names and values, such as environment variables, one row each. */
function PairsControl({
  id,
  pairs,
  onChange,
  onPending,
}: {
  id: string;
  pairs: Record<string, unknown>;
  onChange: (value: FormValue) => void;
  onPending?: (pair: [string, string] | null) => void;
}) {
  const rows: [string, string][] = Object.entries(pairs).map(([name, value]) => [name, String(value)]);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  // Values are often keys, so they are hidden until the person asks to see them.
  const [shown, setShown] = useState(false);
  const write = (next: [string, string][]) => onChange(next.length === 0 ? undefined : Object.fromEntries(next));
  const canAdd = name.trim() !== "" && !rows.some(([k]) => k === name);
  const pend = (nextName: string, nextValue: string) =>
    onPending?.(nextName.trim() !== "" && !rows.some(([k]) => k === nextName) ? [nextName, nextValue] : null);
  const add = () => {
    if (!canAdd) return;
    write([...rows, [name, value]]);
    setName("");
    setValue("");
    onPending?.(null);
  };
  const addOnEnter = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    add();
  };
  return (
    <div className="space-y-1.5">
      {rows.map(([key, text]) => (
        <div key={key} className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={key}>
            {key}
          </span>
          <input
            aria-label={`Value of ${key}`}
            type={shown ? "text" : "password"}
            value={text}
            autoComplete="off"
            spellCheck={false}
            className={`${FIELD} !h-7 w-28 font-mono text-[12px]`}
            onChange={(event) => write(rows.map(([k, v]) => [k, k === key ? event.target.value : v]))}
          />
          <Button
            variant="quiet"
            dense
            iconOnly
            aria-label={`Remove ${key}`}
            title={`Remove ${key}`}
            onClick={() => write(rows.filter(([k]) => k !== key))}
          >
            <X size={13} aria-hidden />
          </Button>
        </div>
      ))}
      <div className="flex items-center gap-1.5">
        <input
          id={id}
          aria-label="Name of a new variable"
          value={name}
          placeholder="NAME"
          autoComplete="off"
          spellCheck={false}
          className={`${FIELD} !h-7 min-w-0 flex-1 font-mono text-[12px]`}
          onKeyDown={addOnEnter}
          onChange={(event) => {
            const next = event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
            setName(next);
            pend(next, value);
          }}
        />
        <input
          aria-label="Its value"
          type={shown ? "text" : "password"}
          value={value}
          placeholder="value"
          autoComplete="off"
          spellCheck={false}
          className={`${FIELD} !h-7 w-28 font-mono text-[12px]`}
          onKeyDown={addOnEnter}
          onChange={(event) => {
            setValue(event.target.value);
            pend(name, event.target.value);
          }}
        />
        <Button dense iconOnly aria-label="Add this variable" title="Add this variable" disabled={!canAdd} onClick={add}>
          <Plus size={13} aria-hidden />
        </Button>
        <Button
          variant="quiet"
          dense
          iconOnly
          aria-pressed={shown}
          aria-label={shown ? "Hide the values" : "Show the values"}
          title={shown ? "Hide the values" : "Show the values"}
          onClick={() => setShown(!shown)}
        >
          {shown ? <EyeOff size={13} aria-hidden /> : <Eye size={13} aria-hidden />}
        </Button>
      </div>
    </div>
  );
}

const MEMORY_CHOICES: [string, string][] = [
  ["", "No limit"],
  ["512m", "512 MB"],
  ["1g", "1 GB"],
  ["2g", "2 GB"],
  ["4g", "4 GB"],
  ["8g", "8 GB"],
  ["16g", "16 GB"],
];
const PROCESSOR_CHOICES: [string, string][] = [
  ["", "No limit"],
  ["1", "1 processor"],
  ["2", "2 processors"],
  ["4", "4 processors"],
  ["8", "8 processors"],
];

/** An amount of memory in the unit a person would say it in. */
function memoryWords(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  if (megabytes < 1024) return `${Math.round(megabytes)} MB`;
  return `${(megabytes / 1024).toFixed(1).replace(/\.0$/, "")} GB`;
}

function ContainerLimits({ agent }: { agent: AgentView }) {
  const [usage, setUsage] = useState<AgentUsage | null>(null);
  const running = agent.state === "running";
  useEffect(() => {
    setUsage(null);
    if (!running) return;
    let current = true;
    const look = () =>
      void store.usage(agent.id).then((found) => {
        if (current) setUsage(found);
      });
    look();
    const timer = setInterval(look, 5000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [agent.id, running]);

  const memory = agent.runtime.memory?.toLowerCase() ?? "";
  const processors = agent.runtime.cpus === undefined ? "" : String(agent.runtime.cpus);
  // A limit that was set some other way is still shown, so the form never misreports it.
  const withCurrent = (choices: [string, string][], value: string, label: string) =>
    choices.some(([choice]) => choice === value) ? choices : [...choices, [value, label] as [string, string]];

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="limit-memory" className="block text-[13px] font-medium">
          Most memory it may use
        </label>
        <Chooser
          look="field"
          label="Most memory it may use"
          id="limit-memory"
          value={memory}
          className="mt-1 w-72 max-w-full"
          onChange={(next) =>
            void store.update(agent.id, { limits: { memory: next || null } })
          }
          choices={withCurrent(MEMORY_CHOICES, memory, memory).map(([value, name]) => ({ value, name }))}
        />
      </div>
      <div>
        <label htmlFor="limit-processors" className="block text-[13px] font-medium">
          Most processor time it may use
        </label>
        <Chooser
          look="field"
          label="Most processor time it may use"
          id="limit-processors"
          value={processors}
          className="mt-1 w-72 max-w-full"
          onChange={(next) =>
            void store.update(agent.id, {
              limits: { cpus: next === "" ? null : Number(next) },
            })
          }
          choices={withCurrent(PROCESSOR_CHOICES, processors, `${processors} processors`).map(([value, name]) => ({ value, name }))}
        />
      </div>
      <p className="text-[12px] text-ink-3" aria-live="polite">
        {!running
          ? "The agent is not running, so it is using nothing."
          : usage === null
            ? "Measuring what it is using."
            : `Right now it is using ${memoryWords(usage.memoryBytes)} of memory${
                usage.memoryLimitBytes === null ? "" : ` out of ${memoryWords(usage.memoryLimitBytes)}`
              }, and ${Math.round(usage.cpuPercent)}% of one processor.`}
      </p>
    </div>
  );
}

/** The symbols beside the rows of Details that name a thing with a symbol of its own, as everywhere else. */
const DETAIL_SYMBOLS: Record<string, React.ReactNode> = {
  GitHub: <GitHubMark size={14} />,
  Skills: <SkillsSymbol size={15} />,
};

/** "pdf, docx (from the workspace)", or that it has none. */
export function skillsWords(agent: Pick<AgentView, "name" | "skills" | "inheritedSkills">): string {
  if (agent.skills.length + agent.inheritedSkills.length === 0) return `${agent.name} has no skills yet.`;
  return [agent.skills.join(", "), agent.inheritedSkills.length > 0 ? `${agent.inheritedSkills.join(", ")} (from the workspace)` : ""]
    .filter(Boolean)
    .join(". ");
}

/** One line that names what the agent has, and the button to the tab where it is changed. */
function OnItsTab({ words, button, onOpen }: { words: string; button: string; onOpen: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p className="min-w-0 flex-1 text-[13px] text-ink-2">{words}</p>
      <Button dense onClick={onOpen}>
        {button}
      </Button>
    </div>
  );
}

/**
 * What there is to know about an agent at a glance: the facts that lists and
 * headers leave out, so that they show only names and states.
 */
function Details({ agent }: { agent: AgentView }) {
  const { harnesses } = useCatervas();
  const harness = harnesses.find((each) => each.id === agent.harness.id);
  const skills = [...agent.skills, ...agent.inheritedSkills];
  const rows: [string, React.ReactNode][] = [
    [
      "Workspace",
      agent.group ? (
        <button className="font-medium hover:underline" onClick={() => store.showGroup(agent.group!.id)}>
          {agent.group.name}
        </button>
      ) : (
        "None"
      ),
    ],
    ["Agent program", harness ? `${harness.name}${harness.version ? ` ${harness.version}` : ""}` : (agent.retired?.program ?? agent.harness.id)],
    ["Runs", agent.runtime.type === "local" ? "On this computer" : "In a container"],
    ["Model", agent.group ? "Its own Model center" : "None, because it is in no workspace"],
    ["GitHub", agent.github ? `${agent.github.login}${agent.githubInherited ? ", from the workspace" : ""}` : "Not connected"],
    [
      "Skills",
      skills.length === 0
        ? "None"
        : [
            agent.skills.join(", "),
            agent.inheritedSkills.length > 0 ? `${agent.inheritedSkills.join(", ")} (from the workspace)` : "",
          ]
            .filter(Boolean)
            .join("; "),
    ],
    ["Starts with Catervas", agent.autostart ? "Yes" : "No"],
    ["Made", new Date(agent.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })],
  ];
  return (
    <div>
      <dl className="divide-y divide-line text-[13px]">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[164px_minmax(0,1fr)] gap-3 py-2 max-sm:grid-cols-1 max-sm:gap-0.5">
            <dt className="flex items-center gap-1.5 text-ink-3">
              {/* Every label keeps the same slot for a symbol, so that the labels stay in one line. */}
              <span aria-hidden className={`inline-flex w-4 shrink-0 justify-center ${DETAIL_SYMBOLS[label] ? "" : "max-sm:hidden"}`}>
                {DETAIL_SYMBOLS[label]}
              </span>
              {label}
            </dt>
            <dd className="min-w-0 text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {agent.error && (
        <p role="status" className="mt-3 rounded-md bg-fail-soft px-3 py-2 text-[13px] text-fail-ink">
          {agent.error}
        </p>
      )}
    </div>
  );
}

/**
 * One card of settings: a symbol, a title, at most one short line, and the
 * controls. A longer explanation waits behind the ⓘ beside the title.
 */
export function Section({
  title,
  hint,
  info,
  icon,
  tone = "plain",
  children,
}: {
  title: string;
  /** One short line, about twelve words. */
  hint?: string;
  /** The longer explanation, shown when the ⓘ is pointed at, tapped or focused. */
  info?: string;
  icon?: React.ReactNode;
  /** "danger" marks a card whose action destroys something. */
  tone?: "plain" | "danger";
  children: React.ReactNode;
}) {
  return (
    // Plain sections divided by hairlines, in the same rhythm as the sidebar's
    // tree; each keeps its symbol beside its title.
    <section className="border-b border-line pt-1 pb-5 last:border-b-0">
      <div className="flex items-start gap-2.5">
        {icon && (
          <span
            aria-hidden
            className={`mt-0.5 inline-flex size-4 shrink-0 items-center justify-center ${
              tone === "danger" ? "text-fail-ink" : "text-ink-3"
            }`}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h3 className={`flex items-center gap-1.5 text-[13px] font-semibold ${tone === "danger" ? "text-fail-ink" : ""}`}>
            {title}
            {info && <InfoTip label={title} text={info} />}
          </h3>
          {hint && <p className="max-w-prose text-[12px] text-ink-3">{hint}</p>}
        </div>
      </div>
      <div className={`mt-3 ${icon ? "md:pl-[26px]" : ""}`}>{children}</div>
    </section>
  );
}

/** A small ⓘ that shows a longer explanation when pointed at, tapped or reached with the keyboard. */
export function InfoTip({ label, text }: { label: string; text: string }) {
  const id = useId();
  return (
    <span className="group/info relative inline-flex">
      <button
        type="button"
        aria-label={`More about ${label}`}
        aria-describedby={id}
        className="inline-flex size-6 items-center justify-center rounded-md text-ink-3 hover:text-ink focus-visible:text-ink"
      >
        <Info size={13} aria-hidden />
      </button>
      <span
        id={id}
        role="tooltip"
        className="pop invisible absolute top-full left-0 z-30 mt-1 w-72 px-3 py-2 text-[12px] leading-relaxed font-normal text-ink-2 opacity-0 transition-opacity group-focus-within/info:visible group-focus-within/info:opacity-100 group-hover/info:visible group-hover/info:opacity-100 max-sm:w-[min(15rem,calc(100vw-11rem))]"
      >
        {text}
      </span>
    </span>
  );
}

/**
 * Said for a Slack app made before Catervas could carry files: it lacks the two permissions that let it read the
 * files a person sends and post the agent's files, and must be approved again in Slack with them.
 */
function SlackFilesNotice({ agentId, onChecked }: { agentId: string; onChecked: (status: SlackStatus) => void }) {
  const [checking, setChecking] = useState(false);
  return (
    <div role="note" className="notice space-y-2 px-3 py-2.5">
      <p>
        <b className="font-medium">This Slack app cannot carry files yet.</b> It was made before Catervas could pass
        files between Slack and the agent. Until it is approved again, files you send in Slack are not passed on, and
        a file the agent gives you is replaced by a message saying to download it in Catervas.
      </p>
      <ol className="list-decimal space-y-1 pl-5 text-ink-2 marker:text-ink-3">
        <li>
          Open your app at{" "}
          <a href="https://api.slack.com/apps" target="_blank" rel="noreferrer" className="underline underline-offset-2">
            api.slack.com/apps
          </a>{" "}
          and go to <b className="font-medium text-ink">OAuth &amp; Permissions</b>.
        </li>
        <li>
          Under <b className="font-medium text-ink">Bot Token Scopes</b>, press Add an OAuth Scope and add{" "}
          <code className="font-mono text-[12px]">files:read</code> and{" "}
          <code className="font-mono text-[12px]">files:write</code>.
        </li>
        <li>
          Press <b className="font-medium text-ink">Reinstall to Workspace</b> in the banner at the top of the page, and
          allow it. The bot token normally stays the same, so nothing needs to be copied again. If Slack shows a
          different Bot User OAuth Token, disconnect here and connect again with it.
        </li>
      </ol>
      <Button
        dense
        disabled={checking}
        onClick={async () => {
          setChecking(true);
          const next = await store.slackStatus(agentId);
          setChecking(false);
          if (next) onChecked(next);
        }}
      >
        {checking ? "Checking…" : "Check again"}
      </Button>
    </div>
  );
}

/** The other programs on this computer that the person lets write to the agent. Nothing shows while there are none. */
function OtherPrograms({ agent }: { agent: AgentView }) {
  const [keys, setKeys] = useState<ChatKeyView[]>([]);
  // A yes to an approval question can add one while this screen is open.
  const asks = agent.pendingPermissions.length;
  useEffect(() => {
    let current = true;
    void store.chatKeys(agent.id).then((found) => {
      if (current && found) setKeys(found);
    });
    return () => {
      current = false;
    };
  }, [agent.id, asks]);
  if (keys.length === 0) return null;
  return (
    <Section
      title="Other programs"
      icon={<KeyRound size={15} aria-hidden />}
      info="Programs on this computer that you allowed to send messages to this agent in your name. Each one can read the threads that it started and stop their work. It reaches no other agent, and it cannot answer an approval."
    >
      <ul className="space-y-2 text-[13px]">
        {keys.map((key) => (
          <li key={key.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="font-medium">{key.name}</span>
              <span className="block text-[12px] text-ink-3">Allowed on {new Date(key.at).toLocaleDateString()}</span>
            </span>
            <ConfirmButton
              confirmLabel="Remove access"
              question={`${key.name} can no longer write to ${agent.name}.`}
              aria-label={`Remove the access of ${key.name}`}
              onConfirm={() => void store.removeChatKey(agent.id, key.id).then((next) => next && setKeys(next))}
            >
              Remove…
            </ConfirmButton>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** An agent's own Slack app: making it, connecting it, pairing with it, and what it does once connected. */
function SlackSection({ agent }: { agent: AgentView }) {
  const [status, setStatus] = useState<SlackStatus | null>(null);
  const [appToken, setAppToken] = useState("");
  const [botToken, setBotToken] = useState("");
  const [busy, setBusy] = useState(false);
  const state = status?.state;
  useEffect(() => {
    let current = true;
    const look = () =>
      void store.slackStatus(agent.id).then((found) => {
        if (current && found) setStatus(found);
      });
    look();
    // While waiting to be paired or connecting, look again every few seconds, so the page notices by itself.
    const timer = state === "pairing" || state === "connecting" ? setInterval(look, 2000) : null;
    return () => {
      current = false;
      if (timer) clearInterval(timer);
    };
  }, [agent.id, state]);

  if (status === null) return <p className="text-[13px] text-ink-3">Looking…</p>;

  if (status.state === "on") {
    return (
      <div className="space-y-3 text-[13px]">
        <p>
          Connected to <span className="font-medium">{status.teamName}</span> as{" "}
          <span className="font-medium">@{status.botName}</span>, listening to{" "}
          <span className="font-medium">{status.ownerName}</span> only.
        </p>
        <p className="text-ink-2">
          Write to the bot in a direct message. It also understands <code className="font-mono text-[12px]">!status</code>,{" "}
          <code className="font-mono text-[12px]">!new</code>, <code className="font-mono text-[12px]">!cancel</code>,{" "}
          <code className="font-mono text-[12px]">!start</code>, <code className="font-mono text-[12px]">!stop</code> and{" "}
          <code className="font-mono text-[12px]">!help</code>.
        </p>
        {status.problem && <p className="notice px-3 py-2 [overflow-wrap:anywhere]">{status.problem}</p>}
        {status.files === false && <SlackFilesNotice onChecked={setStatus} agentId={agent.id} />}
        <ConfirmButton
          confirmLabel="Disconnect Slack"
          question="You will need both tokens again to reconnect."
          onConfirm={() => void store.disconnectSlack(agent.id).then((next) => next && setStatus(next))}
        >
          Disconnect Slack…
        </ConfirmButton>
      </div>
    );
  }

  // Slack is away, but the tokens are still there: the form would ask for them again for nothing.
  if (status.state === "connecting" && status.problem) {
    return (
      <div className="space-y-3 text-[13px]">
        <p role="status" className="notice px-3 py-2 [overflow-wrap:anywhere]">{status.problem}</p>
        <ConfirmButton
          confirmLabel="Disconnect Slack"
          question="You will need both tokens again to reconnect."
          onConfirm={() => void store.disconnectSlack(agent.id).then((next) => next && setStatus(next))}
        >
          Disconnect Slack…
        </ConfirmButton>
      </div>
    );
  }

  if (status.state === "pairing") {
    const newCode = () => void store.newSlackCode(agent.id).then((next) => next && setStatus(next));
    return (
      <div className="space-y-3 text-[13px]">
        <p>
          Connected to <span className="font-medium">{status.teamName}</span>. One step left: in Slack, open a direct
          message with <span className="font-medium">@{status.botName}</span> and send it this code.
        </p>
        {status.pairingCode === null ? (
          <p role="status" className="notice px-3 py-2">
            The code has ended. A code works for ten minutes, and stops after five wrong codes. Make a new one to pair.
          </p>
        ) : (
          <>
            <p className="font-mono text-[28px] leading-none font-medium tracking-[0.2em]" aria-label={`Pairing code ${status.pairingCode.split("").join(" ")}`}>
              {status.pairingCode}
            </p>
            <p className="text-[12px] text-ink-3">
              The first person to send it becomes the only one this agent listens to in Slack. It works for ten minutes. This screen notices by itself.
            </p>
          </>
        )}
        <Button variant={status.pairingCode === null ? "primary" : "plain"} onClick={newCode}>
          Make a new code
        </Button>{" "}
        <Button variant="quiet" onClick={() => void store.disconnectSlack(agent.id).then((next) => next && setStatus(next))}>
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <form
      className="space-y-3 text-[13px]"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        const next = await store.connectSlack(agent.id, appToken, botToken);
        setBusy(false);
        if (next) {
          setStatus(next);
          setAppToken("");
          setBotToken("");
        }
      }}
    >
      {status.problem && <p className="notice px-3 py-2 [overflow-wrap:anywhere]">{status.problem}</p>}
      <ol className="list-decimal space-y-2.5 pl-5 marker:text-ink-3">
        <li>
          <a href={status.createUrl} target="_blank" rel="noreferrer" className={buttonClass({ variant: "plain", dense: true })}>
            Make the Slack app
            <ExternalLink size={13} aria-hidden />
          </a>
          <span className="mt-1 block text-ink-2">
            Slack opens with the app already described. Choose your workspace, press Next, then Create.
          </span>
        </li>
        <li className="text-ink-2">
          In the app, open <b className="font-medium text-ink">Basic Information</b>, find{" "}
          <b className="font-medium text-ink">App-Level Tokens</b> and press Generate. Give it any name, add the scope{" "}
          <code className="font-mono text-[12px]">connections:write</code>, and copy the token. It begins with{" "}
          <code className="font-mono text-[12px]">xapp-</code>.
        </li>
        <li className="text-ink-2">
          Open <b className="font-medium text-ink">Install App</b>, install it to your workspace, and copy the{" "}
          <b className="font-medium text-ink">Bot User OAuth Token</b>. It begins with{" "}
          <code className="font-mono text-[12px]">xoxb-</code>.
        </li>
      </ol>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label htmlFor={`slack-app-${agent.id}`} className="block text-[12px] text-ink-2">
            App-level token
          </label>
          <input
            id={`slack-app-${agent.id}`}
            type="password"
            value={appToken}
            autoComplete="off"
            spellCheck={false}
            placeholder="xapp-…"
            className={`${FIELD} mt-1 font-mono text-[12px]`}
            onChange={(event) => setAppToken(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`slack-bot-${agent.id}`} className="block text-[12px] text-ink-2">
            Bot token
          </label>
          <input
            id={`slack-bot-${agent.id}`}
            type="password"
            value={botToken}
            autoComplete="off"
            spellCheck={false}
            placeholder="xoxb-…"
            className={`${FIELD} mt-1 font-mono text-[12px]`}
            onChange={(event) => setBotToken(event.target.value)}
          />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Button
          type="submit"
          variant={lead(appToken.trim() !== "" && botToken.trim() !== "")}
          disabled={busy || appToken.trim() === "" || botToken.trim() === ""}
        >
          {busy ? "Connecting…" : "Connect"}
        </Button>
        <span className="text-[12px] text-ink-3">Catervas keeps both tokens encrypted on this machine.</span>
      </div>
    </form>
  );
}

/**
 * An agent's program options, such as its mode and effort, in the workspace's Settings (owner, 13 December 2026: the
 * Agent program section left each agent's own settings for the workspace's). The model is never here: it comes from
 * the workspace's Model center and is chosen under the chat's message box.
 */
/** The warning of a choice that is made, under its field. */
function ChoiceNote({ choice }: { choice: { neverAsks?: boolean; warning?: string } | undefined }) {
  const warning = choice && choiceWarning(choice);
  return warning ? (
    <p role="note" className="mt-1 text-[12px] text-wait-ink">
      {warning}
    </p>
  ) : null;
}

/** The mode decides what the agent asks about, and the approvals decide who answers, so the two stand together. */
function ModeOfNewThreads({ agent }: { agent: AgentView }) {
  const mode = modeOf(agent);
  const words = modeWords(agent);
  if (!mode || words === null) return null;
  return (
    <div className="mt-4 border-t border-line pt-3">
      <label htmlFor="mode-of-new-threads" className="block text-[13px] font-medium">
        Mode of new threads
      </label>
      <Chooser
        look="field"
        label="Mode of new threads"
        id="mode-of-new-threads"
        value={mode.value}
        className="mt-1 w-72 max-w-full"
        onChange={(next) => void store.setOption(agent.id, mode.id, next)}
        choices={mode.choices.map((choice) => ({ ...choice, warning: choiceWarning(choice) ?? undefined }))}
      />
      <ChoiceNote choice={mode.choices.find((choice) => choice.value === mode.value)} />
      <p className="mt-1.5 max-w-prose text-[12px] text-pretty text-ink-2">{words} A thread that is open keeps its own mode.</p>
    </div>
  );
}

/** What the person allowed for good in a question of the agent, with a way back for each. */
function AllowedForGood({ agent }: { agent: AgentView }) {
  const [rules, setRules] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    setRules([]);
    void store.allowedForGood(agent.id).then((found) => {
      if (current) setRules(found);
    });
    return () => {
      current = false;
    };
    // A question that was answered can have added one.
  }, [agent.id, agent.activity]);
  if (rules.length === 0) return null;
  return (
    <div className="mt-4 border-t border-line pt-3">
      <p className="text-[13px] font-medium">Allowed for good</p>
      <p className="mt-0.5 text-[12px] text-ink-2">In an answer, you told the agent not to ask about these again.</p>
      <ul className="mt-1.5 divide-y divide-line">
        {rules.map((rule) => (
          <li key={rule} className="flex items-center gap-3 py-1.5">
            <code className="min-w-0 flex-1 text-[12px] [overflow-wrap:anywhere]">{rule}</code>
            <Button
              dense
              aria-label={`Ask me again about ${rule}`}
              onClick={() =>
                void store.askAgainFor(agent.id, rule).then((left) => {
                  if (left) setRules(left);
                })
              }
            >
              Ask me again
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The services that the agent's own program has a connection for. Catervas reads their names and changes nothing. */
function ConnectedServices({ agent }: { agent: AgentView }) {
  const [services, setServices] = useState<{ name: string; at: string | null }[]>([]);
  useEffect(() => {
    let current = true;
    setServices([]);
    void store.services(agent.id).then((found) => {
      if (current) setServices(found);
    });
    return () => {
      current = false;
    };
  }, [agent.id, agent.activity]);
  if (services.length === 0) return null;
  return (
    <ul className="mb-3 divide-y divide-line">
      {services.map((service) => (
        <li key={service.name} className="flex flex-wrap items-baseline gap-x-2 py-1.5 text-[13px]">
          <span className="font-medium [overflow-wrap:anywhere]">{service.name}</span>
          <span className="text-[12px] text-ink-3 [overflow-wrap:anywhere]">{service.at ?? "a program on the agent's computer"}</span>
        </li>
      ))}
    </ul>
  );
}

export function AgentProgramOptions({ agent }: { agent: AgentView }) {
  const harnessName = useHarnessName();
  if ((agent.setup?.length ?? 0) > 0) {
    return (
      <Section title={`${agent.name} · ${harnessName(agent.harness.id)}`} icon={<AgentProgramSymbol size={17} />}>
        <TerminalSetup agent={agent} />
      </Section>
    );
  }
  return (
      <Section
        title={`${agent.name} · ${harnessName(agent.harness.id)}`}
        icon={<AgentProgramSymbol size={17} />}
        info={
          "The agent program's own options for this agent. A change is for new threads. A thread that is open keeps its own mode and effort, which you change under its message box. The model comes from the Model center above, and is chosen under the message box."
        }
      >
        {agent.options.length === 0 ? (
          <p className="text-[13px] text-ink-3">
            {`${agent.name}'s options, such as its mode, appear here once it has had a conversation.`}
          </p>
        ) : (
          <div className="space-y-3">
            {agent.options.filter((option) => option.category !== "model" && option.id !== "model").map((option) => (
              <div key={option.id}>
                <label htmlFor={`option-${option.id}`} className="block text-[13px] font-medium">
                  {option.name}
                </label>
                <Chooser
                  look="field"
                  label={option.name}
                  id={`option-${option.id}`}
                  value={option.value}
                  className="mt-1 w-72 max-w-full"
                  onChange={(next) => void store.setOption(agent.id, option.id, next)}
                  choices={option.choices.map((choice) => ({ ...choice, warning: choiceWarning(choice) ?? undefined }))}
                />
                {option.choices.find((choice) => choice.value === option.value)?.description && (
                  <p className="mt-1 text-[12px] text-ink-3">
                    {option.choices.find((choice) => choice.value === option.value)!.description}
                  </p>
                )}
                <ChoiceNote choice={option.choices.find((choice) => choice.value === option.value)} />
              </div>
            ))}
          </div>
        )}
      </Section>
  );
}
