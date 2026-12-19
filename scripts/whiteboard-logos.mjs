#!/usr/bin/env node
/**
 * Makes the pictures of the technology logos, one SVG file for each logo
 * listed in packages/core/src/logos.ts, in packages/web/public/logos/. The
 * whiteboard they were first made for left Catervas; the connectors and the
 * catalogue still show them. Run it after changing that list:
 *
 *   mkdir /tmp/logo-src && cd /tmp/logo-src && npm pack devicon simple-icons
 *   mkdir dv si && tar xzf devicon-*.tgz -C dv && tar xzf simple-icons-*.tgz -C si
 *   node scripts/whiteboard-logos.mjs /tmp/logo-src/dv/package /tmp/logo-src/si/package
 *
 * The pictures were last made from devicon 2.18.0 and simple-icons 16.39.0.
 * Each file is cleaned before it is written: anything that could run, load
 * something from elsewhere or carry text that is not part of the drawing is
 * refused or removed, and the drawing is left to fill whatever size it is shown
 * at. The dashboard shows them as pictures (`<img>`), so one logo's styles and
 * ids can never reach another's.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [devicon, simpleIcons] = process.argv.slice(2);
if (!devicon || !simpleIcons) {
  console.error("Usage: node scripts/whiteboard-logos.mjs <devicon package folder> <simple-icons package folder>");
  process.exit(1);
}

const { TECH_LOGOS } = await import(path.join(root, "packages/core/src/logos.ts"));
const simpleData = JSON.parse(fs.readFileSync(path.join(simpleIcons, "data/simple-icons.json"), "utf8"));
const simpleList = Array.isArray(simpleData) ? simpleData : simpleData.icons;
const out = path.join(root, "packages/web/public/logos");
fs.mkdirSync(out, { recursive: true });
for (const file of fs.readdirSync(out)) if (file.endsWith(".svg")) fs.rmSync(path.join(out, file));

/** Throws when a drawing holds something a logo has no business holding. */
function refuseUnsafe(svg, id) {
  const bad = [/<script/i, /<foreignObject/i, /\son[a-z]+\s*=/i, /javascript:/i, /(?:href|src)\s*=\s*["'](?!#)/i, /@import/i, /url\(\s*['"]?(?!#)/i];
  for (const pattern of bad) if (pattern.test(svg)) throw new Error(`The logo "${id}" holds ${pattern}, so it was not written.`);
}

function clean(svg) {
  return svg
    .replace(/<\?xml[^>]*\?>/g, "")
    .replace(/<!DOCTYPE[^>]*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(metadata|title|desc)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<sodipodi:[^>]*\/>|<sodipodi:[\s\S]*?<\/sodipodi:[^>]*>/g, "")
    .replace(/\s(?:inkscape|sodipodi):[a-z-]+="[^"]*"/g, "")
    .replace(/\s+/g, " ")
    .replace(/>\s+</g, "><")
    .trim();
}

/** The opening tag gets a view box and loses any fixed size, so the logo fills the space it is shown in. */
function fitOpening(svg, id) {
  return svg.replace(/<svg\b([^>]*)>/i, (_whole, attributes) => {
    let kept = attributes.replace(/\s(?:width|height|x|y|style|class|id|version|xml:space|enable-background|role)="[^"]*"/g, "");
    if (!/viewBox=/.test(kept)) throw new Error(`The logo "${id}" has no viewBox.`);
    if (!/xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(kept)) kept += ' xmlns="http://www.w3.org/2000/svg"';
    return `<svg${kept}>`;
  });
}

let total = 0;
for (const logo of TECH_LOGOS) {
  const [collection, rest] = logo.source.split(":");
  let svg;
  if (collection === "dv") {
    const [name, variant = "original"] = rest.split("/");
    svg = fs.readFileSync(path.join(devicon, "icons", name, `${name}-${variant}.svg`), "utf8");
  } else if (collection === "si") {
    const entry = simpleList.find((each) => (each.slug ?? "") === rest);
    if (!entry) throw new Error(`Simple Icons has no "${rest}" for the logo "${logo.id}".`);
    const raw = fs.readFileSync(path.join(simpleIcons, "icons", `${rest}.svg`), "utf8");
    // A one-colour logo is drawn in its maker's colour.
    svg = raw.replace(/<path /g, `<path fill="#${entry.hex}" `);
  } else {
    throw new Error(`The logo "${logo.id}" names an unknown collection "${collection}".`);
  }
  svg = fitOpening(clean(svg), logo.id);
  refuseUnsafe(svg, logo.id);
  fs.writeFileSync(path.join(out, `${logo.id}.svg`), `${svg}\n`);
  total += svg.length;
  if (svg.length > 20_000) console.warn(`The logo "${logo.id}" is large: ${svg.length} characters.`);
}
console.log(`Wrote ${TECH_LOGOS.length} logos, ${Math.round(total / 1024)} KB in all, to ${path.relative(root, out)}.`);
