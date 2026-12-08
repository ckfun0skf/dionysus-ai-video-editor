/**
 * P110: 3D models in the project media library — pure (no DOM, no fetch).
 *
 * A 3D model (a GLB, a glTF packed into one GLB, a VRM character or an animation-only GLB) is a file entry of the
 * project's 3D asset library (`Project.sceneLibrary`, Scene Phase 6), so every scene of the project refers to it by id
 * (`assets: { "ana.vrm": "my/ana" }`) and the file is stored once. This module adds what a media library needs:
 *
 * - **Reading a model** (`readModelFiles`): the file is checked, a `.gltf` and its resources are packed into one GLB,
 *   and its metadata is read once — bounds, rig (a VRM, a humanoid skeleton found by bone names, or just skinned),
 *   animation clip names and lengths, meshes, triangles, materials, textures — and stored on the entry (`model`).
 *   The kind follows from it: a humanoid with meshes is a character, a file with clips and no meshes is an animation.
 * - **Who uses a model** (`libraryUsage`): every scene version records the asset ids it refers to
 *   (`MediaRef.sceneAssets`, written by `sceneMediaRef`); versions stored before P110 are read once
 *   (`scanSceneRefs`). Saved building blocks and templates that name a model count too. A model whose users are not
 *   all known is never offered as unused.
 * - **Moving embedded files** (`planMoveToLibrary`): a scene's embedded `.glb` / `.vrm` files become project models
 *   (one per distinct file; a file already in the library is reused), and the scene refers to them by the same file
 *   name, so it draws exactly as before; its per-file credit moves onto the library entry.
 */
import { contentHash, dataUrlToBytes, glbInfoFromJson, glbJson, glbSizeFromJson, packGltf } from "./glb";
import type { Asset, AssetVersion, Project } from "./model";
import { SAMPLE_SCENE, SCENE_MIME, type SceneDoc, type SceneObject } from "./scene";
import { findSceneAsset, placeSceneAsset, projectAssetId, sceneAssetRefs, type ProjectSceneAsset, type SceneLibraryStore } from "./sceneAssets";
import { autoRig } from "./sceneCharacter";

export const MODEL_KINDS = ["model", "character", "animation"] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];
export const isModelKind = (k: unknown): k is ModelKind => (MODEL_KINDS as readonly unknown[]).includes(k);
/** What the import picker accepts: models, plus a .gltf's buffers and textures. */
export const MODEL_IMPORT_ACCEPT = ".glb,.gltf,.vrm,.bin,.png,.jpg,.jpeg,.webp,.ktx2";
/** The largest model file (after packing). */
export const MAX_MODEL_BYTES = 128 * 1024 * 1024;

