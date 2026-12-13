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
  SlidersHorizontal,
  Tag,
  Eye,
  EyeOff,
  Trash2,
  Wrench,
  Hash,
  ExternalLink,
  LoaderCircle,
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
  CatalogEntry,
  HarnessAccount as SavedAccount,
  HarnessFileView,
  LibraryConnector,
  SkillCatalogEntry,
  SkillInfo,
  SlackStatus,
} from "@catervas/daemon";
import { CatalogPicker, ServiceLogo } from "./Catalog";
import { Chooser } from "./Chooser";
import { servicesToOffer } from "./connectors";
import { Markdown } from "./Markdown";
import { SkillLibrary } from "./Skills";
import { parseSettings, preApproves, withSetting, type FormValue } from "./settingsForm";
import { Terminal } from "./Terminal";
import { addedFileName, addedFileProblem } from "./addedFiles";
import { CloudModelAccount } from "./CloudModelAccount";
import { ConnectorAccess } from "./ConnectorAccess";
import { store, useCatervas, type SettingsSection, type State, type Toolchain } from "./store";
import { sleepsWhenIdle } from "./wake";
import { optionsWords } from "./cloudWords";
import { Button, buttonClass, ConfirmButton, FIELD, ROW, rowTone, useHarnessName } from "./ui";

/**
 * Whatever holds a GitHub account, connectors and skills: one agent, or a group
 * of agents that share them. The same controls serve both.
 */
export type Holder = Pick<AgentView, "id" | "connectors" | "skills" | "github"> & {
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
    detail: "It waits for your answer before any action that needs permission.",
  },
  {
    id: "auto-read",
    title: "Allow reading, ask for the rest",
    detail: "Reading and searching go ahead. Changes and commands wait for you.",
  },
  {
    id: "auto-all",
    title: "Allow everything",
    detail: "It never waits for you.",
  },
];

type SectionId = SettingsSection;

/** What an agent's Access settings say in the cloud, where its accounts are set from its Connectors tab. */
export const CLOUD_ACCESS_WORDS =
  "GitHub and connectors are on its Connectors tab. Its model account is under Agent program. Skills are added one at a time on its own Skills tab, or as a ready-made set from the Library.";

/** Settings are split into these few sections, so only one short set of cards shows at a time. */
const SECTIONS: { id: SectionId; label: string; icon: React.ReactNode }[] = [
  { id: "details", label: "Details", icon: <DetailsSymbol size={17} /> },
  { id: "general", label: "General", icon: <GeneralSymbol size={17} /> },
  { id: "instructions", label: "Instructions", icon: <InstructionsSymbol size={17} /> },
  { id: "access", label: "Access", icon: <ConnectorsSymbol size={17} /> },
  { id: "harness", label: "Agent program", icon: <AgentProgramSymbol size={17} /> },
  { id: "safety", label: "Safety", icon: <SafetySymbol size={17} /> },
  { id: "manage", label: "Manage", icon: <ManageSymbol size={17} /> },
];

