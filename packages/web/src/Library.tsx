import { Chooser } from "./Chooser";
import { ConnectorsSymbol, SkillsSymbol } from "./placeSymbols";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { ConnectorConfig } from "@catervas/core";
import type {
  AgentView,
  CatalogEntry,
  GroupView,
  LibraryConnector,
  SkillCatalogEntry,
  SkillInfo,
} from "@catervas/daemon";
import { ServiceLogo } from "./Catalog";
import { AgentMark, Directory, EcosystemsSection, ItemDialog, ListRow, Modal, Shelf } from "./Directory";
import { directoryItems, ofKind } from "./directoryLogic";
import { FloatingMenu, MenuItem, anchorBelow } from "./Menu";
import { store } from "./store";
import { Button, ConfirmButton, FIELD, PageHeader } from "./ui";

function words(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean);
}

/** An agent or a group, as someone a connector or a skill can be given to. */
interface Target {
  workspace?: boolean;
  id: string;
  name: string;
}

/**
 * Asks which agent a connector or a skill is for, and for a connector that
 * needs a key, for the key. Nothing is given to anyone until this is answered.
 */
function GiveTo({
  what,
  targets,
  keys = [],
  note,
  signsIn = false,
  onGive,
  onCancel,
}: {
  /** The name of the thing being given, for the labels. */
  what: string;
  /** The agents and groups that do not have it yet. */
  targets: Target[];
  /** Names of the keys it needs, if any. */
  keys?: string[];
  /** What the key is, when there is something to say. */
  note?: string;
  /** True when giving it opens the service's sign-in page. */
  signsIn?: boolean;
  onGive: (targetId: string, values: Record<string, string>) => Promise<boolean | void>;
  onCancel: () => void;
}) {
  const [target, setTarget] = useState(targets.length === 1 ? targets[0]!.id : "");
  const [values, setValues] = useState<Record<string, string>>({});
  const id = useId();
  if (targets.length === 0) {
    return (
      <p className="text-[12px] text-ink-2">
        There is no agent to give this to. Every agent and workspace already has it, or no agent has been
        made yet.
      </p>
    );
  }
  const ready = targets.some((each) => each.id === target) && !keys.some((key) => !values[key]);
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        void onGive(target, values).then((done) => {
          if (done !== false) onCancel();
        });
      }}
    >
      <label htmlFor={`${id}-target`} className="block text-[12px] font-medium">
        Which agent is {what} for?
      </label>
      <Chooser
        look="field"
        label={`Which agent is ${what} for?`}
        placeholder="Choose an agent…"
        id={`${id}-target`}
        value={target}
        className="w-full"
        onChange={setTarget}
        choices={targets.map((each) => ({ value: each.id, name: each.name, agent: each.workspace ? undefined : each }))}
      />
      {keys.length > 0 && note && <p className="text-[12px] text-ink-2">{note}</p>}
      {keys.map((key) => (
        <div key={key} className="flex items-center gap-2">
          <label htmlFor={`${id}-${key}`} className="w-40 truncate font-mono text-[12px] text-ink-2">
            {key}
          </label>
          <input
            id={`${id}-${key}`}
            type="password"
            autoComplete="off"
            value={values[key] ?? ""}
            className={`${FIELD} flex-1`}
            onChange={(event) => setValues({ ...values, [key]: event.target.value })}
          />
        </div>
      ))}
      {signsIn && (
        <p className="text-[12px] text-ink-2">
          The service's sign-in page opens next. The sign-in is kept for this agent alone.
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" variant={ready ? "primary" : "plain"} disabled={!ready}>
          {signsIn ? "Connect" : "Give"}
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** One thing on the shelf, as the page lists it. */
interface ShelfEntry {
  key: string;
  kind: "connector" | "skill";
  name: string;
  title: string;
  description: string;
  /** For a skill that came from an agent: that agent. */
  by?: SkillInfo["by"];
  /** For a skill: true when it is one that ships with Catervas. */
  readyMade?: boolean;
  /** For a connector: its address or command, and how an agent gets in. */
  connector?: LibraryConnector;
}

/**
 * The Library: every connector and skill, laid out as Claude's directory of plugins is. At the top are a search
 * box, a switch for connectors or skills, and Add, for a connector by its address or a skill written here. Then
 * come what is on this Catervas's shelf, the ecosystems, and the directory's rows and categories. Where this
 * Catervas has no shelf, the shelf and Add are left out.
 */
export function Library({
  workspaceTargets,
  agents,
  groups,
  connectors,
  catalog,
  skills,
  skillCatalog,
  onBack,
  alwaysBack = false,
  shelf = true,
}: {
  /** Ready-made skills that ship with Catervas. */
  skillCatalog: SkillCatalogEntry[];
  /** Well-known services that can be added without typing an address. */
  catalog: CatalogEntry[];
  connectors: LibraryConnector[];
  skills: SkillInfo[];
  /** Those a connector or a skill can be given to. */
  workspaceTargets: ReadonlySet<string>;
  agents: AgentView[];
  groups: GroupView[];
  onBack: () => void;
  /** Show the way back on wide screens too, for when there is no left column. */
  alwaysBack?: boolean;
  /** Whether this Catervas has a shelf. Without one, the shelf and Add are left out. */
  shelf?: boolean;
}) {
  const [adding, setAdding] = useState<"connector" | "skill" | null>(null);
  const [managing, setManaging] = useState<string | null>(null);
  const [allYours, setAllYours] = useState(false);
  const everyone: (Target & { connectors: string[]; skills: string[] })[] = [
    ...agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      // What an agent has from its group is the group's, not its own.
      connectors: agent.connectors.filter((own) => !own.inherited).map((own) => own.name),
      skills: agent.skills,
    })),
    ...groups.map((group) => ({
      id: group.id,
      name: `${group.name} (workspace)`,
      workspace: true,
      connectors: group.connectors.map((own) => own.name),
      skills: group.skills,
    })),
  ];
  const recipients = everyone.filter((one) => workspaceTargets.has(one.id));
  const holders = (entry: ShelfEntry) =>
    recipients.filter((one) => (entry.kind === "connector" ? one.connectors : one.skills).includes(entry.name));

  const yours: ShelfEntry[] = shelf
    ? [
        ...connectors.map((connector) => ({
          key: `connector:${connector.id}`,
          kind: "connector" as const,
          name: connector.config.name,
          title: catalog.find((entry) => entry.name === connector.config.name)?.title ?? connector.config.name,
          description:
            connector.config.kind === "http" ? connector.config.url : [connector.config.command, ...connector.config.args].join(" "),
          connector,
        })),
        ...skills.map((skill) => ({
          key: `skill:${skill.name}`,
          kind: "skill" as const,
          name: skill.name,
          title: skillCatalog.find((entry) => entry.name === skill.name)?.title ?? skill.name,
          readyMade: skillCatalog.some((entry) => entry.name === skill.name),
          description: skill.description,
          by: skill.by,
        })),
      ]
    : [];
  const managed = yours.find((entry) => entry.key === managing);
  // A skill opens on the same card as in every other list, read from the shelf.
  const managedSkill = managed && !managed.connector ? directoryItems({ catalog: [], skillCatalog, skills }).find((item) => item.name === managed.name) : undefined;

  return (
    <main className="fade-in min-h-0 flex-1 overflow-y-auto">
      {/* The thin header of the redesign of 16 December 2026, as every other screen has. */}
      <PageHeader title="Catervas Skills & Connectors" onBack={onBack} alwaysBack={alwaysBack} />
      <div className={`w-full max-w-[1120px] px-4 pt-6 pb-12 md:px-10 md:pt-8 mx-auto`}>
        <Directory
          headingLevel={1}
          title="Catervas Skills & Connectors"
          intro={
            agents.length === 0
              ? "Make an agent to give these to. Each agent gets its own copy and sign-in."
              : "A connector lets an agent use a service as you. A skill is instructions it reads when needed."
          }
          actions={shelf ? <AddMenu onAdd={setAdding} /> : undefined}
          lead={(kind) => {
            const mine = ofKind(yours, kind);
            return (
              <>
                {mine.length > 0 && (
                  <Shelf
                    title="Yours"
                    note="Not used until you give it to an agent."
                    onShowAll={!allYours && mine.length > YOURS_SHOWN ? () => setAllYours(true) : undefined}
                  >
                    <ul className="-mx-2 [&>li:last-child_.rule]:border-transparent">
                      {(allYours ? mine : mine.slice(0, YOURS_SHOWN)).map((entry) => {
                        const given = holders(entry);
                        const maker = entry.by && agents.find((agent) => agent.id === entry.by!.id);
                        return (
                          <ListRow
                            key={entry.key}
                            mark={entry.connector ? <ServiceLogo name={entry.name} size={36} /> : maker ? <AgentMark agent={maker} /> : <SkillMark />}
                            title={entry.title}
                            description={entry.description}
                            meta={[
                              entry.kind === "connector" ? "Connector" : "Skill",
                              entry.connector ? needsOf(entry.connector) : entry.by ? `Made by ${entry.by.name}` : entry.readyMade ? "Ready-made" : "Written here",
                              given.length === 0 ? (entry.by ? "Not given to another agent yet" : "Not given to an agent here yet") : `Given to ${given.map((one) => one.name).join(", ")}`,
                            ]}
                            onOpen={() => setManaging(entry.key)}
                            end={
                              <Button
                                variant="quiet"
                                iconOnly
                                aria-label={`Give or remove ${entry.title}`}
                                onClick={() => setManaging(entry.key)}
                              >
                                <MoreHorizontal size={16} aria-hidden />
                              </Button>
                            }
                          />
                        );
                      })}
                    </ul>
                    {!allYours && mine.length > YOURS_SHOWN && (
                      <p className="pl-[52px] pt-2 text-[13px] text-ink-3">
                        {mine
                          .slice(YOURS_SHOWN, YOURS_SHOWN + 3)
                          .map((entry) => entry.title)
                          .join(", ")}
                        {mine.length > YOURS_SHOWN + 3 ? ` and ${mine.length - YOURS_SHOWN - 3} more` : ""}
                      </p>
                    )}
                  </Shelf>
                )}
                {kind === "all" && <EcosystemsSection />}
              </>
            );
          }}
          footer={
            shelf ? (
              <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface px-6 py-5">
                <div className="min-w-0 flex-1">
                  <h3 className="text-[15px] font-semibold">Not in this list?</h3>
                  <p className="text-[13px] text-ink-2">
                    Add an MCP server or write your own skill.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button onClick={() => setAdding("connector")}>Add a connector</Button>
                  <Button variant="primary" onClick={() => setAdding("skill")}>
                    Write a skill
                  </Button>
                </div>
              </section>
            ) : undefined
          }
        />
      </div>
      {adding && (
        <Modal label={adding === "connector" ? "Add a connector" : "Write a skill"} onClose={() => setAdding(null)}>
          <h2 className="pr-8 text-[16px] font-semibold">{adding === "connector" ? "Add a connector" : "Write a skill"}</h2>
          <p className="mt-1 pr-8 text-[13px] text-ink-2">
            {adding === "connector"
              ? "Any MCP server, by its address or its start command."
              : "Instructions an agent reads when a task needs them."}
          </p>
          <div className="mt-4">
            {adding === "connector" ? <NewConnector onClose={() => setAdding(null)} /> : <NewSkill onClose={() => setAdding(null)} />}
          </div>
        </Modal>
      )}
      {managedSkill && (
        <ItemDialog
          key={managedSkill.name}
          item={managedSkill}
          foot={
              <ConfirmButton
                dense
                aria-label={`Remove ${managedSkill.title}`}
                question="Agents that have it keep their copy."
                confirmLabel="Remove"
                onConfirm={() => {
                  setManaging(null);
                  void store.removeSkill(managedSkill.name);
                }}
              >
                Remove from Catervas
              </ConfirmButton>
          }
          onClose={() => setManaging(null)}
        />
      )}
      {managed?.connector && (
        <Modal label={managed.title} onClose={() => setManaging(null)}>
          <div className="flex items-center gap-3 pr-8">
            <ServiceLogo name={managed.name} size={44} />
            <div className="min-w-0">
              <p className="text-[12px] text-ink-3">Connector on this Catervas</p>
              <h2 className="truncate text-[16px] font-semibold">{managed.title}</h2>
            </div>
          </div>
          <p className="mt-3 font-mono text-[12px] break-all text-ink-2">{managed.description}</p>
          <ul className="mt-2 space-y-1 text-[12px] text-ink-2">
            <li>{needsOf(managed.connector)}.</li>
            <li>
              {holders(managed).length === 0
                ? "No agent here has this yet."
                : `Given to ${holders(managed)
                    .map((one) => one.name)
                    .join(", ")}.`}
            </li>
          </ul>
          <div className="mt-4 border-t border-line pt-4">
            <GiveTo
              what={managed.title}
              targets={recipients.filter((one) => !holders(managed).includes(one))}
              keys={managed.connector.config.secrets}
              note={catalog.find((entry) => entry.name === managed.name)?.note}
              signsIn={managed.connector.config.kind === "http" && managed.connector.config.signIn}
              onGive={(target, values) => store.giveConnector(target, managed.connector!, values)}
              onCancel={() => setManaging(null)}
            />
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-[12px] text-ink-3">Removing it takes it off this Catervas's shelf.</p>
            <ConfirmButton
              dense
              aria-label={`Remove ${managed.title}`}
              confirmLabel={`Remove ${managed.title}`}
              onConfirm={() => {
                setManaging(null);
                void store.removeConnector(managed.connector!.id);
              }}
            >
              Remove
            </ConfirmButton>
          </div>
        </Modal>
      )}
    </main>
  );
}

