/**
 * P110: 3D models in the project media library — reading a model (GLB, glTF packed into one GLB, VRM, animation-only
 * GLB), its metadata, search, who uses it (indexed scene versions, versions read from their blobs, saved blocks),
 * cleanup and delete checks, moving a scene's embedded files to the library, and a new scene with models.
 */
import { describe, expect, it } from "vitest";
import {
  applyCleanup, cleanupPlan,
} from "./cleanup";
import { contentHash, dataUrlToBytes, glbJson, packGltf } from "./glb";
import { createProject, type Asset, type Project } from "./model";
import { SCENE_MIME, validateScene, type SceneDoc } from "./scene";
import { sceneMediaRef } from "./sceneAgent";
import { sceneAssetNeeds, setProjectSceneAsset, withSceneAssetFiles, type ProjectSceneAsset } from "./sceneAssets";
import {
  embeddedModelFiles, libraryAssetUsers, libraryUsage, modelEntry, modelKindOf, modelSummary, moveEntry, planMoveToLibrary, projectModels, readModelFiles,
  sameModelFile, scanSceneRefs, sceneRefIds, sceneWithModels, searchProjectModels, unusedLibraryFiles, usageText,
} from "./sceneModels";
import { starterAssetDataUrl } from "./sceneStarterPack";
import { deleteProjectModel } from "../engine/commands";

const enc = (s: string) => new TextEncoder().encode(s);
/** A GLB made from glTF JSON (accessors without buffer views read as zeros, which is all metadata needs). */
const glbOf = (j: Record<string, unknown>) => { const r = packGltf(JSON.stringify({ asset: { version: "2.0" }, ...j })); if ("error" in r) throw new Error(r.error); return r.bytes; };
const box = (min: number[], max: number[]) => ({ count: 36, componentType: 5126, type: "VEC3", min, max });
const HUMAN = ["Hips", "Spine", "Chest", "Neck", "Head", "LeftUpperArm", "LeftLowerArm", "LeftHand", "RightUpperArm", "RightLowerArm", "RightHand", "LeftUpperLeg", "LeftLowerLeg", "LeftFoot", "RightUpperLeg", "RightLowerLeg", "RightFoot"].map((n) => `mixamorig:${n}`);

/** A skinned humanoid: one mesh 0.5 × 1.8 × 0.3 m, bones by Mixamo names, two clips. */
function humanoid(ext?: Record<string, unknown>) {
  return glbOf({
    nodes: [{ name: "Body", mesh: 0, skin: 0 }, ...HUMAN.map((name) => ({ name }))],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [box([-0.25, 0, -0.15], [0.25, 1.8, 0.15]), { count: 30, componentType: 5126, type: "SCALAR", min: [0], max: [1.25] }, { count: 60, componentType: 5126, type: "SCALAR", min: [0], max: [2.5] }],
    skins: [{ joints: HUMAN.map((_, i) => i + 1) }],
    animations: [{ name: "Wave", samplers: [{ input: 1, output: 1 }], channels: [] }, { name: "Walk", samplers: [{ input: 2, output: 2 }], channels: [] }],
    materials: [{}], ...(ext ? { extensions: ext } : {}),
  });
}
const animOnly = () => glbOf({ nodes: HUMAN.map((name) => ({ name })), accessors: [{ count: 30, componentType: 5126, type: "SCALAR", min: [0], max: [1.5] }], animations: [{ name: "Dance", samplers: [{ input: 0, output: 0 }], channels: [] }] });
const pine = () => dataUrlToBytes(starterAssetDataUrl("pine")!)!;

const read = (name: string, bytes: Uint8Array) => { const r = readModelFiles([{ name, bytes }]); if ("error" in r) throw new Error(r.error); return r; };
const entryOf = (p: Project | undefined, name: string, bytes: Uint8Array, title: string, key = `scene-library/${title}`) => modelEntry(p?.sceneLibrary, read(name, bytes), { title, license: "CC0-1.0" }, key, "2026-12-01T00:00:00.000Z");

