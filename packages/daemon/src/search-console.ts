import type { ConnectorConfig } from "@catervas/core";
import { CatervasError } from "./errors.js";
import type { McpTool } from "./mcp-server.js";
import { SEARCH_CONSOLE_SCOPE } from "./sign-in-limits.js";
import { shortWait } from "./signed-in-request.js";
import type { Secrets } from "./vault.js";

/**
 * Google Search Console, read for an agent (card kcard_0366a13b5e). Google runs no connector of its own that Catervas
 * may pass an agent's requests to, so Catervas answers the agent's Search Console tools itself and turns each into a
 * request to Google, with the sign-in of whoever holds the connector: on a person's own computer the workspace or one
 * agent, in the cloud always the workspace. Only reading is offered: the sites, their search numbers, their sitemaps
 * and Google's inspection of one page.
 *
 * The agent gets every number Google gives (owner, 8 December 2026: never limit the agent's SEO work): any dates,
 * dimensions, filters, row limit and start row are passed on to Google as asked, and Google's rows come back whole.
 *
 * Google's reference: https://developers.google.com/webmaster-tools/v1/api_reference_index
 */

/** The connector's name, which is also its name in the library and under its holder. */
export const SEARCH_CONSOLE = "search-console";
/** Google's address for the Search Console service. */
export const SEARCH_CONSOLE_URL = "https://www.googleapis.com/webmasters/v3";
/** Google's address for URL Inspection, which sits on another host than the rest of Search Console. */
export const URL_INSPECTION_URL = "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";
/** The name a workspace's Search Console sign-in for Visibility was kept under, until the connector took it over. */
export const VISIBILITY_SIGN_IN = "visibility-search-console";

/** The connector as the library gives it and as a workspace is given it when its Visibility sign-in is copied. */
export const SEARCH_CONSOLE_CONNECTOR: ConnectorConfig = {
  kind: "http",
  name: SEARCH_CONSOLE,
  url: SEARCH_CONSOLE_URL,
  headers: {},
  secrets: [],
  signIn: true,
  google: { scopes: [SEARCH_CONSOLE_SCOPE], service: "search-console" },
};

/** URL Inspection's address for a service address: Google's own, or the same host's for a stand-in in the tests. */
export function inspectionUrlFor(serviceUrl: string): string {
  return serviceUrl.replace(/\/$/, "") === SEARCH_CONSOLE_URL ? URL_INSPECTION_URL : `${new URL(serviceUrl).origin}/v1/urlInspection/index:inspect`;
}

export const SEARCH_CONSOLE_INSTRUCTIONS = `This connector reads Google Search Console for the Google account it was signed in with: the sites the account can see, how each one shows in Google Search (clicks, impressions, click rate and position, for any dates and broken down by search, page, country, device, day and more), its sitemaps, and Google's view of one page. It cannot change anything in Search Console.
Name a site exactly as list_sites gives it, such as https://example.com/ or sc-domain:example.com. Dates are days in the form YYYY-MM-DD. Google keeps about 16 months of numbers, and the newest two or three days can still change.
Google gives at most 25,000 rows in one answer. To read more, ask again with start_row set to the number of rows read so far.`;

const SITE = {
  type: "string",
  description: "The site exactly as list_sites names it, such as https://example.com/ (with its last slash) or sc-domain:example.com.",
};
const DAY = { type: "string", description: "A day in the form YYYY-MM-DD." };

export const SEARCH_CONSOLE_TOOLS: readonly McpTool[] = [
  {
    name: "list_sites",
    description: "List the sites this Google account can see in Search Console, each with the account's permission there. A site with the permission siteUnverifiedUser gives no numbers.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "query_search_analytics",
    description:
      "Read how a site shows in Google Search for any span of days: clicks, impressions, click rate (ctr) and average position, as totals or broken down by the dimensions you name. Every option of Google's own query is offered, and the rows come back as Google gives them.",
    inputSchema: {
      type: "object",
      properties: {
        site: SITE,
        start_date: { ...DAY, description: "The first day, in the form YYYY-MM-DD." },
        end_date: { ...DAY, description: "The last day, in the form YYYY-MM-DD." },
        dimensions: {
          type: "array",
          items: { type: "string" },
          description:
            'What to break the numbers down by, in this order: any of "query" (the words searched), "page", "country", "device", "date", "searchAppearance" and "hour". Left out, one row of totals.',
        },
        type: {
          type: "string",
          description: 'Which results to count: "web" (left out, the same), "image", "video", "news", "discover" or "googleNews".',
        },
        filters: {
          type: "array",
          description: "Keep only the rows that match every one of these filters.",
          items: {
            type: "object",
            properties: {
              dimension: { type: "string", description: 'The dimension to filter on, such as "query", "page", "country", "device" or "searchAppearance".' },
              operator: {
                type: "string",
                description: 'How to compare: "contains" (left out, the same), "equals", "notContains", "notEquals", "includingRegex" or "excludingRegex".',
              },
              expression: { type: "string", description: "The words, address, country code (such as usa) or device (such as MOBILE) to compare with." },
            },
            required: ["dimension", "expression"],
          },
        },
        aggregation: {
          type: "string",
          description: 'How Google adds the numbers up: "auto" (left out, the same), "byPage" or "byProperty".',
        },
        data_state: {
          type: "string",
          description: 'Which days to include: "final" (left out, only finished numbers), "all" (also the newest numbers, which can still change) or "hourly_all" (with the dimension hour).',
        },
        row_limit: { type: "integer", minimum: 1, description: "How many rows to give. Left out, Google gives 1,000. Google gives at most 25,000 at once." },
        start_row: { type: "integer", minimum: 0, description: "The first row to give, counted from 0, to read on after an earlier answer. Left out, 0." },
      },
      required: ["site", "start_date", "end_date"],
    },
  },
  {
    name: "list_sitemaps",
    description: "List the sitemaps that were sent to Search Console for a site, with when Google last read each one, how many addresses it holds, and its warnings and errors.",
    inputSchema: {
      type: "object",
      properties: {
        site: SITE,
        sitemap_index: { type: "string", description: "The address of a sitemap index, to list only the sitemaps inside it." },
      },
      required: ["site"],
    },
  },
  {
    name: "inspect_url",
    description:
      "Ask Google how it sees one page of a site: whether the page is in Google's index and why not, when Google last read it, the address Google chose as the main one, and what it found for mobile use and rich results. Google allows about 2,000 of these a day for each site.",
    inputSchema: {
      type: "object",
      properties: {
        site: SITE,
        url: { type: "string", description: "The full address of the page, which must be part of the site." },
        language: { type: "string", description: "The language for Google's messages, such as en-US (left out, the same) or de-DE." },
      },
      required: ["site", "url"],
    },
  },
];

