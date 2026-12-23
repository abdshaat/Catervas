import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, CatalogEntry, LibraryConnector } from "../src/index.js";
import { addableBySignIn } from "../src/catalog.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * ElevenLabs stopped work on the program `elevenlabs-mcp` in August 2026 and names its hosted server in its place.
 * The library offers the hosted server. A computer whose shelf still holds the program must be able to add it too,
 * and an agent that uses the program with a key keeps it.
 */

const HOSTED = "https://api.elevenlabs.io/v1/mcp";
const PROGRAM = { kind: "stdio", name: "elevenlabs", command: "uvx", args: ["elevenlabs-mcp"], env: {}, secrets: ["ELEVENLABS_API_KEY"] };

let home: string;
let client: Client;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** The shelf of a computer that added ElevenLabs before the change. */
async function withOldShelf(use: (shelved: LibraryConnector) => Promise<void>): Promise<void> {
  const { id } = await client.call<LibraryConnector>("POST", "/api/connectors", PROGRAM);
  try {
    const shelf = await client.call<LibraryConnector[]>("GET", "/api/connectors");
    await use(shelf.find((each) => each.id === id)!);
  } finally {
    await client.destroyAll();
    await client.call("DELETE", `/api/connectors/${id}`);
  }
}

describe("the ElevenLabs connector", () => {
  it("is ElevenLabs' hosted server, signed in to through the browser, with no key", async () => {
    const catalog = await client.call<CatalogEntry[]>("GET", "/api/catalog");
    const entry = catalog.find((each) => each.name === "elevenlabs")!;
    expect(entry.connector).toEqual({ kind: "http", name: "elevenlabs", url: HOSTED, headers: {}, secrets: [], signIn: true });
    expect(addableBySignIn("elevenlabs")?.name).toBe("elevenlabs");
  });

  it("is given as the hosted server from a shelf that still holds the retired program", async () => {
    await withOldShelf(async (shelved) => {
      expect(shelved.config).toMatchObject({ kind: "http", url: HOSTED, signIn: true });
      const agent = await client.createAgent({ start: false });
      const view = await client.call<AgentView>("POST", `/api/agents/${agent.id}/connectors`, { connectorId: shelved.id, secrets: {} });
      expect(view.connectors.find((each) => each.name === "elevenlabs")).toMatchObject({ kind: "http", signIn: true });
    });
  });

  it("stays a program on the shelf when the person wrote its command themselves", async () => {
    const own = { ...PROGRAM, args: ["elevenlabs-mcp==0.9.1"] };
    const { id } = await client.call<LibraryConnector>("POST", "/api/connectors", own);
    try {
      const shelf = await client.call<LibraryConnector[]>("GET", "/api/connectors");
      expect(shelf.find((each) => each.id === id)!.config).toMatchObject({ kind: "stdio", args: own.args });
    } finally {
      await client.call("DELETE", `/api/connectors/${id}`);
    }
  });
});
