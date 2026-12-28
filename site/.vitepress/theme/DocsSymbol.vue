<script setup lang="ts">
// The symbol of each group of the docs, in the style and colours of the dashboard's place symbols
// (packages/web/src/placeSymbols.tsx): a solid shape whose details are cut out through a mask, so it reads at small
// sizes and on light and dark pages alike. The colours are the same palette, so every card belongs to one set.
import { computed } from "vue";

type Name = "start" | "talk" | "plan" | "workspaces" | "connections" | "reference" | "agents";

const props = defineProps<{ name: Name; size?: number }>();

const C = {
  yellow: "#ffc23d",
  amber: "#ff9f1c",
  pink: "#ff5c8a",
  pinkLight: "#ffa8c1",
  cyan: "#2ec4e6",
  cyanLight: "#a6ebf7",
  indigo: "#7c86ff",
  indigoLight: "#c4c9ff",
  green: "#2ecf9a",
  greenLight: "#a3f0d2",
  violet: "#a78bfa",
  violetLight: "#d2c4ff",
  violetDeep: "#8a63ff",
  orange: "#ff8a3d",
  orangeLight: "#ffc7a0",
};

const mask = computed(() => `docs-symbol-${props.name}`);
</script>

<template>
  <svg :width="size ?? 24" :height="size ?? 24" viewBox="0 0 24 24" aria-hidden="true" class="docs-symbol">
    <!-- Get started: a yellow flag on an amber pole, with a star cut out of the flag. -->
    <template v-if="name === 'start'">
      <defs>
        <mask :id="mask" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <g fill="#fff"><rect x="3.5" y="2" width="3" height="20" rx="1.5" /><path d="M6 3h13.5a1 1 0 0 1 .8 1.6L17.2 9l3.1 4.4a1 1 0 0 1-.8 1.6H6z" /></g>
          <path d="m12.3 5.6 1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3z" fill="#000" />
        </mask>
      </defs>
      <g :mask="`url(#${mask})`">
        <rect x="3" y="1" width="4" height="22" :fill="C.amber" />
        <rect x="6" y="2" width="16" height="14" :fill="C.yellow" />
      </g>
    </template>

    <!-- Talk to your agent: a pink speech bubble with three dots cut out, in front of a pale one. -->
    <template v-else-if="name === 'talk'">
      <defs>
        <mask :id="mask" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <g fill="#fff">
            <rect x="9" y="2" width="13" height="10" rx="3" />
            <path d="M5 7h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H9.5L5.6 22v-3H5a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3z" stroke="#000" stroke-width="1.6" />
          </g>
          <g fill="#000"><circle cx="6.5" cy="13" r="1.3" /><circle cx="10" cy="13" r="1.3" /><circle cx="13.5" cy="13" r="1.3" /></g>
        </mask>
      </defs>
      <g :mask="`url(#${mask})`">
        <rect x="9" y="2" width="13" height="10" :fill="C.pinkLight" />
        <path d="M1 6h18v17H1z" :fill="C.pink" />
      </g>
    </template>

    <!-- Plan and track work: a cyan panel with a pale top and three bars of different lengths cut out. -->
    <template v-else-if="name === 'plan'">
      <defs>
        <mask :id="mask" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect x="2.5" y="2.5" width="19" height="19" rx="3" fill="#fff" />
          <path d="M8 7v9M12 7v5M16 7v7" stroke="#000" stroke-width="2.4" stroke-linecap="round" fill="none" />
        </mask>
      </defs>
      <g :mask="`url(#${mask})`">
        <rect x="2.5" y="2.5" width="19" height="19" :fill="C.cyan" />
        <rect x="2.5" y="2.5" width="19" height="3.6" :fill="C.cyanLight" />
      </g>
    </template>

    <!-- Workspaces and agents: two indigo workspace tiles, one in front of the other, each kept apart by a gap. -->
    <template v-else-if="name === 'workspaces'">
      <defs>
        <mask :id="mask" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <g fill="#fff"><rect x="8.5" y="2.5" width="13" height="13" rx="3" /><rect x="2.5" y="8.5" width="13" height="13" rx="3" stroke="#000" stroke-width="1.8" /></g>
          <g fill="#000"><rect x="6.4" y="13" width="1.8" height="3.4" rx=".9" /><rect x="9.8" y="13" width="1.8" height="3.4" rx=".9" /></g>
        </mask>
      </defs>
      <g :mask="`url(#${mask})`">
        <rect x="8.5" y="2.5" width="13" height="13" :fill="C.indigoLight" />
        <rect x="2" y="8" width="14" height="14" :fill="C.indigo" />
      </g>
    </template>

    <!-- Connections: a green plug with its two pins and a pale cable, the plug's join cut out. -->
    <template v-else-if="name === 'connections'">
      <defs>
        <mask :id="mask" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <g fill="#fff">
            <rect x="8.6" y="1.5" width="2.2" height="6" rx="1.1" />
            <rect x="13.2" y="1.5" width="2.2" height="6" rx="1.1" />
            <path d="M5.5 7h13v4.5a6.5 6.5 0 0 1-13 0z" />
            <rect x="10.6" y="16.5" width="2.8" height="6" rx="1.4" />
          </g>
          <path d="M9 11h6" stroke="#000" stroke-width="1.8" stroke-linecap="round" />
        </mask>
      </defs>
      <g :mask="`url(#${mask})`">
        <rect x="5" y="1" width="14" height="17" :fill="C.green" />
        <rect x="5" y="17.5" width="14" height="6" :fill="C.greenLight" />
      </g>
    </template>

    <!-- Reference: three violet books, the last one leaning, as the dashboard's Library. -->
    <template v-else-if="name === 'reference'">
      <defs>
        <mask :id="mask" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <g fill="#fff">
            <rect x="2.5" y="3.5" width="4.6" height="17.5" rx="1.2" />
            <rect x="8.4" y="6.5" width="4.6" height="14.5" rx="1.2" />
            <rect x="15" y="4.6" width="4.6" height="16.6" rx="1.2" transform="rotate(-14 17.3 21.2)" />
          </g>
          <path d="M3.6 7h2.4M9.5 10h2.4" stroke="#000" stroke-width="1.5" stroke-linecap="round" />
        </mask>
      </defs>
      <g :mask="`url(#${mask})`">
        <rect x="2.5" y="3.5" width="4.6" height="17.5" :fill="C.violet" />
        <rect x="8.4" y="6.5" width="4.6" height="14.5" :fill="C.violetLight" />
        <rect x="13" y="2" width="11" height="22" :fill="C.violetDeep" />
      </g>
    </template>

    <!-- For AI agents: an orange page with a pale folded corner and the two marks of code, < >, cut out. -->
    <template v-else>
      <defs>
        <mask :id="mask" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#fff" />
          <g stroke="#000" fill="none" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2v4.2a1.8 1.8 0 0 0 1.8 1.8H20" stroke-width="1.4" />
            <path d="m9.6 12-2.4 2.4 2.4 2.4M14.4 12l2.4 2.4-2.4 2.4" stroke-width="1.9" />
          </g>
        </mask>
      </defs>
      <g :mask="`url(#${mask})`">
        <path d="M4 2h16v20H4z" :fill="C.orange" />
        <path d="M14 2v4.2a1.8 1.8 0 0 0 1.8 1.8H20z" :fill="C.orangeLight" />
      </g>
    </template>
  </svg>
</template>

<style scoped>
.docs-symbol {
  display: block;
  flex-shrink: 0;
}
</style>
