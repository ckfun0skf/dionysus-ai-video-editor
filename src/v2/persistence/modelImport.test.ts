/**
 * P110: importing a 3D model into the project library stores it once (with its thumbnail), the project archive carries
 * the model and thumbnail to another device, the blob GC keeps both, and scene versions stored before P110 are read
 * for their refs.
 */
import { describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { createProject, dataUrlToBytes, sceneRefIds, setProjectSceneAsset, starterAssetDataUrl, SCENE_MIME, type Project } from "../domain";
import { collectUnusedBlobs } from "./gc";
import { createMemoryStorage } from "./memory";
import { BlobSink, exportProjectArchive, importProjectArchive, readProjectArchive } from "./archive/projectArchive";
import { importProjectModel, readSceneRefs, storeMovedModels } from "./modelImport";
import { planMoveToLibrary } from "../domain/sceneModels";

const pine = () => new Blob([dataUrlToBytes(starterAssetDataUrl("pine")!)!], { type: "model/gltf-binary" });
const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });

describe("importing a 3D model", () => {
  it("stores the file and its thumbnail once, with its metadata; the same file again is reused", async () => {
    const s = createMemoryStorage();
    let renders = 0;
    const r = await importProjectModel(s.blobs, undefined, [{ name: "Pine Tree.glb", blob: pine() }], { license: "CC0-1.0", author: "Dionysus", thumb: async () => { renders++; return png; } });
    if ("error" in r) throw new Error(r.error);
    expect(r.reused).toBe(false);
    expect(r.entry).toMatchObject({ id: "my/pine-tree", title: "Pine Tree", kind: "model", license: "CC0-1.0", author: "Dionysus", model: { format: "glb", rig: "none" } });
    expect(r.entry.thumbKey).toBe(`${r.entry.file!.blobKey}.thumb`);
    expect((await s.blobs.get(r.entry.file!.blobKey))?.size).toBe(r.entry.file!.bytes);
    expect((await s.blobs.get(r.entry.thumbKey!))?.type).toBe("image/png");
    const p = setProjectSceneAsset(createProject("p"), r.entry);
    const again = await importProjectModel(s.blobs, p.sceneLibrary, [{ name: "copy.glb", blob: pine() }], { license: "CC0-1.0", thumb: async () => { renders++; return png; } });
    expect(again).toMatchObject({ reused: true, entry: { id: "my/pine-tree" } });
    expect(renders).toBe(1);
    expect((await s.blobs.keys()).length).toBe(2);
  });
  it("needs a licence; a failed thumbnail is no thumbnail", async () => {
    const s = createMemoryStorage();
    expect(await importProjectModel(s.blobs, undefined, [{ name: "p.glb", blob: pine() }], { license: " " })).toEqual({ error: expect.stringContaining("licence") });
    const r = await importProjectModel(s.blobs, undefined, [{ name: "p.glb", blob: pine() }], { license: "CC0-1.0", thumb: async () => { throw new Error("no WebGL"); } });
    expect("error" in r ? r.error : r.entry.thumbKey).toBeUndefined();
  });
  it("stores the files of a move-to-library plan", async () => {
    const s = createMemoryStorage();
    const plan = planMoveToLibrary({ format: "dionysus.scene/1", files: { "a.glb": starterAssetDataUrl("pine")!, "b.glb": starterAssetDataUrl("pine")! }, objects: [{ id: "a", model: "a.glb" }, { id: "b", model: "b.glb" }] } as never, undefined);
    const entries = await storeMovedModels(s.blobs, plan.moves, async () => png);
    expect(entries.map((e) => e.id)).toEqual(["my/a"]);
    expect((await s.blobs.keys()).length).toBe(2);
  });
});

describe("models travel with the project", () => {
  it("the archive carries each model and its thumbnail once, under fresh keys", async () => {
    const src = createMemoryStorage();
    const r = await importProjectModel(src.blobs, undefined, [{ name: "pine.glb", blob: pine() }], { license: "CC0-1.0", thumb: async () => png });
    if ("error" in r) throw new Error(r.error);
    const p = setProjectSceneAsset(createProject("p"), r.entry);
    const sink = new BlobSink();
    const { manifest } = await exportProjectArchive(p, src.blobs, sink);
    expect(manifest.media.map((m) => m.key).sort()).toEqual([r.entry.file!.blobKey, r.entry.thumbKey!].sort());
    const dst = createMemoryStorage();
    const back = await importProjectArchive(dst, await readProjectArchive(sink.blob()), "copy");
    const e = back.sceneLibrary!["my/pine"];
    expect(e.model).toEqual(r.entry.model);
    expect(e.file!.blobKey).not.toBe(r.entry.file!.blobKey);
    expect((await dst.blobs.get(e.file!.blobKey))?.size).toBe(r.entry.file!.bytes);
    expect((await dst.blobs.get(e.thumbKey!))?.size).toBe(4);
  });
  it("the GC keeps model files and thumbnails", async () => {
    const s = createMemoryStorage();
    const r = await importProjectModel(s.blobs, undefined, [{ name: "pine.glb", blob: pine() }], { license: "CC0-1.0", thumb: async () => png });
    if ("error" in r) throw new Error(r.error);
    await s.blobs.put("orphan", new Blob(["x"]));
    await s.projects.save(setProjectSceneAsset(createProject("p"), r.entry));
    let t = 0;
    await collectUnusedBlobs(s, { now: () => t, locks: null });
    t = 2 * 24 * 3600_000;
    expect(await collectUnusedBlobs(s, { now: () => t, locks: null })).toBe(1);
    expect((await s.blobs.keys()).filter((k) => !k.startsWith("__gc")).sort()).toEqual([r.entry.file!.blobKey, r.entry.thumbKey!].sort());
  });
  it("reads the refs of scene versions stored before P110", async () => {
    const s = createMemoryStorage();
    await s.blobs.put("a/1", new Blob([JSON.stringify({ format: "dionysus.scene/1", objects: [], assets: { "x.glb": "my/x" } })], { type: SCENE_MIME }));
    const p: Project = { ...createProject("p"), assets: { a: { id: "a", kind: "scene", name: "S", versions: [{ id: "1", createdAt: "", media: { blobKey: "a/1", mime: SCENE_MIME }, provenance: { source: "import", inputs: [] } }, { id: "2", createdAt: "", media: { blobKey: "a/2", mime: SCENE_MIME, sceneAssets: sceneRefIds({}) }, provenance: { source: "import", inputs: [] } }] } } };
    expect(await readSceneRefs(p, s.blobs)).toEqual({ "a/1": ["my/x"] });
  });
});
