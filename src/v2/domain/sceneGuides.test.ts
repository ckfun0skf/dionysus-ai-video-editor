/** P106: the scene editor's framing guides and viewfinder, kept in the scene's "editor" block and never rendered. */
import { describe, expect, it } from "vitest";
import { validateScene, type SceneDoc, type SceneIssue } from "./scene";
import { scenePageKey } from "../render/scenePage";
import { applySceneTool } from "./sceneAgent";
import { sceneDiff } from "./sceneCompact";
import { drawGuides, guideShapes, parseSceneGuides, sceneGuidesOf, sceneViewfinderOn, setSceneEditorPrefs, toggleSceneGuide, type GuidePen } from "./sceneGuides";

const base: SceneDoc = { format: "dionysus.scene/1", objects: [{ id: "a", shape: "box" }] } as SceneDoc;

describe("P106 framing guides", () => {
  it("reads words and lists; none / all; names what is wrong", () => {
    expect(parseSceneGuides("rule of thirds, title")).toEqual(["thirds", "title-safe"]);
    expect(parseSceneGuides(["Centre", "action safe", "thirds"])).toEqual(["thirds", "action-safe", "center"]);
    expect(parseSceneGuides(true)).toEqual(["thirds", "action-safe", "title-safe", "center"]);
    expect(parseSceneGuides("none")).toEqual([]);
    expect(parseSceneGuides(["grid"])).toEqual({ error: expect.stringContaining('"grid" is not a guide') });
    expect(parseSceneGuides(3)).toMatchObject({ error: expect.any(String) });
  });

  it("an empty editor block goes away; the page key and the render never see it", () => {
    const on = toggleSceneGuide(setSceneEditorPrefs(base, { viewfinder: false }), "thirds");
    expect(on.editor).toEqual({ guides: ["thirds"], viewfinder: false });
    expect(sceneGuidesOf(on)).toEqual(["thirds"]);
    expect(sceneViewfinderOn(on)).toBe(false);
    expect(sceneViewfinderOn(base)).toBe(true);
    expect(scenePageKey(on)).toBe(scenePageKey(base));
    const off = setSceneEditorPrefs(toggleSceneGuide(on, "thirds"), { viewfinder: true });
    expect(off).toEqual(base);
    expect("editor" in off).toBe(false);
  });

  it("validates the editor block: unknown guides and fields are warnings, wrong types errors", () => {
    const issues = (editor: unknown) => validateScene({ ...base, editor }).filter((i: SceneIssue) => i.path.startsWith("editor"));
    expect(issues({ guides: ["thirds"], viewfinder: true })).toEqual([]);
    expect(issues({ guides: ["grid"] })).toEqual([expect.objectContaining({ level: "warning", path: "editor.guides[0]" })]);
    expect(issues({ guides: "thirds" })[0]).toMatchObject({ level: "error" });
    expect(issues({ viewfinder: "yes" })[0]).toMatchObject({ level: "error", path: "editor.viewfinder" });
    expect(issues({ grid: 1 })[0]).toMatchObject({ level: "warning" });
  });

  it("shapes in frame fractions: thirds lines, safe boxes per SMPTE ST 2046-1 (93 % / 90 %), a centre cross", () => {
    const s = guideShapes(["thirds", "action-safe", "title-safe", "center"]);
    expect(s.lines).toHaveLength(6);
    expect(s.lines[0]).toEqual([1 / 3, 0, 1 / 3, 1]);
    expect(s.boxes.map((b) => [b.label, +b.x.toFixed(3), +b.w.toFixed(3), b.dashed])).toEqual([["action safe", 0.035, 0.93, false], ["title safe", 0.05, 0.9, true]]);
    // Drawn on a 2D pen: lines, then the boxes, in pixels of the frame rectangle.
    const calls: string[] = [];
    const pen = new Proxy({} as GuidePen, { get: (_t, k) => (typeof k === "string" && !["lineWidth", "strokeStyle", "fillStyle", "font"].includes(k) ? (...a: number[]) => calls.push(`${k}(${a.map((x) => (typeof x === "number" ? Math.round(x) : x)).join(",")})`) : undefined), set: () => true });
    drawGuides(pen, ["title-safe"], 10, 20, 1000, 500);
    expect(calls).toContain("strokeRect(60,45,900,450)");
    drawGuides(pen, [], 0, 0, 10, 10);
    expect(calls.filter((c) => c === "save()")).toHaveLength(1);
  });

  it("set_scene_world turns guides and the viewfinder on and off", () => {
    const r = applySceneTool("set_scene_world", base, { guides: "thirds and title safe", viewfinder: false });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.editor).toEqual({ guides: ["thirds", "title-safe"], viewfinder: false });
    expect(sceneDiff(base, r.doc).summary).toBe("+1 (editor)");
    const back = applySceneTool("set_scene_world", r.doc, { guides: "none", viewfinder: true });
    expect(back.ok && "editor" in back.doc).toBe(false);
    expect(applySceneTool("set_scene_world", base, { guides: ["grid"] })).toMatchObject({ ok: false });
    expect(applySceneTool("set_scene_world", base, { viewfinder: "on" })).toMatchObject({ ok: false });
  });
});
