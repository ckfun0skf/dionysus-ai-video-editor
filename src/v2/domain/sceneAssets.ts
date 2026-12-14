/**
 * Scene Phase 6 (#361): the shared asset library — pure (no DOM, no fetch).
 *
 * - **Built-in CC0 set** (`./sceneAssetCatalog.ts`, generated with its files under public/assets/scene/): Kenney town
 *   and nature models, Quaternius characters and animation clips, Poly Haven skies and ground textures. A page loads a
 *   file only when a scene uses it.
 * - **Project library** (`Project.sceneLibrary`): models, characters, clips, textures and HDRIs imported once per
 *   project (each file one blob, carried once by project export), plus reusable **building blocks**: a character
 *   (an object with its model, body and clips), a location (a set of objects and world pieces) or a camera rig (a
 *   camera and its moves), saved under a name ("Ana", "the tavern") and used in any scene of the project.
 * - **Scenes refer to assets by id**: `assets` maps a file name to an asset id (`"cottage.glb": "house-cottage"`), and
 *   everything that names a file (model, scatter, animations, environment, terrain textures) works with that name.
 *   Embedded `files` keep working; a name in both uses the embedded file. The player fills the files in before the
 *   scene is drawn (render/sceneAssetFiles.ts), so the scene document stays small and never copies the file.
 *
 * Asset ids: built-in ids are plain ("house-cottage"); project ids start with "my/" (imports and building blocks) or
 * "polyhaven/" (fetched on demand). Building blocks are also found by name.
 */
import type { SceneAnimationEntry } from "./sceneCharacter";
import type { SceneCameraDef } from "./sceneCamera";
import type { SceneDoc, SceneEvent, SceneObject, Vec3 } from "./scene";
import type { SceneWind } from "./sceneWorld";
import type { ModelMeta } from "./sceneModels";
import { BUILTIN_ASSET_PACKS, BUILTIN_SCENE_ASSETS, BUILTIN_THUMBS } from "./sceneAssetCatalog";

export const SCENE_ASSET_KINDS = ["model", "character", "animation", "texture", "hdri", "location", "rig", "template"] as const;
export type SceneAssetKind = (typeof SCENE_ASSET_KINDS)[number];
/** Kinds that are one file (the others are building blocks). */
export const FILE_ASSET_KINDS: readonly SceneAssetKind[] = ["model", "character", "animation", "texture", "hdri"];

export interface BuiltinAssetPack { title: string; author: string; source: string; license: string }
/** One file of the built-in set (see scripts/scene-assets/build.mjs). */
export interface BuiltinSceneAsset {
  id: string; title: string; kind: SceneAssetKind; tags: string[]; style?: string; pack: string;
  /** Path under /assets/scene/. */
  file: string; bytes: number;
  /** Suggested `size` (largest side in metres; a character's height). */
  size?: number;
  /** The file's own size [x, y, z] (models), for staging checks before the file is loaded. */
  bounds?: number[];
  /** Characters: the rig ("auto" maps UE / Mixamo / VRM bone names). */
  rig?: "auto";
  /** Clips: the clip's name in the file, its length (s), loop and the metres one cycle moves (locomotion). */
  clip?: string; length?: number; loop?: "once" | "repeat" | "pingpong"; stride?: number;
  /** Credit when it differs from the pack's (Poly Haven authors). */
  author?: string; source?: string;
  /** Textures: suggested tiles across a terrain layer. */
  tile?: number;
  note?: string;
  /** Index in the thumbnail sheet (-1 = none). */
  thumb?: number;
}

/**
 * A building block: objects (positions relative to the block's origin), the asset files they use (file name → asset
 * id), the animation library entries they need, cameras and their moves (a rig), and the wind of a location.
 */
export interface SceneAssetBlock {
  objects?: SceneObject[];
  assets?: Record<string, string>;
  animations?: Record<string, SceneAnimationEntry>;
  cameras?: SceneCameraDef[];
  events?: SceneEvent[];
  wind?: SceneWind;
  /** Scene Phase 7 (#362): a scene template — the whole scene (use_template starts a scene from it). */
  scene?: SceneDoc;
}

/** An entry of the project library (`Project.sceneLibrary[id]`). */
export interface ProjectSceneAsset {
  id: string;
  title: string;
  kind: SceneAssetKind;
  tags?: string[];
  style?: string;
  /** Licence and credit, like a scene's `library` entry. */
  license: string;
  author?: string;
  source?: string;
  pack?: string;
  /** File kinds: the file, one blob in the project's store. */
  file?: { blobKey: string; name: string; mime: string; bytes: number; /** P110: content hash (the same file is stored once). */ hash?: string };
  size?: number;
  bounds?: number[];
  clip?: string; length?: number; loop?: "once" | "repeat" | "pingpong"; stride?: number;
  /** Building blocks (character, location, rig). */
  block?: SceneAssetBlock;
  createdAt?: string;
  /** P110: what the model file holds (bounds, rig, clips), read once at import. */
  model?: ModelMeta;
  /** P110: a thumbnail (PNG blob) rendered once at import. */
  thumbKey?: string;
}
export type SceneLibraryStore = Record<string, ProjectSceneAsset>;

