# Signing in to GitHub and email

GitHub asks each program that signs a person in to register first, as an "app". So do Google and Microsoft. Catervas on your own computer has no app of its own with any of them.

- **GitHub:** Catervas signs you in through **catervas.com**, which holds Catervas's app. You press the sign-in button and approve on GitHub's page. You can also use an app of your own, as this page shows.
- **Gmail and Outlook:** the setup of [Personal email](/guide/connectors-and-skills#personal-email) shows the steps.
- **Every other service:** the agent program makes the connection itself, and nothing passes through catervas.com. See [Connect a service](/guide/connectors-and-skills#connect-a-service).

## What passes through catervas.com

When you sign in to GitHub with Catervas's app, catervas.com gives your Catervas the app's public ID. The code that you type goes straight to GitHub. The sign-in needs renewal every few hours, and a renewal asks for the app's secret. Only catervas.com holds that secret. So your Catervas asks catervas.com to renew the sign-in, and catervas.com returns the new sign-in immediately. catervas.com keeps nothing that says who you are.

If you connect Gmail or Outlook with Catervas's app, the sign-in and its renewals go through catervas.com too. Your email does not: it goes directly between this computer and Google or Microsoft. See [Personal email](/guide/connectors-and-skills#personal-email).

Catervas asks catervas.com which sign-ins it offers only when you open or use one of them. It does not ask at each start.

If Catervas cannot reach catervas.com, you lose nothing. Catervas keeps your sign-in and tries again the next time it needs one.

Your Catervas sends catervas.com a random number with each sign-in and renewal. Catervas chooses this number one time, when it first starts. The number itself names no person and no computer. catervas.com uses it to count how often each copy of Catervas signs in and renews. If you link this computer to a Catervas account, the account keeps the number too, to know your main computer. This count stops one copy from using all that GitHub allows everyone.

## How often Catervas calls each service

Microsoft, Google and GitHub limit how often an app can call them. Everyone who signs in with Catervas's apps shares some of those limits. So Catervas counts its own calls, for each sign-in:

| Service | In any minute | In any 24 hours |
| --- | --- | --- |
| Outlook email | 300 calls, at most 2 at once | 20,000 calls |
| Gmail | 120 calls, at most 4 at once | 5,000 calls |
| GitHub sign-in codes with Catervas's app | 10 in any hour | 20 |

When Catervas uses all the calls for the minute, it waits its turn for up to 45 seconds. Then it continues. If the wait is longer than that, Catervas says how many seconds to wait. When Catervas uses all the calls for the day, the agent says so, and says when it can call again. In both cases, Catervas keeps your sign-ins. If you cancel a GitHub sign-in, the next sign-in for the same workspace or agent shows the same code again, and it does not count. GitHub sign-ins with an app of your own have no limit.

## Using an app of your own instead

If you prefer that nothing passes through catervas.com, register a free app of your own with GitHub. You do this one time, and it takes about five minutes:

1. Open **Settings**.
2. Open **Accounts**.
3. Find **Your own app**.
4. Press **Set up…** beside GitHub.
5. Follow the numbered steps that Catervas shows. A button copies each item that you paste on GitHub's page.
6. At the end, paste the app's ID.
7. Press **Save**.

From then on, Catervas signs you in to GitHub directly, with your app. Catervas also shows these steps when you press the sign-in button and catervas.com is not ready.

Catervas keeps the app's ID on this computer only. **Change…** replaces the ID, and **Forget…** removes it.

## GitHub

1. Open [GitHub's page for a new OAuth app](https://github.com/settings/applications/new) and sign in.
2. In **Application name**, type **Catervas**.
3. In **Homepage URL**, paste `https://catervas.com`.
4. In **Authorization callback URL**, paste `http://127.0.0.1`. Catervas does not use this address, but GitHub asks for one.
5. Tick **Enable Device Flow**.
6. Untick **Expire user access tokens**. A renewal of a GitHub sign-in needs the app's secret, and Catervas does not ask you for it. As a result, if this box is ticked, agents will lose GitHub after eight hours. Catervas's own app on catervas.com keeps this box ticked and renews sign-ins there.
7. Press **Register application**.
8. The app's page opens. Copy the **Client ID** and paste it into the box at the bottom of Catervas's window. You do not need a client secret.

If you belong to a GitHub organisation, possibly the organisation must approve the app before agents can reach its repositories.

## For whoever runs Catervas for others

The `CATERVAS_SIGN_IN_RELAY` setting changes the address of the sign-in service, for example to a test copy. The value `off` switches the sign-in service off, so that Catervas uses only your own apps.

Your app with GitHub can also come from the setting `CATERVAS_GITHUB_CLIENT_ID`, or from `githubClientId` in `~/.catervas/config.json`. It takes the place of an app saved in the dashboard. **Your own app** shows this app, but you cannot change it there. See [Configuration](/guide/configuration).
