import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { FakeAccounts } from "../../../packages/daemon/test/fake-accounts";
import { FakePhoneRelay } from "../../../packages/daemon/test/fake-phone-relay";
import { boot, tempHome, type Client } from "../../../packages/daemon/test/helpers";

/*
 * The whole way as a person goes it, in real browsers: the app (its web build, at the size of a phone) signs in to the
 * same account as the computer, finds the computer by itself, and talks to an agent. Then a second way in, with the code
 * that Settings shows. The daemon and the app are the real ones. The
 * agent is the scripted stand-in, and the relay and the account service are stand-ins that follow the same rules.
 * Each step leaves a picture in walk-shots/.
 */
const here = path.resolve(import.meta.dirname, "../..");
const shots = path.join(here, "walk-shots");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };

/** Codex as far as its version and its sign-in with a code go. The file `approved` is the person's yes on OpenAI's page. */
const jwt = (body: object) => `x.${Buffer.from(JSON.stringify(body)).toString("base64url")}.x`;
const CODEX = `#!/bin/sh
if [ "$1" = '--version' ]; then echo 'codex-cli 0.177.4'; exit 0; fi
[ "$1 $2" = 'login --device-auth' ] || exit 1
echo 'https://auth.openai.com/codex/device' >&2
echo 'WALK-12345' >&2
while [ ! -f "$(dirname "$0")/approved" ]; do sleep 0.1; done
echo '${JSON.stringify({ tokens: { access_token: jwt({ exp: 4_000_000_000 }), refresh_token: "r", id_token: jwt({ email: "sam@example.com" }), account_id: "one" } })}' > "$CODEX_HOME/auth.json"
`;
const originalPath = process.env.PATH;

let accounts: FakeAccounts;
let bin: string;
/** The workspace of the bakery. */
let shop: string;
let relay: FakePhoneRelay;
let client: Client;
let browser: Browser;
let site: http.Server;
let app: string;
let desk: Page;
let phone: Page;
const faults: string[] = [];

/** The app's web build, where every address that is no file shows the app. */
function serve(folder: string): Promise<http.Server> {
  const server = http.createServer((request, response) => {
    const asked = path.join(folder, path.normalize(decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname)));
    const file = asked.startsWith(folder) && fs.existsSync(asked) && fs.statSync(asked).isFile() ? asked : path.join(folder, "index.html");
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** The words on the screen in front. The screens behind it stay in the page, so the last one found is the one seen. */
const seen = (words: string | RegExp) => phone.getByText(words).last();
/** Draw a finger over the phone's screen, as a hand does it. */
async function swipe(from: number, to: number, y = 420): Promise<void> {
  const hand = await phone.context().newCDPSession(phone);
  const at = (x: number) => ({ touchPoints: [{ x, y }] });
  await hand.send("Input.dispatchTouchEvent", { type: "touchStart", ...at(from) });
  for (let step = 1; step <= 12; step++) await hand.send("Input.dispatchTouchEvent", { type: "touchMove", ...at(from + ((to - from) * step) / 12) });
  await hand.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await hand.detach();
}
/** The sidebar, which a swipe from left to right opens. */
async function sidebar(): Promise<void> {
  await swipe(60, 330);
  await phone.getByRole("button", { name: "Close the sidebar" }).waitFor();
}
const place = async (name: RegExp) => {
  await sidebar();
  await phone.getByRole("button", { name }).click();
  await phone.getByRole("button", { name: "Close the sidebar" }).waitFor({ state: "detached" });
};

let count = 0;
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(shots, `${String(++count).padStart(2, "0")}-${name}.png`) });

