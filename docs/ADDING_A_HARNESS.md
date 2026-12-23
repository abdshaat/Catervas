# Adding a harness

A harness is the program that wraps an AI model and gives it tools, such as Claude Code or Codex. Catervas can run any harness that meets two conditions:

- It speaks the Agent Client Protocol (ACP), which is the common language Catervas uses to send a message to a harness and read its reply. Some harnesses speak it themselves; others have a small helper package that speaks it for them.
- It can be told, through a variable in its environment, to keep its settings and state in a folder of Catervas's choosing. This is what lets two agents on the same harness share nothing.

Catervas comes with two harnesses, Claude Code and Codex, and supports only these. This page is for a person who wants to try another one, or to add one to Catervas later.

A harness that meets the two conditions needs no code. It needs one file that describes it, called a manifest.

## Where the file goes

Put a file ending in `.json` in the `manifests` folder inside Catervas's own folder, which is `~/.catervas/manifests` unless you moved it. Catervas reads the folder when it starts. A file it cannot read is skipped, and the reason is written to Catervas's log, `~/.catervas/logs/daemon.log`. The harness is then absent from the list that `scripts/catervas.sh doctor` prints.

The harnesses that come with Catervas are described the same way, in `packages/adapters/src/builtin.ts`. To add one for everybody, add its description there.

## A complete example

This describes an imaginary harness whose program is called `sample`, which speaks ACP when started as `sample acp`, and which keeps everything under the folder named by `SAMPLE_HOME`.

```json
{
  "id": "sample",
  "displayName": "Sample Agent",
  "binaries": ["sample"],
  "versionArgs": ["--version"],
  "launch": { "kind": "binary", "args": ["acp"] },
  "env": { "SAMPLE_HOME": "{{profile}}/.sample" },
  "directories": ["{{profile}}/.sample"],
  "skillsDir": "{{profile}}/.sample/skills",
  "files": [
    {
      "path": "{{profile}}/.sample/INSTRUCTIONS.md",
      "label": "Instructions",
      "description": "What this agent is told at the start of every conversation."
    },
    {
      "path": "{{profile}}/.sample/settings.json",
      "label": "Settings",
      "description": "Sample's own settings file for this agent.",
      "format": "json"
    }
  ],
  "keyEnv": "SAMPLE_API_KEY",
  "keyEnvFor": [{ "prefix": "sample-login-", "env": "SAMPLE_LOGIN_TOKEN" }],
  "keyHelp": "Paste an API key from your Sample account page.",
  "askMode": { "option": "mode", "value": "ask" },
  "briefing": "instructions",
  "docker": {
    "install": ["npm install -g sample-agent@{{version}}"],
    "bin": "/usr/local/bin/sample"
  },
  "context": {
    "source": "{{home}}/.sample",
    "sourceEnv": "SAMPLE_HOME",
    "target": "{{profile}}/.sample",
    "copy": [
      { "path": "INSTRUCTIONS.md", "label": "instructions" },
      { "path": "skills", "label": "skill" }
    ],
    "mcp": { "file": "{{home}}/.sample/mcp.json", "key": "mcpServers" }
  }
}
```

Only `id`, `displayName`, `binaries` and `launch` are required. Everything else adds a feature and can be left out.

## What each part means

