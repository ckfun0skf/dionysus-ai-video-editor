// @vitest-environment jsdom
/**
 * P76 (Phase 2 step 2.3): the scene editor. Tracks and blocks come from the scene; selecting a block or a track opens
 * its form; every committed edit is ONE step of the editor's own undo (P80: nothing is stored until Save, which
 * replaces the current version or adds a new one as ONE project undo step); the preview shows the unsaved scene at
 * once and keeps the clip's page when only events or properties changed.
 */
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createProject, SAMPLE_SCENE, stateAt, versionOfPlacement, type Placement, type Project, type SceneDoc, type Track } from "../domain";
import { Engine, cmd } from "../engine";
import { clipRendererFor, type ClipFrameHost } from "../render/clipRenderers";
import { SceneEditor, type SceneSel } from "./SceneEditor";
import { ScenePanel } from "./ScenePanel";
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
const shownDoc = (p: Project) => cachedSceneDoc(versionOfPlacement(p, clip(p))?.media.blobKey)!;

async function open(opts: { mobile?: boolean; initialSel?: SceneSel; time?: number } = {}) {
  const blobs = memBlobs();
  const asset = await sceneAsset(blobs, SAMPLE_SCENE);
  const e = new Engine(createProject("scene"));
  e.dispatch([cmd.importAsset(asset), cmd.addSceneClip(asset.id, 0, 5 * S, "sc")]);
  const el = document.createElement("div"); document.body.appendChild(el);
  const root = createRoot(el);
  const primed: [string, SceneDoc][] = [];
  const previews: [string, SceneDoc | undefined][] = [];
  const seeks: number[] = [];
  let closed = 0;
  const draw = () => { const p = e.getState().project; root.render(<SceneEditor engine={e} project={p} placement={clip(p)} blobs={blobs as never} mobile={!!opts.mobile} time={opts.time ?? 0} playing={false} onSeek={(t) => seeks.push(t)} onTogglePlay={() => undefined} onClose={() => { closed++; }} onPrime={(k, d) => primed.push([k, d])} onPreview={(k, d) => previews.push([k, d])} initialSel={opts.initialSel} drafts={memorySceneDrafts()} />); };
  const unsub = e.subscribe(draw);
  await act(async () => draw()); await settle();
  const q = <T extends Element = HTMLElement>(sel: string) => el.querySelector<T & Element>(sel) as unknown as T;
  const button = (re: RegExp) => [...el.querySelectorAll("button")].find((b) => re.test(b.getAttribute("aria-label") ?? "") || re.test((b.textContent ?? "").trim()))!;
  const field = (label: string) => [...el.querySelectorAll<HTMLLabelElement>(".v2-sed-field")].find((l) => l.querySelector("span")?.textContent === label)!.querySelector<HTMLInputElement & HTMLSelectElement>("input,select")!;
  const typeIn = async (input: HTMLInputElement, v: string) => {
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, v); input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { input.focus(); input.blur(); });
    await settle();
  };
  const choose = async (select: HTMLSelectElement, v: string) => {
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!; set.call(select, v); select.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
  };
  const click = async (b: Element) => { await act(async () => { (b as HTMLElement).click(); }); await settle(); };
  const done = () => { unsub(); act(() => root.unmount()); el.remove(); };
  /** The editor's scene: the unsaved work the preview shows, else the stored scene. */
  const work = () => previews.at(-1)?.[1] ?? shownDoc(e.getState().project);
  const undo = () => click(button(/^Undo$/));
  const save = async (choice: "replace" | "new") => { await click(button(/^Save$/)); await click(el.querySelector(`[data-choice="${choice}"]`)!); };
  return { e, blobs, asset, el, q, button, field, typeIn, choose, click, primed, previews, seeks, closed: () => closed, done, work, undo, save };
}