/** What a model file holds (read once at import). */
export interface ModelMeta {
  format: "glb" | "gltf" | "vrm";
  /** Its own size [x, y, z] in its units (metres for glTF). */
  bounds?: [number, number, number];
  /** "humanoid": a VRM or a skeleton whose bones map onto the humanoid (characters act); "skinned": another rig. */
  rig: "humanoid" | "skinned" | "none";
  /** VRM version ("0" = VRM 0.x, "1" = VRM 1.0). */
  vrm?: "0" | "1";
  bones?: number;
  /** A skinned rig that is almost humanoid: the bones that were not found. */
  missingBones?: string[];
  /** Animation clips: name and length in seconds. */
  clips: { name: string; length: number }[];
  meshes: number; nodes: number; triangles: number; materials: number; textures: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The metadata of a glTF JSON (`format` says what the user gave). */
export function modelMetaFromJson(j: Record<string, unknown>, format: ModelMeta["format"] = "glb"): ModelMeta {
  const info = glbInfoFromJson(j);
  const ext = isObj(j.extensions) ? j.extensions : {};
  const vrm: ModelMeta["vrm"] = isObj(ext.VRMC_vrm) ? "1" : isObj(ext.VRM) ? "0" : undefined;
  const nodes = arr(j.nodes);
  const joints = new Set<number>();
  for (const s of arr(j.skins)) for (const k of isObj(s) ? arr(s.joints) : []) if (typeof k === "number") joints.add(k);
  const boneNames = [...joints].map((k) => (isObj(nodes[k]) && typeof (nodes[k] as Record<string, unknown>).name === "string" ? (nodes[k] as Record<string, string>).name : "")).filter(Boolean);
  // Animation-only GLBs often carry the skeleton as plain nodes (no skin): their node names are the bones.
  const names = boneNames.length ? boneNames : info.meshes === 0 && info.animations.length ? info.nodeNames : [];
  const fit = names.length ? autoRig(names) : undefined;
  const humanoid = !!vrm || (!!fit && fit.missing.length === 0);
  const rig: ModelMeta["rig"] = humanoid ? "humanoid" : info.skinned ? "skinned" : "none";
  const accessors = arr(j.accessors);
  let triangles = 0;
  for (const m of arr(j.meshes)) for (const p of isObj(m) ? arr(m.primitives) : []) {
    if (!isObj(p)) continue;
    const mode = typeof p.mode === "number" ? p.mode : 4;
    const acc = typeof p.indices === "number" ? accessors[p.indices] : isObj(p.attributes) && typeof p.attributes.POSITION === "number" ? accessors[p.attributes.POSITION] : undefined;
    const count = isObj(acc) && typeof acc.count === "number" ? acc.count : 0;
    triangles += mode === 4 ? Math.floor(count / 3) : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0;
  }
  const size = glbSizeFromJson(j);
  return {
    format: vrm ? "vrm" : format,
    ...(size && size.some((x) => x > 0) ? { bounds: [r3(size[0]), r3(size[1]), r3(size[2])] as [number, number, number] } : {}),
    rig, ...(vrm ? { vrm } : {}), ...(joints.size ? { bones: joints.size } : names.length ? { bones: names.length } : {}),
    ...(!humanoid && fit && fit.missing.length && fit.missing.length <= 4 ? { missingBones: fit.missing } : {}),
    clips: info.animations.map((a) => ({ name: a.name, length: r3(a.duration) })),
    meshes: info.meshes, nodes: info.nodes, triangles, materials: arr(j.materials).length, textures: arr(j.textures).length,
  };
}

/** The kind a model's metadata suggests: a humanoid with meshes is a character; clips without meshes an animation. */
export function modelKindOf(m: Pick<ModelMeta, "rig" | "meshes" | "clips">): ModelKind {
  if (m.meshes === 0 && m.clips.length) return "animation";
  if (m.rig === "humanoid" && m.meshes > 0) return "character";
  return "model";
}

/** One file the user gave (a model, or a .gltf's buffer / texture). */
export interface ModelSourceFile { name: string; bytes: Uint8Array }
/** A read model: one GLB, its metadata and content hash. */
export interface ReadModel { name: string; bytes: Uint8Array; mime: string; meta: ModelMeta; kind: ModelKind; hash: string; warnings: string[] }

const MODEL_EXT = /\.(glb|vrm|gltf)$/i;
/** File names that are models (the rest are a .gltf's resources). */
export const isModelFileName = (n: string) => MODEL_EXT.test(n);

/**
 * Read a model from the files the user chose: the first .glb / .vrm / .gltf (a .gltf is packed with the other files
 * as its resources). Refuses what is not a glTF 2.0 model.
 */
export function readModelFiles(files: readonly ModelSourceFile[]): ReadModel | { error: string } {
  const main = files.find((f) => isModelFileName(f.name));
  if (!main) return { error: "Choose a .glb, .gltf or .vrm file (a .gltf with its .bin and textures)." };
  const ext = /\.([a-z]+)$/i.exec(main.name)![1].toLowerCase();
  let bytes = main.bytes;
  const warnings: string[] = [];
  if (ext === "gltf") {
    const res: Record<string, Uint8Array> = {};
    for (const f of files) if (f !== main) res[f.name] = f.bytes;
    const packed = packGltf(new TextDecoder().decode(main.bytes), res);
    if ("error" in packed) return { error: packed.error };
    bytes = packed.bytes;
  } else if (files.length > 1) warnings.push(`Only ${main.name} was imported (one model at a time).`);
  if (bytes.length > MAX_MODEL_BYTES) return { error: `${main.name} is ${Math.round(bytes.length / 1048576)} MB; a model may be at most ${MAX_MODEL_BYTES / 1048576} MB.` };
  const j = glbJson(bytes);
  if (!j) return { error: `${main.name} is not a binary glTF 2.0 model (GLB / VRM).` };
  const asset = isObj(j.asset) ? j.asset : {};
  if (typeof asset.version === "string" && !asset.version.startsWith("2")) return { error: `${main.name} is glTF ${asset.version}; only glTF 2.0 is supported.` };
  for (const u of arr(j.extensionsRequired)) if (typeof u === "string" && !/^(KHR_|VRMC?_|EXT_meshopt|EXT_texture_webp)/.test(u)) warnings.push(`It requires the extension ${u}, which may not draw.`);
  const meta = modelMetaFromJson(j, ext === "gltf" ? "gltf" : ext === "vrm" ? "vrm" : "glb");
  if (!meta.meshes && !meta.clips.length) return { error: `${main.name} has no meshes and no animations.` };
  const name = main.name.replace(/\.gltf$/i, ".glb");
  return { name, bytes, mime: "model/gltf-binary", meta, kind: modelKindOf(meta), hash: contentHash(bytes), warnings };
}

/** Licence and naming for a new model entry. */
export interface ModelEntryOptions { title?: string; kind?: ModelKind; license: string; author?: string; source?: string; pack?: string; tags?: string[] }

/** The suggested `size` (largest side; a character's height) from the bounds. */
export function modelSuggestedSize(meta: ModelMeta, kind: ModelKind): number | undefined {
  const b = meta.bounds;
  if (!b) return undefined;
  const s = kind === "character" ? b[1] : Math.max(...b);
  return s > 0 ? r3(s) : undefined;
}

/** A project library entry for a read model stored under `blobKey`. */
export function modelEntry(lib: SceneLibraryStore | undefined, m: ReadModel, o: ModelEntryOptions, blobKey: string, now = new Date().toISOString(), id?: string): ProjectSceneAsset {
  const title = (o.title ?? "").trim() || m.name.replace(/\.[^.]+$/, "");
  const kind = o.kind ?? m.kind;
  const clip = kind === "animation" && m.meta.clips.length ? m.meta.clips[0] : undefined;
  const size = modelSuggestedSize(m.meta, kind);
  return {
    id: id ?? projectAssetId(lib, title), title, kind, ...(o.tags?.length ? { tags: o.tags } : {}),
    license: o.license, ...(o.author ? { author: o.author } : {}), ...(o.source ? { source: o.source } : {}), ...(o.pack ? { pack: o.pack } : {}),
    file: { blobKey, name: m.name, mime: m.mime, bytes: m.bytes.length, hash: m.hash },
    ...(size && kind !== "animation" ? { size } : {}), ...(m.meta.bounds ? { bounds: m.meta.bounds } : {}),
    ...(clip ? { clip: clip.name, length: clip.length, loop: "repeat" as const } : {}),
    model: m.meta, createdAt: now,
  };
}

/** A library entry holding the same file (by content hash), so a file is stored once. */
export const sameModelFile = (lib: SceneLibraryStore | undefined, hash: string): ProjectSceneAsset | undefined => Object.values(lib ?? {}).find((a) => a.file?.hash === hash);

// ---------------------------------------------------------------- listing and search

/** The project's 3D models (file entries of kind model / character / animation), newest first. */
export function projectModels(lib: SceneLibraryStore | undefined): ProjectSceneAsset[] {
  return Object.values(lib ?? {}).filter((a) => a.file && isModelKind(a.kind)).sort((x, y) => (y.createdAt ?? "").localeCompare(x.createdAt ?? "") || x.title.localeCompare(y.title));
}

export interface ModelFilter {
  query?: string;
  kind?: ModelKind | "all";
  /** Only rigged (skinned or humanoid) models. */
  rigged?: boolean;
  /** Only models with animation clips. */
  animated?: boolean;
}
/** Filter chips the media picker shows. */
export const MODEL_FILTERS: { id: string; label: string; filter: ModelFilter }[] = [
  { id: "all", label: "All", filter: {} },
  { id: "model", label: "Props", filter: { kind: "model" } },
  { id: "character", label: "Characters", filter: { kind: "character" } },
  { id: "animation", label: "Animations", filter: { kind: "animation" } },
  { id: "rigged", label: "Rigged", filter: { rigged: true } },
  { id: "animated", label: "With clips", filter: { animated: true } },
];

/** Search the project's models by words (title, id, tags, file name, clip names) and filters. */
export function searchProjectModels(lib: SceneLibraryStore | undefined, f: ModelFilter = {}): ProjectSceneAsset[] {
  const words = (f.query ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return projectModels(lib).filter((a) => {
    if (f.kind && f.kind !== "all" && a.kind !== f.kind) return false;
    if (f.rigged && !(a.model ? a.model.rig !== "none" && a.model.meshes > 0 : a.kind === "character")) return false;
    if (f.animated && !((a.model?.clips.length ?? 0) > 0 || a.kind === "animation")) return false;
    if (!words.length) return true;
    const hay = [a.title, a.id, a.file?.name ?? "", ...(a.tags ?? []), ...(a.model?.clips.map((c) => c.name) ?? []), a.model?.vrm ? "vrm" : "", a.model?.rig === "humanoid" ? "humanoid rigged" : a.model?.rig === "skinned" ? "rigged" : ""].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w.replace(/(es|s)$/, "")));
  });
}

