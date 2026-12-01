// @vitest-environment jsdom
/**
 * Scene Phase 7 (#362): the token benchmark (epic #366). The benchmark shot ("A stylized village street at dusk…") is
 * built from its brief through the scene agent tools (runSceneTool, the code the WebMCP tools run) the way an agent
 * would, and every call is measured: characters in (the tool input as JSON), characters out (the result text) and
 * images requested (review_scene contact sheets).
 *
 * Three runs:
 *  - "Phase 5/6 flow, Phase 6 results": search the assets, stage_scene with asset ids, set_mood, block_action, check →
 *    frame fixes → check, build_world, the clips and sky, review_scene, read the scene and event indices, the fixes
 *    review found (walk end, dusk, the elder sitting, brighter fill), review again, a last get_scene — with the results
 *    as Phase 6 wrote them (full reads, whole objects in edit results, indented JSON).
 *  - the same calls with Phase 7 results (compact reads, diff-only edit results).
 *  - the template flow: use_template (village-street with the brief's characters, the light fading to night and the
 *    blocking) and review_scene.
 *
 * `SCENE_TOKEN_REPORT=1` (npm run bench:scene-tokens) writes docs/v2/benchmark/phase7-tokens.md.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createProject, parseScene, validateScene, type Project, type SceneDoc, type StageBrief } from "../../domain";
import { Engine } from "../../engine";
import type { ClipAgentApi } from "../types";
import { resetSceneAgentSession, runSceneTool, type SceneToolOptions } from "./agent";
import { BENCHMARK_BLOCKING, BENCHMARK_BRIEF } from "../../domain/__fixtures__/benchmarkBrief";

const readBlob = (b: Blob) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });

interface Call { tool: string; in: number; out: number; image: boolean; ok: boolean }
interface Run { name: string; calls: Call[]; doc?: SceneDoc }

function harness(results: SceneToolOptions["results"]) {
  const e = new Engine(createProject("bench"));
  const m = new Map<string, Blob>();
  const api: ClipAgentApi = {
    project: () => e.getState().project, edit: (label, apply) => e.dispatch({ label, apply }),
    blobs: { async get(k) { return m.get(k); }, async put(k, b) { Object.defineProperty(b, "text", { value: () => readBlob(b), configurable: true }); m.set(k, b); } },
    // The contact sheet stands in for the rendered stills (the image's size is not counted: images are counted).
    stills: async (_p, ticks) => ({ image: { data: "AAAA", mimeType: "image/jpeg" }, luma: ticks.map(() => ({ mean: 96, dark: 0.1, bright: 0.01 })) }),
  };
  const calls: Call[] = [];
  const call = async (tool: string, input: Record<string, unknown>) => {
    const r = await runSceneTool(tool, input, api, { results });
    calls.push({ tool, in: JSON.stringify(input).length, out: r.text.length, image: !!r.image, ok: r.ok });
    if (!r.ok) throw new Error(`${tool}: ${r.text}`);
    return JSON.parse(r.text) as Record<string, any>;
  };
  const scene = async (clipId: string): Promise<SceneDoc> => {
    const p: Project = e.getState().project;
    const pl = Object.values(p.compositions).flatMap((c) => c.tracks.flatMap((t) => t.placements)).find((x) => x.id === clipId)!;
    const v = p.assets[pl.source.assetId].versions.find((x) => x.id === (pl.source as { versionId?: string }).versionId)!;
    return parseScene(await readBlob(m.get(v.media.blobKey)!)).doc!;
  };
  return { call, calls, scene };
}

/** What a Phase 6 agent reads out of the brief for stage_scene: the set from built-in assets (search_assets ids). */
const STAGE_WITH_ASSETS: StageBrief = {
  name: "Benchmark shot", durationSec: 14, stage: { width: 14, depth: 8 }, mood: { preset: "dusk-village", post: "cinematic" },
  set: [
    { id: "street", kind: "street", at: { x: 0, z: 0.6 } },
    { id: "house", kind: "model", model: "house-timber", at: [1.2, 0, -5.2], size: 7.9 },
    { id: "house2", kind: "model", model: "house-cottage", at: [-6.2, 0, -5.6], size: 6.6, facing: 10 },
    { id: "tavern", kind: "model", model: "tavern", at: [12.8, 0, -6.6], size: 9, facing: -18 },
    { id: "lantern", kind: "lamp", at: { x: 3.1, z: -1.4 } },
    { id: "tree", kind: "model", model: "oak-tree", at: [5.4, 0, -2.6], size: 5.2 },
    { id: "tree2", kind: "model", model: "tree-tall-round", at: [-10.2, 0, -0.9], size: 6.2 },
    { id: "bench", kind: "model", model: "bench", at: [-2.4, 0, -1.5], size: 1.6 },
  ],
  characters: [
    { id: "hero", name: "Hero", at: { x: -5, z: 0.6 }, facing: "right", model: "character-woman" },
    { id: "elder", name: "Elder", at: { near: "bench", side: "front" }, model: "character-man" },
  ],
  cameras: [
    { id: "camera", name: "Wide", subject: "house", shot: "wide", at: 0 },
    { id: "orbit", name: "Orbit", subject: "hero", shot: "full", angle: "three-quarter-left", at: 6.5 },
    { id: "close", name: "Close-up", subject: "hero", shot: "closeup", focalLength: 50, at: 10.5 },
  ],
};
const ANGLES = ["three-quarter-left", "front", "three-quarter-right", "right", "left"];