/** One asset as the browser and the agent see it, wherever it lives. */
export interface SceneAssetInfo {
  id: string; title: string; kind: SceneAssetKind; tags: string[]; style?: string;
  origin: "builtin" | "project";
  license: string; author?: string; source?: string; pack?: string;
  bytes: number;
  size?: number; bounds?: number[];
  clip?: string; length?: number; loop?: "once" | "repeat" | "pingpong"; stride?: number; tile?: number;
  /** Built-in: the URL path under the app; project: the blob key. */
  url?: string; blobKey?: string; mime?: string;
  block?: SceneAssetBlock;
  thumb?: number;
  /** P110: project models: the thumbnail blob and what the file holds. */
  thumbKey?: string; model?: ModelMeta; createdAt?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Where the built-in files are served from (Vite's public/). */
export const BUILTIN_ASSET_BASE = "assets/scene/";
export const BUILTIN_ASSETS: readonly BuiltinSceneAsset[] = BUILTIN_SCENE_ASSETS;
export const BUILTIN_PACKS = BUILTIN_ASSET_PACKS;
export const BUILTIN_THUMB_SHEET = BUILTIN_THUMBS;
/** The whole built-in set's size in bytes (the budget is about 20–30 MB). */
export const BUILTIN_BYTES = BUILTIN_SCENE_ASSETS.reduce((s, a) => s + a.bytes, 0);

const builtinById = new Map(BUILTIN_SCENE_ASSETS.map((a) => [a.id, a]));
export const builtinAsset = (id: unknown): BuiltinSceneAsset | undefined => (typeof id === "string" ? builtinById.get(id) : undefined);

const mimeOfPath = (p: string) => (/\.hdr$/i.test(p) ? "application/octet-stream" : /\.jpe?g$/i.test(p) ? "image/jpeg" : /\.png$/i.test(p) ? "image/png" : /\.webp$/i.test(p) ? "image/webp" : /\.vrm$/i.test(p) ? "model/gltf-binary" : "model/gltf-binary");

export function builtinInfo(a: BuiltinSceneAsset): SceneAssetInfo {
  const pack = BUILTIN_ASSET_PACKS[a.pack];
  return {
    id: a.id, title: a.title, kind: a.kind, tags: a.tags, ...(a.style ? { style: a.style } : {}), origin: "builtin",
    license: pack?.license ?? "CC0-1.0", author: a.author ?? pack?.author, source: a.source ?? pack?.source, pack: pack?.title ?? a.pack,
    bytes: a.bytes, ...(a.size ? { size: a.size } : {}), ...(a.bounds ? { bounds: a.bounds } : {}),
    ...(a.clip ? { clip: a.clip, length: a.length, loop: a.loop, ...(a.stride ? { stride: a.stride } : {}) } : {}), ...(a.tile ? { tile: a.tile } : {}),
    url: BUILTIN_ASSET_BASE + a.file, mime: mimeOfPath(a.file), ...(num(a.thumb) && a.thumb >= 0 ? { thumb: a.thumb } : {}),
  };
}
export function projectInfo(a: ProjectSceneAsset): SceneAssetInfo {
  return {
    id: a.id, title: a.title, kind: a.kind, tags: a.tags ?? [], ...(a.style ? { style: a.style } : {}), origin: "project",
    license: a.license, ...(a.author ? { author: a.author } : {}), ...(a.source ? { source: a.source } : {}), ...(a.pack ? { pack: a.pack } : {}),
    bytes: a.file?.bytes ?? 0, ...(a.size ? { size: a.size } : {}), ...(a.bounds ? { bounds: a.bounds } : {}),
    ...(a.clip ? { clip: a.clip, length: a.length, loop: a.loop, ...(a.stride ? { stride: a.stride } : {}) } : {}),
    ...(a.file ? { blobKey: a.file.blobKey, mime: a.file.mime } : {}), ...(a.block ? { block: a.block } : {}),
    ...(a.thumbKey ? { thumbKey: a.thumbKey } : {}), ...(a.model ? { model: a.model } : {}), ...(a.createdAt ? { createdAt: a.createdAt } : {}),
  };
}

/** A name for matching: lower case, no "the", single spaces. */
const norm = (s: string) => s.toLowerCase().trim().replace(/^the\s+/, "").replace(/[\s_-]+/g, " ");

/**
 * Find an asset by id (project library first, then the built-in set) or a building block / project asset by its
 * title ("Ana", "the tavern").
 */
export function findSceneAsset(ref: unknown, lib: SceneLibraryStore | undefined): SceneAssetInfo | undefined {
  if (typeof ref !== "string" || !ref.trim()) return undefined;
  const store = isObj(lib) ? lib : {};
  if (store[ref]) return projectInfo(store[ref]);
  const b = builtinById.get(ref);
  if (b) return builtinInfo(b);
  const n = norm(ref);
  const byTitle = Object.values(store).find((a) => norm(a.title) === n) ?? Object.values(store).find((a) => norm(a.id.replace(/^[a-z]+\//, "")) === n);
  if (byTitle) return projectInfo(byTitle);
  const bt = BUILTIN_SCENE_ASSETS.find((a) => norm(a.title) === n);
  return bt ? builtinInfo(bt) : undefined;
}

export interface AssetSearch {
  /** Words matched against title, id and tags. */
  query?: string;
  kind?: SceneAssetKind | SceneAssetKind[];
  tags?: string[];
  style?: string;
  /** "builtin", "project" or both (default). */
  source?: "builtin" | "project" | "all";
  limit?: number;
}
/** Compact search results (id, title, kind, tags, kB): what an agent needs to pick, nothing more. */
export interface AssetHit { id: string; title: string; kind: SceneAssetKind; tags: string[]; kb: number; from: "builtin" | "project"; size?: number }

export function allSceneAssets(lib: SceneLibraryStore | undefined, source: AssetSearch["source"] = "all"): SceneAssetInfo[] {
  const proj = source === "builtin" ? [] : Object.values(isObj(lib) ? lib : {}).map(projectInfo);
  const built = source === "project" ? [] : BUILTIN_SCENE_ASSETS.map(builtinInfo);
  return [...proj, ...built];
}

export function searchSceneAssets(lib: SceneLibraryStore | undefined, q: AssetSearch = {}): { hits: AssetHit[]; total: number } {
  const kinds = q.kind === undefined ? undefined : new Set(Array.isArray(q.kind) ? q.kind : [q.kind]);
  const words = (q.query ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !["a", "an", "the", "of", "and", "with"].includes(w));
  const tags = (q.tags ?? []).map((t) => t.toLowerCase());
  const scored: { a: SceneAssetInfo; s: number }[] = [];
  for (const a of allSceneAssets(lib, q.source)) {
    if (kinds && !kinds.has(a.kind)) continue;
    if (q.style && (a.style ?? "").toLowerCase() !== q.style.toLowerCase()) continue;
    const at = a.tags.map((t) => t.toLowerCase());
    if (tags.length && !tags.every((t) => at.includes(t))) continue;
    let s = 1;
    if (words.length) {
      const hay = `${a.title} ${a.id}`.toLowerCase();
      s = 0;
      for (const w of words) {
        const stem = w.replace(/(es|s)$/, "");
        if (at.includes(w) || at.includes(stem)) s += 3;
        else if (hay.includes(stem)) s += 2;
        else if (at.some((t) => t.includes(stem))) s += 1;
      }
      if (!s) continue;
    }
    scored.push({ a, s: s + (a.origin === "project" ? 0.5 : 0) });
  }
  scored.sort((x, y) => y.s - x.s);
  const limit = num(q.limit) ? Math.max(1, Math.min(200, Math.round(q.limit))) : 20;
  return {
    total: scored.length,
    hits: scored.slice(0, limit).map(({ a }) => ({ id: a.id, title: a.title, kind: a.kind, tags: a.tags.slice(0, 5), kb: Math.round(a.bytes / 1024), from: a.origin, ...(a.size ? { size: a.size } : {}) })),
  };
}

// ---------------------------------------------------------------- scene side: refs

/** The file name a scene uses for an asset ("my/ana" → "my-ana.glb"). */
export function assetFileName(info: Pick<SceneAssetInfo, "id" | "kind" | "url" | "mime">): string {
  const ext = info.url ? (/\.([a-z0-9]+)$/i.exec(info.url)?.[1] ?? "glb") : info.mime === "image/jpeg" ? "jpg" : info.mime === "image/png" ? "png" : info.mime === "image/webp" ? "webp" : info.kind === "hdri" ? "hdr" : "glb";
  const stem = info.id.replace(/[^A-Za-z0-9_.()-]+/g, "-").replace(/\.(glb|vrm|hdr|jpe?g|png|webp)$/i, "");
  return `${stem}.${ext}`;
}

/** A scene's asset refs (file name → id). */
export const sceneAssetRefs = (doc: Pick<SceneDoc, "assets">): Record<string, string> => (isObj(doc.assets) ? (doc.assets as Record<string, string>) : {});

/** The value `files`-checks see for a name that is an asset ref (never a data: URL). */
export const ASSET_REF_PREFIX = "asset:";
export const isAssetRefValue = (v: unknown): v is string => typeof v === "string" && v.startsWith(ASSET_REF_PREFIX);
/** The scene's files for checks: embedded files plus a marker for each asset ref (embedded files win). */
export function sceneFileTable(doc: Pick<SceneDoc, "files" | "assets">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [n, id] of Object.entries(sceneAssetRefs(doc))) if (typeof id === "string") out[n] = ASSET_REF_PREFIX + id;
  return { ...out, ...(isObj(doc.files) ? (doc.files as Record<string, string>) : {}) };
}
/** A built-in model's own size [x, y, z] from the catalog (before its file is loaded). */
export function assetRefBounds(v: string): Vec3 | undefined {
  const b = builtinAsset(v.slice(ASSET_REF_PREFIX.length))?.bounds;
  return b && b.length === 3 ? [b[0], b[1], b[2]] : undefined;
}

/** Problems with `assets` (called from validateScene). */
export function validateSceneAssets(raw: unknown, files: Record<string, unknown>, err: (path: string, m: string) => void, warn: (path: string, m: string) => void) {
  if (raw === undefined) return;
  if (!isObj(raw)) { err("assets", "\"assets\" must be an object of file name → asset id (e.g. { \"cottage.glb\": \"house-cottage\" })."); return; }
  for (const [n, id] of Object.entries(raw)) {
    const p = `assets.${n}`;
    if (!/^[A-Za-z0-9][A-Za-z0-9 _.()[\]-]*$/.test(n)) err(p, "File names use letters, digits, spaces, \"_\", \"-\", \".\" and brackets.");
    if (typeof id !== "string" || !id.trim()) { err(p, "must be an asset id (search_assets lists them)."); continue; }
    if (typeof files[n] === "string") warn(p, `"${n}" is also an embedded file; the embedded one is used.`);
    // Built-in ids are checked here; project ids ("my/…", "polyhaven/…") are checked when the scene is drawn.
    if (!id.includes("/") && !builtinById.has(id)) warn(p, `"${id}" is not in the built-in set${closest(id)}; the file is missing when drawn.`);
  }
}
function closest(id: string): string {
  const hit = closeAssetIds(id, undefined, 1)[0];
  return hit ? ` (did you mean "${hit}"?)` : "";
}
const editDistance = (a: string, b: string): number => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
};
/** Asset ids close to a mistyped one: word matches first, then small spelling differences (for error messages). */
export function closeAssetIds(ref: string, lib: SceneLibraryStore | undefined, limit = 6): string[] {
  const words = searchSceneAssets(lib, { query: ref, limit }).hits.map((h) => h.id);
  const q = ref.toLowerCase().trim();
  const near = allSceneAssets(lib).map((a) => {
    const parts = [a.id, ...a.id.split(/[-/]/), a.title.toLowerCase(), ...a.title.toLowerCase().split(/\s+/)].filter((x) => x.length > 2);
    return { id: a.id, d: Math.min(...parts.map((x) => editDistance(q, x))) };
  }).filter((x) => x.d <= Math.max(1, Math.floor(q.length / 3))).sort((x, y) => x.d - y.d).map((x) => x.id);
  return [...new Set([...words, ...near])].slice(0, limit);
}

/** Add an asset ref to a scene (an existing ref to the same asset is reused). Returns the file name. */
export function addAssetRef(doc: SceneDoc, info: SceneAssetInfo, name?: string): { doc: SceneDoc; file: string } {
  const refs = sceneAssetRefs(doc);
  const have = Object.entries(refs).find(([, id]) => id === info.id);
  if (have && !name) return { doc, file: have[0] };
  const files = isObj(doc.files) ? doc.files : {};
  let file = name ?? assetFileName(info);
  const stem = file.replace(/(\.[^.]+)?$/, ""), ext = /\.[^.]+$/.exec(file)?.[0] ?? "";
  for (let k = 2; (refs[file] !== undefined && refs[file] !== info.id) || files[file] !== undefined; k++) file = `${stem}-${k}${ext}`;
  if (refs[file] === info.id) return { doc, file };
  return { doc: { ...doc, assets: { ...refs, [file]: info.id } }, file };
}

/** Remove an asset ref (only when nothing in the scene names the file). */
export function removeAssetRef(doc: SceneDoc, file: string): { doc: SceneDoc } | { error: string } {
  const refs = sceneAssetRefs(doc);
  if (!(file in refs)) return { error: `No asset "${file}" in the scene.` };
  const usedBy = sceneFileUsers(doc, file);
  if (usedBy.length) return { error: `"${file}" is used by ${usedBy.join(", ")}; change those first.` };
  const { [file]: _x, ...rest } = refs; void _x;
  if (Object.keys(rest).length) return { doc: { ...doc, assets: rest } };
  const { assets: _a, ...d } = doc; void _a;
  return { doc: d as SceneDoc };
}

/** Which objects, clips or world fields name a file. */
export function sceneFileUsers(doc: SceneDoc, file: string): string[] {
  const q = JSON.stringify(file);
  const out = (Array.isArray(doc.objects) ? doc.objects : []).filter((o) => o.model === file || JSON.stringify(o).includes(q)).map((o) => o.id);
  for (const [k, a] of Object.entries(isObj(doc.animations) ? doc.animations : {})) if (a && (a as SceneAnimationEntry).file === file) out.push(`animations.${k}`);
  if (isObj(doc.world) && isObj(doc.world.environment) && doc.world.environment.file === file) out.push("world.environment");
  return out;
}

/** The clip name an animation asset gets in a scene's library: its id ("anim-walk"; "my/wave" → "wave"), so it never hides a built-in clip. */
export const clipNameOf = (info: Pick<SceneAssetInfo, "id">) => info.id.replace(/^[a-z]+\//, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^[^A-Za-z]+/, "clip-");

export interface PlaceOptions {
  /** The new object's id (default from the asset). */
  id?: string;
  name?: string;
  /** Where: [x, z] on the ground or [x, y, z]. */
  at?: [number, number] | Vec3;
  /** Degrees about y. */
  turn?: number;
  /** Largest side (default the asset's suggested size). */
  size?: number;
  /** A sky: also show it as the background (default true). */
  background?: boolean;
  /** An animation: the name in the scene's animation library (default from the asset). */
  clipName?: string;
  /** Building blocks: an id prefix for the objects (default none; ids that are taken get a number). */
  prefix?: string;
}

const freeId = (doc: SceneDoc, stem: string): string => {
  const ids = new Set((Array.isArray(doc.objects) ? doc.objects : []).map((o) => o.id));
  for (const c of isObj(doc.world) && Array.isArray(doc.world.cameras) ? doc.world.cameras : []) ids.add(c.id);
  ids.add("camera");
  const base = stem.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "asset";
  if (!ids.has(base)) return base;
  for (let n = 2; ; n++) if (!ids.has(`${base}${n}`)) return `${base}${n}`;
};
const atOf = (at: PlaceOptions["at"]): Vec3 | undefined => (Array.isArray(at) ? (at.length === 3 ? [at[0], at[1], at[2]] : [at[0], 0, at[1]]) as Vec3 : undefined);

/**
 * Use an asset in a scene: a model or character becomes an object (its file as an asset ref), an animation joins the
 * animation library, an HDRI becomes the environment (and background), a texture just gets a file name (use it as a
 * terrain layer's texture), and a building block is placed (see useSceneBlock). Returns what was added.
 */
export function placeSceneAsset(doc: SceneDoc, info: SceneAssetInfo, o: PlaceOptions = {}): { doc: SceneDoc; ids: string[]; file?: string; clip?: string; notes: string[] } | { error: string } {
  const notes: string[] = [];
  if (info.block) return useSceneBlock(doc, info, o);
  const r = addAssetRef(doc, info);
  let d = r.doc;
  switch (info.kind) {
    case "model": case "character": {
      const id = o.id ? o.id : freeId(d, info.id.replace(/^[a-z]+\//, ""));
      if ((Array.isArray(d.objects) ? d.objects : []).some((x) => x.id === id)) return { error: `The id "${id}" is taken.` };
      const size = num(o.size) && o.size > 0 ? o.size : info.size ?? 1.6;
      const obj: SceneObject = {
        id, model: r.file, size, position: atOf(o.at) ?? [0, 0, 0], ...(num(o.turn) && o.turn ? { rotation: [0, o.turn, 0] as Vec3 } : {}),
        ...(o.name ? { name: o.name } : { name: info.title }),
        // Scene Phase 9 (#364): a placed character acts (feet planted, eyes leading the head).
        ...(info.kind === "character" ? { character: { acting: true } } : { material: { type: "toon" as const, steps: 3 } }),
      };
      d = { ...d, objects: [...(Array.isArray(d.objects) ? d.objects : []), obj] };
      if (info.kind === "character") notes.push(`"${id}" is a rigged character: walkTo / sit / gesture work, and library clips (search_assets kind "animation") play on it.`);
      return { doc: d, ids: [id], file: r.file, notes };
    }
    case "animation": {
      const name = o.clipName ?? clipNameOf(info);
      const lib = isObj(d.animations) ? d.animations : {};
      const entry: SceneAnimationEntry = { file: r.file, ...(info.clip ? { clip: info.clip } : {}), ...(info.loop ? { loop: info.loop } : {}), ...(info.stride ? { stride: info.stride } : {}) };
      d = { ...d, animations: { ...lib, [name]: entry } };
      return { doc: d, ids: [], file: r.file, clip: name, notes: [`Clip "${name}" is in the animation library: use it as character idle / walk / run, or in play / gesture events.`] };
    }
    case "hdri": {
      const w = isObj(d.world) ? d.world : {};
      d = { ...d, world: { ...w, environment: { file: r.file, ...(o.background === false ? {} : { background: true }) } } };
      return { doc: d, ids: [], file: r.file, notes: ["The sky lights reflections (and shows as the background)."] };
    }
    default:
      return { doc: d, ids: [], file: r.file, notes: [`Use "${r.file}" as a terrain layer's "texture" (layers: [{ color, texture: "${r.file}", tile: ${info.tile ?? 4} }]).`] };
  }
}

/**
 * Place a building block: its objects (ids made free, positions moved by `at`, events and references renamed with
 * them), its asset refs, animation entries, cameras (a rig) and wind (a location, when the scene has none).
 */
export function useSceneBlock(doc: SceneDoc, info: SceneAssetInfo, o: PlaceOptions = {}): { doc: SceneDoc; ids: string[]; notes: string[] } | { error: string } {
  const b = info.block;
  if (!b) return { error: `"${info.id}" is not a building block.` };
  if (b.scene) return { error: `"${info.title}" is a scene template: start a scene from it with use_template.` };
  let d = doc;
  const notes: string[] = [];
  // Files: refs by name; a name taken by a different file gets a new name.
  const rename = new Map<string, string>();
  for (const [file, id] of Object.entries(b.assets ?? {})) {
    const refs = sceneAssetRefs(d);
    if (refs[file] === id) continue;
    const r = addAssetRef(d, { id, kind: "model", url: `x/${file}` } as SceneAssetInfo, refs[file] !== undefined || (isObj(d.files) && d.files[file] !== undefined) ? undefined : file);
    d = r.doc;
    if (r.file !== file) rename.set(file, r.file);
  }
  const reFile = <T>(v: T): T => (rename.size ? JSON.parse(JSON.stringify(v), (_k, x) => (typeof x === "string" && rename.has(x) ? rename.get(x) : x)) : v);
  if (b.animations) {
    const lib = isObj(d.animations) ? { ...d.animations } : {};
    for (const [k, a] of Object.entries(b.animations)) if (!lib[k]) lib[k] = reFile(a);
    d = { ...d, animations: lib };
  }
  // Ids: a character block takes the block's name as its id ("Ana" → "ana") unless given one.
  const ids = new Map<string, string>();
  const objs = b.objects ?? [];
  const shift = atOf(o.at);
  const out: SceneObject[] = [];
  const pre = o.prefix ? `${o.prefix}` : "";
  for (const x of objs) {
    const want = info.kind === "character" && objs.length === 1 ? (o.id ?? info.title) : `${pre}${x.id}`;
    const id = freeId({ ...d, objects: [...(Array.isArray(d.objects) ? d.objects : []), ...out] }, want);
    ids.set(x.id, id);
    out.push({ ...x, id });
  }
  for (const c of b.cameras ?? []) {
    const want = o.id ?? (pre ? `${pre}${c.id}` : c.id);
    ids.set(c.id, freeId({ ...d, objects: [...(Array.isArray(d.objects) ? d.objects : []), ...out, ...[...ids.values()].map((i) => ({ id: i }) as SceneObject)] }, want));
  }
  const reId = <T>(v: T): T => JSON.parse(JSON.stringify(v), (k, x) => (typeof x === "string" && ids.has(x) && (k === "obj" || k === "target" || k === "subject" || k === "focus" || k === "to" || k === "attach" || k === "seat" || k === "parent" || k === "id") ? ids.get(x) : x));
  const placed = out.map((x) => {
    const y = reFile(reId(x));
    if (shift) { const p = Array.isArray(y.position) ? y.position : [0, 0, 0]; y.position = [p[0] + shift[0], p[1] + shift[1], p[2] + shift[2]]; }
    if (info.kind === "character" && o.name) y.name = o.name;
    else if (info.kind === "character" && !y.name) y.name = info.title;
    return y;
  });
  d = { ...d, objects: [...(Array.isArray(d.objects) ? d.objects : []), ...placed] };
  if (b.cameras?.length) {
    const w = isObj(d.world) ? d.world : {};
    const cams = (b.cameras ?? []).map((c) => {
      const y = reId(c) as SceneCameraDef;
      y.id = ids.get(c.id)!;
      if (shift && Array.isArray(y.position)) y.position = [y.position[0] + shift[0], y.position[1] + shift[1], y.position[2] + shift[2]];
      if (shift && Array.isArray(y.lookAt)) y.lookAt = [y.lookAt[0] + shift[0], y.lookAt[1] + shift[1], y.lookAt[2] + shift[2]];
      return y;
    });
    d = { ...d, world: { ...w, cameras: [...(Array.isArray(w.cameras) ? w.cameras : []), ...cams] } };
    notes.push(`Camera ${cams.map((c) => `"${c.id}"`).join(", ")} added; cut to it with set_scene_shots.`);
  }
  if (b.events?.length) {
    const evs = b.events.map((e) => reId(e)).filter((e) => [...ids.values()].includes(e.obj));
    d = { ...d, events: [...(Array.isArray(d.events) ? d.events : []), ...evs] };
    const missing = new Set<string>();
    JSON.stringify(evs, (k, x) => { if ((k === "target" || k === "subject") && typeof x === "string" && !(Array.isArray(d.objects) ? d.objects : []).some((ob) => ob.id === x) && !ids.has(x)) missing.add(x); return x; });
    if (missing.size) notes.push(`The rig's moves aim at ${[...missing].join(", ")}, which this scene doesn't have; retarget them (or add objects with those ids).`);
  }
  if (b.wind && !(isObj(d.world) && d.world.wind)) d = { ...d, world: { ...(isObj(d.world) ? d.world : {}), wind: b.wind } };
  if (rename.size) notes.push(`Renamed files: ${[...rename].map(([a, c]) => `${a} → ${c}`).join(", ")}.`);
  return { doc: d, ids: [...ids.values()], notes };
}

// ---------------------------------------------------------------- saving building blocks

/** A slug for a project asset id ("The Tavern" → "my/tavern"). */
export function projectAssetId(lib: SceneLibraryStore | undefined, title: string, prefix = "my/"): string {
  const base = norm(title).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "asset";
  const have = isObj(lib) ? lib : {};
  if (!have[prefix + base]) return prefix + base;
  for (let n = 2; ; n++) if (!have[`${prefix}${base}-${n}`]) return `${prefix}${base}-${n}`;
}

export interface BlockFromScene {
  block: SceneAssetBlock;
  /** Embedded files the block uses: they must go to the project library first (`assets` already names them by the id given here). */
  embedded: { file: string; id: string; dataUrl: string; license?: string; author?: string; source?: string; title?: string }[];
}

/**
 * The building block for objects (a character: one object; a location: several) or a camera (a rig) of a scene. Files
 * the objects use stay asset refs; embedded files are listed to be imported into the project library (once) and are
 * referred to by the ids they will get. Positions are made relative to `origin` (default the objects' centre on the
 * ground; a character's own position).
 */
export function blockFromScene(doc: SceneDoc, kind: "character" | "location" | "rig", pick: { objects?: string[]; camera?: string }, lib: SceneLibraryStore | undefined, origin?: Vec3): BlockFromScene | { error: string } {
  const objs = Array.isArray(doc.objects) ? doc.objects : [];
  const refs = sceneAssetRefs(doc), files = isObj(doc.files) ? doc.files : {};
  const block: SceneAssetBlock = {};
  const embedded: BlockFromScene["embedded"] = [];
  const taken = { ...(isObj(lib) ? lib : {}) };
  const useFile = (file: string) => {
    if (block.assets?.[file]) return;
    if (refs[file]) { block.assets = { ...block.assets, [file]: refs[file] }; return; }
    const data = files[file];
    if (typeof data !== "string") return;
    const libEntry = isObj(doc.library) ? (doc.library as Record<string, { license?: string; author?: string; source?: string; title?: string }>)[file] : undefined;
    const id = projectAssetId(taken, file.replace(/\.[^.]+$/, ""));
    taken[id] = { id } as ProjectSceneAsset;
    embedded.push({ file, id, dataUrl: data, ...(libEntry ?? {}) });
    block.assets = { ...block.assets, [file]: id };
  };
  const scan = (v: unknown) => JSON.stringify(v, (_k, x) => { if (typeof x === "string" && (refs[x] !== undefined || files[x] !== undefined)) useFile(x); return x; });
  if (kind === "rig") {
    const camId = pick.camera ?? "camera";
    const w = isObj(doc.world) ? doc.world : {};
    let cam: SceneCameraDef | undefined = (Array.isArray(w.cameras) ? w.cameras : []).find((c) => c.id === camId);
    if (!cam && camId === "camera") { const c = isObj(w.camera) ? w.camera : {}; cam = { id: "camera", ...(c as Omit<SceneCameraDef, "id">) }; }
    if (!cam) return { error: `No camera "${camId}".` };
    block.cameras = [structuredClone(cam)];
    block.events = (Array.isArray(doc.events) ? doc.events : []).filter((e) => e.obj === camId).map((e) => structuredClone(e));
    if (!block.events.length) delete block.events;
    return { block, embedded };
  }
  const want = pick.objects ?? [];
  if (!want.length) return { error: kind === "character" ? "Give the character's object id." : "Give the ids of the objects in the location." };
  const chosen = want.map((id) => objs.find((x) => x.id === id));
  const missing = want.filter((_, i) => !chosen[i]);
  if (missing.length) return { error: `No object ${missing.map((m) => `"${m}"`).join(", ")}.` };
  if (kind === "character" && (chosen.length !== 1 || !isObj(chosen[0]!.character))) return { error: "A character block is one object with \"character\" (the mannequin, a VRM or a rigged GLB)." };
  const list = chosen as SceneObject[];
  const o: Vec3 = origin ?? (kind === "character" ? (list[0].position ?? [0, 0, 0]) : (() => {
    const ps = list.map((x) => x.position ?? [0, 0, 0]);
    return [ps.reduce((s, p) => s + p[0], 0) / ps.length, 0, ps.reduce((s, p) => s + p[2], 0) / ps.length] as Vec3;
  })());
  block.objects = list.map((x) => {
    const y = structuredClone(x);
    const p = y.position ?? [0, 0, 0];
    y.position = [+(p[0] - o[0]).toFixed(4), +(p[1] - o[1]).toFixed(4), +(p[2] - o[2]).toFixed(4)];
    scan(y);
    return y;
  });
  // Clips the objects play (character idle / walk / run, play / gesture events) come along.
  const lib0 = isObj(doc.animations) ? doc.animations : {};
  const names = new Set<string>();
  for (const x of list) {
    const c = isObj(x.character) ? x.character : {};
    for (const k of ["idle", "walk", "run"] as const) if (typeof c[k] === "string") names.add(c[k] as string);
  }
  for (const e of Array.isArray(doc.events) ? doc.events : []) if (want.includes(e.obj) && isObj(e.args) && typeof e.args.clip === "string") names.add(e.args.clip);
  for (const n of names) if (lib0[n]) { block.animations = { ...block.animations, [n]: structuredClone(lib0[n]) }; scan(lib0[n]); }
  if (kind === "location" && isObj(doc.world) && isObj(doc.world.wind)) block.wind = structuredClone(doc.world.wind);
  return { block, embedded };
}

// ---------------------------------------------------------------- project side

/** Add or replace a project library entry (pure; a command wraps it). */
export function setProjectSceneAsset<P extends { sceneLibrary?: SceneLibraryStore }>(p: P, a: ProjectSceneAsset): P {
  return { ...p, sceneLibrary: { ...(p.sceneLibrary ?? {}), [a.id]: a } };
}
export function removeProjectSceneAsset<P extends { sceneLibrary?: SceneLibraryStore }>(p: P, id: string): P {
  if (!p.sceneLibrary?.[id]) return p;
  const { [id]: _x, ...rest } = p.sceneLibrary; void _x;
  if (Object.keys(rest).length) return { ...p, sceneLibrary: rest };
  const { sceneLibrary: _s, ...q } = p; void _s;
  return q as P;
}
/** Every blob the project library keeps (blob GC and project export follow them). */
export const sceneLibraryBlobKeys = (p: { sceneLibrary?: SceneLibraryStore }): string[] => Object.values(p.sceneLibrary ?? {}).flatMap((a) => [...(a.file?.blobKey ? [a.file.blobKey] : []), ...(a.thumbKey ? [a.thumbKey] : [])]);
export const sceneLibraryEntries = (p: { sceneLibrary?: SceneLibraryStore }): ProjectSceneAsset[] => Object.values(p.sceneLibrary ?? {});

/** Problems with a project library entry (import and agent input). */
export function projectAssetProblem(a: Partial<ProjectSceneAsset>): string | undefined {
  if (typeof a.id !== "string" || !/^[a-z]+\/[a-z0-9][a-z0-9_.-]*$/.test(a.id)) return "The id must look like \"my/name\" (lower-case letters, digits, \"-\", \"_\", \".\").";
  if (typeof a.title !== "string" || !a.title.trim()) return "Give a title.";
  if (!(SCENE_ASSET_KINDS as readonly string[]).includes(a.kind as string)) return `"kind" must be one of ${SCENE_ASSET_KINDS.join(", ")}.`;
  if (typeof a.license !== "string" || !a.license.trim()) return "Give the licence (e.g. \"CC0-1.0\"); credit (author, source) is recorded with it.";
  if (FILE_ASSET_KINDS.includes(a.kind as SceneAssetKind) && !a.file) return "A file asset needs its file.";
  if (!FILE_ASSET_KINDS.includes(a.kind as SceneAssetKind) && !a.block) return "A building block needs its objects or camera.";
  return undefined;
}

// ---------------------------------------------------------------- drawing

/** What a scene needs loaded: each asset ref without an embedded file, found in the library or the built-in set. */
export function sceneAssetNeeds(doc: Pick<SceneDoc, "files" | "assets">, lib: SceneLibraryStore | undefined): { file: string; id: string; info?: SceneAssetInfo }[] {
  const files = isObj(doc.files) ? doc.files : {};
  return Object.entries(sceneAssetRefs(doc)).filter(([n]) => typeof files[n] !== "string").map(([file, id]) => {
    const info = findSceneAsset(id, lib);
    return { file, id, ...(info && !info.block ? { info } : {}) };
  });
}
/** The scene with its asset files filled in (data: URLs by file name); refs stay, so it is never saved this way. */
export function withSceneAssetFiles<T extends SceneDoc>(doc: T, files: Record<string, string>): T {
  if (!Object.keys(files).length) return doc;
  return { ...doc, files: { ...files, ...(isObj(doc.files) ? doc.files : {}) } };
}

/** Credits for the assets a scene refers to (one line each). */
export function sceneAssetCredits(doc: Pick<SceneDoc, "assets">, lib: SceneLibraryStore | undefined): string[] {
  const out: string[] = [];
  for (const [file, id] of Object.entries(sceneAssetRefs(doc))) {
    const a = findSceneAsset(id, lib);
    if (!a) continue;
    out.push(`${a.title}${a.author ? ` by ${a.author}` : ""}${a.pack && a.pack !== a.author ? ` (${a.pack})` : ""} — ${a.license}${a.source ? `, ${a.source}` : ""} [${file}]`);
  }
  return out;
}
