# Signing an agent in

Each agent program needs an account to talk to its AI model. For example, Cato needs an Anthropic key, a Claude subscription, a ChatGPT plan or an OpenRouter account, Claude Code needs a Claude account, and Codex needs a ChatGPT account. Catervas provides no AI model and no account. The account is your own, and you pay its maker directly. Each agent keeps its own sign-in, so a sign-in to the program on your own computer does not sign in an agent.

## Ways to sign in

Open the agent's **Settings** and find the account section for its agent program.

- **Sign in with…** There is a button for each way that the program itself offers, for example "Sign in with ChatGPT" for Codex. These buttons show only while the agent runs. Possibly a browser window opens. The button waits until you finish in that window.
- **Use a key.** Paste a key instead. Catervas keeps the key encrypted and saves it as a named account. The agent uses the key from its next start.
- **The Terminal tab.** If a program shows no button, sign it in from the agent's Terminal tab. A sign-in there affects that agent only.

## The workspace's Model center

The Model center keeps the keys and subscriptions of one workspace in one place. Every agent of the workspace can use them, so you do not sign in each agent. Open the workspace, then **Settings**. The Model center is the first part.

It keeps any number of each kind:

- API keys from Anthropic, OpenAI, Google (Gemini), xAI and OpenRouter.
- Claude subscription tokens, which the command `claude setup-token` prints.
- ChatGPT plans, one for each ChatGPT account.

All model access of a workspace goes here. An agent in a workspace does not keep a key or a sign-in of its own: its settings send you to the Model center. A key or sign-in that an agent already had keeps working until you remove it in the agent's settings.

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

### The order, and what happens at a limit

The list **Order** says which key the agents use. Number 1, with the yellow badge, is the main one. Each number after it is a fallback. The list can be as long as you like. Move a key with the arrows. The minus takes a key out of the order. The key stays saved, and **Not in the order** lists it. Each new key joins the end of the order.

**At a limit** says what happens when a maker refuses a reply because a key reached a limit, such as a rate limit or a used-up credit:

- **Next in order**: the agent starts again on the next key that its program can use, and sends your message again in the same conversation.
- **Stop**: the agent waits. The conversation says which key reached its limit.

A key at its limit rests for one hour, and then counts as ready again. **Try now** ends the rest at once.

An agent uses the Model center only when it has no key or sign-in of its own. Cato can use every kind. Claude Code can use Anthropic keys and Claude subscription tokens. **Agents** at the end of the Model center shows which key each agent uses now. A change reaches a running agent at its next start, or at its next limit.

Catervas keeps the keys encrypted on your computer and shows only their last four characters.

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

The plan then shows in the Model center. The agents get only a stand-in for the sign-in. Catervas puts the real sign-in on each call, outside the agents' computers.

Everyone in the workspace can see the Model center. Only an Owner can add, order or remove a key. Nobody can see a key again after it is saved, not even an Owner.

In the cloud a change of key does not wait for the agent to start again. When a key reaches a limit, Catervas sends the same request again at once on the next key in the order. The agent does not stop, and you do not send your message again. A key rests for the time that Anthropic gives, at most one hour.

An agent starts on one kind, such as an API key or a ChatGPT plan, and it stays on that kind until it starts again. If only keys of other kinds are left, the chat says so. Then the agent changes kind the next time it starts.

## Connect Cato to a model

A new Cato agent on your computer has no model yet. Until it has one, its chat shows the box **Connect Cato to a model** in place of the message box. The box offers four ways:

- **Sign in with ChatGPT** uses your ChatGPT plan. Press **Open the sign-in page** when it shows, and sign in there.
- **Sign in with OpenRouter** opens OpenRouter's page. Sign in there and approve Catervas.
- The field takes an Anthropic API key, which starts with `sk-ant-api`. Make one at platform.claude.com, under API keys.
- The same field takes a Claude token, which starts with `sk-ant-oat`. With a Claude plan, the command `claude setup-token` prints one.

The field also takes an OpenRouter key, which starts with `sk-or-`. It refuses a key that starts with none of these three, and says so. Press **Connect** after you paste the key. For an agent in a workspace, the key or plan goes in the workspace's Model center, and every agent there can use it. Catervas then starts the agent again. With a Claude token, the first start also downloads Claude Code (about 450 MB), so it takes a few minutes.

