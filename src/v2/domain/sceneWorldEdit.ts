/**
 * Scene Phase 5 (#354): world-building edits shared by the scene editor, the agent tools and stage_scene — pure.
 *
 * - `addLibraryAsset` / `addLibraryFile`: a starter-pack model or an imported file into the scene's `files` with its
 *   `library` entry (licence and credit).
 * - `addWorldPiece`: a recipe (terrain, forest, grass, flowers, bushes, rocks, stream, pond, fireflies, dust, rain,
 *   snow, embers) becomes world-piece objects with sensible defaults for a stage, merged with the caller's own fields.
 * - `setSceneWind`: world.wind.
 */
import type { SceneDoc, SceneObject, Vec3 } from "./scene";
import { freeObjectId } from "./sceneEdit";
import { starterAsset, starterAssetDataUrl, starterFileName, starterLibraryEntry, STARTER_ASSETS } from "./sceneStarterPack";
import { addAssetRef, findSceneAsset, sceneFileTable, type SceneLibraryStore } from "./sceneAssets";
import { CC0_SOURCES, PARTICLE_PRESETS, type SceneLibraryEntry, type SceneWind, type SceneWorldKind } from "./sceneWorld";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const objectsOf = (doc: SceneDoc) => (Array.isArray(doc.objects) ? doc.objects : []);

/** A starter-pack model (by id) into the scene's files with its library entry; an existing file is reused. */
export function addLibraryAsset(doc: SceneDoc, id: string): { doc: SceneDoc; file: string } | { error: string } {
  const a = starterAsset(id);
  if (!a) return { error: `No starter asset "${id}". Starter pack: ${STARTER_ASSETS.map((x) => x.id).join(", ")}.` };
  const file = starterFileName(a.id);
  const files = isObj(doc.files) ? doc.files : {};
  const lib = isObj(doc.library) ? doc.library : {};
  if (typeof files[file] === "string" && lib[file]) return { doc, file };
  return { doc: { ...doc, files: { ...files, [file]: starterAssetDataUrl(a.id)! }, library: { ...lib, [file]: starterLibraryEntry(a) } }, file };
}

/** An imported file (GLB model, texture, HDRI) with where it came from. */
export function addLibraryFile(doc: SceneDoc, name: string, dataUrl: string, entry: SceneLibraryEntry): { doc: SceneDoc; file: string } | { error: string } {
  if (!/^[A-Za-z0-9][A-Za-z0-9 _.()[\]-]*$/.test(name)) return { error: "File names use letters, digits, spaces, \"_\", \"-\", \".\" and brackets." };
  if (!/^data:/.test(dataUrl)) return { error: "The file must be a data: URL." };
  if (!isObj(entry) || typeof entry.license !== "string" || !entry.license.trim()) return { error: "Give the licence (e.g. \"CC0-1.0\"); credit (author, source) is recorded with it." };
  const clean = Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined && v !== "")) as unknown as SceneLibraryEntry;
  return { doc: { ...doc, files: { ...(isObj(doc.files) ? doc.files : {}), [name]: dataUrl }, library: { ...(isObj(doc.library) ? doc.library : {}), [name]: clean } }, file: name };
}

/** Remove a file's library entry (and the file, when no object uses it). */
export function removeLibraryFile(doc: SceneDoc, name: string): SceneDoc {
  const used = objectsOf(doc).some((o) => o.model === name) || JSON.stringify(doc.objects).includes(JSON.stringify(name)) || (isObj(doc.world) && isObj(doc.world.environment) && doc.world.environment.file === name);
  const { [name]: _l, ...lib } = isObj(doc.library) ? doc.library : {}; void _l;
  let out: SceneDoc = { ...doc, library: lib };
  if (!Object.keys(lib).length) { const { library: _x, ...rest } = out; void _x; out = rest as SceneDoc; }
  if (!used && isObj(doc.files)) { const { [name]: _f, ...files } = doc.files; void _f; out = Object.keys(files).length ? { ...out, files } : (({ files: _g, ...rest }) => (void _g, rest as SceneDoc))(out); }
  return out;
}

/** The asset browser: the starter pack, the scene's library and the CC0 sources. */
export function sceneLibrary(doc: SceneDoc) {
  const files = isObj(doc.files) ? doc.files : {};
  return {
    starter: STARTER_ASSETS.map((a) => ({ id: a.id, title: a.title, kind: a.kind, tags: a.tags, license: "CC0-1.0", inScene: typeof files[starterFileName(a.id)] === "string" })),
    scene: Object.entries(isObj(doc.library) ? doc.library : {}).map(([file, e]) => ({ file, ...e, usedBy: objectsOf(doc).filter((o) => o.model === file || JSON.stringify(o).includes(JSON.stringify(file))).map((o) => o.id) })),
    sources: CC0_SOURCES,
  };
}

