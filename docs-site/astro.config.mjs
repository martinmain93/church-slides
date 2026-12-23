import { readFileSync } from "node:fs";

import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

const { tabs } = JSON.parse(readFileSync(new URL("../docs/help/contents.json", import.meta.url), "utf8"));

export default defineConfig({
  site: "https://churchslides.app",
  base: process.env.HELP_BASE ?? "/docs/",
  outDir: process.env.HELP_OUT ?? "./dist",
  trailingSlash: "always",
  devToolbar: { enabled: false },
  // The article format and search are shared with the app (../src/help).
  vite: { server: { fs: { allow: [".."] } } },
  integrations: [
    starlight({
      title: "Church Slides Help",
      logo: { src: "../site/logo.svg", alt: "" },
      favicon: "/favicon.svg",
      // Ours knows what people call things (each article's `words`).
      pagefind: false,
      components: { Search: "./src/components/Search.astro" },
      customCss: ["./src/styles/help.css"],
      sidebar: tabs.map((t) => ({ label: t.label, collapsed: true, items: t.articles.map((slug) => ({ slug })) })),
      tableOfContents: false,
      disable404Route: true,
      // Like the rest of the site, until it's decided otherwise
      // (docs/roadmap/HELP_DOCS.md, open questions).
      head: [{ tag: "meta", attrs: { name: "robots", content: "noindex" } }],
    }),
  ],
});