The box closes when the agent has a model, and the message box takes its place. A key in the workspace's Model center also gives the agent a model, so then the box does not show. If you gave Cato a model another way, such as in its settings file, press **I set a model another way** to show the message box. Until the agent has a model, the message box on the workspace's Home does not send to it. Instead, it offers a button that opens the box.

## Signing in Cato

Cato is the default agent program. It is built on the open-source program Goose. Cato can use one of four accounts:

- An Anthropic API key, which you pay for as you use it.
- A Claude subscription.
- A ChatGPT plan.
- An OpenRouter account. OpenRouter is a service that reaches the AI models of many makers with one account.

Open the agent's **Settings**, then **Agent program**.

To use an Anthropic API key, paste a key from platform.claude.com into the key field. The key starts with `sk-ant-api`. The agent then uses the model Claude Sonnet 5.5.

To use your Claude subscription, paste a Claude subscription token into the key field. The token starts with `sk-ant-oat`. The command `claude setup-token` prints it, as the part "Using a Claude subscription with Claude Code" below shows. With a token, Claude Code does the work inside Cato. Catervas installs Claude Code for Cato at the agent's next start. The install takes about 450 MB of disk space one time, so the first start takes longer.

To use your ChatGPT plan:

1. Start the agent.
2. Press **Sign in with ChatGPT**.
3. Press **Open the sign-in page** when it shows.
4. Sign in to ChatGPT on that page.

The page returns to Cato on your computer. Catervas then starts the agent again, and the agent uses your ChatGPT plan. This sign-in belongs to this one agent. It works only for an agent on this computer, not for an agent in a container. **Sign out** removes it.

On a ChatGPT plan, the agent starts on the model GPT-6.2 Sol. You can choose another model in the chat instead: GPT-6.3 Astra, GPT-6.2 Astra, GPT-6.1 Terra, GPT-6.1 Sol, GPT-6 Astra or GPT-6 Luna. GPT-5.6 Sol, GPT-5.6 Terra and GPT-5.6 Luna are also in the list. OpenAI decides which models each plan gets. For example, the Free and Go plans get GPT-6 Luna only. If OpenAI refuses a model for your plan, the chat shows its message, and you can choose another model. Catervas does not offer GPT-5.6, GPT-5.5 or GPT-5.4 on a ChatGPT plan, because OpenAI refuses them there.

To use an OpenRouter account:

1. Press **Sign in with OpenRouter**. The agent does not have to run.
2. Sign in to OpenRouter on the page that opens, and approve Catervas.

OpenRouter returns you to Catervas with a key. Catervas keeps the key encrypted as a saved account named "OpenRouter account ending …", and the agent uses it. Your other Cato agents can use the same account with **Use this**. You can also paste a key from openrouter.ai/keys into the key field.

When an agent has both, a key or saved account comes before the ChatGPT sign-in. Choose the model in the chat, under **Model**.

Goose downloads a list of AI models from models.dev each time that it starts. No setting stops this download. Goose sends no usage data about your work, because Catervas starts it with its usage data switched off.

## Using one sign-in for more than one agent

After you save an account, every other agent on the same program shows it under **Saved accounts**, with a **Use this** button. One sign-in can serve as many of your agents as you choose, in any of your workspaces. Catervas signs in a new agent with the most recently saved account. The New menu lets you choose another account, or none.

An account that agents share shares nothing else. Two agents on the same account still have separate settings, connectors, skills and files. **Forget** removes a saved account from every agent that used it.

## Using a Claude subscription with Claude Code

You do not need a terminal of your own for this task. Each agent has a **Terminal** tab, which is a window where you type instructions instead of clicking. This tab is enough here.

1. Open the agent's **Terminal** tab.
2. Type `claude setup-token` and press Enter. A sign-in page for your Claude account opens, or the tab shows a link to it.
3. Sign in on that page.
4. Do what the Terminal tab asks next.
5. In the Terminal tab, copy the long code that it prints, which starts with `sk-ant-oat`.
6. Open the agent's **Settings**.
7. Paste the code into the key field under **Agent program**.
8. Press **Save**.

Then every agent that you choose can use your Claude subscription. A pay-as-you-go key from the Anthropic Console works in the same field.

## In the cloud: Cato and its sign-ins

Catervas in the cloud is in testing, with invited people only. In the cloud, a new agent runs Cato, Catervas's own agent, built on Goose, unless you choose another program. Each deployment says which programs it offers, and some offer Claude Code too. An agent made earlier on Claude Code keeps Claude Code. A Cato agent thinks with the keys and plans of the workspace's Model center. Open the agent's **Settings**, then **Agent program**, to add a ChatGPT plan or an OpenRouter account from there. While the workspace has no model key, a notice above the agent's message box also offers **Sign in with ChatGPT or OpenRouter**, which opens the same place.