/** How many of the shelf's entries show before its "Show all". */
const YOURS_SHOWN = 4;

/** How an agent gets into a connector on the shelf, in a few words. */
function needsOf(connector: LibraryConnector): string {
  const config = connector.config;
  if (config.kind === "http" && config.signIn) return "Signs in with the browser";
  if (config.secrets.length === 1) return "Needs a key";
  if (config.secrets.length > 1) return `Needs ${config.secrets.length} keys`;
  return "Needs no sign-in";
}

/** The mark of a skill written here. */
function SkillMark({ size = 36 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-sunken text-ink-2"
      style={{ width: size, height: size }}
    >
      <SkillsSymbol size={size * 0.6} />
    </span>
  );
}

/** The Add button beside the search box, with a menu for a connector or a skill. */
function AddMenu({ onAdd }: { onAdd: (what: "connector" | "skill") => void }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) opener.current?.focus();
  };
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="press inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-4 text-[13px] font-medium text-primary-ink transition-colors hover:bg-primary-hover"
      >
        Add
        <ChevronDown size={15} aria-hidden />
      </button>
      {open && (
        <FloatingMenu at={anchorBelow(opener.current, 240)} width={240} label="Add" opener={opener} onClose={close}>
          <MenuItem icon={<ConnectorsSymbol size={16} />} onSelect={() => (setOpen(false), onAdd("connector"))}>
            A connector by its address
          </MenuItem>
          <MenuItem icon={<SkillsSymbol size={16} />} onSelect={() => (setOpen(false), onAdd("skill"))}>
            A skill you write
          </MenuItem>
        </FloatingMenu>
      )}
    </>
  );
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-medium">
        {label}
      </label>
      {hint && <p className="text-[12px] text-ink-2">{hint}</p>}
      <div className="mt-1">{children}</div>
    </div>
  );
}