describe("P76 scene editor", () => {
  it("draws the Scene and Camera tracks first, one track per object and per light, and events as blocks labelled with their call", async () => {
    const t = await open();
    const names = [...t.el.querySelectorAll(".v2-sed-tname span")].map((x) => x.textContent);
    expect(names).toEqual(["Scene", "Camera", "floor", "ball", "cube", "sign", "Light 1", "Light 2"]); // P81b: Scene settings, Camera, objects, lights
    const blocks = [...t.el.querySelectorAll(".v2-sed-block")].map((b) => b.textContent);
    expect(blocks).toEqual(["moveTo", "moveTo", "setMood", "rotation", "opacity", "visible"]);
    expect(t.q('[data-testid="scene-form"]')).toBeTruthy();
    expect(t.button(/^ball\.moveTo at 0\.5s for 1\.5s$/)).toBeTruthy();
    // Every button in the editor is at least 44 px tall in CSS (checked in Chrome for the screenshots); here: the blocks.
    for (const b of t.el.querySelectorAll<HTMLElement>(".v2-sed-block")) expect(parseFloat(b.style.width)).toBeGreaterThanOrEqual(44);
    t.done();
  });

  it("edits stay in the editor (one step of its own undo each); Save as new version stores ONE version in ONE project undo step", async () => {
    const t = await open();
    const v0 = t.asset.versions[0].id, p0 = t.e.getState().project;
    await t.click(t.button(/^ball\.moveTo at 0\.5s/));
    expect(t.q('[data-testid="event-form"]').textContent).toMatch(/ball\.moveTo/);
    await t.typeIn(t.field("At (s)"), "1.2");
    expect(t.work().events![1]).toMatchObject({ at: 1.2, call: "moveTo" });
    await t.typeIn(t.field("Duration (s)"), "0.5");
    await t.choose(t.field("Ease"), "outBack");
    let p = t.e.getState().project;
    expect(p.assets[t.asset.id].versions).toHaveLength(1); // nothing stored yet
    expect(p).toBe(p0); // the project is untouched (no project undo step)
    expect(t.work().events![1]).toMatchObject({ at: 1.2, dur: 0.5, ease: "outBack" });
    expect(t.el.querySelector(".v2-sed-ver")!.textContent).toBe("v1 · edited");
    // The editor's undo / redo: three gestures, three steps.
    await t.undo();
    expect(t.work().events![1]).toMatchObject({ at: 1.2, dur: 0.5, ease: "inOutCubic" });
    await t.click(t.button(/^Redo$/));
    expect(t.work().events![1]).toMatchObject({ ease: "outBack" });
    await t.save("new");
    p = t.e.getState().project;
    expect(p.assets[t.asset.id].versions).toHaveLength(2);
    expect(shownDoc(p).events![1]).toMatchObject({ at: 1.2, dur: 0.5, ease: "outBack" });
    expect(t.primed.at(-1)![1]).toBe(shownDoc(p));
    expect(p.settings.versionSaveMode ?? "new").toBe("new");
    expect(t.el.querySelector(".v2-sed-ver")!.textContent).toBe("v2");
    expect(t.el.querySelector('[role="status"]')!.textContent).toMatch(/Saved as v2/);
    expect(t.button(/^Save$/).hasAttribute("disabled")).toBe(true);
    // One project undo removes the save.
    t.e.undo(); await settle();
    p = t.e.getState().project;
    expect(p.assets[t.asset.id].versions.map((v) => v.id)).toEqual([v0]);
    expect(shownDoc(p)).toEqual(SAMPLE_SCENE);
    t.done();
  });

  it("Save → Replace current overwrites the shown version (no new version); one project undo puts the old scene back", async () => {
    const t = await open({ initialSel: { kind: "object", id: "cube" } });
    const key0 = t.asset.versions[0].media.blobKey;
    const x = t.el.querySelectorAll<HTMLInputElement>('[data-testid="object-form"] .v2-sed-vec')[0].querySelector("input")!;
    await t.typeIn(x, "-2");
    const y = t.el.querySelectorAll<HTMLInputElement>('[data-testid="object-form"] .v2-sed-vec')[0].querySelectorAll("input")[1];
    await t.typeIn(y, "1");
    await t.click(t.button(/^Save$/));
    const box = t.q('[aria-label="Save scene"]');
    expect(box.textContent).toMatch(/Replace current.*Overwrite v1.*Save as new version.*add v2/s);
    await t.click(box.querySelector('[data-choice="replace"]')!);
    const p = t.e.getState().project;
    expect(p.assets[t.asset.id].versions).toHaveLength(1);
    expect(p.assets[t.asset.id].versions[0].media.blobKey).not.toBe(key0);
    expect(shownDoc(p).objects[2].position).toEqual([-2, 1, -0.5]);
    expect(p.settings.versionSaveMode).toBe("replace");
    t.e.undo(); await settle();
    expect(t.e.getState().project.assets[t.asset.id].versions[0].media.blobKey).toBe(key0);
    t.done();
  });

  it("adds and deletes objects and events; renames an object (its events follow)", async () => {
    const t = await open({ time: 1.5 * S });
    await t.click(t.button(/^Add object$/));
    await t.click([...t.el.querySelectorAll('[role="menuitem"]')].find((b) => /torus/i.test(b.textContent ?? ""))!);
    let d = t.work();
    expect(d.objects.at(-1)).toMatchObject({ id: "torus", shape: "torus" });
    expect(t.q('[data-testid="object-form"]').textContent).toMatch(/torus/);
    await t.click(t.button(/^Add event to torus$/));
    d = t.work();
    expect(d.events!.at(-1)).toMatchObject({ at: 1.5, obj: "torus", call: "moveTo", dur: 1 });
    expect(t.q('[data-testid="event-form"]').textContent).toMatch(/torus\.moveTo/);
    await t.choose(t.field("Call"), "color");
    expect(t.work().events!.at(-1)).toMatchObject({ call: "color", args: { value: expect.stringMatching(/^#/) } });
    await t.click(t.button(/^Delete$/));
    expect(t.work().events).toHaveLength(6);
    await t.click(t.button(/^ball$/));
    await t.typeIn(t.field("Id"), "orb");
    d = t.work();
    expect(d.objects[1].id).toBe("orb");
    expect(d.events!.filter((e) => e.obj === "orb").map((e) => e.call)).toEqual(["moveTo", "setMood"]);
    await t.click(t.button(/^Delete object$/));
    d = t.work();
    expect(d.objects.map((o) => o.id)).toEqual(["floor", "cube", "sign", "torus"]);
    expect(t.el.querySelector('[role="status"]')!.textContent).toMatch(/Deleted “orb” and 2 events/);
    // Nothing stored; six steps of the editor's undo (add, add event, call, delete event, rename, delete object).
    expect(t.e.getState().project.assets[t.asset.id].versions).toHaveLength(1);
    for (let i = 0; i < 6; i++) await t.undo();
    expect(t.work()).toEqual(SAMPLE_SCENE);
    expect(t.button(/^Undo$/).hasAttribute("disabled")).toBe(true);
    t.done();
  });

  it("the ruler seeks in scene time; Escape closes; the Scene tab opens the editor; the phone editor is full screen", async () => {
    const t = await open({ mobile: true });
    expect(t.q(".v2-scene-editor").className).toMatch(/is-phone/);
    expect(t.button(/^Close scene editor$/)).toBeTruthy();
    await act(async () => { t.q(".v2-scene-editor").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(t.closed()).toBe(1);
    t.done();
    const blobs = memBlobs();
    const asset = await sceneAsset(blobs, SAMPLE_SCENE);
    const e = new Engine(createProject("scene"));
    e.dispatch([cmd.importAsset(asset), cmd.addSceneClip(asset.id, 0, 5 * S, "sc")]);
    const el = document.createElement("div"); document.body.appendChild(el);
    const root = createRoot(el);
    const onEdit = vi.fn();
    await act(async () => root.render(<ScenePanel project={e.getState().project} placement={clip(e.getState().project)} blobs={blobs as never} engine={e} onEdit={onEdit} />));
    await settle();
    await act(async () => [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Edit scene"))!.click());
    expect(onEdit).toHaveBeenCalledOnce();
    act(() => root.unmount()); el.remove();
  });

  it("the renderer draws the same time again when the clip's scene changed on a kept page", () => {
    const requests: { t: number; fresh?: boolean }[] = [];
    const host = { frame: undefined, issue: undefined, request: (t: number, _d?: number, _x?: unknown, fresh?: boolean) => requests.push({ t, fresh }) };
    const pl = { id: "sc", startTicks: 0, durationTicks: 5 * S, sourceInTicks: 0, clipType: "scene", source: { kind: "assetVersion", assetId: "a", versionId: "v" } } as Placement;
    let doc: SceneDoc = SAMPLE_SCENE;
    const frame = () => clipRendererFor(pl)!.frame!({
      g: undefined, canvas: undefined, time: S, offline: false, track: { id: "t", kind: "video", name: "t", placements: [pl] } as Track, placement: pl, sourceTicks: S,
      version: { id: "v", createdAt: "", media: { blobKey: "k", mime: "x" }, provenance: { source: "import", inputs: [] } },
      frame: { live: new Set(), loads: new Map(), stalled: false, missing: false, holding: false, run: false },
      media: { sceneDoc: () => doc, sceneHost: () => host, keyOf: () => undefined },
    } as unknown as ClipFrameHost);
    frame(); frame();
    doc = { ...SAMPLE_SCENE, events: [] };
    frame();
    expect(requests).toEqual([{ t: 1, fresh: false }, { t: 1, fresh: false }, { t: 1, fresh: true }]);
    expect(stateAt(doc, 1).objects[1].position).toEqual([-1.6, 0.5, 0]);
  });
});

describe("P81b scene editor: the camera and lights as their own tracks", () => {
  it("the Scene track has no events and edits name, length, background and the lights list; the Camera track holds the camera moves", async () => {
    const t = await open();
    const track = (name: string) => [...t.el.querySelectorAll<HTMLElement>(".v2-sed-track")].find((x) => x.querySelector(".v2-sed-tname span")?.textContent === name)!;
    expect(track("Scene").querySelectorAll(".v2-sed-block")).toHaveLength(0);
    expect(track("Scene").querySelector(".v2-sed-tadd")).toBeNull();
    expect(track("Scene").querySelector(".v2-sed-lane")!.hasAttribute("data-track")).toBe(false); // never a drop target
    expect(track("Camera").querySelectorAll(".v2-sed-block")).toHaveLength(1);
    expect(t.button(/^Camera\.moveTo at 2\.5s for 2s$/)).toBeTruthy();
    expect(track("Light 2").querySelector(".v2-sed-tadd")).toBeNull();
    expect(track("Light 2").textContent).toMatch(/directional light · give it an id to animate it/);
    const form = t.q('[data-testid="scene-form"]');
    expect(form.textContent).toMatch(/Background/);
    expect(form.textContent).not.toMatch(/Field of view/);
    // The camera's own form: start values and a camera move at the playhead.
    await t.click(track("Camera").querySelector(".v2-sed-tname")!);
    expect(t.q('[data-testid="camera-form"]').textContent).toMatch(/Field of view/);
    await t.typeIn(t.field("Field of view (°)"), "50");
    expect(t.work().world!.camera!.fov).toBe(50);
    await t.click(t.button(/^Add event$/));
    expect(t.work().events!.at(-1)).toMatchObject({ obj: "camera", call: "moveTo", at: 0, dur: 1 });
    expect(t.q('[data-testid="event-form"]')).toBeTruthy();
    // Deleting a camera event goes back to the camera.
    await t.click(t.button(/^Delete$/));
    expect(t.q('[data-testid="camera-form"]')).toBeTruthy();
    t.done();
  });

  it("a light is selected from its track or the scene's list; its id is optional and checked; Add light selects the new one", async () => {
    const t = await open();
    await t.click([...t.el.querySelectorAll<HTMLElement>(".v2-sed-pick")].find((b) => /Light 2/.test(b.textContent ?? ""))!);
    const form = () => t.q('[data-testid="light-form"]');
    expect(form().textContent).toMatch(/Light 2 directional light/);
    expect(form().textContent).toMatch(/Give it an id to change it over time/);
    await t.typeIn(t.field("Id"), "ball");
    expect(form().textContent).toMatch(/"ball" is the id of an object/);
    expect(t.work().world!.lights![1].id).toBeUndefined();
    await t.typeIn(t.field("Id"), "key");
    expect(t.work().world!.lights![1]).toEqual({ id: "key", type: "directional", position: [3, 5, 2], intensity: 1.6 });
    expect([...t.el.querySelectorAll(".v2-sed-tname span")].map((x) => x.textContent).at(-1)).toBe("key");
    await t.typeIn(t.field("Id"), "");
    expect(t.work().world!.lights![1].id).toBeUndefined();
    await t.click(t.button(/^Delete light$/));
    expect(t.work().world!.lights).toHaveLength(1);
    expect(t.q('[data-testid="scene-form"]')).toBeTruthy();
    await t.click(t.button(/^Add light$/));
    expect(t.work().world!.lights).toHaveLength(2);
    expect(form().textContent).toMatch(/Light 2 point light/);
    t.done();
  });
});

describe("P82 scene editor: Script objects", () => {
  const typeCode = async (t: Awaited<ReturnType<typeof open>>, code: string) => {
    const ta = t.el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script code"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(ta, code);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    await settle();
  };

  it("Add object offers the script templates; one adds a Script object, selected, with its own track, params and code", async () => {
    const t = await open();
    await t.click(t.button(/^Add object$/));
    const items = [...t.el.querySelectorAll<HTMLElement>("[data-template]")];
    expect(items.map((b) => b.textContent!.trim())).toEqual(["Particles", "Procedural shape", "Text", "Empty script"]);
    await t.click(items[0]);
    const o = t.work().objects.at(-1)!;
    expect(o).toMatchObject({ id: "particles", script: { file: "particles.js" } });
    const track = [...t.el.querySelectorAll<HTMLElement>(".v2-sed-track")].find((x) => x.querySelector(".v2-sed-tname span")?.textContent === "particles")!;
    expect(track.className).toMatch(/kind-script/);
    expect(track.querySelector(".v2-sed-tadd")).toBeTruthy(); // Script objects take events like any object
    const form = t.q('[data-testid="script-form"]');
    expect(form).toBeTruthy();
    expect(t.el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script code"]')!.value).toMatch(/export function build/);
    expect(t.field("count").value).toBe("600");
    await t.typeIn(t.field("count"), "120");
    expect(t.work().objects.at(-1)!.script!.params!.count).toBe(120);
    // Size and colour only drew the shape, so a Script object shows the fallback shape instead.
    expect(t.field("Shape if the script fails")).toBeTruthy();
    t.done();
  });

  it("code is checked as you type (Apply stays off on a problem), applied as one undo step, and Revert puts it back", async () => {
    const t = await open();
    await t.click(t.button(/^Add object$/));
    await t.click(t.el.querySelector('[data-template="empty"]')!);
    const apply = () => t.button(/^Apply code$/) as HTMLButtonElement;
    expect(apply().disabled).toBe(true);
    await typeCode(t, 'import x from "y";\nexport function build( {');
    const probs = t.el.querySelector('[aria-label="Code problems"]')!.textContent!;
    expect(probs).toMatch(/can't import/);
    expect(probs).toMatch(/Syntax error/);
    expect(apply().disabled).toBe(true);
    expect(t.el.textContent).toMatch(/Not applied/);
    const code = "export function build(THREE) { return new THREE.Group(); }\n";
    await typeCode(t, code);
    expect(t.el.querySelector('[aria-label="Code problems"]')).toBeNull();
    await t.click(apply());
    const { sceneScriptCode } = await import("../domain");
    expect(sceneScriptCode(t.work(), "empty")).toBe(code);
    expect(t.button(/^Undo$/).getAttribute("title")).toBe("Undo script code");
    await typeCode(t, code + "// more\n");
    await t.click(t.button(/^Revert$/));
    expect(t.el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script code"]')!.value).toBe(code);
    await t.undo();
    expect(t.el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script code"]')!.value).toMatch(/TorusKnotGeometry/);
    t.done();
  });

  it("params can be added and removed; a template replaces code and params; a script can become a plain shape again", async () => {
    const t = await open();
    await t.click(t.button(/^Add object$/));
    await t.click(t.el.querySelector('[data-template="empty"]')!);
    const name = t.el.querySelector<HTMLInputElement>('input[aria-label="New param name"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "1x"); name.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(t.el.textContent).toMatch(/Letters, digits and _/);
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "speed"); name.dispatchEvent(new Event("input", { bubbles: true })); });
    await t.click(t.button(/^Add$/));
    expect(t.work().objects.at(-1)!.script!.params).toEqual({ color: "#5ad1c8", spin: 0.8, speed: 0 });
    await t.click(t.button(/^Remove param spin$/));
    expect(t.work().objects.at(-1)!.script!.params).toEqual({ color: "#5ad1c8", speed: 0 });
    await t.choose(t.el.querySelector<HTMLSelectElement>('select[aria-label="Template"]')!, "text");
    await t.click(t.button(/^Use template$/));
    expect(t.work().objects.at(-1)!.script!.params).toMatchObject({ text: "Hello" });
    await t.click(t.button(/^Turn into a plain shape$/));
    expect(t.work().objects.at(-1)!.script).toBeUndefined();
    expect(t.work().files).toBeUndefined();
    expect(t.q('[data-testid="script-form"]')).toBeNull();
    t.done();
  });

  it("on the phone a Script object has a Script tool that opens its code in a sheet", async () => {
    const t = await open({ mobile: true });
    await t.click(t.button(/^Add object$/));
    await t.click(t.el.querySelector('[data-template="shape"]')!);
    const tools = [...t.el.querySelectorAll("nav.v2-sed-ctx .v2-toolbar-scroll button")].map((b) => b.textContent);
    expect(tools).toEqual(["Properties", "Script", "Add event", "Delete"]);
    await t.click(t.button(/^Script$/));
    expect(t.q('[data-testid="script-form"]')).toBeTruthy();
    expect(t.el.querySelector('textarea[aria-label="Script code"]')).toBeTruthy();
    t.done();
  });
  it("Scene Phase 2: Add object > Mannequin adds a character with its own track; its + adds a walk, and the form edits its body", async () => {
    const t = await open();
    await t.click(t.button(/^Add object$/));
    await t.click(t.q('[data-testid="scene-add-character"]'));
    const o = t.work().objects.at(-1)!;
    expect(o).toMatchObject({ id: "character", character: { body: { height: 1.7 } } });
    const track = [...t.el.querySelectorAll<HTMLElement>(".v2-sed-track")].find((x) => x.querySelector(".v2-sed-tname span")?.textContent === "character")!;
    expect(track.className).toMatch(/kind-character/);
    expect(t.q('[data-testid="object-form"]').textContent).toMatch(/Character/);
    await t.typeIn(t.field("Height"), "1.4");
    expect(t.work().objects.at(-1)!.character!.body!.height).toBe(1.4);
    await t.click(track.querySelector(".v2-sed-tadd")!);
    const ev = t.work().events!.at(-1)!;
    expect(ev).toMatchObject({ obj: "character", call: "walkTo" });
    expect(ev.dur).toBeUndefined(); // a walk's length comes from the distance
    expect(t.q('[data-testid="event-form"]').textContent).toMatch(/Path \(points\)/);
    t.done();
  });
  it("Scene Phase 3: the scene form adds a camera (its own track and form) and a cut; the shot strip shows the shots", async () => {
    const t = await open();
    await t.click(t.q('[data-testid="scene-add-camera"]'));
    expect(t.work().world!.cameras![0]).toMatchObject({ id: "cam2" });
    expect(t.q('[data-testid="camera-form"]').textContent).toMatch(/cam2/);
    await t.typeIn(t.field("Focal length (mm)"), "50");
    expect(t.work().world!.cameras![0].lens).toEqual({ focalLength: 50 });
    const track = [...t.el.querySelectorAll<HTMLElement>(".v2-sed-track")].find((x) => x.querySelector(".v2-sed-tname span")?.textContent === "cam2")!;
    expect(track.className).toMatch(/kind-camera/);
    await t.click([...t.el.querySelectorAll<HTMLElement>(".v2-sed-tname")].find((b) => b.textContent === "Scene")!);
    await t.click(t.q('[data-testid="scene-add-shot"]'));
    expect(t.work().shots).toEqual([{ at: 0, camera: "cam2" }]);
    expect(t.q('[data-testid="scene-shot-strip"]').textContent).toMatch(/cam2/);
    t.done();
  });
  it("Scene Phase 4: Direct applies a look preset and a mood, blocks action from text at the playhead and checks the scene", async () => {
    const t = await open({ time: S });
    await t.click(t.button(/^Add object$/));
    await t.click(t.q('[data-testid="scene-add-character"]'));
    await t.click([...t.el.querySelectorAll<HTMLElement>(".v2-sed-tname")].find((b) => b.textContent === "Scene")!);
    await t.click(t.q('[data-testid="scene-apply-look"]'));
    expect(t.work().world!.lights!.map((l) => l.id)).toEqual(["fill", "sun"]);
    expect(t.work().world!.sky).toMatchObject({ light: "sun" });
    await t.choose(t.field("Time of day"), "night");
    await t.click(t.q('[data-testid="scene-apply-mood"]'));
    expect(t.work().world!.lights!.find((l) => l.id === "sun")!.color).toBe("#8aa0ff");
    const area = t.q<HTMLTextAreaElement>('textarea[aria-label="Blocking"]');
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!; set.call(area, "character walks to the ball, turns to camera and waves"); area.dispatchEvent(new Event("input", { bubbles: true })); });
    await t.click(t.q('[data-testid="scene-block"]'));
    const evs = t.work().events!.filter((x) => x.obj === "character");
    expect(evs.map((x) => x.call)).toEqual(["walkTo", "turnTo", "gesture"]);
    expect(evs[0].at).toBe(1);
    await t.click(t.q('[data-testid="scene-check"]'));
    expect(t.q('[data-testid="scene-checks"]')).toBeTruthy();
    await t.undo();
    expect(t.work().events!.some((x) => x.obj === "character")).toBe(false);
    t.done();
  });
  it("Scene Phase 5: World adds recipes and wind, scatters a starter asset with its licence, and edits a piece's fields", async () => {
    const t = await open({ time: S });
    await t.click([...t.el.querySelectorAll<HTMLElement>(".v2-sed-tname")].find((b) => b.textContent === "Scene")!);
    await t.click(t.q('[data-testid="scene-world-recipes"] [data-recipe="terrain"]'));
    expect(t.work().objects.find((o) => o.id === "terrain")!.terrain).toBeTruthy();
    expect(t.q('[data-testid="scene-world-fields"]')).toBeTruthy();
    await t.click([...t.el.querySelectorAll<HTMLElement>(".v2-sed-tname")].find((b) => b.textContent === "Scene")!);
    await t.click(t.q('[data-testid="scene-starter-pack"] [data-starter="pine"]'));
    const trees = t.work().objects.find((o) => o.scatter)!;
    expect(trees.model).toBe("pine.glb");
    expect(t.work().library!["pine.glb"].license).toBe("CC0-1.0");
    await t.click([...t.el.querySelectorAll<HTMLElement>(".v2-sed-tname")].find((b) => b.textContent === "Scene")!);
    await t.click(t.q('[data-testid="scene-add-wind"]'));
    expect(t.work().world!.wind).toEqual({ strength: 1, speed: 1, direction: 0 });
    expect(t.q('[data-testid="scene-library"]').textContent).toMatch(/CC0-1.0/);
    await t.undo();
    expect(t.work().world?.wind).toBeUndefined();
    t.done();
  });
  it("Scene Phase 6: the asset browser searches the built-in set, adds by reference, and saves a location to the project library", async () => {
    const t = await open({ time: S });
    const scene = () => t.click([...t.el.querySelectorAll<HTMLElement>(".v2-sed-tname")].find((b) => b.textContent === "Scene")!);
    await scene();
    expect(t.q('[data-testid="scene-asset-browser"]')).toBeTruthy();
    expect(t.el.querySelectorAll('[data-testid="scene-asset-grid"] [data-asset]').length).toBeGreaterThanOrEqual(90);
    await t.typeIn(t.q<HTMLInputElement>('[data-testid="scene-asset-search"]'), "tavern");
    const cards = [...t.el.querySelectorAll<HTMLElement>('[data-testid="scene-asset-grid"] [data-asset]')].map((c) => c.dataset.asset);
    expect(cards[0]).toBe("tavern");
    await t.click(t.q('[data-use="tavern"]'));
    const w = t.work();
    expect(w.objects.find((o) => o.id === "tavern")).toMatchObject({ model: "tavern.glb", size: 9 });
    expect(w.assets).toEqual({ "tavern.glb": "tavern" });
    expect(w.files ?? {}).not.toHaveProperty("tavern.glb");
    // Kinds filter; a sky becomes the environment.
    await scene();
    await t.typeIn(t.q<HTMLInputElement>('[data-testid="scene-asset-search"]'), "");
    await t.click(t.q('[data-filter="hdri"]'));
    expect([...t.el.querySelectorAll<HTMLElement>('[data-testid="scene-asset-grid"] [data-asset]')].map((c) => c.dataset.asset)).toEqual(["sky-day", "sky-sunset", "sky-dusk", "sky-night"]);
    await t.click(t.q('[data-use="sky-dusk"]'));
    expect(t.work().world?.environment).toEqual({ file: "sky-dusk.hdr", background: true });
    await t.undo();
    expect(t.work().world?.environment).toBeUndefined();
    // Save a location: one project undo step; it shows under This project and can be placed.
    await scene();
    await t.click(t.button(/Save location/));
    await t.typeIn(t.q<HTMLInputElement>('[data-testid="scene-save-form"] input[aria-label="Name"]'), "The square");
    await t.click([...t.q('[data-testid="scene-save-form"]').querySelectorAll("button")].find((b) => b.textContent === "Save")!);
    const lib = t.e.getState().project.sceneLibrary!;
    expect(Object.values(lib)).toEqual([expect.objectContaining({ title: "The square", kind: "location" })]);
    expect(Object.values(lib)[0].block?.objects?.map((o) => o.id)).toEqual(expect.arrayContaining(["floor", "tavern"]));
    await t.click(t.q('[data-filter="all"]'));
    await t.click(t.q('[data-source="project"]'));
    expect([...t.el.querySelectorAll<HTMLElement>('[data-testid="scene-asset-grid"] [data-asset]')].map((c) => c.dataset.asset)).toEqual(["my/square"]);
    t.done();
  });
  it("Scene Phase 7: Template starts the scene from a template with overrides (asked first, one undo step) and saves it as a project template", async () => {
    const t = await open({ time: S });
    const scene = () => t.click([...t.el.querySelectorAll<HTMLElement>(".v2-sed-tname")].find((b) => b.textContent === "Scene")!);
    await scene();
    const box = t.q('[data-testid="scene-templates"]');
    expect([...box.querySelectorAll("option")].slice(0, 6).map((o) => o.textContent)).toEqual(["Village street at dusk", "Forest clearing", "Tavern interior", "Rooftop at night", "Beach at golden hour", "Classroom"]);
    await t.choose(t.q<HTMLSelectElement>('[data-testid="scene-template-pick"]'), "tavern-interior");
    expect(t.q('[data-testid="scene-template-about"]').textContent).toMatch(/Roles: keeper, patron/);
    await t.typeIn(box.querySelector<HTMLInputElement>('input[aria-label="Characters"]')!, "Mara, Tom");
    await t.choose(box.querySelector<HTMLSelectElement>('select[aria-label="Palette"]')!, "cool");
    await t.click(t.q('[data-testid="scene-template-start"]'));
    // The sample scene has objects: replacing it is asked first.
    await t.click(t.button(/^Replace$/));
    const w = t.work();
    expect(w.name).toBe("Tavern interior");
    expect(w.objects.filter((o) => o.character).map((o) => o.id)).toEqual(["mara", "tom"]);
    expect(w.world?.post).toMatchObject({ gain: [0.94, 1, 1.06] });
    expect(w.objects.some((o) => o.id === "ball")).toBe(false);
    await t.undo();
    expect(t.work().objects.some((o) => o.id === "ball")).toBe(true);
    // Save the scene as a template: one project undo step; it is offered next time.
    await scene();
    await t.click(t.q('[data-testid="scene-template-save"]'));
    await t.typeIn(t.q<HTMLInputElement>('input[aria-label="Template name"]'), "Sample room");
    await t.click([...t.q('[data-testid="scene-templates"]').querySelectorAll("button")].find((b) => b.textContent === "Save")!);
    const lib = t.e.getState().project.sceneLibrary!;
    expect(Object.values(lib)).toEqual([expect.objectContaining({ id: "my/sample-room", title: "Sample room", kind: "template" })]);
    expect(Object.values(lib)[0].block?.scene?.objects.map((o) => o.id)).toEqual(["floor", "ball", "cube", "sign"]);
    expect([...t.q('[data-testid="scene-templates"]').querySelectorAll("option")].map((o) => o.textContent)).toContain("Sample room (this project)");
    t.done();
  });
  it("Scene Phase 8: Film a shot films the scene from words (asked first, one undo step) and says what it made and fixed", async () => {
    const t = await open({ time: S });
    await t.click([...t.el.querySelectorAll<HTMLElement>(".v2-sed-tname")].find((b) => b.textContent === "Scene")!);
    const box = t.q('[data-testid="scene-shot"]');
    await t.choose(t.q<HTMLSelectElement>('[data-testid="scene-shot-set"]'), "village-street");
    const area = box.querySelector<HTMLTextAreaElement>('textarea[aria-label="Shot action"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Hero walks to the lantern, turns to camera and waves."); area.dispatchEvent(new Event("input", { bubbles: true })); });
    await t.typeIn(box.querySelector<HTMLInputElement>('input[aria-label="Shot mood"]')!, "dusk fading to night");
    await t.typeIn(box.querySelector<HTMLInputElement>('input[aria-label="Shot seconds"]')!, "14");
    await t.click(t.q('[data-testid="scene-shot-film"]'));
    await t.click(t.button(/^Replace$/));
    const w = t.work();
    expect(w.shots?.map((s) => s.camera)).toEqual(["camera", "orbit", "close"]);
    expect(w.events!.some((x) => x.obj === "close" && x.call === "rackFocus")).toBe(true);
    expect(t.q('[data-testid="scene-shot-note"]').textContent).toMatch(/^Filmed: Village street at dusk/);
    await t.undo();
    expect(t.work().objects.some((o) => o.id === "ball")).toBe(true);
    t.done();
  });
  it("Scene Phase 8: on the phone a Film tool opens the section in a sheet; a sequence is filmed after this clip", async () => {
    const t = await open({ mobile: true });
    await t.click(t.button(/^Film$/));
    const box = t.q('[data-testid="scene-shot"]');
    expect(box).toBeTruthy();
    await t.choose(t.q<HTMLSelectElement>('[data-testid="scene-shot-set"]'), "village-street");
    const area = box.querySelector<HTMLTextAreaElement>('textarea[aria-label="Shot sequence"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Hero walks to the lantern | wide → full\nHero waves | close-up | 3s"); area.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    await t.click(t.q('[data-testid="scene-shot-sequence"]'));
    const p = t.e.getState().project;
    const pls = p.compositions[p.rootCompositionId].tracks.flatMap((x) => x.placements).sort((a, b) => a.startTicks - b.startTicks);
    expect(pls).toHaveLength(3);
    expect(pls[1].startTicks).toBe(pls[0].startTicks + pls[0].durationTicks);
    expect(t.q('[data-testid="scene-shot-note"]').textContent).toMatch(/^Filmed 2 shots after this clip/);
    t.done();
  });
  it("Scene Phase 7: on the phone the scene toolbar has a Template tool that opens the section in a sheet", async () => {
    const t = await open({ mobile: true });
    await t.click(t.button(/^Template$/));
    expect(t.q('[data-testid="scene-templates"]')).toBeTruthy();
    await t.click(t.q('[data-testid="scene-template-start"]'));
    await t.click(t.button(/^Replace$/));
    expect(t.work().name).toBe("Village street at dusk");
    t.done();
  });
});
