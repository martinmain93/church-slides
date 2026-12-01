// The web app runs in a browser: a module that needs the slides computer
// (Tauri, the AI engine, the desktop's library or settings) must never be
// part of it. Every import the build follows is checked, however deep, so a
// shared screen that reaches one through a helper fails the build — not the
// page in someone's hands. Desktop parts are handed to shared screens through
// `src/components/platform.tsx` instead.

const FORBIDDEN = [
  /^@tauri-apps\//,
  /^@\/lib\/(tauri|invoke|displayLook|sidecarClient|sidecarConnection|usage)$/,
  /^@\/library\/desktop$/,
  /^@\/components\/desktopPlatform$/,
];

export function browserOnly() {
  return {
    name: "church-slides-browser-only",
    enforce: "pre",
    resolveId(source, importer) {
      if (FORBIDDEN.some((re) => re.test(source))) {
        const from = importer ? importer.replace(/^.*\/src\//, "src/") : "the web app";
        throw new Error(`${from} imports ${source}, which needs the slides computer. Hand it in through components/platform.tsx.`);
      }
      return null;
    },
  };
}
