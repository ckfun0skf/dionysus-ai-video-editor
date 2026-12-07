/**
 * #347: import a user sample pack (a zip, or audio files plus an optional manifest.json / .sfz) into a project: unzip
 * with the project-archive zip reader, plan the zones (domain/samplerUserPacks), check the size limits before anything
 * is stored, then store each recording as a blob. The caller adds the returned pack to the project (one undo step).
 */
import { newId } from "../domain/model";
import { MAX_PACK_BYTES, MAX_PACK_FILE_BYTES, PACK_AUDIO_EXT, packAudioExt, planSamplerPack, samplerPackId, type PackImportOptions, type PackInputFile, type ProjectSamplerPack, type SamplerPackStore } from "../domain/samplerUserPacks";
import { readBlobBytes, readZipIndex, zipEntryBlob, ZipError } from "./archive/zip";

/** A file to import: a File, or any Blob with a name (agent tools). */
export interface PackSourceFile { name: string; blob: Blob }
export interface PackImportResult { pack: ProjectSamplerPack; warnings: string[] }

const isZip = (f: PackSourceFile) => /\.zip$/i.test(f.name) || /zip/.test(f.blob.type);
const isText = (name: string) => /\.(json|sfz)$/i.test(name);
const MAX_TEXT = 2 * 1024 * 1024;
const mb = (n: number) => `${Math.round(n / 1048576)} MB`;

/** Expand zips into their entries (size known before any entry is read), keeping plain files as they are. */
async function expand(files: PackSourceFile[]): Promise<{ path: string; bytes: number; read: () => Promise<Blob> }[] | { error: string }> {
  const out: { path: string; bytes: number; read: () => Promise<Blob> }[] = [];
  for (const f of files) {
    if (!isZip(f)) { out.push({ path: f.name, bytes: f.blob.size, read: async () => f.blob }); continue; }
    let index;
    try { index = await readZipIndex(f.blob); } catch (e) { return { error: `${f.name}: ${e instanceof ZipError ? e.message : "not a zip archive, or damaged."}` }; }
    const audioBytes = [...index.values()].filter((e) => packAudioExt(e.name)).reduce((s, e) => s + e.size, 0);
    // A whole zip far over the limit is refused before anything is decompressed (the plan checks what it keeps).
    if (audioBytes > MAX_PACK_BYTES * 4) return { error: `${f.name} holds ${mb(audioBytes)} of audio; a pack may be at most ${mb(MAX_PACK_BYTES)}.` };
    for (const e of index.values()) {
      if (e.name.endsWith("/") || !(packAudioExt(e.name) || isText(e.name))) continue;
      out.push({ path: e.name, bytes: e.size, read: () => zipEntryBlob(f.blob, e) });
    }
  }
  return out;
}

/**
 * Import a pack: returns the pack (its recordings already stored under fresh `sampler-pack/…` keys) and warnings, or
 * an error a person can act on (no audio, no notes in the names, over a limit, a manifest naming missing files).
 */
export async function importSamplerPack(blobs: { put(key: string, blob: Blob): Promise<unknown> }, store: SamplerPackStore | undefined, files: PackSourceFile[], opts: PackImportOptions & { now?: string } = {}): Promise<PackImportResult | { error: string }> {
  if (!files.length) return { error: "Choose a zip or audio files." };
  const all = await expand(files);
  if ("error" in all) return all;
  const inputs: PackInputFile[] = [];
  for (const e of all) {
    if (isText(e.path)) {
      if (e.bytes > MAX_TEXT) continue;
      inputs.push({ path: e.path, bytes: e.bytes, text: new TextDecoder().decode(await readBlobBytes(await e.read())) });
    } else inputs.push({ path: e.path, bytes: e.bytes });
  }
  const zipName = files.length === 1 && isZip(files[0]) ? files[0].name.replace(/\.zip$/i, "") : undefined;
  const plan = planSamplerPack(inputs, { ...opts, defaultName: opts.defaultName ?? zipName });
  if ("error" in plan) return plan;
  const byPath = new Map(all.map((e) => [e.path, e]));
  const id = samplerPackId(store, plan.name);
  const stored: ProjectSamplerPack["files"] = {};
  for (const [name, path] of Object.entries(plan.files)) {
    const e = byPath.get(path)!;
    let b: Blob;
    try { b = await e.read(); } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
    if (b.size > MAX_PACK_FILE_BYTES) return { error: `"${name}" is ${mb(b.size)}; one recording may be at most ${mb(MAX_PACK_FILE_BYTES)}.` };
    const mime = PACK_AUDIO_EXT[packAudioExt(name)!];
    const blobKey = `sampler-pack/${newId("smp")}`;
    await blobs.put(blobKey, new Blob([b], { type: mime }));
    stored[name] = { blobKey, mime, bytes: b.size };
  }
  const pack: ProjectSamplerPack = {
    id, name: plan.name, manifest: { ...plan.manifest, id }, files: stored, range: plan.range, octave: plan.octave,
    fallback: plan.fallback, mapping: plan.mapping, createdAt: opts.now ?? new Date().toISOString(),
  };
  return { pack, warnings: plan.warnings };
}
