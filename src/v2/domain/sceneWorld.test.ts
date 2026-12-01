import { describe, expect, it } from "vitest";
import { glbInfoOfDataUrl } from "./glb";
import { stateAt, validateScene, type SceneDoc } from "./scene";
import { STARTER_ASSETS, starterAssetDataUrl } from "./sceneStarterPack";
import { checkScene, stageScene, emptyScene } from "./sceneStage";
import { particleSpec, SCATTER_STRIDE, sceneCredits, sceneWorldData, scatterInstances, terrainAt, terrainGrid, waterDepthAt } from "./sceneWorld";
import { addLibraryAsset, addLibraryFile, addWorldPiece, removeLibraryFile, sceneLibrary, setSceneWind } from "./sceneWorldEdit";
import { removeSceneObject } from "./sceneEdit";

const base = (objects: SceneDoc["objects"], extra: Partial<SceneDoc> = {}): SceneDoc => ({ format: "dionysus.scene/1", objects, ...extra });
const errors = (d: unknown) => validateScene(d).filter((i) => i.level === "error");

describe("Scene Phase 5 (#354): world building", () => {
  it("old scenes are unchanged: no wind in the state, no world data", () => {
    const d = base([{ id: "a", shape: "box" }]);
    expect(stateAt(d, 1).wind).toBeUndefined();
    expect(sceneWorldData(d)).toBeNull();
  });

  it("validates the world fields with paths", () => {
    const bad = base([
      { id: "t", terrain: { size: -1, resolution: 4, layers: [{ color: "green" }], bogus: 1 } as never },
      { id: "s", shape: "cone", scatter: { count: 99999, wind: 9, exclude: [3] } as never },
      { id: "w", water: { path: [[0, 0]], color: "#zz" } as never },
      { id: "p", particles: { preset: "lava" } as never },
      { id: "x", terrain: {}, water: {} },
    ], { world: { wind: { strength: -1 } }, library: { "a.glb": { title: "x" } as never } });
    const paths = errors(bad).map((i) => i.path);
    for (const p of ["objects[0].terrain.size", "objects[0].terrain.resolution", "objects[0].terrain.layers[0].color", "objects[0].terrain.bogus", "objects[1].scatter.count", "objects[1].scatter.wind", "objects[1].scatter.exclude[0]",
      "objects[2].water.path", "objects[2].water.color", "objects[3].particles.preset", "objects[4].water", "world.wind.strength", "library.a.glb.license"]) expect(paths).toContain(p);
    expect(errors(base([{ id: "t", terrain: {} }, { id: "s", scatter: {} }, { id: "w", water: {} }, { id: "p", particles: {} }], { world: { wind: { strength: 2 } } }))).toEqual([]);
  });

  it("terrain: seeded noise, flat areas, a carved stream bed and layer weights that sum to one", () => {
    const d = base([
      { id: "t", terrain: { size: 40, resolution: 40, height: 3, noise: { seed: 2 }, flat: [{ at: [0, 0], radius: 4, height: 0, blend: 0.5 }], layers: [{ color: "#00ff00" }, { color: "#888888", slope: [20, 90] }] } },
      { id: "w", position: [0, 1, 12], water: { path: [[-20, 0], [20, 0]], width: 2, depth: 0.5 } },
    ]);
    const g = terrainGrid(d, d.objects[0])!;
    expect(g.heights.length).toBe(41 * 41);
    expect(terrainAt(d, 0, 0)!.y).toBeCloseTo(0, 3);
    expect(terrainAt(d, 0, 12)!.y).toBeLessThan(1);
    expect(terrainAt(d, 100, 0)).toBeUndefined();
    for (let k = 0; k < 41 * 41; k += 97) { const s = g.weights[k * 4] + g.weights[k * 4 + 1] + g.weights[k * 4 + 2] + g.weights[k * 4 + 3]; expect(Math.abs(s - 255)).toBeLessThanOrEqual(2); }
    // The same scene gives the same terrain.
    expect(Array.from(terrainGrid(structuredClone(d), structuredClone(d).objects[0])!.heights)).toEqual(Array.from(g.heights));
    expect(waterDepthAt(d.objects[1], 0, 12)!.inside).toBeCloseTo(1, 3);
  });

  it("scatter: deterministic, avoids objects, water and exclude zones, sits on the terrain", () => {
    const d = base([
      { id: "t", terrain: { size: 30, resolution: 30, height: 2 } },
      { id: "house", shape: "box", size: [4, 3, 4], position: [0, 1.5, 0] },
      { id: "w", position: [0, 0, 8], water: { path: [[-15, 0], [15, 0]], width: 2 } },
      { id: "grass", shape: "cone", scatter: { count: 800, area: 24, seed: 3, exclude: [{ at: [-8, -8], radius: 3 }] } },
    ]);
    const a = scatterInstances(d, d.objects[3]);
    expect(a.length).toBe(800 * SCATTER_STRIDE);
    expect(Array.from(scatterInstances(structuredClone(d), structuredClone(d).objects[3]))).toEqual(Array.from(a));
    for (let i = 0; i < a.length; i += SCATTER_STRIDE) {
      const x = a[i], z = a[i + 2];
      expect(Math.abs(x) < 2.3 && Math.abs(z) < 2.3).toBe(false);
      expect(Math.abs(z - 8) < 1.2).toBe(false);
      expect(Math.hypot(x + 8, z + 8) < 3).toBe(false);
      expect(a[i + 1]).toBeCloseTo(terrainAt(d, x, z)!.y, 1);
    }
    // Spacing keeps copies apart.
    const sp = base([{ id: "trees", shape: "cone", scatter: { count: 50, area: 30, spacing: 3 } }]);
    const b = scatterInstances(sp, sp.objects[0]);
    for (let i = 0; i < b.length; i += SCATTER_STRIDE) for (let j = i + SCATTER_STRIDE; j < b.length; j += SCATTER_STRIDE) expect(Math.hypot(b[i] - b[j], b[i + 2] - b[j + 2])).toBeGreaterThanOrEqual(2.999);
  });

  it("particles take their preset's defaults; wind is in the state", () => {
    expect(particleSpec({ id: "f", particles: { preset: "fireflies" } })).toMatchObject({ preset: "fireflies", count: 70, glow: 2.5 });
    expect(particleSpec({ id: "r", particles: { preset: "rain", count: 10 } })!.count).toBe(10);
    expect(stateAt(setSceneWind(base([]), { strength: 2 }), 0).wind).toEqual({ strength: 2, speed: 1, direction: 0 });
  });

  it("the starter pack is real GLB files (CC0, credited)", () => {
    for (const a of STARTER_ASSETS) {
      const info = glbInfoOfDataUrl(starterAssetDataUrl(a.id)!);
      expect(info, a.id).toBeTruthy();
      expect(info!.meshes).toBe(1);
    }
    const r = addLibraryAsset(base([]), "pine");
    if ("error" in r) throw new Error(r.error);
    expect(r.file).toBe("pine.glb");
    expect(r.doc.library!["pine.glb"]).toMatchObject({ license: "CC0-1.0", pack: "Dionysus starter pack" });
    expect(sceneCredits(r.doc)[0]).toContain("CC0-1.0");
    expect(addLibraryAsset(r.doc, "pine")).toEqual({ doc: r.doc, file: "pine.glb" });
    expect("error" in addLibraryAsset(base([]), "dragon")).toBe(true);
  });

  it("imported files keep their licence; removing the last user drops file and credit", () => {
    const f = addLibraryFile(base([]), "tree.glb", starterAssetDataUrl("oak")!, { license: "CC0-1.0", author: "Kenney", source: "https://kenney.nl/assets" });
    if ("error" in f) throw new Error(f.error);
    expect("error" in addLibraryFile(base([]), "x.glb", "data:,", { license: "" })).toBe(true);
    const w = addWorldPiece(f.doc, "trees", { asset: "tree.glb" });
    if ("error" in w) throw new Error(w.error);
    expect(errors(w.doc)).toEqual([]);
    expect(sceneLibrary(w.doc).scene[0]).toMatchObject({ file: "tree.glb", author: "Kenney", usedBy: [w.ids[0]] });
    const gone = removeSceneObject(w.doc, w.ids[0]).doc;
    expect(gone.files).toBeUndefined();
    expect(gone.library).toBeUndefined();
    expect(removeLibraryFile(f.doc, "tree.glb").library).toBeUndefined();
  });

  it("recipes build valid pieces; stage_scene takes world kinds and checks ignore them", () => {
    let d = emptyScene(10);
    for (const k of ["terrain", "forest", "grass", "flowers", "rocks", "stream", "pond", "fireflies", "rain"]) {
      const r = addWorldPiece(d, k);
      if ("error" in r) throw new Error(r.error);
      d = r.doc;
    }
    expect(errors(d)).toEqual([]);
    expect("error" in addWorldPiece(d, "volcano")).toBe(true);
    const s = stageScene(emptyScene(10), { set: [{ kind: "house", at: "back" }, { kind: "terrain" }, { kind: "forest" }, { kind: "grass" }, { kind: "stream" }, { kind: "fireflies" }], characters: [{ id: "hero", at: "center" }] });
    if ("error" in s) throw new Error(s.error);
    expect(s.doc.objects.some((o) => o.id === "ground")).toBe(false); // the terrain is the ground
    expect(s.doc.objects.filter((o) => o.terrain || o.scatter || o.water || o.particles).length).toBe(5);
    expect(errors(s.doc)).toEqual([]);
    expect(checkScene(s.doc).filter((c) => c.kind === "overlap")).toEqual([]);
  });
});

