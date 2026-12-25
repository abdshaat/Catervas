// Run after the product build, with the desktop dependencies and Chrome installed.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { startDaemon } from "../../packages/daemon/dist/index.js";

process.env.CATERVAS_PHONE_RELAY = "off";
const home = await mkdtemp(join(tmpdir(), "sheet-walk-"));
const daemon = await startDaemon({ home, port: 0 });
try {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    const create = async (path, data) => {
      const response = await page.request.post(daemon.url + path, {
        headers: { authorization: "Bearer " + daemon.token },
        data,
      });
      assert.ok(response.ok(), path);
      return response.json();
    };
    const group = await create("/api/groups", { name: "Sheet checks" });
    await create(`/api/groups/${group.id}/sheets`, { name: "Budget" });
    const { code } = await create("/api/auth/code");
    await page.goto(daemon.url + "/#code=" + code);
    await page.getByText("Artifacts", { exact: true }).first().click();
    await page.getByText("Budget", { exact: true }).first().click();

    const grid = page.getByRole("grid");
    const paste = (text) => grid.evaluate((element, value) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", value);
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, text);
    const saved = () => page.waitForResponse((r) => r.url().endsWith("/sheet") && r.request().method() === "PUT" && r.ok());
    await grid.focus();
    await Promise.all([saved(), paste('"First\nSecond"\t10\nOther\t20')]);
    const cell = page.getByRole("gridcell").first();
    await cell.dblclick();
    assert.equal(await cell.getByRole("textbox").inputValue(), "First\nSecond");
    await page.keyboard.press("Enter");
    assert.equal(await cell.textContent(), "First\nSecond");

    const filter = page.getByLabel("Filter rows");
    for (const query of ["Missing", "Other"]) {
      await filter.fill(query);
      await grid.focus();
      await paste("Replacement\nHidden");
      await page.getByText(/Clear the filter or paste fewer rows/).waitFor();
    }
    await filter.fill("");
    assert.equal(await cell.textContent(), "First\nSecond");
    await page.getByRole("button", { name: "Edit B", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const name = dialog.getByRole("textbox");
    for (const invalid of ["a", "x".repeat(121)]) {
      await name.fill(invalid);
      await dialog.getByText("Save", { exact: true }).click();
      await dialog.getByRole("alert").waitFor();
      assert.equal(await name.inputValue(), invalid);
      if (invalid.length === 121) assert.match(await dialog.getByRole("alert").innerText(), /column name.*120 characters/i);
    }
    await name.fill("Total");
    await Promise.all([saved(), dialog.getByText("Save", { exact: true }).click()]);
    await page.reload();
    await page.getByRole("button", { name: "Edit Total", exact: true }).waitFor();
    assert.equal(await cell.textContent(), "First\nSecond");
    await page.getByText("2 rows", { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
} finally {
  await daemon.close();
  await rm(home, { recursive: true, force: true });
}
