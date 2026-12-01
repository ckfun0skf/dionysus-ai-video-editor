/**
 * Scene Phase 5 (#354) acceptance: the benchmark shot (epic #349) with its world built — the Phase 4 scene (staged from
 * the brief, reviewed and corrected) with the village and forest from library assets: the houses and trees become
 * starter-pack models (cottage, oak), rolling terrain replaces the ground plane, a pine forest and swaying grass and
 * flowers are scattered around the street, a stream runs in front of it and fireflies fade in at dusk. These are the
 * calls an agent makes (set_scene_library, set_scene_object, build_world, add_scene_event); the test runs them on the
 * pure functions the tools use.
 */
import type { SceneDoc, SceneObject } from "../scene";
import { addLibraryAsset, addWorldPiece, setSceneWind } from "../sceneWorldEdit";
import { buildBenchmarkFromBrief } from "./benchmarkBrief";

const must = <T,>(r: T | { error: string }): T => { if (r && typeof r === "object" && "error" in r) throw new Error((r as { error: string }).error); return r as T; };

export function buildBenchmarkWorld(): { before: SceneDoc; after: SceneDoc } {
  const before = buildBenchmarkFromBrief().fixed;
  let d: SceneDoc = before;
  // Library models for the village: cottages for the two houses (their doors and windows are part of the model), oaks
  // for the two trees.
  d = must(addLibraryAsset(d, "cottage")).doc;
  d = must(addLibraryAsset(d, "oak")).doc;
  const drop = new Set(["ground", "house-roof", "house2-roof", "door", "glass", "tree-crown", "tree2-crown"]);
  const swap: Record<string, Partial<SceneObject>> = {
    house: { model: "cottage.glb", size: 3.9, position: [1, 0, -3] },
    house2: { model: "cottage.glb", size: 3.6, position: [-4.5, 0, -3.5], rotation: [0, 12, 0] },
    tree: { model: "oak.glb", size: 4.2, position: [5, 0, -2.5] },
    tree2: { model: "oak.glb", size: 3.8, position: [-7.5, 0, -1.8] },
  };
  d = {
    ...d,
    objects: d.objects.filter((o) => !drop.has(o.id)).map((o) => {
      const s = swap[o.id];
      // The cottage's eaves reach further than the old box house: the lantern steps out a little.
      if ((o.id === "lantern" || o.id === "lantern-light") && o.position) return { ...o, position: [o.position[0] + 0.3, o.position[1], o.position[2] + 0.1] };
      if (!s) return o;
      const { shape: _s, color: _c, ...rest } = o; void _s; void _c;
      return { ...rest, ...s } as SceneObject;
    }),
  };
  // The world (build_world): terrain on the stage's size, a pine forest behind, grass and flowers, a stream in front
  // of the street, fireflies that fade in as the light goes.
  const stage = { width: 14, depth: 8 };
  for (const [kind, o] of [
    ["terrain", { spec: { noise: { scale: 9, seed: 4 } } }],
    ["forest", { seed: 7 }],
    ["grass", { seed: 3, spec: { count: 5000 } }],
    ["flowers", { seed: 5 }],
    ["stream", { at: [0, 0.04, 3.3], spec: { width: 1.4 } }],
    ["fireflies", { props: { opacity: 0 }, at: [0, 0.3, 0.5] }],
  ] as const) d = must(addWorldPiece(d, kind, { stage, ...(o as object) })).doc;
  d = setSceneWind(d, { strength: 1.2, speed: 1, direction: 20 });
  d = { ...d, name: "Benchmark shot (Phase 5: world)", events: [...(d.events ?? []), { at: 5, obj: "fireflies", call: "opacity", args: { value: 1 }, dur: 5, ease: "inOutSine" }] };
  // review_scene in Chrome: the close-up now has the dark forest behind the hero instead of the bright sky, so its
  // frames came out too dark (mean 15 / 255). The fix an agent makes: more fill light and exposure from the cut on.
  d = { ...d, events: [...(d.events ?? []), { at: 10.45, obj: "fill", call: "intensity", args: { value: 2.6 } }, { at: 10.45, obj: "post", call: "exposure", args: { value: 1.2 } }] };
  return { before, after: d };
}
