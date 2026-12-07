// @vitest-environment jsdom
/**
 * P104: the scene editor's UX as the scene type's workspace (P103). Guided start (Start page: choose a place, pick a
 * style, film a shot, watch it), one page at a time on desktop (tabs) and the same pages as phone tools, Style cards
 * and time of day, plain words on the event blocks, the Add menu by what people want (people, nature, shapes, then
 * files and code under Advanced), the scene timeline showing only what moves, and a one-tap way from the Shot view to
 * Arrange (direct manipulation). Everything that worked before stays reachable (the "all" panel keeps every section).
 */
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createProject, SAMPLE_SCENE, versionOfPlacement, type Project, type SceneDoc } from "../domain";
import { Engine, cmd } from "../engine";
import { callWords, isSampleScene, SceneEditor, type SceneTab } from "./SceneEditor";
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

describe("P104 scene workspace: guided start and pages", () => {
  it("desktop opens on Start: four steps, one page at a time, nothing of the long form until asked", async () => {
    const t = await openWs();
    expect(t.q('[data-testid="scene-editor"]')!.className).toMatch(/is-workspace/);
    expect(t.q('[data-testid="scene-stage"] [data-testid="program"]')).toBeTruthy();
    expect([...t.el.querySelectorAll('.v2-sed-tabs [role="tab"]')].map((x) => x.textContent)).toEqual(["Start", "Place", "Style", "Film", "Direct", "World", "Lights", "Settings"]);
    expect([...t.el.querySelectorAll(".v2-sed-steps li")].map((x) => x.getAttribute("data-step"))).toEqual(["template", "style", "shot", "play"]);
    // The untouched sample counts as no place, no style and no shot yet.
    expect(t.el.querySelectorAll(".v2-sed-steps li.is-done")).toHaveLength(0);
    expect(t.q('[data-testid="scene-form"]')!.textContent).not.toMatch(/Export supersampling|Shadow filter|Environment map/);
    // Watch it: plays from the clip's start.
    await t.click(t.button(/^Play$/, t.q(".v2-sed-steps")!));
    expect(t.plays()).toBe(1);
    expect(t.seeks).toHaveLength(1);
    t.done();
  });

  it("Choose a place replaces the untouched sample without asking (one undo step) and ticks step 1", async () => {
    const t = await openWs();
    expect(isSampleScene(t.work())).toBe(true);
    await t.click(t.button(/^Choose$/));
    expect(t.q('[role="tab"][aria-selected="true"]')!.textContent).toBe("Place");
    await t.click(t.q('[data-testid="scene-template-start"]'));
    expect(t.el.querySelector(".v2-confirm")).toBeNull();
    expect(t.work().objects.some((o) => o.character)).toBe(true);
    await t.click(t.button(/^Start$/));
    expect(t.q('.v2-sed-steps li[data-step="template"]')!.className).toMatch(/is-done/);
    await t.click(t.button(/^Undo$/));
    expect(t.work()).toEqual(SAMPLE_SCENE);
    t.done();
  });

  it("after a place, the scene timeline shows the cameras then the people and what moves; + N more shows the rest", async () => {
    const t = await openWs();
    await t.click(t.button(/^Choose$/));
    await t.click(t.q('[data-testid="scene-template-start"]'));
    const shown = t.tracks();
    const doc = t.work();
    const people = doc.objects.filter((o) => o.character).map((o) => o.name || o.id);
    expect(shown.length).toBeLessThan(doc.objects.length);
    expect(shown[0]).toBe("Camera");
    expect(people.every((n) => shown.includes(n))).toBe(true);
    expect(shown).not.toContain("Scene");
    const toggle = t.q('[data-testid="scene-tracks-toggle"]')!;
    expect(toggle.textContent).toMatch(/^\+ \d+ more$/);
    await t.click(toggle);
    expect(t.tracks().length).toBeGreaterThan(shown.length);
    expect(t.tracks()).toContain("Scene");
    expect(t.q('[data-testid="scene-tracks-toggle"]')!.textContent).toBe("Only what moves");
    t.done();
  });

  it("Style: one tap sets a style preset (one undo step); time of day lights the scene; fine-tuning below", async () => {
    const t = await openWs();
    await t.click(t.button(/^Style$/, t.q(".v2-sed-tabs")!));
    const cards = [...t.el.querySelectorAll('[role="radiogroup"][aria-label="Style"] [role="radio"]')];
    expect(cards.map((c) => c.textContent)).toEqual(["As made", "Anime cel", "Painterly", "Arcane-like", "Storybook", "Low-poly diorama"]);
    expect(cards[0].getAttribute("aria-checked")).toBe("true");
    await t.click(cards.find((c) => /Painterly/.test(c.textContent ?? "")));
    expect((t.work().world as Record<string, unknown>).style).toBe("painterly");
    await t.click(t.button(/^Dusk$/));
    expect(t.work().world).toBeTruthy();
    expect(t.q('[data-testid="scene-style-page"]')).toBeTruthy();
    expect(t.q('[data-testid="scene-form"]')!.textContent).toMatch(/Fine-tune the look/);
    expect(t.q('[data-testid="scene-form"]')!.textContent).toMatch(/Shadow filter/);
    await t.click(t.button(/^Undo$/)); await t.click(t.button(/^Undo$/));
    expect(t.work()).toEqual(SAMPLE_SCENE);
    t.done();
  });

  it("Settings holds name, length, background, cameras and export quality; the full form is still one tab away for older layouts", async () => {
    const t = await openWs();
    await t.click(t.button(/^Settings$/, t.q(".v2-sed-tabs")!));
    const f = t.q('[data-testid="scene-form"]')!.textContent!;
    for (const x of ["Name", "Planned length", "Background", "Export supersampling", "Cameras"]) expect(f).toContain(x);
    expect(f).not.toMatch(/Shadow filter/);
    t.done();
    const all = await openWs({ initialTab: "all" });
    const g = all.q('[data-testid="scene-form"]')!.textContent!;
    for (const x of ["Shadow filter", "Export supersampling", "Template", "Film a shot", "Direct", "Lights"]) expect(g).toContain(x);
    expect(all.q(".v2-sed-tabs")).toBeNull();
    all.done();
  });
});

