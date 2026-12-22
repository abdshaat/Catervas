# Giving agents an AI model

Each agent needs an AI model to think with, such as Claude or GPT. Catervas provides no AI model and no account. You bring your own keys and plans, and you pay their makers directly.

Each agent has its own **Model center**, which keeps its keys and plans. An agent uses only the keys in its own Model center. Other agents of the workspace do not get them, so you choose the models of each agent apart.

## Each agent's Model center

Open the workspace, then **Settings**. The Model center is the first part. A row of tabs at its top holds one tab for each agent of the workspace. Choose an agent's tab. Everything under the tabs belongs to that agent alone: its keys, its order and what it does at a limit.

The line under the tabs names the agent's program and the kinds of key that the program can use. It also says which key the agent uses now. Kinds that the program cannot use are listed at the end, under "cannot use". Catervas refuses such a key, and says which kinds the program can use.

A Model center keeps any number of each kind:

- API keys from Anthropic, OpenAI, Google (Gemini), xAI and OpenRouter.
- Claude subscription tokens, which the command `claude setup-token` prints.
- ChatGPT plans, one for each ChatGPT account.

The **Model** section of an agent's settings says which key it uses. **Open the Model center** opens the workspace's **Settings** on that agent's tab.

To give the same key to two agents, paste it in the Model center of each.

To add a key:

1. Copy the key from the maker's site.
2. Paste it in the box **Paste any key**. Catervas shows the maker's logo.
3. Press **Save**.

Catervas reads the start of the key to find its maker. If Catervas does not know the start, it refuses the key and sends it nowhere. Only Cato can use an OpenRouter key.

Cato and Codex can use a ChatGPT plan without an API key. To add a plan to an agent:

1. If the agent is a Cato agent, start it. A Codex agent can stay stopped.
2. Open the workspace's **Settings**, and choose the agent's tab in the Model center.
3. Press **Add** beside **ChatGPT plan**.
4. Press **Open the ChatGPT sign-in page** and sign in to OpenAI.
5. If the Model center shows a device code, enter it only on the OpenAI page.
6. If the agent is a Codex agent, start or restart it when the plan appears under **ChatGPT plan**.

The plan then shows under ChatGPT plan, named after its account.

A ChatGPT sign-in must be renewed often, and OpenAI ends the old sign-in at each renewal. So Catervas keeps the plan's sign-in and renews it before it expires, and the agent gets only the current pass.

Each ChatGPT sign-in belongs to one agent. Catervas never copies a plan to a second agent, because a renewal of one copy ends the other copy. To give a plan to another Cato agent, sign in again on that agent's tab.

### Test a key or a subscription

Beside each key in the order is a **Test** button. It asks the key's maker for two things, separately: whether the key signs in, and whether the model then calls a tool the way Cato needs. A key can sign in and still fail the second, so Catervas shows both. The result stays with the key until you test it again. A kind of access that Catervas has no test for yet says so, and is never shown as working. A key is only ever sent to its own maker, and it never appears in the result.

An agent has no model key of its own. A request that gives one agent its own key, sign-in or endpoint is refused, however it is sent.

### The order, and what happens at a limit

The list **Order** says which key the agent uses. Number 1, with the yellow badge, is the main one. Each number after it is a fallback. The list can be as long as you like. Move a key with the arrows. The minus takes a key out of the order. The key stays saved, and **Not in the order** lists it. Each new key joins the end of the order.

**At a limit** says what happens when a maker refuses a reply because a key reached a limit, such as a rate limit or a used-up credit:

- **Next in order**: the agent starts again on the next key that its program can use, and sends your message again in the same conversation.
- **Stop**: the agent waits. The conversation says which key reached its limit.

A key at its limit rests until the time when the maker said that its limit resets, and five minutes more. When the maker gives no time, the key rests for one hour. Then the key counts as ready again. **Try now** ends the rest at once. The conversation says when Catervas tries the key again.

