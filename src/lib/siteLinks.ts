/** Pages on the Church Slides site the apps link to. */

export const SITE_URL = "https://churchslides.app/";

export const PRIVACY_URL = "https://churchslides.app/privacy";

export const TERMS_URL = "https://churchslides.app/terms";

/** The help's home page, or one article: in the desktop app, for its own
 * version, so the steps match these screens. The web app is always the newest,
 * and so is the help it opens. */
export function helpUrl(article?: string): string {
  const version = "__TAURI_INTERNALS__" in globalThis ? import.meta.env.VITE_APP_VERSION : undefined;
  const mine = version ? `${version.split(".").slice(0, 2).join(".")}/` : "";
  return `https://churchslides.app/docs/${mine}${article ? `${article}/` : ""}`;
}

/** Every file format the song import reads, and how to export from other apps. */
export const FORMATS_URL = "https://churchslides.app/formats";

/** The web app: an organization's songs and services, and following a service live. */
export const WEB_APP_URL = "https://app.churchslides.app";
