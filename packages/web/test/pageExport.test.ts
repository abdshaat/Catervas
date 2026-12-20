import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fileNameOf, pageExportAddress } from "../src/store";

/** A page exported as a Word or PDF file from its menu (page-export.ts in the daemon). */
describe("exporting a page from its menu", () => {
  it("offers Word and PDF in the page's menu, which the page's header uses too", () => {
    const menu = readFileSync(new URL("../src/ItemMenu.tsx", import.meta.url), "utf8");
    expect(menu).toContain('store.exportPage(item.id, "docx")');
    expect(menu).toContain("Export as Word");
    expect(menu).toContain('store.exportPage(item.id, "pdf")');
    expect(menu).toContain("Export as PDF");
  });

  it("asks the daemon's route for the format chosen", () => {
    expect(pageExportAddress("page_1", "docx")).toBe("/api/items/page_1/export?format=docx");
    expect(pageExportAddress("page_1", "pdf")).toBe("/api/items/page_1/export?format=pdf");
  });

  it("saves the file under the name the daemon gives, with every letter", () => {
    expect(fileNameOf(`attachment; filename="Quarterly report Caf_.pdf"; filename*=UTF-8''Quarterly%20report%20Caf%C3%A9.pdf`, "Page.pdf")).toBe("Quarterly report Café.pdf");
    expect(fileNameOf(`attachment; filename="Plan.docx"`, "Page.docx")).toBe("Plan.docx");
    expect(fileNameOf(`attachment; filename*=UTF-8''%E0%A4%A`, "Page.pdf")).toBe("Page.pdf");
    expect(fileNameOf(null, "Page.pdf")).toBe("Page.pdf");
  });
});