function sceneAssetWith(id: string, name: string, versions: { doc?: SceneDoc; key: string }[]): Asset {
  return { id, kind: "scene", name, selectedVersionId: `${id}-v${versions.length}`, versions: versions.map((v, i) => ({ id: `${id}-v${i + 1}`, createdAt: "2026-12-01T00:00:00.000Z", media: sceneMediaRef(v.key, v.doc), provenance: { source: "import", inputs: [] } })) };
}
const sceneDoc = (assets: Record<string, string>, extra: Partial<SceneDoc> = {}): SceneDoc => ({ format: "dionysus.scene/1", durationSec: 3, objects: Object.keys(assets).map((f, i) => ({ id: `o${i}`, model: f })), assets, ...extra } as SceneDoc);

describe("reading a model", () => {
  it("reads a GLB: meshes, bounds, no rig, a prop, a stable content hash", () => {
    const r = read("pine.glb", pine());
    expect(r.kind).toBe("model");
    expect(r.meta).toMatchObject({ format: "glb", rig: "none", clips: [] });
    expect(r.meta.meshes).toBeGreaterThan(0);
    expect(r.meta.triangles).toBeGreaterThan(0);
    expect(r.meta.bounds![1]).toBeGreaterThan(0);
    expect(r.hash).toBe(contentHash(pine()));
    expect(read("again.glb", pine()).hash).toBe(r.hash);
  });
  it("finds a humanoid rig by bone names and makes it a character with its clips", () => {
    const r = read("hero.glb", humanoid());
    expect(r.meta).toMatchObject({ rig: "humanoid", bones: HUMAN.length, clips: [{ name: "Wave", length: 1.25 }, { name: "Walk", length: 2.5 }], bounds: [0.5, 1.8, 0.3] });
    expect(r.kind).toBe("character");
    const e = modelEntry(undefined, r, { license: "CC0-1.0" }, "k");
    expect(e).toMatchObject({ id: "my/hero", kind: "character", size: 1.8, model: { rig: "humanoid" }, file: { hash: r.hash } });
    expect(modelSummary(e)).toContain("humanoid rig");
  });
  it("knows a VRM (0.x and 1.0) as a humanoid character", () => {
    expect(read("ana.vrm", humanoid({ VRMC_vrm: { specVersion: "1.0" } })).meta).toMatchObject({ format: "vrm", vrm: "1", rig: "humanoid" });
    expect(read("old.vrm", humanoid({ VRM: {} })).meta.vrm).toBe("0");
  });
  it("makes an animation-only GLB an animation with its clip", () => {
    const r = read("dance.glb", animOnly());
    expect(r.kind).toBe("animation");
    expect(r.meta.clips).toEqual([{ name: "Dance", length: 1.5 }]);
    expect(modelEntry(undefined, r, { license: "CC0-1.0" }, "k")).toMatchObject({ kind: "animation", clip: "Dance", length: 1.5, loop: "repeat" });
    expect(modelKindOf({ rig: "skinned", meshes: 1, clips: [] })).toBe("model");
  });
  it("packs a .gltf with its .bin and textures into one GLB, and names missing files", () => {
    const bin = new Uint8Array(36 * 12);
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const gltf = { asset: { version: "2.0" }, buffers: [{ uri: "box.bin", byteLength: bin.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }], accessors: [{ ...box([0, 0, 0], [1, 2, 3]), bufferView: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0 }], images: [{ uri: "tex/wood.png" }], textures: [{ source: 0 }] };
    const r = readModelFiles([{ name: "box.gltf", bytes: enc(JSON.stringify(gltf)) }, { name: "box.bin", bytes: bin }, { name: "wood.png", bytes: png }]);
    if ("error" in r) throw new Error(r.error);
    expect(r.name).toBe("box.glb");
    expect(r.meta).toMatchObject({ format: "gltf", bounds: [1, 2, 3], textures: 1 });
    const j = glbJson(r.bytes)!;
    expect(j.buffers).toEqual([{ byteLength: bin.length + 8 }]);
    expect((j.images as Record<string, unknown>[])[0]).toEqual({ bufferView: 1, mimeType: "image/png" });
    const miss = readModelFiles([{ name: "box.gltf", bytes: enc(JSON.stringify(gltf)) }]);
    expect(miss).toEqual({ error: expect.stringContaining("box.bin, wood.png") });
  });
  it("refuses what is not a model", () => {
    expect(readModelFiles([{ name: "notes.txt", bytes: enc("x") }])).toEqual({ error: expect.stringContaining(".glb") });
    expect(readModelFiles([{ name: "fake.glb", bytes: enc("not a glb at all") }])).toEqual({ error: expect.stringContaining("not a binary glTF") });
    expect(readModelFiles([{ name: "empty.glb", bytes: glbOf({ nodes: [{}] }) }])).toEqual({ error: expect.stringContaining("no meshes") });
  });
});

