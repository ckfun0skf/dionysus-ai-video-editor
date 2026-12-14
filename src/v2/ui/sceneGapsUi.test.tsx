// @vitest-environment jsdom
/**
 * P105 / P106 (scene gaps) in the scene workspace: split the clip into shot clips from the Film page; framing guides
 * (menu, Shot view overlay, kept in the scene's "editor") and the Arrange viewfinder setting.
 */
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createProject, SAMPLE_SCENE, versionOfPlacement, type Project, type SceneDoc } from "../domain";
import { Engine, cmd } from "../engine";
import { SceneEditor, type SceneTab } from "./SceneEditor";
import { cachedSceneDoc, sceneAsset } from "./sceneAsset";
import { memorySceneDrafts } from "./sceneDrafts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const S = 120_000;
const readText = (b: Blob) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsText(b); });
const memBlobs = () => {
  const m = new Map<string, Blob & { text(): Promise<string> }>();
  return { m, put: async (k: string, b: Blob) => { const t = await readText(b); m.set(k, Object.assign(b, { text: async () => t })); }, get: async (k: string) => m.get(k), delete: async () => undefined, keys: async () => [...m.keys()] };
};
const clip = (p: Project) => p.compositions[p.rootCompositionId].tracks.flatMap((t) => t.placements)[0];
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });

async function openWs(opts: { mobile?: boolean; doc?: SceneDoc; initialTab?: SceneTab | "all" } = {}) {
  const blobs = memBlobs();
  const asset = await sceneAsset(blobs, opts.doc ?? SAMPLE_SCENE);
  const e = new Engine(createProject("scene"));
  e.dispatch([cmd.importAsset(asset), cmd.addSceneClip(asset.id, 0, 5 * S, "sc")]);
  const el = document.createElement("div"); document.body.appendChild(el);
  const root = createRoot(el);
  const previews: [string, SceneDoc | undefined][] = [];
  const seeks: number[] = [];
  let plays = 0;
  const draw = () => { const p = e.getState().project; root.render(<SceneEditor engine={e} project={p} placement={clip(p)} blobs={blobs as never} mobile={!!opts.mobile} time={0} playing={false} onSeek={(t) => seeks.push(t)} onTogglePlay={() => { plays++; }} onClose={() => undefined}
    onPreview={(k, d) => previews.push([k, d])} drafts={memorySceneDrafts()} preview={<canvas data-testid="program" />} initialTab={opts.initialTab} />); };
  const unsub = e.subscribe(draw);
  await act(async () => draw()); await settle();
  const q = (sel: string) => el.querySelector(sel) as HTMLElement | null;
  const button = (re: RegExp, scope: ParentNode = el) => [...scope.querySelectorAll("button")].find((b) => re.test(b.getAttribute("aria-label") ?? "") || re.test((b.textContent ?? "").trim()));
  const click = async (b: Element | null | undefined) => { expect(b).toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await settle(); };
  const work = () => previews.at(-1)?.[1] ?? cachedSceneDoc(versionOfPlacement(e.getState().project, clip(e.getState().project))?.media.blobKey)!;
  const tracks = () => [...el.querySelectorAll(".v2-sed-tname span")].map((x) => x.textContent);
  const tools = () => [...el.querySelectorAll(".v2-sed-ctx .v2-tool")].map((b) => b.textContent);
  const done = () => { unsub(); act(() => root.unmount()); el.remove(); };
  return { e, el, q, button, click, work, tracks, tools, seeks, plays: () => plays, done };
}

const SHOTS: SceneDoc = {
  ...SAMPLE_SCENE,
  world: { ...SAMPLE_SCENE.world, cameras: [{ id: "wide", position: [0, 2, 8], lookAt: [0, 0.5, 0] }, { id: "close", position: [0, 1, 2], lookAt: [0, 0.5, 0] }] },
  shots: [{ at: 0, camera: "wide" }, { at: 2, camera: "close" }, { at: 3.5, camera: "wide" }],
} as SceneDoc;
const all = (p: Project) => p.compositions[p.rootCompositionId].tracks.flatMap((t) => t.placements);

describe("P106 framing guides in the scene editor", () => {
  it("the Guides menu turns guides on in the scene's editor block and draws them over the Shot view only", async () => {
    const t = await openWs();
    expect(t.q('[data-testid="scene-guides"]')).toBeNull();
    await t.click(t.q('[data-testid="scene-guides-button"]'));
    await t.click(t.q('[data-guide="thirds"]'));
    await t.click(t.q('[data-guide="title-safe"]'));
    expect(t.work().editor).toEqual({ guides: ["thirds", "title-safe"] });
    const svg = t.q('[data-testid="scene-stage"] [data-testid="scene-guides"]')!;
    expect(svg.getAttribute("data-guides")).toBe("thirds title-safe");
    // Arrange hides the overlay (the viewfinder draws the guides there).
    await t.click(t.button(/^Arrange \(edit view\)$/));
    expect(t.q('[data-testid="scene-guides"]')).toBeNull();
    await t.click(t.button(/^Shot \(camera view\)$/));
    expect(t.q('[data-testid="scene-guides"]')).toBeTruthy();
    // The viewfinder setting, and off again: the editor block goes away (the scene is as before).
    await t.click(t.q('[data-guide="viewfinder"]'));
    expect(t.work().editor).toEqual({ guides: ["thirds", "title-safe"], viewfinder: false });
    await t.click(t.q('[data-guide="viewfinder"]'));
    await t.click(t.q('[data-guide="thirds"]'));
    await t.click(t.q('[data-guide="title-safe"]'));
    expect(t.work().editor).toBeUndefined();
    t.done();
  });
});

describe("P105 shot clips from the Film page", () => {
  it("splits the clip into one clip per shot; the editor keeps editing its clip", async () => {
    const t = await openWs({ doc: SHOTS, initialTab: "shot" });
    expect(t.q('[data-testid="scene-shot-clips"]')!.textContent).toMatch(/3 shots/);
    await t.click(t.q('[data-testid="scene-split-shots"]'));
    const p = t.e.getState().project;
    expect(all(p).map((x) => [x.startTicks / S, x.durationTicks / S, x.sourceInTicks / S, x.sceneShot?.camera])).toEqual([[0, 2, 0, "wide"], [2, 1.5, 2, "close"], [3.5, 1.5, 3.5, "wide"]]);
    expect(t.q('[data-testid="scene-shot-clips"]')!.textContent).toMatch(/one of 3 shot clips/);
    expect(t.q('[data-testid="scene-split-shots"]')).toBeNull();
    t.done();
  });
});
