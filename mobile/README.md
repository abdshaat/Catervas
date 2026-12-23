# The Catervas phone app

One app for iPhone and Android, made with Expo. It controls the agents of a Catervas that runs on the person's own computer. The guide for people is `site/guide/phone.md`.

**State:** only the accounts that the owner of Catervas opened phones for are offered phones, until after the launch. The account service tells their computers the address of the relay. The app runs in a browser of a phone's size, and its bundles for iPhone and Android are made on GitHub. It is not in a store.

## How it is built

| Part | What |
| --- | --- |
| `app/` | the screens, one file for each address |
| `src/phone.ts` | what the app knows, in memory only, and what it asks the computer |
| `app/index.tsx` | the first screen: a new thread in the workspace on the screen |
| `src/Shell.tsx`, `src/Sidebar.tsx`, `src/nav.ts` | the sidebar that a swipe opens, and the ways through the app |
| `src/Menu.tsx` | the menu that opens from a button, such as the workspaces and the agents |
| `src/places.ts`, `src/space.ts` | which workspace, which agent and which threads show |
| `src/ui.tsx`, `src/screen.tsx`, `src/drawings.tsx`, `src/theme.ts` | the parts of every screen, as the design system "Catervas dashboard" draws them |
| `src/words.ts`, `src/signBack.ts`, `src/computers.ts` | the pure parts, with tests in `test/unit` |
| `src/PlanSignIn.tsx`, `src/Services.tsx`, `src/ServicePage.tsx` | the sign-in to Claude or ChatGPT, and to the services of a workspace |
| `../packages/daemon/src/phones/phone-setup.ts` | what the computer does for those sign-ins |
| `../packages/web/src/markdownLogic.ts` | the reader of Markdown, shared with the dashboard |
| `src/keychain.ts` | the computers and keys of this phone, in the phone's keychain |
| `../packages/remote` | the encrypted channel, shared with the computer |
| `../packages/web/src/chatLogic.ts` | how events become a thread, shared with the dashboard |

The app is installed apart from the rest of the repository (`mobile/pnpm-workspace.yaml`), so that Catervas on a computer never carries the phone's libraries.

## Working on it

```sh
pnpm install && pnpm build   # at the top of the repository, for the shared packages
cd mobile && pnpm install
pnpm start                   # Expo's own server: scan its code with Expo Go or a development build
pnpm typecheck && pnpm test
pnpm bundle:web && pnpm walk # the web build, then the whole way in a browser; pictures land in walk-shots/
```

The repository keeps no PNG, so the app has no icon file here yet. The icon for the stores is made from the logo when the app is built for them.

Inside Expo Go the sign-in to an account is not offered, because the browser cannot come back to the app there. A code from the computer works. In a browser, `?code-only=1` shows the same.

The sign-in to a service ends at an address of the computer (`/api/oauth/callback`), which a phone cannot open. The page opens inside the app, which stops there, reads what the service sent and gives it to the computer. The phone never sees a sign-in's keys.

## Rules

- A conversation is never written to the phone's disk. Of what the person chose, only ids are.
- The libraries for touch and movement have the versions that Expo Go holds (`npx expo install --check`). Another version stops the app there.
- A swipe from left to right belongs to the sidebar on every screen, so no screen has another use for it.
- The app asks only for what `packages/daemon/src/phones/phone-routes.ts` allows. A new screen that needs more starts there. An older computer refuses it, so the screen says that Catervas needs an update (`src/Older.tsx`).
- The code that pairs a phone is read by the camera inside the app only, never from a link.
