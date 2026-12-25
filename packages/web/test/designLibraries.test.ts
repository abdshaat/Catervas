import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { clsx, cva, Link, merge, Picture, Slot } from "../src/designLibraries.js";

/* The small packages that a design system's frame has for the code of a project (src/designLibraries.tsx). */
describe("the packages of a design system's frame", () => {
  it("joins class names, and keeps the last of two Tailwind classes for the same thing", () => {
    expect(clsx("a", ["b", { c: true, d: false }], null, 0 as never, "e")).toBe("a b c e");
    expect(merge("px-4 py-2 p-3")).toBe("p-3");
    expect(merge("p-3 px-4")).toBe("p-3 px-4");
    expect(merge("bg-red-500 text-sm text-ink hover:bg-ink", "bg-ink")).toBe("text-sm text-ink hover:bg-ink bg-ink");
    expect(merge("text-sm font-medium", "text-lg font-bold")).toBe("text-lg font-bold");
    expect(merge("h-9 w-9 size-4 rounded-md rounded-full")).toBe("size-4 rounded-full");
    expect(merge("flex hidden md:flex")).toBe("hidden md:flex");
    // Names that are not Tailwind's stay as they are.
    expect(merge("p-main p-side btn btn")).toBe("p-main p-side btn btn");
  });

  it("makes the classes of a variant as class-variance-authority does", () => {
    const button = cva("btn", { variants: { kind: { main: "solid", plain: ["line", "thin"] }, wide: { true: "w-full" } }, compoundVariants: [{ kind: "main", wide: true, class: "big" }, { kind: ["plain", "main"], className: "any" }], defaultVariants: { kind: "main" } });
    expect(button()).toBe("btn solid any");
    expect(button({ kind: "plain", className: "mine" })).toBe("btn line thin any mine");
    expect(button({ wide: true, class: "x" })).toBe("btn solid w-full big any x");
    expect(button({ kind: null })).toBe("btn");
    expect(cva("only")()).toBe("only");
  });

  it("puts the props of a Slot on its child", () => {
    const html = renderToStaticMarkup(h(Slot, { className: "btn", title: "Go", style: { color: "red" } } as never, h("a", { href: "/x", className: "mine", title: "Mine", style: { margin: 0 } }, "Go")));
    expect(html).toBe('<a class="btn mine" title="Mine" style="color:red;margin:0" href="/x">Go</a>');
  });

  it("shows a link and a picture of a framework as plain ones", () => {
    expect(renderToStaticMarkup(h(Link, { href: { pathname: "/shop" }, prefetch: false } as never, "Shop"))).toBe('<a href="/shop">Shop</a>');
    expect(renderToStaticMarkup(h(Link, { to: "/shop", className: ({ isActive }: { isActive: boolean }) => (isActive ? "on" : "off") } as never, "Shop"))).toBe('<a class="off" href="/shop">Shop</a>');
    expect(renderToStaticMarkup(h(Picture, { src: { src: "a.png" }, alt: "A", width: 20, height: 10, priority: true } as never))).toBe('<img src="a.png" alt="A" width="20" height="10"/>');
  });
});
