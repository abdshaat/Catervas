import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { needsOwnApp, type OwnAppView } from "../src/ownApps";
import { SETUP_STEPS } from "../src/OwnAppSetup";

const github = (ready: boolean, relay = false): OwnAppView => ({ provider: "github", ready, clientId: ready ? "id" : null, fixed: false, relay });

describe("the person's own app with GitHub", () => {
  it("is asked for only where this Catervas asks for one, once it knows the app is missing", () => {
    expect(needsOwnApp(true, [github(false)], "github")).toBe(true);
    expect(needsOwnApp(true, [github(true)], "github")).toBe(false);
    // A list not read yet asks for nothing.
    expect(needsOwnApp(false, [github(false)], "github")).toBe(false);
    expect(needsOwnApp(true, null, "github")).toBe(false);
  });

  it("is not asked for where Catervas's sign-in relay at catervas.com is ready", () => {
    expect(needsOwnApp(true, [github(false, true)], "github")).toBe(false);
  });

  it("has short numbered steps, which ask for no secret", () => {
    expect(SETUP_STEPS).toHaveLength(8);
    const words = renderToStaticMarkup(createElement(Fragment, null, ...SETUP_STEPS));
    expect(words).toContain("https://github.com/settings/applications/new");
    expect(words).toContain("You do not need a client secret");
  });
});
