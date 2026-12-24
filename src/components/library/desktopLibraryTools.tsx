/**
 * The slides computer's ways to bring songs into the library: song files
 * (picked, or dropped anywhere on the Library), a whole folder, another
 * presentation app on this computer, the Open Hymnal, a library backup —
 * and exporting one. The shared `LibraryView` shows them through the
 * platform (`components/platform.tsx`).
 */

import { useEffect, useState } from "react";
import { AppWindow, BookOpen, ChevronDown, Download, FileText, FolderOpen, Upload } from "lucide-react";

import { BringSongsDialog } from "@/components/library/BringSongsDialog";
import { HymnBrowserDialog } from "@/components/library/HymnBrowserDialog";
import { useFileImportTools } from "@/components/library/fileImportTools";
import type { LibraryTools } from "@/components/platform";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { IMPORT_ACCEPT } from "@/lib/chords/import";
import { useConfirm } from "@/lib/confirm";
import { downloadText, pickFiles, timestampedFilename } from "@/lib/files";
import { detectOtherApps, type DetectedApp } from "@/lib/otherApps";
import { looksLikeProPresenterExport, parseProPresenterExport, toLibraryExport } from "@/lib/propresenterImport";
import { exportLibrary, importLibrary, type ImportSummary } from "@/lib/tauri";
import { useToast } from "@/lib/toast";

/** "Added 12 songs and 3 services, updated 2 songs." */
export function importedMessage(s: ImportSummary): string {
  const count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
  const added = [...count(s.songs_added, "song"), ...count(s.services_added, "service")].join(" and ");
  const updated = [...count(s.songs_updated, "song"), ...count(s.services_updated, "service")].join(" and ");
  const parts = [added && `added ${added}`, updated && `updated ${updated}`].filter(Boolean).join(", ");
  return parts ? `${parts[0]!.toUpperCase()}${parts.slice(1)}.` : "There was nothing in that file to import.";
}

