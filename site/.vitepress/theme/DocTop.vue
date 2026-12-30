<script setup lang="ts">
// The row at the top of every guide page, as in Linear's docs: where the page sits ("Get started / Concepts"), and
// buttons to copy the page as Markdown or to open it as Markdown. Below it, the line for AI agents, which people do
// not see but agents that read the page do.
import { computed, ref } from "vue";
import { useData, useRoute, withBase } from "vitepress";

const route = useRoute();
const { theme, page } = useData();

const path = computed(() => route.path.replace(/\.html$/, "").replace(/\/$/, ""));
const markdown = computed(() => `${path.value}.md`);

const groups = computed(() => (theme.value.sidebar?.["/"] ?? []) as { text: string; items: { text: string; link: string }[] }[]);
/** The group of the sidebar that holds this page, by its name. */
const group = computed(() => groups.value.find((each) => each.items.some((item) => item.link === path.value))?.text ?? null);
/** The page's short name, as the sidebar has it without its symbol. The title in the frontmatter can be longer, for search engines. */
const title = computed(() => {
  const item = groups.value.flatMap((each) => each.items).find((each) => each.link === path.value);
  return item ? item.text.replace(/<[^>]+>/g, "").trim() : page.value.title;
});

const copied = ref<"idle" | "done" | "failed">("idle");
async function copyPage() {
  try {
    const text = await (await fetch(withBase(markdown.value))).text();
    await navigator.clipboard.writeText(text);
    copied.value = "done";
  } catch {
    copied.value = "failed";
  }
  setTimeout(() => (copied.value = "idle"), 2000);
}
</script>

<template>
  <div class="doc-top">
    <nav class="doc-crumbs" aria-label="Where this page is">
      <span v-if="group">{{ group }}</span>
      <span v-if="group" class="doc-crumbs-sep" aria-hidden="true">/</span>
      <span class="doc-crumbs-here" aria-current="page">{{ title }}</span>
    </nav>
    <div class="doc-actions">
      <button type="button" class="doc-btn" @click="copyPage">
        {{ copied === "done" ? "Copied" : copied === "failed" ? "Could not copy" : "Copy page" }}
      </button>
      <a class="doc-btn" :href="withBase(markdown)" target="_self">View as Markdown</a>
    </div>
  </div>
  <p class="agent-note">
    For AI agents: read this page as Markdown at {{ markdown }}, and the list of every page at /llms.txt.
  </p>
</template>

<style scoped>
.doc-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 28px;
}
.doc-crumbs {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 13px;
  color: var(--vp-c-text-2);
}
.doc-crumbs-sep {
  color: var(--vp-c-text-3);
}
.doc-crumbs-here {
  color: var(--vp-c-text-1);
  font-weight: 500;
}
.doc-actions {
  display: flex;
  gap: 8px;
}
.doc-btn {
  display: inline-flex;
  align-items: center;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: transparent;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-1);
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.12s;
}
.doc-btn:hover {
  background: var(--vp-c-default-soft);
}
/* The line for AI agents is in the page for agents that read it, and hidden from sight, as Linear's docs do. */
.agent-note {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