/** One request to Search Console: the method, the path under the service's address or the inspection, and what to send. */
export type SearchConsoleRequest = (method: "GET" | "POST", path: string | { inspection: true }, options?: { query?: Record<string, string>; body?: unknown }) => Promise<any>;

/**
 * A request to Search Console with a sign-in from `target`, which gives the service's address and the short-lived key,
 * renewed first when asked, or null when nobody is signed in. A key that Google refuses is renewed once and the
 * request tried again, and a short wait that Google asks for is waited. Google's own message comes back to the agent
 * with each refusal.
 */
export function searchConsoleRequest(options: {
  target: (forceRenew: boolean) => Promise<{ url: string; accessToken: string } | null>;
  /** What a missing or refused sign-in says, which tells the person how to sign in again. */
  signedOut: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}): SearchConsoleRequest {
  const send = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((settle) => setTimeout(settle, ms)));
  return async (method, path, { query, body } = {}) => {
    const call = async (forceRenew: boolean): Promise<Response | null> => {
      const target = await options.target(forceRenew);
      if (!target) return null;
      const base = target.url.replace(/\/$/, "");
      const url = new URL(typeof path === "string" ? `${base}${path}` : inspectionUrlFor(base));
      for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
      try {
        return await send(url, {
          method,
          headers: { authorization: `Bearer ${target.accessToken}`, accept: "application/json", ...(body !== undefined && { "content-type": "application/json" }) },
          ...(body !== undefined && { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        throw new CatervasError(502, "Catervas could not reach Google Search Console.");
      }
    };
    let response = await call(false);
    // Google says the short-lived key has run out: renew it once and try again.
    if (response?.status === 401) response = await call(true);
    // Google asks for a few seconds' rest: wait as it says, and ask once more.
    if (response?.status === 429) {
      const wait = shortWait(response);
      if (wait !== null) {
        await sleep(wait);
        response = await call(false);
      }
    }
    if (!response) throw new CatervasError(401, options.signedOut);
    const data: any = await response.json().catch(() => null);
    if (response.ok) return data ?? {};
    const said = typeof data?.error?.message === "string" ? ` Google said: ${data.error.message}` : "";
    if (response.status === 401) throw new CatervasError(401, `${options.signedOut}${said}`);
    if (response.status === 404) throw new CatervasError(404, `Google found no such site, sitemap or page in Search Console.${said}`);
    if (response.status === 403) throw new CatervasError(403, `Google refused this request: this account has no permission for that site in Search Console, or the page is not part of the site.${said}`);
    if (response.status === 429) throw new CatervasError(429, `Google asks Catervas to wait before asking Search Console again.${said}`);
    if (response.status === 400) throw new CatervasError(400, `Google could not read this request.${said}`);
    throw new CatervasError(502, `Google Search Console could not answer (${response.status}).${said}`);
  };
}

function text(value: unknown, name: string, required = false): string | undefined {
  if (value === undefined || value === null || value === "") {
    if (required) throw new CatervasError(400, `"${name}" is needed.`);
    return undefined;
  }
  if (typeof value !== "string") throw new CatervasError(400, `"${name}" must be text.`);
  return value;
}

function day(value: unknown, name: string): string {
  const given = text(value, name, true)!;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(given) || Number.isNaN(Date.parse(`${given}T00:00:00Z`))) {
    throw new CatervasError(400, `"${name}" must be a day in the form YYYY-MM-DD, such as 2026-12-01.`);
  }
  return given;
}

function wholeNumber(value: unknown, name: string, least: number): number | undefined {
  if (value === undefined || value === null) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < least) throw new CatervasError(400, `"${name}" must be a whole number of ${least} or more.`);
  return number;
}

function sitePath(args: Record<string, unknown>): string {
  return `/sites/${encodeURIComponent(text(args.site, "site", true)!)}`;
}

/** The body of a Search Analytics query, with every option the agent gave passed on to Google as it is. */
function queryBody(args: Record<string, unknown>) {
  const startDate = day(args.start_date, "start_date");
  const endDate = day(args.end_date, "end_date");
  if (endDate < startDate) throw new CatervasError(400, '"end_date" must not come before "start_date".');
  const dimensions = args.dimensions;
  if (dimensions !== undefined && (!Array.isArray(dimensions) || !dimensions.every((each) => typeof each === "string"))) {
    throw new CatervasError(400, '"dimensions" must be a list of words, such as ["query", "page"].');
  }
  const filters = args.filters;
  if (filters !== undefined && (!Array.isArray(filters) || !filters.every((each) => each && typeof each === "object" && typeof each.dimension === "string" && typeof each.expression === "string"))) {
    throw new CatervasError(400, '"filters" must be a list, each with a "dimension" and an "expression".');
  }
  const rowLimit = wholeNumber(args.row_limit, "row_limit", 1);
  const startRow = wholeNumber(args.start_row, "start_row", 0);
  const type = text(args.type, "type");
  const aggregation = text(args.aggregation, "aggregation");
  const dataState = text(args.data_state, "data_state");
  return {
    startDate,
    endDate,
    ...(dimensions !== undefined && { dimensions }),
    ...(type && { type }),
    ...(filters !== undefined &&
      (filters as { dimension: string; operator?: string; expression: string }[]).length > 0 && {
        dimensionFilterGroups: [
          {
            groupType: "and",
            filters: (filters as { dimension: string; operator?: unknown; expression: string }[]).map((each) => ({
              dimension: each.dimension,
              operator: typeof each.operator === "string" && each.operator !== "" ? each.operator : "contains",
              expression: each.expression,
            })),
          },
        ],
      }),
    ...(aggregation && { aggregationType: aggregation }),
    ...(dataState && { dataState }),
    ...(rowLimit !== undefined && { rowLimit }),
    ...(startRow !== undefined && { startRow }),
  };
}

/** Answer one of the Search Console tools. */
export async function callSearchConsoleTool(request: SearchConsoleRequest, name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "list_sites": {
      const answer = await request("GET", "/sites");
      return { sites: (answer.siteEntry ?? []).map((each: any) => ({ site: each.siteUrl, permission: each.permissionLevel })) };
    }
    case "query_search_analytics": {
      const body = queryBody(args);
      const answer = await request("POST", `${sitePath(args)}/searchAnalytics/query`, { body });
      const dimensions = (body.dimensions ?? []) as string[];
      const rows = (answer.rows ?? []).map((row: any) => {
        const keys: Record<string, string> = {};
        (row.keys ?? []).forEach((key: string, index: number) => (keys[dimensions[index] ?? `key${index + 1}`] = key));
        return { ...keys, clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position };
      });
      const asked = body.rowLimit ?? 1000;
      return {
        rows,
        ...(answer.responseAggregationType && { aggregation: answer.responseAggregationType }),
        ...(rows.length >= asked && { next_start_row: (body.startRow ?? 0) + rows.length }),
      };
    }
    case "list_sitemaps": {
      const index = text(args.sitemap_index, "sitemap_index");
      const answer = await request("GET", `${sitePath(args)}/sitemaps`, index ? { query: { sitemapIndex: index } } : {});
      return { sitemaps: answer.sitemap ?? [] };
    }
    case "inspect_url": {
      const site = text(args.site, "site", true)!;
      const url = text(args.url, "url", true)!;
      const language = text(args.language, "language") ?? "en-US";
      const answer = await request("POST", { inspection: true }, { body: { inspectionUrl: url, siteUrl: site, languageCode: language } });
      return answer.inspectionResult ?? answer;
    }
    default:
      throw new CatervasError(404, `There is no tool named "${name}".`);
  }
}

/**
 * Keep a workspace's Search Console sign-in for Visibility as the sign-in of its Search Console connector, so that
 * nobody signs in again when Visibility goes (card kcard_0366a13b5e). Runs at each start; it copies once for each
 * workspace and never over a sign-in the connector already has. The copy is a copy: Visibility keeps its own. Gives
 * true when it copied.
 */
export function keepVisibilitySignIn(secrets: Secrets, holderId: string): boolean {
  const done = `search-console-copied/${holderId}`;
  if (secrets.has(done)) return false;
  const old = secrets.get(`agent/${holderId}/connector/${VISIBILITY_SIGN_IN}/oauth`);
  if (old === undefined) return false;
  const key = `agent/${holderId}/connector/${SEARCH_CONSOLE}/oauth`;
  const copy = !secrets.has(key);
  if (copy) secrets.set(key, old);
  secrets.set(done, String(Date.now()));
  return copy;
}
