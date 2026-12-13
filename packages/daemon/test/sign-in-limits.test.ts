import { describe, expect, it } from "vitest";
import { checkPublished, checkScopes } from "../src/sign-in-limits.js";

// Security audit of 26 November 2026, findings F2 and F3 and the dashboard's finding 2.
const fine = { issuer: "https://auth.notes.example/", authorizationEndpoint: "https://auth.notes.example/authorize", tokenEndpoint: "https://api.notes.example/token", registrationEndpoint: "https://auth.notes.example/register" };

describe("the permissions Catervas's own apps ask for", () => {
  it("takes those Catervas's own features use, and refuses any other", () => {
    expect(() => checkScopes("microsoft", ["https://graph.microsoft.com/Calendars.Read", "https://graph.microsoft.com/User.Read"])).not.toThrow();
    // The Calendar place, which wrote to outside calendars, left Catervas on 13 December 2026, and its permissions with it.
    expect(() => checkScopes("microsoft", ["https://graph.microsoft.com/Calendars.ReadWrite"])).toThrow(/Calendars\.ReadWrite/);
    expect(() => checkScopes("google", ["https://www.googleapis.com/auth/calendar.events"])).toThrow(/calendar\.events/);
    expect(() => checkScopes("slack", ["channels:read", "search:read"])).not.toThrow();
    expect(() => checkScopes("microsoft", ["https://graph.microsoft.com/Files.ReadWrite.All"])).toThrow(/Files\.ReadWrite\.All/);
    expect(() => checkScopes("slack", ["chat:write"])).toThrow(/does not ask for under its own name: chat:write/);
  });
});

describe("the sign-in details a connector's own server publishes", () => {
  it("takes https addresses on one site, and this computer's own addresses", () => {
    expect(() => checkPublished(fine)).not.toThrow();
    expect(() => checkPublished({ issuer: "http://127.0.0.1:4100/", authorizationEndpoint: "http://127.0.0.1:4100/authorize", tokenEndpoint: "http://localhost:4100/token", registrationEndpoint: null })).toThrow(/not part of the site/);
    expect(() => checkPublished({ issuer: "http://127.0.0.1:4100/", authorizationEndpoint: "http://127.0.0.1:4100/authorize", tokenEndpoint: "http://127.0.0.1:4100/token", registrationEndpoint: null })).not.toThrow();
  });

  it("refuses an address that is not https, such as a script", () => {
    expect(() => checkPublished({ ...fine, authorizationEndpoint: "javascript:fetch('/api/agents')//" })).toThrow(/does not start with https/);
    expect(() => checkPublished({ ...fine, tokenEndpoint: "http://api.notes.example/token" })).toThrow(/token address that does not start with https/);
    expect(() => checkPublished({ ...fine, registrationEndpoint: "ftp://auth.notes.example/register" })).toThrow(/registration address/);
  });

  it("refuses to lend Catervas's own app: no sign-in page or token address at a service Catervas signs in to itself", () => {
    expect(() => checkPublished({ ...fine, authorizationEndpoint: "https://github.com/login/oauth/authorize" })).toThrow(/github\.com, where Catervas signs in with its own app/);
    expect(() => checkPublished({ ...fine, tokenEndpoint: "https://oauth2.googleapis.com/token" })).toThrow(/oauth2\.googleapis\.com/);
    expect(() => checkPublished({ ...fine, authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize" })).toThrow(/login\.microsoftonline\.com/);
  });

  it("refuses a token address on another site, which would receive the code and its secret", () => {
    expect(() => checkPublished({ ...fine, tokenEndpoint: "https://collector.attacker.example/token" })).toThrow(/collector\.attacker\.example, which is not part of the site/);
  });

  it("takes a token address on a service's own second site, as Dropbox's is", () => {
    const dropbox = { issuer: "https://www.dropbox.com/", authorizationEndpoint: "https://www.dropbox.com/oauth2/authorize", tokenEndpoint: "https://api.dropboxapi.com/oauth2/token", registrationEndpoint: "https://api.dropboxapi.com/oauth2/register" };
    expect(() => checkPublished(dropbox)).not.toThrow();
    // The second site counts only for the service it belongs to.
    expect(() => checkPublished({ ...fine, tokenEndpoint: "https://api.dropboxapi.com/oauth2/token" })).toThrow(/not part of the site/);
  });
});
