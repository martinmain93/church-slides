/**
 * "Send feedback" from the web app: straight to Sentry's feedback inbox, the
 * same place the desktop app's goes (`src-tauri/src/feedback.rs`). Only what's
 * in the form, the app version and the browser: nothing says who sent it
 * unless they leave a contact. It's sent whether or not error reports are on,
 * because the person pressed Send.
 */

import type { Feedback } from "@/components/FeedbackForm";
import { dsn } from "@/lib/webErrorReports";

export async function sendWebFeedback({ kind, message, contact }: Feedback, to = dsn()): Promise<void> {
  const parts = /^https:\/\/([^@]+)@([^/]+)\/(\d+)$/.exec(to);
  // Built from source, or the dev server.
  if (!parts) throw new Error("This copy of Church Slides can't send feedback itself.");
  const [, key, host, project] = parts;
  const id = crypto.randomUUID().replaceAll("-", "");
  const who = contact.trim();
  const event = JSON.stringify({
    event_id: id,
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "info",
    release: `church-slides-web@${import.meta.env.VITE_APP_VERSION ?? "dev"}`,
    environment: location.hostname,
    tags: { component: "web", feedback_kind: kind },
    contexts: {
      feedback: {
        message: message.trim(),
        source: "web",
        ...(who.includes("@") ? { contact_email: who } : who ? { name: who } : {}),
      },
    },
    request: { headers: { "User-Agent": navigator.userAgent } },
  });
  const envelope = [JSON.stringify({ event_id: id, dsn: to }), JSON.stringify({ type: "feedback" }), event].join("\n");
  let res: Response;
  try {
    res = await fetch(`https://${host}/api/${project}/envelope/?sentry_key=${key}&sentry_version=7`, {
      method: "POST",
      body: envelope,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error("Couldn't reach the feedback service. Are you online?");
  }
  if (!res.ok) throw new Error(`The feedback service said no (${res.status}).`);
}