/** One line about a model ("character · VRM 1.0 · humanoid · 3 clips · 1.7 m tall · 2.4 MB"). */
export function modelSummary(a: ProjectSceneAsset): string {
  const m = a.model;
  const mb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);
  const parts: string[] = [a.kind === "model" ? "prop" : a.kind];
  if (m?.vrm) parts.push(`VRM ${m.vrm === "1" ? "1.0" : "0.x"}`);
  if (m?.rig === "humanoid") parts.push("humanoid rig"); else if (m?.rig === "skinned") parts.push("rigged");
  if (m?.clips.length) parts.push(`${m.clips.length} clip${m.clips.length === 1 ? "" : "s"}`);
  const b = m?.bounds ?? (a.bounds?.length === 3 ? a.bounds as [number, number, number] : undefined);
  if (b && a.kind !== "animation") parts.push(a.kind === "character" ? `${b[1].toFixed(2)} m tall` : `${b.map((x) => x.toFixed(2)).join(" × ")} m`);
  if (a.file) parts.push(mb(a.file.bytes));
  return parts.join(" · ");
}

// ---------------------------------------------------------------- who uses a model

/** The asset ids a scene refers to (its `assets` values), sorted and unique. */
export const sceneRefIds = (doc: Pick<SceneDoc, "assets">): string[] => [...new Set(Object.values(sceneAssetRefs(doc)).filter((v): v is string => typeof v === "string" && !!v))].sort();

