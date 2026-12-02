import { describe, expect, it } from "vitest";
import { stateAt, validateScene, type SceneDoc, type SceneEvent, type SceneObject } from "./scene";
import {
  ACTING_ADVERBS, actingOf, actingProblem, adverbOf, eyeDartAt, faceChannels, mixExpressions, MOOD_SPECS, moodOfWord, SCENE_MOODS, visemesBlendAt,
  visemesFromSpeech, walkSpeedOf,
} from "./sceneActing";
import { BUILTIN_CLIPS, HUMAN_BONES } from "./sceneCharacter";
import { CLIP_ROLES } from "./sceneClips";
import { terrainAt } from "./sceneWorld";
import { blockAction, stageScene, emptyScene } from "./sceneStage";
import { addSceneCharacter, sceneCallArgs } from "./sceneEdit";

const errors = (d: unknown) => validateScene(d).filter((i) => i.level === "error").map((i) => `${i.path}: ${i.message}`);
const ok = <T,>(r: T | { error: string }): T => { if (r && typeof r === "object" && "error" in r) throw new Error((r as { error: string }).error); return r as T; };
const hero = (extra: Record<string, unknown> = {}, at: [number, number, number] = [0, 0, 0]): SceneObject => ({ id: "hero", position: at, character: { acting: true, ...extra } });
const doc = (objects: SceneObject[], events: SceneEvent[] = [], extra: Partial<SceneDoc> = {}): SceneDoc => ({ format: "dionysus.scene/1", durationSec: 12, objects, events, ...extra });
const ch = (d: SceneDoc, t: number, id = "hero") => stateAt(d, t).objects.find((o) => o.id === id)!;
const clipsAt = (d: SceneDoc, t: number, id = "hero") => ch(d, t, id).character!.layers.map((l) => l.clip);

describe("Scene Phase 9 (#364): the clip library", () => {
  it("every role's clips exist, keys are well formed and in order, walks have strides", () => {
    for (const names of Object.values(CLIP_ROLES)) for (const n of names) expect(BUILTIN_CLIPS[n], n).toBeTruthy();
    for (const [name, c] of Object.entries(BUILTIN_CLIPS)) {
      expect(c.length, name).toBeGreaterThan(0);
      for (const [bone, keys] of Object.entries(c.bones)) {
        expect(HUMAN_BONES as readonly string[], `${name}.${bone}`).toContain(bone);
        expect(keys.every((k, i) => k.length === 4 && k.every(Number.isFinite) && (i === 0 || k[0] >= keys[i - 1][0]) && k[0] <= c.length + 1e-6), `${name}.${bone}`).toBe(true);
      }
    }
    for (const w of CLIP_ROLES.walk) expect(BUILTIN_CLIPS[w].stride, w).toBeGreaterThan(0);
    expect(BUILTIN_CLIPS.walkTired.length).toBeGreaterThan(BUILTIN_CLIPS.walk.length);
    expect(BUILTIN_CLIPS.walkTired.stride).toBeLessThan(BUILTIN_CLIPS.walk.stride!);
    expect(BUILTIN_CLIPS.listen.mask).toBe("upper");
    expect(BUILTIN_CLIPS.pickUp.mask).toBe("full");
  });
});

