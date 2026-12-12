/**
 * Before a service: will the online parts work? Asked of the organization's
 * server when a service is opened (and again when the connection comes
 * back), so a spent allowance or a provider refusing the server's key shows
 * on the service page, not in front of the room. The answer shows on the AI
 * pill beside Start service. Nothing is asked when the computer doesn't use
 * an organization's AI.
 */

import { useEffect, useState } from "react";

import { hostedAiCheck, type HostedAiCheck } from "@/lib/tauri";

export interface HostedProblem {
  /** Blocking: the AI can't follow the songs (it listens online). Else
   *  the AI still follows, but spoken requests won't work. */
  blocking: boolean;
  detail: string;
}

/** What to say, if anything. `listensOnline`: this computer's AI hears the
 *  band through the speech server. */
export function hostedProblem(check: HostedAiCheck | null, listensOnline: boolean): HostedProblem | null {
  if (!check || check.state === "not_used" || check.state === "unknown") return null;
  if (check.state === "offline") {
    return listensOnline
      ? { blocking: true, detail: "No internet connection. Listening online needs it for the whole service." }
      : { blocking: false, detail: "No internet connection: spoken requests won't work until it's back." };
  }
  if (listensOnline && check.speech !== "ok") {
    return {
      blocking: true,
      detail:
        check.speech === "used_up"
          ? "Today's online listening for your church is used up. It starts again at midnight UTC."
          : "Your church's server isn't offering online listening right now.",
    };
  }
  if (check.allowance === "used_up") {
    return { blocking: false, detail: "Today's AI allowance for your church is used up: spoken requests are off until midnight UTC." };
  }
  if (check.chat === "off") {
    return { blocking: false, detail: "Your church's server isn't offering spoken requests right now. The AI still follows the songs." };
  }
  if (check.chat === "failing") {
    return { blocking: false, detail: "Spoken requests are down on Church Slides' side right now. The AI still follows the songs." };
  }
  return null;
}

/** Asks once when mounted (a service page opening), again when the
 *  computer comes back online. Desktop only. */
export function useHostedCheck(enabled: boolean): HostedAiCheck | null {
  const [check, setCheck] = useState<HostedAiCheck | null>(null);
  useEffect(() => {
    if (!enabled || !("__TAURI_INTERNALS__" in window)) return;
    let live = true;
    const ask = () => {
      hostedAiCheck().then(
        (c) => live && setCheck(c),
        () => undefined,
      );
    };
    ask();
    // Only matters to a computer that uses the organization's AI.
    const offline = () => live && setCheck((c) => (c && c.state !== "not_used" ? { state: "offline" } : c));
    window.addEventListener("online", ask);
    window.addEventListener("offline", offline);
    return () => {
      live = false;
      window.removeEventListener("online", ask);
      window.removeEventListener("offline", offline);
    };
  }, [enabled]);
  return check;
}