Cato in the cloud has the same four ways to a model as on your own computer: ChatGPT and OpenRouter are buttons, and one field takes an Anthropic key or a Claude token. A key in this field, an OpenRouter account and a ChatGPT plan all go in the workspace's Model center, which every agent of the workspace uses. The field offers a Claude token only where the deployment takes pasted tokens. Elsewhere, Catervas refuses a Claude token and says so. With a Claude token, Cato hands the work to Claude Code inside the agent's computer.

To use your OpenRouter account:

1. Press **Sign in with OpenRouter**.
2. Sign in to OpenRouter on the page that opens, and approve Catervas.

Catervas keeps the OpenRouter key encrypted in the Model center, outside the agents' computers, and adds it to each call that an agent makes to OpenRouter.

To use your ChatGPT plan, first switch on device code sign-in in ChatGPT: open **Settings**, then **Security**. You do this only once. On a ChatGPT Business or Enterprise plan, an admin of the ChatGPT workspace switches it on in the workspace's permissions. If this setting is off, OpenAI's page says that the sign-in is not allowed. Then:

1. Press **Sign in with ChatGPT**. Catervas wakes the agent, which takes a few seconds, and shows a short code.
2. Press **Copy the code and open OpenAI**. Catervas copies the code and opens OpenAI's page in a new tab.
3. Sign in to your ChatGPT account on that page, paste the code and approve.

You do not need to come back to Catervas with anything. Catervas notices by itself when OpenAI accepts the code. Then the plan joins the workspace's Model center, and the agent starts again. The code works for 15 minutes. Catervas keeps the sign-in encrypted in the Model center and renews it itself. The agents' computers get only a stand-in. The agent starts on GPT-6.2 Sol, and you can choose another model, such as GPT-6.3 Astra, in the chat.

While a sign-in waits, the other choices stay on the page. **Cancel** ends the sign-in, and the agent keeps the account it had. **Get a new ChatGPT code** ends the old code and gives a new one. A press on any other choice also ends a sign-in that waits.

If OpenAI does not allow the code, you can press **Sign in with ChatGPT in the browser instead**, under the choices:

1. Press **Open the ChatGPT sign-in page**, and sign in there.
2. Copy the address of the page that ChatGPT then shows. The page does not open, and its address starts with `http://localhost:1455`.
3. Paste the address into Catervas within 5 minutes of opening the sign-in page, and press **Send**. Catervas then says whether the sign-in worked.

ChatGPT sends your browser to your own computer, not to the agent's computer in the cloud. So the page cannot open, and that is expected. OpenAI lets this sign-in return only to that address, so Catervas cannot catch it for you. Cato waits only 5 minutes for the address, and each address works only once. **Use the Model center instead** leaves an account that the agent kept for itself before the Model center.

The workspace's spending limit does not apply to an agent on your own OpenRouter account or ChatGPT plan. You pay OpenRouter or OpenAI directly.

## In the cloud: your own Claude subscription

Catervas in the cloud is in testing, with invited people only. These sections tell how it works for them.

In Catervas in the cloud, an agent thinks with a key from its workspace's Model center. An Owner adds keys there, in the workspace's **Settings**. While the workspace has no model key, one notice above the agent's message box says so, with **Add the model key**. The chat does not say it again under a refused reply or a failed run. An agent that runs Claude Code can think with your own Claude subscription instead.

1. Open the agent's **Settings**, then **Agent program**.
2. Press **Use my Claude subscription**.
3. Read what it says. The agent will answer everyone in the workspace on your subscription, and Anthropic's plans assume ordinary use by one person.
4. Press **Go on and sign in**.
5. Press **Open Anthropic's sign-in page**.
6. Sign in to Claude in the new tab.
7. Allow access. The page then shows a code.
8. Copy the whole code.
9. Paste the code into the box under the steps.
10. Press **Send the code**.

The agent's settings then say that it is signed in. Catervas keeps the messages that arrived while the agent was not signed in, and the agent answers them.

You sign in on Anthropic's own page, and the sign-in stays inside the agent's own computer in the cloud. Catervas never sees the sign-in and keeps no copy, because Anthropic does not let other services keep a subscription's sign-in.

