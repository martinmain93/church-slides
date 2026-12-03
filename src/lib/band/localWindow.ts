/**
 * A band screen can also be a window on the operator's own computer (an extra
 * monitor for a team member without a tablet). Those windows are labelled
 * `band-1`, `band-2`, … by `open_band_window` in Rust.
 */

/** This window's label if it's a band screen on the operator's computer, else null. */
export function localBandWindowLabel(): string | null {
  const label = (
    window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }
  ).__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
  return label?.startsWith("band-") ? label : null;
}

/** Toggle fullscreen for this window. Resolves to the new state. Through
 * the Tauri bridge itself, so the band screen carries no Tauri code into a
 * browser (where there's no window to make full screen). */
export function toggleOwnFullscreen(): Promise<boolean> {
  const bridge = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<unknown> } })
    .__TAURI_INTERNALS__;
  return bridge?.invoke ? (bridge.invoke("toggle_own_fullscreen") as Promise<boolean>) : Promise.resolve(false);
}
