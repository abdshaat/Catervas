<script setup lang="ts">
// The links that stay at the foot of the sidebar, as Linear's docs keep Docs, Developers, Learn and Contact support
// there: the docs home, the pages for AI agents, the code, the website and the place to report a problem.
import { withBase } from "vitepress";
import { icon } from "../icons";

const links = [
  { text: "Docs home", link: withBase("/"), icon: "home", outside: false },
  { text: "For AI agents", link: withBase("/guide/for-agents"), icon: "code", outside: false },
  { text: "Source code on GitHub", link: "https://github.com/abdshaat/Catervas", icon: "github", outside: true },
  { text: "catervas.com", link: "https://catervas.com", icon: "globe", outside: true },
  { text: "Report a problem", link: "https://github.com/abdshaat/Catervas/issues", icon: "help", outside: true },
];
</script>

<template>
  <div class="sb-foot">
    <a
      v-for="item in links"
      :key="item.text"
      class="sb-foot-link"
      :href="item.link"
      v-bind="item.outside ? { target: '_blank', rel: 'noopener' } : {}"
    >
      <span v-html="icon(item.icon)" class="sb-foot-icon" />
      <span>{{ item.text }}</span>
    </a>
  </div>
</template>
