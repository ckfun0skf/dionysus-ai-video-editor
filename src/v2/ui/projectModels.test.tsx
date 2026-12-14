// @vitest-environment jsdom
/**
 * P110: 3D models in the media library UI — the 3D tab of the phone picker shows the project's models; importing a
 * GLB (licence form, detected kind) adds it once; search and filters; the details name the scenes that use it; delete
 * warns with those scenes (Delete anyway, one undo step) and an unused model goes at once; New 3D scene with it.
 * The cleanup dialog offers unused models; the scene asset browser moves embedded models to the project library.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createProject, dataUrlToBytes, readModelFiles, modelEntry, sceneMediaRef, setProjectSceneAsset, starterAssetDataUrl, type Asset, type Project, type SceneDoc } from "../domain";
import { Engine } from "../engine";
import { createMemoryStorage } from "../persistence";
import { MediaPicker } from "./MediaPicker";
import { ProjectModels } from "./ProjectModels";
import { CleanupDialog } from "./CleanupDialog";
import { SceneAssetBrowser } from "./SceneAssetBrowser";

beforeAll(() => { (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
const btn = (el: Element, re: RegExp) => [...el.querySelectorAll("button")].find((b) => re.test(b.textContent ?? "") || re.test(b.getAttribute("aria-label") ?? "")) as HTMLButtonElement;
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const PINE = starterAssetDataUrl("pine")!;
const pineBytes = () => dataUrlToBytes(PINE)!;
const pineEntry = (title: string) => { const r = readModelFiles([{ name: "pine.glb", bytes: pineBytes() }]); if ("error" in r) throw new Error(r.error); return modelEntry(undefined, r, { title, license: "CC0-1.0" }, `scene-library/${title}`, "2026-12-01T00:00:00.000Z"); };
const scene = (id: string, name: string, assets: Record<string, string>): Asset => ({ id, kind: "scene", name, selectedVersionId: "v1", versions: [{ id: "v1", createdAt: "", media: sceneMediaRef(`${id}/v1`, { assets }), provenance: { source: "import", inputs: [] } }] });

function mountModels(p: Project, onNewScene = vi.fn()) {
  const engine = new Engine(p), storage = createMemoryStorage();
  const el = document.createElement("div"); document.body.appendChild(el);
  const root = createRoot(el);
  const render = () => root.render(<ProjectModels host={{ project: engine.getState().project, engine, blobs: storage.blobs }} onNewScene={onNewScene} />);
  engine.subscribe(() => act(render));
  act(render);
  return { el, engine, storage, root, onNewScene };
}

describe("P110 3D models in the media library", () => {
  it("the picker's 3D tab shows the models section", () => {
    const el = document.createElement("div"); document.body.appendChild(el);
    const root = createRoot(el);
    act(() => root.render(<MediaPicker title="Add media" onAdd={() => {}} onClose={() => {}} initialTab="scene" onCreateScene={() => {}} models={<p data-testid="models-here">models</p>} />));
    expect(el.querySelector('[data-testid="models-here"]')).not.toBeNull();
    act(() => btn(el, /^Video$/).click());
    expect(el.querySelector('[data-testid="models-here"]')).toBeNull();
    act(() => root.unmount());
  });

  it("imports a GLB with its licence, once", async () => {
    const { el, engine, root } = mountModels(createProject("p"));
    expect(el.textContent).toContain("No 3D models yet");
    const input = el.querySelector('[data-testid="model-import-input"]') as HTMLInputElement;
    const file = new File([pineBytes()], "Tall Pine.glb", { type: "model/gltf-binary" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    const form = el.querySelector('[data-testid="model-import-form"]')!;
    expect(form.textContent).toMatch(/prop · .* m/);
    expect((form.querySelector('select[aria-label="Model kind"]') as HTMLSelectElement).value).toBe("model");
    await act(async () => btn(form, /^Add to project$/).click());
    await flush();
    const lib = engine.getState().project.sceneLibrary!;
    expect(Object.values(lib)).toEqual([expect.objectContaining({ id: "my/tall-pine", title: "Tall Pine", kind: "model", license: "CC0-1.0", model: expect.objectContaining({ rig: "none" }) })]);
    expect(el.querySelector('[data-testid="model-details"]')?.textContent).toContain("Not used by any scene yet.");
    // The same file again is the same model.
    Object.defineProperty(input, "files", { value: [new File([pineBytes()], "again.glb")], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    await act(async () => btn(el.querySelector('[data-testid="model-import-form"]')!, /^Add to project$/).click());
    await flush();
    expect(Object.keys(engine.getState().project.sceneLibrary!)).toEqual(["my/tall-pine"]);
    expect(el.textContent).toContain("already in the project as “Tall Pine”");
    act(() => root.unmount());
  });

  it("searches, filters, shows who uses a model, and warns before deleting one in use", async () => {
    let p = [pineEntry("Pine"), { ...pineEntry("Oak"), id: "my/oak", file: { ...pineEntry("Oak").file!, hash: "other" } }].reduce((q, e) => setProjectSceneAsset(q, e), createProject("p"));
    p = { ...p, assets: { s1: scene("s1", "Village", { "p.glb": "my/pine" }), s2: scene("s2", "Forest", { "p.glb": "my/pine" }) } };
    const { el, engine, root, onNewScene } = mountModels(p);
    await flush();
    const tiles = () => [...el.querySelectorAll("[data-model]")].map((t) => t.getAttribute("data-model"));
    expect(tiles().sort()).toEqual(["my/oak", "my/pine"]);
    const search = el.querySelector('[data-testid="model-search"]') as HTMLInputElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "oak"); search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(tiles()).toEqual(["my/oak"]);
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, ""); search.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => (el.querySelector('[data-filter="character"]') as HTMLButtonElement).click());
    expect(tiles()).toEqual([]);
    act(() => (el.querySelector('[data-filter="all"]') as HTMLButtonElement).click());
    expect(el.querySelector('[data-model="my/pine"] .v2-model-uses')?.textContent).toBe("2");
    act(() => (el.querySelector('[data-model="my/pine"]') as HTMLButtonElement).click());
    expect(el.querySelector('[data-testid="model-usage"]')?.textContent).toBe("Used by 2 scenes (“Village”, “Forest”).");
    act(() => btn(el, /New 3D scene with it/).click());
    expect(onNewScene).toHaveBeenCalledWith(["my/pine"]);
    act(() => (el.querySelector('[data-testid="model-delete"]') as HTMLButtonElement).click());
    const confirm = el.querySelector('[data-testid="model-delete-confirm"]')!;
    expect(confirm.textContent).toContain("Used by 2 scenes (“Village”, “Forest”).");
    expect(engine.getState().project.sceneLibrary!["my/pine"]).toBeDefined();
    act(() => btn(confirm, /Delete anyway/).click());
    expect(engine.getState().project.sceneLibrary!["my/pine"]).toBeUndefined();
    // An unused model goes at once (one undo step).
    act(() => (el.querySelector('[data-model="my/oak"]') as HTMLButtonElement).click());
    act(() => (el.querySelector('[data-testid="model-delete"]') as HTMLButtonElement).click());
    expect(engine.getState().project.sceneLibrary).toBeUndefined();
    act(() => { engine.undo(); });
    expect(Object.keys(engine.getState().project.sceneLibrary!)).toEqual(["my/oak"]);
    act(() => root.unmount());
  });

  it("the cleanup dialog offers unused 3D models", async () => {
    let p = [pineEntry("Pine"), { ...pineEntry("Oak"), id: "my/oak" }].reduce((q, e) => setProjectSceneAsset(q, e), createProject("p"));
    p = { ...p, assets: { s1: scene("s1", "Village", { "p.glb": "my/pine" }) } };
    const engine = new Engine(p), storage = createMemoryStorage();
    const el = document.createElement("div"); document.body.appendChild(el);
    const root = createRoot(el);
    const onDone = vi.fn();
    act(() => root.render(<CleanupDialog engine={engine} project={p} blobs={storage.blobs} onClose={() => {}} onDone={onDone} />));
    await flush();
    const sec = el.querySelector('[aria-label="Unused 3D models"]')!;
    expect(sec.textContent).toContain("Oak · model");
    expect(sec.textContent).not.toContain("Pine");
    act(() => (sec.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
    act(() => btn(el, /^Remove \d+ items?$/).click());
    expect(onDone).toHaveBeenCalledWith(expect.stringContaining("1 3D model"));
    expect(Object.keys(engine.getState().project.sceneLibrary!)).toEqual(["my/pine"]);
    act(() => root.unmount());
  });

  it("the scene asset browser moves embedded models to the project library", async () => {
    const engine = new Engine(createProject("p")), storage = createMemoryStorage();
    let doc: SceneDoc = { format: "dionysus.scene/1", durationSec: 2, files: { "pine.glb": PINE }, library: { "pine.glb": { license: "CC0-1.0", title: "Pine" } }, objects: [{ id: "t", model: "pine.glb" }] } as SceneDoc;
    const edit = vi.fn(async (_l: string, fn: (d: SceneDoc) => { doc: SceneDoc } | SceneDoc) => { const r = fn(doc); doc = "doc" in r && (r as { doc?: SceneDoc }).doc ? (r as { doc: SceneDoc }).doc : r as SceneDoc; });
    const el = document.createElement("div"); document.body.appendChild(el);
    const root = createRoot(el);
    act(() => root.render(<SceneAssetBrowser doc={doc} edit={edit} host={{ project: engine.getState().project, engine, blobs: storage.blobs }} />));
    const box = el.querySelector('[data-testid="scene-move-to-library"]')!;
    expect(box.textContent).toContain("pine.glb");
    await act(async () => btn(box, /Move to project library/).click());
    await flush();
    expect(engine.getState().project.sceneLibrary!["my/pine"]).toMatchObject({ kind: "model", license: "CC0-1.0" });
    expect(doc.files).toBeUndefined();
    expect(doc.assets).toEqual({ "pine.glb": "my/pine" });
    expect(doc.objects).toEqual([{ id: "t", model: "pine.glb" }]);
    act(() => root.unmount());
  });
});
