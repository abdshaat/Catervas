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
 * The whole way as a person goes it, in real browsers: Settings on the computer shows the code, the app (its web build,
 * at the size of a phone) pairs with it, and then talks to an agent. The daemon and the app are the real ones. The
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

it("goes from the code on the computer to a conversation on the phone, and ends with the phone removed", async () => {
  // On the computer: switch phones on and show the code.
  await desk.goto(`${client.daemon.url}/settings/accounts#token=${client.daemon.token}`);
  await desk.getByRole("switch", { name: "Let phones reach this computer" }).click();
  await desk.getByRole("button", { name: "Add a phone" }).click();
  const code = desk.getByRole("img", { name: "Code to scan with the Catervas app" });
  await code.waitFor();
  await code.scrollIntoViewIfNeeded();
  await shot(desk, "computer-code");
  // Read the code from the picture on the screen, as a camera does.
  const picture = PNG.sync.read(await code.screenshot());
  const read = jsQR(new Uint8ClampedArray(picture.data), picture.width, picture.height);
  expect(read?.data).toMatch(/^catervas-pair:1:/);

  // On the phone: the first screen, then the code. The test browser has no camera, so the text is pasted.
  await phone.goto(app);
  await phone.getByText("Your agents, from your phone").waitFor();
  await shot(phone, "phone-welcome");
  await phone.getByRole("button", { name: "Add a computer" }).click();
  await phone.getByRole("button", { name: "Paste the code as text" }).click();
  await phone.getByLabel("The code as text").fill("https://example.com");
  await phone.getByRole("button", { name: "Add this computer" }).click();
  await phone.getByText("This is not a code from Catervas.").waitFor();
  await shot(phone, "phone-wrong-code");
  await phone.getByLabel("The code as text").fill(read!.data);
  await phone.getByRole("button", { name: "Add this computer" }).click();

  // The computer shows the phone, and the code is gone.
  await phone.getByRole("button", { name: /^Bakery-agent/ }).waitFor();
  await phone.getByText("Nothing waits on you.").waitFor();
  await shot(phone, "phone-home");
  await desk.getByText("Connected now").waitFor();
  await expect.poll(() => code.count()).toBe(0);
  await shot(desk, "computer-phone-listed");

  // Talk to the agent.
  await phone.getByRole("button", { name: /^Bakery-agent/ }).click();
  await phone.getByRole("button", { name: "New thread" }).click();
  const box = phone.getByLabel("Message", { exact: true });
  await box.fill("Say **hello** to the bakery");
  await phone.getByRole("button", { name: "Send", exact: true }).click();
  // The stand-in agent says the words again, so they are there twice: the person's and the agent's.
  await expect.poll(() => phone.getByText(/to the bakery/).count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => box.inputValue()).toBe("");
  await shot(phone, "phone-thread");

  // The agent asks before it acts. The person allows it on the phone.
  await box.fill("tool");
  await phone.getByRole("button", { name: "Send", exact: true }).click();
  await seen("Asks for your approval").waitFor();
  await shot(phone, "phone-approval");
  await phone.getByRole("button", { name: /^(Allow|Yes)/ }).last().click();
  await seen("Asks for your approval").waitFor({ state: "detached" });
  await shot(phone, "phone-approved");

  // A long reply is stopped from the phone.
  await box.fill("stream 400 100");
  await phone.getByRole("button", { name: "Send", exact: true }).click();
  await phone.getByRole("button", { name: "Stop the reply" }).click();
  await seen("Stopped.").waitFor();

  // The agent asks a question, which waits on the first screen too.
  const ask = JSON.stringify({ questions: [{ question: "Which colour does the shop want?", kind: "choice", choices: ["Blue", "Red"] }] });
  await box.fill(`workspace-tool ask_in_chat ${ask}`);
  await phone.getByRole("button", { name: "Send", exact: true }).click();
  await seen("Asks you").waitFor();
  await phone.goto(app);
  await phone.getByText("Waiting on you · 1").waitFor();
  await shot(phone, "phone-waiting");
  await phone.getByRole("radio", { name: "Blue" }).click();
  await phone.getByRole("button", { name: "Send answer" }).click();
  await phone.getByText("Nothing waits on you.").waitFor();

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

  // The person removes the phone on the computer.
  await desk.getByRole("button", { name: /^Remove / }).click();
  await desk.getByRole("button", { name: "Remove", exact: true }).click();
  await seen("This phone was removed").waitFor();
  await shot(phone, "phone-removed");
  await expect.poll(() => desk.getByText("On. Add your phone to begin.").count()).toBe(1);

  expect(faults).toEqual([]);
}, 180_000);
