/**
 * Scene Phase 8 (#363): one-call shots (filmShot), the camera plan and mood in words, the fix loop and the light fixes,
 * storyboard sequences with continuity (filmSequence).
 */
import { describe, expect, it } from "vitest";
import { stateAt, validateScene, type SceneDoc } from "./scene";
import {
  continuityFrom, cutTimes, filmSequence, filmShot, fixLight, parseCameraPlan, parseMood, parseShotLine, reviewAndFix,
} from "./sceneShot";
import { reviewShotText } from "./sceneReview";
import { sceneFromTemplate } from "./sceneTemplates";
import { BENCHMARK_BRIEF } from "./__fixtures__/benchmarkBrief";

const CAST = [{ id: "hero", name: "Hero", asset: "character-woman" }, { id: "elder", name: "Elder", asset: "character-man" }];
/** The benchmark shot, as one film_shot call reads it out of the brief. */
const BENCHMARK_SHOT = {
  template: "village-street", characters: CAST,
  action: "Hero walks to the lantern, turns to camera and waves. Hero says \"Good evening!\"",
  camera: "wide → slow orbit → medium close-up with a focus pull", mood: "dusk fading to night", durationSec: 14,
};

describe("the camera plan and the mood in words", () => {
  it("parses shot sizes, moves, focus pulls, angles and slow", () => {
    const p = parseCameraPlan("wide → slow orbit → medium close-up with a focus pull");
    expect(p.skipped).toEqual([]);
    expect(p.steps.map(({ text: _t, ...s }) => (void _t, s))).toEqual([
      { shot: "wide" }, { shot: "full", move: "orbit", slow: true }, { shot: "closeup", focusPull: true },
    ]);
    expect(parseCameraPlan("low angle push in, then handheld follow; overhead crane").steps.map((s) => [s.shot, s.move, s.height])).toEqual([["medium", "push", "low"], ["full", "follow", undefined], ["full", "crane", "overhead"]]);
    expect(parseCameraPlan("pull back -> extreme close-up").steps.map((s) => [s.shot, s.move])).toEqual([["medium", "pull"], ["extreme-closeup", undefined]]);
    expect(parseCameraPlan("wide, banana").skipped).toEqual(["banana"]);
  });
  it("reads a mood: a time of day, a change of light, palette and post", () => {
    expect(parseMood("dusk fading to night")).toEqual({ timeOfDay: "dusk", timeTo: "night" });
    expect(parseMood("golden → dusk, warm, cinematic")).toEqual({ timeOfDay: "golden", timeTo: "dusk", palette: "warm", post: "cinematic" });
    expect(parseMood("rainy")).toEqual({ preset: "rainy-night" });
    expect(parseMood({ timeOfDay: "noon", palette: "cool" })).toEqual({ timeOfDay: "noon", palette: "cool" });
    expect("error" in parseMood("purple elephants")).toBe(true);
    expect("error" in parseMood({ timeOfDay: "teatime" })).toBe(true);
  });
  it("a storyboard line: action | camera | seconds | mood", () => {
    expect(parseShotLine("Ana walks to the lantern | wide → orbit | 5s | night")).toEqual({ action: "Ana walks to the lantern", camera: "wide → orbit", durationSec: 5, mood: "night" });
    expect(parseShotLine("Ana waves | camera: close-up | mood: dusk")).toEqual({ action: "Ana waves", camera: "close-up", mood: "dusk" });
    expect(parseShotLine("Ana waves")).toEqual({ action: "Ana waves" });
  });
  it("cuts on the action: a cut moves to the nearest beat start", () => {
    const steps = [{ shot: "wide" as const }, { shot: "full" as const }, { shot: "closeup" as const }];
    expect(cutTimes(steps, 14)).toEqual([0, 4.7, 9.3]);
    expect(cutTimes(steps, 14, [0.5, 6.81, 7.51, 9.91])).toEqual([0, 6.8, 9.9]);
  });
});

