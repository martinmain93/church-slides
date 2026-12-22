/**
 * Editing a song: the slides computer's song editor (`SongEditor`), words,
 * chords, key, order and credits, saved as you go.
 */

import { useEffect, useRef, useState } from "react";

import { SongEditor } from "@/components/library/SongEditor";
import { go } from "@/web/route";
import { useLibraryData, useTitle } from "@/web/ui";

export function SongEditorPage({ id, from = null, itemId = null }: { id: string | null; from?: string | null; itemId?: string | null }) {
  useTitle(id ? "Edit song" : "New song");
  // Closing the tab in the second before a change is saved asks first.
  const [unsaved, setUnsaved] = useState(false);
  // Another song is another editor; a new song getting its id on its first
  // save is still this one.
  const createdHere = useRef<string | null>(null);
  const editorKey = id === null || id === createdHere.current ? "new" : id;
  useEffect(() => {
    if (!unsaved) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Older Safari and Chrome ask only when this is set.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved]);

  // Opened from a service: say what this changes, and go back to it.
  const { data: service } = useLibraryData(async (lib) => (from ? await lib.getSetlist(from) : null), [from]);
  const own = service?.items.find((i) => i.id === itemId)?.slides_override != null;

  return (
    <div className="flex h-full flex-col">
      {service && (
        <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground" data-testid="edits-library">
          {own
            ? "This edits the song in your library. This service has its own version, which stays as it is."
            : "This edits the song in your library, for every service. To change only this one, edit its slides in the service."}
        </p>
      )}
      <SongEditor
        key={editorKey}
        songId={id}
        backLabel={id ? "the song" : "Songs"}
        // A new song saved for the first time is that song's page from now on.
        onCreated={(newId) => {
          createdHere.current = newId;
          go({ page: "edit-song", id: newId }, true);
        }}
        onUnsavedChange={setUnsaved}
        onClose={(saved) => go(saved ? { page: "song", id: saved, key: null, from, item: itemId } : { page: "songs" })}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
