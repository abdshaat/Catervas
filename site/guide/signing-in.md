# Giving agents an AI model

Each agent needs an AI model to think with, such as Claude or GPT. Catervas provides no AI model and no account. You bring your own keys and plans, and you pay their makers directly.

You give the models to a workspace, not to one agent. Each workspace has a **Model center**, which keeps its keys and plans. Every agent of the workspace takes its model from there. An agent has no key, account or sign-in of its own, so you never sign in each agent.

## The workspace's Model center

The Model center keeps the keys and subscriptions of one workspace in one place. Every agent of the workspace can use them, so you do not sign in each agent. Open the workspace, then **Settings**. The Model center is the first part.

It keeps any number of each kind:

- API keys from Anthropic, OpenAI, Google (Gemini), xAI and OpenRouter.
- Claude subscription tokens, which the command `claude setup-token` prints.
- ChatGPT plans, one for each ChatGPT account.

All model access of a workspace goes here. An agent does not keep a key or a sign-in of its own. The **Model** section of its settings says which key it uses, and **Open the Model center** goes there.

To add a key:

1. Copy the key from the maker's site.
2. Paste it in the box **Paste any key**. Catervas shows the maker's logo.
3. Press **Save**.

Catervas reads the start of the key to find its maker. If Catervas does not know the start, it refuses the key and sends it nowhere. Only Cato can use an OpenRouter key.

To add a ChatGPT plan:

1. Start a Cato agent in the workspace.
2. Press **Add** beside **ChatGPT plan**.
3. Press **Open the ChatGPT sign-in page**, and sign in.

The plan then shows under ChatGPT plan, named after its account.

Several agents can use one ChatGPT plan at the same time. A ChatGPT sign-in must be renewed often, and OpenAI ends the old sign-in at each renewal. So Catervas alone keeps the plan's sign-in and renews it before it expires. Each agent gets only the current pass, and no agent renews it. As a result, no agent signs another agent out.

### Test a key or a subscription

Beside each key in the order is a **Test** button. It asks the key's maker for two things, separately: whether the key signs in, and whether the model then calls a tool the way Cato needs. A key can sign in and still fail the second, so Catervas shows both. The result stays with the key until you test it again. A kind of access that Catervas has no test for yet says so, and is never shown as working. A key is only ever sent to its own maker, and it never appears in the result.

An agent has no model key of its own. A request that gives one agent its own key, sign-in or endpoint is refused, however it is sent.

### The order, and what happens at a limit

The list **Order** says which key the agents use. Number 1, with the yellow badge, is the main one. Each number after it is a fallback. The list can be as long as you like. Move a key with the arrows. The minus takes a key out of the order. The key stays saved, and **Not in the order** lists it. Each new key joins the end of the order.

**At a limit** says what happens when a maker refuses a reply because a key reached a limit, such as a rate limit or a used-up credit:

- **Next in order**: the agent starts again on the next key that its program can use, and sends your message again in the same conversation.
- **Stop**: the agent waits. The conversation says which key reached its limit.

A key at its limit rests for one hour, and then counts as ready again. **Try now** ends the rest at once.

### Choose a model in the chat

A Cato agent lists every model of the Model center under its message box, at **Model**. Each entry shows the name of the model and, under it, the key or subscription that it uses. For example, with a Claude key, an OpenAI key and a Google key, the list holds Claude, GPT and Gemini models. Gemini models show only after you add a Google key.

This list is the only place where you choose a model. An agent's settings have no model choice, because the model belongs to the workspace. The workspace's **Settings** list each agent's program, with its other options, such as its mode.

When you choose a model of another key, Cato starts again on that key. Its open conversations go on after the restart, in the same chat. If a reply is still being written, Catervas refuses the change. Choose the model again when the reply is finished.

The model that you chose stays first while its key is ready. At a limit, **Next in order** moves Cato to the next key in the order, on that key's first model. The chosen key shows "at its limit for now" in the list until it rests no more. Then Cato goes back to it at its next start.

Cato can use every kind. Claude Code can use Anthropic keys and Claude subscription tokens. **Agents** at the end of the Model center shows which key each agent uses now. A change reaches a running agent at its next start, or at its next limit.

Catervas keeps the keys encrypted on your computer and shows only their last four characters.

No agent holds a real key from the Model center. An agent gets only a stand-in key, which works for that one agent and only through Catervas. Each call to a model goes through Catervas on your computer, which puts the real key on the call and passes it to the model's maker. As a result, no command that an agent runs can read a real key. This holds for API keys and Claude subscription tokens. A ChatGPT plan is different: the agent holds the plan's current pass, which ends after a short time, but never the sign-in that renews it.

### The Model center in Catervas Cloud

Catervas Cloud has the same Model center, in the workspace's **Settings**. It takes these kinds:

- API keys from Anthropic.
- Claude subscription tokens, on a copy of Catervas Cloud that takes them.
- OpenRouter keys.
- ChatGPT plans.

Claude Code agents use only the first two kinds. Cato agents use all four.

To add a ChatGPT plan in the cloud:

1. Make sure that the workspace has a Cato agent.
2. Press **Add** beside **ChatGPT plan**. Catervas shows a short code.
3. Open the OpenAI page, sign in, and type the code there.

Before the first time, switch on device code sign-in in ChatGPT: open **Settings**, then **Security**. On a ChatGPT Business or Enterprise plan, an admin of the ChatGPT workspace switches it on. If this setting is off, OpenAI's page says that the sign-in is not allowed. The code works for 15 minutes, and **Cancel** ends the sign-in.

The plan then shows in the Model center. The agents get only a stand-in for the sign-in. Catervas puts the real sign-in on each call, outside the agents' computers.

Everyone in the workspace can see the Model center. Only an Owner can add, order or remove a key. Nobody can see a key again after it is saved, not even an Owner.

Cato in the cloud lists every model of the Model center under its message box too, at **Model**. When you choose a model of the same kind as now, such as another Claude model on the same token, the open conversations change at once. When you choose a model of another kind, such as a ChatGPT model after a Claude token, the agent's computer sleeps. It wakes on the new kind at your next message.

In the cloud a change of key does not wait for the agent to start again. When a key reaches a limit, Catervas sends the same request again at once on the next key in the order. The agent does not stop, and you do not send your message again. A key rests for the time that Anthropic gives, at most one hour.

An agent starts on one kind, such as an API key or a ChatGPT plan, and it stays on that kind until it starts again. If only keys of other kinds are left, the chat says so. Then the agent changes kind the next time it starts.

## Connect Cato to a model

A new Cato agent on your computer has no model while the workspace's Model center is empty. Until then, its chat shows the box **Connect Cato to a model** in place of the message box. Everything that you give in this box goes in the workspace's Model center, so every agent of the workspace can use it. The box offers these ways:

- **Sign in with ChatGPT** adds your ChatGPT plan. Press **Open the sign-in page** when it shows, and sign in there.
- The field takes an Anthropic API key, which starts with `sk-ant-api`. Make one at platform.claude.com, under API keys.
- The same field takes a Claude token, which starts with `sk-ant-oat`. With a Claude plan, the command `claude setup-token` prints one.
- The field also takes an OpenRouter key, which starts with `sk-or-`. Make one at openrouter.ai/keys. OpenRouter is a service that reaches the AI models of many makers with one account.

The field refuses a key that starts with none of these, and says so. Press **Connect** after you paste the key. Catervas then starts the agent again. With a Claude token, the first start also downloads Claude Code (about 450 MB), so it takes a few minutes.

The box closes when the Model center has a model that Cato can use, and the message box takes its place. Until then, the message box on the workspace's Home does not send to the agent. Instead, it offers a button that opens the box.

## What Cato does with each kind

Cato is the default agent program. It is built on the open-source program Goose.

- With an Anthropic API key, which you pay for as you use it, Cato starts on the model Claude Sonnet 5.5.
- With a Claude subscription token, Claude Code does the work inside Cato. Catervas installs Claude Code for Cato at the agent's next start. The install takes about 450 MB of disk space one time.
- With a ChatGPT plan, Cato starts on the model GPT-6.2 Sol.
- With an OpenRouter key, Cato reaches the models of many makers through OpenRouter.

You can choose another model in the chat, under **Model**. On a ChatGPT plan, the list holds GPT-6.3 Astra, GPT-6.2 Astra, GPT-6.1 Terra, GPT-6.1 Sol, GPT-6 Astra and GPT-6 Luna. GPT-5.6 Sol, GPT-5.6 Terra and GPT-5.6 Luna are also in the list. OpenAI decides which models each plan gets. For example, the Free and Go plans get GPT-6 Luna only. If OpenAI refuses a model for your plan, the chat shows its message, and you can choose another model. Catervas does not offer GPT-5.6, GPT-5.5 or GPT-5.4 on a ChatGPT plan, because OpenAI refuses them there.

Goose downloads a list of AI models from models.dev each time that it starts. No setting stops this download. Goose sends no usage data about your work, because Catervas starts it with its usage data switched off.

## Making a Claude subscription token

You do not need a terminal of your own for this task. Each agent has a **Terminal** tab, which is a window where you type instructions instead of clicking. This tab is enough here.

1. Open an agent's **Terminal** tab.
2. Type `claude setup-token` and press Enter. A sign-in page for your Claude account opens, or the tab shows a link to it.
3. Sign in on that page.
4. Do what the Terminal tab asks next.
5. In the Terminal tab, copy the long code that it prints, which starts with `sk-ant-oat`.
6. Open the workspace's **Settings**.
7. Paste the code in the Model center, in the box **Paste any key**.
8. Press **Save**.

Then every Cato and Claude Code agent of the workspace can use your Claude subscription.

## Programs that cannot use the Model center yet

Codex and Hermes cannot take a model from the Model center yet.

Hermes keeps its model in a setup of its own:

1. Start the Hermes agent.
2. Open the workspace's **Settings**. Under the Hermes agent's name, press **Configure Hermes provider**. The setup opens in the page.
3. Choose a provider and a model with the arrow keys and Enter.
4. Give the key or sign-in that the setup asks for.

