/**
 * Ask: the assistant panel, the same in the desktop and web apps
 * (docs/roadmap/ASSISTANT.md). Each app wraps its screens in
 * `AssistantProvider` with its backend, where the person is, and how to open
 * a service or a song; `AskButton` opens the panel from its navigation.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Camera, FileText, Image as ImageIcon, Loader2, Mic, Paperclip, Sparkles, Square, X } from "lucide-react";

import { ATTACH_ACCEPT, importForAsk, isImage, photoForAsk } from "@/assistant/attachments";
import type { AssistantBackend } from "@/assistant/backend";
import { AssistantError, Conversation, type Step, type Whereabouts } from "@/assistant/conversation";
import { canListen, startListening, transcribe, type Listening } from "@/assistant/mic";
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
}

const AssistantContext = createContext<AssistantState>({ available: false, open: () => undefined });

export function useAssistant(): AssistantState {
  return useContext(AssistantContext);
}

/** How often to ask again whether Ask is available (a plan can change);
 * every minute while it isn't (someone may be signing in). */
const RECHECK_MS = 10 * 60_000;
const RECHECK_OFF_MS = 60_000;

export function AssistantProvider({
  backend,
  where,
  onOpenLink,
  held = false,
  children,
}: {
  /** Null: this app or account has no assistant. */
  backend: AssistantBackend | null;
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
  // On a phone the panel fills the screen: close it to show what a link opens.
  const openLink = useCallback(
    (link: NonNullable<Step["link"]>) => {
      if (!window.matchMedia?.("(min-width: 1024px)").matches) setShown(false);
      onOpenLink(link);
    },
    [onOpenLink],
  );
  const value = useMemo(() => ({ available, open }), [available, open]);
  return (
    <AssistantContext.Provider value={value}>
      {children}
      {backend && available && (
        <Panel backend={backend} where={where} shown={shown && !held} held={held} onClose={() => setShown(false)} onOpenLink={openLink} />
      )}
    </AssistantContext.Provider>
  );
}

/** Ask, in an app's navigation. Nothing when there's no assistant. */
export function AskButton({ className, label = "Ask" }: { className?: string; label?: string }) {
  const { available, open } = useAssistant();
  if (!available) return null;
  return (
    <button type="button" onClick={open} className={className} data-testid="ask-button">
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

interface Entry {
  from: "you" | "ask";
  text: string;
  /** Names of what came with it (photos, song files). */
  files?: string[];
  steps?: Step[];
  failed?: boolean;
}

interface Pending {
  title: string;
  name: string | null;
  answer: (yes: boolean) => void;
}

function Panel({
  backend,
  where,
  shown,
  held,
  onClose,
  onOpenLink,
}: {
  backend: AssistantBackend;
  where: Whereabouts;
  shown: boolean;
  /** A service is being presented: stop whatever Ask is doing. */
  held: boolean;
  onClose: () => void;
  onOpenLink: (link: NonNullable<Step["link"]>) => void;
}) {
  const conversation = useMemo(() => new Conversation(backend, assistantModel), [backend]);
  const [entries, setEntries] = useState<Entry[]>([]);
  /** Which chat this is: Start over begins the next. */
  const chatNo = useRef(0);
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [mic, setMic] = useState<"off" | "starting" | "listening" | "hearing">("off");
  const [micError, setMicError] = useState<string | null>(null);
  const recording = useRef<Listening | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** Set the moment a request starts, before React re-renders. */
  const busy = useRef(false);
  const library = useLibrary();
  const platform = usePlatform();
  /** Photos and song files to send with the next request. */
  const [attached, setAttached] = useState<File[]>([]);
  /** What it's doing before the model answers ("Reading 6 song files…"). */
  const [status, setStatus] = useState<string | null>(null);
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

  useEffect(() => {
    if (shown) input.current?.focus();
  }, [shown]);
  useEffect(() => {
    // In a block: newer browsers' scrollIntoView returns a promise, which
    // React would take for a broken clean-up.
    end.current?.scrollIntoView?.({ block: "end" });
  }, [entries, steps, pending, working]);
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
      setEntries((e) => [...e, { from: "you", text: asked, files: files.map((f) => f.name) }]);
      setWorking(true);
      setSteps([]);
      const done: Step[] = [];
      abort.current = new AbortController();
      // Start over during the request: its answer (or "Stopped.") isn't for the new chat.
      const chat = chatNo.current;
      const answer = (entry: Entry) => {
        if (chatNo.current === chat) setEntries((e) => [...e, entry]);
      };
      try {
        // Song files go in first, through the app's own importer; photos go to the model.
        const songFiles = files.filter((f) => !isImage(f));
        let imported: string | undefined;
        if (songFiles.length) {
          setStatus(`Reading ${songFiles.length} song file${songFiles.length === 1 ? "" : "s"}…`);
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
            onWorking: setStatus,
            confirm: (what) => new Promise((answer) => setPending({ ...what, answer })),
          },
          { images, imported },
        );
        answer({ from: "ask", text: plain(reply), steps: done });
      } catch (err) {
        if (abort.current?.signal.aborted) {
          answer({ from: "ask", text: "Stopped.", steps: done });
        } else {
          const text = err instanceof AssistantError ? err.message : "Something went wrong. Try again.";
          answer({ from: "ask", text, steps: done, failed: true });
        }
      } finally {
        setStatus(null);
        setWorking(false);
        setSteps([]);
        setPending(null);
        abort.current = null;
        busy.current = false;
      }
    },
    [conversation, library, platform.readLeadSheet],
  );

  function attach(files: FileList | File[] | null) {
    // Copied now: a picker's FileList empties when the picker is cleared.
    const picked = Array.from(files ?? []);
    if (!picked.length) return;
    setAttached((a) => [...a, ...picked]);
    input.current?.focus();
  }

  async function toggleMic() {
    setMicError(null);
    if (recording.current) {
      recording.current.stop();
      return;
    }
    if (mic !== "off") return;
    const turn = ++micTurn.current;
    const dropped = () => micTurn.current !== turn;
    setMic("starting");
    // What was in the box before: the words heard are added after it.
    const before = draft.trim();
    const withWords = (words: string) => (before && words ? `${before} ${words}` : before || words);
    try {
      // The browser's own recognition shows the words as they're said.
      const r = await startListening((words) => !dropped() && setDraft(withWords(words)));
      if (dropped()) {
        r.stop();
        return;
      }
      recording.current = r;
      setMic("listening");
      const heard = await r.done;
      recording.current = null;
      if (!heard || dropped()) {
        if (!dropped()) setDraft(before);
        return;
      }
      let words: string;
      if ("text" in heard) words = heard.text;
      else {
        setMic("hearing");
        const key = await backend.key();
        if (!key) throw new Error("Ask isn't available right now.");
        words = await transcribe(key, heard.audio);
      }
      if (dropped()) return;
      setDraft(withWords(words));
      input.current?.focus();
    } catch (err) {
      recording.current = null;
      if (dropped()) return;
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      setMicError(denied ? "The microphone isn't allowed. Allow it in the browser's settings." : err instanceof Error ? err.message : "Couldn't record.");
    } finally {
      if (!dropped()) setMic("off");
    }
  }

  function startOver() {
    chatNo.current += 1;
    abort.current?.abort();
    conversation.reset();
    setEntries([]);
    setDraft("");
    input.current?.focus();
  }

  if (!shown) return null;
  return (
    <section
      className="fixed inset-0 z-40 flex flex-col bg-background lg:inset-y-0 lg:left-auto lg:w-[26rem] lg:border-l lg:border-border lg:shadow-xl"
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
        {entries.length > 0 && !working && (
          <Button variant="ghost" size="sm" className="h-11 px-3 lg:h-8" onClick={startOver}>
            New
          </Button>
        )}
        <Button variant="ghost" size="sm" className="size-11 p-0 lg:size-8" onClick={onClose} aria-label="Close">
          <X className="size-4" />
        </Button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-3 text-sm" aria-live="polite">
        {entries.length === 0 && !working && (
          <p className="text-muted-foreground">
            Ask for a service, a song or a change. For example: &ldquo;Make next Sunday&apos;s service from last week&apos;s, with Amazing
            Grace in G.&rdquo;
          </p>
        )}
        <ul className="flex flex-col gap-3">
          {entries.map((e, i) => (
            <li key={i} className={cn("flex flex-col gap-1.5", e.from === "you" && "items-end")}>
              {e.steps && e.steps.length > 0 && <Steps steps={e.steps} onOpen={onOpenLink} />}
              <div
                className={cn(
                  "max-w-[90%] whitespace-pre-wrap rounded-lg px-3 py-2",
                  e.from === "you" ? "bg-primary text-primary-foreground" : e.failed ? "bg-destructive/10 text-destructive" : "bg-muted",
                )}
              >
                {e.from === "ask" ? <ReplyText text={e.text} /> : e.text}
                {e.files && e.files.length > 0 && (
                  <span className="mt-1 block text-xs opacity-80">
                    {e.files.length === 1 ? e.files[0] : `${e.files.length} files`}
                  </span>
                )}
              </div>
            </li>
          ))}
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
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" aria-hidden /> {status ?? "Working…"}
                </p>
              )}
            </li>
          )}
        </ul>
        <div ref={end} />
      </div>

      <form
        className="flex flex-col gap-2 border-t border-border px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft, attached);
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
              void send(draft, attached);
            }
          }}
          rows={2}
          placeholder={
            mic === "listening"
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
        <div className="flex items-center gap-2">
          {/* A phone's picker offers the camera too; the camera button goes straight there. */}
          <input ref={picker} type="file" multiple accept={ATTACH_ACCEPT} className="sr-only" onChange={(e) => (attach(e.target.files), (e.target.value = ""))} data-testid="assistant-files" tabIndex={-1} />
          <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => (attach(e.target.files), (e.target.value = ""))} tabIndex={-1} />
          {touch && (
            <Button type="button" variant="outline" className="size-11 shrink-0 p-0" onClick={() => camera.current?.click()} disabled={working} aria-label="Take a photo" data-testid="assistant-camera">
              <Camera className="size-4" />
            </Button>
          )}
          <Button type="button" variant="outline" className="size-11 shrink-0 p-0 lg:size-9" onClick={() => picker.current?.click()} disabled={working} aria-label="Add photos or song files" title="Add photos or song files">
            <Paperclip className="size-4" />
          </Button>
          {canListen() && (
            <Button
              type="button"
              variant={mic === "listening" ? "default" : "outline"}
              className="size-11 shrink-0 p-0 lg:size-9"
              onClick={() => void toggleMic()}
              disabled={mic === "hearing" || mic === "starting" || working}
              aria-label={mic === "listening" ? "Stop listening" : "Say it"}
              data-testid="assistant-mic"
            >
              {mic === "hearing" ? <Loader2 className="size-4 animate-spin" /> : mic === "listening" ? <Square className="size-4" /> : <Mic className="size-4" />}
            </Button>
          )}
          <span className="flex-1" />
          {working ? (
            <Button type="button" variant="outline" className="size-11 shrink-0 p-0 lg:size-9" onClick={() => abort.current?.abort()} aria-label="Stop">
              <Square className="size-4" />
            </Button>
          ) : (
            <Button type="submit" className="size-11 shrink-0 p-0 lg:size-9" disabled={!draft.trim() && attached.length === 0} aria-label="Send" data-testid="assistant-send">
              <ArrowUp className="size-4" />
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}

function Steps({ steps, onOpen }: { steps: Step[]; onOpen: (link: NonNullable<Step["link"]>) => void }) {
  return (
    <ul className="flex flex-col gap-1 text-xs text-muted-foreground" data-testid="assistant-steps">
      {steps.map((s, i) => (
        <li key={i} className="flex items-center gap-1.5">
          <span aria-hidden>✓</span>
          {s.link ? (
            <button type="button" className="min-h-11 text-left underline underline-offset-2 hover:text-foreground lg:min-h-6" onClick={() => onOpen(s.link!)}>
              {s.title}
              {s.name && `: ${s.name}`}
            </button>
          ) : (
            <span>
              {s.title}
              {s.name && `: ${s.name}`}
            </span>
          )}
        </li>
      ))}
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
