import { describe, expect, it } from "vitest";
import { placeAt } from "../src/address";
import { mockupPageAddress, mockupPageAt } from "../src/mockupAddress";

// A mockup of the Design System opens alone in a tab of its own.
describe("the address of a mockup's own tab", () => {
  it("names the workspace, the design system, the mockup and the look, and reads them back", () => {
    const place = { groupId: "grp_1", systemId: "dsy_1", entryId: "dse_1", theme: "dark" as const };
    const address = mockupPageAddress(place);
    expect(address).toBe("/workspaces/grp_1/design-system/dsy_1/mockup/dse_1?theme=dark");
    const [path, query] = address.split("?");
    expect(mockupPageAt(path!, `?${query}`)).toEqual(place);
    expect(mockupPageAddress({ ...place, theme: "light" })).toBe("/workspaces/grp_1/design-system/dsy_1/mockup/dse_1");
    expect(mockupPageAt("/workspaces/grp_1/design-system/dsy_1/mockup/dse_1")?.theme).toBe("light");
  });

  it("keeps every other address for the dashboard", () => {
    expect(mockupPageAt("/")).toBeNull();
    expect(mockupPageAt("/workspaces/grp_1/design-system/dsy_1")).toBeNull();
    expect(mockupPageAt("/workspaces/grp_1/design-system/dsy_1/mockup")).toBeNull();
    expect(mockupPageAt("/workspaces/grp_1/design-system/dsy_1/frame/dse_1")).toBeNull();
    expect(mockupPageAt("/workspaces/grp_1/design-system/dsy_1/mockup/dse_1/more")).toBeNull();
    expect(mockupPageAt("/workspaces/%E0%A4%A/design-system/dsy_1/mockup/dse_1")).toBeNull();
    // The dashboard itself names no place at this address, so the tab never opens a screen of the app instead.
    expect(placeAt("/workspaces/grp_1/design-system/dsy_1/mockup/dse_1")).toBeNull();
  });

  it("keeps names with spaces and slashes in one part each", () => {
    const place = { groupId: "grp 1", systemId: "a/b", entryId: "dse_1", theme: "light" as const };
    expect(mockupPageAt(mockupPageAddress(place))).toEqual(place);
  });
});