beforeAll(async () => {
  fs.mkdirSync(shots, { recursive: true });
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
  bin = tempHome();
  fs.writeFileSync(path.join(bin, "codex"), CODEX, { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  client = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: relay.origin, phoneTimes: { waits: [200], pingMs: 5_000 } });
  const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Bakery website" });
  shop = group.id;
  await client.createAgent({ name: "Bakery-agent", groupId: group.id, settings: { mode: "ask" } });
  await client.createAgent({ name: "Bakery-writer", groupId: group.id });
  // What the workspace made, and its schedule.
  await client.call("POST", `/api/groups/${group.id}/whiteboards`, {
    name: "Online orders",
    content: {
      nodes: [{ id: "client", type: "browser", label: "Shop" }, { id: "orders", type: "service", label: "Orders" }],
      edges: [{ id: "buy", from: "client", to: "orders", label: "Order bread" }],
    },
  });
  const page = await client.call<{ id: string; revision: number }>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Opening plan", emoji: "🥐" });
  await client.call("PUT", `/api/items/${page.id}/content`, { content: { markdown: "We open on **1 March**.\n\n- [x] Paint the door\n\n| Part | Days |\n| --- | --- |\n| Oven | 4 |", blocks: null }, revision: page.revision });
  await client.call("POST", `/api/groups/${group.id}/jobs`, { name: "Weekly flour order", runner: (await client.call<{ id: string }[]>("GET", "/api/agents"))[0]!.id, schedule: { days: [1], time: "09:00" }, steps: [{ key: "one", kind: "task", title: "Order", instructions: "Order the flour." }] });
  const other = await client.call<{ id: string }>("POST", "/api/groups", { name: "Bakery books" });
  const booker = await client.createAgent({ name: "Books-agent", groupId: other.id });
  // Seven threads: the sidebar shows five of them.
  for (let one = 1; one <= 7; one++) {
    const thread = await client.newSession(booker.id);
    await client.ask(booker.id, thread.id, `Count the flour of week ${one}`);
  }
  accounts.names.set("sam@example.com", "Sam");
  const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
  await fetch(accounts.confirm(url, "sam@example.com"));

  site = await serve(path.join(here, "dist"));
  app = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  browser = await chromium.launch();
  desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })).newPage();
  for (const [name, page] of [["desk", desk], ["phone", phone]] as const) {
    page.on("pageerror", (error) => faults.push(`${name}: ${error.message}`));
  }
}, 120_000);

afterAll(async () => {
  if (phone) await shot(phone, "last-phone").catch(() => {});
  if (desk) await shot(desk, "last-desk").catch(() => {});
  await browser?.close();
  site?.close();
  await client?.destroyAll();
  await client?.daemon.close();
  await relay?.stop();
  await accounts?.stop();
  process.env.PATH = originalPath;
});