describe("listing and searching", () => {
  const p = [entryOf(undefined, "pine.glb", pine(), "Pine"), entryOf(undefined, "hero.glb", humanoid(), "Hero"), entryOf(undefined, "dance.glb", animOnly(), "Dance")]
    .reduce((q, e, i) => setProjectSceneAsset(q, { ...e, createdAt: `2026-12-0${i + 1}T00:00:00.000Z` }), createProject("p"));
  const blockOnly: ProjectSceneAsset = { id: "my/rig", title: "Rig", kind: "rig", license: "x", block: { cameras: [] } };
  const q = setProjectSceneAsset(p, blockOnly);
  it("lists file models newest first, never building blocks", () => {
    expect(projectModels(q.sceneLibrary).map((m) => m.id)).toEqual(["my/dance", "my/hero", "my/pine"]);
  });
  it("filters by kind, rig, clips and words (clip names too)", () => {
    const ids = (f: Parameters<typeof searchProjectModels>[1]) => searchProjectModels(q.sceneLibrary, f).map((m) => m.id);
    expect(ids({ kind: "character" })).toEqual(["my/hero"]);
    expect(ids({ rigged: true })).toEqual(["my/hero"]);
    expect(ids({ animated: true })).toEqual(["my/dance", "my/hero"]);
    expect(ids({ query: "walk" })).toEqual(["my/hero"]);
    expect(ids({ query: "pines" })).toEqual(["my/pine"]);
    expect(sameModelFile(q.sceneLibrary, read("x.glb", pine()).hash)?.id).toBe("my/pine");
  });
});

