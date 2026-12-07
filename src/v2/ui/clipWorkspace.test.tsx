// @vitest-environment jsdom
/**
 * P102: a clip type's own editor (`ClipTypeUi.workspace`). The contract (validation, which types declare one), the host
 * (V2App: the workspace replaces every piece of the video editor's chrome, the Code panels included, and Back returns
 * to the timeline), the entry points (double-click, context menu, inspector header, phone toolbar) and the safety
 * rules (the app's own shortcuts are off while it is open; a failing editor module shows a Back button and leaves the
 * project alone).
 */
import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createProject, SAMPLE_SCENE, type Placement, type Project } from "../domain";
import { Engine, cmd } from "../engine";
import { createMemoryStorage } from "../persistence";
import { CLIP_TYPE_UIS, checkClipTypeUi, clipUi, clipWorkspace, DEFAULT_CLIP_UI, PLACEHOLDER_UI, PLUGIN_CLIP_UI, UNKNOWN_CLIP_UI, type ClipWorkspace } from "./clipTypeUi";
import { ClipWorkspaceHost } from "./ClipWorkspaceHost";
import { sceneAsset } from "./sceneAsset";
import { V2App } from "./V2App";

const S = 120_000;
const roots: Root[] = [];
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} };
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(async () => {
  await act(async () => { for (const r of roots.splice(0)) r.unmount(); });
  document.body.innerHTML = "";
});

async function sceneApp(width = 1280) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  window.matchMedia = ((q: string) => ({ matches: width < 768 ? /pointer:\s*coarse|max-width/.test(q) : false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  const storage = createMemoryStorage();
  const asset = await sceneAsset(storage.blobs, SAMPLE_SCENE);
  const e = new Engine(createProject("Workspace"));
  e.dispatch([cmd.importAsset(asset), cmd.addSceneClip(asset.id, 0, 5 * S, "sc")]);
  const project = e.getState().project;
  await storage.projects.save(project);
  storage.lastProjectId.set(project.id);
  const el = document.createElement("div");
  document.body.appendChild(el);
  await act(async () => { const r = createRoot(el); roots.push(r); r.render(<V2App openStorage={async () => storage} />); });
  await settle(60);
  const q = (s: string) => el.querySelector(s) as HTMLElement | null;
  const button = (re: RegExp) => [...el.querySelectorAll("button")].find((b) => re.test(b.getAttribute("aria-label") ?? "") || re.test(b.textContent?.trim() ?? "")) as HTMLButtonElement | undefined;
  const click = async (b: Element | null | undefined) => { expect(b).toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await settle(); };
  const select = async () => { const c = q('[data-placement-id="sc"]')!; await act(async () => { c.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); window.dispatchEvent(new MouseEvent("pointerup")); }); await settle(); };
  /** The editor module loads lazily and then reads its scene: wait for it. */
  const editor = async () => { for (let i = 0; i < 80 && !q('[data-testid="scene-editor"]'); i++) await settle(25); return q('[data-testid="scene-editor"]'); };
  const openByDoubleClick = async () => { await act(async () => { q('[data-placement-id="sc"]')!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); }); return editor(); };
  return { el, q, button, click, select, openByDoubleClick, editor };
}

