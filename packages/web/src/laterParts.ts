import { later } from "./later";

/** The editors of documents and of sheets, which are as large as most of the dashboard. */
export const pageEditor = later(() => import("./PageEditor").then((module) => module.default));
export const whiteboardEditor = later(() => import("./WhiteboardEditor").then((module) => module.WhiteboardEditor));
export const sheetEditor = later(() => import("./SheetEditor").then((module) => module.SheetEditor));