As a result, the sign-in ends each time that the agent goes to sleep. When the agent wakes again, it keeps any message that it gets. Then it asks you to sign in again with **Sign in to Claude** in the same place. An agent on a subscription stays awake for 30 minutes without work before it sleeps. Other agents sleep after 15 minutes without work.

Catervas does not count spending for a subscription, and the workspace's spending limit does not apply to that agent. If your subscription reaches its own usage limit, the chat says so. Then an Owner can return the agent to the workspace's key with **Use the workspace's key instead**. This button also signs the agent out of your subscription.

Only you can sign the agent in to your subscription. Another Owner can switch it to their own subscription or back to the workspace's key. An agent whose internet is locked cannot use a subscription, because it reaches Anthropic directly from its computer.

### A subscription token for a whole workspace, on a test copy only

Some copies of Catervas in the cloud exist for its makers' own testing. Such a copy can also take a Claude subscription token as the workspace's model key. You make the token on your own computer with the command `claude setup-token`. Then an Owner pastes it in the Model center, in the same box as an API key. The Model center shows it under **Claude subscription**.

Every agent of the workspace then answers everyone on that one subscription. As a result, Catervas does not count spending, and the spending limit does not apply. If Anthropic refuses the token because it expired or somebody withdrew it, the chat says so. Then an Owner pastes a new token. A copy of Catervas that does not offer this feature refuses a token and asks for an API key.

## In the cloud: signing out, and what only an Owner can do

In Catervas in the cloud, **Sign out** is at the bottom of the sidebar, above the choice of light or dark. It ends your sign-in to Catervas on this browser. Your agents continue, and you sign in again with a new code that Catervas sends to your email address.

Catervas in the cloud provides no AI model. An agent there thinks with its workspace's own model key or with your own sign-in, as the sections above tell. The first screen says so before you make your first agent.

A workspace in the cloud has Owners and Members. A Member can talk to the agents, give the workspace's goal to its agent, and work on pages, the board and the whiteboards. Only an Owner can open an agent's terminal, write or change the workspace's goal, or change the board's settings. In the place where a Member expects one of these buttons, Catervas shows a sentence instead. The sentence says that only an Owner can do this action.

A Member cannot add connections, but a Member can ask an agent to use the connections and the GitHub account that an Owner added. A Member can also approve what the agent asks to do. So add as Members only people whom you trust with these. The **Members** tab says this too.

Every workspace has at least one Owner and can have several. Catervas does not let the last Owner leave, or let anyone remove that Owner or make that Owner a Member. So, first make someone else an Owner. A person sees only the workspaces that they made and the ones that an Owner added them to. When you add someone to one workspace, that person sees that workspace and nothing else.

An Owner adds someone on the workspace's **Members** tab by their email address. The person is in the workspace from the first time that they sign in with that address. If they do not sign in within seven days, the invitation ends, and the Members tab says so. A sign-in after that does not let them in. To give them seven more days, add the address again. The tab shows the day that each invitation ends under its address.

A person who signs in with an email address that nobody invited sees a page that says that Catervas Cloud is open to invited people only. The page links to the waitlist and lets the person sign in with another email address.

While Catervas in the cloud is open to invited people only, each invited person starts alone:

1. A first Owner invites a new person under **Invite a new person to Catervas Cloud** on the **Members** tab. This invitation names no workspace, and it ends after seven days.
2. The person signs in, answers the first question about what Catervas will help with, and makes a workspace of their own.
3. After that, any Owner of a workspace can add the person to it on its **Members** tab. The person joins at once.

The **Members** tab adds only people who already signed in. One person can invite at most 20 people in one day.

## If an agent says it is not signed in

You can send a message to an agent whose program is not signed in yet. Then a red banner says that the agent is not signed in yet and cannot answer.

1. Press **Sign it in** on the banner. It opens that agent's own settings on the **Agent program** section, where the ways to sign in are.
2. Sign the agent in.
3. Send your message again.

The agent's settings are not the Settings at the foot of the sidebar. Those Settings belong to Catervas as a whole and have no sign-in for an agent. You can also reach an agent's settings from the "…" menu beside its name.

Hermes signs in through its own setup:

1. In the agent's settings, under **Agent program**, press **Configure Hermes provider**. The setup opens in the page.
2. Choose a provider and a model with the arrow keys and Enter.
3. Give the key or sign-in that the setup asks for.

When the setup ends, Catervas starts the agent again by itself. If nobody prepared a Hermes agent with this setup, the agent answers only "Internal error". Then Catervas says that the setup most likely did not happen, and it shows a button to the agent's settings.
