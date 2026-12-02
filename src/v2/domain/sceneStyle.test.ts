/**
 * Scene Phase 10 (#365): style presets — a scene without a style is the same object (old scenes render exactly as
 * before); a preset fills in materials, post, shadows, halos, shorelines and scatter sway; objects keep their glow and
 * can pick another preset or none; grading combines with the scene's; the words for each preset; validation;
 * templates, film_shot and the mood words take a style; the new look fields validate and resolve.
 */
import { describe, expect, it } from "vitest";
import { stateAt, validateScene, type SceneDoc } from "./scene";
import { postBase, lookStructure } from "./sceneLook";
import { sceneWorldData } from "./sceneWorld";
import { mergeMaterial, mergePost, SCENE_STYLE_PRESETS, SCENE_STYLES, setSceneStyle, styledDoc, styleNameOf } from "./sceneStyle";
import { sceneFromTemplate } from "./sceneTemplates";
import { filmShot, parseMood } from "./sceneShot";
import { BENCHMARK_SHOT } from "./__fixtures__/benchmarkShot";

const must = <T,>(r: T | { error: string }): T => { if (r && typeof r === "object" && "error" in r) throw new Error((r as { error: string }).error); return r as T; };
const errors = (d: unknown) => validateScene(d).filter((i) => i.level === "error").map((i) => `${i.path}: ${i.message}`);
const warnings = (d: unknown) => validateScene(d).filter((i) => i.level === "warning").map((i) => `${i.path}: ${i.message}`);

function base(): SceneDoc {
  return {
    format: "dionysus.scene/1",
    world: {
      lights: [{ type: "hemisphere", intensity: 1 }, { id: "sun", type: "directional", position: [3, 5, 2], shadow: true }, { id: "lamp", type: "point", position: [1, 2, 0] }],
      post: { toneMapping: "aces", exposure: 0.8, contrast: 1.1, saturation: 1.1, lift: [0.02, 0, 0.04], vignette: 0.3, bloom: { strength: 0.3, threshold: 1.1 }, dof: { focus: 6 } },
    },
    objects: [
      { id: "house", shape: "box", material: { type: "toon", steps: 3, outline: { width: 0.01 } } },
      { id: "sign", shape: "box", material: { type: "toon", emissive: "#ffaa00", emissiveIntensity: 2, roughness: 0.2 } },
      { id: "dome", shape: "sphere", material: "unlit" },
      { id: "ana", character: {} },
      { id: "ground", terrain: { size: 20 } },
      { id: "grass", shape: "cone", size: [0.1, 0.4], scatter: { count: 20, wind: 1 } },
      { id: "pond", position: [5, 0, 5], water: { size: 4 } },
      { id: "dust", particles: { preset: "dust" } },
      { id: "fx", script: { file: "fx.js" } },
    ],
  };
}