describe("P102 clip type workspace: the contract", () => {
  it("validates a declared workspace and only the scene type declares one", () => {
    expect(checkClipTypeUi({ id: "scene", workspace: { label: "Edit scene", load: () => Promise.resolve({ default: () => null }) } }, "scene")).toEqual([]);
    expect(checkClipTypeUi({ id: "scene", workspace: { label: "", load: "x" } }, "scene")).toEqual(["workspace.label must be a non-empty string", 'workspace.load must be a function returning import("…")']);
    expect(checkClipTypeUi({ id: "scene", workspace: 3 }, "scene")).toEqual(["workspace must be an object { label, load }"]);
    expect([...CLIP_TYPE_UIS].filter(([, u]) => u.workspace).map(([id]) => id)).toEqual(["scene"]);
    for (const u of [DEFAULT_CLIP_UI, PLACEHOLDER_UI, PLUGIN_CLIP_UI, UNKNOWN_CLIP_UI]) expect(u.workspace).toBeUndefined();
    const base: Placement = { id: "p", startTicks: 0, durationTicks: S, sourceInTicks: 0, source: { kind: "assetVersion", assetId: "a", versionId: "v" }, clipType: "scene" };
    expect(clipWorkspace(base)?.label).toBe("Edit scene");
    // A placeholder has no data to edit yet: no workspace, whatever its intended type.
    expect(clipWorkspace({ ...base, placeholder: { label: "Shot 2" } })).toBeUndefined();
    expect(clipWorkspace({ ...base, clipType: "video" })).toBeUndefined();
    expect(clipUi({ ...base, clipType: "html" }).workspace).toBeUndefined();
  });

  it("a workspace module that fails to load shows Back to the timeline, and Back works", async () => {
    const broken: ClipWorkspace = { label: "Edit thing", load: () => Promise.reject(new Error("chunk failed")) };
    let closed = 0;
    const el = document.createElement("div"); document.body.appendChild(el);
    const e = new Engine(createProject("x"));
    await act(async () => { const r = createRoot(el); roots.push(r); r.render(<ClipWorkspaceHost workspace={broken} engine={e} project={e.getState().project as Project} placement={{} as Placement} blobs={{} as never} player={{} as never}
      mobile={false} time={0} playing={false} onSeek={() => undefined} onTogglePlay={() => undefined} onClose={() => { closed++; }} preview={null} previewHost={() => null} toast={() => undefined} />); });
    const origError = console.error; console.error = () => undefined;
    try { await settle(30); } finally { console.error = origError; }
    expect(el.querySelector('[role="alert"]')!.textContent).toMatch(/could not be opened: chunk failed.*unchanged/);
    await act(async () => { (el.querySelector(".v2-workspace-back") as HTMLButtonElement).click(); });
    expect(closed).toBe(1);
  });
});

