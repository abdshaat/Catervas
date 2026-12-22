# Catervas account

A Catervas account is optional. Catervas works on your computer without one, and no feature that you use today needs one.

With an account, you see your computers in one place. It also prepares email connections with Catervas's own app, in one press. See **Two ways to connect** in [Connectors and skills](/guide/connectors-and-skills#two-ways-to-connect). Without an account, you connect email with an app of your own, by numbered steps. See [Signing in to Microsoft, Google, Slack and GitHub](/guide/own-apps).

Your agents, files and chats stay on your computer in both cases.

## Sign in

You can sign in from three places:

- The page **Welcome to Catervas**. A new Catervas shows it after you press **Set up step by step** on the first page.
- The row at the foot of the sidebar, which says **Sign in** while you have no account.
- **Settings**, then **Accounts**, then **Catervas account**.

There is one path for a new account and for a known one:

1. Press **Sign in or create an account**. In Settings, the button is **Sign in**. A page of catervas.com opens in a new tab.
2. Choose Google, Microsoft or GitHub, or enter your email address to receive a 6-digit code. The page shows only the ways that are open now.
3. If the page asks, accept the terms.
4. Check the name of your computer on the page.
5. Press **Link this computer**.
6. Return to Catervas.

If you do not want an account, press **Continue without an account** on that page. Catervas does not ask again in that browser, and you can sign in later.

Sign in on the computer that runs Catervas. If you open the dashboard from another device, it does not offer the sign-in, because the sign-in must return to that computer.

If the browser is signed in to a different Catervas account, press **Use a different account** on the page of catervas.com.

Use the same way each time. Catervas does not join two ways to sign in by itself, even when both have the same email address.

After the link, the row at the foot of the sidebar shows your name or your email address. Press the row to open **Your account** or **Account settings**. In Settings, **Catervas account** shows your email address and the name of this computer.

If the tab does not open, your browser possibly blocked it. Allow new tabs for Catervas, then press **Sign in** again.

## What catervas.com keeps

- Your email address, and your name if the way that you signed in gives one. It keeps no photo.
- The name of each computer that you link, and the public half of a key that identifies it.
- The name of each [phone](/guide/phone) that you add, and the public half of its key.
- A count of the email connections that use Catervas's app, and the times of their sign-ins.

It keeps no email, no email sign-in, and no name of a workspace or an agent. The private half of the key stays on your computer. Catervas signs each request to catervas.com with it, so a copy of your sign-in is of no use on another computer.

A computer without an account sends nothing to the account service.

## Limits

Everybody with an account shares Catervas's own email apps at Microsoft and Google. These limits keep the apps working for all people:

| What | Limit |
| --- | --- |
| Computers linked to one account | 3 |
| Email connections of one account | 10 |
| New email sign-ins of one account | 10 in 24 hours |
| Renewals of email sign-ins of one account | 300 in 24 hours |
| Calls to one Outlook mailbox | 300 a minute and 20,000 in 24 hours |
| Calls to one Gmail mailbox | 120 a minute and 5,000 in 24 hours |

If an agent reaches a limit of the minute, Catervas waits for the next free place. If it reaches a limit of the day, Catervas stops the call and says when it can continue. Two agents that use the same mailbox share its limit.

An app of your own does not have these limits. Microsoft and Google apply their own limits to it.

## Your account page

**Account page** opens your page at catervas.com. On that page you can:

- See your linked computers. An account links at most 3 computers.
- Remove a computer, for example a lost laptop. That computer loses its link at its next request.
- Download a copy of your data.
- Delete your account, with every record of it.

## Sign out

1. Open **Settings**, then **Accounts**.
2. Press **Sign out…** beside **Catervas account**.
3. Confirm.

Catervas tells catervas.com to forget this computer, and it deletes the key from this computer. Email connections that use Catervas's app stop, and [your phones](/guide/phone) can no longer reach this computer. After you sign in again, open each mailbox under **Personal email** and select **Connect again**. Connections that use an app of your own continue.

## If something is wrong

- **"This computer is no longer linked to your Catervas account."** You removed this computer on your account page, or deleted the account. Press **Sign in** to link it again.
- **"Catervas could not reach catervas.com."** Catervas keeps the link and tries again later. Check your internet connection.
- **"Check the clock of this computer."** Each request carries the time, and catervas.com refuses a request that is more than two minutes wrong. Correct the clock, then try again.

## Switch the account off

To make Catervas never offer an account, start it with the setting `CATERVAS_ACCOUNTS=off`. See [Configuration](/guide/configuration).
