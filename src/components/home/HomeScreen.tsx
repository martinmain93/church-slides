import { useEffect, useState } from "react";
import { Library as LibraryIcon, Play } from "lucide-react";

import {
  clearLastSession,
  loadLastSession,
  type LastSession,
} from "@/lib/presentation/persistence";
import { ServiceList, formatRelative } from "@/components/home/ServiceList";
import { SpeechModelStatus } from "@/components/home/SpeechModelStatus";
import { useSongFileImport } from "@/components/library/useSongFileImport";
import { PeerSyncButton } from "@/components/peerSync/PeerSyncButton";
import { Invitations } from "@/components/Invitations";
import { Button } from "@/components/ui/button";
import type { Invitation } from "@/lib/account/orgApi";
import { answerAndShow } from "@/lib/teamLibrary";
import { useToast } from "@/lib/toast";
import type { SetlistRow } from "@/core/library";
import { useLibrary } from "@/library/context";


interface Props {
  reloadKey?: number;
  /** What an empty list says, when it isn't the usual "No services yet". */
  emptyHint?: string;
  /** Organizations asking this person to join. */
  invitations?: Invitation[];
  onCreateSetlist: () => void;
  /** A new setlist starting as a copy of this one ("Copy last service"). */
  onCopySetlist: (id: string) => void;
  onOpenSetlist: (id: string) => void;
  onContinueService: (
    setlistId: string,
    jumpTo: { itemIdx: number; slideIdx: number },
  ) => void;
  onOpenLibrary: () => void;
  /** Start a setlist straight from its row. */
  onStartService: (setlistId: string) => void;
}

export function HomeScreen({
  reloadKey = 0,
  emptyHint,
  invitations = [],
  onCreateSetlist,
  onCopySetlist,
  onOpenSetlist,
  onContinueService,
  onOpenLibrary,
  onStartService,
}: Props) {
  const library = useLibrary();
  const toast = useToast();
  const [setlists, setSetlists] = useState<SetlistRow[] | null>(null);
  const [songCount, setSongCount] = useState<number | null>(null);
  const [lastSession, setLastSession] = useState<LastSession | null>(null);
  // A setlist got from another computer: this screen's own write, which the
  // library watcher doesn't echo.
  const [synced, setSynced] = useState(0);
  // Song files dropped anywhere on Home go into the library.
  const { dropProps, ui: importUi } = useSongFileImport({
    onImported: (message) => {
      toast.success(message);
      setSynced((n) => n + 1);
    },
    dropHint: "Drop song files to add them to the library",
  });

  useEffect(() => {
    let cancelled = false;
    setLastSession(loadLastSession());
    library
      .listSongs()
      .then((songs) => {
        if (cancelled) return;
        setSongCount(songs.length);
      })
      .catch((err) => {
        if (cancelled) return;
        toast.error(`Could not load home: ${err instanceof Error ? err.message : err}`);
      });
    return () => {
      cancelled = true;
    };
  }, [library, toast, reloadKey, synced]);

  const lastSessionSetlist = lastSession
    ? setlists?.find((s) => s.id === lastSession.setlistId)
    : null;

  return (
    <div className="flex h-full flex-col overflow-y-auto" {...dropProps}>
      {importUi}
      <header className="border-b border-border bg-background px-6 py-4">
        <h1 className="text-base font-semibold">Services</h1>
      </header>
      <div className="mx-auto w-full max-w-3xl space-y-8 px-6 py-8">
        <Invitations invitations={invitations} onAnswer={answerAndShow} />
        <SpeechModelStatus />
        {lastSession && lastSessionSetlist && (
          <ContinueLastService
            session={lastSession}
            name={lastSessionSetlist.name}
            onContinue={() =>
              onContinueService(lastSession.setlistId, {
                itemIdx: lastSession.itemIdx,
                slideIdx: lastSession.slideIdx,
              })
            }
            onDismiss={() => {
              clearLastSession();
              setLastSession(null);
            }}
          />
        )}
        <ServiceList
          reloadKey={reloadKey + synced}
          emptyHint={emptyHint}
          onOpen={onOpenSetlist}
          onCreate={onCreateSetlist}
          onCopy={onCopySetlist}
          onLoaded={setSetlists}
          onDeleted={(id) => {
            if (lastSession?.setlistId === id) {
              clearLastSession();
              setLastSession(null);
            }
          }}
          headerActions={
            // Always there while this computer has no services: that's when
            // one is most likely coming from another computer.
            setlists !== null && (
              <PeerSyncButton
                onMessage={(m, kind) => (kind === "error" ? toast.error(m) : toast.success(m))}
                onImported={() => setSynced((n) => n + 1)}
                hideWhenAlone={setlists.length > 0}
                align="right"
              />
            )
          }
          rowAction={(sl) =>
            (sl.song_titles?.length ?? 0) > 0 && (
              <Button size="sm" variant="outline" className="shrink-0 gap-1" onClick={() => onStartService(sl.id)} title="Start this service">
                <Play className="size-3.5" />
                Start
              </Button>
            )
          }
        />

        <Section title="Songs">
          <button
            type="button"
            onClick={onOpenLibrary}
            className="flex w-full items-center gap-4 rounded-lg border border-border bg-card px-4 py-4 text-left transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
          >
            <LibraryIcon className="size-5 text-muted-foreground" />
            <div className="flex-1">
              <div className="text-sm font-medium">All songs</div>
              <div className="text-xs text-muted-foreground">
                {songCount === null
                  ? "Loading…"
                  : `${songCount} song${songCount === 1 ? "" : "s"} in your library`}
              </div>
            </div>
          </button>
        </Section>
      </div>
    </div>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function ContinueLastService({
  session,
  name,
  onContinue,
  onDismiss,
}: {
  session: LastSession;
  name: string;
  onContinue: () => void;
  onDismiss: () => void;
}) {
  return (
    <section className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4">
      <div className="flex items-center gap-4">
        <Play className="size-5 text-emerald-400" />
        <div className="flex-1">
          <div className="text-sm font-medium">Continue last service?</div>
          <div className="text-xs text-muted-foreground">
            {name} · saved {formatRelative(session.savedAt)}
          </div>
        </div>
        <Button size="sm" onClick={onContinue}>
          Continue
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </section>
  );
}