describe("film_shot: the benchmark shot in one call", () => {
  it(`"${BENCHMARK_BRIEF.slice(0, 40)}…" — staged, lit, blocked, shot and reviewed clean, with no image`, () => {
    const r = filmShot(BENCHMARK_SHOT);
    if ("error" in r) throw new Error(r.error);
    const d = r.doc;
    expect(validateScene(d).filter((i) => i.level === "error")).toEqual([]);
    expect(r.report.open).toEqual([]);
    expect(r.report.shots).toBe("0s camera → 6.8s orbit full → 9.9s close closeup (focus pull)");
    expect(r.report.made).toContain("3 shots");
    expect(r.report.endsAt).toBe("night");
    // Everything the brief asks for.
    const calls = new Set(d.events!.map((e) => `${e.obj}.${e.call}`));
    for (const c of ["hero.walkTo", "hero.turnTo", "hero.gesture", "hero.speak", "orbit.frame", "orbit.orbit", "close.frame", "close.rackFocus", "fireflies.opacity", "sky.sunElevation"]) expect(calls, c).toContain(c);
    expect(d.world?.post?.dof).toBeDefined();
    // The text-first review finds nothing to fix (warnings), the shot reads in words.
    expect(reviewShotText(d).filter((c) => c.level === "warning")).toEqual([]);
    // Deterministic: the same words make the same scene.
    const again = filmShot(BENCHMARK_SHOT);
    expect("error" in again ? again.error : JSON.stringify(again.doc)).toBe(JSON.stringify(d));
  }, 20_000); // a whole benchmark shot staged, filmed and reviewed: near the 5 s default under a loaded CI runner
  it("the length follows the action when it isn't given; the current scene can be re-shot", () => {
    const r = filmShot({ template: "forest-clearing", action: "Ranger walks to the campfire and waves", camera: "full → close-up" });
    if ("error" in r) throw new Error(r.error);
    expect(r.doc.durationSec).toBeLessThan(10);
    expect(r.doc.shots?.length).toBe(2);
    // Re-shoot it (no template: the scene as it is) with another plan.
    const again = filmShot({ camera: "wide → medium push in" }, { base: r.doc });
    if ("error" in again) throw new Error(again.error);
    expect(again.doc.objects.map((o) => o.id)).toEqual(r.doc.objects.map((o) => o.id));
    expect(again.doc.events!.some((e) => e.call === "dolly")).toBe(true);
  });
  it("a brief instead of a template, and clear errors", () => {
    const r = filmShot({ scene: { set: [{ id: "table", kind: "table" }], characters: [{ id: "ana", name: "Ana", at: "left" }] }, action: "Ana walks to the table", camera: "wide → medium", mood: "golden" });
    if ("error" in r) throw new Error(r.error);
    expect(r.doc.objects.map((o) => o.id)).toEqual(expect.arrayContaining(["table", "ana"]));
    expect((filmShot({ template: "village-street", camera: "banana" }) as { error: string }).error).toContain("no shot");
    expect((filmShot({ template: "village-street", mood: "purple" }) as { error: string }).error).toContain("mood");
    expect((filmShot({ template: "nope" }) as { error: string }).error).toContain("No template");
    expect((filmShot({ action: "Ana waves" }) as { error: string }).error).toContain("template");
    expect((filmShot({ template: "village-street", scene: {} }) as { error: string }).error).toContain("not both");
  });
});

describe("the fix loop and the light", () => {
  it("fixes a subject that walks out of a close shot (the camera follows) and a too-long ending (when the length is free)", () => {
    const t = sceneFromTemplate("village-street", { durationSec: 14 });
    if ("error" in t) throw new Error(t.error);
    // A medium shot framed on the hero at 1 s while it walks to the lantern; then 6 s of nothing.
    const d: SceneDoc = { ...t.doc, shots: [{ at: 0, camera: "camera" }, { at: 1, camera: "close" }], events: [
      ...t.doc.events!.filter((e) => e.obj !== "close" && e.obj !== "orbit"),
      { at: 1, obj: "close", call: "frame", args: { subject: "hero", shot: "medium", angle: "front" } },
      { at: 1.2, obj: "hero", call: "walkTo", args: { path: [[3, 0, 0.8]] } },
    ] };
    const r = reviewAndFix(d, { lengthFree: true });
    expect(r.fixed.join(" ")).toMatch(/follows/);
    expect(r.fixed.join(" ")).toMatch(/the shot ends at/);
    expect(r.doc.durationSec).toBeLessThan(14);
  });
  it("fixLight: dark late frames raise exposure from a little before; dark throughout raises the start; flat raises contrast", () => {
    const t = sceneFromTemplate("village-street", { durationSec: 10 });
    if ("error" in t) throw new Error(t.error);
    const d = t.doc, e0 = stateAt(d, 8).post!.exposure;
    const late = fixLight(d, [{ kind: "dark", level: "warning", at: 8, message: "" }], [2, 5, 8]);
    expect(late.fixed[0]).toMatch(/from 6.8s/);
    expect(stateAt(late.doc, 8).post!.exposure).toBeGreaterThan(e0 + 0.3);
    expect(stateAt(late.doc, 2).post!.exposure).toBe(stateAt(d, 2).post!.exposure);
    const all = fixLight(d, [2, 5, 8].map((at) => ({ kind: "dark" as const, level: "warning" as const, at, message: "" })), [2, 5, 8]);
    expect(stateAt(all.doc, 2).post!.exposure).toBeCloseTo(stateAt(d, 2).post!.exposure + 0.4, 5);
    const flat = fixLight(d, [{ kind: "flat", level: "warning", at: 2, message: "" }], [2]);
    expect(flat.doc.world!.post!.contrast).toBeGreaterThan(d.world!.post!.contrast ?? 1);
  });
});

