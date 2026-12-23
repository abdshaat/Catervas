import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { AGENT_REFRESH, parseChatGptTokens, type ChatGptTokens } from "./chatgpt-pass.js";
import { CatervasError } from "./errors.js";

const page = "https://auth.openai.com/codex/device";

/** The tokens of a sign-in file that Codex wrote, or null when it holds no whole and current ChatGPT sign-in. */
export function codexTokens(text: string): ChatGptTokens | null {
  try {
    const { tokens } = JSON.parse(text);
    const { exp } = JSON.parse(Buffer.from(tokens.access_token.split(".")[1], "base64url").toString());
    if (!Number.isFinite(exp) || exp <= Date.now() / 1000) return null;
    const result = parseChatGptTokens(JSON.stringify({ ...tokens, expires_at: new Date(exp * 1000).toISOString() }));
    return result?.refresh_token && result.account_id && result.id_token ? result : null;
  } catch {
    return null;
  }
}

/** Only the CLI handles device authorization. Never send its raw output to a log or page. */
export async function codexLogin(
  root: string,
  binary: string,
  show: (prompt: { page: string; code: string }) => void,
  signal?: AbortSignal,
): Promise<ChatGptTokens> {
  const dir = fs.mkdtempSync(path.join(root, "codex-login-"));
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(binary, ["login", "--device-auth", "-c", 'cli_auth_credentials_store="file"'], {
        cwd: dir,
        timeout: 16 * 60_000,
        ...(signal && { signal, killSignal: "SIGKILL" as const }),
        stdio: ["ignore", "pipe", "pipe"],
        env: { PATH: process.env.PATH, HOME: dir, CODEX_HOME: dir, NO_COLOR: "1" },
      });
      let shown = false;
      let output = "";
      const read = (chunk: Buffer) => {
        if (shown) return;
        output = (output + chunk.toString()).slice(-8192);
        const text = stripVTControlCharacters(output);
        const code = /^[ \t]*([A-Z0-9]{3,6}-[A-Z0-9]{3,6})[ \t]*\r?\n/m.exec(text)?.[1];
        if (code && text.includes(page)) {
          shown = true;
          show({ page, code });
        }
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.once("error", reject);
      child.once("close", (status) => (status === 0 && shown ? resolve() : reject(new Error())));
    });
    const result = codexTokens(fs.readFileSync(path.join(dir, "auth.json"), "utf8"));
    if (!result) throw new Error();
    return result;
  } catch {
    if (signal?.aborted) throw new CatervasError(409, "The sign-in was stopped.");
    throw new CatervasError(502, "Codex did not complete ChatGPT sign-in. Check that your account allows device codes, then try again.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Codex's sign-in file for a plan that Catervas keeps: the access token, and no way to renew it. */
export function planFile(tokens: ChatGptTokens): string {
  return JSON.stringify({
    auth_mode: "chatgpt",
    last_refresh: new Date().toISOString(),
    tokens: { access_token: tokens.access_token, id_token: tokens.id_token, account_id: tokens.account_id, refresh_token: AGENT_REFRESH },
  });
}

/** Keep renewal in Model center. Never adopt or overwrite a separate CLI sign-in. */
export function codexPlan(home: string, tokens: ChatGptTokens | null): void {
  const dir = path.join(home, ".codex");
  const file = path.join(dir, "auth.json");
  if (fs.existsSync(file)) {
    let managed = false;
    try {
      managed = JSON.parse(fs.readFileSync(file, "utf8")).tokens?.refresh_token === AGENT_REFRESH;
    } catch {
      /* unrelated file */
    }
    if (!managed) {
      if (!tokens) return;
      throw new CatervasError(409, "This Codex agent has a separate sign-in. Sign out of Codex in the agent terminal first.");
    }
    if (!tokens) fs.rmSync(file);
  }
  if (!tokens) return;
  if (!tokens.account_id || !tokens.id_token) throw new CatervasError(409, "Add the ChatGPT plan again for Codex.");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = fs.mkdtempSync(path.join(dir, "plan-"));
  try {
    fs.writeFileSync(path.join(temp, "auth.json"), planFile(tokens), { mode: 0o600 });
    fs.renameSync(path.join(temp, "auth.json"), file);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
