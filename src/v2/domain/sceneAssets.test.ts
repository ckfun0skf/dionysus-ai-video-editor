/**
 * Scene Phase 6 (#361): the shared asset library — the built-in CC0 set (catalog, files, budget), search, asset refs
 * in scenes (validation, checks), placing assets and building blocks, the agent's use_asset, the project library, and
 * the acceptance: the benchmark rebuilt from the built-in set, and a second scene that reuses a character and a
 * location by name without copying files.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { validateScene, type SceneDoc } from "./scene";
import { applySceneEdits, applySceneTool } from "./sceneAgent";
import {
  addAssetRef, assetFileName, blockFromScene, BUILTIN_ASSETS, BUILTIN_BYTES, BUILTIN_PACKS, BUILTIN_THUMB_SHEET, findSceneAsset, placeSceneAsset, projectAssetId,
  projectAssetProblem, removeAssetRef, removeProjectSceneAsset, sceneAssetCredits, sceneAssetNeeds, sceneFileTable, sceneLibraryBlobKeys, searchSceneAssets,
  setProjectSceneAsset, useSceneBlock, withSceneAssetFiles, type ProjectSceneAsset, type SceneLibraryStore,
} from "./sceneAssets";
import { checkScene, emptyScene, reviewTimes, stageScene } from "./sceneStage";
import { addWorldPiece } from "./sceneWorldEdit";
import { buildBenchmarkAssets } from "./__fixtures__/benchmarkAssets";

const must = <T,>(r: T | { error: string }): T => { if (r && typeof r === "object" && "error" in r) throw new Error((r as { error: string }).error); return r as T; };
const info = (id: string, lib?: SceneLibraryStore) => findSceneAsset(id, lib)!;
const PUBLIC = join(process.cwd(), "public/assets/scene");

describe("the built-in CC0 set", () => {
  it("every catalog entry is a file of its size, credited by a CC0 pack, with a thumbnail; the set stays in budget", () => {
    expect(BUILTIN_ASSETS.length).toBeGreaterThanOrEqual(90);
    expect(BUILTIN_BYTES).toBeGreaterThan(15 * 1048576);
    expect(BUILTIN_BYTES).toBeLessThan(30 * 1048576);
    const ids = new Set<string>(), thumbs = new Set<number>();
    for (const a of BUILTIN_ASSETS) {
      expect(ids.has(a.id), a.id).toBe(false); ids.add(a.id);
      expect(BUILTIN_PACKS[a.pack]?.license, a.id).toBe("CC0-1.0");
      const f = join(PUBLIC, a.file);
      expect(existsSync(f), a.file).toBe(true);
      expect(statSync(f).size, a.file).toBe(a.bytes);
      expect(a.thumb, a.id).toBeGreaterThanOrEqual(0);
      thumbs.add(a.thumb!);
      if (a.kind === "model") expect(a.bounds?.length, a.id).toBe(3);
      if (a.kind === "animation") { expect(a.clip, a.id).toBeTruthy(); expect(a.length, a.id).toBeGreaterThan(0); }
    }
    expect(thumbs.size).toBe(BUILTIN_ASSETS.length);
    expect(existsSync(join(PUBLIC, BUILTIN_THUMB_SHEET.file))).toBe(true);
    // The kinds the issue asks for: props and buildings, plants, rigged characters, clips, skies, textures.
    const count = (k: string) => BUILTIN_ASSETS.filter((a) => a.kind === k).length;
    expect(count("model")).toBeGreaterThanOrEqual(60);
    expect(count("character")).toBeGreaterThanOrEqual(3);
    expect(count("animation")).toBeGreaterThanOrEqual(15);
    expect(count("hdri")).toBe(4);
    expect(count("texture")).toBe(6);
    // The manifest shipped with the files says the same.
    const man = JSON.parse(readFileSync(join(PUBLIC, "manifest.json"), "utf8"));
    expect(man.assets.map((a: { id: string }) => a.id)).toEqual(BUILTIN_ASSETS.map((a) => a.id));
    expect(readFileSync(join(PUBLIC, "CREDITS.md"), "utf8")).toContain("Kenney");
  });
  it("starter-pack ids and built-in ids never clash", async () => {
    const { STARTER_ASSETS } = await import("./sceneStarterPack");
    for (const s of STARTER_ASSETS) expect(BUILTIN_ASSETS.some((a) => a.id === s.id), s.id).toBe(false);
  });
});

describe("search_assets", () => {
  it("finds by words, kind, tags and source with compact hits", () => {
    const r = searchSceneAssets(undefined, { query: "house", limit: 5 });
    expect(r.hits[0].id).toMatch(/^house-/);
    expect(Object.keys(r.hits[0]).sort()).toEqual(["from", "id", "kb", "kind", "size", "tags", "title"]);
    expect(searchSceneAssets(undefined, { kind: "character" }).hits.map((h) => h.id)).toEqual(expect.arrayContaining(["character-woman", "character-man", "character-ranger"]));
    expect(searchSceneAssets(undefined, { query: "walk", kind: "animation" }).hits[0].id).toBe("anim-walk");
    expect(searchSceneAssets(undefined, { tags: ["pine"] }).hits.every((h) => h.tags.includes("pine") || h.kind === "model")).toBe(true);
    expect(searchSceneAssets(undefined, { query: "dusk", kind: "hdri" }).hits[0].id).toBe("sky-dusk");
    expect(searchSceneAssets(undefined, { query: "zzzz" }).hits).toEqual([]);
    const lib: SceneLibraryStore = { "my/ana": { id: "my/ana", title: "Ana", kind: "character", license: "x", block: { objects: [] } } };
    expect(searchSceneAssets(lib, { source: "project" }).hits.map((h) => h.id)).toEqual(["my/ana"]);
    expect(searchSceneAssets(lib, { source: "builtin", query: "ana" }).hits.every((h) => h.from === "builtin")).toBe(true);
  });
  it("finds a project asset or a building block by id or by name, before the built-in set", () => {
    const lib: SceneLibraryStore = { "my/tavern": { id: "my/tavern", title: "The Tavern", kind: "location", license: "x", block: { objects: [] } } };
    expect(findSceneAsset("the tavern", lib)?.id).toBe("my/tavern");
    expect(findSceneAsset("Tavern", lib)?.id).toBe("my/tavern");
    expect(findSceneAsset("tavern", undefined)?.origin).toBe("builtin");
    expect(findSceneAsset("nope", lib)).toBeUndefined();
  });
});

describe("asset refs in scenes", () => {
  it("a ref is a file for the checks: no missing-file warnings, unknown built-in ids are named", () => {
    const d = must(placeSceneAsset(emptyScene(), info("house-cottage"), { at: [0, -4] })).doc;
    expect(d.assets).toEqual({ "house-cottage.glb": "house-cottage" });
    expect(d.files).toBeUndefined();
    expect(validateScene(d).filter((i) => /house-cottage/.test(i.path + i.message))).toEqual([]);
    expect(sceneFileTable(d)["house-cottage.glb"]).toBe("asset:house-cottage");
    const bad = validateScene({ ...d, assets: { "x.glb": "house-cottag" } });
    expect(bad.find((i) => i.path === "assets.x.glb")?.message).toMatch(/did you mean/);
    expect(validateScene({ ...d, assets: { "x.glb": 3 } as never }).some((i) => i.level === "error" && i.path === "assets.x.glb")).toBe(true);
    // Project ids are checked when the scene is drawn.
    expect(validateScene({ ...d, assets: { ...d.assets, "a.glb": "my/ana" } }).some((i) => i.path === "assets.a.glb")).toBe(false);
  });
  it("the staging checks use the catalog's proportions before the file is loaded", () => {
    let d = must(placeSceneAsset(emptyScene(), info("house-wide"), { id: "a", at: [0, 0] })).doc;
    d = must(placeSceneAsset(d, info("house-wide"), { id: "b", at: [5, 0] })).doc;
    // 9.6 m wide and 6.4 m deep: 5 m apart they intersect, 10 m apart they don't 
    expect(checkScene(d, { times: [0], aspect: 16 / 9 }).some((c) => c.kind === "overlap")).toBe(true);
    const far = { ...d, objects: d.objects.map((o) => (o.id === "b" ? { ...o, position: [10, 0, 0] as [number, number, number] } : o)) };
    expect(checkScene(far, { times: [0], aspect: 16 / 9 }).some((c) => c.kind === "overlap")).toBe(false);
    // 7 m apart in depth they clear each other (a 9.6 m cube would not).
    const behind = { ...d, objects: d.objects.map((o) => (o.id === "b" ? { ...o, position: [0, 0, 7] as [number, number, number] } : o)) };
    expect(checkScene(behind, { times: [0], aspect: 16 / 9 }).some((c) => c.kind === "overlap")).toBe(false);
  });
  it("places each kind: model, character, clip, sky, texture; reuses a ref; removes an unused one", () => {
    let d = emptyScene();
    const m = must(placeSceneAsset(d, info("cart"), { at: [1, 2], turn: 30 }));
    expect(m.doc.objects.at(-1)).toMatchObject({ id: "cart", model: "cart.glb", position: [1, 0, 2], rotation: [0, 30, 0], size: 2.4 });
    const c = must(placeSceneAsset(m.doc, info("character-woman"), { id: "ana" }));
    expect(c.doc.objects.at(-1)).toMatchObject({ id: "ana", model: "character-woman.glb", character: {}, size: 1.68 });
    const a = must(placeSceneAsset(c.doc, info("anim-walk")));
    expect(a.clip).toBe("anim-walk");
    expect(a.doc.animations?.["anim-walk"]).toMatchObject({ file: "anim-walk.glb", clip: "Walk_Loop", stride: 1.3, loop: "repeat" });
    const h = must(placeSceneAsset(a.doc, info("sky-dusk"), { background: false }));
    expect(h.doc.world?.environment).toEqual({ file: "sky-dusk.hdr" });
    const t = must(placeSceneAsset(h.doc, info("tex-cobblestone")));
    expect(t.file).toBe("tex-cobblestone.jpg");
    d = must(placeSceneAsset(t.doc, info("cart"))).doc;
    expect(Object.values(d.assets!).filter((x) => x === "cart")).toHaveLength(1);
    expect(d.objects.map((o) => o.id)).toContain("cart2");
    expect(validateScene(d).filter((i) => i.level === "error")).toEqual([]);
    expect("error" in removeAssetRef(d, "cart.glb")).toBe(true);
    expect(removeAssetRef(d, "tex-cobblestone.jpg")).toMatchObject({ doc: { assets: expect.not.objectContaining({ "tex-cobblestone.jpg": expect.anything() }) } });
    expect(sceneAssetCredits(d, undefined).some((l) => l.includes("Kenney") && l.includes("CC0-1.0"))).toBe(true);
  });
  it("asset file names don't collide with embedded files", () => {
    const d: SceneDoc = { ...emptyScene(), files: { "cart.glb": "data:model/gltf-binary;base64,AA==" } };
    expect(addAssetRef(d, info("cart")).file).toBe("cart-2.glb");
    expect(assetFileName({ id: "my/ana", kind: "character", mime: "model/gltf-binary" })).toBe("my-ana.glb");
  });
  it("what a scene needs loaded, and the files filled in (refs kept, embedded files win)", () => {
    const d = must(placeSceneAsset(emptyScene(), info("cart"))).doc;
    const needs = sceneAssetNeeds(d, undefined);
    expect(needs).toEqual([{ file: "cart.glb", id: "cart", info: expect.objectContaining({ url: "assets/scene/town/cart.glb" }) }]);
    const filled = withSceneAssetFiles(d, { "cart.glb": "data:x" });
    expect(filled.files).toEqual({ "cart.glb": "data:x" });
    expect(filled.assets).toEqual(d.assets);
    expect(sceneAssetNeeds(filled, undefined)).toEqual([]);
  });
});

describe("stage_scene, build_world and use_asset take asset ids", () => {
  it("stage_scene: a model set piece by id, a character asset and a saved character by name", () => {
    const lib: SceneLibraryStore = {};
    const base = must(placeSceneAsset(emptyScene(), info("character-man"), { id: "ben" })).doc;
    lib["my/ben"] = { id: "my/ben", title: "Ben", kind: "character", license: "x", block: must(blockFromScene(base, "character", { objects: ["ben"] }, lib)).block };
    const r = must(stageScene(emptyScene(), { set: [{ id: "inn", kind: "model", model: "tavern", at: "back" }], characters: [{ id: "ana", model: "character-woman" }, { use: "Ben" }] }, { lib }));
    const ids = r.doc.objects.map((o) => o.id);
    expect(ids).toEqual(expect.arrayContaining(["inn", "ana", "ben"]));
    expect(r.doc.objects.find((o) => o.id === "inn")).toMatchObject({ model: "tavern.glb", size: 9 });
    expect(r.doc.objects.find((o) => o.id === "ana")).toMatchObject({ model: "character-woman.glb", size: 1.68 });
    expect(r.doc.objects.find((o) => o.id === "ben")?.model).toBe("character-man.glb");
    expect(r.doc.assets).toMatchObject({ "tavern.glb": "tavern", "character-woman.glb": "character-woman", "character-man.glb": "character-man" });
    expect(r.doc.files).toBeUndefined();
    expect("error" in stageScene(emptyScene(), { set: [{ kind: "model", model: "no-such-thing" }] })).toBe(true);
  });
  it("build_world scatters a built-in model by id (starter ids keep their meaning)", () => {
    const r = must(addWorldPiece(emptyScene(), "forest", { asset: "pine-tall" }));
    expect(r.doc.objects[0].model).toBe("pine-tall.glb");
    expect(r.doc.assets).toEqual({ "pine-tall.glb": "pine-tall" });
    const s = must(addWorldPiece(emptyScene(), "forest", { asset: "pine" }));
    expect(s.doc.files?.["pine.glb"]).toMatch(/^data:/);
  });
  it("use_asset: one call per asset, batched in apply_scene_edits, with clear errors", () => {
    const r = applySceneTool("use_asset", emptyScene(), { asset: "house-timber", at: [0, -5] });
    expect(r.ok && r.info).toMatchObject({ asset: "house-timber", kind: "model", ids: ["house-timber"], file: "house-timber.glb" });
    const bad = applySceneTool("use_asset", emptyScene(), { asset: "cottag" });
    expect(!bad.ok && bad.error).toMatch(/No asset "cottag".*Close: .*house-cottage/);
    expect(applySceneTool("use_asset", emptyScene(), { asset: "cart", at: [1] }).ok).toBe(false);
    const b = applySceneEdits(emptyScene(), [{ tool: "use_asset", asset: "character-ranger", id: "rae" }, { tool: "use_asset", asset: "anim-jog" }, { tool: "set_scene_object", objectId: "rae", props: { character: { run: "anim-jog" } } }]);
    expect(b.ok).toBe(true);
    if (b.ok) expect(validateScene(b.doc).filter((i) => i.level === "error")).toEqual([]);
    // A saved building block by name comes from the context's library.
    const lib: SceneLibraryStore = { "my/rig": { id: "my/rig", title: "Slow push", kind: "rig", license: "x", block: { cameras: [{ id: "push", position: [0, 2, 8], lookAt: [0, 1, 0] }], events: [{ at: 0, obj: "push", call: "dolly", args: { distance: 2 }, dur: 4 }] } } };
    const u = applySceneTool("use_asset", emptyScene(), { asset: "slow push" }, { lib });
    expect(u.ok && u.doc.world?.cameras?.map((c) => c.id)).toEqual(["push"]);
    expect(u.ok && u.doc.events?.[0]).toMatchObject({ obj: "push", call: "dolly" });
  });
});

describe("building blocks", () => {
  it("a character keeps its model ref and clips; a location moves its objects; embedded files are listed for the library", () => {
    let d = must(placeSceneAsset(emptyScene(), info("character-woman"), { id: "hero", at: [3, 1] })).doc;
    d = must(placeSceneAsset(d, info("anim-walk"))).doc;
    d = { ...d, objects: d.objects.map((o) => (o.id === "hero" ? { ...o, name: "Ana", character: { walk: "anim-walk" } } : o)) };
    const ch = must(blockFromScene(d, "character", { objects: ["hero"] }, undefined));
    expect(ch.block.objects?.[0].position).toEqual([0, 0, 0]);
    expect(ch.block.assets).toEqual({ "character-woman.glb": "character-woman", "anim-walk.glb": "anim-walk" });
    expect(Object.keys(ch.block.animations ?? {})).toEqual(["anim-walk"]);
    expect(ch.embedded).toEqual([]);
    expect("error" in blockFromScene(d, "character", { objects: ["nope"] }, undefined)).toBe(true);
    // A location with an embedded file: it goes to the library once and the block refers to it by its new id.
    const withFile: SceneDoc = { ...d, files: { "well.glb": "data:model/gltf-binary;base64,AA==" }, library: { "well.glb": { license: "CC-BY-4.0", author: "Someone" } }, objects: [...d.objects, { id: "well", model: "well.glb", position: [4, 0, 4] }, { id: "cart", model: "cart.glb", position: [2, 0, 2] }], assets: { ...d.assets, "cart.glb": "cart" } };
    const loc = must(blockFromScene(withFile, "location", { objects: ["well", "cart"] }, undefined));
    expect(loc.embedded).toEqual([expect.objectContaining({ file: "well.glb", id: "my/well", license: "CC-BY-4.0", author: "Someone" })]);
    expect(loc.block.assets).toEqual({ "well.glb": "my/well", "cart.glb": "cart" });
    expect(loc.block.objects?.map((o) => o.position)).toEqual([[1, 0, 1], [-1, 0, -1]]);
  });
  it("placing a block makes ids free, follows renamed ids and files, and moves it", () => {
    const lib: SceneLibraryStore = {
      "my/camp": { id: "my/camp", title: "Camp", kind: "location", license: "x", block: { objects: [{ id: "tent", model: "tent.glb", position: [1, 0, 0] }, { id: "fire", model: "campfire.glb", position: [0, 0, 0] }], assets: { "tent.glb": "tent", "campfire.glb": "campfire" } } },
    };
    let d: SceneDoc = { ...emptyScene(), objects: [{ id: "tent", shape: "box" }], files: { "tent.glb": "data:x" } };
    const r = must(useSceneBlock(d, info("camp", lib), { at: [10, 5] }));
    d = r.doc;
    expect(r.ids).toEqual(["tent2", "fire"]);
    const tent = d.objects.find((o) => o.id === "tent2")!;
    expect(tent.position).toEqual([11, 0, 5]);
    expect(tent.model).toBe("tent-2.glb");
    expect(d.assets).toMatchObject({ "tent-2.glb": "tent", "campfire.glb": "campfire" });
    // A character block takes its name as id.
    const ana: SceneLibraryStore = { "my/ana": { id: "my/ana", title: "Ana", kind: "character", license: "x", block: { objects: [{ id: "hero", model: "w.glb", character: {} }], assets: { "w.glb": "character-woman" } } } };
    expect(must(useSceneBlock(emptyScene(), info("Ana", ana), {})).ids).toEqual(["ana"]);
  });
});

describe("the project library", () => {
  it("sets, removes and lists its blobs; refuses bad entries", () => {
    const a: ProjectSceneAsset = { id: "my/well", title: "Well", kind: "model", license: "CC0-1.0", file: { blobKey: "scene-library/1", name: "well.glb", mime: "model/gltf-binary", bytes: 10 } };
    let p: { sceneLibrary?: SceneLibraryStore } = {};
    p = setProjectSceneAsset(p, a);
    expect(sceneLibraryBlobKeys(p)).toEqual(["scene-library/1"]);
    expect(projectAssetId(p.sceneLibrary, "Well")).toBe("my/well-2");
    expect(removeProjectSceneAsset(p, "my/well")).toEqual({});
    expect(projectAssetProblem({ ...a, license: "" })).toMatch(/licence/);
    expect(projectAssetProblem({ ...a, id: "Well" })).toMatch(/my\/name/);
    expect(projectAssetProblem({ ...a, file: undefined })).toMatch(/file/);
    expect(projectAssetProblem(a)).toBeUndefined();
  });
});

describe("Scene Phase 6 acceptance: the benchmark from the built-in set, and reuse by name", () => {
  const { before, after, library, reuse } = buildBenchmarkAssets();
  it("the shot uses built-in assets by reference: no embedded file, valid, the checks are clean", () => {
    expect(after.files).toBeUndefined();
    expect(Object.values(after.assets ?? {})).toEqual(expect.arrayContaining(["house-timber", "tavern", "character-woman", "character-man", "anim-walk", "tree-pine-town", "grass-tall", "sky-dusk"]));
    expect(validateScene(after).filter((i) => i.level === "error")).toEqual([]);
    expect(checkScene(after, { times: reviewTimes(after, 8), aspect: 16 / 9 })).toEqual([]);
    // The document is a fraction of the Phase 5 one, which embedded its starter models.
    expect(JSON.stringify(after).length * 5).toBeLessThan(JSON.stringify(before).length);
    // A page loads only what the shot uses: a few MB of the ~20 MB set.
    const bytes = Object.values(after.assets!).reduce((s, id) => s + info(id).bytes, 0);
    expect(bytes).toBeLessThan(8 * 1048576);
    expect(bytes).toBeLessThan(BUILTIN_BYTES / 2);
  });
  it("a second scene reuses the character and the location by name without copying files", () => {
    expect(Object.keys(library)).toEqual(["my/ana", "my/village"]);
    expect(reuse.files).toBeUndefined();
    expect(reuse.objects.map((o) => o.id)).toEqual(expect.arrayContaining(["ana", "house", "tavern", "forest", "stream"]));
    const ana = reuse.objects.find((o) => o.id === "ana")!;
    expect(reuse.assets?.[ana.model!]).toBe("character-woman");
    for (const id of Object.values(reuse.assets!)) expect(after.assets && Object.values(after.assets)).toContain(id);
    expect(validateScene(reuse).filter((i) => i.level === "error")).toEqual([]);
    expect(checkScene(reuse, { times: [0.5, 3, 5.5], aspect: 16 / 9 })).toEqual([]);
  });
});