describe("storyboard → sequence", () => {
  const SHOTS = [
    "Ana walks to the lantern | wide → full",
    "Ana turns to Ben and waves | medium → close-up",
    "Ben stands and walks to Ana | full follow",
    "Ana says \"Shall we?\" | close-up | 3s",
  ];
  it("4 shots on one set with the same characters; each starts where the last ended", () => {
    const r = filmSequence({ template: "village-street", characters: ["Ana", "Ben"], mood: "dusk", shots: SHOTS });
    if ("error" in r) throw new Error(r.error);
    expect(r.shots).toHaveLength(4);
    const docs = r.shots.map((s) => s.doc);
    for (const d of docs) expect(validateScene(d).filter((i) => i.level === "error")).toEqual([]);
    // The same set and cast in every shot (ids and the set's positions).
    const setOf = (d: SceneDoc) => d.objects.filter((o) => !o.character).map((o) => `${o.id}@${JSON.stringify(o.position)}`).sort();
    for (const d of docs.slice(1)) { expect(setOf(d)).toEqual(setOf(docs[0])); expect(d.objects.filter((o) => o.character).map((o) => o.id)).toEqual(["ana", "ben"]); }
    // Continuity: positions and facing carry over; Ben sits until shot 3 stands him up.
    for (let i = 1; i < docs.length; i++) {
      const end = continuityFrom(docs[i - 1]);
      const ana = docs[i].objects.find((o) => o.id === "ana")!;
      expect(ana.position![0]).toBeCloseTo(end.objects.ana.position[0], 2);
      expect(ana.position![2]).toBeCloseTo(end.objects.ana.position[2], 2);
      expect(ana.rotation![1]).toBeCloseTo(end.objects.ana.rotation[1], 2);
    }
    expect(continuityFrom(docs[1]).objects.ben.seat).toBe("bench");
    expect(continuityFrom(docs[2]).objects.ben.seat).toBeUndefined();
    expect(docs[3].events!.some((e) => e.obj === "ben" && e.call === "sit")).toBe(false);
    // The light stays at dusk in every shot (the first shot's mood).
    for (const d of docs) expect(d.world?.sky).toEqual(docs[0].world?.sky);
    // A clean review for every shot.
    for (const s of r.shots) expect(s.report.open, s.line.action).toEqual([]);
    expect(r.shots[3].doc.durationSec).toBe(3);
  }, 20_000); // four shots built and reviewed: near the 5 s default under a loaded CI runner
  it("a change of light carries on: the next shot starts at the time the last ended", () => {
    const r = filmSequence({ template: "village-street", mood: "dusk fading to night", shots: ["Hero walks to the lantern | wide", "Hero waves | close-up"] });
    if ("error" in r) throw new Error(r.error);
    expect(r.shots[0].report.endsAt).toBe("night");
    expect(r.shots[1].report.made).toContain("night");
  });
  it("needs a set and shots", () => {
    expect((filmSequence({ shots: ["Ana waves"] }) as { error: string }).error).toContain("template");
    expect((filmSequence({ template: "village-street", shots: [] }) as { error: string }).error).toContain("shots");
    expect((filmSequence({ template: "village-street", shots: [" | "] }) as { error: string }).error).toContain("shots[0]");
  });
});

describe("Scene Phase 9 (#364): the Phase 9 benchmark shot", () => {
  const SHOT = {
    template: "village-street", characters: CAST,
    action: "Hero walks happily to Elder. Hero says to Elder \"Good evening! What a lovely night.\" Elder says to Hero \"It is. The fireflies are out.\" Hero laughs. Hero walks to the lantern, turns to camera, smiles and waves.",
    camera: "wide → medium two-shot → full shot following → medium shot", mood: "dusk fading to night",
  };
  it("acts every beat, the two talk and listen, and the turn faces the camera that shows it", () => {
    const r = filmShot(SHOT);
    if ("error" in r) throw new Error(r.error);
    expect(r.report.skipped).toBeUndefined();
    const ev = r.doc.events!;
    const calls = ev.map((e) => `${e.obj}.${e.call}`);
    expect(calls).toEqual(expect.arrayContaining(["hero.mood", "hero.speak", "elder.speak", "elder.gesture", "hero.gesture", "hero.turnTo", "hero.expression"]));
    expect(ev.filter((e) => e.call === "gesture").map((e) => `${e.obj}:${(e.args as { clip: string }).clip}`)).toEqual(expect.arrayContaining(["hero:talk", "elder:listen", "elder:talk", "hero:listen", "hero:laugh", "hero:wave"]));
    const turn = ev.find((e) => e.obj === "hero" && e.call === "turnTo")!;
    const cam = stateAt(r.doc, turn.at + (turn.dur ?? 0.6)).camera.position;
    expect(turn.args!.target).toEqual(cam.map((x) => Math.round(x * 1000) / 1000));
    expect(validateScene(r.doc).filter((i) => i.level === "error")).toEqual([]);
  }, 20_000); // a whole benchmark shot staged, filmed and reviewed: near the 5 s default under a loaded CI runner
});
