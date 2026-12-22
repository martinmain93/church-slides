/**
 * The organization's songs: the slides computer's library list
 * (`LibraryView`), with the same search, sorting and readings.
 */

import { LibraryView } from "@/components/library/LibraryView";
import { go } from "@/web/route";
import { useTitle } from "@/web/ui";

/** `owner`: only the organization's owner can move a computer's songs in, and
 * only while it has none (the app's Settings → Account). */
export function SongsPage({ canAdd, owner }: { canAdd: boolean; owner: boolean }) {
  useTitle("Songs");
  return (
    <LibraryView
      title
      onOpenSong={(id) => go(id ? { page: "song", id, key: null } : { page: "edit-song", id: null })}
      emptyHint={
        owner
          ? "No songs yet. Import song files here. Or, in the app on the slides computer, sign in to this account, open Settings → Account and choose “Use this computer's songs”."
          : canAdd
            ? "No songs yet. Import song files here."
            : "No songs yet."
      }
      className="h-full"
    />
  );
}
