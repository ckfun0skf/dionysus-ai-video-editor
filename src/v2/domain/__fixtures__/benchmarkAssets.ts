/**
 * Scene Phase 6 (#361) acceptance: the benchmark shot (epic #349) rebuilt from the built-in CC0 set — the Phase 5
 * world with real assets: Kenney houses (assembled from the Fantasy Town Kit) and a tavern for the village, a Kenney
 * lantern post and bench, Fantasy Town pines and Kenney Nature Kit oaks, grass and flowers in the scatters, Quaternius rigged
 * characters (a villager woman as the hero, a bearded villager on the bench) walking and idling with library clips
 * from the Universal Animation Library, and a Poly Haven dusk sky for reflections. The scene refers to every file by
 * id (`assets`): no file is embedded.
 *
 * Then the reuse half: the hero is saved as the character "Ana" and the street as the location "the village" in a
 * project library, and a second scene is made from them by name (useSceneBlock) — again without copying a file.
 * These are the calls an agent makes (use_asset, set_scene_object, save_asset, use_asset by name); the test runs them
 * on the pure functions the tools use.
 */
import type { SceneDoc, SceneObject, Vec3 } from "../scene";
import { addAssetRef, blockFromScene, findSceneAsset, placeSceneAsset, useSceneBlock, type ProjectSceneAsset, type SceneLibraryStore } from "../sceneAssets";
import { emptyScene } from "../sceneStage";
import { buildBenchmarkWorld } from "./benchmarkWorld";

const must = <T,>(r: T | { error: string }): T => { if (r && typeof r === "object" && "error" in r) throw new Error((r as { error: string }).error); return r as T; };
const asset = (id: string, lib?: SceneLibraryStore) => { const a = findSceneAsset(id, lib); if (!a) throw new Error(`no asset ${id}`); return a; };

/** Swap an object's look for a library model (use_asset's ref, then set_scene_object model / size / position). */
function swapModel(d: SceneDoc, id: string, assetId: string, patch: Partial<SceneObject>): SceneDoc {
  const r = addAssetRef(d, asset(assetId));
  return {
    ...r.doc,
    objects: r.doc.objects.map((o) => {
      if (o.id !== id) return o;
      const { shape: _s, color: _c, ...rest } = o; void _s; void _c;
      return { ...rest, model: r.file, ...patch } as SceneObject;
    }),
  };
}

