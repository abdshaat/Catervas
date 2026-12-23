// Compiles the window of the installer (installer/Setup.cs) into build/setup-window.exe, with the C# compiler that
// Windows brings. The letters of its headings are drawn as shapes from the dashboard's typeface, because Windows does
// not have it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as fontkit from "fontkit";

/** The outline of some words, 26 pixels high, as WPF and SVG write one. */
export function outline(font, words, size = 27) {
  const scale = size / font.unitsPerEm;
  const round = (n) => Math.round(n * 100) / 100;
  const run = font.layout(words);
  let pen = 0;
  let path = "";
  run.glyphs.forEach((glyph, index) => {
    for (const { command, args } of glyph.path.commands) {
      const points = [];
      for (let at = 0; at < args.length; at += 2) points.push(`${round((pen + args[at]) * scale)} ${round((font.ascent - args[at + 1]) * scale)}`);
      path += { moveTo: "M", lineTo: "L", quadraticCurveTo: "Q", bezierCurveTo: "C", closePath: "Z" }[command] + points.join(" ");
    }
    pen += run.positions[index].xAdvance - 0.025 * font.unitsPerEm;
  });
  // F1: a letter that is made of two shapes has no hole where they meet.
  return `F1${path}`;
}

export function installer(top) {
  const own = path.join(top, "installer");
  const build = path.join(top, "build");
  const font = fontkit.openSync(path.join(top, "node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2")).getVariation({ wght: 600 });
  const page = fs.readFileSync(path.join(own, "Setup.xaml"), "utf8").replace(/\{title:([^}]+)\}/g, (_, words) => outline(font, words));
  fs.writeFileSync(path.join(build, "Setup.xaml"), page);
  if (process.platform !== "win32") return;
  const net = path.join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319");
  const wpf = ["PresentationFramework", "PresentationCore", "WindowsBase"].map((name) => `/r:${path.join(net, "WPF", `${name}.dll`)}`);
  const args = ["/nologo", "/target:winexe", "/optimize+", "/platform:anycpu", "/codepage:65001", `/out:${path.join(build, "setup-window.exe")}`, `/win32icon:${path.join(build, "icon.ico")}`, `/win32manifest:${path.join(own, "Setup.manifest")}`, `/resource:${path.join(build, "Setup.xaml")},Setup.xaml`, ...wpf, `/r:${path.join(net, "System.Xaml.dll")}`, path.join(own, "Setup.cs")];
  const done = spawnSync(path.join(net, "csc.exe"), args, { encoding: "utf8" });
  if (done.status !== 0) throw new Error(`The window of the installer was not compiled.\n${done.stdout ?? ""}${done.stderr ?? ""}${done.error ?? ""}`);
}