**Continue after reset** controls automatic restarts for the whole workspace. The gear beside an automatic message opens the same [workspace switches](/guide/chat-and-approvals#automatic-messages-from-catervas).

**Continue after a limit** starts on for each agent. Both switches must be on for that agent to resume. If a limit pauses a conversation, Catervas continues the work in that conversation once a suitable key is ready. With **Stop**, Catervas waits for the same key. With **Next in order**, it can use another key. Catervas must run to continue the work.

If you switch **Continue after a limit** off, Catervas cancels pending continuations. Send a message to continue a paused conversation. The switch does not change whether the agent tries the next key immediately.

When a rest ends, the agent goes back to the main key before its next message. You do not need to restart it. An agent never moves to a later key in the order before a message. Only a limit moves it there.

If every key that an agent can use rests when the agent starts, the agent starts on the key whose rest ends first. If the limit still holds, the maker refuses the reply, and the conversation says so.

### Choose a model in the chat

A Cato agent lists every model of its own Model center under its message box, at **Model**. Each entry shows the name of the model and, under it, the key or subscription that it uses. For example, with a Claude key, an OpenAI key and a Google key, the list holds Claude, GPT and Gemini models. Gemini models show only after you add a Google key.

This list is the only place where you choose a model. The keys come from the agent's Model center. The workspace's **Settings** list each agent's program, with its other options, such as its mode.

Each conversation keeps its own model. For example, one conversation can use Claude Opus while another uses Claude Sonnet. In an open conversation, a model of the same key changes only that conversation, and Cato does not start again. In a new chat, the model that you choose is the model that new conversations start on.

When you choose a model of another key, Cato starts again on that key, because a key goes in when Cato starts. Its open conversations go on after the restart, in the same chat. A conversation whose model belongs to the old key continues on the first model of the new key. If a reply is still being written in that conversation, Catervas refuses the change. Choose the model again when the reply is finished.

The model that you chose stays first while its key is ready. At a limit, **Next in order** moves Cato to the next key in the order, on that key's first model. The chosen key shows "at its limit for now" in the list until it rests no more. Then Cato goes back to it before its next message.

Cato can use every kind. Codex can use a ChatGPT plan. Claude Code can use Anthropic keys and Claude subscription tokens, but not a ChatGPT plan, because Claude Code talks only to Anthropic. For a fallback after a Claude subscription, add an Anthropic key. A change reaches a running agent at its next start, or at its next limit.

Catervas keeps the keys encrypted on your computer and shows only their last four characters.

No agent holds a real key from the Model center. An agent gets only a stand-in key, which works for that one agent and only through Catervas. Each call to a model goes through Catervas on your computer, which puts the real key on the call and passes it to the model's maker. As a result, no command that an agent runs can read a real key. This holds for API keys and Claude subscription tokens. A ChatGPT plan is different: the agent holds the plan's current pass, which ends after a short time, but never the sign-in that renews it.

An agent starts on one kind, such as an API key or a ChatGPT plan, and it stays on that kind until it starts again. If only keys of other kinds are left, the chat says so. Then the agent changes kind the next time it starts.

## Connect Cato to a model

A new Cato agent on your computer has no model while its Model center is empty. Until then, its chat shows the box **Connect Cato to a model** in place of the message box. Everything that you give in this box goes in that agent's own Model center. The box offers these ways:

- **Sign in with ChatGPT** adds your ChatGPT plan. Press **Open the sign-in page** when it shows, and sign in there.
- The field takes an Anthropic API key, which starts with `sk-ant-api`. Make one at platform.claude.com, under API keys.
- The same field takes a Claude token, which starts with `sk-ant-oat`. With a Claude plan, the command `claude setup-token` prints one.
- The field also takes an OpenRouter key, which starts with `sk-or-`. Make one at openrouter.ai/keys. OpenRouter is a service that reaches the AI models of many makers with one account.

The field refuses a key that starts with none of these, and says so. Press **Connect** after you paste the key. Catervas then starts the agent again. With a Claude token, the first start also downloads Claude Code (about 450 MB), so it takes a few minutes.

The box closes when the agent's Model center has a model that Cato can use, and the message box takes its place. Until then, the message box on the workspace's Home does not send to the agent. Instead, it offers a button that opens the box.

## What Cato does with each kind

Cato is the default agent program. It is built on the open-source program Goose.

- With an Anthropic API key, which you pay for as you use it, Cato starts on the model Claude Sonnet 5.5.
- With a Claude subscription token, Claude Code does the work inside Cato. Catervas installs Claude Code for Cato at the agent's next start. The install takes about 450 MB of disk space one time.
- With a ChatGPT plan, Cato starts on the model GPT-6.2 Sol.
- With an OpenRouter key, Cato reaches the models of many makers through OpenRouter.

You can choose another model in the chat, under **Model**. With an Anthropic API key, the list holds Claude Sonnet 5.5, Claude Sonnet 5.6, Claude Opus 5.6, Claude Opus 5.5 and Claude Haiku 5.5. With an OpenRouter key, the list also holds Claude Sonnet 5.6 and Claude Opus 5.6. On a Claude subscription, Claude Sonnet and Claude Opus in the list are Claude Sonnet 5.6 and Claude Opus 5.6.

On a ChatGPT plan, the list holds GPT-6.3 Astra, GPT-6.2 Astra, GPT-6.1 Terra, GPT-6.1 Sol, GPT-6 Astra and GPT-6 Luna. GPT-5.6 Sol, GPT-5.6 Terra and GPT-5.6 Luna are also in the list. OpenAI decides which models each plan gets. For example, the Free and Go plans get GPT-6 Luna only. If OpenAI refuses a model for your plan, the chat shows its message, and you can choose another model. Catervas does not offer GPT-5.6, GPT-5.5 or GPT-5.4 on a ChatGPT plan, because OpenAI refuses them there.

Goose downloads a list of AI models from models.dev each time that it starts. No setting stops this download. Goose sends no usage data about your work, because Catervas starts it with its usage data switched off.

## Making a Claude subscription token

You do not need a terminal of your own for this task. Each agent has a **Terminal** tab, which is a window where you type instructions instead of clicking. This tab is enough here.

1. Open an agent's **Terminal** tab.
2. Type `claude setup-token` and press Enter. A sign-in page for your Claude account opens, or the tab shows a link to it.
3. Sign in on that page.
4. Do what the Terminal tab asks next.
5. In the Terminal tab, copy the long code that it prints, which starts with `sk-ant-oat`.
6. Open the workspace's **Settings**, and choose the agent's tab in the Model center.
7. Paste the code in the box **Paste any key**.
8. Press **Save**.

Then that agent can use your Claude subscription. Paste the same code in the Model center of each other Cato or Claude Code agent that needs it.

## Hermes

Hermes cannot use the Model center yet. Its tab in the Model center says so.

Hermes keeps its model in a setup of its own:

1. Start the Hermes agent.
2. Open the workspace's **Settings**. Under the Hermes agent's name, press **Configure Hermes provider**. The setup opens in the page.
3. Choose a provider and a model with the arrow keys and Enter.
4. Give the key or sign-in that the setup asks for.

When the setup ends, Catervas starts the agent again by itself. If nobody prepared a Hermes agent with this setup, the agent answers only "Internal error". Then Catervas says that the setup most likely did not happen, and it shows a button to the workspace's Settings.

## Keys from before each agent had its own Model center

From 12 to 20 December 2026, a workspace had one Model center, which all its agents shared. At the first start of Catervas after that, each agent gets a copy of the keys and subscriptions that its program can use, in the same order. The key that an agent used stays its first choice. A ChatGPT plan goes to one agent only, because two copies sign each other out: the agent that used it, or else the first Cato agent. A key that no agent's program can use stays saved, unused.

Before 13 December 2026, an agent could keep a key, a saved account or a ChatGPT sign-in of its own. When Catervas starts, it moves each of these into the agent's Model center. A key that the Model center already holds is not saved twice. An agent in no workspace has no Model center, so it cannot use a model until you move it into a workspace.

## If an agent says that it has no model

You can send a message to an agent that has no model yet. Then a red banner says that the agent cannot answer yet.

1. Press **Open the Model center** on the banner. The workspace's **Settings** open on the agent's tab.
2. Add a key or a plan that the agent's program can use.
3. If you just added a ChatGPT plan for Codex, restart Codex.
4. Send your message again.

The parts of **Settings** under the heading **Catervas** belong to Catervas as a whole and hold no model. Each agent keeps its models in its Model center, under **General** in the workspace's **Settings**.
