/**
 * Scene Phase 7 (#362): scene templates — every built-in template builds a valid scene from built-in assets with no
 * staging problems; the overrides (time of day, a change of light, palette, post, characters, blocking, length, seed)
 * do what they say; project templates (saved scenes) take the same overrides; everything is deterministic.
 */
import { describe, expect, it } from "vitest";
import { sceneShots, validateScene, type SceneDoc } from "./scene";
import { checkScene } from "./sceneStage";
import { findSceneAsset, sceneAssetRefs, type SceneLibraryStore } from "./sceneAssets";
import { builtinTemplate, findSceneTemplate, SCENE_TEMPLATES, sceneTemplateList, templateFromScene, templateOverridesProblem, sceneFromTemplate } from "./sceneTemplates";

const must = <T,>(r: T | { error: string }): T => { if (r && typeof r === "object" && "error" in r) throw new Error((r as { error: string }).error); return r as T; };
const ids = (d: SceneDoc) => d.objects.map((o) => o.id);

describe("built-in scene templates", () => {
  it("are the six of the issue, each with roles and cameras", () => {
    expect(SCENE_TEMPLATES.map((t) => t.id)).toEqual(["village-street", "forest-clearing", "tavern-interior", "rooftop-night", "beach-golden", "classroom"]);
    for (const t of SCENE_TEMPLATES) {
      expect(t.roles.length, t.id).toBeGreaterThanOrEqual(2);
      expect(t.cameras[0].id, t.id).toBe("camera");
      expect(t.cameras.length, t.id).toBe(3);
    }
    expect(builtinTemplate("Village street")?.id).toBe("village-street");
    expect(builtinTemplate("tavern")?.id).toBe("tavern-interior");
    expect(builtinTemplate("nope")).toBeUndefined();
  });

  it.each(SCENE_TEMPLATES.map((t) => [t.id]))("%s builds a valid scene from built-in assets with no staging problems", (id) => {
    const r = must(sceneFromTemplate(id));
    const d = r.doc;
    expect(validateScene(d).filter((i) => i.level === "error")).toEqual([]);
    expect(checkScene(d).filter((c) => c.level === "warning")).toEqual([]);
    // Built from the Phase 6 built-in set by reference: no embedded models.
    expect(Object.keys(d.files ?? {}).filter((f) => /\.(glb|vrm|hdr)$/i.test(f))).toEqual([]);
    for (const asset of Object.values(sceneAssetRefs(d))) expect(findSceneAsset(asset, undefined), asset).toBeDefined();
    expect(Object.keys(sceneAssetRefs(d)).length).toBeGreaterThan(3);
    // The roles are characters, the cameras cut in order.
    for (const role of r.report.roles) expect(d.objects.find((o) => o.id === role.id)?.character, role.id).toBeDefined();
    expect(sceneShots(d).map((s) => s.camera)).toEqual(r.report.cameras);
    expect(sceneShots(d)[0].at).toBe(0);
  });

  it("exports at 2x by default; a project template keeps what it saved", () => {
    for (const t of SCENE_TEMPLATES) expect(must(sceneFromTemplate(t.id, { style: "anime", timeOfDay: "night" })).doc.world?.export, t.id).toEqual({ supersample: 2 });
    const saved = (world: SceneDoc["world"]) => ({ "my/t": { id: "my/t", title: "Mine", kind: "template", license: "x", block: { scene: { format: "dionysus.scene/1", world, objects: [{ id: "a", shape: "box" }] } } } }) as unknown as SceneLibraryStore;
    expect(must(sceneFromTemplate("my/t", {}, saved({}))).doc.world?.export).toBeUndefined();
    expect(must(sceneFromTemplate("my/t", {}, saved({ export: { supersample: 3 } }))).doc.world?.export).toEqual({ supersample: 3 });
  });

  it("is deterministic", () => {
    for (const t of SCENE_TEMPLATES) expect(JSON.stringify(must(sceneFromTemplate(t.id, { timeTo: "night", blocking: "camera pushes in" })).doc)).toBe(JSON.stringify(must(sceneFromTemplate(t.id, { timeTo: "night", blocking: "camera pushes in" })).doc));
  });
});