export const isSceneVersion = (v: AssetVersion) => v.media.mime === SCENE_MIME;

/** Scene refs read from the blobs of versions stored before P110, by blob key. */
export type SceneRefsRead = Readonly<Record<string, readonly string[]>>;

/** A version's refs: its index, else what was read from its blob, else undefined (not known yet). */
export function versionSceneRefs(v: AssetVersion, read?: SceneRefsRead): readonly string[] | undefined {
  return v.media.sceneAssets ?? read?.[v.media.blobKey];
}

/** Scene versions whose refs are not known (stored before P110 and not read yet). */
export function unindexedSceneVersions(p: Project, read?: SceneRefsRead): { asset: Asset; version: AssetVersion }[] {
  const out: { asset: Asset; version: AssetVersion }[] = [];
  for (const a of Object.values(p.assets)) for (const v of a.versions) if (isSceneVersion(v) && !versionSceneRefs(v, read)) out.push({ asset: a, version: v });
  return out;
}

const scanCache = new Map<string, string[] | null>();
/**
 * Read the refs of every scene version without an index (blobs never change, so each is read once per page). A
 * missing blob uses nothing; an unreadable one stays unknown.
 */
export async function scanSceneRefs(p: Project, readText: (blobKey: string) => Promise<string | undefined>): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const { version } of unindexedSceneVersions(p)) {
    const k = version.media.blobKey;
    if (!scanCache.has(k)) {
      let refs: string[] | null = null;
      try {
        const text = await readText(k);
        if (text === undefined) refs = [];
        else { const j: unknown = JSON.parse(text); refs = isObj(j) ? sceneRefIds(j as Pick<SceneDoc, "assets">) : null; }
      } catch { refs = null; }
      scanCache.set(k, refs);
      if (scanCache.size > 2000) scanCache.delete(scanCache.keys().next().value as string);
    }
    const got = scanCache.get(k);
    if (got) out[k] = got;
  }
  return out;
}