/** The Phase 5/6 way: many semantic and small edits, reads between them, two rendered reviews. */
async function phase6Flow(results: SceneToolOptions["results"]): Promise<Run> {
  const h = harness(results);
  const { call } = h;
  await call("search_assets", { query: "village house tavern" });
  await call("search_assets", { kind: "character" });
  await call("search_assets", { query: "lantern bench oak tree" });
  const clipId = (await call("create_scene_clip", { name: "Benchmark", durationSec: 14 })).clip.id as string;
  await call("stage_scene", { clipId, brief: STAGE_WITH_ASSETS });
  await call("list_scene_objects", { clipId });
  await call("set_mood", { clipId, timeOfDay: "night", at: 3, dur: 10 });
  await call("block_action", { clipId, text: BENCHMARK_BLOCKING, at: 0.5 });
  // Review → correct → review (as Phase 4): frame the cameras the checks name on the hero at their cuts.
  const angle: Record<string, number> = {};
  for (let round = 0; round < 4; round++) {
    const c = await call("check_scene", { clipId });
    const warn = (c.problems as { level: string; camera?: string; objects?: string[]; kind: string }[]).filter((x) => x.level === "warning" && x.camera && x.objects?.includes("hero"));
    if (!warn.length) break;
    if (round === 0) await call("get_scene", { clipId }); // the shots' cut times
    const doc = await h.scene(clipId);
    const done = new Set<string>();
    for (const w of warn) {
      if (done.has(w.camera!)) continue;
      done.add(w.camera!);
      angle[w.camera!] = w.kind === "occluded" ? (angle[w.camera!] ?? 0) + 1 : w.camera === "close" ? 1 : 0;
      const at = (doc.shots ?? []).find((s) => s.camera === w.camera)?.at ?? 0;
      await call("block_action", { clipId, beats: [{ who: w.camera, do: "frame", target: "hero", shot: w.camera === "close" ? "closeup" : "full", angle: ANGLES[angle[w.camera!] % ANGLES.length], at }] });
    }
  }
  // The world (Phase 5) and the clips and sky (Phase 6).
  await call("build_world", { clipId, stage: { width: 14, depth: 8 }, wind: { strength: 1.2, speed: 1, direction: 20 }, pieces: [
    { kind: "terrain", spec: { noise: { scale: 9, seed: 4 } } },
    { kind: "forest", seed: 7, asset: "tree-pine-town", props: { size: 6.5 } },
    { kind: "grass", seed: 3, asset: "grass-tall", props: { size: 0.5 }, spec: { count: 5000 } },
    { kind: "flowers", seed: 5, asset: "flowers-red", props: { size: 0.45 } },
    { kind: "stream", at: [0, 0.04, 3.3], spec: { width: 1.4 } },
    { kind: "fireflies", at: [0, 0.3, 0.5], props: { opacity: 0 } },
  ] });
  await call("apply_scene_edits", { clipId, edits: [
    { tool: "use_asset", asset: "anim-idle" }, { tool: "use_asset", asset: "anim-walk" }, { tool: "use_asset", asset: "anim-sit" }, { tool: "use_asset", asset: "sky-dusk", background: false },
    { tool: "set_scene_object", objectId: "hero", props: { character: { idle: "anim-idle", walk: "anim-walk" } } },
    { tool: "set_scene_object", objectId: "elder", props: { character: { idle: "anim-sit" } } },
    { tool: "add_scene_event", event: { at: 5, obj: "fireflies", call: "opacity", args: { value: 1 }, dur: 5, ease: "inOutSine" } },
  ] });
  await call("review_scene", { clipId });
  // What the sheet showed (Phase 4–6 runs in Chrome): the night too dark, the hero's walk ending against the wall, the
  // elder not sitting. Read the values and event indices, fix them, review again.
  await call("get_scene", { clipId });
  await call("list_scene_objects", { clipId });
  const doc = await h.scene(clipId);
  const walk = (doc.events ?? []).findIndex((x) => x.obj === "hero" && x.call === "walkTo");
  await call("update_scene_event", { clipId, index: walk, args: { path: [[1.6, 0, 0.6]] } });
  await call("set_mood", { clipId, timeOfDay: "dusk", at: 3, dur: 10 });
  await call("block_action", { clipId, text: "Elder sits on the bench, looks at Hero", at: 0 });
  await call("apply_scene_edits", { clipId, edits: [
    { tool: "add_scene_event", event: { at: 10.45, obj: "fill", call: "intensity", args: { value: 2.6 } } },
    { tool: "add_scene_event", event: { at: 10.45, obj: "post", call: "exposure", args: { value: 1.2 } } },
  ] });
  await call("review_scene", { clipId });
  await call("get_scene", { clipId });
  return { name: results === "phase6" ? "Phase 5/6 flow, Phase 6 results" : "Phase 5/6 flow, Phase 7 results", calls: h.calls, doc: await h.scene(clipId) };
}

