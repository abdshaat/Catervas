import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { AgentView } from "@catervas/daemon";
import { SkillsPage } from "../src/Skills";

function included(count: number) {
  const agent = {
    id: "ada",
    name: "Ada",
    skills: Array.from({ length: count }, (_, i) => `skill-${i + 1}`),
    inheritedSkills: ["team-skill"],
    group: { name: "Team" },
  } as AgentView;
  return renderToStaticMarkup(createElement(SkillsPage, { agent, catalog: [], shelf: [], restartWaiting: false }))
    .split("</section>")[0]!;
}

it("offers the full list above six skills and counts workspace skills on later pages", () => {
  const html = included(6);
  expect(html).toContain("View all included skills");
  expect(html.indexOf("View all included skills")).toBeLessThan(html.indexOf("<ul"));
  expect(html).toContain("1 to 6 of 7");
  expect(html).toContain("Page 1 of 2");
  expect(html.match(/<li /g)).toHaveLength(6);
  expect(html).not.toContain('title="team-skill"');
});

it("shows a complete single page without extra controls", () => {
  const html = included(5);
  expect(html).toContain('title="team-skill"');
  expect(html).not.toContain("View all included skills");
  expect(html).not.toContain("Pages of");
});
