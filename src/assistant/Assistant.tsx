/**
 * Ask: the assistant panel, the same in the desktop and web apps
 * (docs/roadmap/ASSISTANT.md). Each app wraps its screens in
 * `AssistantProvider` with its backend, where the person is, and how to open
 * a service or a song; `AskButton` opens the panel from its navigation.
 */

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Camera, FileText, Image as ImageIcon, Loader2, Mic, Paperclip, Sparkles, Square, X } from "lucide-react";

import { ATTACH_ACCEPT, importForAsk, isImage, photoForAsk } from "@/assistant/attachments";
import type { AssistantBackend } from "@/assistant/backend";
import { AssistantError, Conversation, newRef, type Step, type Whereabouts } from "@/assistant/conversation";
import { fileKind, reportAskFailure } from "@/lib/webErrorReports";
import { onThreadChange, Thread, undoable, type Memory, type Turn } from "@/assistant/thread";
import { canRecord, startRecording, transcribe, type Recording } from "@/assistant/mic";
import { ASSISTANT_MODELS, assistantModel, setAssistantModel, useAssistantModel, type AssistantModel } from "@/assistant/models";
import { usePlatform } from "@/components/platform";
import { Button } from "@/components/ui/button";
import { useLibrary } from "@/library/context";
import type { LibrarySource } from "@/library/source";
import { cn } from "@/lib/utils";

interface AssistantState {
  /** The organization has an assistant allowance (else no Ask anywhere). */
  available: boolean;
  open: () => void;
  /** Open it, or close it if it's open (the Ask button). */
  toggle: () => void;
  /** The panel is open. */
  shown: boolean;
  /** This person's kept thread and memory for the library that's open. */
  thread: Thread | null;
}

const AssistantContext = createContext<AssistantState>({ available: false, open: () => undefined, toggle: () => undefined, shown: false, thread: null });

export function useAssistant(): AssistantState {
  return useContext(AssistantContext);
}

/** How often to ask again whether Ask is available (a plan can change);
 * every minute while it isn't (someone may be signing in). */
const RECHECK_MS = 10 * 60_000;
const RECHECK_OFF_MS = 60_000;

export function AssistantProvider({
  backend,
  threadKey,
  where,
  onOpenLink,
  held = false,
  children,
}: {
  /** Null: this app or account has no assistant. */
  backend: AssistantBackend | null;
  /** Whose thread, in which library ("web:host:org:user"): each keeps its
   * own chat and memory on this device. Null: kept only until reload. */
  threadKey: string | null;
  /** Kept out of sight (a service is being presented); the conversation stays. */
  held?: boolean;
  where: Whereabouts;
  onOpenLink: (link: NonNullable<Step["link"]>) => void;
  children: ReactNode;
}) {
  const [available, setAvailable] = useState(false);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!backend) {
      setAvailable(false);
      return;
    }
    let live = true;
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      backend.key().then(
        (k) => {
          if (!live) return;
          setAvailable(!!k);
          timer = window.setTimeout(check, k ? RECHECK_MS : RECHECK_OFF_MS);
        },
        // Offline or the server's down: keep what we knew, and try again.
        () => live && (timer = window.setTimeout(check, RECHECK_OFF_MS)),
      );
    };
    check();
    // Back to the app (after signing in in the browser, say): ask now.
    window.addEventListener("focus", check);
    return () => {
      live = false;
      window.clearTimeout(timer);
      window.removeEventListener("focus", check);
    };
  }, [backend]);

  const open = useCallback(() => setShown(true), []);
  const toggle = useCallback(() => setShown((s) => !s), []);
  // On a phone the panel fills the screen: close it to show what a link opens.
  const openLink = useCallback(
    (link: NonNullable<Step["link"]>) => {
      // The notes are in Account, under where the panel sits: close it to show them.
      if (link.kind === "notes" || !window.matchMedia?.("(min-width: 1024px)").matches) setShown(false);
      onOpenLink(link);
    },
    [onOpenLink],
  );
  const thread = useMemo(() => (threadKey ? Thread.open(threadKey) : Thread.inMemory()), [threadKey]);
  const value = useMemo(() => ({ available, open, toggle, shown: shown && !held, thread }), [available, open, toggle, shown, held, thread]);
  return (
    <AssistantContext.Provider value={value}>
      {children}
      {backend && available && (
        <Panel key={threadKey ?? ""} backend={backend} thread={thread} where={where} shown={shown && !held} held={held} onClose={() => setShown(false)} onOpenLink={openLink} />
      )}
    </AssistantContext.Provider>
  );
}

