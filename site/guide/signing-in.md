---
title: "Give agents a Claude plan, a ChatGPT plan or an API key"
description: How to add your own Claude plan, ChatGPT plan or API key to one agent, how the Model center keeps it apart, and what happens at a limit.
---

# Giving agents an AI model

Each agent needs an AI model to think with, such as Claude or GPT. Catervas provides no AI model and no account for one. You bring your own keys and plans, and you pay their makers directly.

Each agent has its own **Model center**, which keeps its keys and plans. An agent uses only the keys in its own Model center. Other agents of the workspace do not get them, so you choose the models of each agent apart.

With a sign-in to Claude, an agent on Claude Code can also use the connectors that you have at claude.ai. See [Claude Connectors](./connectors-and-skills.md#claude-connectors). With a ChatGPT plan, an agent on Codex can use the connectors and skills of your ChatGPT account. See [ChatGPT Connectors](./connectors-and-skills.md#chatgpt-connectors).

## Each agent's Model center

Open the workspace, then **Settings**. The Model center is the first part. A row of tabs at its top holds one tab for each agent of the workspace. Choose an agent's tab. Everything under the tabs belongs to that agent alone: its keys, its order and what it does at a limit.

The line under the tabs names the agent's program and the kinds of key that the program can use. It also says which key the agent uses now. Kinds that only the other agent program can use are listed at the end, under "cannot use". Catervas refuses a key that the program cannot use, and says which kinds it can use.

A Model center keeps any number of each kind:

- For Claude Code: one sign-in to your Claude account, and API keys from Anthropic.
- For Codex: ChatGPT plans, one for each ChatGPT account.
- Gemini accepts a Gemini API key from Google AI Studio.

The **Model** section of an agent's settings says which key it uses. **Open the Model center** opens the workspace's **Settings** on that agent's tab.

To give the same key to two agents, paste it in the Model center of each.

To add a key:

1. Copy the key from the maker's site.
2. Paste it in the box **Paste any key**. Catervas shows the maker's logo.
3. Press **Save**.

Catervas reads the start of the key to find its maker. If Catervas does not know the start, it refuses the key and sends it nowhere.

When you save a key from Anthropic, OpenAI or OpenRouter, Catervas asks its maker whether the key signs in. This check uses no model tokens and takes a few seconds at most.

- If the maker refuses the key, Catervas does not save it. It says so beside the field, so that you can correct the key.
- If the maker cannot be reached, or answers with a limit or a fault of its own, Catervas saves the key and says that it could not check it.
- If the maker later refuses a reply because of the key, the Model center says **Not signed in: check the key**.

Catervas has no such check for Google, xAI and Claude subscription tokens. It saves them as they are.

Before you add a second ChatGPT plan to an agent, read [Risks for your account](#risks-for-your-account).

To add a Claude or ChatGPT plan, you copy nothing:

1. Open the workspace's **Settings**, and choose the agent's tab in the Model center.
2. Press **Sign in** beside **Claude subscription**, or **Add** beside **ChatGPT plan**.
3. If the agent has a ChatGPT plan already, read the warning. To go on, press **Continue**.
4. Approve on the page of Claude or ChatGPT.
5. When the plan appears in the Model center, start or restart the agent.

If your browser cannot come back to Catervas, press **The page shows a code** for Claude, or **Use a code instead** for ChatGPT.

A ChatGPT plan is named after its account.

A ChatGPT sign-in must be renewed often, and OpenAI ends the old sign-in at each renewal. So Catervas keeps the plan's sign-in and renews it before it expires, and the agent gets only the current pass.

Each ChatGPT sign-in belongs to one agent. Catervas never copies a plan to a second agent, because a renewal of one copy ends the other copy. To give a plan to another Codex agent, sign in again on that agent's tab.

### Test a key or a subscription

Beside each key in the order is a **Test** button. It asks the key's maker for two things, separately: whether the key signs in, and whether the model then calls a tool the way an agent needs. A key can sign in and still fail the second, so Catervas shows both. The result stays with the key until you test it again. A kind of access that Catervas has no test for yet says so, and is never shown as working. A key is only ever sent to its own maker, and it never appears in the result. If the maker cannot be asked, the key shows as **Not checked** and not as wrong.

Add a key or plan in the Model center of the agent that needs it. Other agents do not inherit it.

### The order, and what happens at a limit

The list **Order** says which key the agent uses. Number 1, with the yellow badge, is the main one. Each number after it is a fallback. The list can be as long as you like. Move a key with the arrows. The minus takes a key out of the order. The key stays saved, and **Not in the order** lists it. Each new key joins the end of the order.

**At a limit** says what happens when a maker refuses a reply because a key reached a limit, such as a rate limit or a used-up credit:

- **Next in order**: the agent moves to the next key that its program can use, and sends your message again in the same conversation. A Claude Code agent and a Gemini agent usually do not start again for this move, and their other conversations go on. A Codex agent starts again on its next ChatGPT plan.
- **Stop**: the agent waits. The conversation says which key reached its limit.

A key at its limit rests until the time when the maker said that its limit resets, and five minutes more. When the maker gives no time, the key rests for one hour. Then the key counts as ready again. **Try now** ends the rest at once. The conversation says when Catervas tries the key again.

If the order holds two ChatGPT plans or two Claude subscriptions, a warning stands above it. See [Risks for your account](#risks-for-your-account).

**Continue after reset** controls automatic restarts for the whole workspace. The gear beside an automatic message opens the same [workspace switches](/guide/chat-and-approvals#automatic-messages-from-catervas).

**Continue after a limit** starts on for each agent. Both switches must be on for that agent to resume. If a limit pauses a conversation, Catervas continues the work in that conversation once a suitable key is ready. With **Stop**, Catervas waits for the same key. With **Next in order**, it can use another key. Catervas must run to continue the work.

A paused conversation still waits when you restart the agent, or when Catervas or your computer restarts. If you stop the agent, it stays stopped after the reset. When you start it again, its paused conversations continue. If you do not want a paused conversation to continue, settle it or send it a new message.

If the agent cannot start after the reset, Catervas tries again for about 10 minutes. Then the conversation says why it did not continue. Catervas also stops after three limits in a row if the agent did no work between them.

If you switch **Continue after a limit** off, Catervas cancels pending continuations. Send a message to continue a paused conversation. The switch does not change whether the agent tries the next key immediately.

When a rest ends, the agent goes back to the main key before its next message. You do not need to restart it. An agent never moves to a later key in the order before a message. Only a limit moves it there.

If every key that an agent can use rests when the agent starts, the agent starts on the key whose rest ends first. If the limit still holds, the maker refuses the reply, and the conversation says so.

### Choose a model in the chat

The list **Model**, under the message box, holds the models that the agent's program offers. This list is the only place where you choose a model. [The agent program's own options](./chat-and-approvals#the-agent-program-s-own-options) explains the choices.

### Which program can use which kind

Codex can use a ChatGPT plan. Claude Code can use your Claude plan and Anthropic keys, but not a ChatGPT plan, because Claude Code talks only to Anthropic. For a fallback after a Claude subscription, add an Anthropic key. A new key that stands before the key in use, and a change of the order, reach a running agent before its next message, at a moment when it writes no reply and no command of it runs in the background. A key that stands after the key in use waits for the next limit.

Catervas keeps the keys encrypted on your computer and shows only their last four characters.

No agent holds a real API key from the Model center. An agent gets only a stand-in key, which works for that one agent and only through Catervas. Each call to a model goes through Catervas on your computer, which puts the real key on the call and passes it to the model's maker. As a result, no command that an agent runs can read a real key. This holds for API keys and pasted Claude tokens. Two kinds are different:

- **A sign-in to Claude**: Claude Code keeps it in the agent's own folder on your computer, and Catervas does not read it. A command that the agent runs can read that folder.
- **A ChatGPT plan**: the agent holds the plan's current pass, which ends after a short time, but never the sign-in that renews it.

A Claude Code agent changes between its own sign-in to Claude, an API key and a pasted token while it runs. A conversation takes the change with its next message, and a reply that the agent writes at that moment ends with the key that it began with. A conversation with a command in the background keeps its key until the command ends. If a limit refuses a reply in such a conversation, the agent starts again, because that conversation cannot take the next key in another way. The agent also starts again after a new sign-in to Claude. An agent of each program starts again when Catervas continues a paused conversation after a limit with another key. A Codex agent changes to another ChatGPT plan when it starts again.

## Connect a new agent to a model

A new agent has no model while its Model center is empty. Until then, its chat shows a box, such as **Connect Catervas-agent to a model**, in place of the message box. Everything that you give in this box goes in that agent's own Model center. The box offers what the agent's program can use.

For Claude Code, the box has the button **Sign in to Claude**, which uses your Claude plan:

1. Press **Sign in to Claude**. Anthropic's page opens in a new tab.
2. Sign in there and approve. Catervas then starts the agent again.

If your browser is on another computer than Catervas, press **Get a code from Claude**. Then paste the code in the box. For an agent in a container, Claude's page always shows a code. See [An agent in a container](#an-agent-in-a-container).

If you pay Anthropic by use, paste an API key in the field below the button instead. It starts with `sk-ant-api`. Make one at platform.claude.com, under API keys. Press **Connect** after you paste it.

For Codex, the box has the button **Sign in with ChatGPT**, which adds your ChatGPT plan. Press it, and approve on OpenAI's page. The installed Codex runs this sign-in, and your own sign-in of Codex stays as it is.

The box closes when the agent's Model center has a model that the agent can use, and the message box takes its place. Until then, the message box on the workspace's Home does not send to the agent. Instead, it offers a button that opens the box.

If you signed in to the agent program itself, for example in the agent's **Terminal**, press **I signed in another way**. The message box then shows, and Catervas sends a task that waits from the start page. An agent that answered you before keeps its message box.

## Gemini on this computer

Gemini uses [Antigravity CLI](https://antigravity.google/docs/ide/extensions/acp/). Each agent uses its own key. Google charges any fees to the account for that key.

1. Install Antigravity CLI on the computer that runs Catervas.
2. In your workspace, choose **New agent**, then **Gemini**.
3. Choose **On this computer**. Gemini does not support containers in Catervas yet.
4. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey).
5. Paste the key in **Paste a Gemini API key**.
6. Press **Connect**.

Choose a Gemini model in each thread. The choices depend on your key. If the program lacks support for API keys over ACP, update Antigravity CLI.

To replace a key, open **Settings**, then **Model center**. Select the agent and add the new key first. Then remove the old key. The agent takes the new key at once, and you do not need to restart it. A reply that the agent writes at that moment goes on with the new key when both keys are of the same kind, for example two Anthropic API keys. If the next key is of another kind, that reply ends with an error. Then send your message again. A conversation with a command in the background cannot take a key of another kind until that command ends, and its replies end with the same error until then. To use it sooner, restart the agent. If no key is left, add one first.

## A sign-in to Claude

Each agent has its own sign-in, also when you use the same Claude account for several agents. To add one to an agent that has a model already:

1. Open the workspace's **Settings**, and choose the agent's tab in the Model center.
2. Press **Sign in** beside **Claude subscription**.
3. Sign in on Anthropic's page.

The sign-in then shows under **Claude subscription**, named after your account. It joins the end of the agent's order. Move it to the top if it must be the main one. To sign the agent out, press **Remove** there.

Anthropic ends a sign-in after some weeks. The **Claude Connectors** tab of the agent says so in the last week. Sign in again then.

### An agent in a container

An agent in a container signs in to Claude in the same way, with one more step. Your browser cannot send its answer into the container. So Claude's page shows a code:

1. Press **Sign in to Claude**. Claude's page opens in a new tab.
2. Sign in there and approve. The page then shows a code.
3. Copy the code.
4. Paste the code in the box in Catervas, and press **Continue**.

Copy the whole code. If a part is missing, Catervas shows what Claude says about the code, and you paste the code again in the same box.

The first sign-in of a new agent can wait a minute, while Catervas builds the agent's container image.

Catervas keeps the sign-in in the agent's home folder, which is on your computer and not in the container. As a result, the agent stays signed in when you stop and start it, when Catervas rebuilds its container, and when you restart Catervas. Only a deleted agent loses its sign-in.

Note: A program that runs inside the container can read this sign-in, because the agent's home folder is in the container. A pasted Claude token or API key is different: Catervas keeps it outside the container, and the agent never sees it. For an agent that runs code that you did not review, a pasted API key is the more careful choice. A pasted Claude token has [a risk for your account](#risks-for-your-account).

### Claude tokens that you pasted before

A Claude token starts with `sk-ant-oat`. Until December 2026, Catervas asked for one. A token that you saved goes on, and the box **Paste any key** still takes one. The command `claude setup-token` prints one. A token does not give an agent the connectors of your Claude account.

Warning: A pasted token can break Anthropic's terms. Use **Sign in to Claude** or an Anthropic API key instead.

To replace a saved token, sign in to Claude on the agent's tab. Then remove the token from the Model center.

## Risks for your account

Anthropic and OpenAI have rules for the use of their subscriptions in other programs. Some things that Catervas can do can break these rules. The maker can then limit or close your account. Catervas shows a warning before you paste a Claude token, add a second plan or choose such a job. You decide.

| What you do | The risk | The safer way |
| --- | --- | --- |
| Paste a Claude token (`sk-ant-oat`) | Anthropic does not let other programs keep or pass on such a token. | **Sign in to Claude**, or an Anthropic API key |
| Sign in with ChatGPT, also with one plan | Catervas renews the sign-in in place of Codex. OpenAI's guide leaves this to Codex. | Catervas has no safer way for Codex yet |
| Keep two plans of one maker in the order, with **Next in order** | A move to the second plan can count as a way around the maker's limits. | One plan in the order, or **Stop** at a limit |
| Let a job wake for the comments of other people | Their comments then use your plan. | An agent that uses an API key |

**Sign in to Claude** runs the sign-in of Claude Code itself, on Anthropic's page. Claude Code keeps it, and Catervas does not read it. Anthropic's rules let you sign in to Claude Code with your own plan. They do not say clearly if another program can have a button for it. An API key has the least risk.

The makers can change their rules. Read [Anthropic's rules for Claude Code](https://code.claude.com/docs/en/legal-and-compliance) and [OpenAI's Terms of Use](https://openai.com/policies/terms-of-use/).

## Agents on Cato or Hermes

Until December 2026, Catervas also ran agents on the agent programs Cato (built on Goose) and Hermes. It does not run them any more. An agent that you made on one of them stays in its workspace, but it cannot start. You can still read its conversations and its files, and you can delete it.

To go on with its work:

1. Press the **+** beside the heading **Agents** in the sidebar.
2. Choose **Claude Code** or **Codex**.
3. Connect the new agent to a model.
4. If the old agent ran jobs, open **Schedule** and choose the new agent for each job. Until then, these jobs do not run, and each one says why.

The new agent reads the same pages, guides and Context center, because these belong to the workspace. It does not get the conversations, the project files or the keys of the old agent.

## Keys from before each agent had its own Model center

From 12 to 20 December 2026, a workspace had one Model center, which all its agents shared. At the first start of Catervas after that, each agent gets a copy of the keys and subscriptions that its program can use, in the same order. The key that an agent used stays its first choice. A ChatGPT plan goes to one agent only, because two copies sign each other out: the agent that used it, or else the first agent that can use it. A key that no agent's program can use stays saved, unused.

Before 13 December 2026, an agent could keep a key, a saved account or a ChatGPT sign-in of its own. When Catervas starts, it moves each of these into the agent's Model center. A key that the Model center already holds is not saved twice. An agent in no workspace has no Model center, so it cannot use a model until you move it into a workspace.

## If an agent says that it has no model

You can send a message to an agent that has no model yet. Then a red banner says that the agent cannot answer yet.

1. Press **Open the Model center** on the banner. The workspace's **Settings** open on the agent's tab.
2. Add a key or a plan that the agent's program can use.
3. If you just added a ChatGPT plan for Codex, restart Codex.
4. Send your message again.

The parts of **Settings** under the heading **Catervas** belong to Catervas as a whole and hold no model. Each agent keeps its models in its Model center, under **General** in the workspace's **Settings**.