describe("Scene Phase 5 (#354): world agent tools (pure part)", () => {
  it("build_world adds recipes and the wind; set_scene_library adds and removes credited files; set_scene_object takes world fields", async () => {
    const { applySceneTool } = await import("./sceneAgent");
    const d0 = emptyScene(8);
    const r = applySceneTool("build_world", d0, { pieces: [{ kind: "terrain" }, { kind: "meadow", spec: { count: 50 } }, { kind: "fireflies", props: { opacity: 0 } }], wind: { strength: 1.5 } });
    if (!r.ok) throw new Error(r.error);
    expect(r.info.added).toEqual(["terrain", "grass", "fireflies"]);
    expect(r.doc.world!.wind).toEqual({ strength: 1.5 });
    expect(r.doc.objects.find((o) => o.id === "grass")!.scatter!.count).toBe(50);
    expect(applySceneTool("build_world", d0, { pieces: [{ kind: "lava" }] })).toMatchObject({ ok: false });
    const s = applySceneTool("set_scene_object", r.doc, { objectId: "fireflies", props: { particles: { preset: "embers" } } });
    if (!s.ok) throw new Error(s.error);
    expect(s.doc.objects.find((o) => o.id === "fireflies")!.particles).toEqual({ preset: "embers" });
    const l = applySceneTool("set_scene_library", d0, { file: { name: "rock.glb", dataUrl: starterAssetDataUrl("rock") }, license: "CC-BY-4.0", author: "Someone", source: "https://example.org/rock" });
    if (!l.ok) throw new Error(l.error);
    expect(l.doc.library!["rock.glb"]).toEqual({ license: "CC-BY-4.0", author: "Someone", source: "https://example.org/rock" });
    expect(applySceneTool("set_scene_library", d0, { file: { name: "rock.glb", dataUrl: "data:," } })).toMatchObject({ ok: false });
    const rm = applySceneTool("set_scene_library", l.doc, { remove: "rock.glb" });
    if (!rm.ok) throw new Error(rm.error);
    expect(rm.doc.files).toBeUndefined();
    expect(applySceneTool("set_scene_library", d0, { starter: "cottage" })).toMatchObject({ ok: true, info: { file: "cottage.glb" } });
  });
});