/** Ask, in an app's navigation. Nothing when there's no assistant. */
export function AskButton({ className, label = "Ask" }: { className?: string; label?: string }) {
  const { available, toggle, shown } = useAssistant();
  if (!available) return null;
  return (
    <button type="button" onClick={toggle} className={className} aria-expanded={shown} data-testid="ask-button">
      <Sparkles className="size-5 lg:size-4" aria-hidden />
      {label}
    </button>
  );
}

/** Which model Ask uses, for Account. Nothing when there's no assistant. */
export function AssistantModelSetting() {
  const { available } = useAssistant();
  const model = useAssistantModel();
  if (!available) return null;
  const chosen = ASSISTANT_MODELS.find((m) => m.id === model)!;
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">Ask&apos;s model</span>
      <select
        value={model}
        onChange={(e) => setAssistantModel(e.target.value as AssistantModel)}
        className="h-11 rounded-md border border-input bg-background px-3 text-sm lg:h-9"
        data-testid="assistant-model"
      >
        {ASSISTANT_MODELS.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>
      <span className="text-xs text-muted-foreground">{chosen.hint} On this device.</span>
    </label>
  );
}

/** How long the panel takes to slide in or out. */
const SLIDE_MS = 200;

/** Turns shown at first, and how many more each time you scroll to the top. */
const PAGE = 30;

interface Pending {
  title: string;
  name: string | null;
  answer: (yes: boolean) => void;
}

