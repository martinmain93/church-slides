/**
 * Editing a song: the slides computer's song editor (`SongEditor`), words,
 * chords, key, order and credits, saved as you go.
 */

import { useEffect, useRef, useState } from "react";

import { SongEditor } from "@/components/library/SongEditor";
import { go } from "@/web/route";
import { useTitle } from "@/web/ui";

export function SongEditorPage({ id }: { id: string | null }) {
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

  return (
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
      onClose={(saved) => go(saved ? { page: "song", id: saved, key: null } : { page: "songs" })}
      className="h-full"
    />
  );
}