export interface SceneUse { assetId: string; name: string; versions: number; /** The scene's selected version uses it. */ current: boolean }
export interface LibraryUsage {
  scenes: SceneUse[];
  /** Saved characters, locations, rigs and templates that name it. */
  blocks: { id: string; title: string }[];
}
export interface UsageIndex {
  byId: Map<string, LibraryUsage>;
  /** Scenes with versions whose refs are not known: any model may be in use. */
  unknown: { assetId: string; name: string }[];
}

/** Who uses each project library entry: scenes (any version) and saved blocks / templates. */
export function libraryUsage(p: Project, read?: SceneRefsRead): UsageIndex {
  const lib = p.sceneLibrary ?? {};
  const byId = new Map<string, LibraryUsage>();
  const get = (id: string) => { let u = byId.get(id); if (!u) { u = { scenes: [], blocks: [] }; byId.set(id, u); } return u; };
  const resolve = (ref: string) => (lib[ref] ? ref : findSceneAsset(ref, lib)?.id);
  const unknown: UsageIndex["unknown"] = [];
  for (const a of Object.values(p.assets)) {
    const count = new Map<string, number>();
    let cur: readonly string[] = [], isUnknown = false;
    const sel = a.versions.find((v) => v.id === a.selectedVersionId) ?? a.versions[a.versions.length - 1];
    for (const v of a.versions) {
      if (!isSceneVersion(v)) continue;
      const refs = versionSceneRefs(v, read);
      if (!refs) { isUnknown = true; continue; }
      const ids = new Set(refs.map(resolve).filter((x): x is string => !!x && !!lib[x]));
      for (const id of ids) count.set(id, (count.get(id) ?? 0) + 1);
      if (v === sel) cur = [...ids];
    }
    if (isUnknown) unknown.push({ assetId: a.id, name: a.name });
    for (const [id, n] of count) get(id).scenes.push({ assetId: a.id, name: a.name, versions: n, current: cur.includes(id) });
  }
  for (const e of Object.values(lib)) {
    if (!e.block) continue;
    const refs = new Set([...Object.values(e.block.assets ?? {}), ...Object.values(e.block.scene ? sceneAssetRefs(e.block.scene) : {})]);
    for (const r of refs) { const id = typeof r === "string" ? resolve(r) : undefined; if (id && id !== e.id) get(id).blocks.push({ id: e.id, title: e.title }); }
  }
  return { byId, unknown };
}