/** The Phase 7 way: one template call with the brief's overrides and blocking, then one rendered review. */
async function templateFlow(): Promise<Run> {
  const h = harness("compact");
  const made = await h.call("use_template", {
    template: "village-street", durationSec: 14, timeTo: "night",
    characters: [{ id: "hero", name: "Hero", asset: "character-woman" }, { id: "elder", name: "Elder", asset: "character-man" }],
    blocking: BENCHMARK_BLOCKING,
  });
  await h.call("review_scene", { clipId: made.clipId });
  return { name: "Template flow (Phase 7)", calls: h.calls, doc: await h.scene(made.clipId) };
}

/** The Phase 8 way: one film_shot call, reviewed in words (the light measured offscreen), no image. */
async function filmShotFlow(): Promise<Run & { result: Record<string, any> }> {
  const h = harness("compact");
  const result = await h.call("film_shot", {
    template: "village-street", characters: [{ id: "hero", name: "Hero", asset: "character-woman" }, { id: "elder", name: "Elder", asset: "character-man" }],
    action: "Hero walks to the lantern, turns to camera and waves. Hero says \"Good evening!\"",
    camera: "wide → slow orbit → medium close-up with a focus pull", mood: "dusk fading to night", durationSec: 14,
  });
  return { name: "film_shot (Phase 8)", calls: h.calls, doc: await h.scene(result.clipId), result };
}

const total = (r: Run) => ({ calls: r.calls.length, in: r.calls.reduce((s, c) => s + c.in, 0), out: r.calls.reduce((s, c) => s + c.out, 0), images: r.calls.filter((c) => c.image).length });

beforeEach(() => resetSceneAgentSession());

