// @vitest-environment jsdom
/**
 * P110: the 3D model tools end to end through WebMCP — import_model (a data: URL with its licence; the same file again
 * is reused), list_project_models (metadata and the scenes that use it), new_scene_with_models and use_asset in a
 * second scene (one file, two scenes), delete_model refused while in use (force deletes), list_unused_assets /
 * delete_assets with models, and move_to_project_library for a scene's embedded files.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject, parseScene, starterAssetDataUrl, type Project, type SceneDoc } from "../../domain";
import { Engine } from "../../engine";
import type { BlobStore } from "../../ports";
import { agentStore, registerAgentTools, type ToolResponse } from "./webMcp";
import { resetSceneAgentSession } from "../../clipTypes/scene/agent";

const readBlob = (b: Blob) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });
const memBlobs = (): BlobStore & { m: Map<string, Blob> } => {
  const m = new Map<string, Blob>();
  return { m, async put(k, b) { Object.defineProperty(b, "text", { value: () => readBlob(b), configurable: true }); m.set(k, b); }, async get(k) { return m.get(k); }, async delete(k) { m.delete(k); }, async keys() { return [...m.keys()]; } };
};
function host(e: Engine, blobs: BlobStore) {
  const defs = new Map<string, { execute: (i: Record<string, unknown>) => Promise<ToolResponse> }>();
  registerAgentTools(e, { registerTool: (t) => { defs.set(t.name, t); return undefined; }, unregisterTool: (n) => defs.delete(n) }, { blobs });
  return async (name: string, input: Record<string, unknown>) => {
    const r = await defs.get(name)!.execute(input);
    const text = (r.content[0] as { text: string }).text;
    return { ok: !r.isError, text, json: (() => { try { return JSON.parse(text); } catch { return undefined; } })() };
  };
}
const sceneOf = async (p: Project, blobs: BlobStore, clipId: string): Promise<SceneDoc> => {
  for (const c of Object.values(p.compositions)) {
    const pl = c.tracks.flatMap((t) => t.placements).find((x) => x.id === clipId);
    if (pl) { const a = p.assets[pl.source.assetId]; const v = a.versions.find((x) => x.id === pl.source.versionId)!; return parseScene(await readBlob((await blobs.get(v.media.blobKey))!)).doc!; }
  }
  throw new Error("no clip");
};
const PINE = starterAssetDataUrl("pine")!;

beforeEach(() => { localStorage.clear(); agentStore.reset(); agentStore.setEnabled(true); resetSceneAgentSession(); });
afterEach(() => { agentStore.reset(); vi.unstubAllGlobals(); });

describe("P110 3D model tools", () => {
  it("imports a model once, uses it in two scenes, and guards its deletion", async () => {
    const e = new Engine(createProject("t")), blobs = memBlobs(), call = host(e, blobs);
    expect((await call("import_model", { files: [{ name: "pine.glb", dataUrl: PINE }] })).text).toContain("license");
    const imp = await call("import_model", { files: [{ name: "pine.glb", dataUrl: PINE }], name: "Tall pine", license: "CC0-1.0", author: "Dionysus", tags: ["tree"] });
    expect(imp.ok).toBe(true);
    expect(imp.json).toMatchObject({ id: "my/tall-pine", kind: "model", summary: expect.stringContaining("prop") });
    const again = await call("import_model", { files: [{ name: "copy.glb", dataUrl: PINE }], license: "CC0-1.0" });
    expect(again.json).toMatchObject({ id: "my/tall-pine", reused: true });
    expect([...blobs.m.keys()].filter((k) => k.startsWith("scene-library/"))).toHaveLength(1);

    const one = await call("new_scene_with_models", { models: ["Tall pine"], atSec: 0 });
    expect(one.ok).toBe(true);
    expect(one.json.objects).toEqual(["tall-pine"]);
    const second = (await call("create_scene_clip", { durationSec: 3, atSec: 6 })).json.clip.id;
    expect((await call("use_asset", { clipId: second, asset: "my/tall-pine", at: [1, 0] })).ok).toBe(true);
    const doc2 = await sceneOf(e.getState().project, blobs, second);
    expect(doc2.assets).toEqual({ "my-tall-pine.glb": "my/tall-pine" });
    expect(doc2.files).toBeUndefined();

    const list = await call("list_project_models", { kind: "model" });
    expect(list.json.models).toEqual([expect.objectContaining({ id: "my/tall-pine", rig: "none", license: "CC0-1.0", usedBy: expect.arrayContaining([expect.any(String), expect.any(String)]) })]);
    expect(list.json.models[0].usedBy).toHaveLength(2);
    expect((await call("list_project_models", { query: "dragon" })).json.models).toEqual([]);

    const refused = await call("delete_model", { id: "my/tall-pine" });
    expect(refused.ok).toBe(false);
    expect(refused.text).toMatch(/Used by 2 scenes/);
    expect((await call("save_asset", { remove: "my/tall-pine" })).text).toMatch(/Used by 2 scenes/);
    expect((await call("list_unused_assets", {})).json.models).toBeUndefined();
    const forced = await call("delete_model", { id: "Tall pine", force: true });
    expect(forced.json).toMatchObject({ removed: "my/tall-pine", warning: expect.stringContaining("Used by 2 scenes") });
    expect(e.getState().project.sceneLibrary).toBeUndefined();
    e.undo();
    expect(e.getState().project.sceneLibrary?.["my/tall-pine"]).toBeDefined();
  });

  it("offers unused models to clean up", async () => {
    const e = new Engine(createProject("t")), blobs = memBlobs(), call = host(e, blobs);
    await call("import_model", { files: [{ name: "pine.glb", dataUrl: PINE }], license: "CC0-1.0" });
    const unused = await call("list_unused_assets", {});
    expect(unused.json.models).toEqual([{ id: "my/pine", title: "pine", kind: "model", kb: expect.any(Number) }]);
    expect((await call("delete_assets", { models: ["my/nope"] })).ok).toBe(false);
    expect((await call("delete_assets", { models: ["my/pine"] })).json).toMatchObject({ removedModels: 1 });
    expect(e.getState().project.sceneLibrary).toBeUndefined();
  });

  it("moves a scene's embedded models to the project library; the scene keeps the file names", async () => {
    const e = new Engine(createProject("t")), blobs = memBlobs(), call = host(e, blobs);
    const clipId = (await call("create_scene_clip", { durationSec: 3 })).json.clip.id;
    expect((await call("set_scene_library", { clipId, starter: "pine" })).ok).toBe(true);
    const before = await sceneOf(e.getState().project, blobs, clipId);
    expect(Object.keys(before.files ?? {})).toContain("pine.glb");
    const r = await call("move_to_project_library", { clipId });
    expect(r.ok).toBe(true);
    expect(r.json.moved).toEqual([{ file: "pine.glb", id: expect.stringMatching(/^my\//) }]);
    const after = await sceneOf(e.getState().project, blobs, clipId);
    expect(after.files?.["pine.glb"]).toBeUndefined();
    expect(after.assets?.["pine.glb"]).toBe(r.json.moved[0].id);
    const lib = e.getState().project.sceneLibrary!;
    expect(lib[r.json.moved[0].id]).toMatchObject({ kind: "model", license: "CC0-1.0", author: "Dionysus" });
    expect((await call("move_to_project_library", { clipId })).ok).toBe(false);
    expect((await call("list_project_models", {})).json.models[0].usedBy).toHaveLength(1);
  });
});
