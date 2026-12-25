import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig, type Plugin } from "vite";

/*
 * What the daemon needs to show a project's code in a design system's closed frame, beside react.js, which
 * vite.frame.config.ts makes first: tailwind.js, which makes the rules of Tailwind classes (src/designTailwind.ts), and
 * icons.json, the drawings of lucide-react, of which the daemon writes only the used ones into a frame.
 */
function icons(): Plugin {
  return {
    name: "lucide-icons",
    async generateBundle() {
      const folder = path.join(path.dirname(createRequire(import.meta.url).resolve("lucide-react/package.json")), "dist/esm");
      const load = (file: string) => import(pathToFileURL(path.join(folder, file)).href) as Promise<Record<string, unknown>>;
      const drawings: unknown[] = [];
      const places = new Map<unknown, number>();
      for (const file of fs.readdirSync(path.join(folder, "icons")).filter((each) => each.endsWith(".mjs") && each !== "index.mjs")) {
        const { default: icon, __iconData } = await load(`icons/${file}`);
        if (!__iconData || places.has(icon)) continue;
        places.set(icon, drawings.push(__iconData) - 1);
      }
      // One icon has several names, such as Trash2 and Trash2Icon.
      const names = Object.fromEntries(Object.entries(await load("lucide-react.mjs")).flatMap(([name, icon]) => (places.has(icon) ? [[name, places.get(icon)!]] : [])));
      this.emitFile({ type: "asset", fileName: "icons.json", source: JSON.stringify({ names, drawings }) });
    },
  };
}

export default defineConfig({
  publicDir: false,
  plugins: [icons()],
  build: {
    outDir: "dist/design-frame",
    emptyOutDir: false,
    lib: { entry: "src/designTailwind.ts", formats: ["es"], fileName: () => "tailwind.js" },
  },
});