function Panel({
  backend,
  thread,
  where,
  shown,
  held,
  onClose,
  onOpenLink,
}: {
  backend: AssistantBackend;
  thread: Thread;
  where: Whereabouts;
  shown: boolean;
  /** A service is being presented: stop whatever Ask is doing. */
  held: boolean;
  onClose: () => void;
  onOpenLink: (link: NonNullable<Step["link"]>) => void;
}) {
  const conversation = useMemo(() => new Conversation(backend, assistantModel, thread), [backend, thread]);
  /** The kept thread, oldest first. */
  const [turns, setTurns] = useState<Turn[]>([]);
  /** The notes Ask still keeps: a "Remembered" line for one forgotten since says so. */
  const [noteIds, setNoteIds] = useState<ReadonlySet<string>>(new Set());
  /** How many of the latest turns are shown: more as you scroll up. */
  const [showing, setShowing] = useState(PAGE);
  /** The request being carried out, shown until it's kept. */
  const [asking, setAsking] = useState<{ text: string; files: string[]; at: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  /** The thread's height before an older page was added. */
  const paging = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (el && paging.current !== null) el.scrollTop += el.scrollHeight - paging.current;
    paging.current = null;
    // Too short to scroll (a tall screen): there's no way to ask for more, so show more.
    if (el && el.scrollHeight <= el.clientHeight && showing < turns.length) setShowing((n) => n + PAGE);
  }, [showing, turns.length]);
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [mic, setMic] = useState<"off" | "starting" | "listening" | "hearing">("off");
  const [micError, setMicError] = useState<string | null>(null);
  const recording = useRef<Recording | null>(null);
  const micLevel = useCallback(() => recording.current?.level() ?? 0, []);
  const abort = useRef<AbortController | null>(null);
  /** Set the moment a request starts, before React re-renders. */
  const busy = useRef(false);
  const library = useLibrary();
  const platform = usePlatform();
  /** Photos and song files to send with the next request. */
  const [attached, setAttached] = useState<File[]>([]);
  /** What it's doing before the model answers ("Reading 6 song files…"). */
  const [status, setStatus] = useState<string | null>(null);
  /** When the request in hand started, for its "· 42 s". */
  const [startedAt, setStartedAt] = useState(0);
  /** Sent while Ask was busy: goes when it finishes, or at once with "Send now". */
  const [queued, setQueued] = useState<{ text: string; files: File[]; at: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  // A phone: a button straight to the camera.
  const touch = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
  /** Bumped to drop whatever the microphone is doing: its audio isn't sent. */
  const micTurn = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const whereRef = useRef(where);
  whereRef.current = where;

  // Slides in from the right, and out again before it goes.
  const [mounted, setMounted] = useState(shown);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (shown) {
      setMounted(true);
      // Placed off to the side first, then moved in.
      const f = requestAnimationFrame(() => requestAnimationFrame(() => setInView(true)));
      return () => cancelAnimationFrame(f);
    }
    setInView(false);
    // A service starting: gone at once, not sliding over the slides.
    if (held) return void setMounted(false);
    const t = setTimeout(() => setMounted(false), SLIDE_MS);
    return () => clearTimeout(t);
  }, [shown, held]);
  useEffect(() => {
    if (shown) input.current?.focus();
  }, [shown]);
  useEffect(() => {
    let live = true;
    const load = () => {
      void thread.turns().then((t) => live && setTurns(t));
      void thread.memories().then((m) => live && setNoteIds(new Set(m.map((n) => n.id))));
    };
    load();
    const off = onThreadChange(load);
    return () => {
      live = false;
      off();
    };
  }, [thread]);
  // To the newest whenever something's added (not when older turns load above).
  const newest = turns[turns.length - 1]?.id;
  useEffect(() => {
    // In a block: newer browsers' scrollIntoView returns a promise, which
    // React would take for a broken clean-up.
    end.current?.scrollIntoView?.({ block: "end" });
  }, [newest, asking, steps, pending, working, shown]);
  /** Stop listening and throw the recording away. */
  const dropMic = useCallback(() => {
    micTurn.current++;
    recording.current?.stop();
    recording.current = null;
    setMic("off");
  }, []);
  // Out of sight: never listening. A service starting also stops the request.
  useEffect(() => {
    if (!shown) dropMic();
    if (held) abort.current?.abort();
  }, [shown, held, dropMic]);
  // Closing the app, or the panel going away: no microphone left open.
  useEffect(
    () => () => {
      dropMic();
      abort.current?.abort();
    },
    [dropMic],
  );

  const send = useCallback(
    async (text: string, files: File[]) => {
      const asked = text.trim();
      if ((!asked && files.length === 0) || busy.current) return;
      busy.current = true;
      setDraft("");
      setAttached([]);
      const at = Date.now();
      setStartedAt(at);
      const names = files.map((f) => f.name);
      setAsking({ text: asked, files: names, at });
      setUndoError(null);
      setWorking(true);
      setSteps([]);
      const done: Step[] = [];
      abort.current = new AbortController();
      const ref = newRef();
      // What it was doing when it failed, for the error report.
      let stage: string | null = null;
      // Kept whatever happens: the next request should know what this one changed.
      const answer = async (reply: { text: string; failed?: boolean; undo?: unknown[] }) => {
        await thread
          .add({
            at,
            asked,
            ...(names.length ? { files: names } : {}),
            reply: reply.text,
            steps: done,
            ...(reply.failed ? { failed: true } : {}),
            ...(reply.undo?.length ? { undo: { records: reply.undo } } : {}),
          })
          .catch(() => undefined);
      };
      try {
        // Song files go in first, through the app's own importer; photos go to the model.
        const songFiles = files.filter((f) => !isImage(f));
        let imported: string | undefined;
        if (songFiles.length) {
          setStatus((stage = `Reading ${songFiles.length} song file${songFiles.length === 1 ? "" : "s"}…`));
          imported = (await importForAsk(library, songFiles, platform.readLeadSheet)).report;
        }
        const images = await Promise.all(files.filter(isImage).map((f) => photoForAsk(f)));
        const upcoming = await comingUp(library);
        setStatus(null);
        const reply = await conversation.send(
          asked,
          { ...whereRef.current, upcoming },
          {
            signal: abort.current.signal,
            onStep: (s) => {
              done.push(s);
              setSteps([...done]);
            },
            onWorking: (what) => (what && (stage = what), setStatus(what)),
            ref,
            confirm: (what) => new Promise((answer) => setPending({ ...what, answer })),
          },
          { images, imported },
        );
        await answer({ text: plain(reply.text), undo: reply.undo });
      } catch (err) {
        const undo = (err as { undo?: unknown[] } | null)?.undo;
        if (abort.current?.signal.aborted) {
          await answer({ text: "Stopped.", undo });
        } else {
          const text = err instanceof AssistantError ? err.message : "Something went wrong. Try again.";
          reportAskFailure({
            ref,
            message: err instanceof AssistantError ? text : `${(err as Error | null)?.name ?? "Error"}: ${String((err as Error | null)?.message ?? err).slice(0, 200)}`,
            stage,
            seconds: Math.round((Date.now() - at) / 1000),
            fileKinds: names.map(fileKind),
            model: assistantModel(),
          });
          await answer({ text: `${text}\nReference: ${ref}`, failed: true, undo });
        }
      } finally {
        setAsking(null);
        setStatus(null);
        setWorking(false);
        setSteps([]);
        setPending(null);
        abort.current = null;
        busy.current = false;
      }
    },
    [conversation, thread, library, platform.readLeadSheet],
  );

  /** Send, or while Ask is busy keep it to send when it's done. */
  const submit = useCallback(
    (text: string, files: File[]) => {
      if (!text.trim() && files.length === 0) return;
      if (!busy.current) return void send(text, files);
      setQueued((q) => ({ text: q?.text ? `${q.text}\n${text.trim()}` : text.trim(), files: [...(q?.files ?? []), ...files], at: Date.now() }));
      setDraft("");
      setAttached([]);
    },
    [send],
  );
  // Ask finished (or was stopped): what was kept goes now.
  useEffect(() => {
    if (working || !queued) return;
    setQueued(null);
    void send(queued.text, queued.files);
  }, [working, queued, send]);

  /** Which turn is being undone. */
  const [undoing, setUndoing] = useState<string | null>(null);
  async function undoTurn(t: Turn) {
    if (!backend.undo || !undoable(t) || busy.current) return;
    busy.current = true;
    setUndoing(t.id);
    let said: string;
    let result: "all" | "some" | "none";
    try {
      const r = await backend.undo(t.undo!.records);
      result = !r.skipped.length ? "all" : r.undone ? "some" : "none";
      said = result === "all" ? "Undone." : result === "some" ? `Undone, except ${listed(r.skipped)}.` : `Not undone: ${listed(r.skipped)}.`;
    } catch (err) {
      busy.current = false;
      setUndoing(null);
      toastFailed(err instanceof Error ? err.message : String(err));
      return;
    }
    // Used: the copies it kept go. Refused outright: kept, so it can be tried
    // again once things are back as Ask left them.
    const undo = result === "none" ? { records: t.undo!.records, refused: said } : { records: [], undone: said, result };
    await thread.update(t.id, { undo }).catch(() => undefined);
    busy.current = false;
    setUndoing(null);
  }
  const [undoError, setUndoError] = useState<string | null>(null);
  const toastFailed = (why: string) => setUndoError(`Couldn't undo: ${why}`);

  function attach(files: FileList | File[] | null) {
    // Copied now: a picker's FileList empties when the picker is cleared.
    const picked = Array.from(files ?? []);
    if (!picked.length) return;
    setAttached((a) => [...a, ...picked]);
    input.current?.focus();
  }

  async function toggleMic() {
    setMicError(null);
    // A second tap stops it; while it's still starting, that's a cancel.
    if (recording.current) {
      recording.current.stop();
      return;
    }
    if (mic !== "off") return;
    const turn = ++micTurn.current;
    const dropped = () => micTurn.current !== turn;
    const failed = (err: unknown) => {
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      setMicError(denied ? "__TAURI_INTERNALS__" in window ? "The microphone isn't allowed. Allow it in System Settings, under Privacy & Security." : "The microphone isn't allowed. Allow it in the browser's settings." : err instanceof Error ? err.message : "Couldn't record.");
    };
    let r: Recording;
    try {
      // In the tap itself, so nothing said after it is missed. "Listening"
      // only once sound is actually coming in.
      r = startRecording({ onCapturing: () => !dropped() && setMic("listening") });
    } catch (err) {
      failed(err);
      return;
    }
    recording.current = r;
    setMic("starting");
    // Fetched while they speak, so the words come back sooner.
    const key = backend.key().catch(() => null);
    try {
      const audio = await r.done;
      recording.current = null;
      if (!audio || dropped()) return;
      setMic("hearing");
      const k = await key;
      if (!k) throw new Error("Ask isn't available right now.");
      const words = await transcribe(k, audio);
      if (dropped() || !words) return;
      // After whatever is in the box now (typed while it listened, too).
      setDraft((d) => (d.trim() ? `${d.trim()} ${words}` : words));
      input.current?.focus();
    } catch (err) {
      recording.current = null;
      if (!dropped()) failed(err);
    } finally {
      if (!dropped()) setMic("off");
    }
  }

  if (!mounted) return null;
  return (
    <section
      className={cn(
        "fixed inset-0 z-40 flex flex-col bg-background transition-transform duration-200 ease-out motion-reduce:transition-none lg:inset-y-0 lg:left-auto lg:w-[26rem] lg:border-l lg:border-border lg:shadow-xl",
        inView ? "translate-x-0" : "translate-x-full",
      )}
      inert={!shown}
      aria-label="Ask"
      data-testid="assistant-panel"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      // Files dropped on Ask are Ask's, not the screen's behind it.
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        const next = e.relatedTarget as Node | null;
        if (!next || !e.currentTarget.contains(next)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        attach(e.dataTransfer.files);
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center border-2 border-dashed border-primary bg-background/80 p-8 text-center text-sm">
          Drop song files or a photo of the list
        </div>
      )}
      <header className="flex items-center gap-2 border-b border-border px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Sparkles className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
        <h2 className="flex-1 text-sm font-semibold">Ask</h2>
        <Button variant="ghost" size="sm" className="size-11 p-0 lg:size-8" onClick={onClose} aria-label="Close">
          <X className="size-4" />
        </Button>
      </header>

      <div
        ref={list}
        className="flex-1 overflow-y-auto px-4 py-3 text-sm"
        aria-live="polite"
        data-testid="assistant-thread"
        onScroll={(e) => {
          // At the top with more above: show the next page, keeping the place
          // (one page at a time: the height is put right once it's drawn).
          const el = e.currentTarget;
          if (el.scrollTop > 40 || showing >= turns.length || paging.current !== null) return;
          paging.current = el.scrollHeight;
          setShowing((n) => n + PAGE);
        }}
      >
        {turns.length === 0 && !working && (
          <p className="text-muted-foreground">
            Ask for a service, a song or a change. For example: &ldquo;Make next Sunday&apos;s service from last week&apos;s, with Amazing
            Grace in G.&rdquo;
          </p>
        )}
        <ul className="flex flex-col gap-3">
          {turns.slice(-showing).map((t, i, shownTurns) => (
            <TurnView
              key={t.id}
              turn={t}
              day={i === 0 || dayOf(shownTurns[i - 1]!.at) !== dayOf(t.at) ? dayLabel(t.at) : null}
              onOpen={onOpenLink}
              onUndo={backend.undo ? () => void undoTurn(t) : undefined}
              busy={working}
              noteIds={noteIds}
              undoing={undoing === t.id}
            />
          ))}
          {asking && (
            <li className="flex flex-col items-end gap-1.5">
              <Bubble you text={asking.text} files={asking.files} at={asking.at} />
            </li>
          )}
          {working && (
            <li className="flex flex-col gap-1.5">
              {steps.length > 0 && <Steps steps={steps} onOpen={onOpenLink} />}
              {pending ? (
                <div className="rounded-lg border border-destructive/40 p-3" data-testid="assistant-confirm">
                  <p className="mb-2">
                    {pending.title}
                    {pending.name ? ` “${pending.name}”` : ""}? This can&apos;t be undone.
                  </p>
                  <div className="flex gap-2">
                    <Button variant="destructive" size="sm" className="h-11 lg:h-8" onClick={() => (pending.answer(true), setPending(null))}>
                      {pending.title.split(" ")[0]}
                    </Button>
                    <Button variant="outline" size="sm" className="h-11 lg:h-8" onClick={() => (pending.answer(false), setPending(null))}>
                      Keep it
                    </Button>
                  </div>
                </div>
              ) : (
                <WorkingLine status={status} since={startedAt} />
              )}
            </li>
          )}
          {queued && (
            <li className="flex flex-col items-end gap-1" data-testid="assistant-queued">
              <Bubble you text={queued.text} files={queued.files.map((f) => f.name)} at={queued.at} waiting />
              <p className="text-xs text-muted-foreground">
                Sends when Ask finishes ·{" "}
                <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => abort.current?.abort()} data-testid="assistant-send-now">
                  Send now
                </button>
              </p>
            </li>
          )}
        </ul>
        <div ref={end} />
      </div>

      <form
        className="flex flex-col gap-2 border-t border-border px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft, attached);
        }}
      >
        {attached.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" data-testid="assistant-attached">
            {attached.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex max-w-full items-center gap-1 rounded-md border border-border bg-muted/50 py-0.5 pl-2 text-xs">
                {isImage(f) ? <ImageIcon className="size-3.5 shrink-0" aria-hidden /> : <FileText className="size-3.5 shrink-0" aria-hidden />}
                <span className="truncate">{f.name}</span>
                <button
                  type="button"
                  className="flex size-8 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground lg:size-6"
                  onClick={() => setAttached((a) => a.filter((_, k) => k !== i))}
                  aria-label={`Remove ${f.name}`}
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit(draft, attached);
            }
          }}
          rows={2}
          placeholder={
            mic === "starting"
              ? "Starting the microphone…"
              : mic === "listening"
                ? "Listening…"
                : mic === "hearing"
                ? "Writing down what you said…"
                : touch
                  ? "What would you like? Or take a photo of the list."
                  : "What would you like? Drop song files or a photo here."
          }
          className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-base lg:text-sm"
          data-testid="assistant-input"
          aria-label="Ask"
        />
        {micError && <p className="text-xs text-destructive">{micError}</p>}
        {undoError && (
          <p className="text-xs text-destructive" role="alert">
            {undoError}
          </p>
        )}
        <div className="flex items-center gap-2">
          {/* A phone's picker offers the camera too; the camera button goes straight there. */}
          <input ref={picker} type="file" multiple accept={ATTACH_ACCEPT} className="sr-only" onChange={(e) => (attach(e.target.files), (e.target.value = ""))} data-testid="assistant-files" tabIndex={-1} />
          <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => (attach(e.target.files), (e.target.value = ""))} tabIndex={-1} />
          {touch && (
            <Button type="button" variant="outline" className="size-11 shrink-0 p-0" onClick={() => camera.current?.click()} disabled={working} aria-label="Take a photo" data-testid="assistant-camera">
              <Camera className="size-4" />
            </Button>
          )}
          <Button type="button" variant="outline" className="size-11 shrink-0 p-0 lg:size-9" onClick={() => picker.current?.click()} aria-label="Add photos or song files" title="Add photos or song files">
            <Paperclip className="size-4" />
          </Button>
          {canRecord() && (
            <Button
              type="button"
              variant={mic === "listening" ? "default" : "outline"}
              className="size-11 shrink-0 p-0 lg:size-9"
              onClick={() => void toggleMic()}
              disabled={mic === "hearing" || working}
              aria-label={mic === "listening" ? "Stop listening" : mic === "starting" ? "Cancel" : "Say it"}
              title={mic === "starting" ? "Starting the microphone…" : undefined}
              data-testid="assistant-mic"
              data-state={mic}
            >
              {mic === "hearing" || mic === "starting" ? <Loader2 className="size-4 animate-spin" /> : mic === "listening" ? <Square className="size-4" /> : <Mic className="size-4" />}
            </Button>
          )}
          {mic === "listening" && <MicMeter level={micLevel} />}
          <span className="flex-1" />
          {working && (
            <Button type="button" variant="outline" className="h-11 shrink-0 gap-1.5 px-3 lg:h-9" onClick={() => abort.current?.abort()} aria-label="Stop" title="Stop" data-testid="assistant-stop">
              <Square className="size-3.5" /> Stop
            </Button>
          )}
          {(!working || draft.trim() || attached.length > 0) && (
            <Button type="submit" className="size-11 shrink-0 p-0 lg:size-9" disabled={!draft.trim() && attached.length === 0} aria-label="Send" data-testid="assistant-send">
              <ArrowUp className="size-4" />
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}

const METER_BARS = 14;

/** A small moving picture of the microphone's sound, so it's clear it hears.
 * Drawn straight to the bars each frame, without re-rendering the panel. */
function MicMeter({ level }: { level: () => number }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const bars = Array.from(box.current?.children ?? []) as HTMLElement[];
    const recent = new Array<number>(bars.length).fill(0);
    let frame = 0;
    let last = 0;
    const draw = (t: number) => {
      frame = requestAnimationFrame(draw);
      if (t - last < 60) return;
      last = t;
      recent.shift();
      recent.push(level());
      bars.forEach((b, i) => (b.style.height = `${Math.max(12, recent[i]! * 100)}%`));
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [level]);
  return (
    <span ref={box} className="flex h-6 w-16 shrink-0 items-center gap-px" aria-hidden data-testid="assistant-mic-level">
      {Array.from({ length: METER_BARS }, (_, i) => (
        <span key={i} className="w-full rounded-full bg-primary transition-[height] duration-75" style={{ height: "12%" }} />
      ))}
    </span>
  );
}

/** One kept request: what was asked, what changed (with Undo), the reply. */
function TurnView({
  turn,
  day,
  onOpen,
  onUndo,
  undoing,
  busy = false,
  noteIds,
}: {
  turn: Turn;
  /** A day divider above it ("Today", "Sun 6 Dec"). */
  day: string | null;
  onOpen: (link: NonNullable<Step["link"]>) => void;
  onUndo?: () => void;
  undoing: boolean;
  /** Ask is working on a request: Undo waits. */
  busy?: boolean;
  noteIds: ReadonlySet<string>;
}) {
  const canUndo = !!turn.undo?.undone || undoable(turn);
  // Only what was really taken back reads as gone.
  const gone = turn.undo?.result ? turn.undo.result === "all" : !!turn.undo?.undone;
  return (
    <>
      {day && (
        <li className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="assistant-day">
          <span className="h-px flex-1 bg-border" />
          {day}
          <span className="h-px flex-1 bg-border" />
        </li>
      )}
      <li className="flex flex-col items-end gap-1.5">
        <Bubble you text={turn.asked} files={turn.files} at={turn.at} />
      </li>
      <li className="flex flex-col gap-1.5" data-testid="assistant-turn">
        {turn.steps.length > 0 && <Steps steps={turn.steps} onOpen={onOpen} undone={gone} noteIds={noteIds} />}
        {canUndo &&
          (turn.undo!.undone ? (
            <p className="text-xs text-muted-foreground" data-testid="assistant-undone">
              {turn.undo!.undone}
            </p>
          ) : (
            onUndo && (
              <>
                {turn.undo!.refused && (
                  <p className="text-xs text-muted-foreground" data-testid="assistant-refused">
                    {turn.undo!.refused} Put it back as Ask left it to undo, or change it by hand.
                  </p>
                )}
                <button
                  type="button"
                  className="min-h-11 self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-60 lg:min-h-6"
                  onClick={onUndo}
                  disabled={undoing || busy}
                  data-testid="assistant-undo"
                >
                  {undoing ? "Undoing…" : turn.steps.length === 1 ? "Undo this change" : "Undo these changes"}
                </button>
              </>
            )
          ))}
        <div className={cn("contents", gone && "[&>div]:opacity-60")}>
          <Bubble text={turn.reply} failed={turn.failed} at={turn.at} />
        </div>
      </li>
    </>
  );
}

/** A message. Clicked: its time and a copy button above it. Its files
 * (named, or "3 files") open into a list. */
function Bubble({
  text,
  you = false,
  files,
  failed = false,
  at,
  waiting = false,
}: {
  text: string;
  you?: boolean;
  files?: string[];
  failed?: boolean;
  at?: number;
  /** Not sent yet (waiting for Ask to finish). */
  waiting?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [copied, setCopied] = useState(false);
  const many = !!files && files.length > 1;
  return (
    <div className={cn("flex max-w-[90%] flex-col gap-0.5", you && "items-end")}>
      {open && (
        <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground" data-testid="assistant-message-details">
          {at !== undefined && <time dateTime={new Date(at).toISOString()}>{timeLabel(at)}</time>}
          {text && (
            <button
              type="button"
              className="min-h-8 underline-offset-2 hover:text-foreground hover:underline lg:min-h-0"
              onClick={() =>
                void navigator.clipboard?.writeText(text).then(
                  () => (setCopied(true), setTimeout(() => setCopied(false), 1500)),
                  () => undefined,
                )
              }
              data-testid="assistant-copy"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          )}
        </div>
      )}
      <div
        className={cn(
          "cursor-default whitespace-pre-wrap rounded-lg px-3 py-2",
          you ? "bg-primary text-primary-foreground" : failed ? "bg-destructive/10 text-destructive" : "bg-muted",
          waiting && "opacity-60",
        )}
        onClick={(e) => {
          // A link or button inside it does its own thing.
          if ((e.target as HTMLElement).closest("a,button")) return;
          if (window.getSelection()?.toString()) return;
          setOpen((o) => !o);
        }}
        data-testid="assistant-bubble"
      >
        {you ? text : <ReplyText text={text} />}
        {files && files.length > 0 &&
          (many ? (
            <>
              <button
                type="button"
                className="mt-1 block text-xs underline-offset-2 opacity-80 hover:underline"
                aria-expanded={showFiles}
                onClick={() => setShowFiles((l) => !l)}
                data-testid="assistant-files-toggle"
              >
                {files.length} files {showFiles ? "▴" : "▾"}
              </button>
              {showFiles && (
                <ul className="mt-1 flex flex-col gap-0.5 text-xs opacity-90" data-testid="assistant-file-list">
                  {files.map((f, i) => (
                    <li key={`${f}-${i}`} className="flex items-center gap-1">
                      <FileText className="size-3 shrink-0" aria-hidden />
                      <span className="break-all">{f}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <span className="mt-1 flex items-center gap-1 text-xs opacity-80">
              <FileText className="size-3 shrink-0" aria-hidden />
              {files[0]}
            </span>
          ))}
      </div>
    </div>
  );
}

/** "Thinking… · 42 s", and past a minute, that it's slow and can be stopped. */
function WorkingLine({ status, since }: { status: string | null; since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
  return (
    <div className="flex flex-col gap-0.5 text-muted-foreground" data-testid="assistant-working">
      <p className="flex items-center gap-2" aria-live="polite">
        <Loader2 className="size-4 animate-spin" aria-hidden /> {status ?? "Working…"}
        {secs >= 10 && <span className="text-xs tabular-nums">· {secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`}</span>}
      </p>
      {secs >= 60 && <p className="pl-6 text-xs">Taking longer than usual. Stop it if you'd rather try again.</p>}
    </div>
  );
}

/** "14:32" today; with the day otherwise. */
function timeLabel(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${dayLabel(at)}, ${time}`;
}

function dayOf(at: number): string {
  return new Date(at).toDateString();
}

/** "Today", "Yesterday", "Sun 6 Dec" (with the year when it isn't this one). */
function dayLabel(at: number): string {
  const d = new Date(at);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === new Date(now.getTime() - 86_400_000).toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

/** "A, B and C". */
function listed(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What Ask remembers on this device, for Account: each with a delete. */
export function AssistantMemories() {
  const { available, thread } = useAssistant();
  const [memories, setMemories] = useState<Memory[]>([]);
  useEffect(() => {
    if (!thread) return;
    let live = true;
    const load = () => void thread.memories().then((m) => live && setMemories(m));
    load();
    const off = onThreadChange(load);
    return () => {
      live = false;
      off();
    };
  }, [thread]);
  if (!available || !thread) return null;
  return (
    <div className="flex flex-col gap-1.5 text-sm" data-testid="assistant-memories">
      <span className="font-medium">What Ask remembers</span>
      {memories.length === 0 ? (
        <span className="text-xs text-muted-foreground">No notes yet. Ask keeps notes on how you do things, on this device only.</span>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-border">
            {memories.map((m) => (
              <li key={m.id} className="flex items-center gap-2 py-0.5">
                <span className="flex-1 py-1">{m.note}</span>
                <button
                  type="button"
                  className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:size-8"
                  onClick={() => void thread.forget(m.id)}
                  aria-label={`Forget “${m.note}”`}
                  title="Forget this"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <span className="text-xs text-muted-foreground">On this device only.</span>
        </>
      )}
    </div>
  );
}

function Steps({ steps, onOpen, undone = false, noteIds }: { steps: Step[]; onOpen: (link: NonNullable<Step["link"]>) => void; undone?: boolean; noteIds?: ReadonlySet<string> }) {
  return (
    <ul className="flex flex-col gap-1 text-xs text-muted-foreground" data-testid="assistant-steps">
      {steps.map((s, i) => {
        // A note forgotten since: history, like an undone change.
        const forgotten = s.link?.kind === "notes" && !!s.link.id && !!noteIds && !noteIds.has(s.link.id);
        // Undone or forgotten: what it did is history, no longer a link to follow.
        const past = forgotten || (undone && s.link?.kind !== "notes");
        return (
          <li key={i} className={cn("flex items-center gap-1.5", past && "opacity-70")} data-forgotten={forgotten || undefined}>
            <span aria-hidden>✓</span>
            {s.link && !past ? (
              <button type="button" className="min-h-11 text-left underline underline-offset-2 hover:text-foreground lg:min-h-6" onClick={() => onOpen(s.link!)}>
                {s.title}
                {s.name && `: ${s.name}`}
              </button>
            ) : (
              <span className={cn(past && "line-through")}>
                {s.title}
                {s.name && `: ${s.name}`}
              </span>
            )}
            {forgotten && <span>(forgotten)</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** The next few services with a date from today on, soonest first. Nothing
 * if the library can't say: Ask then lists them itself. */
async function comingUp(library: LibrarySource): Promise<{ id: string; name: string; date: string }[]> {
  const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local
  const rows = await Promise.resolve()
    .then(() => library.listSetlists())
    .catch(() => []);
  return rows
    .filter((r) => r.service_date && r.service_date >= today)
    .sort((a, b) => a.service_date!.localeCompare(b.service_date!))
    .slice(0, 4)
    .map((r) => ({ id: r.id, name: r.name, date: r.service_date! }));
}

/** A reply's text, with its "• " lines shown as a list. */
function ReplyText({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const item = line.startsWith("• ");
    const last = blocks[blocks.length - 1];
    if (last && last.list === item) last.lines.push(item ? line.slice(2) : line);
    else blocks.push({ list: item, lines: [item ? line.slice(2) : line] });
  }
  return blocks.map((b, i) =>
    b.list ? (
      <ul key={i} className="my-1 list-disc whitespace-normal pl-5">
        {b.lines.map((l, j) => <li key={j}>{l}</li>)}
      </ul>
    ) : (
      <span key={i}>{b.lines.join("\n").replace(/^\n+|\n+$/g, "")}</span>
    ),
  );
}

/** The model's reply as plain text: models still slip into markdown. */
export function plain(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^\s*[-*•]\s+/gm, "• ")
    .replace(/^#+\s*/gm, "")
    .replace(/`([^`]+)`/g, "$1");
}
