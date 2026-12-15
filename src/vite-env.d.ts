/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The stats Worker; set only for official release builds (see `src/lib/usage.ts`). */
  readonly VITE_CHURCH_SLIDES_STATS_URL?: string;
  /** The web app's Sentry DSN (web/vite.web.config.ts); none elsewhere. */
  readonly VITE_CHURCH_SLIDES_SENTRY_DSN?: string;
  /** package.json's version, in the web app. */
  readonly VITE_APP_VERSION?: string;
}
