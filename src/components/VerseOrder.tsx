/**
 * The order a song's sections are sung in, as pieces: × takes one out, "Add"
 * puts one on the end, and "Type it" takes the whole order at once ("V1, C" or
 * "Verse 1, Chorus"). The same in the song editor (the song's own order) and in
 * a service (that service's).
 */

import { useRef, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { sectionLabel, type ParsedSection } from "@/lib/parseSong";
import { eachSectionOnce, formatSlideOrder, parseTypedOrder, unknownOrderTags } from "@/lib/slideSequence";
import { cn } from "@/lib/utils";

const LINK =
  "px-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline [@media(pointer:coarse)]:min-h-10";

export function VerseOrder({
  order,
  sections,
  body,
  onRemove,
  onAdd,
  onType,
  onReset,
  extra,
  menuPlacement,
  className,
}: {
  /** As it's sung now. */
  order: ParsedSection[];
  /** What there is to add. */
  sections: ParsedSection[];
  /** The song's words, to check a typed order against. */
  body: string;
  onRemove: (idx: number) => void;
  onAdd: (section: ParsedSection) => void;
  onType: (order: ParsedSection[]) => void;
  /** Back to the order it would have by itself; absent, it has that now. */
  onReset?: () => void;
  /** After the pieces (a suggestion). */
  extra?: ReactNode;
  menuPlacement?: "above" | "below";
  className?: string;
}) {
  const [typing, setTyping] = useState(false);
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)} role="group" aria-label="Verse order" data-testid="verse-order">
      <span className="mr-1 text-xs font-medium text-muted-foreground">Verse order</span>
      {typing ? (
        <TypedOrder
          from={formatSlideOrder(order)}
          body={body}
          onUse={(next) => {
            setTyping(false);
            onType(next);
          }}
          onCancel={() => setTyping(false)}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1" data-testid="arrangement-order-pills">
            {order.map((sec, idx) => (
              <span
                key={`${sec.type}-${sec.number}-${idx}`}
                className="inline-flex items-center rounded bg-foreground/[0.05] pl-2 text-xs font-medium"
              >
                <span className={cn("inline-block py-1 first-letter:uppercase", order.length === 1 && "pr-2")}>
                  {sectionLabel(sec)}
                </span>
                {order.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onRemove(idx)}
                    title={`Take out ${sectionLabel(sec)}`}
                    aria-label={`Take out ${sectionLabel(sec)}, ${idx + 1} of ${order.length}`}
                    className="flex min-h-6 min-w-6 items-center justify-center text-muted-foreground hover:text-destructive [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-9"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </span>
            ))}
            {extra}
          </div>
          <Menu
            label="Add to the verse order"
            placement={menuPlacement}
            align="left"
            trigger={(toggle) => (
              <button
                type="button"
                onClick={toggle}
                data-testid="add-to-order-btn"
                className="inline-flex min-h-6 items-center gap-0.5 rounded px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground [@media(pointer:coarse)]:min-h-10"
              >
                <Plus className="size-3" />
                Add
              </button>
            )}
          >
            {eachSectionOnce(sections).map((sec) => (
              <MenuItem key={`${sec.type}-${sec.number}`} onSelect={() => onAdd(sec)}>
                <span className="inline-block first-letter:uppercase">{sectionLabel(sec)}</span>
              </MenuItem>
            ))}
          </Menu>
          <button type="button" onClick={() => setTyping(true)} className={LINK}>
            Type it
          </button>
          {onReset && (
            <button type="button" onClick={onReset} className={LINK}>
              Reset
            </button>
          )}
        </>
      )}
    </div>
  );
}

function TypedOrder({
  from,
  body,
  onUse,
  onCancel,
}: {
  from: string;
  body: string;
  onUse: (order: ParsedSection[]) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(from);
  const over = useRef(false);
  const unknown = unknownOrderTags(text, body);
  const ok = text.trim() !== "" && unknown.length === 0;
  const finish = (what: () => void) => {
    if (over.current) return;
    over.current = true;
    what();
  };
  const use = () => {
    if (text.trim() === from) finish(onCancel);
    else if (ok) finish(() => onUse(parseTypedOrder(text)));
  };
  return (
    <form
      className="flex min-w-0 flex-1 basis-64 flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        use();
      }}
    >
      <Input
        autoFocus
        aria-label="Verse order"
        value={text}
        onChange={(e) => setText(e.target.value)}
        // Leaving it keeps what was typed, as every other box here does.
        onBlur={use}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          finish(onCancel);
        }}
        placeholder="Verse 1, Chorus, Verse 2, Chorus"
        aria-invalid={unknown.length > 0 || undefined}
        className="h-8 min-w-40 max-w-md flex-1 text-xs [@media(pointer:coarse)]:h-11"
      />
      <button
        type="submit"
        disabled={!ok}
        className="h-8 rounded-md bg-foreground/[0.05] px-3 text-xs font-medium hover:bg-accent disabled:opacity-50 [@media(pointer:coarse)]:h-11"
      >
        Use
      </button>
      {unknown.length > 0 && (
        <span role="alert" className="basis-full text-xs text-destructive">
          Not in the words: {unknown.join(", ")}
        </span>
      )}
    </form>
  );
}