export function Settings({
  agent,
  startSection = "general",
  toolchains,
  connectors,
  skills,
  catalog,
  github,
  accounts,
  restartWaiting,
  skillCatalog,
  onOpenSkills,
}: {
  agent: AgentView;
  /** The section to open on, such as Harness when the chat sent the person to sign in. */
  startSection?: SectionId;
  /** True when a change was made that takes effect only when the agent next starts. */
  restartWaiting: boolean;
  github: State["github"];
  /** Keys and long-lived sign-ins saved for harnesses, which this agent may use. */
  accounts: SavedAccount[];
  toolchains: Toolchain[];
  catalog: CatalogEntry[];
  connectors: LibraryConnector[];
  skills: SkillInfo[];
  /** The ready-made skills that ship with Catervas. */
  skillCatalog: SkillCatalogEntry[];
  /** Opens the agent's Skills tab. */
  onOpenSkills: () => void;
}) {
  const [name, setName] = useState(agent.name);
  const [nameSaved, setNameSaved] = useState(false);
  const [section, setSection] = useState<SectionId>(startSection);
  // A menu can open the panel again on another section while it is open.
  useEffect(() => setSection(startSection), [startSection]);
  const show = (id: SectionId) => section === id;
  // In the cloud, the agent's computer, its start and its accounts are decided by the cloud and the workspace.
  const cloud = sleepsWhenIdle(agent);
  const { offers } = useCatervas();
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
  const [confirming, setConfirming] = useState(() => store.snapshot().settingsPanel?.confirmDelete === true);
  const { removing: removingNow } = useCatervas();
  const removing = removingNow[agent.id] === true;
  useEffect(() => setName(agent.name), [agent.id, agent.name]);
  // Opened from "Delete…" in a menu, the question is already showing; otherwise it waits to be asked.
  useEffect(() => setConfirming(store.snapshot().settingsPanel?.confirmDelete === true), [agent.id]);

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
        {restartWaiting && agent.state === "running" && (
          <div className="sticky top-0 z-10 -mt-4 bg-canvas pt-4 pb-2">
          <div
            role="status"
            className="notice pop-in flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-[13px]"
          >
            <span className="min-w-0 flex-1">
              Changes are waiting. They take effect when the agent restarts.
            </span>
            <Button variant="primary" onClick={() => void store.lifecycle(agent.id, "restart")}>
              Restart now
            </Button>
          </div>
          </div>
        )}
        {show("details") && <Details agent={agent} />}

        {show("general") && <>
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
          info="An agent's workspace is chosen when the agent is made and cannot be changed afterwards. An agent in a workspace uses the workspace's GitHub account, connectors and skills, in addition to its own, which stay private to it."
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
          <InstructionFiles agent={agent} files={files} onSaved={setFiles} cloud={cloud} />
        )}

        {show("access") && cloud && (
          <Section title="Access" icon={<ConnectorsSymbol size={17} />}>
            <p className="text-[13px] text-ink-2">{CLOUD_ACCESS_WORDS}</p>
          </Section>
        )}
        {show("access") && !cloud && <>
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

        <Section
          title="Connectors"
          icon={<ConnectorsSymbol size={17} />}
          hint="A new one restarts the agent, and its task carries on."
          info={
            "Outside services this agent can use. Each is this agent's own, with its own account. Changes apply the next time the agent is started." +
            (agent.group
              ? ` It can also use the connectors of the workspace “${agent.group.name}”, which are changed on the workspace's screen. To use a different account for one of them, add the same connector here.`
              : "")
          }
        >
          <Connectors agent={agent} library={connectors} catalog={catalog} />
        </Section>

        {offers.connectorAccess && (
          <Section
            title="Levels of access"
            icon={<ShieldCheck size={15} aria-hidden />}
            info="Each connector's tools are sorted into categories, such as reading or sending. For each category you choose Denied, Ask or Always allow. Catervas checks every use of a tool against these levels, whichever agent program the agent runs."
          >
            <ConnectorAccess
              holderId={agent.id}
              holderName={agent.name}
              approvals={agent.approvals}
              connectorNames={agent.connectors.map((connector) => connector.name).join(",")}
              onOpenSafety={() => store.openSettings(agent.id, "safety")}
            />
          </Section>
        )}

        <Section
          title="Skills"
          icon={<SkillsSymbol size={17} />}
          hint="Changes apply on the next start."
          info={
            "Sets of instructions this agent can call on. Changes apply the next time the agent is started." +
            (agent.group ? ` It can also call on the skills of the workspace “${agent.group.name}”.` : "")
          }
        >
          <Skills agent={agent} library={skills} catalog={skillCatalog} onBrowse={onOpenSkills} />
        </Section>

        <Section
          title="Slack"
          icon={<Hash size={15} aria-hidden />}
          info="This agent gets its own Slack app, in any Slack workspace you choose. You talk to it in a direct message with its bot. Other agents are not connected by this; each can have its own app. Only the person who pairs with the bot is listened to; anyone else who writes to it is ignored."
        >
          <SlackSection agent={agent} />
        </Section>
        </>}

        {show("harness") && <>

        <Section
          title={`${harnessName(agent.harness.id)} account`}
          icon={<KeyRound size={15} aria-hidden />}
          info={
            cloud
              ? agent.harness.id === "goose"
                ? "In the cloud a Cato agent thinks with the keys and plans of the workspace's Model center, in the workspace's Settings. A ChatGPT plan or an OpenRouter account signed in here joins the Model center, and every agent of the workspace can use it."
                : "In the cloud an agent thinks with the workspace's model key, which an Owner adds in the Model center of the workspace's Settings, or with one person's own Claude subscription. Catervas never sees or keeps a subscription's sign-in: it stays inside the agent's own computer."
              : agent.group
                ? "An agent in a workspace thinks with the keys and plans of the workspace's Model center, in the workspace's Settings. Every agent of the workspace shares them."
                : "Each agent chooses its own account, and several agents may choose the same one. A key saved here is kept encrypted on this machine."
          }
        >
          {cloud ? (
            <CloudModelAccount agent={agent} />
          ) : (
            <HarnessAccount
              agent={agent}
              accounts={accounts.filter((account) => account.harnessId === agent.harness.id)}
            />
          )}
        </Section>

        {/* The instruction files have a section of their own; the program's settings files stay here. */}
        <HarnessFiles
          agent={agent}
          files={files.filter((file) => file.format !== "text")}
          onSaved={setFiles}
          harnessName={harnessName(agent.harness.id)}
        />

        <Section
          title={`${harnessName(agent.harness.id)} options`}
          icon={<SlidersHorizontal size={15} aria-hidden />}
          info={
            optionsWords(agent)?.info ??
            "A change applies at once, in conversations already open as well as new ones. The mode, the model and the effort can also be chosen under the message box in the chat. The mode decides when the agent program stops to ask you, and each program has its own modes. These are the choices the program itself reports, so they appear once a conversation has been opened."
          }
        >
          {agent.options.length === 0 ? (
            <p className="text-[13px] text-ink-3">
              {optionsWords(agent)?.none ?? "Its options appear here once it has had a conversation. If it cannot start one, sign it in above first."}
            </p>
          ) : (
            <div className="space-y-3">
              {optionsWords(agent)?.asleep && <p className="text-[13px] text-ink-3">{optionsWords(agent)!.asleep}</p>}
              {agent.options.map((option) => (
                <div key={option.id}>
                  <label htmlFor={`option-${option.id}`} className="block text-[13px] font-medium">
                    {option.name}
                  </label>
                  <select
                    id={`option-${option.id}`}
                    value={option.value}
                    className={`${FIELD} mt-1 w-72 max-w-full`}
                    onChange={(event) => void store.setOption(agent.id, option.id, event.target.value)}
                  >
                    {option.choices.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.name}
                      </option>
                    ))}
                  </select>
                  {option.choices.find((choice) => choice.value === option.value)?.description && (
                    <p className="mt-1 text-[12px] text-ink-3">
                      {option.choices.find((choice) => choice.value === option.value)!.description}
                    </p>
                  )}
                  {option.choices.find((choice) => choice.value === option.value)?.neverAsks && (
                    <p role="note" className="mt-1 text-[12px] text-wait-ink">
                      In this mode the agent acts without asking you first, so the Approvals setting no longer
                      applies. That is reasonable for an agent in a container with a limited GitHub account, and
                      much less so for one on this computer.
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </Section>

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
          {agent.approvals !== "auto-all" && preApproving && (
            <p className="notice mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1">
                Its {harnessName(agent.harness.id)} settings file allows some actions in advance. Those go
                ahead without asking you here, whatever is chosen above.
              </span>
              <Button dense onClick={() => setSection("harness")}>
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

        {show("general") && !cloud && !agent.jobsOnly && (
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

        {show("safety") && <>

        {agent.runtime.type === "docker" && !cloud && (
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
          info="The file holds the agent's settings, instructions, connectors and skills. It holds no keys."
        >
          <Button onClick={() => void store.exportAgent(agent)}>Save {agent.name} as a file</Button>
        </Section>

        <Section
          title="Duplicate"
          icon={<Copy size={15} aria-hidden />}
          hint="Same settings, fresh history, empty project folder."
        >
          <Button onClick={() => void store.duplicate(agent.id)}>
            Duplicate {agent.name}
          </Button>
        </Section>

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
 * Signing the harness itself in: with an account saved earlier, by a way the
 * harness offers, or with a key. A key is saved as an account, so that every
 * other agent on the same harness can use it with one click.
 */
function HarnessAccount({ agent, accounts }: { agent: AgentView; accounts: SavedAccount[] }) {
  const [waiting, setWaiting] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [key, setKey] = useState("");
  // The harness's own setup, running in a terminal here, and whether one has finished.
  const [setup, setSetup] = useState<string | null>(null);
  const [setupDone, setSetupDone] = useState(false);
  useEffect(() => {
    setSetup(null);
    setSetupDone(false);
  }, [agent.id]);
  // "Signed in." speaks of the run that signed in; once the agent stops or starts again it no longer applies.
  useEffect(() => setDone(false), [agent.id, agent.state]);
  const running = agent.state === "running";
  const saved = agent.account.saved;
  // A key is entered below, so the harness's own "key" way of signing in is not offered twice. Sign-ins of
  // Catervas's own (such as Goose's ChatGPT and OpenRouter) are shown apart, because some need no running agent.
  const methods = agent.account.methods.filter((method) => !/key/i.test(method.id) && method.via === undefined);
  const own = agent.account.methods.filter((method) => method.via !== undefined);
  const signingIn = agent.account.signingIn;
  const signedIn = agent.account.signedIn;
  // An agent in a workspace takes its model from the workspace's Model center, which every agent there shares (owner,
  // 12 December 2026). No new account of its own is offered; one it already has is shown, so that it can be left.
  const groupId = agent.group?.id ?? null;
  const inWorkspace = groupId !== null;

  async function signIn(methodId: string) {
    setDone(false);
    setWaiting(methodId);
    setDone(await store.harnessSignIn(agent.id, methodId));
    setWaiting(null);
  }

  return (
    <div className="space-y-4">
      {inWorkspace && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px]">
            {agent.name} uses the keys and plans of the workspace&apos;s Model center, which every agent here shares.
            <span className="block text-[12px] text-ink-3">Add a key or a ChatGPT plan there, in the workspace&apos;s Settings.</span>
          </p>
          <Button onClick={() => store.showGroup(groupId, "settings")}>Open the Model center</Button>
        </div>
      )}
      {saved && (
        <div className="flex items-center gap-3">
          <p className="flex-1 text-[13px]">
            Signed in with <b className="font-medium">{saved.label}</b>.
            <span className="block text-[12px] text-ink-3">
              {running
                ? "A change here takes effect the next time the agent starts."
                : "It is used when the agent starts."}
            </span>
          </p>
          <Button variant="quiet" onClick={() => void store.useHarnessAccount(agent.id, null)}>
            Stop using it
          </Button>
        </div>
      )}

      {signedIn && (
        <div className="flex items-center gap-3">
          <p className="flex-1 text-[13px]">
            Signed in with <b className="font-medium">{signedIn.name}</b>.
            <span className="block text-[12px] text-ink-3">
              {saved || agent.account.hasKey ? "A key or saved account is used before it." : "It is used when the agent starts."}
            </span>
          </p>
          <ConfirmButton confirmLabel="Sign out" onConfirm={() => void store.signOutOfHarness(agent.id, signedIn.id)}>
            Sign out
          </ConfirmButton>
        </div>
      )}

      {!inWorkspace && own.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {own.map((method) => (
            <Button
              key={method.id}
              disabled={waiting !== null || signingIn !== null || (method.via === "harness" && !running)}
              title={method.via === "harness" && !running ? "Start the agent first." : (method.description ?? undefined)}
              onClick={() => {
                if (method.via === "openrouter") void store.openRouterSignIn(agent.id);
                else void signIn(method.id);
              }}
            >
              Sign in with {method.name}
            </Button>
          ))}
        </div>
      )}
      {signingIn && (
        <div className="rounded-md border border-line bg-sunken px-3 py-2.5 text-[13px]" aria-live="polite">
          {signingIn.page ? (
            <>
              <a href={signingIn.page} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                Open the sign-in page
              </a>
              <span className="block text-[12px] text-ink-3">
                Sign in there. The page comes back to this computer, and the agent is then started again.
              </span>
            </>
          ) : (
            <span className="flex items-center gap-2 text-ink-2">
              <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
              Getting the sign-in page from the agent program…
            </span>
          )}
        </div>
      )}

      {!inWorkspace && accounts.filter((account) => account.id !== saved?.id).length > 0 && (
        <div>
          <p className="text-[13px] font-medium">{saved ? "Other saved accounts" : "Saved accounts"}</p>
          <ul className="mt-1 divide-y divide-line">
            {accounts
              .filter((account) => account.id !== saved?.id)
              .map((account) => (
                <li key={account.id} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 truncate text-[13px]">{account.label}</span>
                  <Button onClick={() => void store.useHarnessAccount(agent.id, account.id)}>
                    Use this
                  </Button>
                  <ConfirmButton
                    title="Removes this account from every agent that uses it"
                    confirmLabel="Forget it everywhere"
                    onConfirm={() => void store.forgetHarnessAccount(account.id)}
                  >
                    Forget
                  </ConfirmButton>
                </li>
              ))}
          </ul>
        </div>
      )}

      {!inWorkspace && running && methods.length === 0 && own.length === 0 && !agent.account.acceptsKey && (
        <p className="text-[13px] text-ink-3">
          This agent program offers no sign-in here. If it asks to be signed in, run it in the Terminal tab.
        </p>
      )}
      {!inWorkspace && running && methods.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {methods.map((method) => (
            <Button
              key={method.id}
                            disabled={waiting !== null}
              title={method.description ?? undefined}
              onClick={() => {
                // A setup the harness runs in a terminal is shown right here.
                if (method.terminal) {
                  setSetupDone(false);
                  setSetup(method.id);
                } else void signIn(method.id);
              }}
            >
              {method.terminal ? method.name : `Sign in with ${method.name}`}
            </Button>
          ))}
        </div>
      )}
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
          The setup has ended{running ? `, and ${agent.name} is being started again so that it takes effect` : ""}.
          Send a message to check that it works.
        </p>
      )}
      {!inWorkspace && !running && !saved && own.length === 0 && (
        <p className="text-[13px] text-ink-3">
          Start the agent to see the ways its agent program offers to sign in.
        </p>
      )}
      {waiting && (
        <p className="flex items-center gap-2 text-[13px] text-ink-2" aria-live="polite">
          <span className="pulse inline-block size-2 rounded-full bg-wait" />
          Waiting for you to finish signing in. A browser window may have opened.
        </p>
      )}
      {done && <p className="text-[13px] text-run-ink" role="status">Signed in.</p>}

      {agent.account.hasKey && (
        <div className="flex items-center gap-3">
          <p className="flex-1 text-[13px]">
            A key is saved for this agent alone, and is used before any saved account.
          </p>
          <ConfirmButton confirmLabel="Remove the key" onConfirm={() => void store.setHarnessKey(agent.id, null)}>
            Remove
          </ConfirmButton>
        </div>
      )}

      {!inWorkspace && agent.account.acceptsKey && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void store
              .saveHarnessAccount(agent.id, agent.harness.id, key)
              .then((ok) => ok && setKey(""));
          }}
        >
          <label htmlFor="harness-key" className="block text-[13px] font-medium">
            {saved || accounts.length > 0 ? "Add another key" : "Use a key"}
          </label>
          {agent.account.keyHelp && (
            <p className="text-[12px] text-ink-3">{agent.account.keyHelp}</p>
          )}
          <div className="mt-1.5 flex items-center gap-2">
            <input
              id="harness-key"
              type="password"
              autoComplete="off"
              value={key}
              className={`${FIELD} flex-1`}
              onChange={(event) => setKey(event.target.value)}
            />
            <Button type="submit" variant={lead(key.trim() !== "")} disabled={key.trim() === ""}>
              Save
            </Button>
          </div>
          <p className="mt-1.5 text-[12px] text-ink-3">
            It is kept encrypted and saved as an account, so your other agents on this agent program can
            use it with one click.
          </p>
        </form>
      )}
    </div>
  );
}

export function GitHubSection({ agent, github }: { agent: Holder; github: State["github"] }) {
  const { groups } = useCatervas();
  const [attempt, setAttempt] = useState<{ id: string; userCode: string; verificationUri: string } | null>(null);
  const [repos, setRepos] = useState<{ fullName: string }[] | null>(null);
  const [cloning, setCloning] = useState(false);
  // Counts sign-ins renewed here, so that the repositories are asked for again afterwards.
  const [renewed, setRenewed] = useState(0);
  const accountId = agent.github?.id;
  const hasWorkspace = agent.repositories !== undefined;

  // While a sign-in is in progress, keep asking whether it has been confirmed.
  useEffect(() => {
    if (!attempt) return;
    const timer = setInterval(async () => {
      const now = await store.checkGitHubSignIn(attempt.id);
      if (!now || now.status === "waiting") return;
      clearInterval(timer);
      setAttempt(null);
      if (now.status !== "done" || !now.account) return;
      // Signing in again as the account already in use renews its sign-in in
      // place, for every agent and workspace that uses it; nothing else changes.
      if (now.account.id === accountId) setRenewed((count) => count + 1);
      else void store.actAs(agent.id, now.account.id);
    }, 2000);
    return () => clearInterval(timer);
  }, [attempt, agent.id, accountId]);

  useEffect(() => {
    setRepos(null);
    // Repositories are only listed for an agent, which has a workspace to copy one into.
    if (accountId && hasWorkspace) void store.repositories(accountId).then((list) => setRepos(list ?? []));
  }, [accountId, hasWorkspace, renewed]);

  async function begin() {
    const started = await store.beginGitHubSignIn();
    if (started) setAttempt(started);
  }

  // The way to give this holder an account: a code to confirm while a sign-in is under way,
  // otherwise the accounts already known and a way to connect another.
  const chooser = attempt ? (
      <div className="rounded-md bg-sunken px-3.5 py-3">
        <p className="text-[13px]">Enter this code on GitHub to connect:</p>
        <p className="mt-1.5 font-mono text-[22px] font-medium tracking-[0.12em]">{attempt.userCode}</p>
        <div className="mt-2.5 flex items-center gap-3">
          <a
            href={attempt.verificationUri}
            target="_blank"
            rel="noreferrer"
            className={buttonClass({ variant: "primary" })}
          >
            Open GitHub
          </a>
          <span className="flex items-center gap-2 text-[13px] text-ink-3" aria-live="polite">
            <span className="pulse inline-block size-2 rounded-full bg-wait" />
            Waiting for you to confirm…
          </span>
        </div>
      </div>
  ) : (
    <div className="space-y-2">
      {github.accounts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {github.accounts
            // The account the agent already has from its group is not offered as a different one.
            .filter((account) => !(agent.githubInherited && account.id === agent.github?.id))
            .map((account) => (
            <Button key={account.id} onClick={() => void store.actAs(agent.id, account.id)}>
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
          {github.available && !attempt && (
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
        {attempt && !agent.githubInherited && chooser}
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

export function Connectors({
  agent,
  library,
  catalog,
}: {
  agent: Holder;
  library: LibraryConnector[];
  catalog: CatalogEntry[];
}) {
  // A connector the agent has from its group can still be added as the agent's own.
  const attached = (name: string) =>
    agent.connectors.some((own) => own.name === name && !own.inherited);
  const available = library.filter((connector) => !attached(connector.config.name));
  // Every well-known connector this holder does not have as its own, including
  // one already on the shelf because another agent has it: Add gives this one its own copy.
  const ready = servicesToOffer(catalog, agent);
  const [choice, setChoice] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const chosen = available.find((connector) => connector.id === choice);

  const chosenNote = catalog.find((entry) => entry.name === chosen?.config.name)?.note;

  /** One that needs no key is attached at once; one that needs a key asks for it on its card first. */
  async function addReady(entry: CatalogEntry) {
    // A service that signs in through the browser opens its sign-in page at once.
    await store.connectFromCatalog(agent.id, entry, {});
  }

  async function attach() {
    if (!chosen) return;
    if (await store.attachConnector(agent.id, chosen.id, values)) {
      setChoice("");
      setValues({});
    }
  }

  return (
    <div className="space-y-3">
      {agent.connectors.length > 0 && (
        <ul className="divide-y divide-line">
          {agent.connectors.map((connector) => (
            <li key={connector.name} className="flex items-center gap-3 py-2">
              <ServiceLogo name={connector.name} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">
                  {titleOf(catalog, connector.name)}
                  {connector.inherited && agent.group && (
                    <span className="ml-2 font-normal text-[12px] text-ink-3">
                      from the workspace “{agent.group.name}”
                    </span>
                  )}
                </span>
                <span className="block truncate text-[12px] text-ink-3">
                  {connector.signedIn === true && (
                    <span className="text-run-ink">Signed in</span>
                  )}
                  {connector.signedIn === false && (
                    <span className="text-wait-ink">
                      {connector.signInLapsed
                        ? "Google ended the sign-in after seven days. Press Connect again"
                        : "Not signed in yet"}
                    </span>
                  )}
                  {connector.signedIn === null && connector.missing.length === 0 && (
                    <span className="font-mono">
                      {connector.kind === "http" ? connector.url : connector.command}
                    </span>
                  )}
                  {connector.secrets.length > 0 && connector.missing.length === 0 && (
                    <span className="ml-2">Key saved</span>
                  )}
                  {connector.missing.length > 0 && (
                    <span className="text-wait-ink">Needs a key before it can be used</span>
                  )}
                </span>
                {connector.missing.length > 0 && !connector.inherited && (
                  <MissingKeys agentId={agent.id} name={connector.name} missing={connector.missing} />
                )}
              </span>
              {connector.signedIn === false && !connector.inherited && (
                <Button onClick={() => void store.signIn(agent.id, connector.name)}>
                  Connect
                </Button>
              )}
              {connector.signedIn === true && !connector.inherited && (
                <Button variant="quiet" onClick={() => void store.signOut(agent.id, connector.name)}>
                  Sign out
                </Button>
              )}
              {!connector.inherited && (
                <ConfirmButton
                  aria-label={`Remove ${connector.name}`}
                  confirmLabel={`Remove ${connector.name}`}
                  onConfirm={() => void store.detachConnector(agent.id, connector.name)}
                >
                  Remove
                </ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      )}
      <CatalogPicker
        entries={ready}
        onAdd={(entry) => void addReady(entry)}
        // A service that needs a key asks for it on its own card, where the person is looking.
        asks={(entry) => entry.connector.secrets.length > 0}
        renderAdd={(entry, close) => (
          <KeysOnCard
            entry={entry}
            onCancel={() => close()}
            onAdd={async (values) => {
              if (await store.connectFromCatalog(agent.id, entry, values)) close(true);
            }}
          />
        )}
      />
      {available.length > 0 && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void attach();
          }}
        >
          <div className="flex gap-2">
            <Chooser
              look="field"
              label="Connector to add"
              value={choice}
              placeholder="Add a connector…"
              className="w-56 max-w-full"
              choices={available.map((connector) => ({ value: connector.id, name: connector.config.name }))}
              onChange={(id) => {
                setChoice(id);
                setValues({});
              }}
            />
            {chosen && chosen.config.secrets.length === 0 && (
              <Button type="submit" variant="primary">
                Add
              </Button>
            )}
          </div>
          {chosen && chosen.config.secrets.length > 0 && chosenNote && (
            <p className="text-[12px] text-ink-2">{chosenNote}</p>
          )}
          {chosen?.config.secrets.map((secret) => (
            <div key={secret} className="flex items-center gap-2">
              <label htmlFor={`secret-${secret}`} className="w-40 truncate font-mono text-[12px] text-ink-2">
                {secret}
              </label>
              <input
                id={`secret-${secret}`}
                type="password"
                autoComplete="off"
                value={values[secret] ?? ""}
                className={`${FIELD} flex-1`}
                onChange={(event) => setValues({ ...values, [secret]: event.target.value })}
              />
            </div>
          ))}
          {chosen && chosen.config.secrets.length > 0 && (
            <Button
              type="submit"
              variant={lead(!chosen.config.secrets.some((secret) => !values[secret]))}
              disabled={chosen.config.secrets.some((secret) => !values[secret])}
            >
              Add {chosen.config.name}
            </Button>
          )}
        </form>
      )}
    </div>
  );
}

/** A connector's name as a person reads it: a well-known service's title, such as "Time", or the name it was given. */
function titleOf(catalog: CatalogEntry[], name: string): string {
  return catalog.find((entry) => entry.name === name)?.title ?? name;
}

/** The keys a well-known service needs, asked for on its card before it is added. */
function KeysOnCard({
  entry,
  onAdd,
  onCancel,
}: {
  entry: CatalogEntry;
  onAdd: (values: Record<string, string>) => Promise<void>;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const id = useId();
  const secrets = entry.connector.secrets;
  const complete = secrets.every((secret) => (values[secret] ?? "").trim() !== "");
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (complete) void onAdd(values);
      }}
    >
      {entry.note && <p className="text-[12px] text-ink-2">{entry.note}</p>}
      {secrets.map((secret, index) => (
        <div key={secret} className="flex items-center gap-2">
          <label htmlFor={`${id}-${secret}`} className="w-40 truncate font-mono text-[12px] text-ink-2">
            {secret}
          </label>
          <input
            id={`${id}-${secret}`}
            type="password"
            autoComplete="off"
            autoFocus={index === 0}
            value={values[secret] ?? ""}
            className={`${FIELD} flex-1`}
            onChange={(event) => setValues({ ...values, [secret]: event.target.value })}
          />
        </div>
      ))}
      <div className="flex gap-2">
        <Button type="submit" variant={lead(complete)} disabled={!complete}>
          Add {entry.title}
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A connector that arrived without its keys, for example from a saved file, asks for them here. */
export function MissingKeys({ agentId, name, missing }: { agentId: string; name: string; missing: string[] }) {
  const [values, setValues] = useState<Record<string, string>>({});
  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void store.setConnectorKeys(agentId, name, values);
      }}
    >
      {missing.map((key) => (
        <div key={key} className="flex items-center gap-2">
          <label htmlFor={`key-${name}-${key}`} className="w-40 truncate font-mono text-[12px] text-ink-2">
            {key}
          </label>
          <input
            id={`key-${name}-${key}`}
            type="password"
            autoComplete="off"
            value={values[key] ?? ""}
            className={`${FIELD} flex-1`}
            onChange={(event) => setValues({ ...values, [key]: event.target.value })}
          />
        </div>
      ))}
      <Button
        type="submit"
        variant={lead(!missing.some((key) => !values[key]))}
        disabled={missing.some((key) => !values[key])}
      >
        Save
      </Button>
    </form>
  );
}

export function Skills({
  agent,
  library,
  catalog,
  onBrowse,
}: {
  agent: Holder;
  library: SkillInfo[];
  /** The ready-made skills that ship with Catervas. */
  catalog: SkillCatalogEntry[];
  /** Opens the agent's Skills tab. Without it, the library opens here, as on a workspace's page. */
  onBrowse?: () => void;
}) {
  const [browsing, setBrowsing] = useState(false);
  const inherited = (agent.inheritedSkills ?? []).filter((name) => !agent.skills.includes(name));
  return (
    <div className="space-y-3">
      {agent.skills.length > 0 && (
        <ul className="divide-y divide-line">
          {agent.skills.map((name) => (
            <li key={name} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1 text-[13px] font-medium">{name}</span>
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
              <span className="font-medium">{name}</span>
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
        aria-expanded={onBrowse ? undefined : browsing}
        onClick={() => (onBrowse ? onBrowse() : setBrowsing(!browsing))}
      >
        {onBrowse || !browsing ? "Open the skill library" : "Close the skill library"}
      </Button>
      {!onBrowse && browsing && <SkillLibrary holder={agent} shelf={library} catalog={catalog} />}
    </div>
  );
}

/**
 * The harness's own instructions and settings for this agent, as text that can
 * be changed here, so that there is never a file to go and find.
 */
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
  cloud,
}: {
  agent: AgentView;
  files: HarnessFileView[];
  onSaved: (files: HarnessFileView[]) => void;
  cloud: boolean;
}) {
  const harness = useCatervas().harnesses.find((each) => each.id === agent.harness.id);
  // Only a program that reads a folder of extra instructions is offered added files; in the cloud the agent's
  // computer keeps only its instructions file for now.
  const canAdd = !cloud && harness?.extraFiles === true;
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
      {/* A limit a person cannot guess is said in one line. Elsewhere the one file above is all there is. */}
      {!canAdd && cloud && <p className="text-[12px] text-ink-3">More files, such as RULES.md, work only for an agent on your own computer.</p>}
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
function useFileSave(agent: AgentView, file: HarnessFileView, onSaved: (files: HarnessFileView[]) => void) {
  // Unsaved writing lives outside the panel (drafts.ts), so it outlasts a change of section or a closed panel.
  const key = draftKey(agent.id, `file:${file.id}`);
  const [draft, setDraftState] = useState<string | null>(() => readDraft(key));
  const setDraft = (next: string | null) => {
    keepDraft(key, next === null || next === (file.content ?? "") ? null : next);
    setDraftState(next);
  };
  const [saved, setSaved] = useState(false);
  const text = draft ?? file.content ?? "";
  const changed = draft !== null && draft !== (file.content ?? "");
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
      const next = await store.saveHarnessFile(agent.id, encodeURIComponent(file.id), override ?? draft ?? "");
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
  const editing = useFileSave(agent, file, onSaved);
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
 * A settings file written in TOML or YAML, such as Codex's config.toml or
 * Hermes's config.yaml: a plain box in a fixed-width typeface, with no preview,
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
      <select
        id={id}
        value={value === undefined ? "" : value === true ? "on" : "off"}
        className={FIELD}
        onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.value === "on")}
      >
        <option value="">Program default</option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    );
  }
  if (field.kind === "choice") {
    const chosen = typeof value === "string" ? value : "";
    const choices = field.choices ?? [];
    return (
      <select id={id} value={chosen} className={FIELD} onChange={(event) => onChange(event.target.value || undefined)}>
        <option value="">Program default</option>
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
        {chosen !== "" && !choices.some((choice) => choice.value === chosen) && <option value={chosen}>{chosen}</option>}
      </select>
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
        <select
          id="limit-memory"
          value={memory}
          className={`${FIELD} mt-1 w-72 max-w-full`}
          onChange={(event) =>
            void store.update(agent.id, { limits: { memory: event.target.value || null } })
          }
        >
          {withCurrent(MEMORY_CHOICES, memory, memory).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="limit-processors" className="block text-[13px] font-medium">
          Most processor time it may use
        </label>
        <select
          id="limit-processors"
          value={processors}
          className={`${FIELD} mt-1 w-72 max-w-full`}
          onChange={(event) =>
            void store.update(agent.id, {
              limits: { cpus: event.target.value === "" ? null : Number(event.target.value) },
            })
          }
        >
          {withCurrent(PROCESSOR_CHOICES, processors, `${processors} processors`).map(
            ([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ),
          )}
        </select>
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

/**
 * One card of settings: a symbol, a title, at most one short line, and the
 * controls. A longer explanation waits behind the ⓘ beside the title.
 */
/** The symbols beside the rows of Details that name a thing with a symbol of its own, as everywhere else. */
const DETAIL_SYMBOLS: Record<string, React.ReactNode> = {
  GitHub: <GitHubMark size={14} />,
  Connectors: <ConnectorsSymbol size={15} />,
  Skills: <SkillsSymbol size={15} />,
};

/**
 * What there is to know about an agent at a glance: the facts that lists and
 * headers leave out, so that they show only names and states.
 */
function Details({ agent }: { agent: AgentView }) {
  const { harnesses } = useCatervas();
  const harness = harnesses.find((each) => each.id === agent.harness.id);
  const account = agent.account.saved
    ? agent.account.saved.label
    : agent.account.hasKey
      ? "Its own key"
      : "The agent program's own sign-in";
  const own = agent.connectors.filter((connector) => !connector.inherited);
  const shared = agent.connectors.filter((connector) => connector.inherited);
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
    ["Agent program", harness ? `${harness.name}${harness.version ? ` ${harness.version}` : ""}` : agent.harness.id],
    ["Runs", agent.runtime.type === "local" ? "On this computer" : "In a container"],
    ["Model account", account],
    ["GitHub", agent.github ? `${agent.github.login}${agent.githubInherited ? ", from the workspace" : ""}` : "Not connected"],
    [
      "Connectors",
      agent.connectors.length === 0
        ? "None"
        : [
            own.map((connector) => connector.name).join(", "),
            shared.length > 0 ? `${shared.map((connector) => connector.name).join(", ")} (from the workspace)` : "",
          ]
            .filter(Boolean)
            .join("; "),
    ],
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
    [
      "Project folder",
      // A long path breaks only after a slash, never inside a name.
      <span key="folder" className="font-mono text-[12px]" title={agent.workspacePath}>
        {agent.workspacePath.split("/").map((part, index) => (
          <span key={index}>
            {index > 0 && "/"}
            {index > 0 && <wbr />}
            {part}
          </span>
        ))}
      </span>,
    ],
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
        className="inline-flex size-5 items-center justify-center rounded-md text-ink-3 hover:text-ink focus-visible:text-ink"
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

  if (status.state === "pairing") {
    return (
      <div className="space-y-3 text-[13px]">
        <p>
          Connected to <span className="font-medium">{status.teamName}</span>. One step left: in Slack, open a direct
          message with <span className="font-medium">@{status.botName}</span> and send it this code.
        </p>
        <p className="font-mono text-[28px] leading-none font-medium tracking-[0.2em]" aria-label={`Pairing code ${status.pairingCode?.split("").join(" ")}`}>
          {status.pairingCode}
        </p>
        <p className="text-[12px] text-ink-3">
          The first person to send it becomes the only one this agent listens to in Slack. This screen notices by itself.
        </p>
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
