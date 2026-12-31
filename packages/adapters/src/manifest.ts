import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { MODEL_SOURCE_KINDS } from "@catervas/core";
import { UnsafePlace, makeAgentFolder, readAgentText, writeAgentFile } from "@catervas/core/agent-files";
import { ensureBridge, helpersFolder } from "./bridges.js";
import { ContextRules, importContext, inspectContext } from "./context.js";
import { detectBinary, answersYes } from "./detect.js";
import { NODE_COMMAND, type HarnessAdapter, type MaterializeContext } from "./types.js";

/** How a kind's calls go through Catervas. See ModelKindLaunch.proxy. */
const MODEL_PROXY = z
  .object({ hostEnv: z.string(), upstream: z.string().url(), auth: z.enum(["x-api-key", "bearer", "x-goog-api-key"]), keyStart: z.string() })
  .optional();

/**
 * A description of a harness, enough for Catervas to find it, give it a separate
 * profile and talk to it. A harness that speaks ACP needs no code, only one of
 * these. Manifests are written by whoever adds support for a harness; they are
 * the one place paths are written down, so that users never have to.
 *
 * Text values may use {{profile}} (the agent's own home folder),
 * {{workspace}} (the folder it works in) and {{bin}} (where the harness was
 * found on this machine).
 */
export const HarnessManifest = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  displayName: z.string(),
  /** One sentence on what the harness is, shown beside its name. */
  description: z.string().optional(),
  /** Program names to look for. */
  binaries: z.array(z.string()).min(1),
  versionArgs: z.array(z.string()).default(["--version"]),
  protocol: z.literal("acp").default("acp"),
  launch: z.discriminatedUnion("kind", [
    /** The harness speaks ACP itself when started with these arguments. */
    z.object({ kind: z.literal("binary"), args: z.array(z.string()).default([]) }),
    /** A helper package speaks ACP on the harness's behalf. */
    z.object({
      kind: z.literal("bridge"),
      package: z.string(),
      version: z.string(),
      /** The oldest version of the harness the helper works with, and the command that updates the harness. */
      needs: z.object({ version: z.string(), update: z.string() }).optional(),
      args: z.array(z.string()).default([]),
    }),
  ]),
  /** Variables that move the harness's config and state into the agent's profile. */
  env: z.record(z.string(), z.string()).default({}),
  /** Folders to create inside the profile before the harness starts. */
  directories: z.array(z.string()).default([]),
  /** Where the harness looks for skills, inside the agent's profile. */
  skillsDir: z.string().optional(),
  /** Whether the harness reads that folder again while it runs. */
  readsNewSkills: z.literal(true).optional(),
  /** Other folders in the agent's profile where the harness looks for skills, and where Catervas never puts any. */
  moreSkillsDirs: z.array(z.string()).optional(),
  /** The harness's own instructions and settings files, which the dashboard offers for editing. */
  files: z
    .array(
      z.object({
        path: z.string(),
        label: z.string(),
        description: z.string(),
        format: z.enum(["text", "json", "toml", "yaml"]).default("text"),
        /** For a JSON file, the settings shown as controls. See FormField. */
        form: z
          .array(
            z.object({
              key: z.string().min(1),
              label: z.string(),
              hint: z.string().optional(),
              kind: z.enum(["toggle", "choice", "text", "pairs"]),
              choices: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
            }),
          )
          .optional(),
        /**
         * For a JSON file: settings Catervas writes into it at every start,
         * each only when the file does not have that key yet. A value the
         * person chose, or one copied from their own setup, is never changed.
         */
        defaults: z.record(z.string(), z.unknown()).optional(),
        /** True for a file that is shown only while it is there, such as the role of an agent that another agent made. */
        onlyIfThere: z.boolean().optional(),
      }),
    )
    .default([]),
  /** The folder where the harness reads every Markdown file as more instructions. See HarnessAdapter.extraFilesDir. */
  extraFilesDir: z.string().optional(),
  /** Arguments that make the harness say whether the person is signed in to it, with exit code 0 for yes. */
  signedInArgs: z.array(z.string()).optional(),
  /** The kinds of a workspace's Model center that the harness can use. See HarnessAdapter.modelKinds. */
  modelKinds: z
    .partialRecord(z.enum(MODEL_SOURCE_KINDS), z.union([z.object({ env: z.string(), proxy: MODEL_PROXY }), z.object({ signIn: z.string() })]))
    .optional(),
  /** See HarnessAdapter.claudeAccount. */
  claudeAccount: z.literal(true).optional(),
  /** See HarnessAdapter.keysAtOpening. */
  keysAtOpening: z.literal(true).optional(),
  /** See HarnessAdapter.chatgptAccount. */
  chatgptAccount: z.object({ program: z.string() }).optional(),
  /** The harness's own option that decides whether it asks before acting, and the choice that makes it ask. */
  askMode: z
    .object({
      option: z.string(),
      value: z.string(),
      /** The choices in which the harness acts without asking anyone. */
      neverAsks: z.array(z.string()).optional(),
      /** All its choices, the one that lets the agent do least by itself first. See HarnessAdapter.askMode. */
      order: z.array(z.string()).optional(),
    })
    .optional(),
  /** The effort levels a job's run can be given. See HarnessAdapter.effort. */
  effort: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  /** How the harness is told that it runs under Catervas. See HarnessAdapter.briefing. */
  briefing: z.enum(["session", "instructions"]).default("instructions"),
  /** What a container needs to run this harness. {{version}} is the version found on this machine. */
  docker: z.object({ install: z.array(z.string()), bin: z.string() }).optional(),
  /** Where the user's own setup of this harness lives, for bringing it into a new agent. */
  context: ContextRules.optional(),
  unsupported: z.string().optional(),
  /**
   * How to install the harness on this machine when it is not found: one fixed
   * shell command, as the harness's makers publish it, and the page that
   * explains it. The dashboard offers it with a button and runs nothing else.
   */
  install: z
    .union([
      z.object({ command: z.string(), docs: z.string().url() }),
      // A file from before 28 December 2026 can name an archive to download instead. It loads, and offers no button.
      z.object({ download: z.record(z.string(), z.unknown()) }).transform(() => undefined),
    ])
    .optional(),
});
export type HarnessManifest = z.infer<typeof HarnessManifest>;
export type HarnessManifestInput = z.input<typeof HarnessManifest>;