describe("Scene Phase 10: style presets", () => {
  it("a scene without a style is untouched (the same object), so older scenes render exactly as before", () => {
    const d = base();
    expect(styledDoc(d)).toBe(d);
    expect(styledDoc(BENCHMARK_SHOT)).toBe(BENCHMARK_SHOT);
    expect(stateAt(d, 1)).toEqual(stateAt(structuredClone(d), 1));
    // Older post state has none of the new keys.
    expect(Object.keys(postBase(d.world as Record<string, unknown>)!)).not.toContain("godRays");
    expect(lookStructure(BENCHMARK_SHOT.world, BENCHMARK_SHOT.objects)).toHaveLength(5);
  });

  it("names the five presets, each with all its parts, and reads words for them", () => {
    expect([...SCENE_STYLES]).toEqual(["anime", "painterly", "arcane", "storybook", "diorama"]);
    for (const s of SCENE_STYLES) {
      const p = SCENE_STYLE_PRESETS[s];
      expect(p.description.length, s).toBeGreaterThan(40);
      for (const k of ["material", "character", "terrain", "scatter"] as const) expect(p[k].type, `${s}.${k}`).toBeDefined();
      const d = { ...base(), world: { ...base().world, style: s } };
      expect(errors(styledDoc(d)), s).toEqual([]);
    }
    expect(styleNameOf("anime cel")).toBe("anime");
    expect(styleNameOf("Genshin-like")).toBe("anime");
    expect(styleNameOf("BotW-like, painterly")).toBe("painterly");
    expect(styleNameOf("Arcane-like")).toBe("arcane");
    expect(styleNameOf("picture book")).toBe("storybook");
    expect(styleNameOf("low-poly diorama")).toBe("diorama");
    expect(styleNameOf("photoreal")).toBeUndefined();
  });

  it("fills in materials by kind, keeps glow / gloss / unlit, and skips water, particles and scripts", () => {
    const d: SceneDoc = { ...base(), world: { ...base().world, style: "anime" } };
    const s = styledDoc(d);
    expect(styledDoc(d)).toBe(s); // memoised
    const o = (id: string) => s.objects.find((x) => x.id === id)!;
    expect(o("house").material).toEqual(SCENE_STYLE_PRESETS.anime.material);
    expect(o("sign").material).toMatchObject({ type: "cel", emissive: "#ffaa00", emissiveIntensity: 2, roughness: 0.2, outline: SCENE_STYLE_PRESETS.anime.material.outline });
    expect(o("dome").material).toMatchObject({ type: "unlit" });
    expect(o("ana").material).toEqual(SCENE_STYLE_PRESETS.anime.character);
    expect(o("ground").material).toEqual(SCENE_STYLE_PRESETS.anime.terrain);
    expect(o("grass").material).toEqual(SCENE_STYLE_PRESETS.anime.scatter);
    expect(o("grass").scatter).toMatchObject({ fullSway: true });
    expect(o("pond").material).toBeUndefined();
    expect(o("pond").water).toMatchObject({ shore: SCENE_STYLE_PRESETS.anime.shore });
    expect(o("dust")).toBe(d.objects.find((x) => x.id === "dust"));
    expect(o("fx")).toBe(d.objects.find((x) => x.id === "fx"));
    // The world: shadow filter, soft radius on casters, halos on lamps.
    expect(s.world!.shadows).toEqual({ type: "pcfsoft" });
    expect(s.world!.lights![1].shadow).toEqual({ radius: 2 });
    expect(s.world!.lights![2].halo).toEqual(SCENE_STYLE_PRESETS.anime.halo);
    expect(s.world!.lights![0]).toBe(d.world!.lights![0]);
    // The stored document is unchanged (the preset is a word).
    expect(d.objects[0].material).toEqual({ type: "toon", steps: 3, outline: { width: 0.01 } });
  });

  it("an object picks another preset or none; what the scene sets on lights, water and scatter wins", () => {
    const d = base();
    d.world!.style = "painterly";
    d.objects = d.objects.map((o) => (o.id === "house" ? { ...o, style: "arcane" as const } : o.id === "sign" ? { ...o, style: "none" as const } : o.id === "pond" ? { ...o, water: { size: 4, shore: 0 } } : o.id === "grass" ? { ...o, scatter: { count: 20, fullSway: false } } : o));
    d.world!.lights![2] = { ...d.world!.lights![2], halo: false };
    d.world!.lights![1] = { ...d.world!.lights![1], shadow: { radius: 9 } };
    const s = styledDoc(d);
    const o = (id: string) => s.objects.find((x) => x.id === id)!;
    expect(o("house").material).toEqual(SCENE_STYLE_PRESETS.arcane.material);
    expect(o("sign")).toBe(d.objects.find((x) => x.id === "sign"));
    expect(o("pond").water!.shore).toBe(0);
    expect(o("grass").scatter!.fullSway).toBe(false);
    expect(s.world!.lights![2].halo).toBe(false);
    expect(s.world!.lights![1].shadow).toEqual({ radius: 9 });
    // An object's style works without a scene style too.
    const one: SceneDoc = { format: "dionysus.scene/1", objects: [{ id: "a", style: "diorama" }, { id: "b" }] };
    expect(styledDoc(one).objects[0].material).toEqual(SCENE_STYLE_PRESETS.diorama.material);
    expect(styledDoc(one).objects[1]).toBe(one.objects[1]);
    expect(styledDoc(one).world).toBeUndefined();
  });

  it("grading combines with the scene's own; exposure, focus and bloom stay the scene's", () => {
    const p = mergePost(SCENE_STYLE_PRESETS.arcane.post, base().world!.post);
    expect(p.exposure).toBe(0.8);
    expect(p.contrast).toBeCloseTo(1.1 * 1.35, 4);
    expect(p.saturation).toBeCloseTo(1.1 * 0.9, 4);
    expect(p.lift).toEqual([0, 0, 0.08]);
    expect(p.vignette).toBe(0.45);
    expect(p.bloom).toEqual({ strength: 0.3, threshold: 1.1 });
    expect(p.dof).toEqual({ focus: 6 });
    expect(p.paper).toBe(0.25);
    expect(p.godRays).toEqual({ strength: 0.45 });
    expect(mergePost(SCENE_STYLE_PRESETS.anime.post, { godRays: false }).godRays).toBeUndefined();
    expect(mergePost(SCENE_STYLE_PRESETS.anime.post, { godRays: { strength: 2 } }).godRays).toEqual({ strength: 2 });
    expect(mergePost(SCENE_STYLE_PRESETS.anime.post, undefined)).toEqual(SCENE_STYLE_PRESETS.anime.post);
    expect(mergeMaterial(SCENE_STYLE_PRESETS.anime.material, "keep")).toMatchObject({ type: "keep", outline: SCENE_STYLE_PRESETS.anime.material.outline });
    // The evaluator draws the styled post.
    const d = { ...base(), world: { ...base().world, style: "painterly" as const } };
    const st = stateAt(d, 0).post!;
    expect(st.paint).toBe(0.6);
    expect(st.godRays).toEqual({ strength: 0.5, decay: 0.96, density: 0.8, threshold: 0.75 });
    expect(st.exposure).toBe(0.8);
  });

  it("validates style words, and setSceneStyle takes words and null", () => {
    expect(errors({ ...base(), world: { style: "anime" } })).toEqual([]);
    expect(errors({ ...base(), world: { style: "anime cel" } })).toEqual(['world.style: must be one of "anime", "painterly", "arcane", "storybook", "diorama" (did you mean "anime"?).']);
    expect(errors({ format: "dionysus.scene/1", objects: [{ id: "a", style: "shiny" }] })[0]).toMatch(/^objects\[0\]\.style: must be one of/);
    expect(warnings({ format: "dionysus.scene/1", objects: [{ id: "a", style: "none" }] })).toContain("objects[0].style: \"none\" opts out of the scene's style, but the scene has no world.style.");
    const d = must(setSceneStyle(base(), "BotW-like")).doc;
    expect(d.world!.style).toBe("painterly");
    expect(must(setSceneStyle(d, null)).doc.world!.style).toBeUndefined();
    expect(setSceneStyle(d, "photoreal")).toEqual({ error: expect.stringMatching(/^"style" must be one of/) });
  });

  it("the new look fields validate (cel, grain, flat, halo, shadows, post extras, shore, sway, LOD)", () => {
    const ok: SceneDoc = {
      format: "dionysus.scene/1",
      world: {
        shadows: { type: "vsm" }, lights: [{ type: "point", position: [0, 2, 0], halo: { size: 2, strength: 1 } }],
        post: { godRays: { strength: 1, decay: 0.95, density: 1, threshold: 0.5 }, paint: 0.5, paper: 0.3, tiltShift: 0.6 },
      },
      objects: [
        { id: "a", material: { type: "cel", threshold: 0.4, softness: 0.1, shadowColor: "#334455", face: 0.8, grain: 0.3, flat: true } },
        { id: "w", water: { size: 4, shore: 0.6 } },
        { id: "s", shape: "cone", scatter: { count: 10, wind: 1, fullSway: true, lod: { simplify: 20, detail: 8 } } },
      ],
    };
    expect(errors(ok)).toEqual([]);
    const bad = structuredClone(ok);
    bad.world!.shadows = { type: "soft" as never };
    bad.world!.lights![0] = { type: "ambient", halo: true };
    (bad.world!.post as Record<string, unknown>).paint = 2;
    bad.objects[0].material = { type: "cel", softness: 0.9 };
    bad.objects[2].scatter = { lod: { detail: 40, simplify: 5 } };
    expect(errors(bad)).toEqual([
      "world.post.paint: must be a number from 0 to 1.",
      'world.shadows.type: must be one of "pcf", "pcfsoft", "vsm".',
      "objects[0].material.softness: must be a number from 0 to 0.5.",
      "objects[2].scatter.lod.detail: must be 2–32 grid cells.",
    ]);
    expect(warnings(bad)).toContain("world.lights[0].halo: only a point light (a lamp) has a halo.");
    // The world data carries the new fields only when used.
    const data = sceneWorldData(ok)!;
    expect(data.w).toMatchObject({ shore: 0.6 });
    expect(data.s).toMatchObject({ simplify: 20, detail: 8, fullSway: true, lod: 0 });
    const plain = sceneWorldData({ ...ok, objects: [{ id: "w", water: { size: 4 } }] })!;
    expect(Object.keys(plain.w as object)).not.toContain("shore");
  });

  it("templates, film_shot and the mood words take a style", () => {
    const t = must(sceneFromTemplate("village-street", { style: "Genshin-like" })).doc;
    expect(t.world!.style).toBe("anime");
    expect(errors(t)).toEqual([]);
    expect(sceneFromTemplate("village-street", { style: "photoreal" })).toEqual({ error: expect.stringMatching(/^"style" must be one of/) });
    expect(parseMood("dusk, painterly")).toMatchObject({ timeOfDay: "dusk", style: "painterly" });
    expect(parseMood({ style: "arcane" })).toEqual({ style: "arcane" });
    const f = must(filmShot({ template: "village-street", action: "Hero waves.", camera: "wide", style: "storybook", durationSec: 4 }));
    expect(f.doc.world!.style).toBe("storybook");
    const g = must(filmShot({ template: "village-street", action: "Hero waves.", camera: "wide", mood: "golden, low-poly diorama", durationSec: 4 }));
    expect(g.doc.world!.style).toBe("diorama");
  });
});