export const WORLD_RECIPES = ["terrain", "forest", "trees", "grass", "flowers", "bushes", "rocks", "reeds", "stream", "pond", "fireflies", "dust", "rain", "snow", "embers"] as const;
export type WorldRecipe = (typeof WORLD_RECIPES)[number];
const RECIPE_ALIASES: Record<string, WorldRecipe> = { hills: "terrain", ground: "terrain", land: "terrain", woods: "forest", pines: "forest", tree: "trees", meadow: "grass", lawn: "grass", flower: "flowers", bush: "bushes", shrubs: "bushes", rock: "rocks", stones: "rocks", river: "stream", brook: "stream", creek: "stream", lake: "pond", firefly: "fireflies", motes: "dust", "dust-motes": "dust", sparks: "embers", ember: "embers" };
export const worldRecipe = (k: unknown): WorldRecipe | undefined => {
  if (typeof k !== "string") return undefined;
  const n = k.toLowerCase().trim().replace(/[\s_]+/g, "-");
  return (WORLD_RECIPES as readonly string[]).includes(n) ? n as WorldRecipe : RECIPE_ALIASES[n];
};
export const recipeKind = (r: WorldRecipe): SceneWorldKind => r === "terrain" ? "terrain" : r === "stream" || r === "pond" ? "water" : (PARTICLE_PRESETS as readonly string[]).includes(r) ? "particles" : "scatter";

export interface WorldPieceOptions {
  id?: string; name?: string;
  /** Where: [x, z] or [x, y, z] (default the stage's centre, or a sensible spot for the recipe). */
  at?: [number, number] | Vec3;
  /** The stage it surrounds (stage_scene's width and depth; default 12 × 8). */
  stage?: { width?: number; depth?: number };
  /** Scatter: a file in the scene, an asset id (Scene Phase 6: built-in set or project library) or a starter asset id to copy (default the recipe's starter asset). */
  asset?: string;
  /** Scene Phase 6: the project library, for project asset ids. */
  lib?: SceneLibraryStore;
  seed?: number;
  /** Fields merged over the recipe's (terrain / scatter / water / particles fields). */
  spec?: Record<string, unknown>;
  /** Other object fields (material, opacity, …). */
  props?: Partial<SceneObject>;
}

const TOON = { type: "toon" as const, steps: 3 };