/** Who uses one project library entry. */
export function libraryAssetUsers(p: Project, id: string, read?: SceneRefsRead): LibraryUsage & { unknown: UsageIndex["unknown"] } {
  const u = libraryUsage(p, read);
  return { ...(u.byId.get(id) ?? { scenes: [], blocks: [] }), unknown: u.unknown };
}

/** "Used by 2 scenes (“Village”, “Tavern” — an old version) and the saved character “Ana”." or "" when unused. */
export function usageText(u: LibraryUsage & { unknown?: UsageIndex["unknown"] }, lib?: SceneLibraryStore): string {
  const parts: string[] = [];
  if (u.scenes.length) parts.push(`${u.scenes.length} scene${u.scenes.length === 1 ? "" : "s"} (${u.scenes.map((s) => `“${s.name}”${s.current ? "" : " — an old version"}`).join(", ")})`);
  for (const b of u.blocks) parts.push(`the saved ${lib?.[b.id]?.kind ?? "block"} “${b.title}”`);
  if (!parts.length && u.unknown?.length) return `Not known yet: ${u.unknown.length} scene${u.unknown.length === 1 ? " hasn't" : "s haven't"} been read.`;
  return parts.length ? `Used by ${parts.join(" and ")}.` : "";
}

/** Project library files (models, characters, clips, textures, skies) that nothing uses. None while any scene's refs are unknown. */
export function unusedLibraryFiles(p: Project, read?: SceneRefsRead): ProjectSceneAsset[] {
  const u = libraryUsage(p, read);
  if (u.unknown.length) return [];
  return Object.values(p.sceneLibrary ?? {}).filter((a) => a.file && !u.byId.has(a.id));
}

// ---------------------------------------------------------------- moving embedded files to the library

/** A scene's embedded model files (`.glb` / `.vrm` data: URLs). */
export function embeddedModelFiles(doc: Pick<SceneDoc, "files">): string[] {
  const files = isObj(doc.files) ? doc.files : {};
  return Object.keys(files).filter((n) => /\.(glb|vrm)$/i.test(n) && typeof files[n] === "string" && (files[n] as string).startsWith("data:"));
}

/** One embedded file to move: a new project model (`entry` without its blob yet) or an existing one (`reuse`). */
export interface EmbeddedMove { file: string; id: string; reuse: boolean; read?: ReadModel; options?: ModelEntryOptions }

/**
 * Move a scene's embedded model files (all, or `only`) into the project library: each distinct file becomes a
 * project model with the credit the scene gave it (one already in the library, by content, is reused), and the scene
 * refers to it under the same file name, so everything that names the file works as before. The caller stores the
 * new files (`moves` with `read`), adds their entries (`moveEntry`) and saves the returned scene.
 */
export function planMoveToLibrary(doc: SceneDoc, lib: SceneLibraryStore | undefined, only?: string[]): { doc: SceneDoc; moves: EmbeddedMove[]; skipped: { file: string; why: string }[] } {
  const files = { ...(isObj(doc.files) ? doc.files as Record<string, string> : {}) };
  const credits = { ...(isObj(doc.library) ? doc.library as unknown as Record<string, Record<string, unknown>> : {}) };
  const refs = { ...sceneAssetRefs(doc) };
  const taken: SceneLibraryStore = { ...(lib ?? {}) };
  const byHash = new Map<string, string>();
  const moves: EmbeddedMove[] = [], skipped: { file: string; why: string }[] = [];
  for (const file of embeddedModelFiles(doc)) {
    if (only && !only.includes(file)) continue;
    const bytes = dataUrlToBytes(files[file]);
    const read = bytes ? readModelFiles([{ name: file, bytes }]) : { error: "not a data: URL" };
    if ("error" in read) { skipped.push({ file, why: read.error }); continue; }
    const c = credits[file] ?? {};
    const str = (k: string) => (typeof c[k] === "string" && (c[k] as string).trim() ? (c[k] as string).trim() : undefined);
    const known = byHash.get(read.hash) ?? sameModelFile(lib, read.hash)?.id;
    if (known) { moves.push({ file, id: known, reuse: true }); }
    else {
      const options: ModelEntryOptions = { title: str("title") ?? file.replace(/\.[^.]+$/, ""), license: str("license") ?? "as in the scene it came from", ...(str("author") ? { author: str("author") } : {}), ...(str("source") ? { source: str("source") } : {}), ...(str("pack") ? { pack: str("pack") } : {}), ...(Array.isArray(c.tags) ? { tags: (c.tags as unknown[]).filter((t): t is string => typeof t === "string") } : {}) };
      const id = projectAssetId(taken, options.title!);
      taken[id] = { id } as ProjectSceneAsset;
      byHash.set(read.hash, id);
      moves.push({ file, id, reuse: false, read, options });
    }
    delete files[file]; delete credits[file];
    refs[file] = moves[moves.length - 1].id;
  }
  if (!moves.length) return { doc, moves, skipped };
  const { files: _f, library: _l, assets: _a, ...rest } = doc; void _f; void _l; void _a;
  const out = { ...rest, ...(Object.keys(files).length ? { files } : {}), assets: refs, ...(Object.keys(credits).length ? { library: credits } : {}) } as SceneDoc;
  return { doc: out, moves, skipped };
}

