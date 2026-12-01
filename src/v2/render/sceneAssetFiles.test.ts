/**
 * Scene Phase 6 (#361): the player loads a scene's asset refs — built-in files from the app, project files from the
 * blob store — once each, only the ones the scene uses, and keeps the resolved scene the same object.
 */
import { describe, expect, it } from "vitest";
import { emptyScene, findSceneAsset, placeSceneAsset, type SceneDoc, type SceneLibraryStore } from "../domain";
import { builtinAssetUrl, SceneAssetFiles } from "./sceneAssetFiles";

const scene = (...ids: string[]): SceneDoc => ids.reduce((d, id) => { const r = placeSceneAsset(d, findSceneAsset(id, lib)!); if ("error" in r) throw new Error(r.error); return r.doc; }, emptyScene());
const lib: SceneLibraryStore = { "my/well": { id: "my/well", title: "Well", kind: "model", license: "CC0-1.0", file: { blobKey: "scene-library/w", name: "well.glb", mime: "model/gltf-binary", bytes: 3 } } };

function setup() {
  const fetched: string[] = [], read: string[] = [];
  const files = new SceneAssetFiles({
    library: () => lib,
    blobs: { get: async (k) => { read.push(k); return k === "scene-library/w" ? new Blob([new Uint8Array([1, 2, 3])]) : undefined; } },
    fetch: async (url) => { fetched.push(url); return url.includes("missing") ? new Response("", { status: 404 }) : new Response(new Uint8Array([7, 8])); },
  });
  return { files, fetched, read };
}

describe("SceneAssetFiles", () => {
  it("loads only the files the scene uses, once, and fills them in as data: URLs", async () => {
    const { files, fetched, read } = setup();
    const d = scene("cart", "my/well");
    const r = files.resolve(d);
    expect(r.doc).toBe(d);
    const done = await r.ready!;
    expect(fetched).toEqual([builtinAssetUrl("assets/scene/town/cart.glb")]);
    expect(read).toEqual(["scene-library/w"]);
    expect(done.files).toEqual({ "cart.glb": "data:model/gltf-binary;base64,Bwg=", "my-well.glb": "data:model/gltf-binary;base64,AQID" });
    expect(done.assets).toEqual(d.assets);
    // Now at once, the same object, and nothing is read again (another scene with the same asset neither).
    const again = files.resolve(d);
    expect(again.ready).toBeUndefined();
    expect(again.doc).toBe(done);
    expect(files.resolve(d).doc).toBe(done);
    await files.resolve(scene("cart")).ready;
    expect(fetched).toHaveLength(1);
    expect(files.loadedBytes).toBe(5);
  });
  it("a scene without refs is returned as it is; a file that can't be loaded is left out", async () => {
    const { files } = setup();
    const plain = emptyScene();
    expect(files.resolve(plain)).toEqual({ doc: plain });
    const d = { ...scene("cart"), assets: { "x.glb": "my/missing", "cart.glb": "cart" } };
    const out = await files.resolve(d).ready!;
    expect(Object.keys(out.files ?? {})).toEqual(["cart.glb"]);
  });
  it("embedded files win over a ref of the same name", () => {
    const { files, fetched } = setup();
    const d = { ...scene("cart"), files: { "cart.glb": "data:own" } };
    expect(files.resolve(d)).toEqual({ doc: d });
    expect(fetched).toEqual([]);
  });
});