describe("who uses a model", () => {
  const pineE = entryOf(undefined, "pine.glb", pine(), "Pine");
  const heroE = entryOf(undefined, "hero.glb", humanoid(), "Hero");
  const base = [pineE, heroE].reduce((q, e) => setProjectSceneAsset(q, e), createProject("p"));
  it("scene versions record the ids they refer to", () => {
    expect(sceneMediaRef("k", sceneDoc({ "b.glb": "my/pine", "a.glb": "house-cottage" })).sceneAssets).toEqual(["house-cottage", "my/pine"]);
    expect(sceneMediaRef("k").sceneAssets).toBeUndefined();
    expect(sceneRefIds({ assets: { a: "x", b: "x" } })).toEqual(["x"]);
  });
  it("counts scenes (any version, by id or title), saved blocks, and says so", () => {
    const p: Project = {
      ...setProjectSceneAsset(base, { id: "my/ana", title: "Ana", kind: "character", license: "block", block: { objects: [], assets: { "h.glb": "my/hero" } } }),
      assets: {
        a1: sceneAssetWith("a1", "Village", [{ doc: sceneDoc({ "p.glb": "my/pine" }), key: "a1/1" }, { doc: sceneDoc({}), key: "a1/2" }]),
        a2: sceneAssetWith("a2", "Forest", [{ doc: sceneDoc({ "p.glb": "Pine", "h.glb": "my/hero" }), key: "a2/1" }]),
      },
    };
    const u = libraryUsage(p);
    expect(u.unknown).toEqual([]);
    expect(u.byId.get("my/pine")!.scenes).toEqual([{ assetId: "a1", name: "Village", versions: 1, current: false }, { assetId: "a2", name: "Forest", versions: 1, current: true }]);
    expect(u.byId.get("my/hero")).toEqual({ scenes: [{ assetId: "a2", name: "Forest", versions: 1, current: true }], blocks: [{ id: "my/ana", title: "Ana" }] });
    expect(usageText(libraryAssetUsers(p, "my/hero"), p.sceneLibrary)).toBe("Used by 1 scene (“Forest”) and the saved character “Ana”.");
    expect(usageText(libraryAssetUsers(p, "my/pine"))).toContain("“Village” — an old version");
    expect(unusedLibraryFiles(p)).toEqual([]);
  });
  it("versions stored before P110 are read from their blobs once; until then nothing is unused", async () => {
    const old = sceneAssetWith("a1", "Old scene", [{ key: "a1/1" }]);
    const p: Project = { ...base, assets: { a1: old } };
    expect(libraryUsage(p).unknown).toEqual([{ assetId: "a1", name: "Old scene" }]);
    expect(unusedLibraryFiles(p)).toEqual([]);
    expect(cleanupPlan(p).models).toEqual([]);
    let reads = 0;
    const text = async (k: string) => { reads++; return k === "a1/1" ? JSON.stringify(sceneDoc({ "p.glb": "my/pine" })) : undefined; };
    const got = await scanSceneRefs(p, text);
    expect(got).toEqual({ "a1/1": ["my/pine"] });
    await scanSceneRefs(p, text);
    expect(reads).toBe(1);
    expect(unusedLibraryFiles(p, got).map((a) => a.id)).toEqual(["my/hero"]);
    expect(cleanupPlan(p, [], got).models).toEqual([{ id: "my/hero", title: "Hero", kind: "character", bytes: heroE.file!.bytes, blobKeys: ["scene-library/Hero"] }]);
  });
  it("cleanup removes a model only when nothing left uses it (a scene removed in the same step frees it)", () => {
    const p: Project = { ...base, assets: { a1: sceneAssetWith("a1", "Village", [{ doc: sceneDoc({ "p.glb": "my/pine" }), key: "a1/1" }]) } };
    expect(applyCleanup(p, [], [], [], [], ["my/pine"]).sceneLibrary?.["my/pine"]).toBeDefined();
    const out = applyCleanup(p, ["a1"], [], [], [], ["my/pine", "my/hero"]);
    expect(out.assets.a1).toBeUndefined();
    expect(out.sceneLibrary).toBeUndefined();
  });
  it("deleting a model in use is refused with the scenes named, unless forced", () => {
    const p: Project = { ...base, assets: { a1: sceneAssetWith("a1", "Village", [{ doc: sceneDoc({ "p.glb": "my/pine" }), key: "a1/1" }]) } };
    expect(() => deleteProjectModel("my/pine").apply(p)).toThrow("Used by 1 scene (“Village”).");
    expect(deleteProjectModel("my/pine", { force: true }).apply(p).sceneLibrary?.["my/pine"]).toBeUndefined();
    expect(deleteProjectModel("my/hero").apply(p).sceneLibrary?.["my/hero"]).toBeUndefined();
  });
});

