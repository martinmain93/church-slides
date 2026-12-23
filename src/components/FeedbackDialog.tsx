/**
 * "Send feedback": a message to the developers, from the sidebar or
 * Settings. It goes to Sentry's feedback inbox (`src-tauri/src/feedback.rs`),
 * tied to this install so it sits next to any error report from the same
 * computer. When it can't be sent (no internet), the same words can go by
 * email instead.
 */

import { useEffect, useState } from "react";

import { FeedbackForm } from "@/components/FeedbackForm";
import { getSettings, openLink, sendFeedback } from "@/lib/tauri";

/** Fire this on `window` to open the dialog from anywhere. A `detail` of
 * `{ message }` starts it as a problem report with that text. */
export const OPEN_FEEDBACK_EVENT = "auto-presenter:open-feedback";

export function openFeedback(message?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_FEEDBACK_EVENT, { detail: message ? { message } : undefined }));
}

/** Listens for `OPEN_FEEDBACK_EVENT` and shows the dialog. Mount once. */
export function FeedbackHost() {
  const [open, setOpen] = useState<{ message: string } | null>(null);
  useEffect(() => {
    const onOpen = (e: Event) => setOpen({ message: (e as CustomEvent<{ message?: string } | undefined>).detail?.message ?? "" });
    window.addEventListener(OPEN_FEEDBACK_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_FEEDBACK_EVENT, onOpen);
  }, []);
  return open ? <FeedbackDialog initialMessage={open.message} onClose={() => setOpen(null)} /> : null;
}

export function FeedbackDialog({ initialMessage, onClose }: { initialMessage?: string; onClose: () => void }) {
  // Start from the contact given for error reports, if any.
  const [contact, setContact] = useState("");
  useEffect(() => {
    getSettings()
      .then((s) => setContact(s.report_contact ?? ""))
      .catch(() => undefined);
  }, []);
  return (
    <FeedbackForm
      initialMessage={initialMessage}
      initialContact={contact}
      hasLog
      onSend={sendFeedback}
      onEmail={(mailto) => void openLink(mailto)}
      onClose={onClose}
    />
  );
}
