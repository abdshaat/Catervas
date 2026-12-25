import { compile } from "tailwindcss";
import preflight from "tailwindcss/preflight.css?raw";
import theme from "tailwindcss/theme.css?raw";
import utilities from "tailwindcss/utilities.css?raw";
import whole from "tailwindcss/index.css?raw";

/*
 * Tailwind for the previews of a design system. It is built apart from the dashboard (vite.tools.config.ts) into one
 * file that the daemon loads (design-system-styles.ts), so that the daemon needs no library of its own. It reads no
 * file and runs no plugin: a style sheet can only name what is here.
 */

const SHEETS: Record<string, string> = { index: whole, theme, preflight, utilities };

/** The rules of a style sheet, with those of the Tailwind classes among `names`. Throws what Tailwind says is wrong. */
export async function tailwind(styles: string, names: string[]): Promise<string> {
  const made = await compile(styles, {
    loadStylesheet: (id, base) => {
      const content = SHEETS[id === "tailwindcss" ? "index" : id.replace(/^tailwindcss\/|\.css$/g, "")];
      return content === undefined ? Promise.reject(new Error(`"${id}" cannot be loaded here.`)) : Promise.resolve({ path: id, base, content });
    },
    loadModule: (id) => Promise.reject(new Error(`"${id}" cannot be loaded here.`)),
  });
  return made.build(names);
}