export function useDesktopLibraryTools({ onImported }: { onImported: (songIds?: string[]) => void }): LibraryTools {
  const toast = useToast();
  const confirm = useConfirm();
  // Song files, picked or dropped: as everywhere. This computer adds the rest.
  const files = useFileImportTools({
    onImported,
    onWholeLibrary: (text) => void importWholeLibrary(text),
    dropHint:
      "Drop song files to import — PDF chord sheets, ChordPro, OnSong, OpenLyrics, OpenSong, SongSelect, plain text, or ProPresenter and OpenLP files",
  });
  const importFiles = files.importFiles;
  const [addingHymns, setAddingHymns] = useState(false);
  // Other presentation apps on this computer, offered at the top of Import.
  const [otherApps, setOtherApps] = useState<DetectedApp[]>([]);
  const [bringingFrom, setBringingFrom] = useState<DetectedApp | null>(null);
  useEffect(() => {
    detectOtherApps().then(setOtherApps).catch(() => undefined);
  }, []);

  async function handleExport() {
    try {
      const json = await exportLibrary();
      downloadText(timestampedFilename("church-slides-library", "json"), json);
      toast.success("Library exported.");
    } catch (err) {
      toast.error(`Export failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  const handleImport = files.pick;

  async function handleImportFolder() {
    const files = await pickFiles(IMPORT_ACCEPT, true, true);
    if (files.length > 0) await importFiles(files, true);
  }

  async function importWholeLibrary(text: string) {
    try {
      // ProPresenter `.txt` exports start with `Title:` (possibly after a
      // BOM); a Church Slides backup starts with `{`. A ProPresenter export
      // is turned into the backup's shape for `import_library`.
      let jsonToImport = text;
      if (looksLikeProPresenterExport(text)) {
        const report = parseProPresenterExport(text);
        if (report.songs.length === 0) {
          toast.error("No songs found in this ProPresenter export. Is the file empty?");
          return;
        }
        const skippedSuffix = report.skipped_empty
          ? `, ${report.skipped_empty} placeholder${report.skipped_empty === 1 ? "" : "s"} skipped`
          : "";
        const renamedSuffix = report.duplicate_titles_renamed.length
          ? `, ${report.duplicate_titles_renamed.length} duplicate title${report.duplicate_titles_renamed.length === 1 ? "" : "s"} renamed`
          : "";
        const proceed = await confirm({
          title: "Detected ProPresenter export",
          message:
            `Import ${report.songs.length} song(s)${skippedSuffix}${renamedSuffix}?\n\n` +
            "ProPresenter exports don't include section labels — we'll guess [chorus]/[verse] from repeated stanzas. You can re-label after import.",
          confirmLabel: "Import",
        });
        if (!proceed) return;
        jsonToImport = JSON.stringify(toLibraryExport(report));
      } else {
        const proceed = await confirm({
          title: "Import this library?",
          message:
            "Its songs and services are added to this library. Any that are already here go back to how they were when the file was made. Nothing is deleted.",
          confirmLabel: "Import",
        });
        if (!proceed) return;
      }
      toast.success(importedMessage(await importLibrary(jsonToImport)));
      onImported();
    } catch (err) {
      toast.error(`Import failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  return {
    dropProps: files.dropProps,
    actions: (
      <Menu
        align="right"
        panelClassName="w-80"
        trigger={(toggle, open) => (
          <Button
            variant="outline"
            size="sm"
            onClick={toggle}
            aria-haspopup="menu"
            aria-expanded={open}
            title="Bring songs in from files — or drop them anywhere here"
          >
            <Upload className="size-4" />
            Import
            <ChevronDown className="size-3.5 opacity-60" />
          </Button>
        )}
      >
        {otherApps.map((app) => (
          <MenuItem
            key={app.id}
            icon={<AppWindow />}
            onSelect={() => setBringingFrom(app)}
            hint={`Its songs and services on this computer — ${app.name} itself isn't changed`}
          >
            From {app.name}
          </MenuItem>
        ))}
        {otherApps.length > 0 && <MenuSeparator />}
        <MenuItem
          icon={<FileText />}
          onSelect={handleImport}
          hint="PDF chord sheets, ChordPro, OnSong, OpenLyrics, OpenSong, SongSelect, text, a library backup, ProPresenter songs and playlists, or OpenLP services"
        >
          Song files…
        </MenuItem>
        <MenuItem icon={<FolderOpen />} onSelect={handleImportFolder} hint="Every song file in a folder and its subfolders">
          A whole folder…
        </MenuItem>
        <MenuItem
          icon={<BookOpen />}
          onSelect={() => setAddingHymns(true)}
          hint="Classic hymns from the Open Hymnal Project, each marked with whether it's free to use"
        >
          Hymns from the Open Hymnal…
        </MenuItem>
      </Menu>
    ),
    menuItems: (
      <MenuItem icon={<Download />} onSelect={handleExport} hint="Songs with their chords, and services, in one file — a backup, or to move to another computer">
        Export library…
      </MenuItem>
    ),
    emptyActions: (
      <>
        <Button onClick={() => void handleImport()} variant="outline" size="sm">
          <Upload className="size-4" />
          Import library
        </Button>
        <Button onClick={() => setAddingHymns(true)} variant="outline" size="sm">
          <BookOpen className="size-4" />
          Add hymns
        </Button>
      </>
    ),
    extra: (
      <>
        {files.extra}
        {addingHymns && <HymnBrowserDialog onClose={() => setAddingHymns(false)} onAdded={() => onImported()} />}
        {bringingFrom && (
          <BringSongsDialog
            apps={otherApps}
            start={bringingFrom}
            onClose={() => setBringingFrom(null)}
            onImported={(message, songIds) => {
              setBringingFrom(null);
              toast.success(message);
              onImported(songIds);
            }}
          />
        )}
      </>
    ),
  };
}
