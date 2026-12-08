/**
 * P110: import a 3D model (GLB, glTF with its files, VRM, animation-only GLB) into the project library: read and check
 * it (domain/sceneModels.ts readModelFiles: a .gltf is packed into one GLB), store the file once (a file already in
 * the library, by content, is reused), render its thumbnail once (`thumb`, given by the page: it needs WebGL) and
 * return the entry for the caller to dispatch (`cmd.setSceneLibraryAsset`). Also stores the files a scene's
 * "move to project library" plans, and reads the scene refs of versions stored before P110.
 */
import { newId } from "../domain/model";
import type { Project } from "../domain/model";
import type { ProjectSceneAsset, SceneLibraryStore } from "../domain/sceneAssets";
import { modelEntry, moveEntry, readModelFiles, sameModelFile, scanSceneRefs, type EmbeddedMove, type ModelEntryOptions } from "../domain/sceneModels";
import type { BlobStore } from "../ports";
import { readBlobBytes } from "./archive/zip";

/** Renders a thumbnail (PNG) of a GLB; undefined when it can't (no WebGL, an animation-only file). */
export type ModelThumbRenderer = (glb: Blob) => Promise<Blob | undefined>;
export interface ModelImportResult { entry: ProjectSceneAsset; reused: boolean; warnings: string[] }

const thumbKeyOf = (blobKey: string) => `${blobKey}.thumb`;

async function storeThumb(blobs: Pick<BlobStore, "put">, blobKey: string, glb: Blob, thumb?: ModelThumbRenderer): Promise<string | undefined> {
  if (!thumb) return undefined;
  try {
    const png = await thumb(glb);
    if (!png) return undefined;
    const k = thumbKeyOf(blobKey);
    await blobs.put(k, png);
    return k;
  } catch { return undefined; }
}

/** Import one model from the files the user chose (a model, or a .gltf with its .bin and textures). */
export async function importProjectModel(blobs: Pick<BlobStore, "put">, lib: SceneLibraryStore | undefined, files: readonly { name: string; blob: Blob }[], opts: ModelEntryOptions & { thumb?: ModelThumbRenderer }): Promise<ModelImportResult | { error: string }> {
  if (!opts.license?.trim()) return { error: "Give the model's licence (e.g. CC0-1.0); its author and source are recorded with it." };
  const read = readModelFiles(await Promise.all(files.map(async (f) => ({ name: f.name, bytes: await readBlobBytes(f.blob) }))));
  if ("error" in read) return read;
  const same = sameModelFile(lib, read.hash);
  if (same) return { entry: same, reused: true, warnings: [...read.warnings, `This file is already in the project as “${same.title}”.`] };
  const blobKey = `scene-library/${newId("mdl")}`;
  const glb = new Blob([read.bytes], { type: read.mime });
  await blobs.put(blobKey, glb);
  const thumbKey = read.meta.meshes ? await storeThumb(blobs, blobKey, glb, opts.thumb) : undefined;
  const entry = modelEntry(lib, read, opts, blobKey);
  return { entry: thumbKey ? { ...entry, thumbKey } : entry, reused: false, warnings: read.warnings };
}

/** Store the new files of a "move to project library" plan; returns their entries (one project undo step for the caller). */
export async function storeMovedModels(blobs: Pick<BlobStore, "put">, moves: readonly EmbeddedMove[], thumb?: ModelThumbRenderer): Promise<ProjectSceneAsset[]> {
  const out: ProjectSceneAsset[] = [];
  const now = new Date().toISOString();
  for (const m of moves) {
    if (m.reuse || !m.read) continue;
    const blobKey = `scene-library/${newId("mdl")}`;
    const glb = new Blob([m.read.bytes], { type: m.read.mime });
    await blobs.put(blobKey, glb);
    const e = moveEntry(m, blobKey, now);
    if (!e) continue;
    const thumbKey = m.read.meta.meshes ? await storeThumb(blobs, blobKey, glb, thumb) : undefined;
    out.push(thumbKey ? { ...e, thumbKey } : e);
  }
  return out;
}

/** The refs of scene versions stored before P110, read from their blobs (once per blob). */
export function readSceneRefs(p: Project, blobs: Pick<BlobStore, "get">): Promise<Record<string, string[]>> {
  return scanSceneRefs(p, async (k) => {
    const b = await blobs.get(k).catch(() => undefined);
    return b ? new TextDecoder().decode(await readBlobBytes(b)) : undefined;
  });
}
