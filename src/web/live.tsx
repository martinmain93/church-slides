/**
 * Following the organization's service live from the web app: the same band
 * chart a member practises with, now following the service as it's
 * presented (docs/roadmap/BAND_CHART.md). The live screen is the band
 * screen's (`BandView`), given the web app's sign-in.
 */

import { useEffect, useMemo, useState } from "react";
import { Radio } from "lucide-react";

import { BandView } from "@/components/band/BandView";
import { orgApi } from "@/lib/account/orgApi";
import type { BrowserSession } from "@/lib/account/browserSignIn";
import { memberLiveSocketUrl } from "@/lib/band/memberSignIn";
import { go, href } from "@/web/route";

/** The web app's reading settings (text size, chords, capo): one set for
 * practising and following live. */
export const WEB_CHART_PREFS = "church-slides.web.chart-prefs";

/** How often to ask whether a service has started, while the page is open. */
const POLL_MS = 30_000;

export interface OrgLive {
  /** A service is being presented. */
  live: boolean;
  /** A member's practice can be followed. */
  practice: boolean;
}

/** Whether the organization's service is live (and whether it has Listen): asked now, every half
 * minute, and whenever the page comes back into view. A failed check keeps
 * the last answer. */
export function useOrgLive(session: BrowserSession, orgId: string, enabled = true): OrgLive {
  const [live, setLive] = useState(false);
  const [practice, setPractice] = useState(false);
  useEffect(() => {
    // Only where the bar shows (a song's page): not a request every half
    // minute from every open tab.
    if (!enabled) {
      setLive(false);
      return;
    }
    let stopped = false;
    const api = orgApi((m, p, b) => session.api(m, p, b));
    const ask = () => {
      if (document.visibilityState === "hidden") return;
      api.liveStatus(orgId).then(
        (s) => {
          if (stopped) return;
          setLive(s.hostConnected);
          setPractice(s.practice === true);
        },
        // One failed check (a blip) keeps what was known; the next one settles it.
        () => undefined,
      );
    };
    ask();
    const t = setInterval(ask, POLL_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [session, orgId, enabled]);
  return { live, practice };
}

/** Where "Back to practice" goes: the page Follow was tapped on. */
const RETURN_KEY = "church-slides.web.live-return";

/** Over a song while the service is live: one tap to follow it. */
export function LiveNowBar() {
  return (
    <a
      href={href({ page: "live" })}
      onClick={() => {
        try {
          sessionStorage.setItem(RETURN_KEY, window.location.hash);
        } catch {
          // Storage off: Back to practice goes to the services.
        }
      }}
      className="flex min-h-11 items-center gap-2 border-b border-emerald-500/40 bg-emerald-500/10 px-4 text-sm"
      data-testid="follow-live"
    >
      <Radio className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
      <span className="flex-1">A service is live now</span>
      <span className="font-semibold text-emerald-700 dark:text-emerald-300">Follow</span>
    </a>
  );
}

/** "Back to practice": to the song Follow was tapped on, never off this app
 * (the member may have come from the band page or a link): else the services. */
export function backToPractice(): void {
  let back: string | null = null;
  try {
    back = sessionStorage.getItem(RETURN_KEY);
  } catch {
    // Storage off.
  }
  if (back?.startsWith("#/") && back !== href({ page: "live" })) window.location.hash = back;
  else go({ page: "services" });
}

/** The service as it's presented, on the band screen. */
export function LivePage({
  session,
  orgId,
  orgName,
  onSignOut,
}: {
  session: BrowserSession;
  orgId: string;
  orgName: string;
  onSignOut: () => void;
}) {
  const source = useMemo(() => ({ socketUrl: () => memberLiveSocketUrl(session, orgId) }), [session, orgId]);
  return (
    <BandView
      className="h-full"
      member={{
        source,
        orgName,
        onSignOut,
        prefsKey: WEB_CHART_PREFS,
        onLeave: backToPractice,
      }}
    />
  );
}
