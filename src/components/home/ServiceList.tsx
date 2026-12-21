/**
 * The services: coming up first (soonest at the top), then past ones,
 * latest first, cut to a few until asked. Searchable by name or song. One
 * list for the desktop's Home and the web app's Services page; the desktop
 * adds a Start button to each row and its own header buttons.
 */

import { cn } from "@/lib/utils";
import { shortcutLabel } from "@/lib/pageShortcuts";
import { resultKeys } from "@/lib/resultKeys";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Copy, FolderOpen, Plus, Search, Trash2 } from "lucide-react";

import type { SetlistRow } from "@/core/library";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MenuItem, useContextMenu } from "@/components/ui/Menu";
import { useConfirm } from "@/lib/confirm";
import { groupServices, lastService, serviceRowDate, serviceRowItems } from "@/lib/setlistName";

export { formatRelative } from "@/lib/setlistName";
import { useToast } from "@/lib/toast";
import { useLibrary, useLibraryVersion, usePermissions } from "@/library/context";

const RECENT_LIMIT = 6;

interface Props {
  onOpen: (id: string) => void;
  /** "New service"; absent for someone who can't plan services. */
  onCreate?: () => void;
  /** "Copy last service": a new one for the week after, as a copy of this. */
  onCopy?: (id: string) => void;
  /** Whether services can be deleted here. */
  canDelete?: boolean;
  /** Only services with something in them (the band's view). */
  onlyWithSongs?: boolean;
  /** Buttons beside New service. */
  headerActions?: ReactNode;
  /** A row's own button (the desktop's Start). */
  rowAction?: (service: SetlistRow) => ReactNode;
  /** The list as loaded (the desktop's Home reads it too). */
  onLoaded?: (services: SetlistRow[]) => void;
  /** A service was deleted. */
  onDeleted?: (id: string) => void;
  /** What an empty list says. */
  emptyHint?: string;
  /** Show "Services" as a heading (the web, whose page has no title of its own). */
  heading?: boolean;
  /** Bumped when the library changed elsewhere. */
  reloadKey?: number;
}