/** Fill in a template with places as this machine sees them. Used for making folders. */
function expandHere(template: string, ctx: MaterializeContext): string {
  return template
    .replaceAll("{{profile}}", ctx.paths.home)
    .replaceAll("{{workspace}}", ctx.paths.workspace)
    .replaceAll("{{bin}}", ctx.detected.path);
}

/** Which of the agent's folders, that the agent itself can change, a place is in: its project folder or its home folder. */
function rootOf(place: string, ctx: MaterializeContext): string {
  const { home, workspace } = ctx.paths;
  return place === workspace || place.startsWith(workspace + path.sep) ? workspace : home;
}

/** Fill in a template with places as the harness will see them. Used for what it is told. */
function expand(template: string, ctx: MaterializeContext): string {
  const target = ctx.target ?? {
    home: ctx.paths.home,
    workspace: ctx.paths.workspace,
    bin: ctx.detected.path,
  };
  return template
    .replaceAll("{{profile}}", target.home)
    .replaceAll("{{workspace}}", target.workspace)
    .replaceAll("{{bin}}", target.bin);
}

/**
 * Add each default the settings file does not have yet. A file that is not a
 * JSON object is left as it is: the harness will report it, and guessing at a
 * fix could lose what the person wrote.
 */
function fillDefaults(root: string, file: string, defaults: Record<string, unknown>): void {
  let settings: Record<string, unknown> = {};
  let text: string | null;
  try {
    text = readAgentText(root, file);
  } catch (error) {
    // The agent put something else there, such as a link to a file outside its folder. It starts without the defaults.
    if (error instanceof UnsafePlace) return;
    throw error;
  }
  if (text !== null) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return;
      settings = parsed as Record<string, unknown>;
    } catch {
      return;
    }
  }
  const missing = Object.keys(defaults).filter((key) => !(key in settings));
  if (missing.length === 0) return;
  for (const key of missing) settings[key] = defaults[key];
  writeAgentFile(root, file, `${JSON.stringify(settings, null, 2)}\n`);
}