describe("Scene Phase 9: format", () => {
  it("acting, mood and the new calls validate; old characters stay valid", () => {
    expect(actingOf({ acting: true })).toEqual({ feet: true, ground: true, eyes: true, face: true, turn: true });
    expect(actingOf({ acting: { eyes: false } }).eyes).toBe(false);
    expect(actingOf({}).feet).toBe(false);
    expect(actingProblem({ legs: true })).toMatch(/not an acting part/);
    const objs = [hero(), { id: "ben", position: [1, 0, 0], character: {} }, { id: "cup", shape: "box", size: 0.1, position: [0.4, 0.8, 0] }] as SceneObject[];
    expect(errors(doc(objs, [
      { at: 0, obj: "hero", call: "mood", args: { value: "tired" }, dur: 0.5 },
      { at: 0, obj: "hero", call: "walkTo", args: { path: [2, 0, 0], mood: "sneaky" } },
      { at: 3, obj: "hero", call: "reach", args: { target: "cup", mode: "hold", hand: "left" }, dur: 0.4 },
      { at: 4, obj: "hero", call: "give", args: { object: "cup", to: "ben" } },
      { at: 5, obj: "hero", call: "sit", args: { seat: [0, 0, 0], pose: "relaxed" } },
      { at: 6, obj: "hero", call: "expression", args: { value: { laugh: 1, worried: 0.2 } } },
    ]))).toEqual([]);
    expect(errors(doc([{ id: "hero", character: { acting: "yes", mood: "grumpy" } as never }]))).toEqual([
      expect.stringContaining("objects[0].character.acting: must be true / false"), expect.stringContaining("objects[0].character.mood: must be one of neutral"),
    ]);
    const bad = errors(doc(objs, [
      { at: 0, obj: "hero", call: "mood", args: { value: "grumpy" } }, { at: 0, obj: "hero", call: "reach", args: { target: "nowhere", mode: "grab" } },
      { at: 0, obj: "hero", call: "give", args: { object: "cup", to: "cup" } }, { at: 0, obj: "hero", call: "sit", args: { pose: "lying" } },
    ]));
    expect(bad).toEqual(expect.arrayContaining([
      expect.stringContaining("events[0].args.value: must be one of"), expect.stringContaining("events[1].args.target"), expect.stringContaining("events[1].args.mode"),
      expect.stringContaining("events[2].args.to: must be another character"), expect.stringContaining("events[3].args.pose"),
    ]));
  });
  it("a character without acting is drawn exactly as before (no IK, eyes or face channels)", () => {
    const d = doc([{ id: "bob", character: {} }], [{ at: 0, obj: "bob", call: "lookAt", args: { target: "camera" }, dur: 0.6 }, { at: 1, obj: "bob", call: "turnTo", args: { target: 120 }, dur: 0.8 }]);
    const s = ch(d, 1.3, "bob").character!;
    expect(s.ground).toBeUndefined(); expect(s.eyes).toBeUndefined(); expect(s.face).toBeUndefined(); expect(s.posture).toBeUndefined();
    expect(s.layers.map((l) => l.clip)).toEqual(["idle"]); // no turn steps
  });
  it("the editor's call fields include mood, reach and give", () => {
    const d = addSceneCharacter(doc([])).doc;
    const id = d.objects![0].id;
    expect(d.objects![0].character!.acting).toBe(true);
    expect(sceneCallArgs(d, id, "mood").map((f) => f.name)).toEqual(["value"]);
    expect(sceneCallArgs(d, id, "reach").map((f) => f.name)).toEqual(["target", "mode", "hand", "weight"]);
    expect(sceneCallArgs(d, id, "sit").map((f) => f.name)).toContain("pose");
  });
});