export function ServiceList({
  onOpen,
  onCreate: onCreateProp,
  onCopy: onCopyProp,
  canDelete: canDeleteProp,
  onlyWithSongs: onlyWithSongsProp,
  headerActions,
  rowAction,
  onLoaded,
  onDeleted,
  emptyHint: emptyHintProp,
  heading = false,
  reloadKey = 0,
}: Props) {
  const library = useLibrary();
  // Planning services is a role's to do: without it, the list is to read.
  const { editServices } = usePermissions();
  const onCreate = editServices ? onCreateProp : undefined;
  const onCopy = editServices ? onCopyProp : undefined;
  const canDelete = canDeleteProp ?? !!onCreate;
  const onlyWithSongs = onlyWithSongsProp ?? !editServices;
  // Someone who can't edit doesn't see a service without songs: it isn't ready.
  const emptyHint = emptyHintProp ?? (editServices ? "No services yet. Build one from your library." : "No services ready yet.");
  const toast = useToast();
  const confirm = useConfirm();
  const [all, setAll] = useState<SetlistRow[] | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const version = useLibraryVersion(reloadKey);

  useEffect(() => {
    let cancelled = false;
    library
      .listSetlists()
      .then((rows) => {
        if (cancelled) return;
        setAll(rows);
        onLoaded?.(rows);
      })
      .catch((err) => {
        if (!cancelled) toast.error(`Couldn't load the services: ${err instanceof Error ? err.message : err}`);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onLoaded` may change each render
  }, [library, toast, version]);

  const services = useMemo(
    () => (all && onlyWithSongs ? all.filter((s) => (s.song_titles?.length ?? 0) > 0) : all),
    [all, onlyWithSongs],
  );
  // The latest service held (by its date), with something in it: not a draft for next month.
  const lastHeld = services ? lastService(services.filter((s) => (s.song_titles?.length ?? 0) > 0)) : null;

  const groups = useMemo(() => {
    if (!services) return null;
    const q = searchQuery.trim().toLowerCase();
    const shown = q
      ? services.filter(
          (sl) => (sl.name || "").toLowerCase().includes(q) || (sl.song_titles ?? []).some((t) => t.toLowerCase().includes(q)),
        )
      : services;
    const { upcoming, past } = groupServices(shown);
    return { upcoming, past: q || showAll ? past : past.slice(0, RECENT_LIMIT), hiddenPast: past.length };
  }, [services, searchQuery, showAll]);

  async function handleDelete(sl: SetlistRow) {
    if ((sl.song_titles ?? []).length > 0) {
      const ok = await confirm({
        title: `Delete "${sl.name || "this service"}"?`,
        message: "It goes from every device. Its songs stay in the library.",
        confirmLabel: "Delete",
        variant: "destructive",
      });
      if (!ok) return;
    }
    // Where focus goes once the row has gone: the next row (or the one above).
    const rows = [...document.querySelectorAll<HTMLElement>("[data-service-id]")];
    const at = rows.findIndex((r) => r.dataset.serviceId === sl.id);
    const nextId = (rows[at + 1] ?? rows[at - 1])?.dataset.serviceId;
    try {
      await library.deleteSetlist(sl.id);
      if (nextId) {
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(`[data-service-id="${nextId}"] [data-result]`)?.focus(),
        );
      }
      const left = (all ?? []).filter((item) => item.id !== sl.id);
      setAll(left);
      // Home reads the list too (whether there are any services at all).
      onLoaded?.(left);
      onDeleted?.(sl.id);
    } catch (err) {
      toast.error(`Delete failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  return (
    <section className="space-y-3" aria-label="Services">
      <div className={`flex flex-wrap items-center gap-2 ${heading ? "justify-between" : "justify-end"}`}>
        {/* Shown where the page has no title of its own (the web); the slides computer's page says it already. */}
        <h2 className={heading ? "text-base font-semibold" : "sr-only"}>Services</h2>
        <div className="flex flex-wrap items-center gap-2">
          {headerActions}
          {onCopy && lastHeld && (
            <Button
              onClick={() => onCopy(lastHeld.id)}
              size="sm"
              variant="ghost"
              title={`A new service for the week after, with everything in "${lastHeld.name}"`}
            >
              <Copy className="size-4" />
              Copy last service
            </Button>
          )}
          {onCreate && (
            <Button
              onClick={onCreate}
              size="sm"
              data-testid="new-service"
              data-page-new
              title={shortcutLabel("N") && `New service (${shortcutLabel("N")})`}
            >
              <Plus className="size-4" />
              New service
            </Button>
          )}
        </div>
      </div>
      {services === null && <div className="rounded-lg bg-card px-4 py-8 text-center text-sm text-muted-foreground">Loading…</div>}
      {services?.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-card/50 px-6 py-10 text-center">
          <div className="max-w-md text-sm text-muted-foreground">{emptyHint}</div>
          {onCreate && (
            <Button onClick={onCreate} size="sm">
              <Plus className="size-4" />
              New service
            </Button>
          )}
        </div>
      )}
      {services && services.length > 0 && (
        <div className="space-y-2" onKeyDown={resultKeys}>
          {services.length > 3 && (
            <div className="relative">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setSearchQuery("")}
                placeholder="Search services by name or song…"
                aria-label="Search services"
                data-page-search
                className="h-9 pl-9 [@media(pointer:coarse)]:h-11"
              />
            </div>
          )}
          {groups && groups.upcoming.length + groups.past.length === 0 ? (
            <div className="rounded-lg border border-border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
              No services match &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            groups &&
            (
              [
                // Drafts with no day yet go under their own heading, not "Coming up".
                ["Coming up", groups.upcoming.filter((s) => s.service_date)],
                ["Not dated yet", groups.upcoming.filter((s) => !s.service_date)],
                ["Past", groups.past],
              ] as const
            ).map(([label, list], _i, all) =>
              list.length === 0 ? null : (
                <div key={label} className="space-y-1.5" aria-label={label} role="group">
                  {all.filter(([, l]) => l.length > 0).length > 1 && <div className="px-1 text-xs text-muted-foreground">{label}</div>}
                  <ul className="divide-y divide-border rounded-lg border border-border bg-card">
                    {list.map((sl) => (
                      <ServiceRowItem
                        key={sl.id}
                        service={sl}
                        onOpen={() => onOpen(sl.id)}
                        onDelete={canDelete ? () => void handleDelete(sl) : undefined}
                        action={rowAction?.(sl)}
                      />
                    ))}
                  </ul>
                </div>
              ),
            )
          )}
          {searchQuery.trim() === "" && groups && groups.hiddenPast > RECENT_LIMIT && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="flex w-full items-center justify-center gap-1 rounded-md py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground [@media(pointer:coarse)]:py-3"
            >
              <ChevronDown className={`size-3.5 transition-transform ${showAll ? "rotate-180" : ""}`} />
              {showAll ? "Show fewer" : `Show all ${groups.hiddenPast} past services`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function ServiceRowItem({
  service: sl,
  onOpen,
  onDelete,
  action,
}: {
  service: SetlistRow;
  onOpen: () => void;
  onDelete?: () => void;
  action?: ReactNode;
}) {
  // The row's buttons, again on a right click.
  const ctx = useContextMenu(() => (
    <>
      <MenuItem icon={<FolderOpen />} onSelect={onOpen}>
        Open
      </MenuItem>
      {onDelete && (
        <MenuItem icon={<Trash2 />} destructive onSelect={onDelete}>
          Delete
        </MenuItem>
      )}
    </>
  ));
  return (
    <li
      data-service-id={sl.id}
      className={cn("group flex items-center gap-2 pr-3", ctx.open && "bg-accent/60")}
      onContextMenu={ctx.onContextMenu}
    >
      {ctx.menu}
      <button
        type="button"
        onClick={onOpen}
        data-result
        className="flex min-h-14 min-w-0 flex-1 items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="truncate font-medium">{sl.name || "Untitled service"}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {serviceRowDate(sl)}
            </span>
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {serviceRowItems(sl)}
          </div>
        </div>
      </button>
      {onDelete && (
        // No fade: WebKit (the Mac app) can leave a fading icon painted
        // after the pointer has moved on down the list.
        <button
          type="button"
          onClick={onDelete}
          title={`Delete ${sl.name || "service"}`}
          aria-label={`Delete ${sl.name || "service"}`}
          className="hidden rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:block [@media(hover:hover)]:opacity-0"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
      {action}
    </li>
  );
}


