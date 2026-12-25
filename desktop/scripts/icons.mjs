// Draws the app's icons from the brand's SVG files, so that a change of the logo reaches every size.
import fs from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";

// No icon has words in it. Without the last setting, each picture first reads every font of the computer, which made the
// icons take a minute on a Mac.
const draw = (svg, size) => Buffer.from(new Resvg(svg, { fitTo: { mode: "width", value: size }, font: { loadSystemFonts: false } }).render().asPng());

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

/**
 * The app's icon: the brand's mark on a rounded plate of Ink, lit a little from above, with a thin light edge so that
 * it stands out on a dark taskbar too. The mark itself is never changed. In a small picture it takes more of the
 * plate, because at 16 pixels the wide room around it left a mark of 9.
 */
export function plate(mark, size) {
  const part = size <= 20 ? 0.74 : size <= 32 ? 0.68 : size <= 48 ? 0.64 : 0.58;
  const [radius, scale] = [size <= 32 ? 104 : 116, 5.12 * part];
  // The mark weighs more at its top left, so it stands a little lower and more to the right than its box.
  const at = (512 - 100 * scale) / 2 + 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#31363F"/><stop offset="1" stop-color="#14161A"/></linearGradient><linearGradient id="e" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".26"/><stop offset="1" stop-color="#fff" stop-opacity=".1"/></linearGradient></defs><rect width="512" height="512" rx="${radius}" fill="url(#p)"/><rect x="5" y="5" width="502" height="502" rx="${radius - 5}" fill="none" stroke="url(#e)" stroke-width="${size <= 32 ? 16 : size <= 64 ? 9 : 5}"/><g transform="translate(${at} ${at}) scale(${scale})">${mark}</g></svg>`;
}

export function icons(brand, dist, build) {
  fs.mkdirSync(build, { recursive: true });
  const mark = fs.readFileSync(path.join(brand, "mark-dark.svg"), "utf8").replace(/^<svg[^>]*>|<\/svg>\s*$/g, "");
  const icon = (size) => draw(plate(mark, size), size);
  const sizes = (list) => ico(list.map((size) => ({ size, png: icon(size) })));
  // Every size that Windows asks for between 100 and 250 percent, so that it never has to stretch one.
  fs.writeFileSync(path.join(build, "icon.ico"), sizes([16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256]));
  const tile = plate(mark, 256);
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
    for (const end of ["", "_altform-unplated", "_altform-lightunplated"]) fs.writeFileSync(path.join(store, `Square44x44Logo.targetsize-${size}${end}.png`), icon(size));
  }
  fs.writeFileSync(path.join(dist, "tray.ico"), sizes([16, 20, 24, 28, 32, 40]));
  // A Mac icon keeps clear space around its tile.
  const inner = tile.replace(/^<svg[^>]*>|<\/svg>\s*$/g, "");
  fs.writeFileSync(path.join(build, "icon.png"), draw(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-51 -51 614 614">${inner}</svg>`, 1024));
  for (const [scale, end] of [[1, ""], [2, "@2x"]]) {
    fs.writeFileSync(path.join(dist, `tray${end}.png`), icon(16 * scale));
    // The menu bar of a Mac colours a black picture by itself.
    const plain = fs.readFileSync(path.join(brand, "logo-mark.svg"), "utf8").replace("currentColor", "#000").replace("#FFC23D", "#000");
    fs.writeFileSync(path.join(dist, `trayTemplate${end}.png`), draw(plain, 16 * scale));
  }
}
