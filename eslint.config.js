// The app's lint: TypeScript's recommended rules plus the React hooks rules.
// `tsc` already reports unused names, so ESLint doesn't repeat it.
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "build/**",
      "site/**",
      "docs-site/**",
      "relay/**",
      "web/dist/**",
      "stats/**",
      "src-tauri/**",
      "sidecar/**",
      "research/**",
      "node_modules/**",
      ".claude/**",
      "src/types/generated.ts",
      "**/*.d.ts",
      ".tsbuild/**",
    ],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  // Layers (docs/roadmap/WEB_AND_MOBILE.md): `core` is shared by every
  // client, so it imports no UI or platform; the library interface imports no
  // platform. Each platform's implementation lives beside it.
  {
    files: ["src/core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["react", "react-dom", "react/*"], message: "src/core has no UI: it's shared by every client." },
            { group: ["@tauri-apps/*"], message: "src/core runs on every platform, not only the desktop." },
            { group: ["@/lib/*", "@/components/*", "@/library/*"], message: "src/core imports only from src/core." },
          ],
        },
      ],
    },
  },
  {
    files: ["src/library/source.ts", "src/library/context.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@tauri-apps/*", "@/lib/tauri", "@/lib/invoke"], message: "Platform code goes in its own implementation (desktop.ts)." },
          ],
        },
      ],
    },
  },
  // The web app and its library run in a browser: nothing from Tauri, and
  // nothing from the desktop's library either. This is quick feedback in the
  // editor; `pnpm web:build` checks every import the app really makes, however
  // deep (scripts/vite-plugin-browser-only.mjs). That holds for the desktop
  // views and helpers it shares too (the slide cards and what they use):
  // add a file here when the web app starts importing it.
  {
    files: [
      "src/web/**/*.{ts,tsx}",
      "src/library/web/**/*.{ts,tsx}",
      "src/lib/account/**/*.ts",
      "web/**/*.{ts,tsx}",
      "src/components/{KeyBadge,ServiceKeyBadge}.tsx",
      "src/components/band/{BandLinkMaker,ChartControls,ChordLyrics,QrCode,SongChart}.tsx",
      "src/components/settings/OrganizationTeam.tsx",
      "src/components/home/ServiceList.tsx",
      "src/components/library/{ChartImportDialog,ChordPickerPopover,fileImportTools,KeySignaturePicker,LibraryView,ProjectorSlideCard,SearchUnderstood,SongEditor,SongPreview,UnreadableFiles,useSongFileImport}.tsx",
      "src/components/presentation/{LookEditor,MiniSlide,SlideStage,StageSurface}.tsx",
      "src/components/setlists/{ServiceBuilder,SetlistSlideCard,SetlistSongSlides}.tsx",
      "src/components/platform.tsx",
      "src/components/ui/{button,input,Menu,ResizablePanels,textarea}.tsx",
      "src/library/context.tsx",
      "src/lib/chords/{chart,chord,editorText,keyColor,lineWords,suggestions}.ts",
      "src/lib/chords/import/{fileName,index,inferKey,pdf,pdfLayout,plan,relabel,text,toSong,types,xml}.ts",
      "src/lib/otherApps/{freeshow,openlp,opensong,osz,proFile,propresenter,protobuf,rtf,types,zip}.ts",
      "src/lib/files.ts",
      "src/lib/smartSearch/{hymns,musicalFit,occasions,parseQuery,search,useSmartSearch}.ts",
      "src/lib/{confirm,toast}.tsx",
      "src/lib/{useNarrow,containerUnits,deleteSongText,look,parseSong,serviceItemContent,serviceItems,setlistName,slideKeys,slideSequence,slideSplit,useServiceDateField,utils}.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@tauri-apps/*",
                "@/lib/tauri",
                "@/lib/invoke",
                "@/library/desktop",
                "@/lib/displayLook",
                "@/lib/sidecarClient",
                "@/lib/sidecarConnection",
                "@/lib/usage",
              ],
              message: "The web app runs in a browser: no Tauri or AI engine, directly or through desktop modules (hand it in through components/platform.tsx).",
            },
          ],
        },
      ],
    },
  },
);