/** The library entry for a planned move once its file is stored under `blobKey`. */
export function moveEntry(m: EmbeddedMove, blobKey: string, now?: string): ProjectSceneAsset | undefined {
  return m.reuse || !m.read || !m.options ? undefined : modelEntry(undefined, m.read, m.options, blobKey, now, m.id);
}


// ---------------------------------------------------------------- a new scene with models

/**
 * A new scene showing project models (the media library's "New 3D scene with it"): a floor, soft light and a camera
 * framed on them, the models side by side (characters act; an animation joins the scene's clips and becomes the
 * idle of the first character).
 */
export function sceneWithModels(ids: readonly string[], lib: SceneLibraryStore | undefined): { doc: SceneDoc; placed: string[]; notes: string[] } {
  const floor = SAMPLE_SCENE.objects.find((o) => o.id === "floor") as SceneObject;
  let doc: SceneDoc = { format: SAMPLE_SCENE.format, name: "3D scene", durationSec: 5, world: structuredClone(SAMPLE_SCENE.world), objects: [structuredClone(floor)], events: [] };
  const placed: string[] = [], notes: string[] = [], clips: string[] = [], characters: string[] = [];
  let big = 1, k = 0;
  const xs = [0, -1.8, 1.8, -3.6, 3.6, -5.4, 5.4];
  for (const id of ids) {
    const info = findSceneAsset(id, lib);
    if (!info || info.block) { notes.push(`No 3D model "${id}".`); continue; }
    const r = placeSceneAsset(doc, info, info.kind === "animation" ? {} : { at: [xs[k % xs.length], 0.2] });
    if ("error" in r) { notes.push(r.error); continue; }
    doc = r.doc;
    if (r.clip) clips.push(r.clip);
    if (r.ids.length) { placed.push(...r.ids); k++; big = Math.max(big, info.size ?? 1.6); if (info.kind === "character") characters.push(r.ids[0]); }
    if (!placed.length || doc.name === "3D scene") doc = { ...doc, name: info.title };
  }
  if (clips.length && characters.length) {
    doc = { ...doc, objects: doc.objects.map((o) => (o.id === characters[0] && o.character && typeof o.character === "object" ? { ...o, character: { ...o.character, idle: clips[0] } } : o)) };
    notes.push(`"${characters[0]}" plays "${clips[0]}".`);
  }
  const wide = Math.max(big, k > 1 ? 1.8 * Math.min(k, 7) : big);
  const w = doc.world ?? {};
  doc = { ...doc, world: { ...w, camera: { fov: 40, position: [0, +(big * 0.55 + 0.6).toFixed(2), +Math.max(4, wide * 2.4).toFixed(2)], lookAt: [0, +(big * 0.45).toFixed(2), 0] } } };
  return { doc, placed, notes };
}
