/**
 * The import's fallback for files it can't read: say so plainly, point at
 * the formats it does read, and list the files. The slides computer adds an
 * AI assistant to read them and a note to the developers
 * (`unreadableReport.tsx`, through the platform).
 */

import { usePlatform } from "@/components/platform";
import type { ImportFileResult } from "@/lib/chords/import/types";
import { FORMATS_URL } from "@/lib/siteLinks";

const link = "underline underline-offset-2 hover:text-foreground";

export function UnreadableFiles({ failed }: { failed: ImportFileResult[] }) {
  const { openLink, UnreadableHelp } = usePlatform();
  const one = failed.length === 1;
  return (
    <div
      className="border-b border-border bg-muted/40 px-5 py-3 text-sm"
      data-testid="unreadable-files"
    >
      <div className="font-medium">
        {one
          ? `We couldn’t read ${failed[0]!.fileName}.`
          : `We couldn’t read ${failed.length} of these files.`}
      </div>
      {/* One file: its own reason, which says what to do ("download the
          chord sheet instead"); several: listed below. */}
      {one && failed[0]!.error && (
        <p className="mt-1" data-testid="unreadable-reason">
          {failed[0]!.error}
        </p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        See the{" "}
        <a
          href={FORMATS_URL}
          target="_blank"
          rel="noreferrer"
          className={link}
          onClick={(e) => {
            if (!openLink) return;
            e.preventDefault();
            void openLink(FORMATS_URL).catch(() => undefined);
          }}
        >
          formats Church Slides reads
        </a>
        .
      </p>
      {UnreadableHelp && <UnreadableHelp failed={failed} />}
      {!one && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            Which {one ? "file" : "files"}
          </summary>
          <ul className="mt-1 max-h-40 overflow-y-auto">
            {failed.map((f) => (
              <li key={f.fileName}>
                <span className="font-medium">{f.fileName}</span>: {f.error}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
