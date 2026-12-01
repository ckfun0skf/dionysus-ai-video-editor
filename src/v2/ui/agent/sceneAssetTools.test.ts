// @vitest-environment jsdom
/**
 * Scene Phase 6 (#361): the asset library tools end to end through WebMCP — search_assets, use_asset (also batched),
 * save_asset (a character and a location from a scene, a file import with its licence, removal), Poly Haven on demand
 * (fetched once into the project library), reuse by name in a second scene without copying files, and the library's
 * files in project export.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject, parseScene, secondsToTicks as s, type Asset, type Project, type SceneDoc } from "../../domain";
import { cmd, Engine } from "../../engine";
import type { BlobStore } from "../../ports";
import { projectMediaKeys } from "../../persistence/archive/projectArchive";
import { bytesToDataUrl, makeCubeGlb } from "../cubeGlb";
import { agentStore, registerAgentTools, type ToolResponse } from "./webMcp";
import { resetSceneAgentSession } from "../../clipTypes/scene/agent";

const readBlob = (b: Blob) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });
const memBlobs = (): BlobStore & { m: Map<string, Blob> } => {
  const m = new Map<string, Blob>();
  return { m, async put(k, b) { Object.defineProperty(b, "text", { value: () => readBlob(b), configurable: true }); m.set(k, b); }, async get(k) { return m.get(k); }, async delete(k) { m.delete(k); }, async keys() { return [...m.keys()]; } };
};
function setup() {
  const v: Asset = { id: "v", kind: "video", name: "v", selectedVersionId: "v1", versions: [{ id: "v1", createdAt: "", media: { blobKey: "v", mime: "video/mp4", durationTicks: s(4) }, provenance: { source: "import", inputs: [] } }] };
  const e = new Engine(createProject("t"));
  e.dispatch([cmd.importAsset(v)]);
  e.dispatch(cmd.addAssetToTimeline("v", 0, undefined, "c1"));
  return e;
}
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
    if (pl) { const a = p.assets[pl.source.assetId]; const v = a.versions.find((x) => x.id === (pl.source as { versionId?: string }).versionId)!; return parseScene(await readBlob((await blobs.get(v.media.blobKey))!)).doc!; }
  }
  throw new Error("no clip");
};

beforeEach(() => { localStorage.clear(); agentStore.reset(); agentStore.setEnabled(true); resetSceneAgentSession(); });
afterEach(() => { agentStore.reset(); vi.unstubAllGlobals(); });

describe("Scene Phase 6 asset library tools", () => {
  it("search_assets needs no clip and answers compactly; use_asset adds by reference", async () => {
    const e = setup(), blobs = memBlobs(), call = host(e, blobs);
    const found = await call("search_assets", { query: "cottage" });
    expect(found.ok).toBe(true);
    expect(found.json.hits[0]).toEqual({ id: "house-cottage", title: "Stone cottage", kind: "model", tags: expect.any(Array), kb: expect.any(Number), from: "builtin", size: 6.6 });
    expect(found.text.length).toBeLessThan(2000);
    expect((await call("search_assets", { kind: "dragon" })).ok).toBe(false);
    const clipId = (await call("create_scene_clip", { durationSec: 4 })).json.clip.id;
    const before = e.getState().project;
    const r = await call("use_asset", { clipId, asset: "house-cottage", at: [0, -5] });
    expect(r.json).toMatchObject({ asset: "house-cottage", ids: ["house-cottage"], file: "house-cottage.glb" });
    const doc = await sceneOf(e.getState().project, blobs, clipId);
    expect(doc.assets).toEqual({ "house-cottage.glb": "house-cottage" });
    expect(doc.files).toBeUndefined();
    e.undo();
    expect(e.getState().project.assets).toEqual(before.assets);
    expect((await call("use_asset", { clipId, asset: "cotage" })).text).toMatch(/Close: .*house-cottage/);
  });

  it("save_asset keeps a character and a location; a second scene uses them by name without copying files", async () => {
    const e = setup(), blobs = memBlobs(), call = host(e, blobs);
    const a = (await call("create_scene_clip", { durationSec: 4 })).json.clip.id;
    const embedded = bytesToDataUrl(makeCubeGlb(), "model/gltf-binary");
    const built = await call("apply_scene_edits", { clipId: a, edits: [
      { tool: "use_asset", asset: "character-woman", id: "hero", at: [2, 1] },
      { tool: "use_asset", asset: "anim-walk" },
      { tool: "set_scene_object", objectId: "hero", props: { name: "Ana", character: { walk: "anim-walk" } } },
      { tool: "use_asset", asset: "tavern", id: "inn", at: [0, -6] },
      { tool: "add_scene_object", file: { name: "well.glb", dataUrl: embedded }, id: "well" },
    ] });
    expect(built.ok).toBe(true);
    const ana = await call("save_asset", { clipId: a, kind: "character", name: "Ana", objectId: "hero" });
    expect(ana.json).toMatchObject({ id: "my/ana", kind: "character", files: ["character-woman.glb", "anim-walk.glb"] });
    const loc = await call("save_asset", { clipId: a, kind: "location", name: "The Tavern", objects: ["inn", "well"] });
    expect(loc.json).toMatchObject({ id: "my/tavern", importedFiles: ["my/well"] });
    const lib = e.getState().project.sceneLibrary!;
    expect(Object.keys(lib).sort()).toEqual(["my/ana", "my/tavern", "my/well"]);
    expect(lib["my/well"].file?.blobKey).toMatch(/^scene-library\//);
    expect(blobs.m.has(lib["my/well"].file!.blobKey)).toBe(true);
    // Saving again under the same name replaces it.
    expect((await call("save_asset", { clipId: a, kind: "character", name: "ana", objectId: "hero" })).json.replaced).toBe(true);
    // The second scene: by name, nothing embedded.
    const b = (await call("create_scene_clip", { durationSec: 4 })).json.clip.id;
    expect((await call("apply_scene_edits", { clipId: b, edits: [{ tool: "use_asset", asset: "the tavern" }, { tool: "use_asset", asset: "Ana", at: [-1, 1] }] })).ok).toBe(true);
    const doc = await sceneOf(e.getState().project, blobs, b);
    expect(doc.files).toBeUndefined();
    expect(doc.objects.map((o) => o.id)).toEqual(expect.arrayContaining(["inn", "well", "ana"]));
    expect(doc.assets).toMatchObject({ "well.glb": "my/well", "tavern.glb": "tavern", "character-woman.glb": "character-woman" });
    expect(doc.animations?.["anim-walk"]?.file).toBe("anim-walk.glb");
    // search_assets lists the project's own first, by name.
    expect((await call("search_assets", { source: "project", kind: "location" })).json.hits).toEqual([expect.objectContaining({ id: "my/tavern", title: "The Tavern", from: "project" })]);
    // Project export carries each library file once.
    expect([...projectMediaKeys(e.getState().project).keys()]).toContain(lib["my/well"].file!.blobKey);
  });

  it("save_asset imports a file with its licence (no clip needed) and removes an asset; bad input changes nothing", async () => {
    const e = setup(), blobs = memBlobs(), call = host(e, blobs);
    const dataUrl = bytesToDataUrl(makeCubeGlb(), "model/gltf-binary");
    expect((await call("save_asset", { kind: "model", name: "Crate", file: { name: "crate.glb", dataUrl } })).text).toMatch(/licence/);
    expect(e.getState().project.sceneLibrary).toBeUndefined();
    const r = await call("save_asset", { kind: "model", name: "Crate", file: { name: "crate.glb", dataUrl }, license: "CC-BY-4.0", author: "Someone" });
    expect(r.json).toMatchObject({ id: "my/crate", kind: "model" });
    expect(e.getState().project.sceneLibrary?.["my/crate"]).toMatchObject({ license: "CC-BY-4.0", author: "Someone", file: { name: "crate.glb", mime: "model/gltf-binary" } });
    expect((await call("save_asset", { remove: "my/crate" })).ok).toBe(true);
    expect(e.getState().project.sceneLibrary).toBeUndefined();
    expect((await call("save_asset", { remove: "my/crate" })).ok).toBe(false);
    expect((await call("save_asset", { kind: "location", name: "x" })).text).toMatch(/clipId/);
  });

  it("Poly Haven on demand: search, then use_asset fetches it once into the project library with its credit", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      if (url.endsWith("/assets?t=hdris")) return new Response(JSON.stringify({ misty_dawn: { name: "Misty Dawn", categories: ["skies"], tags: ["dawn", "fog"], download_count: 5 }, noon: { name: "Noon", tags: ["sun"] } }));
      if (url.endsWith("/info/misty_dawn")) return new Response(JSON.stringify({ name: "Misty Dawn", type: 0, authors: { "A. Author": "All" }, categories: ["skies"] }));
      if (url.endsWith("/files/misty_dawn")) return new Response(JSON.stringify({ hdri: { "1k": { hdr: { url: "https://dl.polyhaven.org/misty_dawn_1k.hdr", size: 3 } } } }));
      if (url.endsWith("misty_dawn_1k.hdr")) return new Response(new Uint8Array([1, 2, 3]));
      return new Response("", { status: 404 });
    });
    const e = setup(), blobs = memBlobs(), call = host(e, blobs);
    const found = await call("search_assets", { source: "polyhaven", query: "dawn", kind: "hdri" });
    expect(found.json.hits).toEqual([{ id: "polyhaven/misty_dawn", title: "Misty Dawn", kind: "hdri", tags: expect.any(Array) }]);
    const clipId = (await call("create_scene_clip", {})).json.clip.id;
    expect((await call("use_asset", { clipId, asset: "polyhaven/misty_dawn" })).ok).toBe(true);
    expect(e.getState().project.sceneLibrary?.["polyhaven/misty_dawn"]).toMatchObject({ kind: "hdri", license: "CC0-1.0", author: "A. Author", source: "https://polyhaven.com/a/misty_dawn", file: { name: "misty_dawn.hdr", bytes: 3 } });
    const doc = await sceneOf(e.getState().project, blobs, clipId);
    expect(doc.world?.environment).toEqual({ file: "polyhaven-misty_dawn.hdr", background: true });
    const n = calls.length;
    expect((await call("use_asset", { clipId, asset: "polyhaven/misty_dawn", background: false })).ok).toBe(true);
    expect(calls.length).toBe(n);
    expect((await call("use_asset", { clipId, asset: "polyhaven/nope" })).ok).toBe(false);
  });
});
