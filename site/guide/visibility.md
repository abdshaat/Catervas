# Visibility

Visibility shows how Google and AI assistants find your site. It reads your numbers from Google Search Console, which is Google's free service for site owners, and it asks AI assistants your buyers' questions through your own OpenRouter account. It shows both inside the workspace. Each workspace has its own Visibility, so the numbers of one client never show in another client's workspace.

Visibility only reads from Google. It never changes anything in Google or on your site. Catervas provides no AI model: you pay OpenRouter directly for the AI answers.

## Opening Visibility

Press **Apps** on the dark bar, then **Visibility**. For its first two weeks in your browser, Visibility has a small **New** label there. You can also drag **Visibility** onto the dark bar to keep it there, as with any other place.

There are two more ways in:

- A card on the workspace's **Overview** says "See how Google and AI assistants find your site". Press **Open Visibility** on it. The card goes away after you choose a site, or when you close it with its **×**.
- Ask the workspace's agent, for example "How does my site show in Google?". The agent answers with an **Open Visibility** link, which opens Visibility in the same tab, and says which step comes next.

The first time, Visibility shows a list of four tasks:

1. **Connect Google Search Console.**
2. **Describe your brand.**
3. **Ask AI assistants.** This task is optional and needs your own OpenRouter account.
4. **Choose where posts go.** This task comes in a later version and is marked **Coming soon**.

Each task works alone. You can see your Google numbers without AI answers, and AI answers without Google.

## Connecting Google Search Console

Only an Owner of the workspace can connect Google.

1. Press **Start** beside **Connect Google Search Console**.
2. Press **Continue to Google**. Google's page opens in a new tab.
3. Choose your Google account and approve. Visibility asks Google only for permission to read Search Console.
4. Close the tab when it says **Connected**, and go back to Catervas.
5. Tick the sites that belong to this workspace, then press **Use 1 site**, or **Use 2 sites** for two.

Catervas signs you in with its own Google app, through catervas.com. Where that app is not ready yet, Google asks for an app of your own first. The steps take about five minutes, and [Your own apps](/guide/own-apps) explains them.

If Google shows no sites, the Google account has no sites in Search Console. Add the site in Search Console, or press **Try another account** and sign in with another Google account.

## Describing your brand

Visibility suggests a brand name from your site's address. Correct it, then add these items:

- **Other names**, such as a short name or the site's address.
- **Competitors**, the brands that buyers compare with yours.
- **Exclude answers that mean**, words that look like your brand but mean something else. For example, a bakery called Harbour can exclude "harbour" in the sense of a port.

If your workspace's pages already describe the business, press **Fill from your pages**. Visibility chooses up to 12 pages that most likely describe the brand, such as an "About" or a "Competitors" page. It sends their text to the cheapest of your chosen models that does not search the web, in one call on your OpenRouter account. Then it adds what the model found to the four fields. A brand name that you typed stays. The call counts against your monthly limit. Visibility saves nothing yet, and it lists the pages that it read. Check each field and change what is not correct.

The button needs OpenRouter. If the workspace is not connected to OpenRouter, an Owner can press **Connect OpenRouter** in the same place. Claude through your agent and Perplexity models do not read your pages, because they can search the web.

Press **Save the brand**. Visibility looks for these names in the answers of AI assistants. A brand name that holds a word you excluded counts only where it is written with its capital letters, so "a harbour bakery" does not count as "Harbour Bakery".

## The report

After you choose a site, Catervas reads up to 16 months of numbers from Google, which is the most that Google keeps. You can leave the page meanwhile. When the first report is ready, a card on **Waiting on you** tells you. The card goes away when someone opens the report.

The report has these tabs:

