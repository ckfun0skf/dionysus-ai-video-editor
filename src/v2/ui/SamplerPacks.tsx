/**
 * #347: user sample packs in the UI: the app-wide pack source the renderer plays from (useUserPackSource), the import
 * host the Audio editor and the Add audio picker share (useSamplerPackHost), and the import button with its messages.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_PACK_BYTES, PACK_AUDIO_EXT, type ProjectSamplerPack, type SamplerPackStore } from "../domain";
import { cmd, type Engine } from "../engine";
import { importSamplerPack } from "../persistence";
import type { BlobStore } from "../ports";
import { setUserPackSource } from "../render";
import { Ic } from "./Icon";

/** Files the pack import takes: zips, audio files, a manifest (.json) and an .sfz. */
export const PACK_IMPORT_ACCEPT = [".zip", ".sfz", ".json", ...Object.keys(PACK_AUDIO_EXT).map((e) => `.${e}`), "audio/*"].join(",");

export type PackImportOutcome = { pack: ProjectSamplerPack; warnings: string[] } | { error: string };
/** What the Audio editor and the picker need: the project's packs and an import that adds one (one undo step). */
export interface SamplerPackHost {
  store: SamplerPackStore | undefined;
  importFiles(files: File[]): Promise<PackImportOutcome>;
}

/** Register the open project's packs and blob store with the renderer, so every render plays the same recordings. */
export function useUserPackSource(engine: Engine, blobs: BlobStore) {
  useEffect(() => {
    setUserPackSource({ packs: () => engine.getState().project.samplerPacks, blob: (k) => blobs.get(k) });
    return () => setUserPackSource(undefined);
  }, [engine, blobs]);
}

export function useSamplerPackHost(engine: Engine, blobs: BlobStore, store: SamplerPackStore | undefined): SamplerPackHost {
  return useMemo(() => ({
    store,
    async importFiles(files: File[]) {
      const r = await importSamplerPack(blobs, engine.getState().project.samplerPacks, files.map((f) => ({ name: f.name, blob: f })));
      if ("error" in r) return r;
      if (!engine.dispatch(cmd.addSamplerPack(r.pack))) return { error: "The pack could not be added to the project." };
      return r;
    },
  }), [engine, blobs, store]);
}

/** "Import instrument pack" button: a zip, or audio files plus an optional manifest.json / .sfz. */
export function PackImportButton({ host, onImported, className = "v2-btn", children }: { host: SamplerPackHost; onImported?: (p: ProjectSamplerPack) => void; className?: string; children?: React.ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string; warnings?: string[] }>();
  const run = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true); setMsg(undefined);
    try {
      const r = await host.importFiles(files);
      if ("error" in r) setMsg({ error: r.error });
      else { setMsg({ ok: `Imported "${r.pack.name}": ${r.pack.manifest.zones.length} zone${r.pack.manifest.zones.length === 1 ? "" : "s"}, plays as "asset:${r.pack.id}".`, warnings: r.warnings }); onImported?.(r.pack); }
    } catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  return (
    <div className="v2-pack-import">
      <button type="button" className={className} disabled={busy} title={`A zip, or audio files named by note (C4.wav, F#3_p.wav, 60.mp3) plus an optional manifest.json or .sfz; up to ${MAX_PACK_BYTES / 1048576} MB`} onClick={() => input.current?.click()}>
        {children ?? <><Ic g="⇪" size={16} /> {busy ? "Importing…" : "Import pack…"}</>}
      </button>
      <input ref={input} type="file" hidden multiple accept={PACK_IMPORT_ACCEPT} aria-label="Import instrument pack files" onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; void run(fs); }} />
      {msg?.error && <p className="v2-ce-hint v2-pack-error" role="alert">{msg.error}</p>}
      {msg?.ok && <p className="v2-ce-hint" role="status">{msg.ok}</p>}
      {msg?.warnings?.map((w, i) => <p key={i} className="v2-ce-hint v2-pack-warn">{w}</p>)}
    </div>
  );
}