When the setup ends, Catervas starts the agent again by itself. If nobody prepared a Hermes agent with this setup, the agent answers only "Internal error". Then Catervas says that the setup most likely did not happen, and it shows a button to the workspace's Settings.

## Keys and sign-ins that an agent kept before

Before 13 December 2026, an agent could keep a key, a saved account or a ChatGPT sign-in of its own. When Catervas starts, it moves each of these into the Model center of the agent's workspace. Then every agent of that workspace can use it. A key that the Model center already holds is not saved twice. An agent in no workspace has no Model center, so it cannot use a model until you move it into a workspace.

In the cloud, an OpenRouter account that an agent kept moves into the Model center too. A ChatGPT plan that a cloud agent kept for itself does not move: add the plan again in the Model center.

## In the cloud

Catervas in the cloud is in testing, with invited people only. In the cloud, every agent runs Cato. The cloud offers no other agent program. An agent made earlier on Claude Code becomes a Cato agent the next time that it starts. Its earlier chats stay there for you to read, but they cannot continue, so start a new chat.

A Cato agent in the cloud thinks with the keys and plans of the workspace's Model center, as on your own computer. While the workspace has no model key, a notice above the agent's message box says so, with **Open the Model center**. The box **Connect Cato to a model** offers the same ways as on your computer. In the cloud, the ChatGPT sign-in shows a short code that you type on OpenAI's page, as [The Model center in Catervas Cloud](#the-model-center-in-catervas-cloud) tells.

Catervas keeps every key and sign-in encrypted in the Model center, outside the agents' computers, and adds it to each call that an agent makes. An agent in the cloud cannot sign in to a Claude subscription inside its own computer. To use a Claude subscription in the cloud, an Owner pastes a subscription token in the Model center, where the copy of Catervas offers it.

### A subscription token for a whole workspace, on a test copy only

Some copies of Catervas in the cloud exist for its makers' own testing. Such a copy can also take a Claude subscription token as the workspace's model key. You make the token on your own computer with the command `claude setup-token`. Then an Owner pastes it in the Model center, in the same box as an API key. The Model center shows it under **Claude subscription**.

Every agent of the workspace then answers everyone on that one subscription. As a result, Catervas does not count spending, and the spending limit does not apply. If Anthropic refuses the token because it expired or somebody withdrew it, the chat says so. Then an Owner pastes a new token. A copy of Catervas that does not offer this feature refuses a token and asks for an API key.

The workspace's spending limit does not apply to an OpenRouter key or a ChatGPT plan. You pay OpenRouter or OpenAI directly.

## In the cloud: signing out, and what only an Owner can do

In Catervas in the cloud, **Sign out** is in the menu of your own row, at the foot of the sidebar. It ends your sign-in to Catervas on this browser. Your agents continue, and you sign in again with a new code that Catervas sends to your email address.

Catervas in the cloud provides no AI model. An agent there thinks with the keys and plans of its workspace's Model center. The first screen says so before you make your first agent.

A workspace in the cloud has Owners and Members. A Member can talk to the agents, give the workspace's goal to its agent, and work on pages, the board and the whiteboards. Only an Owner can open an agent's terminal, write or change the workspace's goal, or change the board's settings. In the place where a Member expects one of these buttons, Catervas shows a sentence instead. The sentence says that only an Owner can do this action.

A Member cannot add connections, but a Member can ask an agent to use the connections and the GitHub account that an Owner added. A Member can also approve what the agent asks to do. So add as Members only people whom you trust with these. The **Members** part of the workspace's **Settings** says this too.

Every workspace has at least one Owner and can have several. Catervas does not let the last Owner leave, or let anyone remove that Owner or make that Owner a Member. So, first make someone else an Owner. A person sees only the workspaces that they made and the ones that an Owner added them to. When you add someone to one workspace, that person sees that workspace and nothing else.

An Owner adds someone by their email address. To do this, open **Settings** in the sidebar, then **Members**. The person is in the workspace from the first time that they sign in with that address. If they do not sign in within seven days, the invitation ends, and **Members** says so. A sign-in after that does not let them in. To give them seven more days, add the address again. **Members** shows the day that each invitation ends under its address.

A person who signs in with an email address that nobody invited sees a page that says that Catervas Cloud is open to invited people only. The page links to the waitlist and lets the person sign in with another email address.

While Catervas in the cloud is open to invited people only, each invited person starts alone:

1. A first Owner invites a new person under **Invite a new person to Catervas Cloud** in **Members**. This invitation names no workspace, and it ends after seven days.
2. The person signs in, answers the first question about what Catervas will help with, and makes a workspace of their own.
3. After that, any Owner of a workspace can add the person to it in its **Members**. The person joins at once.

**Members** adds only people who already signed in. One person can invite at most 20 people in one day.

## If an agent says that it has no model

You can send a message to an agent that has no model yet. Then a red banner says that the agent cannot answer yet.

1. Press **Open the Model center** on the banner. The workspace's **Settings** open.
2. Add a key or a plan that the agent's program can use.
3. Send your message again.

The parts of **Settings** under the heading **Catervas** belong to Catervas as a whole and hold no model. Each workspace keeps its models in the Model center, under **General** in its **Settings**.
