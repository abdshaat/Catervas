import { describe, expect, it } from "vitest";
import { CATALOG } from "../../daemon/src/catalog.js";
import { connectedRows, directoryItems, type HeldConnector } from "../src/directoryLogic.js";

const held = (name: string, more: Partial<HeldConnector> = {}): HeldConnector => ({
  name,
  kind: "http",
  url: `https://${name}.example/mcp`,
  secrets: [],
  signedIn: null,
  inherited: false,
  missing: [],
  ...more,
});

describe("the Connectors tab of one agent", () => {
  it("shows a library connector with the same title, description and category as the directory on Home", () => {
    const home = directoryItems({ catalog: CATALOG, skillCatalog: [] }).find((item) => item.key === "connector:notion")!;
    const [row] = connectedRows([held("notion", { signedIn: true })], CATALOG);
    expect(row).toMatchObject({ title: home.title, description: home.description, category: home.category, status: "Signed in", tone: "ready" });
  });

  it("shows a connector added by its address under Made by you, with its address", () => {
    const [row] = connectedRows([held("my-own")], CATALOG);
    expect(row).toMatchObject({ title: "my-own", description: "https://my-own.example/mcp", category: "yours", status: "Ready" });
  });

  it("says what still waits for the person: a key first, then a sign-in", () => {
    const rows = connectedRows(
      [held("a", { secrets: ["KEY"], missing: ["KEY"] }), held("b", { signedIn: false }), held("c", { secrets: ["KEY"] })],
      CATALOG,
    );
    expect(rows.map((row) => [row.name, row.status, row.tone])).toEqual([
      ["a", "Needs a key before it can be used", "waiting"],
      ["b", "Not signed in yet", "waiting"],
      ["c", "Key saved", "ready"],
    ]);
  });

  it("says when Google ended a sign-in, so that the person knows to connect again", () => {
    const [row] = connectedRows([held("gmail", { signedIn: false, signInLapsed: true })], CATALOG);
    expect(row).toMatchObject({ status: "Google ended the sign-in after seven days. Press Connect again", tone: "waiting" });
  });

  it("puts the agent's own connectors before those from its workspace, and names the workspace", () => {
    const rows = connectedRows([held("zed", { inherited: true }), held("beta"), held("alpha")], CATALOG, "Shop");
    expect(rows.map((row) => row.name)).toEqual(["alpha", "beta", "zed"]);
    expect(rows[2]!.status).toBe("Ready  ·  From the workspace “Shop”");
  });
});
