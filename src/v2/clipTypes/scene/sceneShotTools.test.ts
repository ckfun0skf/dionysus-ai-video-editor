// @vitest-environment jsdom
/**
 * Scene Phase 8 (#363): film_shot (a new clip, or a new version of a clip's scene; the light measured offscreen and
 * fixed; an image only on request), film_sequence (clips back to back, or the storyboard's scene shots) and the
 * text-first check_scene (framing, cuts, pacing and the light, no image).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { board, createProject, parseScene, secondsToTicks, validateScene, type Project, type SceneDoc } from "../../domain";
import { validateStoryboard } from "../../domain/storyJson";
import { cmd, Engine } from "../../engine";
import type { ClipAgentApi } from "../types";
import { resetSceneAgentSession, runSceneTool } from "./agent";

const readBlob = (b: Blob) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });
type Stills = NonNullable<ClipAgentApi["stills"]>;
function api(e: Engine, stills?: Stills) {
  const m = new Map<string, Blob>();
  const a: ClipAgentApi & { m: Map<string, Blob> } = {
    m, project: () => e.getState().project, edit: (label, apply) => e.dispatch({ label, apply }),
    blobs: { async get(k) { return m.get(k); }, async put(k, b) { Object.defineProperty(b, "text", { value: () => readBlob(b), configurable: true }); m.set(k, b); } },
    ...(stills ? { stills } : {}),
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
const CAST = [{ id: "hero", name: "Hero", asset: "character-woman" }, { id: "elder", name: "Elder", asset: "character-man" }];
const SHOT = { template: "village-street", characters: CAST, action: "Hero walks to the lantern, turns to camera and waves. Hero says \"Good evening!\"", camera: "wide → slow orbit → medium close-up with a focus pull", mood: "dusk fading to night", durationSec: 14 };

beforeEach(() => resetSceneAgentSession());

describe("Scene Phase 8: film_shot", () => {
  it("makes the benchmark shot in one call and one undo step; the light is measured without an image", async () => {
    const calls: { width: number; image?: boolean; n: number }[] = [];
    // A host whose frames are fine except late ones, which are too dark until the exposure goes up.
    let dark = true;
    const stills: Stills = async (_p, ticks, o) => { calls.push({ width: o.sheetWidth, image: o.image, n: ticks.length }); const res = { luma: ticks.map((t) => (dark && t > secondsToTicks(11) ? { mean: 20, dark: 0.7, bright: 0, contrast: 30 } : { mean: 100, dark: 0.1, bright: 0.01, contrast: 40 })) }; dark = false; return res; };
    const e = new Engine(createProject("t")), a = api(e, stills);
    const r = await run(a, "film_shot", SHOT);
    expect(r.ok, r.text).toBe(true);
    expect(r.image).toBeUndefined();
    expect(calls.every((c) => c.image === false && c.width <= 160)).toBe(true);
    expect(r.json.made).toContain("3 shots");
    expect(r.json.shots).toBe("0s camera → 6.8s orbit full → 9.9s close closeup (focus pull)");
    expect(r.json.fixed.join(" ")).toMatch(/Too dark from/);
    expect(r.json.open).toBeUndefined();
    expect(r.json.review).toMatch(/^Clean/);
    expect(r.text.length).toBeLessThan(600);
    const doc = await sceneOfClip(e.getState().project, a, r.json.clipId);
    expect(validateScene(doc).filter((i) => i.level === "error")).toEqual([]);
    expect(doc.events!.some((x) => x.obj === "post" && x.call === "exposure" && x.at > 9)).toBe(true);
    // One undo step: the clip goes.
    e.undo();
    expect(Object.values(e.getState().project.assets).filter((x) => x.kind === "scene")).toHaveLength(0);
  });
  it("re-shoots a clip's scene as a new version; image: true adds a small contact sheet", async () => {
    const stills: Stills = async (_p, ticks, o) => ({ ...(o.image === false ? {} : { image: { data: "AAAA", mimeType: "image/jpeg" } }), luma: ticks.map(() => ({ mean: 100, dark: 0.1, bright: 0, contrast: 40 })) });
    const e = new Engine(createProject("t")), a = api(e, stills);
    const made = await run(a, "film_shot", { template: "forest-clearing", action: "Ranger walks to the campfire", camera: "wide → full" });
    expect(made.ok, made.text).toBe(true);
    const again = await run(a, "film_shot", { clipId: made.json.clipId, camera: "wide → medium push in", image: true, newVersion: true });
    expect(again.ok, again.text).toBe(true);
    expect(again.image?.mimeType).toBe("image/jpeg");
    expect(again.json.version).toMatch(/^v2 of 2/);
    const doc = await sceneOfClip(e.getState().project, a, made.json.clipId);
    expect(doc.events!.some((x) => x.call === "dolly")).toBe(true);
    expect((await run(a, "film_shot", { template: "nope" })).text).toContain("No template");
  });
});

describe("Scene Phase 8: film_sequence", () => {
  it("four shots back to back on the timeline, one undo step, a line per shot", async () => {
    const e = new Engine(createProject("t")), a = api(e);
    const r = await run(a, "film_sequence", { template: "village-street", characters: ["Ana", "Ben"], mood: "dusk", shots: [
      "Ana walks to the lantern | wide → full", "Ana turns to Ben and waves | medium → close-up", "Ben stands and walks to Ana | full follow", "Ana says \"Shall we?\" | close-up | 3s",
    ] });
    expect(r.ok, r.text).toBe(true);
    expect(r.json.clipIds).toHaveLength(4);
    expect(r.json.shots).toHaveLength(4);
    expect(r.json.review).toMatch(/^Clean/);
    const p = e.getState().project;
    const pls = p.compositions[p.rootCompositionId].tracks.flatMap((t) => t.placements).sort((x, y) => x.startTicks - y.startTicks);
    expect(pls.map((x) => x.id)).toEqual(r.json.clipIds);
    for (let i = 1; i < pls.length; i++) expect(pls[i].startTicks).toBe(pls[i - 1].startTicks + pls[i - 1].durationTicks);
    e.undo();
    expect(Object.values(e.getState().project.assets).filter((x) => x.kind === "scene")).toHaveLength(0);
  }, 20000); // Phase 9: four acting shots, each filmed and reviewed
  it("storyboard: true films the storyboard's scene shots as new versions of their scene assets, cast from their references", async () => {
    const sb = {
      format: "dionysus.storyboard/1", version: "3.1", meta: { title: "Evening", aspect: "16:9" },
      assets: [
        { id: "ana", name: "Ana", type: "character", prompt: "a courier in a blue coat" },
        { id: "ben", name: "Ben", type: "character", prompt: "an old man" },
        { id: "sc1", name: "Street 1", type: "scene", prompt: "The village street at dusk, wide." }, { id: "sc2", name: "Street 2", type: "scene", prompt: "The village street at dusk, closer." },
      ],
      shots: [
        { id: "s1", title: "Arrival", durationSec: 7, render: "scene", clip: "sc1", camera: "wide → full", prompt: "Ana walks to the lantern", assets: ["ana", "ben"] },
        { id: "s2", title: "Greeting", durationSec: 4, render: "scene", clip: "sc2", camera: "medium → close-up", prompt: "Ana turns to Ben and waves", assets: ["ana", "ben"] },
      ],
    };
    const v = validateStoryboard(sb);
    expect(v.ok, JSON.stringify(v)).toBe(true);
    const e = new Engine(createProject("t"));
    e.dispatch(cmd.createStoryboard(v.ok ? v.doc : (undefined as never)));
    const a = api(e);
    const r = await run(a, "film_sequence", { storyboard: true, template: "village-street" });
    expect(r.ok, r.text).toBe(true);
    expect(r.json.storyboardShots).toEqual(["s1", "s2"]);
    const p = e.getState().project;
    for (const id of ["sc1", "sc2"]) {
      const vs = board.versionsOf(p, p.storyboard!.slots[id]);
      expect(vs).toHaveLength(1);
      const d = parseScene(await readBlob(a.m.get(vs[0].media.blobKey)!)).doc!;
      expect(d.objects.filter((o) => o.character).map((o) => o.id)).toEqual(["ana", "ben"]);
    }
    expect((await run(api(new Engine(createProject("t"))), "film_sequence", { storyboard: true, template: "village-street" })).text).toContain("No storyboard");
  });
});

describe("Scene Phase 8: check_scene in words", () => {
  it("reports framing, cuts and pacing, and measures the light offscreen (no image); light: false skips it", async () => {
    const seen: (boolean | undefined)[] = [];
    const stills: Stills = async (_p, ticks, o) => { seen.push(o.image); return { luma: ticks.map(() => ({ mean: 110, dark: 0, bright: 0, contrast: 4 })) }; };
    const e = new Engine(createProject("t")), a = api(e, stills);
    const made = await run(a, "use_template", { template: "village-street", durationSec: 30 });
    const c = await run(a, "check_scene", { clipId: made.json.clipId });
    expect(c.ok, c.text).toBe(true);
    expect(c.image).toBeUndefined();
    const kinds = c.json.problems.map((x: { kind: string }) => x.kind);
    expect(kinds).toContain("flat");
    expect(kinds).toContain("idle");
    expect(seen).toEqual([false]);
    const off = await run(a, "check_scene", { clipId: made.json.clipId, light: false });
    expect(off.json.problems.map((x: { kind: string }) => x.kind)).not.toContain("flat");
    expect(seen).toHaveLength(1);
  });
});
