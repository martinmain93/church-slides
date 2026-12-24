/**
 * Ask: the assistant panel, the same in the desktop and web apps
 * (docs/roadmap/ASSISTANT.md). Each app wraps its screens in
 * `AssistantProvider` with its backend, where the person is, and how to open
 * a service or a song; `AskButton` opens the panel from its navigation.
 */

import { Component, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Camera, Check, FileText, Image as ImageIcon, Loader2, Mic, Paperclip, Plus, Sparkles, Square, X } from "lucide-react";

import { ATTACH_ACCEPT, importForAsk, isChartUndo, isImage, photoForAsk, undoCharts, type ChartUndo } from "@/assistant/attachments";
import { NoAnswerError, settleSoon, within, type AssistantBackend } from "@/assistant/backend";
import { AllowanceError, AssistantError, Conversation, newRef, StoppedError, type Question, type Step, type Whereabouts } from "@/assistant/conversation";
import { fileKind, reportAskFailure } from "@/lib/webErrorReports";
import { chipsFor, type Chip } from "@/assistant/chips";
import { carriesOn, onThreadChange, openPlan, planAfter, stillToDo, Thread, undoable, type Memory, type Offer, type Plan, type Turn } from "@/assistant/thread";
import { copyHints } from "@/core/songCopies";
import { canRecord, startRecording, transcribe, type Recording } from "@/assistant/mic";
import { ASSISTANT_MODEL } from "@/assistant/models";
import { KeyBadge } from "@/components/KeyBadge";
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
  /** Closed, with an answer or a question waiting in it. */
  news: boolean;
  /** This person's kept thread and memory for the library that's open. */
  thread: Thread | null;
}

const AssistantContext = createContext<AssistantState>({ available: false, open: () => undefined, toggle: () => undefined, shown: false, news: false, thread: null });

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
  onServiceGone,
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
  /** Ask deleted the service that's open, or undid making it. */
  onServiceGone?: () => void;
  children: ReactNode;
}) {
  const [available, setAvailable] = useState(false);
  const [shown, setShown] = useState(false);
  const [news, setNews] = useState(false);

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
  const value = useMemo(() => ({ available, open, toggle, shown: shown && !held, news, thread }), [available, open, toggle, shown, held, news, thread]);
  return (
    <AssistantContext.Provider value={value}>
      {children}
      {backend && available && (
        <Contained again={shown}>
          <Panel key={threadKey ?? ""} backend={backend} thread={thread} where={where} shown={shown && !held} held={held} onClose={() => setShown(false)} onOpenLink={openLink} onServiceGone={onServiceGone} onNews={setNews} />
        </Contained>
      )}
    </AssistantContext.Provider>
  );
}

/** A fault in Ask closes Ask, never the screen behind it. Opened again
 * (`again` changes), it starts afresh. */
