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
  // The Store's package has its pictures by name and size. "unplated" is the one of the taskbar, without a square behind.
  const store = path.join(build, "appx");
  fs.rmSync(store, { recursive: true, force: true });
  fs.mkdirSync(store);
  const on = (width, height, size) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><svg x="${(width - size) / 2}" y="${(height - size) / 2}" width="${size}" height="${size}" viewBox="0 0 512 512">${tile.replace(/^<svg[^>]*>|<\/svg>\s*$/g, "")}</svg></svg>`;
    return (scale) => draw(svg, width * scale);
  };
  for (const [name, picture] of [["StoreLogo", on(50, 50, 50)], ["Square150x150Logo", on(150, 150, 76)], ["Square44x44Logo", on(44, 44, 44)], ["Wide310x150Logo", on(310, 150, 76)]]) {
    for (const scale of [100, 200, 400]) fs.writeFileSync(path.join(store, `${name}.scale-${scale}.png`), picture(scale / 100));
  }
  for (const size of [16, 24, 32, 48, 256]) {
    for (const end of ["", "_altform-unplated", "_altform-lightunplated"]) fs.writeFileSync(path.join(store, `Square44x44Logo.targetsize-${size}${end}.png`), draw(tile, size));
  }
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