describe("Scene Phase 9: moods", () => {
  it("a mood picks the idle, walk and talk variants, the posture and the face, crossfading", () => {
    const d = doc([hero()], [
      { at: 1, obj: "hero", call: "mood", args: { value: "tired" }, dur: 1 },
      { at: 3, obj: "hero", call: "walkTo", args: { path: [4, 0, 0] } },
      { at: 9, obj: "hero", call: "gesture", args: { clip: "talk" }, dur: 2 },
      { at: 9, obj: "hero", call: "mood", args: { value: "angry" }, dur: 0.4 },
    ]);
    expect(clipsAt(d, 0.5)).toEqual(["idle"]);
    expect(clipsAt(d, 1.5)).toEqual(["idle", "idleTired"]); // crossfading
    expect(clipsAt(d, 2.5)).toEqual(["idleTired"]);
    expect(clipsAt(d, 4)).toContain("walkTired");
    const tired = ch(d, 2.5).character!;
    expect(tired.mood).toBe("tired");
    expect(tired.posture?.spine?.[0]).toBeGreaterThan(0);
    expect(tired.expressions.relaxed).toBeGreaterThan(0.3); // "tired" mixes relaxed and half-closed lids
    expect(tired.face!.lid).toBeGreaterThan(0.3);
    expect(clipsAt(d, 9.5)).toContain("talkAngry");
    expect(ch(d, 10).character!.expressions.angry).toBeCloseTo(MOOD_SPECS.angry.face.angry!, 3);
  });
  it("a walk's own mood sets its speed; a library walk keeps playing", () => {
    expect(walkSpeedOf({ mood: "tired" }, false)).toBeCloseTo(1.3 * 0.75, 6);
    expect(walkSpeedOf({ mood: "tired", speed: 2 }, false)).toBe(2);
    const fast = doc([hero()], [{ at: 0, obj: "hero", call: "walkTo", args: { path: [6, 0, 0], mood: "hurried" } }]);
    const slow = doc([hero()], [{ at: 0, obj: "hero", call: "walkTo", args: { path: [6, 0, 0], mood: "tired" } }]);
    expect(ch(fast, 3).position[0]).toBeGreaterThan(ch(slow, 3).position[0]);
    expect(clipsAt(fast, 2)).toContain("walkHurried");
    const lib = doc([hero({ walk: "myWalk" })], [{ at: 0, obj: "hero", call: "walkTo", args: { path: [6, 0, 0], mood: "tired" } }], { animations: { myWalk: { file: "w.glb" } } });
    expect(clipsAt(lib, 2)).toContain("myWalk");
    expect(ch(lib, 2).character!.posture).toBeUndefined(); // the walk's mood is its speed and clip only
  });
  it("words: adverbs and adjectives name moods", () => {
    expect(adverbOf("walks nervously to the door")).toEqual({ mood: "nervous", rest: "walks to the door" });
    expect(adverbOf("angrily says \"No\"")).toEqual({ mood: "angry", rest: "says \"No\"" });
    expect(adverbOf("runs to the well in a hurry")).toEqual({ mood: "hurried", rest: "runs to the well" });
    expect(adverbOf("walks to the door")).toEqual({ rest: "walks to the door" });
    expect(moodOfWord("tired")).toBe("tired");
    expect(ACTING_ADVERBS.tired).toContain("wearily");
    for (const m of SCENE_MOODS) expect(MOOD_SPECS[m], m).toBeTruthy();
  });
});

