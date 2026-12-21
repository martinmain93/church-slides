/**
 * Which hosted model spoken instructions runs on (developers only). The
 * organization's models need nothing entered; others take a key of one's own.
 */

import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";
import {
  refreshInstructionModels,
  setInstructionModel,
  setInstructionModelApiKey,
  useInstructionModels,
} from "@/lib/instructionModels";

export function InstructionModelPicker() {
  const models = useInstructionModels();
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  // Distinct from the store's `seen` flag: a rejected request (no sidecar —
  // browser dev mode, or the connection dropped) must not leave this stuck
  // on "loading" forever, and must not throw an unhandled rejection either.
  const [refreshError, setRefreshError] = useState<string | null>(null);

  function refresh() {
    refreshInstructionModels()
      .then(() => setRefreshError(null))
      .catch((err: unknown) => {
        setRefreshError(err instanceof Error ? err.message : String(err));
      });
  }

  useEffect(() => {
    refresh();
  }, []);

  if (refreshError) {
    return (
      <p className="mb-3 text-zinc-500">
        Couldn&rsquo;t reach the sidecar to list models ({refreshError}).
      </p>
    );
  }

  if (!models.seen) {
    return <p className="mb-3 text-zinc-500">loading models…</p>;
  }

  return (
    <div className="mb-3 flex flex-col gap-2">
      <div className="font-sans text-[11px] uppercase tracking-wide text-zinc-500">
        Hosted: needs the internet during the service
      </div>
      {models.models.map((m) => {
        // Optional in the generated type because the Python field has a default.
        const provider = m.provider ?? "";
        // The organization's models come with its key: nothing to enter.
        const ownKey = provider !== "church-slides";
        return (
          <div
            key={m.id}
            className={cn(
              "flex items-start gap-2 rounded border px-2 py-1.5",
              m.id === models.activeModelId
                ? "border-emerald-500/40 bg-emerald-500/10"
                : "border-white/10 bg-white/5",
            )}
          >
            <input
              type="radio"
              className="mt-0.5"
              checked={m.id === models.activeModelId}
              disabled={!m.has_api_key}
              onChange={() => setInstructionModel(m.id).catch(console.error)}
            />
            <div className="flex-1 font-sans leading-tight">
              <span className="text-zinc-200">{m.label}</span>
              <div className="text-[10px] text-zinc-400">{m.note}</div>
              {ownKey && (
              <div className="mt-1 flex items-center gap-1.5">
                <input
                  type="password"
                  placeholder={
                    m.has_api_key ? "key on file — enter a new one to replace" : "API key"
                  }
                  className="w-full rounded border border-white/10 bg-black/30 px-1.5 py-0.5 text-[11px] text-zinc-200"
                  value={keyDrafts[provider] ?? ""}
                  onChange={(e) =>
                    setKeyDrafts((prev) => ({ ...prev, [provider]: e.target.value }))
                  }
                />
                <button
                  type="button"
                  className="shrink-0 rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10"
                  onClick={() => {
                    const key = keyDrafts[provider] ?? "";
                    setInstructionModelApiKey(provider, key).catch(console.error);
                    setKeyDrafts((prev) => ({ ...prev, [provider]: "" }));
                  }}
                >
                  Save
                </button>
              </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
