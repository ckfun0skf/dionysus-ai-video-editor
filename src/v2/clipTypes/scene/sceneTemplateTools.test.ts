// @vitest-environment jsdom
/**
 * Scene Phase 7 (#362): the template tools through the scene clip type's tools (runSceneTool): list_scene_templates,
 * use_template (a new clip, or replacing a clip's scene under the version rules), save_asset kind "template" and a
 * project template used by name; compact edit results (diff only).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createProject, parseScene, validateScene, type Project, type SceneDoc } from "../../domain";
import { Engine } from "../../engine";
import type { ClipAgentApi } from "../types";
import { resetSceneAgentSession, runSceneTool } from "./agent";

const readBlob = (b: Blob) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });
function api(e: Engine) {
  const m = new Map<string, Blob>();
  const a: ClipAgentApi & { m: Map<string, Blob> } = {
    m, project: () => e.getState().project, edit: (label, apply) => e.dispatch({ label, apply }),
    blobs: { async get(k) { return m.get(k); }, async put(k, b) { Object.defineProperty(b, "text", { value: () => readBlob(b), configurable: true }); m.set(k, b); } },
  };
  return a;
}
const run = async (a: ClipAgentApi, name: string, input: Record<string, unknown>) => {
  const r = await runSceneTool(name, input, a);
  let json: Record<string, any> | undefined;
  try { json = JSON.parse(r.text); } catch { json = undefined; }
  return { ...r, json: json as Record<string, any> };
};
async function sceneOfClip(p: Project, a: { m: Map<string, Blob> }, clipId: string): Promise<SceneDoc> {
  const pl = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.placements)).find((x) => x.id === clipId)!;
  const v = p.assets[pl.source.assetId].versions.find((x) => x.id === (pl.source as { versionId?: string }).versionId)!;
  return parseScene(await readBlob(a.m.get(v.media.blobKey)!)).doc!;
}

beforeEach(() => resetSceneAgentSession());

describe("Scene Phase 7 template tools", () => {
  it("list_scene_templates lists the built-in ones with roles and the overrides", async () => {
    const e = new Engine(createProject("t")), a = api(e);
    const r = await run(a, "list_scene_templates", {});
    expect(r.ok).toBe(true);
    expect(r.json.templates.map((t: { id: string }) => t.id)).toEqual(["village-street", "forest-clearing", "tavern-interior", "rooftop-night", "beach-golden", "classroom"]);
    expect(r.json.templates[0]).toEqual({ id: "village-street", title: "Village street at dusk", roles: ["hero", "elder"], cameras: ["camera", "orbit", "close"] });
    expect(r.json.overrides.timeOfDay).toContain("dusk");
    expect((await run(a, "list_scene_templates", { full: true })).json.templates[0].description).toContain("lantern");
  });

  it("use_template without a clip adds one (one undo step) and reports roles and shots, not the scene", async () => {
    const e = new Engine(createProject("t")), a = api(e);
    const r = await run(a, "use_template", { template: "forest-clearing", characters: ["Rin"], timeOfDay: "golden", blocking: "Rin walks to the campfire and waves." });
    expect(r.ok, r.text).toBe(true);
    expect(r.json.roles).toEqual(["ranger: rin (character-ranger)"]);
    expect(r.json.shots).toBe("0s camera → 4.5s medium → 7.5s fireside");
    expect(r.json.beats[0]).toMatch(/^0\.5s rin walk/);
    expect(r.text.length).toBeLessThan(1500);
    const doc = await sceneOfClip(e.getState().project, a, r.json.clipId);
    expect(validateScene(doc).filter((i) => i.level === "error")).toEqual([]);
    expect(doc.objects.some((o) => o.id === "friend")).toBe(false);
    expect(doc.world?.sky).toMatchObject({ elevation: 10 });
    e.undo();
    expect(Object.values(e.getState().project.assets).some((x) => x.kind === "scene")).toBe(false);
    // Errors name the choices and change nothing.
    const bad = await run(a, "use_template", { template: "castle" });
    expect(bad.ok).toBe(false);
    expect(bad.text).toContain("village-street");
    expect((await run(a, "use_template", { template: "classroom", timeOfDay: "teatime" })).text).toContain("dusk");
  });

  it("use_template with a clip replaces its scene in the session's version; edits return diffs only", async () => {
    const e = new Engine(createProject("t")), a = api(e);
    const clipId = (await run(a, "create_scene_clip", { durationSec: 5 })).json.clip.id;
    const r = await run(a, "use_template", { clipId, template: "classroom" });
    expect(r.ok, r.text).toBe(true);
    expect(r.json.summary).toMatch(/^\+\d+ \(/);
    expect(r.json.version).toMatchObject({ number: 1, of: 1, saved: "updated this session's version" });
    const doc = await sceneOfClip(e.getState().project, a, clipId);
    expect(doc.name).toBe("Classroom");
    // A small edit: only what changed.
    const moved = await run(a, "set_scene_object", { clipId, objectId: "teacher", props: { position: [0, 0, -3.6] } });
    expect(moved.json).toMatchObject({ summary: "~1 (teacher)", changed: ["teacher"], objectId: "teacher" });
    expect(moved.json.object).toBeUndefined();
    const batch = await run(a, "apply_scene_edits", { clipId, edits: [{ tool: "add_scene_object", shape: "box", id: "globe" }, { tool: "add_scene_event", event: { at: 1, obj: "globe", call: "rotation", args: { value: [0, 180, 0] }, dur: 2 } }] });
    expect(batch.json.added).toEqual(expect.arrayContaining(["globe"]));
    expect(batch.json.results[0]).toEqual({ edit: 0, tool: "add_scene_object", objectId: "globe" });
    expect(batch.json.results[1]).toEqual({ edit: 1, tool: "add_scene_event", index: doc.events!.length });
    expect(batch.json.edits).toBe(2);
  });

  it("save_asset kind template keeps a scene; use_template starts new scenes from it by name", async () => {
    const e = new Engine(createProject("t")), a = api(e);
    const first = await run(a, "use_template", { template: "tavern-interior", characters: ["Mara", "Tom"] });
    const saved = await run(a, "save_asset", { clipId: first.json.clipId, kind: "template", name: "The inn" });
    expect(saved.ok, saved.text).toBe(true);
    expect(saved.json).toMatchObject({ id: "my/inn", kind: "template", roles: ["mara", "tom"] });
    expect(e.getState().project.sceneLibrary?.["my/inn"]?.block?.scene?.objects.length).toBeGreaterThan(10);
    expect((await run(a, "list_scene_templates", {})).json.templates.at(-1)).toMatchObject({ id: "my/inn", from: "project" });
    const found = await run(a, "search_assets", { kind: "template" });
    expect(found.json.hits.map((h: { id: string }) => h.id)).toEqual(["my/inn"]);
    const again = await run(a, "use_template", { template: "The inn", characters: ["Mara", { name: "Ser Gil", asset: "character-ranger" }], timeTo: "night" });
    expect(again.ok, again.text).toBe(true);
    expect(again.json.roles).toEqual(["mara: mara (as saved)", "tom: ser-gil (character-ranger)"]);
    const doc = await sceneOfClip(e.getState().project, a, again.json.clipId);
    expect(doc.objects.some((o) => o.id === "ser-gil" && o.character)).toBe(true);
    // A template is not a building block.
    const wrong = await run(a, "use_asset", { clipId: again.json.clipId, asset: "The inn" });
    expect(wrong.ok).toBe(false);
    expect(wrong.text).toContain("use_template");
  });
});

describe("Scene Phase 10 style tools", () => {
  it("use_template and set_scene_world take a style (words too), set_scene_light a halo, set_scene_object a style", async () => {
    const e = new Engine(createProject("t")), a = api(e);
    const r = await run(a, "use_template", { template: "village-street", style: "BotW-like" });
    expect(r.ok, r.text).toBe(true);
    const clipId = r.json.clipId as string;
    expect((await sceneOfClip(e.getState().project, a, clipId)).world!.style).toBe("painterly");
    const w = await run(a, "set_scene_world", { clipId, style: "low-poly diorama", shadows: "vsm" });
    expect(w.ok, w.text).toBe(true);
    let d = await sceneOfClip(e.getState().project, a, clipId);
    expect(d.world!.style).toBe("diorama");
    expect(d.world!.shadows).toEqual({ type: "vsm" });
    expect((await run(a, "set_scene_world", { clipId, style: "photoreal" })).ok).toBe(false);
    const lamp = d.world!.lights!.findIndex((l) => l.type === "point");
    expect((await run(a, "set_scene_light", { clipId, light: lamp, halo: { size: 2 } })).ok).toBe(true);
    const obj = d.objects.find((o) => !o.character && !o.terrain && !o.scatter && !o.water && !o.particles)!.id;
    expect((await run(a, "set_scene_object", { clipId, objectId: obj, props: { style: "anime cel" } })).ok).toBe(true);
    expect((await run(a, "set_scene_object", { clipId, objectId: obj, props: { style: "shiny" } })).ok).toBe(false);
    d = await sceneOfClip(e.getState().project, a, clipId);
    expect(d.world!.lights![lamp].halo).toEqual({ size: 2 });
    expect(d.objects.find((o) => o.id === obj)!.style).toBe("anime");
    expect(validateScene(d).filter((i) => i.level === "error")).toEqual([]);
    expect((await run(a, "set_scene_world", { clipId, style: null, shadows: null })).ok).toBe(true);
    d = await sceneOfClip(e.getState().project, a, clipId);
    expect(d.world!.style).toBeUndefined();
    expect(d.world!.shadows).toBeUndefined();
  });
});