describe("Scene token benchmark (Phases 7 and 8)", () => {
  it("builds the benchmark shot from a template in ≤ 3 calls with ≥ 50 % fewer result characters than the Phase 5/6 flow", async () => {
    const before = await phase6Flow("phase6");
    resetSceneAgentSession();
    const compactSame = await phase6Flow("compact");
    resetSceneAgentSession();
    const after = await templateFlow();
    resetSceneAgentSession();
    const shot = await filmShotFlow();
    const [b, c, t, f] = [total(before), total(compactSame), total(after), total(shot)];
    // The template flow: at most 3 calls, a valid scene with everything the brief asks for.
    expect(t.calls).toBeLessThanOrEqual(3);
    const doc = after.doc!;
    expect(validateScene(doc).filter((i) => i.level === "error")).toEqual([]);
    const ids = doc.objects.map((o) => o.id);
    expect(ids).toEqual(expect.arrayContaining(["street", "house", "lantern", "hero", "elder", "fireflies", "forest", "grass", "stream"]));
    expect(doc.shots?.map((s) => s.camera)).toEqual(["camera", "orbit", "close"]);
    expect(doc.events!.some((x) => x.obj === "hero" && x.call === "walkTo")).toBe(true);
    expect(doc.events!.some((x) => x.obj === "hero" && x.call === "gesture")).toBe(true);
    expect(doc.events!.some((x) => x.obj === "orbit" && x.call === "orbit")).toBe(true);
    expect(doc.events!.some((x) => x.obj === "fireflies" && x.call === "opacity")).toBe(true);
    expect(doc.events!.some((x) => x.obj === "sky" && x.call === "sunElevation")).toBe(true);
    // ≥ 50 % fewer tool-result characters than the Phase 5/6 flow (and the compact results alone help that flow too).
    expect(t.out).toBeLessThanOrEqual(b.out * 0.5);
    expect(c.out).toBeLessThan(b.out * 0.6);
    expect(t.images).toBeLessThan(b.images);
    // Scene Phase 8 (#363): one film_shot call, a clean review, no image — and clearly fewer characters than Phase 7.
    expect(f.calls).toBe(1);
    expect(f.images).toBe(0);
    expect(shot.result.open).toBeUndefined();
    expect(shot.result.review).toMatch(/^Clean/);
    expect(f.in + f.out).toBeLessThan((t.in + t.out) * 0.7);
    const sd = shot.doc!;
    expect(validateScene(sd).filter((i) => i.level === "error")).toEqual([]);
    expect(sd.shots?.length).toBe(3);
    expect(sd.events!.some((x) => x.obj === "hero" && x.call === "walkTo")).toBe(true);
    expect(sd.events!.some((x) => x.obj === "hero" && x.call === "gesture")).toBe(true);
    expect(sd.events!.some((x) => x.call === "orbit")).toBe(true);
    expect(sd.events!.some((x) => x.call === "rackFocus")).toBe(true);
    expect(sd.events!.some((x) => x.obj === "fireflies" && x.call === "opacity")).toBe(true);

    if (process.env.SCENE_TOKEN_REPORT) {
      const pct = (x: number, y: number) => { const v = (1 - x / y) * 100; return `${v >= 99 ? v.toFixed(1) : Math.round(v)} %`; };
      const row = (r: Run, x: ReturnType<typeof total>) => `| ${r.name} | ${x.calls} | ${x.in.toLocaleString("en")} | ${x.out.toLocaleString("en")} | ${(x.in + x.out).toLocaleString("en")} | ${x.images} |`;
      const per = (r: Run) => r.calls.map((x, i) => `| ${i + 1} | ${x.tool} | ${x.in} | ${x.out} |${x.image ? " 1 |" : " |"}`).join("\n");
      const md = [
        "# Token benchmark — Scene Phase 8 (#363)", "",
        `Brief: “${BENCHMARK_BRIEF}”`, "",
        "Measured by `npm run bench:scene-tokens` (src/v2/clipTypes/scene/tokenBenchmark.test.ts): every call goes through the scene agent tools (`runSceneTool`). Characters in = the tool input as JSON; characters out = the result text; images = contact sheets requested (review_scene).", "",
        "| Flow | Calls | Chars in | Chars out | Chars total | Images |", "|---|---:|---:|---:|---:|---:|",
        row(before, b), row(compactSame, c), row(after, t), row(shot, f), "",
        `film_shot vs the Phase 7 template flow: ${t.calls} → ${f.calls} call, all characters −${pct(f.in + f.out, t.in + t.out)} (result characters −${pct(f.out, t.out)}), images ${t.images} → ${f.images}. Against the Phase 5/6 flow: ${b.calls} → ${f.calls} call, all characters −${pct(f.in + f.out, b.in + b.out)}.`, "",
        `Template flow vs the Phase 5/6 flow: ${b.calls} → ${t.calls} calls, result characters −${pct(t.out, b.out)}, all characters −${pct(t.in + t.out, b.in + b.out)}, images ${b.images} → ${t.images}. The same Phase 5/6 calls with Phase 7 results (compact reads, diff-only edit results): result characters −${pct(c.out, b.out)}.`, "",
        `## ${before.name}`, "", "| # | Tool | In | Out | Image |", "|---:|---|---:|---:|---:|", per(before), "",
        `## ${compactSame.name}`, "", "| # | Tool | In | Out | Image |", "|---:|---|---:|---:|---:|", per(compactSame), "",
        `## ${after.name}`, "", "| # | Tool | In | Out | Image |", "|---:|---|---:|---:|---:|", per(after), "",
        `## ${shot.name}`, "", "| # | Tool | In | Out | Image |", "|---:|---|---:|---:|---:|", per(shot), "",
        "The film_shot result in full (what an agent reads back):", "", "```json", JSON.stringify(shot.result, null, 1), "```", "",
      ].join("\n");
      writeFileSync(resolve(__dirname, "../../../../docs/v2/benchmark/phase8-tokens.md"), md);
    }
  }, 60_000);
});
