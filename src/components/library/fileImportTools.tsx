/**
 * Song files into the library, anywhere: an Import button, and files
 * dropped on the list — PDF chord sheets, ChordPro, OnSong, OpenLyrics,
 * OpenSong, SongSelect, text, ProPresenter and OpenLP files. They're read
 * here, in the browser, and shown in the import preview before anything is
 * saved. The slides computer adds more (another app's songs, a whole
 * folder, the Open Hymnal, backups): `desktopLibraryTools.tsx`.
 */

import { Upload } from "lucide-react";

import { useSongFileImport } from "@/components/library/useSongFileImport";
import type { LibraryTools } from "@/components/platform";
import { Button } from "@/components/ui/button";
import { IMPORT_ACCEPT } from "@/lib/chords/import";
import { pickFiles } from "@/lib/files";
import { useToast } from "@/lib/toast";

export function useFileImportTools({
  onImported,
  onWholeLibrary,
  dropHint = "Drop song files to add them to the library",
}: {
  /** Done: the songs the files became, new or already here, in file order. */
  onImported: (songIds: string[]) => void;
  /** Where a whole-library file (a backup) can be taken: the slides computer. */
  onWholeLibrary?: (text: string) => void;
  dropHint?: string;
}): LibraryTools & { importFiles: (files: File[], fromFolder?: boolean) => Promise<void>; pick: () => Promise<void> } {
  const toast = useToast();
  const { importFiles, dropProps, ui } = useSongFileImport({
    onImported: (message, songIds) => {
      toast.success(message);
      onImported(songIds);
    },
    onWholeLibrary,
    dropHint,
    wholeLibraryRefused: "That's a whole library. Bring it in on the slides computer: Library, then Import.",
  });

  async function pick() {
    const files = await pickFiles(IMPORT_ACCEPT);
    if (files.length > 0) await importFiles(files);
  }

  const button = (label: string) => (
    <Button
      variant="outline"
      size="sm"
      onClick={() => void pick()}
      title="PDF chord sheets, ChordPro, OnSong, OpenLyrics, OpenSong, SongSelect or text — or drop them here"
      data-testid="import-song-files"
    >
      <Upload className="size-4" />
      {label}
    </Button>
  );

  return {
    importFiles,
    pick,
    dropProps,
    actions: button("Import"),
    emptyActions: button("Import song files"),
    extra: ui,
  };
}
