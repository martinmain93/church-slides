/**
 * Signing in to the web app (`app.churchslides.app`). Like the band page, it's
 * a public OAuth client identified by a client metadata document on its own
 * origin. A sign-in here is its own session: the slides computer, the band
 * page and every other browser stay signed in.
 */

import {
  BrowserSession,
  finishSignIn,
  serverFor,
  startSignIn,
  storedSession,
  type BrowserClient,
} from "@/lib/account/browserSignIn";

const WEB_APP: BrowserClient = {
  storageKey: "church-slides.web",
  clientName: "Church Slides on the web",
  clientDocument: "/oauth/web-app-client.json",
  redirectPath: "/",
};

const make = (server: string, clientId: string, refreshToken: string) => new WebSession(server, clientId, refreshToken);

export class WebSession extends BrowserSession {
  constructor(server: string, clientId: string, refreshToken: string) {
    super(WEB_APP, server, clientId, refreshToken);
  }

  static stored(): WebSession | null {
    return storedSession(WEB_APP, make);
  }

  static finishSignIn(loc: Location = window.location): Promise<WebSession | null> {
    return finishSignIn(WEB_APP, make, loc);
  }
}

const webServer = (loc: Pick<Location, "search"> = window.location) => serverFor(WEB_APP, loc);
/** The page someone asked for before signing in (the live view, a song). */
const AFTER_SIGN_IN_KEY = "church-slides.web.after-sign-in";

/** Go to sign in, remembering the page asked for: signing in comes back to
 * the site's root, without it. */
export const startWebSignIn = (invite?: string, server = webServer()) => {
  try {
    // A page from an earlier, abandoned sign-in mustn't win over this one.
    if (window.location.hash.length > 2) sessionStorage.setItem(AFTER_SIGN_IN_KEY, window.location.hash);
    else sessionStorage.removeItem(AFTER_SIGN_IN_KEY);
  } catch {
    // Storage off: back to the start page.
  }
  return startSignIn(WEB_APP, server, invite);
};

/** Just signed in: back to the page that was asked for, if any. */
export function returnAfterSignIn(): void {
  try {
    const hash = sessionStorage.getItem(AFTER_SIGN_IN_KEY);
    sessionStorage.removeItem(AFTER_SIGN_IN_KEY);
    // Only one of this app's own pages.
    if (hash?.startsWith("#/")) window.location.replace(`${window.location.pathname}${window.location.search}${hash}`);
  } catch {
    // Storage off: stay on the start page.
  }
}