function NewConnector({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<"http" | "stdio">("http");
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [secrets, setSecrets] = useState("");
  const [signIn, setSignIn] = useState(true);

  const close = onClose;

  async function submit() {
    const [command = "", ...args] = words(target);
    const config: ConnectorConfig =
      kind === "http"
        ? {
            kind,
            name,
            url: target.trim(),
            headers: {},
            secrets: signIn ? [] : words(secrets),
            signIn,
          }
        : { kind, name, command, args, env: {}, secrets: words(secrets) };
    if (await store.addConnector(config)) close();
  }

  return (
    <form
      className="space-y-4"
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset className="flex gap-4 text-[13px]">
        <legend className="sr-only">Kind of connector</legend>
        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="radio"
            checked={kind === "http"}
            onChange={() => setKind("http")}
          />
          A service on the internet
        </label>
        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="radio"
            checked={kind === "stdio"}
            onChange={() => setKind("stdio")}
          />
          A program on this machine
        </label>
      </fieldset>
      <Field
        id="connector-name"
        label="Name"
        hint="Lowercase letters, digits and dashes."
      >
        <input
          id="connector-name"
          value={name}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="notion"
          className={FIELD}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field
        id="connector-target"
        label={kind === "http" ? "Address" : "Command"}
        hint={
          kind === "http"
            ? "The address the service gives for its MCP server."
            : "The command that starts the program, with its arguments."
        }
      >
        <input
          id="connector-target"
          value={target}
          required
          type={kind === "http" ? "url" : "text"}
          // Only a web address reaches an MCP server; the browser turns away javascript:, ftp: and file: ones.
          pattern={kind === "http" ? "https?://.+" : undefined}
          title={kind === "http" ? "An address that starts with http:// or https://" : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={
            kind === "http"
              ? "https://mcp.example.com/mcp"
              : "npx -y some-mcp-server"
          }
          className={`${FIELD} font-mono text-[12px]`}
          onChange={(event) => setTarget(event.target.value)}
        />
      </Field>
      {kind === "http" && (
        <label className="flex cursor-pointer items-start gap-2.5 text-[13px]">
          <input
            type="checkbox"
            className="mt-1 "
            checked={signIn}
            onChange={(event) => setSignIn(event.target.checked)}
          />
          <span>
            <span className="block font-medium">Sign in with the browser</span>
            <span className="block text-ink-2">
              Each agent signs in on the service's own page. No key is needed.
            </span>
          </span>
        </label>
      )}
      {(kind === "stdio" || !signIn) && (
        <Field
          id="connector-secrets"
          label="Keys it needs"
          hint={
            kind === "http"
              ? "Names of the headers that carry a key, such as Authorization. The key itself is entered per agent, never here."
              : "Names of the settings that carry a key, such as API_KEY. The key itself is entered per agent, never here."
          }
        >
          <input
            id="connector-secrets"
            value={secrets}
            autoComplete="off"
            spellCheck={false}
            placeholder={kind === "http" ? "Authorization" : "API_KEY"}
            className={`${FIELD} font-mono text-[12px]`}
            onChange={(event) => setSecrets(event.target.value)}
          />
        </Field>
      )}
      <div className="flex gap-2">
        <Button variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary">
          Add connector
        </Button>
      </div>
    </form>
  );
}

function NewSkill({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");

  const close = onClose;

  async function submit() {
    if (await store.addSkill({ name, description, body })) close();
  }

  // A box of spaces passes the browser's "required", so the trimmed text is what counts.
  const ready = name.trim() !== "" && description.trim() !== "" && body.trim() !== "";

  return (
    <form
      className="space-y-4"
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field
        id="skill-name"
        label="Name"
        hint="Lowercase letters, digits and dashes."
      >
        <input
          id="skill-name"
          value={name}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="code-review"
          className={FIELD}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field
        id="skill-description"
        label="When to use it"
        hint="One sentence. The agent reads this to decide whether the skill applies."
      >
        <input
          id="skill-description"
          value={description}
          required
          className={FIELD}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <Field id="skill-body" label="Instructions">
        <textarea
          id="skill-body"
          value={body}
          required
          rows={8}
          className={`${FIELD} font-mono text-[12px]`}
          onChange={(event) => setBody(event.target.value)}
        />
      </Field>
      <div className="flex gap-2">
        <Button variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!ready}>
          Add skill
        </Button>
      </div>
    </form>
  );
}