it("goes from the sign-in on the phone to a conversation, and ends with the phone removed", async () => {
  // On the computer there is nothing to do: it is signed in, so phones are on.
  await desk.goto(`${client.daemon.url}/settings/accounts#token=${client.daemon.token}`);
  await desk.getByText("sign in as sam@example.com").waitFor();
  expect(await desk.getByRole("switch", { name: "Let phones reach this computer" }).getAttribute("aria-checked")).toBe("true");
  await shot(desk, "computer-ready");

  // On the phone: sign in to the same account, in a window of the browser.
  await phone.goto(`${app}/?accounts=${encodeURIComponent(accounts.origin)}`);
  await phone.getByText("Your agents, from your phone").waitFor();
  await shot(phone, "phone-welcome");
  const [page] = await Promise.all([phone.waitForEvent("popup"), phone.getByRole("button", { name: "Sign in", exact: true }).click()]);
  await page.getByRole("link", { name: "Sign in on this phone" }).click();

  // The computer shows by itself. The first screen is a new thread in its first workspace.
  await phone.getByText("What should happen on Bakery website today?").waitFor();
  await shot(phone, "phone-home");
  await desk.getByText("Connected now").waitFor({ timeout: 20_000 });
  await shot(desk, "computer-phone-listed");

  // Under the message box, only the agents of this workspace are there to choose from.
  await phone.getByRole("button", { name: /^Agent: / }).click();
  await phone.getByRole("radio", { name: /^Bakery-writer/ }).waitFor();
  expect(await phone.getByRole("radio").count()).toBe(2);
  await shot(phone, "phone-choose-agent");
  await phone.getByRole("radio", { name: /^Bakery-agent/ }).click();
  await phone.getByRole("button", { name: /^Agent: Bakery-agent/ }).waitFor();

  // The sidebar: a short swipe does not open it, a long one does, and it goes back the same way.
  await swipe(60, 90);
  await phone.getByRole("button", { name: "Close the sidebar" }).waitFor({ state: "detached" });
  await sidebar();
  await shot(phone, "phone-sidebar");
  await swipe(330, 60);
  await phone.getByRole("button", { name: "Close the sidebar" }).waitFor({ state: "detached" });
  await sidebar();

  // Another workspace, with its own agents and their newest five threads. View more shows all of them.
  await phone.getByRole("button", { name: /^Workspace: Bakery website/ }).click();
  await phone.getByRole("radio", { name: "Bakery books" }).waitFor();
  await shot(phone, "phone-workspaces");
  await phone.getByRole("radio", { name: "Bakery books" }).click();
  await phone.getByText("What should happen on Bakery books today?").waitFor();
  await sidebar();
  await expect.poll(() => phone.getByRole("button", { name: /^Count the flour of week/ }).count()).toBe(5);
  await phone.getByRole("button", { name: "View more threads of Books-agent" }).click();
  await expect.poll(() => phone.getByRole("button", { name: /^Count the flour of week/ }).count()).toBe(7);
  await shot(phone, "phone-all-threads");
  await phone.getByRole("button", { name: /^Count the flour of week 1/ }).click();
  await phone.getByRole("button", { name: "Back" }).last().click();
  await expect.poll(() => phone.getByRole("button", { name: /^Count the flour of week/ }).count()).toBe(7);
  await sidebar();
  await phone.getByRole("button", { name: /^Workspace: Bakery books/ }).click();
  await phone.getByRole("radio", { name: "Bakery website" }).click();
  await phone.getByText("What should happen on Bakery website today?").waitFor();

  // Talk to the agent.
  await phone.getByLabel("Message for a new thread").last().fill("Say **hello** to the bakery");
  await phone.getByRole("button", { name: "Send", exact: true }).last().click();
  // The first message starts the thread and opens it.
  const box = phone.getByLabel("Message", { exact: true });
  await box.waitFor();
  // The stand-in agent says the words again, so they are there twice: the person's and the agent's.
  await expect.poll(() => phone.getByText(/to the bakery/).count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => box.inputValue()).toBe("");
  await shot(phone, "phone-thread");

  // The agent asks before it acts. The person allows it on the phone.
  await box.fill("tool-long");
  await phone.getByRole("button", { name: "Send", exact: true }).last().click();
  await seen("Asks for your approval").waitFor();
  await shot(phone, "phone-approval");
  // The lasting answer has long words. The person must be able to read all of them before they press.
  const lasting = await seen(/^Yes, and don't ask again for/).boundingBox();
  expect(lasting!.x + lasting!.width).toBeLessThanOrEqual(390 - 32);
  await phone.getByRole("button", { name: "Allow", exact: true }).last().click();
  await seen("Asks for your approval").waitFor({ state: "detached" });
  await seen(/^You said yes$/).waitFor();
  // The steps are one line, which opens in its place.
  await phone.getByRole("button", { name: "Ran 1 command" }).click();
  await seen(/^run mkdir -p reports/).waitFor();
  await shot(phone, "phone-approved");

  // The / menu: the program's commands and Catervas's own, one press each.
  await phone.getByRole("button", { name: "Commands" }).last().click();
  await phone.getByRole("button", { name: /^\/hello/ }).waitFor();
  await shot(phone, "phone-commands");
  await box.fill("/hel");
  await expect.poll(() => phone.getByRole("button", { name: /^\// }).count()).toBe(2);
  await phone.getByRole("button", { name: /^\/hello/ }).click();
  await seen("hello from a command").waitFor();
  await expect.poll(() => box.inputValue()).toBe("");
  await box.fill("/model ");
  await phone.getByRole("button", { name: /^Large/ }).click();
  await seen("Model: Large, in this thread.").waitFor();
  await shot(phone, "phone-model-chosen");
  // A name that is no command does not go to the model by accident.
  await box.fill("/modle large");
  await phone.getByRole("button", { name: "Send", exact: true }).last().click();
  await seen("There is no command /modle.").waitFor();
  await shot(phone, "phone-unknown-command");
  expect(await box.inputValue()).toBe("/modle large");
  await box.fill("/logout");
  await phone.getByRole("button", { name: "Send", exact: true }).last().click();
  await seen("Use /logout in Catervas on your computer.").waitFor();
  await box.fill("");

  // A long reply is stopped from the phone.
  await box.fill("stream 400 100");
  await phone.getByRole("button", { name: "Send", exact: true }).last().click();
  await phone.getByRole("button", { name: "Stop the reply" }).click();
  await seen("Stopped.").waitFor();

  // The agent makes a document. Its card in the thread opens it, and Back leads to the thread again.
  await box.fill(`workspace-tool create_artifact ${JSON.stringify({ kind: "document", name: "Bread for the opening", emoji: "🥖", markdown: "Bake forty loaves before eight." })}`);
  await phone.getByRole("button", { name: "Send", exact: true }).last().click();
  const card = phone.getByRole("button", { name: "Open Bread for the opening, New document" });
  await card.waitFor();
  await shot(phone, "phone-artifact-card");
  await card.click();
  await seen("Bake forty loaves before eight.").waitFor();
  await shot(phone, "phone-artifact-opened");
  await phone.getByRole("button", { name: "Back" }).last().click();
  await card.waitFor();

  // The agent asks a question, which waits on the first screen too.
  const ask = JSON.stringify({ questions: [{ question: "Which colour does the shop want?", kind: "choice", choices: ["Blue", "Red"] }] });
  await box.fill(`workspace-tool ask_in_chat ${ask}`);
  await phone.getByRole("button", { name: "Send", exact: true }).last().click();
  await seen("Asks you").waitFor();
  await phone.goto(app);
  // The first screen says it, and leads there.
  await phone.getByRole("button", { name: "1 thing waits on you", exact: true }).waitFor();
  await shot(phone, "phone-home-waiting");
  await phone.getByRole("button", { name: "1 thing waits on you", exact: true }).click();
  await phone.getByRole("radio", { name: "Blue" }).waitFor();
  await shot(phone, "phone-waiting");
  await phone.getByRole("radio", { name: "Blue" }).click();
  await phone.getByRole("button", { name: "Send answer" }).click();
  await seen("You answered: Blue").waitFor();
  await seen("Nothing waits on you").waitFor();

  // The computer goes away and comes back. The phone says so, and needs no press.
  await client.call("PUT", "/api/phones", { on: false });
  await seen(/ is away$/).waitFor();
  await shot(phone, "phone-computer-away");
  await client.call("PUT", "/api/phones", { on: true });
  await seen(/ is away$/).waitFor({ state: "detached", timeout: 30_000 });

  // A thread that the person settles is on Settled.
  await place(/^Say hello to the bakery|^Say \*\*hello/);
  await phone.getByRole("button", { name: "More for this thread" }).last().click();
  await phone.getByRole("menuitem", { name: "Settle this thread" }).click();
  await phone.getByText("Bakery-agent, settled").waitFor();
  await place(/^Settled$/);
  await phone.getByRole("button", { name: /^Say / }).last().waitFor();
  await shot(phone, "phone-settled");

  // What the workspace made, and its schedule.
  await place(/^Artifacts$/);
  await phone.getByRole("button", { name: "Opening plan" }).click();
  await phone.getByText("Paint the door").waitFor();
  await shot(phone, "phone-page");
  await place(/^Artifacts$/);
  await phone.getByRole("button", { name: "Online orders" }).click();
  await phone.getByText("Shop → Order bread → Orders").waitFor();
  await shot(phone, "phone-whiteboard");
  await place(/^Schedule$/);
  const job = phone.getByRole("switch", { name: "Weekly flour order is on" });
  await job.click();
  await expect.poll(async () => (await client.call<{ on: boolean }[]>("GET", `/api/groups/${shop}/jobs`))[0]?.on).toBe(true);
  await phone.getByText(/^Next: /).waitFor();
  await shot(phone, "phone-schedule");

  // A new workspace, whose agent signs in to ChatGPT.
  await sidebar();
  await phone.getByRole("button", { name: /^Workspace: / }).click();
  await phone.getByRole("menuitem", { name: "New workspace" }).click();
  await phone.getByLabel("Name of the new workspace").fill("Bakery shop");
  await phone.getByRole("radio", { name: "ChatGPT" }).click();
  await shot(phone, "phone-new-workspace");
  await phone.getByRole("button", { name: "Make workspace" }).click();
  await phone.getByRole("button", { name: "Sign in to ChatGPT" }).click();
  await phone.getByText("WALK-12345").waitFor({ timeout: 20_000 });
  await shot(phone, "phone-sign-in-code");
  fs.writeFileSync(path.join(bin, "approved"), "");
  await phone.getByRole("button", { name: "Start in Bakery shop" }).waitFor({ timeout: 20_000 });
  await shot(phone, "phone-new-agent-ready");
  await phone.getByRole("button", { name: "Start in Bakery shop" }).click();
  await phone.getByText("What should happen on Bakery shop today?").waitFor();
  await sidebar();
  await phone.getByRole("button", { name: /^Workspace: Bakery shop/ }).click();
  await phone.getByRole("radio", { name: "Bakery website" }).click();
  await phone.getByText("What should happen on Bakery website today?").waitFor();

  // In the dark look too.
  await phone.emulateMedia({ colorScheme: "dark" });
  await shot(phone, "phone-home-dark");
  await phone.emulateMedia({ colorScheme: "light" });

  // The account and its computer.
  await place(/Computers and account$/);
  await phone.getByText("sam@example.com").last().waitFor();
  await shot(phone, "phone-computers");

  // The person removes the phone on the computer, which signs it out.
  await desk.getByRole("button", { name: /^Remove / }).click();
  await desk.getByRole("button", { name: "Remove", exact: true }).click();
  await seen(/signed out of your Catervas account/).waitFor();
  await shot(phone, "phone-signed-out");
  await phone.goto(app);
  await phone.getByText("Your agents, from your phone").waitFor();

  // The second way in: the code on the computer's screen, read from its picture as a camera does.
  await desk.getByRole("button", { name: "Add a phone with a code" }).click();
  const code = desk.getByRole("img", { name: "Code to scan with the Catervas app" });
  await code.waitFor();
  await code.scrollIntoViewIfNeeded();
  await shot(desk, "computer-code");
  const picture = PNG.sync.read(await code.screenshot());
  const read = jsQR(new Uint8ClampedArray(picture.data), picture.width, picture.height);
  expect(read?.data).toMatch(/^catervas-pair:1:/);
  await phone.getByRole("button", { name: "Use a code from the computer" }).click();
  await phone.getByRole("button", { name: "Paste the code as text" }).click();
  await phone.getByLabel("The code as text").fill("https://example.com");
  await phone.getByRole("button", { name: "Add this computer" }).click();
  await phone.getByText("This is not a code from Catervas").waitFor();
  await shot(phone, "phone-wrong-code");
  await phone.getByLabel("The code as text").fill(read!.data);
  await phone.getByRole("button", { name: "Add this computer" }).click();
  await phone.getByText("What should happen on Bakery website today?").waitFor();
  await expect.poll(() => code.count()).toBe(0);

  expect(faults).toEqual([]);
}, 240_000);