| Part | Meaning |
|---|---|
| `id` | A short name for Catervas's own use: lower-case letters, digits and dashes. |
| `displayName` | The name people see in the dashboard. |
| `binaries` | The program names to look for on the machine. Catervas offers the harness only when it finds one of them. |
| `versionArgs` | What to pass to the program to make it print its version. `["--version"]` when left out. |
| `launch` | How to start a conversation partner that speaks ACP. See the next section. |
| `env` | Variables given to the harness. This is where the harness is told to keep its settings and state inside the agent's own folder. |
| `directories` | Folders to create before the harness starts, for harnesses that do not create their own. |
| `skillsDir` | Where the harness looks for skills. Catervas copies an agent's skills there. A skill that the agent puts there itself shows in its **Skills** tab. |
| `moreSkillsDirs` | Other folders where the harness looks for skills, as a list. Catervas puts nothing there. It only shows the agent's own skills from them. |
| `extraFilesDir` | A folder where the harness reads every Markdown file as more instructions, such as Claude Code's `{{profile}}/.claude/rules`. People add files there, such as `RULES.md`, from the agent's Customize tab. Leave it out when the harness reads only its one instructions file. |
| `signedInArgs` | Arguments that make the harness say whether the person is signed in to it, such as `["login", "status"]`, with exit code 0 for yes. The start page then offers that harness first. Catervas reads only the exit code. |
| `files` | The harness's own instructions and settings files. The agent's Settings show each one as text that can be changed, so nobody has to go and find a file. Give `"format": "json"` for a JSON file, and Catervas refuses to save text the harness could not read. Each file must be inside `{{profile}}`. |
| `keyEnv` | The variable through which the harness accepts a key, for people who use one. With it, the agent's Settings offer a field for a key. |
| `keyEnvFor` | For a harness that takes more than one kind of key in different variables, such as a pay-as-you-go key and a long-lived sign-in. Each entry gives how such a key begins and the variable it belongs in. A key that matches none goes in `keyEnv`. |
| `keyHelp` | One sentence telling a person where to get a key. It is shown beside the field. |
| `askMode` | For a harness that decides by itself what is safe to do unless told otherwise: the name of its own option that controls this, and the choice that makes it ask first. Catervas sets it for every agent whose approvals are not "Allow everything", so that "Ask every time" really asks. A person who picks the harness's mode themselves in the agent's Settings keeps their choice. |
| `effort` | The effort levels a job's run can be given, from least to most, each with its value and its plain name, such as `[{ "value": "low", "label": "Low" }, { "value": "high", "label": "High" }]`. The harness must offer the same values in its own option of the kind "thought_level" when a conversation opens; Catervas sets it for each conversation a job's run opens, and the Jobs screen offers these levels. Leave it out when the harness has no effort to choose: its jobs then run as the agent is set. |
| `briefing` | How Catervas tells the harness's agents that they run under Catervas, with a note it writes at every start (their name, folders, ports, workspace and accounts). `"session"` sends the note as a system prompt each time a conversation opens or is picked up again; use it only when the harness says in its opening handshake that it accepts one (the Agent Client Protocol's `sessionCapabilities.systemPrompt`). `"instructions"`, the default, puts the note at the top of the harness's instructions file, between two marker lines, in place of the note from the last start. |
| `docker` | What a container needs in order to run the harness: the commands that install it, and where the program then is. Without it, agents on this harness can only run directly on the machine. |
| `context` | Where a person's own setup of this harness lives, so that Catervas can offer to bring it into a new agent. See below. |
| `unsupported` | A sentence explaining why the harness cannot be used yet. With it, the harness is listed but agents cannot be created on it. |
| `install` | How to install the harness on this machine when Catervas does not find it: `{ "command": "...", "docs": "https://..." }`. The command is one fixed shell command, as the harness's makers publish it, and `docs` is their page about it. The first-run screen shows the command and runs it only when the person confirms; the dashboard never sends a command of its own. Leave it out and the screen links to nothing and offers no button. | Instead of `command`, `install` can give `download`: one program file in an archive the makers publish for each kind of computer, as `{ "download": { "binary": "sample", "assets": { "linux-x64": { "url": "https://...tar.gz", "sha256": "..." } } }, "docs": "https://..." }`. The keys of `assets` are Node's platform and processor names, such as `linux-x64` or `darwin-arm64`. Catervas writes the command for this computer: it downloads the archive, checks its SHA-256 before it unpacks anything, and puts the program in `~/.local/bin`. A computer with no archive gets no install button. |
| `keyExtraEnv` | Variables set beside a key, such as one that says which service the key is for. |
| `modelKinds` | The kinds of an agent's Model center that the harness can use: `anthropic`, `openai`, `google`, `xai`, `claude` (a Claude subscription token) and `chatgpt` (a ChatGPT plan). Each kind gives the variable its key goes in, `env`, with `extraEnv` and `helpers` as in `keyEnvFor`; or `signIn`, the id of a sign-in in `signIns` whose file the harness keeps itself. An agent on this harness with no key of its own uses the first ready key of the order that it can take. A kind can also give `models`, the models the chat's Model list offers for it (`value` and `name`, the first being the one it starts on), `notWith`, kinds whose keys must not be at hand while it is in use, and `proxy`, which sends the kind's calls through Catervas so that the agent holds only a stand-in key: `hostEnv` (the variable with the address the program calls), `upstream` (the maker's address), `auth` (`x-api-key`, `bearer` or `x-goog-api-key`) and `keyStart` (how the stand-in begins). |
| `modelEnv` | The variable that names the model the harness starts on. With it, the chat's Model list shows every model of the Model center, and the chosen one is put in this variable at the start. |
| `reopenOptions` | For a harness that keeps the service in each conversation: the options a conversation picked up again is moved with, each with the start variable that holds its new value, such as `{ "provider": "SAMPLE_SERVICE", "model": "SAMPLE_MODEL" }`. Catervas then also gives the other kinds' keys at start, so that the harness can pick up a conversation begun on another service. |
| `fallbackEnv` | Start variables set when the Model center has a next key to move to at a limit, such as one that makes it report a limit at once instead of waiting for it to end. |
| `claudeAccount` | `true` only for Claude Code itself, whose own commands sign in to a person's Claude account and name its connectors. Its agents on this computer then have the tab Claude Connectors. |
| `chatgptAccount` | Only for Codex itself, which can use the connectors and plugins of a person's ChatGPT account. `program` names the start variable that holds the program to run. Its agents on this computer then have the tab ChatGPT Connectors. |
| `signIns` | Ways to sign in that Catervas offers itself, in place of the ones the harness lists. Each has an `id`, a `name` for the button and a `description`. With `"via": "openrouter"`, Catervas runs OpenRouter's own sign-in (no app registration is needed) and saves the key it gives as an account, which goes in through `keyEnv`. With `"via": "harness"`, Catervas sends the harness `request` (its method and parameters), and the harness runs the sign-in. The harness opens the sign-in page through the program in the `BROWSER` variable, which Catervas sets so that the page reaches the dashboard. Only a page on `pageOrigin` is shown. `signedInFile`, inside `{{profile}}`, exists while the harness is signed in this way, and `env` is then set at start when no key is given. `port` names a fixed port that the sign-in waits on, so that only one runs at a time. Such a sign-in is offered only to an agent on the person's own computer. |
| `hideOptions` | The harness's own options that the dashboard does not show, by their id. |

