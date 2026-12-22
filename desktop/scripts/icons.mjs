// Draws the app's icons from the brand's SVG files, because the repository keeps no PNG pictures.
import fs from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";

const draw = (svg, size) => Buffer.from(new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng());

/** An .ico file with a PNG for each size, as Windows reads it. */
function ico(pictures) {
  const head = Buffer.alloc(6 + 16 * pictures.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pictures.length, 4);
  let at = head.length;
  pictures.forEach(({ size, png }, index) => {
    const entry = 6 + 16 * index;
    head[entry] = size === 256 ? 0 : size;
    head[entry + 1] = size === 256 ? 0 : size;
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(png.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...pictures.map(({ png }) => png)]);
}

export function icons(brand, dist, build) {
  fs.mkdirSync(build, { recursive: true });
  const tile = fs.readFileSync(path.join(brand, "mark-on-dark.svg"), "utf8");
  fs.writeFileSync(path.join(build, "icon.ico"), ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, png: draw(tile, size) }))));
  // A Mac icon keeps clear space around its tile.
  const inner = tile.replace(/^<svg[^>]*>|<\/svg>\s*$/g, "");
  fs.writeFileSync(path.join(build, "icon.png"), draw(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-51 -51 614 614">${inner}</svg>`, 1024));
  for (const [scale, end] of [[1, ""], [2, "@2x"]]) {
    fs.writeFileSync(path.join(dist, `tray${end}.png`), draw(tile, 16 * scale));
    // The menu bar of a Mac colours a black picture by itself.
    const mark = fs.readFileSync(path.join(brand, "logo-mark.svg"), "utf8").replace("currentColor", "#000").replace("#FFC23D", "#000");
    fs.writeFileSync(path.join(dist, `trayTemplate${end}.png`), draw(mark, 16 * scale));
  }
}
