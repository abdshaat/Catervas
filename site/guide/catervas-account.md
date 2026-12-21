# Catervas account

A Catervas account is optional. Catervas works on your computer without one, and no feature that you use today needs one.

An account is for one purpose now: to connect an email account with Catervas's own app, in one press. See **Two ways to connect** in [Connectors and skills](/guide/connectors-and-skills#two-ways-to-connect). Without an account, you connect email with an app of your own, by numbered steps. See [Signing in to Microsoft, Google, Slack and GitHub](/guide/own-apps).

Your agents, files and chats stay on your computer in both cases.

## Sign in

1. Open **Settings**.
2. Open **Accounts**.
3. Find **Catervas account**.
4. Press **Sign in**. A page of catervas.com opens in a new tab.
5. Sign in on that page, and accept the terms if the page asks.
6. Check the name of your computer on the page.
7. Press **Link this computer**.
8. Return to Catervas.

**Catervas account** now shows your email address and the name of this computer.

If the tab does not open, your browser possibly blocked it. Allow new tabs for Catervas, then press **Sign in** again.

## What catervas.com keeps

- Your email address and your name.
- The name of each computer that you link, and the public half of a key that identifies it.
- A count of the email connections that use Catervas's app, and the times of their sign-ins.

It keeps no email, no email sign-in, and no name of a workspace or an agent. The private half of the key stays on your computer. Catervas signs each request to catervas.com with it, so a copy of your sign-in is of no use on another computer.

A computer without an account sends nothing to the account service.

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

Catervas tells catervas.com to forget this computer, and it deletes the key from this computer. Email connections that use Catervas's app stop. Connections that use an app of your own continue.

## If something is wrong

- **"This computer is no longer linked to your Catervas account."** You removed this computer on your account page, or deleted the account. Press **Sign in** to link it again.
- **"Catervas could not reach catervas.com."** Catervas keeps the link and tries again later. Check your internet connection.
- **"Check the clock of this computer."** Each request carries the time, and catervas.com refuses a request that is more than two minutes wrong. Correct the clock, then try again.

## Switch the account off

To make Catervas never offer an account, start it with the setting `CATERVAS_ACCOUNTS=off`. See [Configuration](/guide/configuration).
