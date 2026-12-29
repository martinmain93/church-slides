import { readFileSync } from "node:fs";

import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

// Written by scripts/prepare.mjs for the version being built.
const { contents } = JSON.parse(readFileSync(new URL("./src/help.json", import.meta.url), "utf8"));

export default defineConfig({
  site: "https://churchslides.app",
  base: process.env.HELP_BASE ?? "/docs/",
  outDir: process.env.HELP_OUT ?? "./dist",
  trailingSlash: "always",
  devToolbar: { enabled: false },
  // The article format and search are shared with the app (../src/help).
  vite: { server: { fs: { allow: [".", "../src/help", "../site"] } } },
  integrations: [
    starlight({
      title: "Church Slides Help",
      favicon: "/favicon.svg",
      // Ours knows what people call things (each article's `words`).
      pagefind: false,
      // The website's bar, footer and light and dark choice (../site/shell.css, theme.js).
      components: {
        Header: "./src/components/Header.astro",
        Search: "./src/components/Search.astro",
        Footer: "./src/components/Footer.astro",
        MobileMenuFooter: "./src/components/MobileMenuFooter.astro",
        ThemeProvider: "./src/components/ThemeProvider.astro",
      },
      customCss: ["../site/theme.css", "../site/shell.css", "./src/styles/help.css"],
      sidebar: contents.tabs.map((t) => ({ label: t.label, collapsed: true, items: t.articles.map((slug) => ({ slug })) })),
      tableOfContents: false,
      disable404Route: true,
      // Like the rest of the site, until it's decided otherwise
      // (docs/roadmap/HELP_DOCS.md, open questions).
      head: [
        { tag: "meta", attrs: { name: "robots", content: "noindex" } },
        // The font, fetched with the page: without it the words show in another
        // one first and change size a moment later.
        { tag: "link", attrs: { rel: "preload", href: "/fonts/instrument-sans-latin-wght-normal.woff2", as: "font", type: "font/woff2", crossorigin: true } },
        // Here, not in the styles: read any later, Chrome sometimes skips the
        // fade between pages (site/shell.css). As on the website.
        { tag: "style", content: "@media (prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}" },
        // The left tabs always open at the article being read. Starlight would
        // reopen what was open on the page before instead.
        { tag: "script", content: "try{sessionStorage.removeItem('sl-sidebar-state')}catch{}" },
      ],
    }),
  ],
});
