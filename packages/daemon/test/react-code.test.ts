import { beforeAll, describe, expect, it } from "vitest";
import { reactCode, readyForReact } from "../src/react-code.js";

/** Run the code as the closed frame does, with a small stand-in for React that keeps what it is given. */
function run(source: string, libraries: Record<string, unknown> = {}): Record<string, any> {
  const exports: Record<string, any> = {};
  const h = (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children });
  new Function("exports", "$need", "$h", "$Fragment", reactCode(source).code)(exports, (from: string) => libraries[from], h, "fragment");
  return exports;
}

beforeAll(() => readyForReact());

describe("React code for the closed frame", () => {
  it("takes the types out and keeps the rest", () => {
    const made = run(`
      import { type FC, useState } from "react";
      import type { Other } from "./types";
      export type Props = { size?: "small" | "large" };
      interface Inner<T> extends Other { value: T }
      const pick = <T,>(list: T[], at: number): T => list[at]!;
      export function sum(this: void, a: number, b?: number): number { let c!: number; c = (a as number) + (b ?? 1); return c satisfies number; }
      export const second = pick<string>(["a", "b"], 1);
      export default class Box<T> implements Inner<T> { private readonly value?: T; static kind: string = "box"; }
    `, { react: { useState: () => 1 } });
    expect(made.sum(2)).toBe(3);
    expect(made.second).toBe("b");
    expect(made.default.kind).toBe("box");
  });

  it("writes JSX as React does", () => {
    const { default: made } = run(`
      const extra = { id: "x" };
      const Card = "card";
      export default (
        <>
          <Card.Head {...extra} title="A &amp; B" open data-kind="main" count={1 + 1} />
          <p>
            Skills & Files,
            {/* a note */}
            made&nbsp;here {" "}
            <b>now</b>
          </p>
        </>
      );
    `.replace('const Card = "card";', 'const Card = { Head: "head" };'));
    expect(made.type).toBe("fragment");
    expect(made.children).toHaveLength(2);
    expect(made.children[0]).toEqual({ type: "head", props: { id: "x", title: "A & B", open: true, "data-kind": "main", count: 2 }, children: [] });
    expect(made.children[1].children).toEqual(["Skills & Files,", "made\u00a0here ", " ", { type: "b", props: null, children: ["now"] }]);
  });

  it("reads imports and exports, with names that change", () => {
    const code = reactCode(`
      import React, { useRef as ref } from "react";
      import * as Kit from "./kit";
      import "./button.css";
      import type { X } from "./x";
      const Inner = () => <Kit.Icon />;
      export { Inner as Outer };
      export { Badge } from "./Badge";
      export const { a, b: [c] } = { a: 1, b: [2] };
      export type Kind = "main";
    `);
    expect(code.imports.map((each) => [each.from, each.names])).toEqual([
      ["react", ["default", "useRef"]],
      ["./kit", ["*"]],
      ["./button.css", []],
      ["./Badge", ["Badge"]],
    ]);
    expect(code.exports).toEqual(["Outer", "Badge", "a", "c"]);
    expect(code.types).toEqual(["Kind"]);
    expect(code.tags).toEqual(["Kit"]);
  });

  it("reads the props of a component from its type, with their notes and defaults", () => {
    const { props } = reactCode(`
      interface Shared { disabled?: boolean }
      export type ButtonProps = Shared & {
        /** What it looks like. */
        kind?: "main" | "plain";
        children: React.ReactNode; // The words on it.
        onPress(): void;
      };
      export const Button = React.memo(function Button({ kind = "main", children }: ButtonProps) { return <button>{children}</button>; });
      export function Plain({ label, size = 2 }) { return label; }
    `);
    expect(props.Button).toEqual([
      { name: "disabled", type: "boolean", required: false },
      { name: "kind", type: '"main" | "plain"', required: false, default: '"main"', about: "What it looks like." },
      { name: "children", type: "React.ReactNode", required: true, about: "The words on it." },
      { name: "onPress", type: "function", required: true },
    ]);
    expect(props.Plain).toEqual([{ name: "label" }, { name: "size", default: "2" }]);
  });

  it("makes the fields that a constructor's parameters name", () => {
    const given = reactCode("class Base { constructor(readonly name: string) {} }\nexport class Problem extends Base { constructor(name: string, private readonly line = 2, other?: number) { super(name); this.sum = this.line + (other ?? 0); } sum: number; }");
    const out: Record<string, any> = {};
    new Function("exports", "$need", "$h", "$Fragment", given.code)(out);
    expect(new out.Problem("a", 3, 4)).toMatchObject({ name: "a", line: 3, sum: 7 });
  });

  it("gives everything of another module, and loads one late", async () => {
    const given = reactCode('export * from "./b";\nexport * as all from "./c";\nexport const own = 1;\nexport const late = () => import("./d");\nexport const mode = import.meta.env.MODE;');
    expect(given.stars).toEqual(["./b"]);
    expect(given.exports).toEqual(["all", "own", "late", "mode"]);
    expect(given.imports.map((each) => each.from)).toEqual(["./b", "./c", "./d"]);
    const out: Record<string, any> = {};
    new Function("exports", "$need", "$h", "$Fragment", given.code)(out, (from: string) => ({ from, own: 2, default: 3 }));
    expect({ ...out, late: undefined }).toMatchObject({ from: "./b", own: 1, all: { from: "./c" }, mode: "development" });
    expect(out.default).toBeUndefined();
    expect(await out.late()).toMatchObject({ from: "./d" });
  });

  it("says which line is wrong", () => {
    expect(() => reactCode("export function A() {\n  return <div>\n    <b>hi</div>;\n}")).toThrow("Line 3: </div> closes <b> of line 3. Close <b> first.");
    expect(() => reactCode("export const a = {\n  b: 1,,\n};")).toThrow(/^Line 2: /);
    expect(() => reactCode("export default () => (\n <div>\n  <p>a</p>\n);")).toThrow("Line 2: <div> is not closed.");
    expect(() => reactCode("const a = 1;\nenum Size { small }")).toThrow(/^Line 2: an enum cannot run here/);
    expect(() => reactCode("const a = 1;\n\nconst b = import(a);")).toThrow(/^Line 3: import\(\) can only load a file that it names/);
    expect(() => reactCode(`export const a = ${"(".repeat(30_000)}1${")".repeat(30_000)};`)).toThrow(/^Line 1: /);
  });
});