describe("P102 clip type workspace: the host", () => {
  it("desktop: double-click opens the scene editor ALONE (no header, assets, Code, inspector or timeline); Back returns to the timeline", async () => {
    const t = await sceneApp();
    expect(t.q(".v2-dtimeline")).toBeTruthy();
    expect(t.q('[data-placement-id="sc"]')!.title).toMatch(/double-click to edit scene/);
    await t.openByDoubleClick();
    expect(t.q(".v2-app")!.className).toMatch(/is-workspace/);
    expect(t.q(".v2-app")!.getAttribute("data-workspace")).toBe("scene");
    expect(t.q('[data-testid="scene-editor"]')!.className).toMatch(/is-workspace/);
    // None of the video editor's chrome: header, asset browser (with its Code tab), inspector, timeline, transport.
    for (const s of [".v2-dheader", ".v2-dpane-left", ".v2-dpane-right", ".v2-dtimeline", ".v2-dtransport", ".v2-tabs"]) expect(t.q(s), s).toBeNull();
    expect([...t.el.querySelectorAll('[role="tab"]')].map((x) => x.textContent)).not.toContain("Code");
    expect(t.button(/^Edit code$/)).toBeUndefined();
    // The program preview is the editor's stage.
    expect(t.q('[data-testid="scene-stage"] canvas')).toBeTruthy();
    // The app's own shortcuts are off: Delete does not delete the clip behind the editor.
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
    await t.click(t.button(/^Back to the timeline$/));
    expect(t.q(".v2-app")!.className).not.toMatch(/is-workspace/);
    expect(t.q(".v2-dtimeline")).toBeTruthy();
    expect(t.q('[data-placement-id="sc"]')!.className).toMatch(/is-selected/);
  });

  it("desktop: the inspector header button and the context menu open it too", async () => {
    const t = await sceneApp();
    await t.select();
    const open = t.q('[data-testid="open-workspace"]');
    expect(open!.textContent).toMatch(/Edit scene/);
    await t.click(open);
    expect(await t.editor()).toBeTruthy();
    await t.click(t.button(/^Back to the timeline$/));
    await act(async () => { t.q('[data-placement-id="sc"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
    await settle();
    const item = [...t.el.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.includes("Edit scene…"));
    await t.click(item);
    expect(await t.editor()).toBeTruthy();
  });

  it("phone: the first clip tool opens the editor full screen, without the phone header or bottom toolbar", async () => {
    const t = await sceneApp(390);
    expect(t.q(".v2-app")!.className).toMatch(/is-mobile/);
    await t.select();
    const tool = [...t.el.querySelectorAll(".v2-toolbar .v2-tool")].find((b) => b.textContent === "Edit scene");
    await t.click(tool);
    await t.editor();
    expect(t.q(".v2-app")!.className).toMatch(/is-workspace/);
    expect(t.q('[data-testid="scene-editor"]')!.className).toMatch(/is-phone/);
    expect(t.q(".v2-mheader")).toBeNull();
    expect(t.q('[data-testid="scene-stage"] canvas')).toBeTruthy();
    await t.click(t.button(/^Back to the timeline$/));
    expect(t.q(".v2-mheader")).toBeTruthy();
  });
});

describe("P102 scene workspace: Back with unsaved changes", () => {
  it("asks to save (new version or replace), discard or keep editing; saving goes back with a toast", async () => {
    const t = await sceneApp();
    await t.openByDoubleClick();
    await t.click(t.button(/^Add$/));
    await t.click([...t.el.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.trim() === "Box"));
    expect(t.q(".v2-sed-ver")!.textContent).toMatch(/edited/);
    await t.click(t.button(/^Back to the timeline$/));
    const dialog = t.q('[role="dialog"][aria-label="Save your changes?"]') ?? [...t.el.querySelectorAll('[role="dialog"]')].find((d) => d.textContent?.includes("Save your changes?")) as HTMLElement;
    expect(dialog).toBeTruthy();
    expect([...dialog.querySelectorAll("[data-choice]")].map((b) => b.getAttribute("data-choice"))).toEqual(["new", "replace", "discard"]);
    // Keep editing: nothing changes.
    await t.click(t.button(/^Keep editing$/));
    expect(t.q('[data-testid="scene-editor"]')).toBeTruthy();
    await t.click(t.button(/^Back to the timeline$/));
    await t.click(t.q('[data-choice="new"]'));
    await settle(60);
    expect(t.q(".v2-app")!.className).not.toMatch(/is-workspace/);
    expect(t.q(".v2-toast")!.textContent).toMatch(/Scene saved as v2/);
  });
});

describe("P103 new 3D scene", () => {
  it("3D scenes have their own tab (not Code); New 3D scene opens the scene editor on its Start page", async () => {
    const t = await sceneApp();
    const tab = (name: string) => [...t.el.querySelectorAll<HTMLButtonElement>('.v2-abtabs [role="tab"]')].find((b) => b.textContent === name);
    expect([...t.el.querySelectorAll('.v2-abtabs [role="tab"]')].map((b) => b.textContent)).toContain("3D");
    await t.click(tab("Code"));
    expect(t.button(/^3D scene$/)).toBeUndefined();
    await t.click(tab("3D"));
    expect(t.q('.v2-abbody[aria-label="3D"] .v2-tile')).toBeTruthy(); // the project's scene
    await t.click(t.q('[data-testid="new-scene"]'));
    expect(await t.editor()).toBeTruthy();
    expect(t.q(".v2-app")!.className).toMatch(/is-workspace/);
    for (let i = 0; i < 40 && !t.q('[data-testid="scene-start"]'); i++) await settle(25);
    expect(t.q('[data-testid="scene-start"]')).toBeTruthy();
  });
});
