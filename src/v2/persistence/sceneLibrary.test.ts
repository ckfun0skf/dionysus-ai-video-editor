/**
 * Scene Phase 6 (#361): the project's 3D asset library travels with the project — project export carries each file
 * once (however many scenes use it), import gives it a fresh blob key, and the blob GC never collects it.
 */
import { describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { createProject, setProjectSceneAsset, type Project, type ProjectSceneAsset } from "../domain";
import { collectUnusedBlobs } from "./gc";
import { createMemoryStorage } from "./memory";
import { BlobSink, exportProjectArchive, importProjectArchive, readProjectArchive } from "./archive/projectArchive";

const well: ProjectSceneAsset = { id: "my/well", title: "Well", kind: "model", license: "CC0-1.0", file: { blobKey: "scene-library/well", name: "well.glb", mime: "model/gltf-binary", bytes: 4 } };
const ana: ProjectSceneAsset = { id: "my/ana", title: "Ana", kind: "character", license: "project building block", block: { objects: [{ id: "hero", model: "w.glb", character: {} }], assets: { "w.glb": "character-woman" } } };

describe("the project 3D asset library in storage", () => {
  it("exports each library file once and imports it under a fresh key", async () => {
    const src = createMemoryStorage();
    await src.blobs.put("scene-library/well", new Blob([new Uint8Array([1, 2, 3, 4])], { type: "model/gltf-binary" }));
    const p: Project = setProjectSceneAsset(setProjectSceneAsset(createProject("p"), well), ana);
    const sink = new BlobSink();
    const { manifest } = await exportProjectArchive(p, src.blobs, sink);
    expect(manifest.media.filter((m) => m.key === "scene-library/well")).toHaveLength(1);
    const dst = createMemoryStorage();
    const imported = await importProjectArchive(dst, await readProjectArchive(sink.blob()), "copy");
    const key = imported.sceneLibrary!["my/well"].file!.blobKey;
    expect(key).not.toBe("scene-library/well");
    expect((await dst.blobs.get(key))?.size).toBe(4);
    expect(imported.sceneLibrary!["my/ana"]).toEqual(ana);
  });
  it("the GC keeps library files", async () => {
    const storage = createMemoryStorage();
    await storage.blobs.put("scene-library/well", new Blob(["x"]));
    await storage.blobs.put("orphan", new Blob(["x"]));
    await storage.projects.save(setProjectSceneAsset(createProject("p"), well));
    let t = 0;
    await collectUnusedBlobs(storage, { now: () => t, locks: null });
    t = 2 * 24 * 3600_000;
    expect(await collectUnusedBlobs(storage, { now: () => t, locks: null })).toBe(1);
    expect(await storage.blobs.keys()).toContain("scene-library/well");
  });
});