class Contained extends Component<{ again: unknown; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(err: unknown) {
    console.error("Ask failed", err);
  }
  override componentDidUpdate(was: { again: unknown }) {
    if (this.state.failed && was.again !== this.props.again) this.setState({ failed: false });
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Ask, in an app's navigation. Nothing when there's no assistant. */
export function AskButton({ className, label = "Ask" }: { className?: string; label?: string }) {
  const { available, toggle, shown, news } = useAssistant();
  if (!available) return null;
  return (
    <button type="button" onClick={toggle} className={className} aria-expanded={shown} data-testid="ask-button">
      <span className="relative">
        <Sparkles className="size-5 lg:size-4" aria-hidden />
        {news && <span className="absolute -right-1 -top-1 size-2 rounded-full bg-amber-500" data-testid="ask-news" />}
      </span>
      {label}
      {news && <span className="sr-only">(has something for you)</span>}
    </button>
  );
}

/** How long the panel takes to slide in or out. */
const SLIDE_MS = 200;

/** Changes undone in one go, at most (the library refuses more). */
const UNDO_AT_ONCE = 500;
/** Undo gives up after this long; tapped again, it carries on from there. */
const UNDO_MS = 20_000;

/** Turns shown at first, and how many more each time you scroll to the top. */
const PAGE = 30;

/** What Ask is waiting for the person to tap. */
type Pending =
  | ({ kind: "confirm"; answer: (yes: boolean) => void } & Question)
  | { kind: "choice"; question: string; options: string[]; answer: (choice: string | null) => void }
  | { kind: "sheets"; songs: string[]; answer: (got: { files: File[]; said?: string } | null) => void };

function Panel({
  backend,
  thread,
  where,
  shown,
  held,
  onClose,
  onOpenLink,
  onServiceGone,
  onNews,
}: {
  backend: AssistantBackend;
  thread: Thread;
  where: Whereabouts;
  shown: boolean;
  /** A service is being presented: stop whatever Ask is doing. */
  held: boolean;
  onClose: () => void;
  onOpenLink: (link: NonNullable<Step["link"]>) => void;
  /** Ask deleted the service that's open, or undid making it. */
  onServiceGone?: () => void;
  /** Something's waiting in it while it's closed (or was seen). */
  onNews: (news: boolean) => void;
}) {
  const library = useLibrary();
  const conversation = useMemo(() => new Conversation(backend, thread, library), [backend, thread, library]);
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
  /** The files of the last request, to send again if it failed. */
  const lastFiles = useRef<{ at: number; files: File[] } | null>(null);
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  /** How far a long job has got. */
  const [plan, setPlan] = useState<Plan | null>(null);
  const [mic, setMic] = useState<"off" | "starting" | "listening" | "hearing">("off");
  const [micError, setMicError] = useState<string | null>(null);
  const recording = useRef<Recording | null>(null);
  const micLevel = useCallback(() => recording.current?.level() ?? 0, []);
  const abort = useRef<AbortController | null>(null);
  /** Set the moment a request starts, before React re-renders. */
  const busy = useRef(false);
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
  const waitingRef = useRef(false);
  waitingRef.current = !!pending;
  useEffect(() => {
    // (A phone's keyboard would cover the question that's waiting.)
    if (shown && mounted && !(touch && waitingRef.current)) input.current?.focus();
  }, [shown, mounted, touch]);
  // A question on a phone: the keyboard left up from sending goes away, unless
  // something's half typed.
  useEffect(() => {
    if (touch && pending && !input.current?.value) input.current?.blur();
  }, [touch, pending]);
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
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [newest, asking, steps, pending, working, shown, queued]);

  /** Things to ask for where the person is, while nothing's going on. */
  const [chips, setChips] = useState<Chip[]>([]);
  /** At the newest message, not scrolled up to read. */
  const atEnd = useRef(true);
  const lastTop = useRef(0);
  const threadList = useRef<HTMLUListElement>(null);
  // Whatever comes in below (a service's card, a button), or takes room from
  // the thread (chips, files): stay at its end.
  useEffect(() => {
    const el = list.current;
    if (!mounted || !el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
    });
    seen.observe(el);
    if (threadList.current) seen.observe(threadList.current);
    return () => seen.disconnect();
  }, [mounted]);
  const { serviceId, songId } = where;
  const last = turns[turns.length - 1];
  useEffect(() => {
    if (!shown || working) return;
    let live = true;
    const load = () => void chipsFor(library, { serviceId, songId }, last).then((c) => live && setChips(c), () => live && setChips([]));
    load();
    const off = library.onChange(load);
    return () => {
      live = false;
      off();
    };
  }, [shown, working, library, serviceId, songId, last]);
  /** Stop listening and throw the recording away. */
  const dropMic = useCallback(() => {
    micTurn.current++;
    recording.current?.stop();
    recording.current = null;
    setMic("off");
  }, []);
  // Closed with a question waiting, or when an answer comes: the button says so.
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    if (shown) onNews(false);
    else if (pending) onNews(true);
  }, [shown, pending, onNews]);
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
      onNews(false);
    },
    [dropMic, onNews],
  );

  const settle = useMemo(() => backend.settle?.bind(backend), [backend]);
  /** Back to the services when the open one went with what Ask just did. (A
   * song opened from it stays: it may have unsaved words.) */
  const goneRef = useRef(onServiceGone);
  goneRef.current = onServiceGone;
  const leaveGone = useCallback(async () => {
    const { serviceId, songId } = whereRef.current;
    if (!serviceId || songId) return;
    let there = await library.getSetlist(serviceId).catch(() => undefined);
    // (On the web it goes on the server first, and from here a moment later.)
    if (there && backend.settle) {
      await settleSoon(settle);
      there = await library.getSetlist(serviceId).catch(() => undefined);
    }
    if (there === null && whereRef.current.serviceId === serviceId && !whereRef.current.songId) goneRef.current?.();
  }, [library, backend, settle]);
  const send = useCallback(
    async (text: string, files: File[], label?: string) => {
      const asked = text.trim();
      if ((!asked && files.length === 0) || busy.current) return;
      busy.current = true;
      setDraft("");
      setAttached([]);
      const at = Date.now();
      lastFiles.current = { at, files };
      atEnd.current = true;
      setStartedAt(at);
      const names = files.map((f) => f.name);
      setAsking({ text: label ?? asked, files: names, at });
      setUndoError(null);
      setWorking(true);
      setSteps([]);
      setPlan(null);
      const done: Step[] = [];
      let reached: Plan | undefined;
      let checked = false;
      let offered: Offer | undefined;
      const before = carriesOn(asked) ? openPlan(await thread.turns().catch(() => [])) : null;
      const addStep = (s: Step) => {
        done.push(s);
        setSteps([...done]);
      };
      abort.current = new AbortController();
      const ref = newRef();
      // What it was doing when it failed, for the error report.
      let stage: string | null = null;
      // Kept whatever happens: the next request should know what this one changed.
      let importing: Promise<unknown> = Promise.resolve();
      /** What its files put on songs already here. The first ones come before
       * anything Ask did; later ones are among its changes, in order. */
      const charts: ChartUndo[] = [];
      let first = 0;
      const answer = async (reply: { text: string; failed?: boolean; undo?: unknown[]; cut?: boolean }) => {
        // (An import that had begun when it was stopped: what it added is said too.)
        await importing;
        const plan = planAfter(before, reached, reply.cut ? "cut" : "done", done);
        const own = reply.undo ?? [];
        // (Left out of its changes: an import that finished once it was stopped.)
        const records = [...charts.slice(0, first), ...own, ...charts.slice(first).filter((c) => !own.includes(c))];
        await thread
          .add({
            at,
            asked,
            ...(label ? { label } : {}),
            ...(checked && !done.some((s) => !s.failed && !s.answer) ? { checked } : {}),
            ...(offered ? { offered } : {}),
            ...(names.length ? { files: names } : {}),
            reply: reply.text,
            steps: done,
            ...(reply.failed ? { failed: true } : {}),
            ...(records.length ? { undo: { records } } : {}),
            ...(plan ? { plan } : {}),
          })
          .catch(() => undefined);
      };
      try {
        // Song files go in first, through the app's own importer; photos go to the model.
        const songFiles = files.filter((f) => !isImage(f));
        const signal = abort.current.signal;
        const bringIn = (songs: File[], onStep: (s: Step) => void, touched?: ReadonlySet<string>) => {
          setStatus((stage = `Reading ${songs.length} song file${songs.length === 1 ? "" : "s"}…`));
          const bringing = (async () => {
            // (On the web, what the tools changed so far comes here first.)
            if (touched?.size && !(await settleSoon(settle, 10_000))) throw new AssistantError("Can't reach Church Slides, so those files weren't added. Check the connection and try again.");
            const got = await importForAsk(library, songs, platform.readLeadSheet, (await library.getPermissions()).editSongs, signal, touched);
            await thread.keepSources(got.sources).catch(() => undefined);
            charts.push(...got.undo);
            got.steps.forEach(onStep);
            await settleSoon(settle);
            return got;
          })();
          importing = bringing.catch(() => undefined);
          return bringing;
        };
        const got = songFiles.length ? await bringIn(songFiles, addStep) : undefined;
        first = charts.length;
        const images: string[] = [];
        const unread: string[] = [];
        for (const f of files.filter(isImage)) {
          try {
            images.push(await photoForAsk(f));
          } catch {
            unread.push(f.name);
            addStep({ title: "Couldn't read", name: f.name, failed: true });
          }
        }
        if (unread.length && !asked && !images.length && !got) {
          await answer({ text: `I couldn't read ${unread.length === 1 ? "that photo" : "those photos"}. Try taking ${unread.length === 1 ? "it" : "them"} again.` });
          return;
        }
        const upcoming = await comingUp(library);
        setStatus(null);
        const reply = await conversation.send(
          asked,
          { ...whereRef.current, upcoming },
          {
            signal: abort.current.signal,
            onStep: addStep,
            onWorking: (what) => (what && (stage = what), setStatus(what)),
            ref,
            confirm: (what) => new Promise((answer) => setPending({ kind: "confirm", ...what, answer })),
            choose: (question, options) => new Promise((answer) => setPending({ kind: "choice", question, options, answer })),
            sheets: async (songs, onStep, touched) => {
              const given = await new Promise<{ files: File[]; said?: string } | null>((answer) => setPending({ kind: "sheets", songs, answer }));
              if (!given) return null;
              if (given.said) onStep({ title: "Song sheets?", name: given.said, answer: true });
              const photos = given.files.filter(isImage);
              const sheets = given.files.filter((f) => !isImage(f));
              names.push(...given.files.map((f) => f.name));
              photos.forEach((f) => onStep({ title: "Can't read a photo as a sheet", name: f.name, failed: true }));
              const got = sheets.length ? await bringIn(sheets, onStep, touched) : null;
              setStatus(null);
              const report = [got?.report, ...(got?.documents ?? []).map((d) => `"${d.name}" isn't a song sheet.`), ...photos.map((f) => `"${f.name}" is a photo, which can't be read as a sheet here: say so.`)].filter(Boolean).join("\n");
              return { ...(report ? { report } : {}), ...(given.said ? { said: given.said } : {}), undo: got?.undo ?? [] };
            },
            onChecked: () => (checked = true),
            onOffer: (o) => (offered = o),
            onPlan: (p) => {
              reached = p;
              setPlan(p);
            },
          },
          { images, imported: [got?.report, ...unread.map((n) => `- ${n}: a photo that couldn't be read. Say so.`)].filter(Boolean).join("\n") || undefined, changed: got?.steps.some((s) => !s.failed), documents: got?.documents },
        );
        await answer({ text: plain(reply.text), undo: reply.undo, cut: reply.cut });
      } catch (err) {
        const undo = (err as { undo?: unknown[] } | null)?.undo;
        if (abort.current?.signal.aborted) {
          await answer({ text: err instanceof StoppedError ? err.message : "Stopped.", undo, cut: true });
        } else if (err instanceof AllowanceError) {
          // Nothing's wrong, and trying again won't help: no reference, no red.
          await answer({ text: `${done.some((s) => !s.failed && !s.answer) ? "Your files are in. " : ""}${err.message}`, undo, cut: true });
        } else {
          const known = err instanceof AssistantError || err instanceof NoAnswerError;
          const text = known ? err.message : "Something went wrong. Try again.";
          reportAskFailure({
            ref,
            message: known ? text : `${(err as Error | null)?.name ?? "Error"}: ${String((err as Error | null)?.message ?? err).slice(0, 200)}`,
            stage,
            seconds: Math.round((Date.now() - at) / 1000),
            fileKinds: names.map(fileKind),
            model: ASSISTANT_MODEL.id,
          });
          await answer({ text: `${text}\nReference: ${ref}`, failed: true, undo, cut: true });
        }
      } finally {
        if (!shownRef.current && !abort.current?.signal.aborted) onNews(true);
        setAsking(null);
        setStatus(null);
        setWorking(false);
        setSteps([]);
        setPlan(null);
        setPending(null);
        abort.current = null;
        busy.current = false;
        void leaveGone();
      }
    },
    [conversation, thread, library, settle, platform.readLeadSheet, onNews, leaveGone],
  );

  /** Typed something at a question that takes a tap. */
  const [tapFirst, setTapFirst] = useState(false);
  useEffect(() => setTapFirst(false), [pending]);
  /** Tapped an answer: a "yes" typed first has had its answer too. Anything
   * else typed stays, to send next. */
  const tapped = (p: Extract<Pending, { kind: "confirm" }>, yes: boolean) => {
    p.answer(yes);
    setPending(null);
    if (tapFirst) setDraft((d) => (/^\s*(?:yes|yep|yeah|ok|okay|sure|do it|go ahead|delete(?: it)?)\s*[.!]*\s*$/i.test(d) ? "" : d));
  };
  /** Send, or while Ask is busy keep it to send when it's done. */
  const submit = useCallback(
    (text: string, files: File[], label?: string) => {
      if (!text.trim() && files.length === 0) return;
      // Ask is waiting for this: typed instead of tapped, or the sheets.
      if (pending?.kind === "choice" && text.trim() && !files.length) {
        pending.answer(text.trim());
        setPending(null);
        setDraft("");
        return;
      }
      if (pending?.kind === "sheets") {
        pending.answer({ files, said: text.trim() || undefined });
        setPending(null);
        setDraft("");
        setAttached([]);
        return;
      }
      // A delete is only ever a tap; a typed "no" is a no.
      if (pending?.kind === "confirm") {
        if (files.length || !/^\s*(?:no|nope|keep|don['’]?t|cancel)\b/i.test(text)) return setTapFirst(true);
        pending.answer(false);
        setPending(null);
        setDraft("");
        // "No, the one on the 13th": the rest goes next, whole.
        if (!/^(?:\s|[,.!–—-]|(?:no|nope|keep|don['’]?t|do|cancel|leave|delete|remove|merge|take|replace|it|that|this|them|one|please|thanks|thank you|alone|as is|off|out)(?![\p{L}\p{N}]))*$/iu.test(text)) setQueued({ text: text.trim(), files: [], at: Date.now() });
        return;
      }
      if (!busy.current) return void send(text, files, label);
      setQueued((q) => ({ text: q?.text ? `${q.text}\n${text.trim()}` : text.trim(), files: [...(q?.files ?? []), ...files], at: Date.now() }));
      setDraft("");
      setAttached([]);
    },
    [send, pending],
  );
  /** What was waiting its turn goes back in the box, unsent. */
  const unqueue = useCallback(() => {
    if (!queued) return;
    setDraft((d) => [queued.text, d].filter((t) => t.trim()).join("\n"));
    setAttached((a) => [...queued.files, ...a]);
    setQueued(null);
  }, [queued]);
  // Stopped while Ask was waiting for an answer: there won't be one.
  const cutShort = useCallback(() => {
    abort.current?.abort();
    if (pending && pending.kind !== "confirm") pending.answer(null);
    setPending(null);
  }, [pending]);
  const stop = useCallback(() => {
    unqueue();
    cutShort();
  }, [unqueue, cutShort]);
  /** The last request to make or change a service: only it shows the card. */
  const cardTurn = useMemo(() => turns.filter((t) => serviceOf(t.steps) && !takenBack(t)).pop(), [turns]);
  /** Which turn is being undone. */
  const [undoing, setUndoing] = useState<string | null>(null);
  /** A suggested song is being added or taken off. */
  const [tapping, setTapping] = useState(false);
  /** Do it alone: never beside a request, an undo or another tap. */
  const alone = useCallback(async (what: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setTapping(true);
    try {
      await what();
    } finally {
      busy.current = false;
      setTapping(false);
    }
  }, []);
  // Ask finished: what was kept goes now. With a service starting, it goes
  // back in the box: nothing's changed out of sight.
  useEffect(() => {
    if (!queued) return;
    if (held) return unqueue();
    if (working || undoing || tapping) return;
    setQueued(null);
    void send(queued.text, queued.files);
  }, [working, undoing, tapping, held, queued, send, unqueue]);

  async function undoTurn(t: Turn) {
    if (!backend.undo || !undoable(t) || busy.current) return;
    busy.current = true;
    setUndoing(t.id);
    let said: string;
    let skipped: string[];
    let result: "all" | "some" | "none";
    // The newest first, as many at once as the library takes.
    let left = t.undo!.records;
    try {
      const r = { undone: 0, skipped: [] as string[] };
      while (left.length) {
        // Newest first, in runs: the library's own tools' changes, and what
        // files put on songs, which this device takes back itself.
        const mine = isChartUndo(left[left.length - 1]);
        let from = left.length;
        while (from > 0 && left.length - from < UNDO_AT_ONCE && isChartUndo(left[from - 1]) === mine) from--;
        const some = left.slice(from);
        // (The two take turns, so each has to see what the other did.)
        const same = async () => {
          if (!(await settleSoon(settle, 10_000))) throw new NoAnswerError();
        };
        if (mine) await same();
        const part = mine ? await undoCharts(library, some.filter(isChartUndo)) : await within(backend.undo(some), UNDO_MS);
        r.undone += part.undone;
        r.skipped.push(...part.skipped);
        left = left.slice(0, from);
        if (mine && left.length) await same();
        else if (mine) await settleSoon(settle);
      }
      skipped = r.skipped;
      result = !r.skipped.length ? "all" : r.undone ? "some" : "none";
      said = result === "all" ? (t.steps.some((s) => s.keeps && s.link?.kind === "song") ? "Undone. The songs it added stay in the library." : "Undone.") : result === "some" ? `Undone, except ${listed(r.skipped)}.` : `Not undone: ${listed(r.skipped)}.`;
    } catch (err) {
      if (left.length < t.undo!.records.length) await thread.update(t.id, { undo: { records: left } }).catch(() => undefined);
      busy.current = false;
      setUndoing(null);
      toastFailed(err instanceof Error ? err.message : String(err));
      return;
    }
    // Used: the copies it kept go. Refused outright: kept, so it can be tried
    // again once it's back as Ask left it (never, when it's deleted).
    const ids = (x: Turn) => (x.undo?.records ?? []).map((r) => (r as { id?: unknown } | null)?.id);
    const newer = turns.slice(turns.findIndex((x) => x.id === t.id) + 1).some((x) => undoable(x) && ids(x).some((id) => ids(t).includes(id)));
    const changed = skipped.some((s) => !s.endsWith("(deleted since)"));
    const undo =
      result === "none" && changed
        ? { records: t.undo!.records, refused: `${said} ${newer ? "Undo the newer change first." : "Open it to change it by hand."}` }
        : { records: [], undone: said, undoneAt: Date.now(), result, ...(result === "some" ? { skipped } : {}) };
    await thread.update(t.id, { undo }).catch(() => undefined);
    // An older change that was waiting for this one to go no longer is.
    if (result !== "none")
      for (const x of turns) if (x.undo?.refused && x.id !== t.id && ids(x).some((id) => ids(t).includes(id))) await thread.update(x.id, { undo: { records: x.undo.records } }).catch(() => undefined);
    busy.current = false;
    setUndoing(null);
    void leaveGone();
  }
  const [undoError, setUndoError] = useState<string | null>(null);
  const toastFailed = (why: string) => setUndoError(`Couldn't undo: ${why}`);

  function attach(files: FileList | File[] | null) {
    // Copied now: a picker's FileList empties when the picker is cleared.
    const picked = Array.from(files ?? []);
    if (!picked.length) return;
    // The sheets Ask is waiting for go straight to it.
    if (pending?.kind === "sheets") {
      pending.answer({ files: picked });
      return setPending(null);
    }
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
          // Only scrolling up leaves the end: something added below doesn't.
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) atEnd.current = true;
          else if (el.scrollTop < lastTop.current) atEnd.current = false;
          lastTop.current = el.scrollTop;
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
        <ul ref={threadList} className="flex flex-col gap-3">
          {turns.slice(-showing).map((t, i, shownTurns) => (
            <TurnView
              key={t.id}
              turn={t}
              day={i === 0 || dayOf(shownTurns[i - 1]!.at) !== dayOf(t.at) ? dayLabel(t.at) : null}
              onOpen={onOpenLink}
              onUndo={backend.undo ? () => void undoTurn(t) : undefined}
              busy={working || !!undoing || tapping}
              alone={alone}
              noteIds={noteIds}
              undoing={undoing === t.id}
              latest={!working && t === turns[turns.length - 1]}
              card={t === cardTurn}
              onOffered={(offered) => thread.update(t.id, { offered })}
              settle={settle}
              plan={openPlan(turns)}
              onCarryOn={() => submit("Carry on", [])}
              onRetry={!t.files?.length || lastFiles.current?.at === t.at ? () => submit(t.asked, lastFiles.current?.at === t.at ? lastFiles.current.files : [], t.label) : undefined}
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
              {pending?.kind === "choice" ? (
                <div className="rounded-lg border border-border p-3" role="group" aria-label={pending.question} data-testid="assistant-choice">
                  <p className="mb-2">{pending.question}</p>
                  <div className="flex flex-col gap-1.5">
                    {pending.options.map((o, i) => (
                      <Button key={i} variant="outline" size="sm" className="h-auto min-h-11 justify-start whitespace-normal text-left lg:min-h-8" onClick={() => (pending.answer(o), setPending(null))}>
                        {o}
                      </Button>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">Or type an answer below.</p>
                </div>
              ) : pending?.kind === "sheets" ? (
                <div className="rounded-lg border border-dashed border-border p-3" data-testid="assistant-sheets">
                  <p>Add the sheets for these songs:</p>
                  <ul className="my-1 list-disc pl-5">
                    {pending.songs.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" className="h-11 lg:h-8" onClick={() => picker.current?.click()}>
                      Choose files
                    </Button>
                    <Button variant="outline" size="sm" className="h-11 lg:h-8" onClick={() => (pending.answer(null), setPending(null))}>
                      Skip
                    </Button>
                  </div>
                </div>
              ) : pending ? (
                <div className={cn("rounded-lg border p-3", pending.undoable ? "border-border" : "border-destructive/40")} data-testid="assistant-confirm">
                  <p>
                    {pending.title}
                    {pending.name ? ` “${pending.name}”` : ""}?{pending.undoable ? "" : " This can't be undone."}
                  </p>
                  {pending.detail && <p className="mt-0.5 max-h-60 overflow-y-auto whitespace-pre-line text-xs text-muted-foreground">{pending.detail}</p>}
                  <div className="mt-2 flex gap-2">
                    <Button variant={pending.undoable ? "default" : "destructive"} size="sm" className="h-auto min-h-11 whitespace-normal text-left [overflow-wrap:anywhere] lg:min-h-8" onClick={() => tapped(pending, true)}>
                      {pending.yes ?? pending.title.split(" ")[0]}
                    </Button>
                    <Button variant="outline" size="sm" className="h-11 shrink-0 lg:h-8" onClick={() => tapped(pending, false)}>
                      {pending.undoable ? "Keep" : "Keep it"}
                    </Button>
                  </div>
                </div>
              ) : (
                <WorkingLine status={plan ? `${plan.doing}: ${plan.done} of ${plan.total}` : status} since={startedAt} />
              )}
            </li>
          )}
          {queued && (
            <li className="flex flex-col items-end gap-1" data-testid="assistant-queued">
              <Bubble you text={queued.text} files={queued.files.map((f) => f.name)} at={queued.at} waiting />
              <p className="text-xs text-muted-foreground">
                {pending ? "Sends after you answer" : "Sends when Ask finishes"} ·{" "}
                <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={cutShort} data-testid="assistant-send-now">
                  Stop and send this
                </button>
              </p>
            </li>
          )}
        </ul>
      </div>

      <form
        className="flex flex-col gap-2 border-t border-border px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft, attached);
        }}
      >
        {!working && !draft && attached.length === 0 && mic === "off" && chips.length > 0 && (
          <div className="flex flex-wrap gap-1.5" data-testid="assistant-chips">
            {chips.map((c) => (
              <button
                key={c.label}
                type="button"
                className="min-h-11 rounded-full border border-border px-3 text-xs text-muted-foreground hover:bg-muted hover:text-foreground lg:min-h-7"
                onClick={() => submit(c.ask, [], c.label)}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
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
        {tapFirst && (
          <p className="text-xs" role="status" data-testid="assistant-tap-first">
            Tap one of the buttons above to answer first.
          </p>
        )}
        {micError && <p className="text-xs text-destructive dark:text-red-400">{micError}</p>}
        {undoError && (
          <p className="text-xs text-destructive dark:text-red-400" role="alert">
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
              disabled={mic === "hearing" || (working && pending?.kind !== "choice")}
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
            <Button type="button" variant="outline" className="h-11 shrink-0 gap-1.5 px-3 lg:h-9" onClick={stop} aria-label="Stop" title="Stop" data-testid="assistant-stop">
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

/** Undone, and all of it. */
const takenBack = (t: Turn) => (t.undo?.result ? t.undo.result === "all" : !!t.undo?.undone);

/** One kept request: what was asked, what changed (with Undo), the reply. */
function TurnView({
  turn,
  day,
  onOpen,
  onUndo,
  undoing,
  busy = false,
  noteIds,
  latest,
  card,
  onOffered,
  alone,
  settle,
  plan,
  onCarryOn,
  onRetry,
}: {
  turn: Turn;
  /** A day divider above it ("Today", "Sun 6 Dec"). */
  day: string | null;
  onOpen: (link: NonNullable<Step["link"]>) => void;
  onUndo?: () => void;
  undoing: boolean;
  /** A request, an undo or a tap is going on: the others wait. */
  busy?: boolean;
  noteIds: ReadonlySet<string>;
  /** The newest request, with nothing going on. */
  latest: boolean;
  /** The last one to make or change a service: shows it, as it is now. */
  card: boolean;
  /** A song it suggested was added, or taken off again. */
  onOffered: (offered: Offer) => Promise<void>;
  /** Runs a change on its own, or not at all while something else is going. */
  alone: (what: () => Promise<void>) => Promise<void>;
  settle?: () => Promise<void>;
  /** The long job still unfinished, if there is one. */
  plan: Plan | null;
  /** Take up what it didn't reach. */
  onCarryOn: () => void;
  /** Send a failed request again (not when its files are gone). */
  onRetry?: () => void;
}) {
  const canUndo = !!turn.undo?.undone || undoable(turn);
  // Undone in part: what stayed, when each can be told by its name.
  const skipped = turn.undo?.skipped;
  const left = skipped?.every((k) => turn.steps.some((s) => s.name && k.startsWith(`${s.name} (`))) ? skipped : undefined;
  // Only what was really taken back reads as gone.
  const gone = takenBack(turn);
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
        <Bubble you text={turn.label ?? turn.asked} files={turn.files} at={turn.at} />
      </li>
      <li className="flex flex-col gap-1.5" data-testid="assistant-turn">
        {turn.steps.length > 0 && <Steps steps={turn.steps} onOpen={onOpen} undone={gone} kept={left} noteIds={noteIds} />}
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
                    {turn.undo!.refused}
                  </p>
                )}
                <button
                  type="button"
                  className="min-h-11 self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-60 lg:min-h-6"
                  onClick={onUndo}
                  disabled={undoing || busy}
                  data-testid="assistant-undo"
                >
                  {undoing ? "Undoing…" : turn.steps.filter((s) => !s.keeps && !s.failed && !s.answer).length === 1 ? "Undo this change" : "Undo these changes"}
                </button>
              </>
            )
          ))}
        <div className={cn("contents", gone && "[&>div]:opacity-60")}>
          <Bubble text={turn.reply} failed={turn.failed} at={turn.at} />
        </div>
        {turn.offered && <Suggested offer={turn.offered} busy={busy} alone={alone} onOffered={onOffered} settle={settle} />}
        {card && <ServiceCard steps={turn.steps} onOpen={onOpen} />}
        {latest && turn.failed && !plan && onRetry && (
          <Button variant="outline" size="sm" className="h-11 self-start lg:h-8" onClick={onRetry} data-testid="assistant-retry">
            Try again
          </Button>
        )}
        {latest && plan && (
          <Button variant="outline" size="sm" className="h-11 self-start lg:h-8" onClick={onCarryOn} data-testid="assistant-carry-on">
            Carry on: {plan.doing} ({stillToDo(plan)} left)
          </Button>
        )}
      </li>
    </>
  );
}

/** Songs Ask suggested for a service, each added (and taken off) with a tap.
 * Ticked by what's in the service now, however it got there. */
function Suggested({ offer, busy, alone, onOffered, settle }: { offer: Offer; busy: boolean; alone: (what: () => Promise<void>) => Promise<void>; onOffered: (offered: Offer) => Promise<void>; settle?: () => Promise<void> }) {
  const library = useLibrary();
  const [service, setService] = useState<{ name: string; items: { id: string; song: string | null }[] } | null>(null);
  const [keys, setKeys] = useState<Record<string, string | null>>({});
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [set, k] = await Promise.all([library.getSetlist(offer.serviceId), library.listChartKeys()]);
    return () => {
      setService(set && { name: set.name, items: set.items.map((i) => ({ id: i.id, song: i.song_id })) });
      setKeys(k);
    };
  }, [library, offer.serviceId]);
  useEffect(() => {
    let live = true;
    const run = () => void load().then((show) => live && show(), () => live && setService(null));
    run();
    const off = library.onChange(run);
    return () => {
      live = false;
      off();
    };
  }, [library, load]);
  if (!service) return null;
  const tap = (id: string, item?: string) =>
    alone(async () => {
      setError(null);
      try {
        let added: string | undefined;
        if (item) await library.removeItem(offer.serviceId, item);
        else {
          // (Added somewhere else a moment ago, perhaps on another device: not twice.)
          await settleSoon(settle);
          if (!(await library.getSetlist(offer.serviceId))?.items.some((i) => i.song_id === id)) added = await library.addSong(offer.serviceId, id);
        }
        if (item || added) await onOffered({ ...offer, songs: offer.songs.map((s) => (s.id === id ? { ...s, item: added } : s)) });
        (await load())();
        // What Ask does next should see it. (Offline, it goes up later.)
        await settleSoon(settle);
      } catch {
        setError(item ? "Couldn't take it off. Try again." : "Couldn't add it. Try again.");
      }
    });
  return (
    <div className="w-full max-w-[90%] rounded-lg border border-border px-3 py-2" role="group" aria-label={`Suggested for ${service.name}`} data-testid="assistant-suggested">
      <p className="text-xs text-muted-foreground">For {service.name}</p>
      <ul className="flex flex-col">
        {offer.songs.map((s) => {
          const here = service.items.some((i) => i.song === s.id);
          const mine = here && s.item && service.items.some((i) => i.id === s.item) ? s.item : undefined;
          const key = keys[s.id];
          return (
            <li key={s.id} className="flex min-h-11 items-center gap-2 lg:min-h-9">
              {key ? <KeyBadge songKey={key} className="size-6 text-[0.65rem]" /> : <span className="size-6 shrink-0" />}
              <span className="min-w-0 flex-1 py-1">
                <span className="block truncate">{s.title}</span>
                {s.why && <span className="block text-xs text-muted-foreground">{s.why}</span>}
              </span>
              {here ? (
                <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                  <Check className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden /> Added
                  {mine && (
                    <button
                      type="button"
                      className="min-h-11 px-1 underline underline-offset-2 hover:text-foreground disabled:opacity-60 lg:min-h-8"
                      disabled={busy}
                      onClick={() => void tap(s.id, mine)}
                      aria-label={`Undo: take ${s.title} off`}
                    >
                      Undo
                    </button>
                  )}
                </span>
              ) : (
                <Button variant="outline" className="size-11 shrink-0 p-0 lg:size-8" disabled={busy} onClick={() => void tap(s.id)} aria-label={`Add ${s.title}`} title="Add to the service">
                  <Plus className="size-4" />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="text-xs text-destructive dark:text-red-400" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The one service a request made or changed, as it is now: its songs and
 * keys at a glance. Opens the service, where they're changed. */
function ServiceCard({ steps, onOpen }: { steps: Step[]; onOpen: (link: NonNullable<Step["link"]>) => void }) {
  const library = useLibrary();
  const id = serviceOf(steps);
  const [service, setService] = useState<{ name: string; items: { id: string; title: string; hint?: string; key: string | null }[] } | null>(null);
  useEffect(() => {
    if (!id) return setService(null);
    let live = true;
    const load = async () => {
      const [set, keys, songs] = await Promise.all([library.getSetlist(id), library.listChartKeys(), library.listSongs()]);
      if (!live) return;
      const hints = copyHints(songs);
      setService(
        set && {
          name: set.name,
          items: set.items.map((i) => {
            const isSong = (i.kind ?? "song") === "song";
            return { id: i.id, title: i.song?.title ?? "Missing song", hint: i.song ? hints.get(i.song.id) : undefined, key: isSong && i.song ? (i.song_key ?? keys[i.song.id] ?? null) : null };
          }),
        },
      );
    };
    const run = () => void load().catch(() => live && setService(null));
    run();
    const off = library.onChange(run);
    return () => {
      live = false;
      off();
    };
  }, [library, id]);
  if (!id || !service?.items.length) return null;
  return (
    <button type="button" className="w-full max-w-[90%] rounded-lg border border-border p-3 text-left hover:bg-muted/50" onClick={() => onOpen({ kind: "service", id })} data-testid="assistant-service">
      <span className="mb-1.5 block font-medium">{service.name}</span>
      <span className="flex flex-col gap-1">
        {service.items.map((i) => (
          <span key={i.id} className="flex min-h-6 items-center gap-2">
            {i.key ? <KeyBadge songKey={i.key} className="size-6 text-[0.65rem]" /> : <span className="size-6 shrink-0" />}
            <span className="truncate">
              {i.title}
              {i.hint && <span className="text-muted-foreground"> ({i.hint})</span>}
            </span>
          </span>
        ))}
      </span>
    </button>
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
          you ? "bg-primary text-primary-foreground" : failed ? "bg-destructive/10 text-destructive dark:text-red-400" : "bg-muted",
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
                className="-my-2 block min-h-11 w-full text-left text-xs lg:my-0 underline-offset-2 opacity-80 hover:underline lg:min-h-6"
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

/** The service these steps made or changed, when it's just one. */
function serviceOf(steps: Step[]): string | null {
  const ids = new Set(steps.flatMap((s) => (s.link?.kind === "service" && !s.failed ? [s.link.id] : [])));
  return ids.size === 1 ? [...ids][0]! : null;
}

/** Steps shown before the rest fold away: a long job makes dozens. */
const STEPS_SHOWN = 6;

function Steps({ steps, onOpen, undone = false, kept, noteIds }: { steps: Step[]; onOpen: (link: NonNullable<Step["link"]>) => void; undone?: boolean; /** Undone but for these: "Sunday 6 Dec (changed since)". */ kept?: string[]; noteIds?: ReadonlySet<string> }) {
  const [all, setAll] = useState(false);
  // What needs a look (a file not read, a second copy) is never folded away.
  const notable = (s: Step) => s.failed || s.answer || s.look;
  const plainOnes = steps.filter((s) => !notable(s));
  const few = new Set(plainOnes.slice(0, STEPS_SHOWN));
  const shown = all || plainOnes.length <= STEPS_SHOWN + 1 ? steps : steps.filter((s) => notable(s) || few.has(s));
  return (
    <ul className="flex flex-col text-xs text-muted-foreground lg:gap-1" data-testid="assistant-steps">
      {shown.map((s, i) => (
        <StepLine key={i} step={s} onOpen={onOpen} undone={undone || (!!kept && !!s.name && !kept.some((k) => k.startsWith(`${s.name} (`)))} noteIds={noteIds} />
      ))}
      {shown.length < steps.length && (
        <li>
          <button type="button" className="min-h-11 underline underline-offset-2 hover:text-foreground lg:min-h-6" onClick={() => setAll(true)} data-testid="assistant-all-steps">
            And {steps.length - shown.length} more
          </button>
        </li>
      )}
    </ul>
  );
}

function StepLine({ step: s, onOpen, undone, noteIds }: { step: Step; onOpen: (link: NonNullable<Step["link"]>) => void; undone: boolean; noteIds?: ReadonlySet<string> }) {
  const [open, setOpen] = useState(false);
  // A note forgotten since: history, like an undone change.
  const forgotten = s.link?.kind === "notes" && !!s.link.id && !!noteIds && !noteIds.has(s.link.id);
  // Undone or forgotten: what it did is history, no longer a link to follow.
  const past = forgotten || (undone && s.link?.kind !== "notes" && !s.keeps && !s.failed && !s.answer);
  const label = s.answer ? `${s.title} ${s.name}` : s.name ? `${s.title}: ${s.name}${s.detail ? ` (${s.detail})` : ""}` : s.title;
  return (
    <li className={cn("py-0.5 lg:py-0", past && "opacity-70")} data-forgotten={forgotten || undefined}>
      <div className="flex items-center gap-1.5">
        <span aria-hidden>{s.answer ? "›" : s.failed ? "–" : "✓"}</span>
        {s.link && !past ? (
          <button type="button" className="min-h-8 flex-1 text-left underline underline-offset-2 hover:text-foreground lg:min-h-6 lg:flex-none" onClick={() => onOpen(s.link!)}>
            {label}
          </button>
        ) : (
          <span className={cn(past && "line-through")}>{label}</span>
        )}
        {forgotten && <span>(forgotten)</span>}
        {!!s.changes?.length && (
          <button type="button" className="min-h-8 shrink-0 px-1 hover:text-foreground lg:min-h-6 lg:px-0" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="assistant-changes-toggle">
            What changed {open ? "▴" : "▾"}
          </button>
        )}
      </div>
      {open && !!s.changes?.length && (
        <ul className="mt-1 flex flex-col gap-2 border-l-2 border-border pl-3" data-testid="assistant-changes">
          {s.changes.map((c, i) => (
            <li key={i} className="whitespace-pre-wrap">
              {c.before && <del className="block">{c.before}</del>}
              {c.after && <ins className="block text-foreground no-underline">{c.after}</ins>}
            </li>
          ))}
        </ul>
      )}
    </li>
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
