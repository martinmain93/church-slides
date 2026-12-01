/**
 * Making a service: a new one (for the first Sunday that has none yet) or a
 * copy for the week after. One way on every client; each says where to go
 * once it's made.
 */

import { copiedService, newService, shortServiceDate } from "@/lib/setlistName";
import { useToast } from "@/lib/toast";
import { useLibrary } from "@/library/context";

export function useServiceActions(go: { toNew: (id: string) => void; toCopy: (id: string) => void }) {
  const library = useLibrary();
  const toast = useToast();
  const fail = (what: string) => (err: unknown) => toast.error(`${what}: ${err instanceof Error ? err.message : err}`);

  return {
    /** A new, empty service, opened. */
    create: async () => {
      try {
        const { name, date } = newService(await library.listSetlists());
        go.toNew(await library.createSetlist(name, date));
      } catch (err) {
        fail("Couldn't make the service")(err);
      }
    },
    /** A copy of `sourceId` for the week after, opened, and said so: it
     * looks like the same service. */
    copy: async (sourceId: string, current?: { name: string }) => {
      try {
        const all = await library.listSetlists();
        const source = all.find((s) => s.id === sourceId);
        const { name, date } = source ? copiedService(current ? { ...source, ...current } : source, all) : newService(all);
        go.toCopy(await library.copySetlist(sourceId, name, date));
        toast.success(date ? `Copied. This is the new service for ${shortServiceDate(date)}.` : "Copied.");
      } catch (err) {
        fail("Couldn't copy it")(err);
      }
    },
  };
}
