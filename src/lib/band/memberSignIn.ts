/**
 * A signed-in member's way into an organization's live room. Members follow
 * a service from the web app (docs/roadmap/BAND_CHART.md); the band page on
 * the relay sends anyone who arrives there without a band link to it.
 */

import {
  BrowserSession,
  DEFAULT_SERVER,
  NotMemberError,
  SignedOutError,
  socketUrlOk,
  storedSession,
  trustedServer,
  type BrowserClient,
} from "@/lib/account/browserSignIn";
import { orgApi, type OrgApi } from "@/lib/account/orgApi";
import { WEB_APP_URL } from "@/lib/siteLinks";

export { trustedServer } from "@/lib/account/browserSignIn";
export type { LiveStatus } from "@/lib/account/orgApi";

/** A fresh, one-use address for a signed-in member's socket to an
 * organization's live room. */
export function memberLiveSocketUrl(session: BrowserSession, orgId: string): Promise<string> {
  return oneUse(session, (api) => api.memberLiveTicket(orgId));
}

/** The same, to have their practice followed. */
export function practiceSocketUrl(session: BrowserSession, orgId: string): Promise<string> {
  return oneUse(session, (api) => api.practiceTicket(orgId));
}

async function oneUse(session: BrowserSession, ask: (api: OrgApi) => Promise<{ url: string }>): Promise<string> {
  const { url } = await ask(orgApi((m, p, b) => session.api(m, p, b))).catch((err: unknown) => {
    // Signed out or no longer a member: retrying won't help, so the screen
    // says so instead of connecting forever.
    if (err instanceof SignedOutError || err instanceof NotMemberError) throw Object.assign(err, { removed: true });
    throw err;
  });
  if (!socketUrlOk(url, session.server)) throw new Error("The server sent an address that isn't its own.");
  return url;
}

/** How the band page signed people in before members moved to the web app. */
const RETIRED_BAND_PAGE: BrowserClient = {
  storageKey: "church-slides.band-member",
  clientName: "Church Slides band screen",
  clientDocument: "/oauth/band-page-client.json",
  redirectPath: "/live/",
};

/** Forget, and tell the server to drop, a sign-in the band page kept from
 * before (best effort: offline, the token still expires by itself). */
export async function retireBandPageSignIn(): Promise<void> {
  const old = storedSession(RETIRED_BAND_PAGE, (server, clientId, refreshToken) => new BrowserSession(RETIRED_BAND_PAGE, server, clientId, refreshToken));
  await old?.signOut().catch(() => undefined);
}

/** Where a member follows the live service: the web app's live view, on
 * the same account server this page was opened for. */
export function webAppLiveUrl(loc: Pick<Location, "search"> = window.location): string {
  const server = trustedServer(new URLSearchParams(loc.search).get("server"));
  const query = server && server !== DEFAULT_SERVER ? `?server=${encodeURIComponent(server)}` : "";
  return `${WEB_APP_URL}/${query}#/live`;
}