export function buildBenchmarkAssets(): { before: SceneDoc; after: SceneDoc; library: SceneLibraryStore; reuse: SceneDoc } {
  const before = buildBenchmarkWorld().after;
  let d: SceneDoc = before;
  // The village: real-scale Kenney houses (1 kit cell = 3 m), set further back so their fronts clear the street, the
  // bench and the lantern.
  d = swapModel(d, "house", "house-timber", { size: 7.9, position: [1.2, 0, -5.2] });
  d = swapModel(d, "house2", "house-cottage", { size: 6.6, position: [-6.2, 0, -5.6], rotation: [0, 10, 0] });
  d = must(placeSceneAsset(d, asset("tavern"), { id: "tavern", at: [12.8, -6.6], turn: -18 })).doc;
  d = must(placeSceneAsset(d, asset("house-tall"), { id: "house3", at: [-12.5, -6.2], turn: 14 })).doc;
  d = swapModel(d, "tree", "oak-tree", { size: 5.2, position: [5.4, 0, -2.6] });
  d = swapModel(d, "tree2", "tree-tall-round", { size: 6.2, position: [-10.2, 0, -0.9] });
  // The lamp keeps its glowing bulb and light; its pole becomes the Kenney lantern post. The bench is a real bench.
  d = swapModel(d, "lantern", "lantern-post", { size: 2.2, position: [3.1, 0, -1.4], material: { type: "toon", steps: 3 } });
  d = { ...d, objects: d.objects.map((o) => (o.id === "lantern-light" ? { ...o, position: [3.1, 2.29, -1.4] as Vec3, size: 0.07 } : o)) };
  d = swapModel(d, "bench", "bench", { size: 1.6, position: [-2.4, 0, -1.5] });
  // The scatters copy Kenney models instead of the starter pack's: Fantasy Town Kit pines, Nature Kit grass and flowers.
  const scat: Record<string, [string, number]> = { forest: ["tree-pine-town", 6.5], grass: ["grass-tall", 0.5], flowers: ["flowers-red", 0.45] };
  for (const [id, [a, size]] of Object.entries(scat)) d = swapModel(d, id, a, { size });
  // The wide camera stepped back into the forest's ring: keep the trees out of its way (the checks skip world pieces).
  d = { ...d, objects: d.objects.map((o) => (o.id === "forest" && o.scatter ? { ...o, scatter: { ...o.scatter, exclude: [...(o.scatter.exclude ?? []), { at: [0.5, 17], size: [16, 14] }] } } : o)) };
  // The characters: the hero is a Quaternius villager woman, the elder a bearded villager; both idle and walk with
  // Universal Animation Library clips (the built-in wave and sit still work: every clip is retargeted).
  for (const clip of ["anim-idle", "anim-walk", "anim-sit"]) d = must(placeSceneAsset(d, asset(clip))).doc;
  d = swapModel(d, "hero", "character-woman", { size: 1.68, name: "Ana", character: { idle: "anim-idle", walk: "anim-walk" } });
  d = swapModel(d, "elder", "character-man", { size: 1.78, name: "Elder", character: { idle: "anim-sit" } });
  // The real-scale village is larger than the Phase 4 set pieces: the wide camera steps back and up to hold it.
  d = { ...d, world: { ...d.world, camera: { ...d.world?.camera, position: [0.5, 3.6, 16.5], lookAt: [0.3, 2.3, -3], fov: 42 } } };
  // review_scene in Chrome: the darker Kenney colours made the wide and orbit frames too dark at dusk (mean 38 / 255).
  // The fix an agent makes: a brighter dusk fill light and exposure (the mood's events from 3 s), and a little more
  // exposure from the start.
  d = {
    ...d,
    world: { ...d.world, post: { ...d.world?.post, exposure: 0.72 } },
    events: (d.events ?? []).map((e) => (e.at === 3 && e.obj === "fill" && e.call === "intensity" ? { ...e, args: { value: 0.95 } } : e.at === 3 && e.obj === "post" && e.call === "exposure" ? { ...e, args: { value: 0.98 } } : e)),
  };
  // A dusk sky lights reflections (the procedural sky stays the background).
  d = must(placeSceneAsset(d, asset("sky-dusk"), { background: false })).doc;
  // The starter files the swaps replaced are no longer used.
  const used = JSON.stringify(d.objects) + JSON.stringify(d.animations ?? {});
  const files = Object.fromEntries(Object.entries(d.files ?? {}).filter(([n]) => used.includes(JSON.stringify(n))));
  const library = Object.fromEntries(Object.entries(d.library ?? {}).filter(([n]) => files[n] !== undefined));
  const { files: _f, library: _l, ...rest } = d; void _f; void _l;
  d = { ...rest, ...(Object.keys(files).length ? { files } : {}), ...(Object.keys(library).length ? { library } : {}), name: "Benchmark shot (Phase 6: built-in assets)" } as SceneDoc;

  // Reuse: save "Ana" and "the village" (save_asset), then a second scene uses them by name (use_asset).
  const lib: SceneLibraryStore = {};
  const ana = must(blockFromScene(d, "character", { objects: ["hero"] }, lib));
  lib["my/ana"] = { id: "my/ana", title: "Ana", kind: "character", license: "project building block", block: ana.block } satisfies ProjectSceneAsset;
  const villageIds = ["street", "house", "house2", "house3", "tavern", "lantern", "lantern-light", "tree", "tree2", "bench", "terrain", "forest", "grass", "flowers", "stream"];
  const village = must(blockFromScene(d, "location", { objects: villageIds }, lib, [0, 0, 0]));
  lib["my/village"] = { id: "my/village", title: "the village", kind: "location", license: "project building block", block: village.block } satisfies ProjectSceneAsset;
  let reuse: SceneDoc = { ...emptyScene(), name: "Second scene (reuses Ana and the village)", durationSec: 6, world: d.world };
  reuse = { ...reuse, objects: [] };
  reuse = must(useSceneBlock(reuse, asset("the village", lib), {})).doc;
  reuse = must(useSceneBlock(reuse, asset("Ana", lib), { at: [-1, 1.2] })).doc;
  reuse = addAssetRef(reuse, asset("sky-dusk")).doc;
  // Its own light: brighter fill and exposure than the dusk the shot ends in (review_scene found it too dark, mean 34).
  const lights = (reuse.world?.lights ?? []).map((l) => (l.id === "fill" ? { ...l, intensity: 1.8 } : l));
  reuse = { ...reuse, events: [{ at: 0.5, obj: "ana", call: "walkTo", args: { path: [[2.5, 0, 0.9]] } }], world: { ...reuse.world!, lights, post: { ...reuse.world?.post, exposure: 1 }, camera: { position: [-3.5, 1.7, 6.5], lookAt: [0.5, 1.4, -1.5], fov: 42 }, cameras: undefined }, shots: undefined };
  return { before, after: d, library: lib, reuse };
}