describe("Scene Phase 9: acting", () => {
  it("turning in place steps; eyes lead the head and dart; a big gaze shift blinks", () => {
    const d = doc([hero()], [
      { at: 1, obj: "hero", call: "turnTo", args: { target: 120 }, dur: 0.8 },
      { at: 3, obj: "hero", call: "lookAt", args: { target: [5, 1.6, 0] }, dur: 0.6 },
    ]);
    expect(clipsAt(d, 1.4)).toContain("turnStep");
    expect(clipsAt(d, 2.5)).not.toContain("turnStep");
    const early = ch(d, 3.15).character!;
    expect(early.eyes!.weight).toBeCloseTo(1, 3); // the eyes are there in 0.15 s
    expect(early.look?.weight ?? 0).toBeLessThan(0.3); // the head is still turning
    expect(ch(d, 3.9).character!.look!.weight).toBeCloseTo(1, 2);
    expect(early.expressions.blink ?? 0).toBeGreaterThanOrEqual(0); // blink on the shift (0–1)
    expect(Math.max(...[3.02, 3.06, 3.09, 3.12].map((t) => ch(d, t).character!.expressions.blink ?? 0))).toBeGreaterThan(0.5);
    const darts = Array.from({ length: 200 }, (_, i) => eyeDartAt("hero", i * 0.05));
    expect(darts.every(([y, p]) => Math.abs(y) <= 5 && Math.abs(p) <= 3)).toBe(true);
    expect(new Set(darts.map((x) => x.join())).size).toBeGreaterThan(3);
    expect(eyeDartAt("hero", 4.321)).toEqual(eyeDartAt("hero", 4.321));
  });
  it("on a terrain the body follows the ground and the feet get its slope", () => {
    const ramp = Array.from({ length: 9 }, () => Array.from({ length: 9 }, (_, i) => i / 8)); // rising along +x
    const terrain = { id: "ground", position: [0, 0, 0], terrain: { size: [16, 16], heights: ramp, height: 2, flatUnder: false } } as SceneObject;
    const d0 = doc([terrain, hero({}, [-4, 0, 0])], []);
    const y0 = terrainAt(d0, -4, 0)!.y;
    const d = doc([terrain, hero({}, [-4, y0, 0])], [{ at: 0, obj: "hero", call: "walkTo", args: { path: [4, 0, 0] } }]);
    const mid = ch(d, 3);
    expect(mid.position[1]).toBeCloseTo(terrainAt(d, mid.position[0], mid.position[2])!.y, 3);
    expect(mid.position[1]).toBeGreaterThan(y0 + 0.2);
    const g = mid.character!.ground!;
    expect(g.gx).toBeGreaterThan(0.05); // uphill along +x
    expect(Math.abs(g.gz)).toBeLessThan(0.02);
    // Without acting the walk keeps its height (as before).
    const old = doc([terrain, { id: "hero", position: [-4, y0, 0], character: {} }], [{ at: 0, obj: "hero", call: "walkTo", args: { path: [4, 0, 0] } }]);
    expect(ch(old, 3).position[1]).toBeCloseTo(y0, 6);
  });
  it("hands reach for targets; give hands an object over; pickUp bends for low things", () => {
    const objs = [hero(), { id: "ben", position: [1, 0, 0], character: { acting: true } }, { id: "cup", shape: "box", size: 0.1, position: [0.3, 0.1, 0.3] }] as SceneObject[];
    const d = doc(objs, [
      { at: 1, obj: "hero", call: "reach", args: { target: "cup", mode: "touch" }, dur: 0.4 },
      { at: 2, obj: "hero", call: "reach", args: { target: "cup", weight: 0 }, dur: 0.4 },
      { at: 3, obj: "hero", call: "pickUp", args: { object: "cup" } },
      { at: 6, obj: "hero", call: "give", args: { object: "cup", to: "ben" } },
    ]);
    const h = ch(d, 1.6).character!.hands!;
    expect(h).toEqual([{ hand: "right", target: [0.3, 0.1, 0.3], weight: 1, mode: "touch" }]);
    expect(ch(d, 2.5).character!.hands).toBeUndefined();
    expect(clipsAt(d, 3.8)).toContain("pickUp");
    expect(ch(d, 3.5, "cup").held).toBeUndefined();
    expect(ch(d, 4, "cup").held).toEqual({ by: "hero", hand: "right" });
    expect(ch(d, 6.4).character!.hands![0].mode).toBe("hold");
    expect(ch(d, 6.4, "ben").character!.hands).toBeTruthy();
    expect(ch(d, 7, "cup").held).toEqual({ by: "ben", hand: "right" });
  });
  it("faces: blended expressions mix the presets; channels read clearly", () => {
    expect(mixExpressions({ laugh: 1 })).toMatchObject({ happy: 1, aa: 0.45 });
    expect(mixExpressions({ happy: 0.2, shy: 1 })).toMatchObject({ happy: 0.45 });
    const happy = faceChannels({ happy: 1 }), angry = faceChannels({ angry: 1 }), sad = faceChannels({ sad: 1 }), sur = faceChannels({ surprised: 1 });
    expect(happy.smile).toBeGreaterThan(0.5); expect(happy.squint).toBeGreaterThan(0.5);
    expect(angry.browInner).toBeLessThan(-0.5); expect(angry.smile).toBeLessThan(0);
    expect(sad.browInner).toBeGreaterThan(0.5); expect(sad.smile).toBeLessThan(-0.5);
    expect(sur.wide).toBe(1); expect(sur.browUp).toBeGreaterThan(0.5);
    expect(faceChannels({ smirk: 1 }).smileAsym).toBeGreaterThan(0.5);
    expect(faceChannels({ shy: 1 }).blush).toBeGreaterThan(0.5);
  });
  it("lip sync: closures on m / b / p, pauses, crossfading keys, deterministic", () => {
    const k = visemesFromSpeech("Mama, be happy!", 1.5);
    expect(k.length).toBeGreaterThan(8);
    expect(k.every(([t]) => t >= 0 && t <= 1.5)).toBe(true);
    expect(k.filter(([, , w]) => w === 0).length).toBeGreaterThanOrEqual(4); // m, m, b, p, p closures
    expect(visemesFromSpeech("Mama, be happy!", 1.5)).toEqual(k);
    expect(visemesFromSpeech("こんにちは", 1).filter((x) => x[2] > 0.5).length).toBe(5);
    const keys = [[0.1, "aa", 1], [0.3, "ou", 1]] as [number, "aa" | "ou", number][];
    const mid = visemesBlendAt(keys, 0.2);
    expect(mid.aa).toBeCloseTo(0.5, 3); expect(mid.ou).toBeCloseTo(0.5, 3);
    expect(visemesBlendAt(keys, 0.1)).toEqual({ aa: 1 });
    expect(visemesBlendAt(keys, 1)).toEqual({});
    // An acting character speaks with them.
    const d = doc([hero()], [{ at: 0, obj: "hero", call: "speak", args: { text: "Good evening!" }, dur: 1.1 }]);
    const open = Array.from({ length: 22 }, (_, i) => { const e = ch(d, i * 0.05).character!.expressions; return (e.aa ?? 0) + (e.oh ?? 0) + (e.ee ?? 0) + (e.ih ?? 0) + (e.ou ?? 0); });
    expect(Math.max(...open)).toBeGreaterThan(0.8);
    expect(Math.min(...open.slice(2, 20))).toBeLessThan(0.35); // the mouth closes between sounds
  });
  it("every pose is a pure function of the scene and t: revisited frames are identical", () => {
    const d = doc([hero(), { id: "ben", position: [1.5, 0, 0], character: { acting: true, mood: "happy" } }], [
      { at: 0, obj: "hero", call: "walkTo", args: { path: [1, 0, 1], mood: "nervous" } },
      { at: 2, obj: "hero", call: "lookAt", args: { target: "ben" }, dur: 0.5 },
      { at: 2.5, obj: "hero", call: "speak", args: { text: "Hello there" }, dur: 1 },
    ]);
    const a = [0.3, 1.7, 2.6, 3.1].map((t) => JSON.stringify(stateAt(d, t)));
    const b = [3.1, 2.6, 1.7, 0.3].reverse().map((t) => JSON.stringify(stateAt(d, t)));
    expect(b).toEqual(a);
  });
});