## The two ways to start a harness

When the harness speaks ACP itself, use the `binary` kind and give the arguments that put it in that mode:

```
"launch": { "kind": "binary", "args": ["acp"] }
```

When a helper package speaks ACP on the harness's behalf, use the `bridge` kind and name the package on npm and the exact version to use. Catervas fetches the helper once and keeps it in its own folder.

```
"launch": { "kind": "bridge", "package": "@agentclientprotocol/claude-agent-acp", "version": "0.116.0" }
```

A helper can need a newer copy of the harness than the one on the computer. Name the oldest version that works, and the command that updates the harness, in `needs`. Catervas then refuses to start an agent on an older copy, and tells the person which command to run. A harness that does not print its version is started without this check.

```
"needs": { "version": "2.1.328", "update": "claude update" }
```

## Messages during the work

A person can send a message into an agent's work, which the agent reads at its next pause and works on without stopping. Catervas offers this, with a **Send now** button, only for a harness that can take such a message. The manifest needs nothing for it. Catervas learns it from the harness itself: a harness that says `"_meta": { "steering": { "supported": true } }` in its answer to `initialize` gets the request `_session/steering`, with `sessionId`, `prompt` and `"_meta": { "steering": { "idleBehavior": "promptRequired" } }`. It answers `{ "outcome": "injected" }` when the message joined the turn, and `{ "outcome": "promptRequired" }` when no turn was going, and the message is then sent as an ordinary one. claude-agent-acp 0.102.0 and codex-acp 2.6.0 work this way.

The turn stays one turn: the harness answers the `session/prompt` that began it only once the steered work is over too. For any other harness, a message written during the work waits for the end of the reply.

## Places you can refer to

Text in a manifest never contains a real path. It uses these names, which Catervas replaces for each agent:

| Name | Replaced with |
|---|---|
| `{{profile}}` | The agent's own home folder. |
| `{{workspace}}` | The folder the agent works in. |
| `{{bin}}` | Where the harness's program was found on this machine. |
| `{{version}}` | In `docker.install` only: the version found on this machine, so the container gets the same one. |
| `{{home}}` | In `context` only: the real person's home folder. |

## Bringing over a person's existing setup

The `context` part lets Catervas ask "Bring over your existing setup?" when an agent is created on this harness.

- `source` is the folder that holds the person's own setup. `sourceEnv` names a variable that, when the person has set it, points to that folder instead.
- `target` is the matching folder inside the agent.
- `copy` lists the files and folders to copy, each with a word for what it is. The word is used to tell the person what was found, for example "instructions, 2 skills".
- `mcp` names a JSON file that lists the person's connectors, and the key they are listed under. Catervas turns each one into a connector of the agent and moves anything that looks like a key into its encrypted store.

The copy happens once. Afterwards the agent's setup is its own, and nothing the agent does changes the person's own setup.

## A form for the settings file

A settings file in JSON can also list its most useful settings as a form. The dashboard then shows those settings as ordinary controls, with the whole file still editable under "Advanced". The form changes only the keys it lists; every other key in the file is kept exactly as it was.

Add `form` to the file's entry. Each setting names its top-level key in the file, what to call it, an optional short line about it, and the kind of control:

```json
{
  "path": "{{profile}}/.sample/settings.json",
  "label": "Settings",
  "description": "Sample's own settings file for this agent.",
  "format": "json",
  "form": [
    { "key": "theme", "label": "Theme", "kind": "choice",
      "choices": [{ "value": "dark", "label": "Dark" }, { "value": "light", "label": "Light" }] },
    { "key": "verbose", "label": "Say more", "hint": "Longer replies.", "kind": "toggle" },
    { "key": "language", "label": "Reply language", "kind": "text" },
    { "key": "env", "label": "Environment variables", "kind": "pairs" }
  ]
}
```

| Kind | Control | Written to the file as |
|---|---|---|
| `toggle` | Harness default, On or Off | `true` or `false` |
| `choice` | Harness default or one of `choices` | the chosen `value` |
| `text` | a line of text | the text |
| `pairs` | rows of names and values | an object of names and text values |

Choosing "Harness default", or leaving text empty, removes the key from the file, so the harness's own default applies. Only list keys the harness documents, with the types it documents. Leave out anything Catervas already has its own control for, such as the model or the permission rules.

## Checking your manifest

1. Start Catervas again and run `scripts/catervas.sh doctor`. The harness should be listed as installed, with its version.
2. Create two agents on it in the dashboard and send each a message.
3. Open the Terminal tab of each agent and confirm that the harness's settings folder is inside that agent's own home folder, and that neither agent can see the other's.

If the two agents share anything, the variable in `env` is not the one the harness uses to move its state, and the manifest is not finished.
