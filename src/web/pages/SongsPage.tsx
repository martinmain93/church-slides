/**
 * The organization's songs: the slides computer's library list
 * (`LibraryView`), with the same search, sorting and readings.
 */

import { LibraryView } from "@/components/library/LibraryView";
import { go } from "@/web/route";
import { useTitle } from "@/web/ui";

export function SongsPage() {
  useTitle("Songs");
  return (
    <LibraryView
      title
      onOpenSong={(id) => go(id ? { page: "song", id, key: null } : { page: "edit-song", id: null })}
      emptyHint="No songs yet. Import song files here, or bring in the slides computer's songs from its Settings → Account."
      className="h-full"
    />
  );
}
