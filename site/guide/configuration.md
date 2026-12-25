# Configuration

You set almost everything in the dashboard. A few settings are outside the dashboard.

| Setting | Where to set it | What it does |
| --- | --- | --- |
| `githubClientId` | `~/.catervas/config.json`, or the `CATERVAS_GITHUB_CLIENT_ID` environment variable | The public ID of your app with GitHub, which Catervas uses for [GitHub sign-in](/guide/github). Usually you do not need this setting. Catervas signs in with its app on catervas.com, or with an app that you prepare in the dashboard. See [Signing in to GitHub and email](/guide/own-apps). |
| `CATERVAS_SIGN_IN_RELAY` | Environment variable | The address of the sign-in service that signs you in with Catervas's apps. The address is `https://auth.catervas.com` unless you change it. Catervas asks it when you open a page that signs in, and when a sign-in needs a renewal. It does not ask it at its start. `off` switches the sign-in service off. |
| `CATERVAS_ACCOUNTS` | Environment variable | The address of the service for the optional [Catervas account](/guide/catervas-account). The address is `https://accounts.catervas.com` unless you change it. `off` switches the account off, and Settings then shows nothing about it. A computer with no account never contacts this service. |
| `CATERVAS_PHONE_RELAY` | Environment variable | `off` stops every connection from [phones](/guide/phone) and from [browsers at catervas.com](/guide/catervas-account#see-and-stop-other-devices) to this computer. Without this setting, catervas.com tells a signed-in computer the address. |
| `CATERVAS_CALL_LIMITS` | Environment variable | `off` switches off Catervas's limits on how often it calls Gmail and Outlook. See [Signing in to GitHub and email](/guide/own-apps). |
| `CATERVAS_HOME` | Environment variable | Moves Catervas's data folder away from `~/.catervas`. |
| `CATERVAS_UPDATE_CHECK` | Environment variable | `off` stops Catervas from asking GitHub once a day for a newer release. See [Updating Catervas](/guide/getting-started#updating-catervas). |

An example `~/.catervas/config.json`:

```json
{ "githubClientId": "Iv1.0123456789abcdef" }
```

Restart Catervas after you change any of these settings.