describe("Scene Phase 5 (#354): the benchmark shot's world", () => {
  it("is valid, built from library assets (credited), and the hero is still clear and in frame", async () => {
    const { buildBenchmarkWorld } = await import("./__fixtures__/benchmarkWorld");
    const { after } = buildBenchmarkWorld();
    expect(errors(after)).toEqual([]);
    expect(Object.keys(after.library!).sort()).toEqual(["cottage.glb", "grass.glb", "oak.glb", "flowers.glb", "pine.glb"].sort());
    expect(Object.values(after.library!).every((e) => e.license === "CC0-1.0")).toBe(true);
    expect(after.objects.filter((o) => o.scatter).map((o) => o.model)).toEqual(["pine.glb", "grass.glb", "flowers.glb"]);
    expect(after.objects.some((o) => o.water) && after.objects.some((o) => o.particles?.preset === "fireflies") && after.objects.some((o) => o.terrain)).toBe(true);
    expect(stateAt(after, 12).objects.find((o) => o.id === "fireflies")!.opacity).toBe(1);
    expect(stateAt(after, 1).objects.find((o) => o.id === "fireflies")!.opacity).toBe(0);
    // The street stays flat for the walk, and no copy lands on the street or the houses.
    expect(Math.abs(terrainAt(after, 0, 0.6)!.y)).toBeLessThan(0.01);
    const grass = after.objects.find((o) => o.id === "grass")!;
    const g = scatterInstances(after, grass);
    for (let i = 0; i < g.length; i += SCATTER_STRIDE) expect(Math.abs(g[i + 2] - 0.6) < 1.5 && Math.abs(g[i]) < 12).toBe(false);
    expect(checkScene(after).filter((c) => c.objects?.includes("hero") && c.level === "warning")).toEqual([]);
  });
});
