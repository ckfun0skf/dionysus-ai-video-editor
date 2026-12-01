/**
 * Scene Phase 6 (#361): the files a scene refers to by asset id (`assets`), loaded when the scene is drawn: built-in
 * files from the app (public/assets/scene/, fetched only when a scene uses them) and project library files from the
 * project's blob store. Each file is read once per player and kept as a data: URL (the sandboxed scene page embeds
 * its files), so editing a scene never loads its assets again. The scene document itself never holds them.
 */
import { BUILTIN_ASSET_BASE, sceneAssetNeeds, withSceneAssetFiles, type SceneLibraryStore } from "../domain/sceneAssets";
import type { SceneDoc } from "../domain/scene";
import type { BlobStore } from "../ports/storage";

/** The app's URL of a built-in asset file (`assets/scene/…`), relative to the app's base. */
export function builtinAssetUrl(path: string): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
  return `${base.endsWith("/") ? base : `${base}/`}${path.startsWith(BUILTIN_ASSET_BASE) ? path : BUILTIN_ASSET_BASE + path}`;
}

async function blobToDataUrl(b: Blob, mime: string): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

export interface SceneAssetFilesOptions {
  blobs: Pick<BlobStore, "get">;
  /** The open project's library (read on every resolve, so imports show up at once). */
  library: () => SceneLibraryStore | undefined;
  fetch?: (url: string) => Promise<Response>;
}

export class SceneAssetFiles {
  private done = new Map<string, string | null>();
  /** The resolved scene for each scene object (so the same scene stays the same object: page keys are cached by it). */
  private resolved = new WeakMap<object, SceneDoc>();
  private loading = new Map<string, Promise<string | null>>();
  /** Bytes loaded so far (tests and the asset browser's "loaded" note). */
  loadedBytes = 0;
  constructor(private opts: SceneAssetFilesOptions) {}

  private key(n: { info?: { url?: string; blobKey?: string } }) { return n.info?.url ? `b:${n.info.url}` : n.info?.blobKey ? `p:${n.info.blobKey}` : undefined; }

  private load(key: string, n: { info?: { url?: string; blobKey?: string; mime?: string } }): Promise<string | null> {
    let p = this.loading.get(key);
    if (p) return p;
    const mime = n.info?.mime ?? "application/octet-stream";
    p = (async () => {
      try {
        let blob: Blob | undefined;
        if (n.info?.url) {
          const res = await (this.opts.fetch ?? fetch)(builtinAssetUrl(n.info.url));
          if (!res.ok) return null;
          blob = await res.blob();
        } else if (n.info?.blobKey) blob = await this.opts.blobs.get(n.info.blobKey);
        if (!blob) return null;
        this.loadedBytes += blob.size;
        return await blobToDataUrl(blob, mime);
      } catch { return null; }
    })().then((v) => { this.done.set(key, v); this.loading.delete(key); return v; });
    this.loading.set(key, p);
    return p;
  }

  /**
   * The scene with its asset files: at once when every file is already loaded (or there are none), else `ready`
   * gives it once they are (a file that can't be loaded is left out, so the object draws its fallback shape).
   */
  resolve<T extends SceneDoc>(doc: T): { doc: T; ready?: Promise<T> } {
    const hit = this.resolved.get(doc);
    if (hit) return { doc: hit as T };
    const needs = sceneAssetNeeds(doc, this.opts.library());
    if (!needs.length) return { doc };
    const have: Record<string, string> = {};
    const wait: Promise<unknown>[] = [];
    let complete = true;
    for (const n of needs) {
      const k = this.key(n);
      if (!k) { complete = false; continue; }
      const v = this.done.get(k);
      if (v !== undefined) { if (v) have[n.file] = v; else complete = false; continue; }
      wait.push(this.load(k, n));
    }
    // Kept only when every ref was found (a missing one may be imported into the library later).
    if (!wait.length) { const out = withSceneAssetFiles(doc, have); if (complete) this.resolved.set(doc, out); return { doc: out }; }
    return { doc, ready: Promise.all(wait).then(() => this.resolve(doc).doc) };
  }
}
