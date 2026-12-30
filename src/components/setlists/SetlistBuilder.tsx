/**
 * The desktop's service builder: the shared `ServiceBuilder` with what only
 * the slides computer can do — start the service, band screens, sending a
 * service to another computer, Bibles on this device, song files dropped
 * on it, and the display look.
 */

import { AskButton } from "@/assistant/Assistant";
import { useMemo, useRef, useState, type MutableRefObject } from "react";
import { Music, Palette, Radio } from "lucide-react";

import type { StartHow } from "@/components/AppShell";
import { BandScreensButton, bandScreensMenuHint } from "@/components/band/BandScreensButton";
import { PeerSyncButton } from "@/components/peerSync/PeerSyncButton";
import { DisplayLookDialog } from "@/components/presentation/DisplayLookDialog";
import { AiReadyPill } from "@/components/setlists/AiReadyPill";
import { ServiceBuilder } from "@/components/setlists/ServiceBuilder";
import { StartServiceButton } from "@/components/setlists/StartServiceButton";
import { PlatformProvider, usePlatform, type Platform, type ServiceTools } from "@/components/platform";
import { SyncWithProPresenterButton } from "@/components/presentation/ProPresenterSync";
import { MenuItem } from "@/components/ui/Menu";
import { useBandServer } from "@/lib/band/useBandHost";
import { useToast } from "@/lib/toast";

export { shouldDiscardOnBack } from "@/components/setlists/ServiceBuilder";

interface Props {
  setlistId: string;
  onClose: () => void;
  onStartService: (setlistId: string, how: StartHow) => void;
  /** Bumped when the library changed elsewhere (e.g. an AI assistant). */
  reloadKey?: number;
  /** Opened straight from "New service". Only then is an untouched, empty
   * setlist discarded on the way back — never one that existed before. */
  justCreated?: boolean;
  /** Open a song in the full editor; its back button returns here. */
  onEditSong?: (songId: string) => void;
  /** Open another service (the copy made for next week). */
  onOpenSetlist?: (setlistId: string) => void;
}

export function SetlistBuilder({ onStartService, onEditSong, onOpenSetlist, ...props }: Props) {
  // The latest start callback, for the platform made once below.
  const start = useRef(onStartService);
  start.current = onStartService;
  // The app's platform (the desktop's), plus the service's own header tools.
  const base = usePlatform();
  const platform = useMemo<Platform>(
    () => ({ ...base, useTools: (service) => useDesktopTools(service, start) }),
    // Made once: the platform's hooks must stay the same set while mounted
    // (the app's platform doesn't change).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <PlatformProvider platform={platform}>
      <ServiceBuilder
        {...props}
        backLabel="Services"
        onEditSong={onEditSong ? (songId) => onEditSong(songId) : undefined}
        onOpenService={onOpenSetlist ? (id) => onOpenSetlist(id) : undefined}
      />
    </PlatformProvider>
  );
}

/** Start, the AI's readiness, band screens, sending to another computer,
 * and the display look. */
function useDesktopTools(
  { setlistId, name, itemCount }: { setlistId: string; name: string; itemCount: number },
  start: MutableRefObject<(setlistId: string, how: StartHow) => void>,
): ServiceTools {
  const toast = useToast();
  // So the band and the leader can get their devices connected before the
  // service — essential when nobody will be at the operator view to help.
  const band = useBandServer();
  const [lookOpen, setLookOpen] = useState(false);
  const [bandSignal, setBandSignal] = useState(0);
  const [peerSignal, setPeerSignal] = useState(0);
  return {
    actions: (
      <>
        <PeerSyncButton
          setlistId={setlistId}
          setlistName={name}
          onMessage={(m, kind) => (kind === "error" ? toast.error(m) : toast.success(m))}
          openSignal={peerSignal}
          hideWhenAlone
          align="right"
        />
        <AiReadyPill />
        {/* Full window here, without the sidebar's Ask. */}
        <AskButton className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input px-2.5 text-xs text-foreground hover:bg-accent [&_svg]:size-3.5" />
        <SyncWithProPresenterButton setlistId={setlistId} />
        <StartServiceButton onStart={(how) => start.current(setlistId, how)} disabled={itemCount === 0} />
        {/* No button: "⋯" opens the panel, which drops from here. */}
        <BandScreensButton
          band={band}
          align="right"
          hideButton
          openSignal={bandSignal}
          note="Devices can connect now — they'll show the songs as soon as the service starts."
        />
      </>
    ),
    menuItems: (
      <>
        <MenuItem icon={<Music />} onSelect={() => setBandSignal((n) => n + 1)} hint={bandScreensMenuHint(band)}>
          Band screens…
        </MenuItem>
        <MenuItem icon={<Palette />} onSelect={() => setLookOpen(true)}>
          Display look…
        </MenuItem>
        <MenuItem icon={<Radio />} onSelect={() => setPeerSignal((n) => n + 1)}>
          Send or get a service…
        </MenuItem>
      </>
    ),
    extra: lookOpen && <DisplayLookDialog onClose={() => setLookOpen(false)} />,
  };
}