describe("Scene Phase 9: block_action acts", () => {
  const set = () => ok(stageScene(emptyScene(10), {
    set: [{ id: "lamp", kind: "lamp", at: "right" }, { id: "cup", kind: "box", size: 0.15, at: [-1.6, 0.08, 1.2] }],
    characters: [{ id: "ana", name: "Ana", at: [-2, 0, 1] }, { id: "ben", name: "Ben", at: [-0.6, 0, 1] }],
  })).doc;
  it("adverbs set the mood and the walk's variant; lines bring listening", () => {
    const d = set();
    expect(d.objects!.find((o) => o.id === "ana")!.character!.acting).toBe(true);
    const r = ok(blockAction(d, { text: "Ana walks nervously to the lamp. Ana angrily says to Ben \"Where were you all this time, my friend?\"" }));
    const calls = r.events.map((e) => `${e.obj}.${e.call}${e.call === "mood" || e.call === "gesture" ? `:${(e.args as { value?: string; clip?: string }).value ?? (e.args as { clip?: string }).clip}` : ""}`);
    expect(calls).toEqual(expect.arrayContaining(["ana.mood:nervous", "ana.walkTo", "ana.mood:angry", "ana.speak", "ana.lookAt", "ana.gesture:talk", "ben.lookAt", "ben.gesture:listen", "ben.gesture:nod"]));
    expect((r.events.find((e) => e.call === "walkTo")!.args as { mood: string }).mood).toBe("nervous");
    expect(errors(r.doc)).toEqual([]);
  });
  it("reactions, moods, touching and giving", () => {
    const r = ok(blockAction(set(), { text: "Ana laughs. Ana shrugs. Ben becomes tired. Ana picks up the cup, then Ana gives the cup to Ben. Ben shakes his head." }));
    const calls = r.events.map((e) => `${e.obj}.${e.call}`);
    expect(calls).toEqual(expect.arrayContaining(["ana.gesture", "ana.expression", "ben.mood", "ana.pickUp", "ana.give", "ben.gesture"]));
    expect(r.events.filter((e) => e.call === "gesture").map((e) => (e.args as { clip: string }).clip)).toEqual(expect.arrayContaining(["laugh", "shrug", "shake"]));
    expect(r.skipped).toEqual([]);
    expect(errors(r.doc)).toEqual([]);
    const end = r.endSec;
    expect(ch(r.doc, end, "cup").held?.by).toBe("ben");
  });
});
