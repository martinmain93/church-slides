/**
 * One service: the desktop's service builder (`ServiceBuilder`), the same
 * screen on the web as on the slides computer. Someone whose role can't
 * change services sees it to read, and opens a song for its chords.
 */

import { ServiceBuilder } from "@/components/setlists/ServiceBuilder";
import { go } from "@/web/route";
import { useTitle } from "@/web/ui";

export function ServicePage({
  id,
  created = false,
}: {
  id: string;
  /** Just made by "New service": left untouched, it goes again. */
  created?: boolean;
}) {
  useTitle("Service");

  return (
    <ServiceBuilder
      key={id}
      setlistId={id}
      justCreated={created}
      backLabel="Services"
      openSongLabel="Open song"
      onClose={() => go({ page: "services" })}
      onEditSong={(songId, item) => go({ page: "song", id: songId, key: item.song_key ?? null, from: id, item: item.id })}
      onOpenService={(next) => go({ page: "service", id: next })}
      className="h-full w-full"
    />
  );
}