describe("template overrides", () => {
  it("time of day relights it; the template's own time keeps its look", () => {
    const own = must(sceneFromTemplate("village-street")).doc;
    expect(own.world?.sky).toMatchObject({ elevation: 6 }); // the dusk-village look as authored
    const noon = must(sceneFromTemplate("village-street", { timeOfDay: "noon" })).doc;
    expect(noon.world?.sky).toMatchObject({ elevation: 62 });
    expect(noon.world?.background).not.toBe(own.world?.background);
    // By day the fireflies are left out.
    expect(ids(noon)).not.toContain("fireflies");
    // Indoors the time of day changes the lights, not a sky.
    const tavern = must(sceneFromTemplate("tavern-interior", { timeOfDay: "morning" })).doc;
    expect(tavern.world?.sky).toBeUndefined();
    expect(tavern.world?.lights?.find((l) => l.id === "fill")?.color).toBe("#cfe0ff");
  });

  it("timeTo changes the light over the clip, and the fireflies fade in as it fades", () => {
    const d = must(sceneFromTemplate("village-street", { timeTo: "night", durationSec: 20 })).doc;
    const sky = d.events!.find((e) => e.obj === "sky" && e.call === "sunElevation")!;
    expect(sky).toMatchObject({ at: 4, dur: 13, args: { value: -8 } });
    expect(d.objects.find((o) => o.id === "fireflies")?.opacity).toBe(0);
    expect(d.events!.find((e) => e.obj === "fireflies" && e.call === "opacity")).toMatchObject({ args: { value: 1 } });
    // The template's tuning (exposure) applies to the change too.
    expect(d.events!.find((e) => e.obj === "post" && e.call === "exposure")?.args?.value).toBeCloseTo(0.95 + 0.2, 5);
    // Cuts scale with the length.
    expect(sceneShots(d).map((s) => s.at)).toEqual([0, 9.28, 15]);
  });

  it("palette and post set the grade", () => {
    const d = must(sceneFromTemplate("beach-golden", { palette: "teal-orange", post: "dreamy" })).doc;
    expect(d.world?.post).toMatchObject({ saturation: 1.15, contrast: 1.1, bloom: { strength: 0.8 } });
  });

  it("characters fill the roles in order: names, assets, the mannequin, saved characters, extras, none", () => {
    const named = must(sceneFromTemplate("village-street", { characters: ["Ana", { name: "Old Ben", asset: "character-ranger" }] }));
    expect(named.report.roles).toEqual([
      { role: "hero", id: "ana", character: "character-woman" },
      { role: "elder", id: "old-ben", character: "character-ranger" },
    ]);
    // The cameras frame the role's new id; the seated role sits and watches the walker.
    expect(named.doc.events!.filter((e) => e.call === "frame").map((e) => e.args?.subject)).toEqual(["ana", "ana"]);
    expect(named.doc.events!.find((e) => e.obj === "old-ben" && e.call === "sit")?.args).toMatchObject({ seat: "bench" });
    expect(named.doc.events!.find((e) => e.obj === "old-ben" && e.call === "lookAt")?.args).toMatchObject({ target: "ana" });
    const manne = must(sceneFromTemplate("classroom", { characters: [{ id: "prof", asset: "mannequin", body: { cloth: "#aa3333" } }, "Kim", "Lee"] }));
    expect(manne.doc.objects.find((o) => o.id === "prof")?.character).toMatchObject({ body: { cloth: "#aa3333" } });
    expect(manne.report.roles.map((r) => r.id)).toEqual(["prof", "kim", "lee"]);
    const none = must(sceneFromTemplate("rooftop-night", { characters: [] }));
    expect(none.doc.objects.some((o) => o.character)).toBe(false);
    // Cameras without a role to frame fall back on a set piece.
    expect(sceneShots(none.doc).map((s) => s.camera)).toEqual(["camera", "over", "close"]);
    expect(validateScene(none.doc).filter((i) => i.level === "error")).toEqual([]);
    expect("error" in sceneFromTemplate("village-street", { characters: [{ asset: "house-tall" }] })).toBe(true);
  });

  it("blocking runs on the result and the framing cameras are fitted around it", () => {
    const r = must(sceneFromTemplate("village-street", { blocking: "Hero walks to the bench. Hero turns to camera and waves. Elder nods." }));
    expect(r.report.beats?.length).toBe(4);
    expect(r.doc.events!.some((e) => e.obj === "hero" && e.call === "walkTo")).toBe(true);
    expect(checkScene(r.doc).filter((c) => c.level === "warning" && (c.kind === "occluded" || c.kind === "out-of-frame"))).toEqual([]);
  });

  it("seed re-arranges the scatters only", () => {
    const a = must(sceneFromTemplate("forest-clearing")).doc, b = must(sceneFromTemplate("forest-clearing", { seed: 3 })).doc;
    const seeds = (d: SceneDoc) => d.objects.filter((o) => o.scatter).map((o) => o.scatter!.seed);
    expect(seeds(a)).not.toEqual(seeds(b));
    expect(ids(a)).toEqual(ids(b));
  });

  it("bad overrides name the choices", () => {
    expect(templateOverridesProblem({ timeOfDay: "midnight" })).toContain("dusk");
    expect(templateOverridesProblem({ palette: "sepia" })).toContain("teal-orange");
    expect(templateOverridesProblem({ characters: [{ role: "x" }] })).toContain('"role"');
    expect(templateOverridesProblem({ durationSec: -1 })).toContain("durationSec");
    const bad = sceneFromTemplate("castle");
    expect("error" in bad && bad.error).toContain("village-street");
  });
});

