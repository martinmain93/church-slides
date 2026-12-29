import { cn } from "@/lib/utils";

/** Where a list or slides are about to be, in grey, so nothing jumps when they
 * come. It waits a moment first (`.skeleton`, globals.css): most loads are over
 * before then, and a flash of grey would be worse than nothing. */
export function Skeleton({ label, shape = "rows", className }: { label: string; shape?: "rows" | "tiles" | "slides"; className?: string }) {
  const count = shape === "slides" ? 6 : 5;
  return (
    <div role="status" className={cn("skeleton w-full", shape === "slides" ? "grid grid-cols-2 content-start gap-4 p-6" : "flex flex-col gap-2", className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, i) =>
        shape === "slides" ? (
          <div key={i} aria-hidden className="aspect-video rounded-lg bg-foreground/[0.07]" />
        ) : shape === "tiles" ? (
          <div key={i} aria-hidden className="h-[4.25rem] rounded-lg bg-card" />
        ) : (
          <div key={i} aria-hidden className="flex h-14 flex-col justify-center gap-2">
            <div className="h-3.5 w-2/5 rounded bg-foreground/[0.09]" />
            <div className="h-3 w-3/5 rounded bg-foreground/[0.06]" />
          </div>
        ),
      )}
    </div>
  );
}
