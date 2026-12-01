/**
 * Scene Phase 7 (#362): compact reads (one-liners, detail for one item) and diff results.
 */
import { describe, expect, it } from "vitest";
import type { SceneDoc } from "./scene";
import { applySceneTool, sceneObjectsForAgent } from "./sceneAgent";
import { diffSummary, eventLine, objectLine, sceneBrief, sceneDetail, sceneDiff, sceneObjectsSummary } from "./sceneCompact";
import { sceneFromTemplate } from "./sceneTemplates";

const village = (): SceneDoc => { const r = sceneFromTemplate("village-street", { timeTo: "night", blocking: "Hero walks to the bench and waves." }); if ("error" in r) throw new Error(r.error); return r.doc; };
const ok = (r: ReturnType<typeof applySceneTool>) => { if (!r.ok) throw new Error(r.error); return r.doc; };

describe("compact reads", () => {
  it("one line per object, light, camera and event; files, functions and calls left out", () => {
    const d = village();
    const b = sceneBrief(d);
    expect(b.scene).toBe(`"Village street at dusk" · 14s · ${d.objects.length} objects · ${d.events!.length} events · 3 cameras`);
    expect(b.objects).toContain('house "Timber-framed house": model house-timber at [1.2, 0, -5.2] size 7.9');
    expect(b.objects).toContain('hero "Hero": character character-woman at [-5, 0, 0.6] h 1.68 turn 90°');
    expect(b.objects.find((l) => l.startsWith("grass"))).toBe("grass: scatter grass-tall ×5000 size 0.5");
    expect(b.objects.find((l) => l.startsWith("fireflies"))).toBe("fireflies: particles fireflies at [0, 0.3, 0.5] opacity 0");
    expect(b.lights.find((l) => l.startsWith("lantern-glow"))).toBe("lantern-glow: point #ffb060 ×1.2 at [3.1, 2.1, -1.1]");
    expect(b.cameras[2]).toMatch(/^close "Close-up": fov [\d.]+ at \[.*\] → \[.*\] 50mm$/);
    expect(b.shots).toBe("0s camera (Wide) → 6.5s orbit (Orbit) → 10.5s close (Close-up)");
    expect(b.events.some((l) => /^#\d+ 0\.5s hero\.walkTo path=\[\[/.test(l))).toBe(true);
    expect(b.assets).toContain("house-timber");
    expect(b.problems).toBe("none");
    // Much smaller than the scene itself and than the full listing.
    expect(JSON.stringify(b).length).toBeLessThan(JSON.stringify(d).length * 0.6);
    const s = sceneObjectsSummary(d);
    expect(JSON.stringify(s).length).toBeLessThan(JSON.stringify(sceneObjectsForAgent(d)).length / 10);
    expect(s.calls.find((c) => c.objects.includes("hero"))?.calls).toContain("walkTo");
    expect(s.cameraCalls).toContain("orbit");
  });

  it("detail expands one object, camera, light, look entry or event", () => {
    const d = village();
    const hero = sceneDetail(d, "hero") as Record<string, any>;
    expect(hero.object).toMatchObject({ id: "hero", model: "character-woman.glb" });
    expect(hero.file).toBe("character-woman");
    expect(hero.calls.find((c: { call: string }) => c.call === "walkTo")).toMatchObject({ instant: true, args: { path: expect.stringContaining("[x, y, z]") } });
    expect(hero.events.length).toBeGreaterThan(0);
    expect(sceneDetail(d, "orbit")).toMatchObject({ camera: { id: "orbit", name: "Orbit" } });
    expect(sceneDetail(d, "sun")).toMatchObject({ light: { id: "sun", type: "directional" } });
    expect(sceneDetail(d, "post")).toMatchObject({ post: { toneMapping: "aces" } });
    expect(sceneDetail(d, "world")).toMatchObject({ world: { background: expect.any(String) }, durationSec: 14 });
    const e = sceneDetail(d, 0) as Record<string, any>;
    expect(e.index).toBe(0);
    expect(e.event).toEqual(d.events![0]);
    expect(sceneDetail(d, "#0")).toEqual(e);
    expect(sceneDetail(d, 999)).toMatchObject({ error: expect.stringContaining("indices 0..") });
    expect(sceneDetail(d, "nope")).toMatchObject({ error: expect.stringContaining("hero") });
  });

  it("lines for odd objects", () => {
    const d: SceneDoc = { format: "dionysus.scene/1", objects: [{ id: "s", shape: "sphere", position: [0, 1, 0], visible: false, scale: [1, 2, 1], functions: { pop: { set: {} } } as never }] };
    expect(objectLine(d, d.objects[0])).toBe("s: sphere at [0, 1, 0] scale [1, 2, 1] hidden fns pop");
    expect(eventLine({ at: 1.23456, obj: "s", call: "moveTo", args: { position: [1, 2, 3] }, dur: 2, ease: "inOut" }, 4)).toBe("#4 1.23s+2 s.moveTo position=[1,2,3] ~inOut");
  });
});

describe("diff results", () => {
  it("names what an edit added, changed and removed", () => {
    const d = village();
    const added = ok(applySceneTool("add_scene_object", d, { shape: "box", id: "cart" }));
    expect(sceneDiff(d, added)).toEqual({ added: ["cart"], changed: [], removed: [], summary: "+1 (cart)" });
    const moved = ok(applySceneTool("set_scene_object", added, { objectId: "cart", props: { position: [1, 0, 1] } }));
    expect(sceneDiff(added, moved).changed).toEqual(["cart"]);
    const n = moved.events!.length;
    const ev = ok(applySceneTool("add_scene_event", moved, { event: { at: 1, obj: "cart", call: "moveTo", args: { position: [2, 0, 1] }, dur: 1 } }));
    expect(sceneDiff(moved, ev).added).toEqual([`#${n} cart.moveTo@1`]);
    const re = ok(applySceneTool("retime_scene_event", ev, { index: 0, shiftSec: 0.5 }));
    expect(sceneDiff(ev, re).changed).toEqual([`#0 ${ev.events![0].obj}.${ev.events![0].call}@${ev.events![0].at + 0.5}`]);
    const rm = ok(applySceneTool("remove_scene_event", re, { index: 0 }));
    expect(sceneDiff(re, rm).removed).toHaveLength(1);
    const light = ok(applySceneTool("set_scene_light", rm, { light: "sun", intensity: 3 }));
    expect(sceneDiff(rm, light).changed).toEqual(["light:sun"]);
    const mood = ok(applySceneTool("set_mood", light, { palette: "cool" }));
    expect(sceneDiff(light, mood).changed).toEqual(["world.post"]);
    const cam = ok(applySceneTool("set_scene_camera", mood, { id: "top", position: [0, 9, 0], lookAt: [0, 0, 0] }));
    expect(sceneDiff(mood, cam).added).toEqual(["camera:top"]);
    const gone = ok(applySceneTool("remove_scene_object", cam, { objectId: "cart" }));
    const g = sceneDiff(cam, gone);
    expect(g.removed).toEqual(expect.arrayContaining(["cart", `#${n - 1} cart.moveTo@1`]));
    expect(g.summary).toMatch(/^−2 \(/);
    const asset = ok(applySceneTool("use_asset", gone, { asset: "cart" }));
    expect(sceneDiff(gone, asset).added).toEqual(["cart", "asset:cart.glb"]);
    expect(sceneDiff(d, d).summary).toBe("Nothing changed.");
  });

  it("summaries list a few ids per group", () => {
    expect(diffSummary({ added: ["a", "b", "c", "d", "e", "f", "g", "h"], changed: ["world.post"], removed: [] })).toBe("+8 (a, b, c, d, e, f, +2 more) · ~1 (world.post)");
  });
});