describe("moving a scene's embedded models to the project library", () => {
  const pineUrl = starterAssetDataUrl("pine")!;
  const doc: SceneDoc = {
    format: "dionysus.scene/1", durationSec: 2,
    files: { "pine.glb": pineUrl, "tree2.glb": pineUrl, "note.txt": "data:text/plain,hi", "hero.vrm": `data:model/gltf-binary;base64,${btoa(String.fromCharCode(...humanoid({ VRMC_vrm: {} })))}` },
    library: { "pine.glb": { title: "Pine tree", license: "CC0-1.0", author: "Dionysus", pack: "Starter" }, "hero.vrm": { license: "CC-BY-4.0", author: "Kim", title: "Kim" } },
    objects: [{ id: "a", model: "pine.glb" }, { id: "b", model: "tree2.glb" }, { id: "kim", model: "hero.vrm", character: {} }],
  } as SceneDoc;
  it("lists embedded model files only", () => expect(embeddedModelFiles(doc)).toEqual(["pine.glb", "tree2.glb", "hero.vrm"]));
  it("stores each distinct file once with its credit; the scene keeps the names and draws the same files", () => {
    const plan = planMoveToLibrary(doc, undefined);
    expect(plan.moves.map((m) => [m.file, m.id, m.reuse])).toEqual([["pine.glb", "my/pine-tree", false], ["tree2.glb", "my/pine-tree", true], ["hero.vrm", "my/kim", false]]);
    expect(plan.doc.files).toEqual({ "note.txt": "data:text/plain,hi" });
    expect(plan.doc.library).toBeUndefined();
    expect(plan.doc.assets).toEqual({ "pine.glb": "my/pine-tree", "tree2.glb": "my/pine-tree", "hero.vrm": "my/kim" });
    expect(plan.doc.objects).toEqual(doc.objects);
    const entries = plan.moves.map((m, i) => moveEntry(m, `scene-library/m${i}`, "2026-12-01T00:00:00.000Z")).filter((e): e is ProjectSceneAsset => !!e);
    expect(entries.map((e) => [e.id, e.kind, e.license, e.author])).toEqual([["my/pine-tree", "model", "CC0-1.0", "Dionysus"], ["my/kim", "character", "CC-BY-4.0", "Kim"]]);
    const p = entries.reduce((q, e) => setProjectSceneAsset(q, e), createProject("p"));
    expect(validateScene(plan.doc).filter((i) => i.level === "error")).toEqual([]);
    // The player fills the same bytes in under the same names: what is drawn is unchanged.
    const needs = sceneAssetNeeds(plan.doc, p.sceneLibrary);
    expect(needs.map((n) => [n.file, n.info?.blobKey])).toEqual([["pine.glb", "scene-library/m0"], ["tree2.glb", "scene-library/m0"], ["hero.vrm", "scene-library/m2"]]);
    const filled = withSceneAssetFiles(plan.doc, Object.fromEntries(needs.map((n) => [n.file, doc.files![n.file]])));
    expect(filled.files).toEqual(doc.files);
  });
  it("reuses a file already in the library and moves only what is asked", () => {
    const have = setProjectSceneAsset(createProject("p"), entryOf(undefined, "pine.glb", pine(), "Pine"));
    const plan = planMoveToLibrary(doc, have.sceneLibrary, ["pine.glb"]);
    expect(plan.moves).toEqual([{ file: "pine.glb", id: "my/pine", reuse: true }]);
    expect(Object.keys(plan.doc.files!)).toEqual(["tree2.glb", "note.txt", "hero.vrm"]);
    expect(planMoveToLibrary({ ...doc, files: {} } as SceneDoc, undefined).moves).toEqual([]);
  });
});

describe("a new scene with models", () => {
  const p = [entryOf(undefined, "pine.glb", pine(), "Pine"), entryOf(undefined, "hero.glb", humanoid(), "Hero"), entryOf(undefined, "dance.glb", animOnly(), "Dance")].reduce((q, e) => setProjectSceneAsset(q, e), createProject("p"));
  it("places models side by side, a character acting with the animation, the camera framed on them", () => {
    const r = sceneWithModels(["my/pine", "Hero", "my/dance", "nope"], p.sceneLibrary);
    expect(r.placed).toEqual(["pine", "hero"]);
    expect(r.doc.assets).toEqual({ "my-pine.glb": "my/pine", "my-hero.glb": "my/hero", "my-dance.glb": "my/dance" });
    expect(r.doc.objects.find((o) => o.id === "hero")?.character).toMatchObject({ acting: true, idle: "dance" });
    expect(r.doc.name).toBe("Pine");
    expect(r.notes).toContain('No 3D model "nope".');
    expect(validateScene(r.doc).filter((i) => i.level === "error")).toEqual([]);
    expect(sceneMediaRef("k", r.doc).sceneAssets).toEqual(["my/dance", "my/hero", "my/pine"]);
    expect(r.doc.objects.every((o) => o.id === "floor" || o.model)).toBe(true);
    expect(SCENE_MIME).toBe(sceneMediaRef("k").mime);
  });
});