/** A world piece from a recipe. Returns the new object id(s). */
export function addWorldPiece(doc: SceneDoc, kind: string, o: WorldPieceOptions = {}): { doc: SceneDoc; ids: string[]; notes: string[] } | { error: string } {
  const r = worldRecipe(kind);
  if (!r) return { error: `Unknown world piece "${kind}". Pieces: ${WORLD_RECIPES.join(", ")}.` };
  const W = num(o.stage?.width) && o.stage!.width! > 2 ? o.stage!.width! : 12, D = num(o.stage?.depth) && o.stage!.depth! > 2 ? o.stage!.depth! : 8;
  const seed = num(o.seed) ? o.seed : objectsOf(doc).length + 1;
  const at = Array.isArray(o.at) ? (o.at.length === 3 ? [o.at[0], o.at[1], o.at[2]] : [o.at[0], 0, o.at[1]]) as Vec3 : undefined;
  const pos = (d: Vec3): Vec3 => at ?? d;
  let d = doc;
  const notes: string[] = [];
  const spec = isObj(o.spec) ? o.spec : {};
  const kindOf = recipeKind(r);
  const id = o.id ?? freeObjectId(d, r === "trees" ? "tree" : r);
  if (objectsOf(d).some((x) => x.id === id)) return { error: `The id "${id}" is taken.` };
  // The model a scatter copies: the given asset (starter id or a file in the scene) or the recipe's default.
  const DEFAULT_ASSET: Partial<Record<WorldRecipe, string>> = { forest: "pine", trees: "oak", grass: "grass", flowers: "flowers", bushes: "bush", rocks: "rock", reeds: "reeds" };
  let model: string | undefined;
  if (kindOf === "scatter") {
    const want = o.asset ?? DEFAULT_ASSET[r]!;
    // A starter-pack id keeps its Phase 5 meaning; other ids are built-in or project assets.
    const lib = o.asset && !starterAsset(want) ? findSceneAsset(want, o.lib) : undefined;
    if (typeof sceneFileTable(d)[want] === "string") model = want;
    else if (lib && (lib.kind === "model") && !lib.block) {
      const r = addAssetRef(d, lib); d = r.doc; model = r.file;
      notes.push(`Uses ${lib.title} (${lib.origin === "builtin" ? `built-in, ${lib.license}` : "project library"}) as ${model}.`);
    } else {
      const a = addLibraryAsset(d, want);
      if ("error" in a) return { error: `"asset": no file "${want}" in the scene and ${a.error}` };
      d = a.doc; model = a.file;
      notes.push(`Added ${model} (starter pack, CC0) to the scene's library.`);
    }
  }
  let obj: SceneObject;
  const keep = (x: SceneObject) => ({ ...x, ...(o.name ? { name: o.name } : {}), ...(o.props ?? {}) });
  switch (r) {
    case "terrain":
      obj = { id, position: pos([0, 0, 0]), material: TOON, terrain: {
        size: [Math.max(60, W * 5), Math.max(60, D * 7)], resolution: 96, height: 1.6, rim: 7, noise: { scale: 9, seed },
        flat: [{ at: [0, 0], size: [W + 2, D + 1], height: 0, blend: 4 }],
        layers: [{ color: "#6a9446" }, { color: "#4f7a36", slope: [8, 30] }, { color: "#8c8478", slope: [28, 90] }, { color: "#93b05a", height: [3, 99] }],
        ...spec,
      } };
      break;
    case "forest": case "trees": {
      const forest = r === "forest";
      obj = { id, model, size: forest ? 4.6 : 4.2, position: pos([0, 0, 0]), material: TOON, scatter: {
        count: forest ? 90 : 18, area: forest ? [W * 4, D * 5] : [W * 1.6, D * 1.6], seed, spacing: forest ? 2.6 : 3, scale: [0.75, 1.35], vary: 0.2, wind: 0.35,
        margin: 0.6, lod: { distance: 140 },
        ...spec,
      } };
      break;
    }
    case "grass": case "flowers": case "reeds":
      obj = { id, model, size: r === "reeds" ? 1.1 : r === "grass" ? 0.45 : 0.5, position: pos([0, 0, 0]), material: TOON, scatter: {
        count: r === "grass" ? 4000 : r === "flowers" ? 300 : 120, area: r === "reeds" ? [W * 1.5, 3] : [W * 2.4, D * 2.6], seed, scale: [0.75, 1.4], vary: 0.25, wind: r === "reeds" ? 0.8 : 1.2, margin: 0.15, lod: { distance: 45 },
        ...spec,
      } };
      break;
    case "bushes": case "rocks":
      obj = { id, model, size: r === "bushes" ? 1.2 : 1, position: pos([0, 0, 0]), material: TOON, scatter: {
        count: r === "bushes" ? 30 : 24, area: [W * 2.4, D * 2.6], seed, spacing: 1.2, scale: r === "rocks" ? [0.4, 1.3] : [0.7, 1.3], tilt: r === "rocks" ? 12 : 0, vary: 0.15, wind: r === "bushes" ? 0.25 : 0, margin: 0.4,
        ...spec,
      } };
      break;
    case "stream":
      obj = { id, position: pos([0, 0.04, D * 0.55]), water: { path: [[-W * 2, 0.6], [-W * 0.6, -0.4], [W * 0.5, 0.5], [W * 2, -0.3]], width: 1.8, ...spec } };
      break;
    case "pond":
      obj = { id, position: pos([W * 0.45, 0.04, D * 0.4]), water: { size: [5, 3.2], round: true, speed: 0.3, ...spec } };
      break;
    default: {
      const area: [number, number, number] = r === "fireflies" ? [W * 1.1, 2.4, D] : r === "embers" ? [2, 3, 2] : r === "dust" ? [W, 4, D] : [W * 2.5, 10, D * 2.5];
      obj = { id, position: pos([0, r === "fireflies" ? 0.3 : 0, 0]), particles: { preset: r as (typeof PARTICLE_PRESETS)[number], area, seed, ...spec } };
    }
  }
  // Exclude areas are in world space: keep the forest clearing on the stage even when the piece is moved…
  // …and out of the camera's side of it (the default cameras look at the stage from +z).
  if (obj.scatter && (r === "forest" || r === "trees") && !spec.exclude) obj.scatter.exclude = [{ at: [0, D * 0.5], size: [W * 1.6, D * 2.4] }];
  obj = keep(obj);
  d = { ...d, objects: [...objectsOf(d), obj] };
  return { doc: d, ids: [id], notes };
}

/** world.wind (null removes it). */
export function setSceneWind(doc: SceneDoc, wind: SceneWind | null): SceneDoc {
  const w = isObj(doc.world) ? { ...doc.world } : {};
  if (wind === null) delete (w as Record<string, unknown>).wind;
  else (w as Record<string, unknown>).wind = Object.fromEntries(Object.entries({ ...(isObj(w.wind) ? w.wind : {}), ...wind }).filter(([, v]) => v !== undefined));
  return { ...doc, world: w };
}
