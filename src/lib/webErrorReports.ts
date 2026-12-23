/**
 * Error reports from the web app (app.churchslides.app) to Sentry, the same
 * place the desktop app's go. On unless the person turns them off (Account →
 * Privacy), and only in the official deploy: the DSN is baked in at build
 * time from `VITE_CHURCH_SLIDES_SENTRY_DSN`, so a build from source and the
 * dev server send nothing. The desktop app reports from its own process
 * (`src-tauri/src/telemetry.rs`), so this does nothing there.
 *
 * What a report holds: the error, the page's path (no query), the browser,
 * the app's version, and for Ask the request's reference, how far it got, how
 * long it took and how many files of which kinds. Never what was typed, file
 * names, songs or anything from the library. The privacy page says so.
 */

const CHOICE_KEY = "church-slides:error-reports";

type SentryModule = typeof import("@sentry/browser");
let sentry: Promise<SentryModule | null> | null = null;

export function dsn(): string {
  return import.meta.env.VITE_CHURCH_SLIDES_SENTRY_DSN ?? "";
}

/** Whether this build can send reports at all (the official web deploy). */
export function webErrorReportsAvailable(): boolean {
  // Not in the desktop app (it reports from its own process). Checked here,
  // not through lib/invoke, which the web build can't import.
  const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  return !desktop && !import.meta.env.DEV && dsn() !== "";
}

export function webErrorReportsOn(): boolean {
  try {
    return localStorage.getItem(CHOICE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setWebErrorReports(on: boolean): void {
  try {
    if (on) localStorage.removeItem(CHOICE_KEY);
    else localStorage.setItem(CHOICE_KEY, "off");
  } catch {
    // Storage unavailable: the choice lasts until the page closes.
  }
  if (on) void start();
}

/** Loads Sentry if this build sends reports and the person hasn't said no.
 * Call once at start; reports before then are dropped. */
export function startWebErrorReports(): void {
  if (webErrorReportsAvailable() && webErrorReportsOn()) void start();
}

function start(): Promise<SentryModule | null> {
  if (!webErrorReportsAvailable()) return Promise.resolve(null);
  sentry ??= import("@sentry/browser")
    .then((S) => {
      S.init({
        dsn: dsn(),
        release: `church-slides-web@${import.meta.env.VITE_APP_VERSION ?? "dev"}`,
        environment: location.hostname,
        // Nothing about the person or their requests: no user, cookies,
        // headers, bodies or query strings.
        dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, genAI: { inputs: false, outputs: false } },
        // Errors only: no breadcrumbs (they'd carry console lines and what
        // was clicked), no tracing, no replays.
        defaultIntegrations: false,
        integrations: [S.globalHandlersIntegration(), S.linkedErrorsIntegration(), S.dedupeIntegration()],
        maxBreadcrumbs: 0,
        beforeSend: (event) => (webErrorReportsOn() ? scrub(event) : null),
      });
      return S;
    })
    .catch(() => null);
  return sentry;
}

/** No query or hash (they can hold a sign-in code), no user. */
function scrub<E extends { request?: { url?: string; query_string?: unknown; cookies?: unknown; headers?: Record<string, string> }; user?: unknown }>(event: E): E {
  if (event.request) {
    if (event.request.url) event.request.url = event.request.url.split(/[?#]/)[0];
    delete event.request.query_string;
    delete event.request.cookies;
    if (event.request.headers) event.request.headers = { "User-Agent": event.request.headers["User-Agent"] ?? "" };
  }
  delete event.user;
  return event;
}

export interface AskFailure {
  /** The request's reference, shown to the person and in the server's log. */
  ref: string;
  /** Our own message ("Ask took too long to answer…"). */
  message: string;
  /** What it was doing when it failed ("Thinking…"), never what was asked. */
  stage: string | null;
  seconds: number;
  /** Kinds of the attached files, by extension ("pdf", "odt"). */
  fileKinds: string[];
  model: string;
}

/** An Ask request that failed (not one the person stopped). */
export function reportAskFailure(f: AskFailure): void {
  if (!webErrorReportsAvailable() || !webErrorReportsOn()) return;
  void start().then((S) => {
    if (!S) return;
    S.withScope((scope) => {
      scope.setTag("feature", "ask");
      scope.setTag("ref", f.ref);
      scope.setTag("model", f.model);
      scope.setContext("ask", { stage: f.stage, seconds: f.seconds, files: f.fileKinds.length, kinds: [...new Set(f.fileKinds)].join(",") });
      scope.setFingerprint(["ask", f.message]);
      S.captureMessage(`Ask: ${f.message}`, "error");
    });
  });
}

/** "song.ODT" → "odt"; none → "file". */
export function fileKind(name: string): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(name);
  return m?.[1] ? m[1].toLowerCase() : "file";
}