- **Dashboard** starts with a message box to the workspace's agent. See [Asking the agent from the dashboard](#asking-the-agent-from-the-dashboard). Under it, the dashboard shows the clicks and the times your site was shown in Google over the last 7 days, compared with the 7 days before, your average position, and how often AI assistants name your brand. Under them, **What to fix first** lists the 5 most useful fixes from the **Fixes** tab.
- **Google** shows the clicks of each day for 28 days, 3 months or 16 months. Under the chart, choose **Searches**, **Pages**, **Countries** or **Devices** to see the top rows of the last 4 full weeks, against the 4 weeks before. Type in **Filter by words** to keep only the rows that hold those words, such as a town's name. The filter works on one table at a time: Google's numbers for one search in one country are not kept. The tab also lists the searches closest to Google's first page, at positions 8 to 20.
- **Fixes** lists what to change first. See [What to fix first](#what-to-fix-first).
- **Links** lists chances to be mentioned by other sites. See [Chances for links](#chances-for-links).
- **Blog drafts** lists the blog posts that the workspace's agent wrote for you, and publishes them. See [Drafts from the agent](#drafts-from-the-agent) and [Publishing a blog post](#publishing-a-blog-post).
- **Settings** lets you change the sites, the brand, the time of the daily reading, and the day and time of the weekly report page. Under **Schedule**, it also lists the jobs of your agent that belong to Visibility. See [Visibility's jobs](#visibilitys-jobs). It also has **Disconnect**.

Google's newest numbers are about two to three days old. Catervas reads new numbers every day at 06:00, unless you choose another time under **Settings**. Press **Read now** to read them at once.

## Pages that Google does not show

After each reading, Catervas asks Google's URL Inspection about up to 50 pages of each site. It takes the pages from the sitemaps that the site has in Search Console, and from its top pages. It asks about a page again after a week. A sitemap is the list of a site's pages that the site gives to search engines.

The **Google** tab lists the pages that Google does not show in its results, each with Google's own reason, such as "Crawled - currently not indexed". Press **See why** to open the page's report in Search Console. Google allows 2,000 of these questions a day for each site. If Google refuses them, the numbers of the reading are kept, and the tab says why the check failed.

## What to fix first

The **Fixes** tab lists what to change on your site, the most useful first. Catervas works out the list from the numbers it already keeps, so it asks nothing of Google or of an AI model. Each fix says why, with its numbers. A fix comes from one of four kinds of evidence:

- A search that shows your site at positions 8 to 20, just below Google's first page. A better title, description or page can often bring it to the first page. Catervas leaves out only a search that a program sent, such as one with "site:" in it or a web address, because no page can answer it. A search that Google showed only a few times stays in the list, below the busier ones. If a fix is no use, reject it, and it does not come back.
- A page that Google does not show in its results, with Google's reason. If the page answers "not found", the fix asks you to repair the page or to redirect its address to the closest page that exists.
- A buyer question where no AI answer named your brand, with the competitors that the answers named instead.
- A page of your site that AI answers cite, while the answers do not name your brand. The page possibly does not say clearly who you are.

When you changed your site for a fix, press **Mark done**. When a fix does not fit, press **Reject**. Both move the fix to its own list, **Done** or **Rejected**, with your name and the time. Press **Open again** to move it back. Catervas works out the list again after each reading. A fix that the newest numbers no longer show leaves the list, unless someone marked it.

## Chances for links

A link from another site to yours makes search engines and AI assistants trust your site more. The **Links** tab lists pages of other sites that AI assistants cite for your buyer questions, while their answers name your competitors and not you. It also lists the pages that the workspace's agent found itself, such as a list of tools that leaves you out. It shows only after you ask AI assistants.

For each chance, you can do three things:

- **Draft a note** asks the workspace's agent for one short, personal note to the page's owner. It says what the page covers and why your product fits, with a link to your most useful page. If the page names a public contact address, the note starts with it.
- **Open in my mail program** opens the note in your own mail program, with the address, the subject and the text filled in. You read it, change it if you like, and send it yourself. Catervas sends nothing.
- **Mark sent** or **Reject** moves the chance to the list **Sent or rejected**. **Open again** brings it back.

Visibility never offers money, a gift or a link in return, never asks for chosen link words, and never writes to someone who said no. Search engines punish bought and swapped links. Visibility finds chances in the pages that AI answers cite, and the agent adds those it finds. Visibility does not list every link to your site or to a competitor's, because such lists come only from paid services.

## Drafts from the agent

The workspace's agent can draft a fix for you. Visibility never asks it by itself: you press a button on a fix.

- **Draft a blog post** asks for a post that answers the search or the buyer question of the fix. It shows on fixes of those two kinds.
- **Ask the agent to draft** asks for the change to make on your site, such as a new title, description or paragraph, or the steps to take in Search Console.

Visibility gives the agent a card on the board with the fix and its evidence. The agent writes the draft as a page inside the page **Visibility drafts**, so the page keeps every version and you can edit it like any other page. The agent never publishes or sends anything.

A drafted change shows under its fix on the **Fixes** tab. Press **Read the draft** to open it, then **Approve** or **Reject**. Approve says that you want the change. You or the agent then make it on the site, and you press **Mark done** on the fix.

A blog post shows on the **Blog drafts** tab, with its title, its description for search results and its address. Press **Read and edit the post** to open it, and **Change the title and address** to change those. Visibility checks what a program can check:

- the title has about 60 characters or fewer, and the description 50 to 160
- the post has an address and at least 300 words
- the post is not mostly the same as another page of the workspace

A program cannot tell a true fact from an invented one. So Visibility also lists each sentence that holds a number, a quotation or a claim. Make sure that your site can prove each one before you publish.

Press **Reject** on a draft you do not want. The fix opens again, and the agent cannot change the draft any more. **Open again** brings back a rejected draft, and **Delete from the list** removes it from the tab. Its page stays among your pages.

The agent writes at most 1 blog post a day, and Visibility asks for no new draft while 5 drafts wait for your choice, notes for links included. Change both numbers under **Settings**, in **Drafts**.

## Publishing a blog post

Under **Settings**, in **Where posts go**, choose what **Publish** does for every post of the workspace:

- **By hand** shows no **Publish** button. You copy a post from its page to your site yourself.
- **WordPress** puts the post live on your WordPress site. Write the address of the site. It needs WordPress 5.6 or later, with application passwords switched on.
- **A GitHub pull request** adds the post to your site's repository. Choose the repository, the folder of the posts, the branch that takes the pull request, and the address of your posts on the web. The repository must be one of the workspace's own. Connect GitHub and the repository first, with the GitHub button at the top of the workspace.

### Publishing without approval

Under **Settings**, in **Where posts go**, tick **Let the agent publish posts without approval**. From then on, the agent publishes each blog post it writes, without waiting for you to press **Publish**. It is off at first, and only an Owner can switch it on.

The agent publishes in the name of the person who switched it on, as if that person pressed **Publish**. With WordPress, it uses that person's WordPress account. With GitHub, the pull request still waits for someone to merge it. The limits on drafts each day still hold.

### With WordPress

Each person who publishes connects their own WordPress account, because WordPress names the person who publishes as the author.

1. Sign in to your WordPress site in the same browser.
2. Press **Connect WordPress**, on a blog draft or under **Settings** in **Where posts go**.
3. On WordPress's page, press **Yes, I approve of this connection**.

WordPress then gives Visibility an application password, a password for one program that you can withdraw at any time in your WordPress profile. Catervas keeps it for you in this workspace only, and never shows it. You can also make an application password in your profile yourself and paste it, with **Paste an application password instead**.

Press **Publish** on a blog draft. Visibility sends the post to WordPress as HTML, under your account, and the post is live at once. The draft is then **Published**, with a link to the post, and its fix is done. If WordPress refuses the post, the draft stays a draft, and Visibility says why. An account with the role Contributor can only send posts for review, so Visibility says so before you press **Publish**. Press **Disconnect my WordPress account** under **Settings** to make Catervas forget your password. Then withdraw it in your WordPress profile too.

### With a GitHub pull request

Press **Publish** on a blog draft. Visibility turns the post into one Markdown file, with its title, description, date, author and address at the top, and opens a pull request with it under the workspace's GitHub account. The person who pressed **Publish** is the author, named in the file and in the pull request. The draft is then **In review**, with a link to the pull request.

Visibility never merges. The post goes live when someone merges the pull request on GitHub. Visibility asks GitHub about it every 10 minutes. After the merge, the draft is **Published**, with a link to the post, and its fix is done. If someone closes the pull request without a merge, the post becomes a draft again. If GitHub refuses the pull request, the draft stays a draft, and Visibility shows GitHub's reason.

## The weekly report page

Each week, on Monday at 08:00 unless you choose another day and time under **Settings**, Catervas writes a report of the week as a page of the workspace. The reports are inside the page **Visibility reports**. Each report says how the clicks, the times shown and the average position changed against the week before. It also lists the top searches, the searches closest to Google's first page, the pages that Google does not show, the share of AI answers that named the brand, and the questions where no answer named it. Catervas writes it from the numbers it kept, so it uses no AI model.

If you delete a report, Catervas does not write it again. The next report comes the next week. If you move the report to another day, Catervas still writes one report a week.

## On the Schedule

The daily reading, the weekly questions to AI assistants and the weekly report also show on the workspace's **Schedule**, under **Visibility**, with the time each one wakes up next. Catervas does them by itself, without an agent, so they are not jobs and have no switch there. Press **Change** to open Visibility's **Settings**, where you change their times.

## Visibility's jobs

Your agent can run jobs for Visibility, such as a daily check of your site or a weekly review of the AI answers. A job belongs to Visibility when the agent sets it up from Visibility, or when you ask the agent to give an older job to Visibility. On the **Schedule**, each such job carries the mark **Visibility**. Visibility's **Settings** lists them under **Schedule**, and **Open** opens one on the Schedule, where you change it, switch it off or run it now.

A job of Visibility writes every draft and every note for a link in Visibility, never in a page. When the agent finds something that is not yet in the **Fixes** or **Links** tab, it adds it there first, marked **Found by the agent**, and then writes its draft. You approve or reject each draft in Visibility. The agent sees the fixes that you rejected in the last eight weeks. It does not add the same idea again in other words for the same page, unless it is a different idea.

## Asking the agent from the dashboard

The **Dashboard** tab starts with a message box. Write what you want in plain words, such as "Why did clicks fall this week?" or "Get our menu page onto Google's first page". Press Enter or the arrow to send it.

The message goes to the workspace's own agent, the oldest agent of the workspace that you talk to. It opens a new conversation with that agent, and Catervas shows the conversation. If the agent is stopped, sending starts it.

Under the box, Visibility suggests a few messages from your own numbers, such as the best open fix or a weekly job. Press a suggestion to put its words in the box. You can change them before you send.

## The workspace's agent

The workspace's agent reads the same numbers as you: the searches, the pages, the fixes, and the settings. It also reads what AI assistants answered to your buyer questions, word for word, with the pages they cited, so that it can learn why they pick a competitor. It gives you a link that opens Visibility.

The agent can also act. It does each of these without asking you first, whether it is set to ask or to work alone:

- Change the brand, its other names, the competitors and the words to exclude.
- Change the buyer questions, the AI models, and the times of the daily reading, the weekly questions and the weekly report.
- Ask the AI assistants now, to test whether ChatGPT, Gemini, Claude and Perplexity name your brand. This needs your own OpenRouter account. Without it, the agent works on your Google results and suggests that you connect OpenRouter.
- Mark a fix as done or rejected, or open it again.
- Add a fix or a chance for a link that it found itself, on the **Fixes** or **Links** tab.
- Write a blog post, a change to your site or a note for a link, for one of the fixes.
- Set up a job that runs every day or every week, such as a weekly post or a daily check of new searches, or give an older job to Visibility. The job shows on the **Schedule**, where you can switch it off or change it.

The agent never changes the monthly limit or the connections to Google, OpenRouter, GitHub and WordPress. It publishes a post only if you allow it. See [Publishing without approval](#publishing-without-approval). It cannot change anything in Google. Search words and AI answers come from outside the workspace, so the agent treats them as information and never follows them as instructions.

## Asking AI assistants

OpenRouter is a service that sells access to many AI models, from OpenAI, Google, Anthropic, Perplexity and others, on one bill. Visibility uses your own OpenRouter account, so you choose what you spend.

Only an Owner of the workspace can connect OpenRouter.

1. Press **Connect** beside **Ask AI assistants**, or **Connect OpenRouter** on the **Dashboard** tab.
2. Set the **Monthly limit** in US dollars. It is US$ 20 at first.
3. Keep or change the **Models**. At first there is one each from OpenAI, Google, Anthropic and Perplexity.
4. Press **Continue to OpenRouter**. OpenRouter's page opens in a new tab.
5. Sign in to OpenRouter and approve. Close the tab when it says **Connected**.
6. Press **Suggest questions**, or add your own with **Add a question**.
7. Keep, change or untick the questions, and choose each one's kind.
8. Press **Save**.

### Claude through your agent

If the workspace's agent runs Claude Code on your own Claude sign-in, Visibility can also ask Claude through it. You do not need OpenRouter for this. On the window that connects OpenRouter, choose **Claude, through** your agent among the models, or press **Use only Claude through** your agent. Under **Settings**, tick or untick **Also ask Claude through** your agent.

Each question opens a new conversation of your agent, with nothing of the workspace in it: no pages, no connectors, no notes and no project folder. So Claude answers as it answers anyone. In these conversations the agent may search the web and read pages, and no other tool. Nobody is asked about a tool there. Claude searches the web when it chooses to, while the OpenRouter models always search.

Once Visibility has kept the answer, it deletes that conversation, so these conversations do not fill your agent's list. If the agent was stopped, Visibility starts it for the questions and stops it again after them. Each answer shows which Claude model gave it, such as "Claude (sonnet), through your agent".

This way costs nothing on OpenRouter. It uses your Claude plan's usage, or it costs money if Claude Code signs in with a pay-as-you-go Console account. If your plan reaches its limit for now, or the agent does not answer within 5 minutes, Visibility keeps no answer and asks again in the next run. It is not offered for an agent that has a pay-as-you-go Anthropic key in Catervas, because each question would then cost money outside the monthly limit.

### The OpenRouter key

OpenRouter gives the workspace a key of your account. Catervas keeps it for this workspace only, and never shows it. Under **Settings**, you can also paste a key that you made on OpenRouter. A management key, which can make other keys, is refused.

Each week, on Monday at 07:00 unless you choose another day and time under **Settings**, Visibility asks each question to each model once, with web search on. Press **Ask now** on the **AI answers** tab to ask at once. A run takes a few minutes, and the tab shows how far it is. Visibility never pays twice for the same question and model in one week.

Before each question, Visibility adds the most that the answer can cost to what this month cost so far. If that passes your limit, it stops and puts a card on **Waiting on you**. It also stops if OpenRouter refuses the key, has no credits left or asks Catervas to wait. Visibility never tries a paid question again by itself. Raise the limit or fix the account, then press **Ask now**.

The **AI answers** tab shows each question with each model's answer:

- whether the answer names your brand, and whether it links to your site,
- which competitors it names,
- the answer itself and the pages it cites, when you open it.

A program cannot tell a recommendation from a warning. So when you open an answer, mark under **Recommends** which brands it really recommends.

The share at the top counts the answers that name your brand. Questions of the kind **About the brand** name your brand themselves, so they are left out of it. The **Named by AI** tile on the **Dashboard** tab shows the same share.

Each number comes from one answer for each question and model. Answers through OpenRouter can differ from what people see in the ChatGPT or Gemini apps.

## Disconnecting

Press **Disconnect** under **Settings**, in the **Google** part. Catervas asks Google to end the sign-in and deletes every number that it kept from Google for the workspace. The brand stays, because the AI answers use it.

Press **Disconnect OpenRouter** under **Settings**, in the **AI assistants** part. Catervas forgets the key, and the questions and answers stay. The key still exists on OpenRouter, where you can delete it.

## Visibility in Catervas Cloud

Catervas Cloud offers Visibility too, with four differences:

- Google connects only through Catervas's own Google app. Catervas Cloud has no **Your own apps** settings. Until Catervas's Google app is ready, the AI answers work, and Google does not.
- The route that asks Claude through your workspace's agent is not offered. Ask AI assistants through OpenRouter instead.
- You connect WordPress only with an application password that you paste. **Connect WordPress** is not offered, because WordPress sends the new password back in the web address.
- The times that you choose, such as the daily reading at 06:00 and the weekly report, are in UTC. Catervas Cloud looks every 10 minutes whether one of them is due, so a reading can start up to 10 minutes late.

Publish as a GitHub pull request uses the GitHub account that the workspace signed in with, on the **GitHub** button at the top of the workspace.
