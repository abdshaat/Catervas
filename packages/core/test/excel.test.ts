import { describe, expect, it } from "vitest";
import { excelDate } from "../src/excel.js";

describe("Excel exports", () => {
  it("uses the first supported date and rejects impossible dates", () => {
    expect(excelDate("1900-03-01")).toBe(61);
    for (const day of ["1899-12-31", "1900-02-29", "2024-13-01", "2025-02-29", "2024-2-9"]) {
      expect(excelDate(day)).toBeNull();
    }
  });
});