export function manifestAdapter(input: HarnessManifestInput): HarnessAdapter {
  const manifest = HarnessManifest.parse(input);
  return {
    id: manifest.id,
    displayName: manifest.displayName,
    ...(manifest.description !== undefined && { description: manifest.description }),
    protocol: manifest.protocol,
    unsupported: manifest.unsupported,
    install: manifest.install,
    ...(manifest.modelKinds && { modelKinds: manifest.modelKinds }),
    ...(manifest.claudeAccount && { claudeAccount: true as const }),
    ...(manifest.keysAtOpening && { keysAtOpening: true as const }),
    ...(manifest.chatgptAccount && { chatgptAccount: manifest.chatgptAccount }),
    askMode: manifest.askMode,
    effort: manifest.effort,
    briefing: manifest.briefing,
    detect: (host) => detectBinary(manifest.binaries, manifest.versionArgs, host),
    ...(manifest.signedInArgs && { signedIn: (detected, host) => answersYes(detected.path, manifest.signedInArgs!, host) }),
    ...(manifest.launch.kind === "bridge" && { helper: { package: manifest.launch.package, version: manifest.launch.version } }),
    ...(manifest.launch.kind === "bridge" && manifest.launch.needs && {
      update: (detected) => {
        const { needs } = manifest.launch as { needs: { version: string; update: string } };
        return detected.version !== null && isOlder(detected.version, needs.version) ? needs.update : null;
      },
    }),
    profileEnv: (paths, detected) =>
      Object.fromEntries(
        Object.entries(manifest.env).map(([name, value]) => [
          name,
          value
            .replaceAll("{{profile}}", paths.home)
            .replaceAll("{{workspace}}", paths.workspace)
            .replaceAll("{{bin}}", detected.path),
        ]),
      ),
    ...(manifest.docker !== undefined && {
      docker: {
        install: (version) =>
          manifest.docker!.install.map((command) =>
            command.replaceAll("{{version}}", version ?? "latest"),
          ),
        bin: manifest.docker.bin,
      },
    }),
    ...(manifest.files.length > 0 && {
      files: (paths) =>
        manifest.files.map((file) => ({
          id: file.label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          label: file.label,
          description: file.description,
          path: file.path.replaceAll("{{profile}}", paths.home),
          format: file.format,
          ...(file.form && file.format === "json" && { form: file.form }),
          ...(file.onlyIfThere && { onlyIfThere: true as const }),
        })),
    }),
    ...(manifest.extraFilesDir !== undefined && {
      extraFilesDir: (paths) => manifest.extraFilesDir!.replaceAll("{{profile}}", paths.home),
    }),
    ...(manifest.skillsDir !== undefined && {
      skillsDir: (paths) => manifest.skillsDir!.replaceAll("{{profile}}", paths.home),
    }),
    ...(manifest.readsNewSkills && { readsNewSkills: true as const }),
    ...(manifest.moreSkillsDirs !== undefined && {
      moreSkillsDirs: (paths) => manifest.moreSkillsDirs!.map((dir) => dir.replaceAll("{{profile}}", paths.home)),
    }),
    ...(manifest.context !== undefined && {
      context: {
        inspect: (host) => inspectContext(manifest.context!, host),
        import: (host, paths) => importContext(manifest.context!, host, paths),
      },
    }),
    async materialize(ctx) {
      for (const dir of manifest.directories) {
        const place = expandHere(dir, ctx);
        makeAgentFolder(rootOf(place, ctx), place);
      }
      for (const file of manifest.files) {
        const place = expandHere(file.path, ctx);
        if (file.format === "json" && file.defaults) fillDefaults(rootOf(place, ctx), place, file.defaults);
      }
      const env = Object.fromEntries(
        Object.entries(manifest.env).map(([name, value]) => [name, expand(value, ctx)]),
      );
      const args = manifest.launch.args.map((arg) => expand(arg, ctx));
      if (manifest.launch.kind === "binary") {
        return {
          command: ctx.target?.bin ?? ctx.detected.path,
          args,
          env,
          cwd: ctx.paths.workspace,
        };
      }
      const { needs } = manifest.launch;
      if (needs && ctx.detected.version !== null && isOlder(ctx.detected.version, needs.version)) {
        throw new Error(
          `${manifest.displayName} ${ctx.detected.version} is too old for this version of Catervas, which needs ${needs.version} or newer. ` +
            `Run "${needs.update}" on this computer, then start the agent again.`,
        );
      }
      const entry = await ensureBridge(ctx.catervasHome, manifest.launch);
      return {
        command: NODE_COMMAND,
        args: [entry, ...args],
        env,
        cwd: ctx.paths.workspace,
        // The helper lives in Catervas's folder on this machine.
        mounts: [helpersFolder(ctx.catervasHome, entry)],
      };
    },
  };
}

/** Whether a version such as "2.1.9" comes before another, by its three numbers. */
function isOlder(version: string, than: string): boolean {
  const [a, b] = [version, than].map((each) => each.split(".").map((part) => Number.parseInt(part, 10) || 0));
  for (let i = 0; i < 3; i++) {
    if ((a![i] ?? 0) !== (b![i] ?? 0)) return (a![i] ?? 0) < (b![i] ?? 0);
  }
  return false;
}

/** Read every manifest file in a folder. A file that cannot be read is skipped, with a reason. */
export function loadManifests(dir: string): { adapters: HarnessAdapter[]; problems: string[] } {
  const adapters: HarnessAdapter[] = [];
  const problems: string[] = [];
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((file) => file.endsWith(".json"));
  } catch {
    return { adapters, problems };
  }
  for (const file of files) {
    try {
      adapters.push(manifestAdapter(JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"))));
    } catch (error) {
      problems.push(`${file}: ${(error as Error).message}`);
    }
  }
  return { adapters, problems };
}
