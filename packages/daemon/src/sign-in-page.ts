const safe = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The page loads nothing, and only its own small style counts. */
export const SIGN_IN_PAGE_RULES = "default-src 'none'; style-src 'unsafe-inline'";

/**
 * The page a browser shows at the end of a sign-in, in the look of the account pages at accounts.catervas.com. It
 * loads nothing. `good` draws Cato happy with the line joined; otherwise the line is broken and the words say what to do.
 * `back` names a link to the dashboard, for a page that can stand in the dashboard's own tab when the browser opened
 * no new one.
 */
export function signInPage(rawTitle: string, rawDetail: string, good = true, back?: string): string {
  const title = safe(rawTitle);
  const detail = safe(rawDetail);
  const tuft = "M0 11Q0 0 11 0L83 0Q92 0 92 9L92 10Q92 14 89.17 16.83L23.24 82.76Q19 87 13 87L9 87Q0 87 0 78Z";
  const face = good
    ? `<path d="M-15 2Q-9.5-7-4 2M4 2Q9.5-7 15 2" fill="none" stroke="#14161A" stroke-width="4" stroke-linecap="round"/>`
    : `<g fill="#14161A"><rect x="-14" y="0" width="9" height="4.5" rx="2.2"/><rect x="5" y="0" width="9" height="4.5" rx="2.2"/></g>`;
  return (
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>` +
      // The colours of the design system "Catervas website"; this page is shown outside the dashboard, so it carries its own small style.
      `<style>:root{color-scheme:light dark;--ink:light-dark(#14161A,#F7F4EE);--page:light-dark(#fff,#0E0F12)}` +
      `body{margin:0;min-height:100dvh;display:flex;flex-direction:column;background:radial-gradient(50% 45% at 12% 0,light-dark(#007F8A24,#1A8C9630),transparent 75%),radial-gradient(45% 45% at 92% 6%,light-dark(#7951CA20,#8E6DD22c),transparent 75%),radial-gradient(60% 40% at 50% 104%,#FFC23D2b,transparent 75%),var(--page);color:light-dark(#575B63,#A7ABB3);font:17px/1.5 Geist,ui-sans-serif,system-ui,sans-serif}` +
      `.brand{display:flex;align-items:center;gap:.6rem;padding:2rem 2.5rem;font-weight:650;letter-spacing:-.02em;color:var(--ink)}` +
      `main{margin:auto;padding:0 1.5rem 14vh;max-width:28rem;text-align:center}h1{margin:1.75rem 0 .6rem;font:600 clamp(1.9rem,5vw,2.4rem)/1.1 "Schibsted Grotesk",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.025em;color:var(--ink);text-wrap:balance}p{margin:0;text-wrap:balance}` +
      `.cato{width:104px;height:118px}@media(prefers-reduced-motion:no-preference){.good .cato{animation:hop .7s cubic-bezier(.2,0,0,1) .1s both}@keyframes hop{0%{transform:translateY(10px)}45%{transform:translateY(-12px)}100%{transform:none}}}</style>` +
      `<div class="brand"><svg aria-hidden="true" viewBox="0 0 100 100" height="24" width="24"><path fill="currentColor" d="${tuft}"/><rect x="55" y="55" width="44" height="44" rx="9" fill="#FFC23D" stroke="#9A6600" stroke-width="3"/></svg>Catervas</div>` +
      `<main${good ? ` class="good"` : ""}><svg class="cato" viewBox="-42 -68 84 110" aria-hidden="true"><path transform="translate(-40 -66) scale(.36)" fill="light-dark(#007F8A,#1A8C96)" d="${tuft}"/><rect x="-40" y="-40" width="80" height="80" rx="22" fill="#FFC23D"/>${face}</svg>` +
      `<h1>${title}</h1><p>${detail}</p>${back ? `<p style="margin-top:1rem"><a href="/" style="color:var(--ink)">${safe(back)}</a></p>` : ""}</main></html>`
  );
}