describe("project templates", () => {
  it("a saved scene is a template: embedded models go to the library, it takes the same overrides", () => {
    const base = must(sceneFromTemplate("tavern-interior", { characters: ["Mara", "Tom"] })).doc;
    const withFile: SceneDoc = { ...base, files: { ...(base.files ?? {}), "mug.glb": "data:model/gltf-binary;base64,Z2xURg==", "fx.js": "data:text/javascript;base64,ZXhwb3J0IGZ1bmN0aW9uIGJ1aWxkKCl7fQ==" }, objects: [...base.objects, { id: "mug", model: "mug.glb", size: 0.2, position: [1.6, 1.1, -3.2] }] };
    const t = templateFromScene(withFile, undefined);
    expect(t.embedded.map((e) => [e.file, e.id])).toEqual([["mug.glb", "my/mug"]]);
    expect(t.scene.files).toEqual({ "fx.js": withFile.files!["fx.js"] });
    expect(t.scene.assets?.["mug.glb"]).toBe("my/mug");
    const lib: SceneLibraryStore = {
      "my/mug": { id: "my/mug", title: "mug.glb", kind: "model", license: "CC0-1.0", file: { blobKey: "k", name: "mug.glb", mime: "model/gltf-binary", bytes: 8 } },
      "my/the-inn": { id: "my/the-inn", title: "The inn", kind: "template", license: "project template", block: { scene: t.scene } },
    };
    expect(sceneTemplateList(lib).at(-1)).toMatchObject({ id: "my/the-inn", from: "project", roles: ["mara", "tom"] });
    expect(findSceneTemplate("the inn", lib)).toMatchObject({ kind: "project", id: "my/the-inn" });
    // Same overrides: a new name for the first role, another character for the second, night falls.
    const r = must(sceneFromTemplate("The inn", { characters: ["Mara the Bold", { name: "Ser Gil", asset: "character-ranger" }], timeTo: "night", name: "Night at the inn" }, lib));
    expect(r.report.roles).toEqual([{ role: "mara", id: "mara", character: "as saved" }, { role: "tom", id: "ser-gil", character: "character-ranger" }]);
    expect(r.doc.objects.find((o) => o.id === "mara")?.name).toBe("Mara the Bold");
    expect(r.doc.events!.some((e) => JSON.stringify(e).includes('"tom"'))).toBe(false);
    expect(r.doc.events!.some((e) => e.obj === "ser-gil" && e.call === "sit")).toBe(true);
    expect(r.doc.name).toBe("Night at the inn");
    expect(validateScene(r.doc).filter((i) => i.level === "error")).toEqual([]);
    // Fewer characters than roles: the rest go, with what named them.
    const one = must(sceneFromTemplate("my/the-inn", { characters: ["Solo"] }, lib)).doc;
    expect(one.objects.filter((o) => o.character).map((o) => o.id)).toEqual(["mara"]);
    expect(validateScene(one).filter((i) => i.level === "error")).toEqual([]);
  });
});
