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

let accounts: FakeAccounts;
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
/** Go to one of the three places at the bottom. */
const place = (name: string) => phone.getByRole("tab", { name: new RegExp(`^${name}`) }).click();

let count = 0;
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(shots, `${String(++count).padStart(2, "0")}-${name}.png`) });

beforeAll(async () => {
  fs.mkdirSync(shots, { recursive: true });
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
  client = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: relay.origin, phoneTimes: { waits: [200], pingMs: 5_000 } });
  const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Bakery website" });
  await client.createAgent({ name: "Bakery-agent", groupId: group.id, settings: { mode: "ask" } });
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

  // The computer shows by itself.
  await seen("Nothing waits on you").waitFor();
  await shot(phone, "phone-home");
  await place("Agents");
  await phone.getByRole("button", { name: /^Bakery-agent/ }).waitFor();
  await shot(phone, "phone-agents");
  await desk.getByText("Connected now").waitFor({ timeout: 20_000 });
  await shot(desk, "computer-phone-listed");

  // Talk to the agent.
  await phone.getByRole("button", { name: /^Bakery-agent/ }).click();
  await phone.getByLabel("New task").fill("Say **hello** to the bakery");
  await shot(phone, "phone-agent");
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
  await seen(/^You said yes: /).waitFor();
  // The steps are one line, which opens in its place.
  await phone.getByRole("button", { name: "Ran 1 command" }).click();
  await seen(/^run mkdir -p reports/).waitFor();
  await shot(phone, "phone-approved");

  // A long reply is stopped from the phone.
  await box.fill("stream 400 100");
  await phone.getByRole("button", { name: "Send", exact: true }).last().click();
  await phone.getByRole("button", { name: "Stop the reply" }).click();
  await seen("Stopped.").waitFor();

  // The agent asks a question, which waits on the first screen too.
  const ask = JSON.stringify({ questions: [{ question: "Which colour does the shop want?", kind: "choice", choices: ["Blue", "Red"] }] });
  await box.fill(`workspace-tool ask_in_chat ${ask}`);
  await phone.getByRole("button", { name: "Send", exact: true }).last().click();
  await seen("Asks you").waitFor();
  await phone.goto(app);
  await phone.getByRole("tab", { name: "Waiting on you, 1" }).waitFor();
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

  // In the dark look too.
  await phone.emulateMedia({ colorScheme: "dark" });
  await shot(phone, "phone-home-dark");
  await phone.emulateMedia({ colorScheme: "light" });

  // The account and its computer.
  await place("Computers");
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
  await seen(/^Connected to /).waitFor();
  await expect.poll(() => code.count()).toBe(0);

  expect(faults).toEqual([]);
}, 180_000);