describe("P104 scene workspace: plain words and direct manipulation", () => {
  it("event blocks say what happens in plain words (the call stays in the tooltip and the accessible name)", async () => {
    const t = await openWs();
    expect([...t.el.querySelectorAll(".v2-sed-block")].map((b) => b.textContent)).toEqual(["Move", "Move", "Mood", "Turn", "Fade", "Show / hide"]);
    expect(t.button(/^ball\.moveTo at 0\.5s for 1\.5s$/)!.title).toMatch(/^Move \(moveTo\)/);
    expect([callWords("walkTo"), callWords("lookAt"), callWords("setFooBar"), callWords("customThing")]).toEqual(["Walk", "Look", "Foo bar", "Custom thing"]);
    t.done();
  });

  it("the Add menu leads with people and nature; files and code are under Advanced", async () => {
    const t = await openWs();
    await t.click(t.button(/^Add$/));
    expect([...t.el.querySelectorAll(".v2-sed-addhead")].map((h) => h.textContent?.trim())).toEqual(["People", "Nature and weather", "Simple shapes", "Advanced"]);
    await t.click(t.q('[data-testid="scene-add-character"]'));
    expect(t.work().objects.at(-1)!.character).toBeTruthy();
    // Buildings, props and more opens the World page (the asset library).
    await t.click(t.button(/^Add$/));
    await t.click(t.button(/^Buildings, props and more/));
    expect(t.q('[role="tab"][aria-selected="true"]')!.textContent).toBe("World");
    t.done();
  });

  it("with something movable selected in the Shot view, one tap goes to Arrange", async () => {
    const t = await openWs();
    expect(t.q('[data-testid="scene-stage-hint"]')).toBeNull();
    await t.click(t.button(/^ball$/));
    expect(t.button(/^Shot \(camera view\)$/)!.getAttribute("aria-pressed")).toBe("true");
    await t.click(t.q('[data-testid="scene-stage-hint"]'));
    expect(t.button(/^Arrange \(edit view\)$/)!.getAttribute("aria-pressed")).toBe("true");
    expect(t.q('[data-testid="scene-stage"] [data-testid="scene-edit-view"]')).toBeTruthy();
    expect(t.q('[data-testid="scene-stage-hint"]')).toBeNull();
    // From an object's form, one button goes back to the scene's pages.
    await t.click(t.button(/^Scene$/, t.q(".v2-sed-panel")!));
    expect(t.q(".v2-sed-tabs")).toBeTruthy();
    t.done();
  });
});

describe("P104 scene workspace: phone", () => {
  it("a new scene opens with Get started; the guided tools come first and every old tool stays", async () => {
    const t = await openWs({ mobile: true });
    expect(t.q(".v2-sed-sheet")!.getAttribute("aria-label") ?? t.q(".v2-sed-sheet")!.textContent).toMatch(/Get started/);
    expect(t.q('[data-testid="scene-start"]')).toBeTruthy();
    expect(t.tools()).toEqual(["Start", "Add", "Place", "Style", "Film", "Direct", "World", "Camera", "Lights", "Settings"]);
    await t.click(t.button(/^Pick$/));
    expect(t.q('[data-testid="scene-style-page"]')).toBeTruthy();
    t.done();
  });

  it("an edited scene does not open the sheet by itself", async () => {
    const t = await openWs({ mobile: true, doc: { ...SAMPLE_SCENE, name: "Mine" } });
    expect(t.q('[data-testid="scene-start"]')).toBeNull();
    t.done();
  });
});
