/**
 * Scene Phase 8 (#363): one-call shots and storyboard sequences.
 *
 * `filmShot` turns a few words into a finished, reviewed shot — the Phase 4 loop (stage → mood → block → review → fix
 * → review) inside one call:
 *   { template | scene (a stage_scene brief) | the current scene, characters, action: "Ana walks to the lantern and
 *     waves", camera: "wide → orbit → close-up with focus pull", mood: "dusk fading to night", durationSec }
 * builds the set (a Phase 7 template, a brief, or the scene as it is), sets the mood, blocks the action, lays out one
 * camera per step of the camera plan with its cut, framing and move, then reviews the result in words
 * (`reviewShotText`) and fixes what it can (hidden or cut-off subjects, too small, screen direction across a cut,
 * long stretches with nothing happening …). It reports in a few lines what it made, what it fixed and what it
 * couldn't. Brightness and contrast need the host's histogram: `fixLight` corrects the scene from those verdicts.
 *
 * `filmSequence` films a storyboard: one line per shot ("Ana walks to the lantern | wide → orbit | 5s"), every shot
 * from the same set (template and seed), characters and look; each shot starts where the previous one ended —
 * the characters' positions and facing, who sits where, props that were moved, and the time of day.
 *
 * Pure and deterministic: no clock, no randomness. Nothing new in dionysus.scene/1.
 */
import { SCENE_CAMERA, sceneCameraDefs, sceneShots, stateAt, validateScene, type SceneDoc, type SceneEvent, type SceneObject, type Vec3 } from "./scene";
import { removeSceneCamera, setSceneShots, updateSceneCamera, updateSceneLook, addSceneCamera } from "./sceneEdit";
import {
  blockAction, emptyScene, scenePreset, setMood, stageScene, TIMES_OF_DAY, SCENE_PALETTES, SCENE_POST_PRESETS,
  type SceneCheck, type ScenePalette, type ScenePostPreset, type StageBrief, type TimeOfDay,
} from "./sceneStage";
import { SHOT_ANGLES, type SceneShotAngle, type SceneShotHeight, type SceneShotSize } from "./sceneCamera";
import { findSceneTemplate, fitFramingCameras, sceneFromTemplate, sceneTemplateList, type TemplateCharacter, type TemplateOverrides } from "./sceneTemplates";
import { eventSpan, frameInForce, idleStretches, reviewShotText } from "./sceneReview";
import { SCENE_LOOK_IDS } from "./sceneLook";
import { SCENE_STYLES, setSceneStyle, styleNameOf, type SceneStyleName } from "./sceneStyle";
import type { SceneLibraryStore } from "./sceneAssets";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const objectsOf = (d: SceneDoc): SceneObject[] => (Array.isArray(d.objects) ? d.objects : []);
const eventsOf = (d: SceneDoc): SceneEvent[] => (Array.isArray(d.events) ? d.events : []);
const worldOf = (d: SceneDoc): Record<string, unknown> => (isObj(d.world) ? d.world : {});
const isCharacter = (o: SceneObject | undefined) => !!o && isObj(o.character);
const fail = (error: string) => ({ error });

// ---------------------------------------------------------------------------------------------- the camera plan

export const CAMERA_MOVES = ["static", "orbit", "push", "pull", "follow", "handheld", "crane", "truck"] as const;
export type CameraMove = (typeof CAMERA_MOVES)[number];
/** One step of a camera plan: a shot from its cut to the next. */
export interface CameraStep {
  shot: SceneShotSize;
  move?: CameraMove;
  /** Pull focus onto the subject early in the shot. */
  focusPull?: boolean;
  angle?: SceneShotAngle;
  height?: SceneShotHeight;
  /** A slower move (an orbit of 35° instead of 60°, a shorter push). */
  slow?: boolean;
  /** Who it frames (default the shot's subject: the first character that acts). */
  subject?: string;
  /** Its share of the length (default 1). */
  weight?: number;
  /** The words it came from. */
  text?: string;
}

const SIZE_WORDS: [RegExp, SceneShotSize][] = [
  [/\b(extreme close[- ]?up|ecu|detail)\b/, "extreme-closeup"],
  [/\b(medium close[- ]?up|mcu|close[- ]?up|closeup|cu|tight)\b/, "closeup"],
  [/\b(medium|mid|waist|cowboy|two[- ]shot)\b/, "medium"],
  [/\b(full|full[- ]body|long shot|ls)\b/, "full"],
  [/\b(wide|establishing|ws|extreme wide|master|landscape)\b/, "wide"],
];
const MOVE_WORDS: [RegExp, CameraMove][] = [
  [/\borbit(s|ing)?\b|\bcircl(e|es|ing)\b|\barc(s|ing)?\b/, "orbit"],
  [/\b(push(es)?[- ]?in|dolly[- ]?in|move[s]? in|creep[s]? in|push(es)?)\b/, "push"],
  [/\b(pull(s)?[- ]?(back|out)|dolly[- ]?(out|back)|reveal)\b/, "pull"],
  [/\b(follow(s|ing)?|track(s|ing)?|tracking)\b/, "follow"],
  [/\bhand[- ]?held\b|\bshaky\b/, "handheld"],
  [/\b(crane(s)?|rise(s)?|rising|jib)\b/, "crane"],
  [/\b(truck(s)?|slide(s)?|crab)\b/, "truck"],
  [/\b(static|locked[- ]off|still|tripod)\b/, "static"],
];
const ANGLE_WORDS: [RegExp, SceneShotAngle][] = [
  [/\bthree[- ]quarter[- ]right\b/, "three-quarter-right"], [/\bthree[- ]quarter\b/, "three-quarter-left"],
  [/\b(from behind|from the back|back view)\b/, "back"], [/\b(profile|from the left|side)\b/, "left"], [/\bfrom the right\b/, "right"], [/\b(frontal|from the front|head[- ]on)\b/, "front"],
];
const HEIGHT_WORDS: [RegExp, SceneShotHeight][] = [[/\b(low[- ]angle|from below|hero shot)\b/, "low"], [/\b(high[- ]angle|from above)\b/, "high"], [/\b(overhead|top[- ]down|bird'?s[- ]eye)\b/, "overhead"]];

/** Split a camera plan into steps: "→", "->", ",", ";", "then", "cut to". */
function splitSteps(text: string): string[] {
  return text.toLowerCase().split(/\s*(?:→|->|=>|;|,|\bthen\b|\bcuts? to\b|\band then\b)\s*/).map((s) => s.trim()).filter(Boolean);
}

/** "wide → orbit → close-up with focus pull" → steps. Words it doesn't know are skipped (and named). */
export function parseCameraPlan(text: string): { steps: CameraStep[]; skipped: string[] } {
  const steps: CameraStep[] = [], skipped: string[] = [];
  for (const part of splitSteps(text)) {
    const size = SIZE_WORDS.find(([re]) => re.test(part))?.[1];
    // "pull focus" is a focus pull, not a pull-back.
    const focusPull = /\b(focus pull|pull(s)? focus|rack(s)?( focus)?|refocus(es)?)\b/.test(part);
    const words = focusPull ? part.replace(/\b(focus pull|pull(s)? focus|rack(s)?( focus)?|refocus(es)?)\b/g, " ") : part;
    const move = MOVE_WORDS.find(([re]) => re.test(words))?.[1];
    const angle = ANGLE_WORDS.find(([re]) => re.test(part))?.[1];
    const height = HEIGHT_WORDS.find(([re]) => re.test(part))?.[1];
    if (!size && !move && !focusPull && !height && !angle) { skipped.push(part); continue; }
    const shot: SceneShotSize = size ?? (move === "orbit" || move === "follow" || move === "crane" ? "full" : move === "push" ? "medium" : focusPull ? "closeup" : "medium");
    steps.push({ shot, ...(move && move !== "static" ? { move } : {}), ...(focusPull ? { focusPull } : {}), ...(angle ? { angle } : {}), ...(height ? { height } : {}), ...(/\bslow(ly)?\b|\bgentle\b/.test(part) ? { slow: true } : {}), text: part });
  }
  return { steps, skipped };
}

// ---------------------------------------------------------------------------------------------- mood in words

/** Scene Phase 10 (#365): `style` — a style preset ("anime", "painterly" …), read from words like "anime cel" too. */
export interface ShotMood { preset?: string; timeOfDay?: TimeOfDay; timeTo?: TimeOfDay; palette?: ScenePalette; post?: ScenePostPreset; style?: SceneStyleName }
const TOD_WORDS: [RegExp, TimeOfDay][] = [
  [/\b(dawn|sunrise|daybreak)\b/, "dawn"], [/\bmorning\b/, "morning"], [/\b(noon|midday)\b/, "noon"], [/\bafternoon\b/, "afternoon"],
  [/\b(golden( hour)?|late afternoon)\b/, "golden"], [/\b(dusk|sunset|twilight|evening)\b/, "dusk"], [/\b(night|midnight|moonlit)\b/, "night"],
];
/** "dusk fading to night, warm, cinematic" or { timeOfDay, timeTo, palette, post, preset } → a mood. */
export function parseMood(v: unknown): ShotMood | { error: string } {
  if (v === undefined) return {};
  if (isObj(v)) {
    const m: ShotMood = {};
    for (const k of ["timeOfDay", "timeTo"] as const) if (v[k] !== undefined) { if (!(TIMES_OF_DAY as readonly unknown[]).includes(v[k])) return fail(`mood.${k} must be one of ${TIMES_OF_DAY.join(", ")}.`); m[k] = v[k] as TimeOfDay; }
    if (v.palette !== undefined) { if (!(SCENE_PALETTES as readonly unknown[]).includes(v.palette)) return fail(`mood.palette must be one of ${SCENE_PALETTES.join(", ")}.`); m.palette = v.palette as ScenePalette; }
    if (v.post !== undefined) { if (!(SCENE_POST_PRESETS as readonly unknown[]).includes(v.post)) return fail(`mood.post must be one of ${SCENE_POST_PRESETS.join(", ")}.`); m.post = v.post as ScenePostPreset; }
    if (v.preset !== undefined) { const p = scenePreset(v.preset); if (!p || p.kind !== "look") return fail(`mood.preset: no look preset "${String(v.preset)}" (list_scene_presets).`); m.preset = p.id; }
    if (v.style !== undefined) { const st = styleNameOf(v.style); if (!st) return fail(`mood.style must be one of ${SCENE_STYLES.join(", ")}.`); m.style = st; }
    return m;
  }
  if (typeof v !== "string") return fail('"mood" must be words ("dusk fading to night, warm") or { timeOfDay, timeTo, palette, post, preset }.');
  const s = v.toLowerCase();
  const m: ShotMood = {};
  // "X fading to Y", "X → Y", "X into Y", "from X to Y": the light changes over the shot.
  const change = /(.*?)(?:→|->|\b(?:fad(?:es|ing)|turn(?:s|ing)|chang(?:es|ing)|going)?\s*(?:in)?to\b)(.*)/.exec(s);
  const todOf = (x: string) => TOD_WORDS.find(([re]) => re.test(x))?.[1];
  if (change && todOf(change[2] ?? "")) { m.timeTo = todOf(change[2]); const from = todOf(change[1] ?? ""); if (from) m.timeOfDay = from; }
  else { const t = todOf(s); if (t) m.timeOfDay = t; }
  for (const p of SCENE_PALETTES) if (new RegExp(`\\b${p}\\b`).test(s)) m.palette = p;
  for (const p of SCENE_POST_PRESETS) if (p !== "none" && new RegExp(`\\b${p}\\b`).test(s)) m.post = p;
  const preset = ["dusk-village", "golden-hour", "noon-sunny", "interior-lamp", "rainy-night", "moonlit", "overcast", "studio"].find((id) => s.includes(id) || s.includes(id.replace("-", " ")));
  if (preset && !(preset === "dusk-village" && m.timeOfDay)) m.preset = preset;
  if (/\b(rain|rainy|storm)\b/.test(s)) m.preset = "rainy-night";
  const st = styleNameOf(s);
  if (st) m.style = st;
  if (!Object.keys(m).length) return fail(`"mood": I couldn't read "${v}" — use a time of day (${TIMES_OF_DAY.join(", ")}), "X fading to Y", a palette (${SCENE_PALETTES.join(", ")}), a post preset (${SCENE_POST_PRESETS.join(", ")}) or a style (${SCENE_STYLES.join(", ")}).`);
  return m;
}

// ---------------------------------------------------------------------------------------------- continuity

/** Where a shot leaves things: the next shot of a sequence starts from here. */
export interface ShotContinuity {
  objects: Record<string, { position: Vec3; rotation: Vec3; seat?: string; holds?: string[] }>;
  timeOfDay?: TimeOfDay;
}
/** The state at the end of `doc`: characters (position, facing, seat, what they hold), moved objects, the time of day. */
export function continuityFrom(doc: SceneDoc, timeOfDay?: TimeOfDay): ShotContinuity {
  const T = num(doc.durationSec) ? doc.durationSec : 5;
  const st = stateAt(doc, Math.max(0, T - 0.001));
  const moved = new Set(eventsOf(doc).filter((e) => ["position", "moveTo", "rotation", "walkTo", "runTo", "turnTo", "pickUp", "drop"].includes(e.call)).map((e) => e.obj));
  const out: ShotContinuity["objects"] = {};
  for (const o of objectsOf(doc)) {
    const s = st.objects.find((x) => x.id === o.id);
    if (!s || (!isCharacter(o) && !moved.has(o.id))) continue;
    const r = (v: Vec3): Vec3 => [r3(v[0]), r3(v[1]), r3(v[2])];
    const sit = eventsOf(doc).filter((e) => e.obj === o.id && (e.call === "sit" || e.call === "stand")).sort((a, b) => a.at - b.at).pop();
    const holds = st.objects.filter((x) => x.held?.by === o.id).map((x) => x.id);
    out[o.id] = { position: r(s.position), rotation: r(s.rotation), ...(sit?.call === "sit" && isObj(sit.args) && typeof sit.args.seat === "string" ? { seat: sit.args.seat } : {}), ...(holds.length ? { holds } : {}) };
  }
  return { objects: out, ...(timeOfDay ? { timeOfDay } : {}) };
}
/** Start `d` where the previous shot ended. */
function applyContinuity(d: SceneDoc, c: ShotContinuity): { doc: SceneDoc; notes: string[] } {
  const notes: string[] = [];
  let events = eventsOf(d).slice();
  const objects = objectsOf(d).map((o) => {
    const k = c.objects[o.id];
    if (!k) return o;
    if (isCharacter(o)) {
      // Seated at the end → seated from the start (on the same seat); standing → the template's sitting goes.
      const sits0 = events.filter((e) => e.obj === o.id && e.call === "sit" && e.at < 0.05);
      if (!k.seat && sits0.length) events = events.filter((e) => !(e.obj === o.id && e.call === "sit" && e.at < 0.05));
      if (k.seat && !sits0.some((e) => isObj(e.args) && e.args.seat === k.seat) && objectsOf(d).some((x) => x.id === k.seat)) events.push({ at: 0, obj: o.id, call: "sit", args: { seat: k.seat }, dur: 0.01 });
      for (const h of k.holds ?? []) if (objectsOf(d).some((x) => x.id === h)) events.push({ at: 0, obj: o.id, call: "pickUp", args: { object: h } });
    }
    return { ...o, position: k.seat ? o.position : k.position, rotation: [0, k.rotation[1], 0] as Vec3 };
  });
  const n = Object.keys(c.objects).filter((id) => objectsOf(d).some((o) => o.id === id)).length;
  if (n) notes.push(`Continuity: ${n} object${n === 1 ? "" : "s"} start${n === 1 ? "s" : ""} where the last shot ended${c.timeOfDay ? `, at ${c.timeOfDay}` : ""}.`);
  return { doc: { ...d, objects, events }, notes };
}

// ---------------------------------------------------------------------------------------------- cameras

const CAM_ID: Record<SceneShotSize, string> = { wide: "wide", full: "full", medium: "medium", closeup: "close", "extreme-closeup": "detail" };
const CAM_NAME: Record<SceneShotSize, string> = { wide: "Wide", full: "Full shot", medium: "Medium", closeup: "Close-up", "extreme-closeup": "Detail" };
const MOVE_NAME: Partial<Record<CameraMove, string>> = { orbit: "Orbit", push: "Push in", pull: "Pull back", follow: "Follow", handheld: "Handheld", crane: "Crane", truck: "Truck" };
const WIDER: Record<SceneShotSize, SceneShotSize> = { wide: "wide", full: "wide", medium: "full", closeup: "medium", "extreme-closeup": "closeup" };
const TIGHTER: Record<SceneShotSize, SceneShotSize> = { wide: "full", full: "medium", medium: "closeup", closeup: "extreme-closeup", "extreme-closeup": "extreme-closeup" };
const MIRROR: Record<SceneShotAngle, SceneShotAngle> = { front: "three-quarter-left", back: "front", left: "right", right: "left", "three-quarter-left": "three-quarter-right", "three-quarter-right": "three-quarter-left" };

function takenIds(d: SceneDoc): Set<string> {
  const lights = ((worldOf(d).lights as { id?: string }[] | undefined) ?? []).map((l) => l.id).filter((x): x is string => !!x);
  return new Set([SCENE_CAMERA, ...SCENE_LOOK_IDS, ...objectsOf(d).map((o) => o.id), ...sceneCameraDefs(d).map((c) => c.id), ...lights]);
}
/** Remove every camera but the main one, its events and the shots (a camera plan replaces them). */
function clearCameras(d: SceneDoc): SceneDoc {
  for (const c of sceneCameraDefs(d)) if (c.id !== SCENE_CAMERA) d = removeSceneCamera(d, c.id);
  return setSceneShots({ ...d, events: eventsOf(d).filter((e) => e.obj !== SCENE_CAMERA) }, []);
}
/**
 * Cut times of `steps` over `T` seconds (by weight), rounded to 0.1 s. Cut on action: each cut moves to the start of
 * the nearest beat (a turn, a gesture, a line) when one is close, so a shot shows a whole action.
 */
export function cutTimes(steps: CameraStep[], T: number, beats: number[] = []): number[] {
  const w = steps.map((s) => (num(s.weight) && s.weight > 0 ? s.weight : 1));
  const sum = w.reduce((a, b) => a + b, 0);
  let acc = 0;
  const even = w.map((x) => { const at = (acc / sum) * T; acc += x; return at; });
  const out: number[] = [];
  even.forEach((at, i) => {
    if (i === 0) { out.push(0); return; }
    const lo = out[i - 1] + Math.max(1.2, T * 0.12), hi = T - Math.max(1.2, T * 0.12);
    const near = beats.filter((b) => b >= lo && b <= hi).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0];
    out.push(r1(near !== undefined && Math.abs(near - at) <= T * 0.2 ? near : Math.min(Math.max(at, lo), Math.max(lo, hi))));
  });
  return out;
}
/** Does `id` walk or run between a and b? */
const walksIn = (d: SceneDoc, id: string, a: number, b: number) => eventsOf(d).some((e) => e.obj === id && (e.call === "walkTo" || e.call === "runTo") && e.at < b - 0.2 && e.at + eventSpan(d, e) > a + 0.2);

/**
 * Lay out the camera plan: step 0 on the main camera (a template's art-directed wide pose is kept for a wide first
 * step), the others on new cameras cut to at their times; each framed on the subject at its cut, then its move.
 */
function layCameras(d0: SceneDoc, steps: CameraStep[], subject: string | undefined, T: number, keepMainPose: boolean, beats: number[] = []): { doc: SceneDoc; cams: { id: string; at: number; step: CameraStep }[]; notes: string[] } {
  let d = clearCameras(d0);
  const notes: string[] = [];
  const cuts = cutTimes(steps, T, beats);
  const taken = takenIds(d);
  const cams: { id: string; at: number; step: CameraStep }[] = [];
  const shots: { at: number; camera: string; name: string }[] = [];
  let focusDof = false;
  steps.forEach((s, i) => {
    const at = cuts[i], end = cuts[i + 1] ?? T, L = Math.max(0.5, end - at);
    const who = s.subject ?? subject;
    let id = SCENE_CAMERA;
    if (i > 0) {
      const stem = (s.move && s.move !== "static" && s.move !== "push" && s.move !== "pull" ? s.move : CAM_ID[s.shot]);
      id = stem;
      for (let k = 2; taken.has(id); k++) id = `${stem}${k}`;
      taken.add(id);
      d = addSceneCamera(d, 0, { id, name: s.move && MOVE_NAME[s.move] ? MOVE_NAME[s.move] : CAM_NAME[s.shot] }).doc;
    }
    const name = i === 0 && keepMainPose && s.shot === "wide" ? "Wide" : s.move && MOVE_NAME[s.move] ? MOVE_NAME[s.move]! : CAM_NAME[s.shot];
    const ev = (e: Omit<SceneEvent, "obj">) => { d = { ...d, events: [...eventsOf(d), { ...e, obj: id }] }; };
    const keep = i === 0 && keepMainPose && s.shot === "wide" && !s.angle && !s.height;
    if (who && !keep) {
      const angle = s.angle ?? (s.move === "orbit" ? "three-quarter-left" : "front");
      ev({ at, call: "frame", args: { subject: who, shot: s.shot, angle, ...(s.height ? { height: s.height } : {}) } });
    } else if (!who && !keep) notes.push(`${id}: nothing to frame (no character); it keeps its pose.`);
    if (s.shot === "closeup" || s.shot === "extreme-closeup") d = updateSceneCamera(d, id, { lens: { ...(sceneCameraDefs(d).find((c) => c.id === id)?.lens ?? {}), focalLength: s.shot === "closeup" ? 50 : 85 } });
    const t0 = r3(at + Math.min(0.3, L * 0.05));
    switch (s.move) {
      case "orbit": {
        const st = stateAt(d, at + 0.001);
        const pose = st.cameras?.find((c) => c.id === id) ?? st.camera;
        const c = who ? st.objects.find((o) => o.id === who)?.position ?? pose.target : pose.target;
        const a0 = (Math.atan2(pose.position[0] - c[0], pose.position[2] - c[2]) * 180) / Math.PI;
        ev({ at: t0, call: "orbit", args: { ...(who ? { target: who } : {}), to: r3(a0 + (s.slow ? 35 : 60)) }, dur: r3(L * 0.9), ease: "inOutSine" });
        break;
      }
      case "push": case "pull": ev({ at: t0, call: "dolly", args: { distance: s.move === "push" ? (s.slow ? 0.8 : 1.4) : (s.slow ? -1.2 : -2) }, dur: r3(L * 0.85), ease: "inOutSine" }); break;
      case "crane": ev({ at: t0, call: "crane", args: { distance: s.slow ? 1.2 : 2 }, dur: r3(L * 0.85), ease: "inOutSine" }); break;
      case "truck": ev({ at: t0, call: "truck", args: { distance: s.slow ? 1 : 1.8 }, dur: r3(L * 0.85), ease: "inOutSine" }); break;
      case "handheld": ev({ at, call: "handheld", args: { amplitude: 0.03, frequency: 1.1 } }); break;
      case "follow": if (who) ev({ at: r3(at + 0.02), call: "follow", args: { target: who, damping: 0.5 } }); break;
    }
    // A subject walking through a close shot is followed (it would walk out of a framing made at the cut).
    if (who && !s.move && s.shot !== "wide" && walksIn(d, who, at, end)) { ev({ at: r3(at + 0.02), call: "follow", args: { target: who, damping: 0.6 } }); notes.push(`${id} follows ${who} (it walks during the shot).`); }
    if (s.focusPull && who) {
      const st = stateAt(d, at + 0.001), pose = st.cameras?.find((c) => c.id === id) ?? st.camera;
      const sp = st.objects.find((o) => o.id === who)?.position ?? pose.target;
      const dist = Math.hypot(sp[0] - pose.position[0], sp[2] - pose.position[2]);
      d = updateSceneCamera(d, id, { lens: { ...(sceneCameraDefs(d).find((c) => c.id === id)?.lens ?? {}), fStop: 2 } });
      ev({ at: r3(at + Math.min(0.6, L * 0.15)), call: "rackFocus", args: { from: r3(Math.max(4, dist * 3)), to: who }, dur: r3(Math.min(1.6, L * 0.4)), ease: "inOutCubic" });
      focusDof = true;
    }
    cams.push({ id, at, step: s });
    shots.push({ at, camera: id, name });
  });
  if (focusDof && !isObj((worldOf(d).post as Record<string, unknown> | undefined)?.dof)) d = updateSceneLook(d, "post", { dof: { focus: 6, aperture: 0.012, maxblur: 0.012 } });
  if (shots.length > 1) d = setSceneShots(d, shots);
  return { doc: d, cams, notes };
}

// ---------------------------------------------------------------------------------------------- the fix loop

/** Change one arg of event `i`. */
const setArg = (d: SceneDoc, i: number, patch: Record<string, unknown>): SceneDoc => ({ ...d, events: eventsOf(d).map((e, k) => (k === i ? { ...e, args: { ...(e.args ?? {}), ...patch } } : e)) });

/**
 * Review in words and fix what can be fixed, up to `rounds` times: subjects hidden or outside the frame (another angle,
 * a follow), too small (tighter), feet cut off (wider), too much headroom (framed again), screen direction, the line
 * or an eyeline broken at a cut (the shot after it from the other side), nothing happening at the end (shorter, when
 * the length is free) or in the middle (a slow push-in). Returns the fixes and what is still wrong.
 */
export function reviewAndFix(doc: SceneDoc, o: { aspect?: number; lengthFree?: boolean; rounds?: number } = {}): { doc: SceneDoc; fixed: string[]; open: SceneCheck[]; checked: number } {
  let d = doc;
  const fixed: string[] = [];
  const done = new Set<string>();
  const once = (k: string) => (done.has(k) ? false : (done.add(k), true));
  let checks: SceneCheck[] = [];
  for (let round = 0; round < (o.rounds ?? 5); round++) {
    const fit = fitFramingCameras(d, 2);
    if (fit.notes.length) { d = fit.doc; fixed.push(...fit.notes); }
    checks = reviewShotText(d, { aspect: o.aspect });
    const warn = checks.filter((c) => c.level === "warning");
    if (!warn.length) break;
    let changed = false;
    for (const c of warn) {
      const cam = c.camera, subj = c.objects?.[0];
      const fr = cam ? frameInForce(d, cam, c.at) : undefined;
      switch (c.kind) {
        case "out-of-frame": case "occluded": {
          if (!cam || !subj || !fr) break;
          if (walksIn(d, subj, c.at - 1, c.at + 0.5) && !eventsOf(d).some((e) => e.obj === cam && e.call === "follow") && once(`follow|${cam}`)) {
            d = { ...d, events: [...eventsOf(d), { at: r3(eventsOf(d)[fr.index].at + 0.02), obj: cam, call: "follow", args: { target: subj, damping: 0.6 } }] };
            fixed.push(`${cam}: ${subj} walked out of the frame at ${c.at}s → the camera follows.`); changed = true;
          } else if (fr.shot !== "wide" && once(`wider-oof|${cam}`)) { d = setArg(d, fr.index, { shot: WIDER[fr.shot] }); fixed.push(`${cam}: ${subj} ${c.kind === "occluded" ? "hidden" : "out of the frame"} at ${c.at}s → ${WIDER[fr.shot]}.`); changed = true; }
          break;
        }
        case "camera-below-floor":
          if (fr && once(`high|${cam}`)) { d = setArg(d, fr.index, { height: "high" }); fixed.push(`${cam}: under the ground at ${c.at}s → a higher angle.`); changed = true; }
          break;
        case "camera-inside": {
          if (!fr || !cam) break;
          const a = String(eventsOf(d)[fr.index].args?.angle ?? "front");
          const next = (["three-quarter-left", "three-quarter-right", "front", "left", "right"] as SceneShotAngle[]).find((x) => x !== a && once(`inside|${cam}|${x}`));
          if (next) { d = setArg(d, fr.index, { angle: next }); fixed.push(`${cam}: inside ${c.objects?.[0] ?? "an object"} at ${c.at}s → angle ${next}.`); changed = true; }
          break;
        }
        case "small-subject":
          if (fr && once(`tight|${cam}`)) { d = setArg(d, fr.index, { shot: TIGHTER[fr.shot] }); fixed.push(`${cam}: ${subj} too small at ${c.at}s → ${TIGHTER[fr.shot]}.`); changed = true; }
          break;
        case "limbs-cut": case "head-cut":
          if (fr && once(`wide|${cam}`)) { d = setArg(d, fr.index, { shot: WIDER[fr.shot] }); fixed.push(`${cam}: ${c.kind === "limbs-cut" ? "feet" : "head"} cut off at ${c.at}s → ${WIDER[fr.shot]}.`); changed = true; }
          break;
        case "headroom":
          if (fr && cam && once(`reframe|${cam}`)) { const e = eventsOf(d)[fr.index]; d = { ...d, events: [...eventsOf(d), { at: r3(Math.max(e.at + 0.1, c.at - 0.6)), obj: cam, call: "frame", args: { ...(e.args ?? {}) }, dur: 0.6, ease: "inOutSine" }] }; fixed.push(`${cam}: too much headroom at ${c.at}s → framed again.`); changed = true; }
          break;
        case "screen-direction": case "line-cross": case "eyeline": {
          const f = cam ? frameInForce(d, cam, c.at + 0.05) : undefined;
          if (!f || !once(`mirror|${cam}`)) break;
          const a = String(eventsOf(d)[f.index].args?.angle ?? "front") as SceneShotAngle;
          const next = MIRROR[(SHOT_ANGLES as readonly string[]).includes(a) ? a : "front"];
          d = setArg(d, f.index, { angle: next });
          fixed.push(`${cam}: ${c.kind === "eyeline" ? "eyeline broke" : c.kind === "line-cross" ? "crossed the line" : "screen direction flipped"} at the cut (${c.at}s) → angle ${next}.`); changed = true;
          break;
        }
        case "idle": {
          const g = idleStretches(d).find((x) => Math.abs(x.from - c.at) < 0.02);
          if (!g) break;
          const T = num(d.durationSec) ? d.durationSec : g.to;
          if (g.to >= T - 0.01 && o.lengthFree && once("trim")) {
            const len = r1(Math.max(3, g.from + 1.5));
            d = { ...d, durationSec: len, ...(Array.isArray(d.shots) ? { shots: d.shots.filter((s) => s.at < len - 0.5) } : {}) };
            fixed.push(`Nothing happened after ${g.from}s → the shot ends at ${len}s.`); changed = true;
          } else if (once(`push|${g.from}`)) {
            const camId = stateAt(d, g.from + 0.01).cameraId ?? SCENE_CAMERA;
            d = { ...d, events: [...eventsOf(d), { at: r3(g.from + 0.1), obj: camId, call: "dolly", args: { distance: 0.6 }, dur: r3(Math.max(1, g.to - g.from - 0.2)), ease: "inOutSine" }] };
            fixed.push(`Nothing happened from ${g.from}s to ${g.to}s → a slow push-in on ${camId}.`); changed = true;
          }
          break;
        }
      }
    }
    if (!changed) break;
  }
  checks = reviewShotText(d, { aspect: o.aspect });
  return { doc: d, fixed, open: checks.filter((c) => c.level === "warning"), checked: checks.length };
}

/** The exposure (world.post) at `t`. */
const exposureAt = (d: SceneDoc, t: number) => stateAt(d, t).post?.exposure ?? (num((worldOf(d).post as Record<string, unknown> | undefined)?.exposure) ? (worldOf(d).post as { exposure: number }).exposure : 1);

/**
 * Correct the light from the host's histogram verdicts (`lumaVerdict` dark / bright, `contrastVerdict` flat): frames
 * too dark from some time on get the exposure (and the fill) raised from a little before; dark throughout raises the
 * start; too bright lowers it; flat raises the post contrast.
 */
export function fixLight(doc: SceneDoc, verdicts: SceneCheck[], frames: number[]): { doc: SceneDoc; fixed: string[] } {
  let d = doc;
  const fixed: string[] = [];
  const dark = verdicts.filter((v) => v.kind === "dark").map((v) => v.at).sort((a, b) => a - b);
  const bright = verdicts.filter((v) => v.kind === "bright").map((v) => v.at);
  const flat = verdicts.some((v) => v.kind === "flat");
  const step = (delta: number) => {
    const post = { ...((worldOf(d).post as Record<string, unknown> | undefined) ?? {}) };
    d = { ...updateSceneLook(d, "post", { exposure: r3((num(post.exposure) ? post.exposure : 1) + delta) }), events: eventsOf(d).map((e) => (e.obj === "post" && e.call === "exposure" && num(e.args?.value) ? { ...e, args: { value: r3((e.args!.value as number) + delta) } } : e)) };
  };
  if (dark.length) {
    const firstOk = frames.filter((t) => !dark.includes(t)).sort((a, b) => a - b)[0];
    const lateOnly = firstOk !== undefined && firstOk < dark[0];
    if (lateOnly) {
      const from = r3(Math.max(0, dark[0] - 1.2));
      const fill = ((worldOf(d).lights as { id?: string }[] | undefined) ?? []).some((l) => l.id === "fill");
      const fillNow = stateAt(d, from).lights.find((l) => l.id === "fill")?.intensity;
      d = { ...d, events: [...eventsOf(d), { at: from, obj: "post", call: "exposure", args: { value: r3(exposureAt(d, dark[0]) + 0.45) }, dur: 1, ease: "inOutSine" },
        ...(fill && num(fillNow) ? [{ at: from, obj: "fill", call: "intensity", args: { value: r3(Math.max(fillNow * 1.5, fillNow + 0.4)) }, dur: 1, ease: "inOutSine" as const }] : [])] };
      fixed.push(`Too dark from ${dark[0]}s → exposure and fill raised from ${from}s.`);
    } else { step(0.4); fixed.push(`Too dark (${dark.length} frame${dark.length === 1 ? "" : "s"}) → exposure +0.4.`); }
  } else if (bright.length) { step(-0.3); fixed.push(`Too bright (${bright.length} frame${bright.length === 1 ? "" : "s"}) → exposure −0.3.`); }
  if (flat) {
    const post = (worldOf(d).post as Record<string, unknown> | undefined) ?? {};
    d = updateSceneLook(d, "post", { contrast: r3(Math.min(1.5, (num(post.contrast) ? post.contrast : 1) * 1.15)) });
    fixed.push("Flat frames → post contrast raised.");
  }
  return { doc: d, fixed };
}

// ---------------------------------------------------------------------------------------------- film_shot

export interface FilmShotInput {
  /** A template id or title (list_scene_templates), or a project template's name. */
  template?: string;
  /** Or a stage_scene brief for the set. Neither: the current scene (`base`). */
  scene?: StageBrief;
  /** The template's roles, filled in order (as use_template). */
  characters?: (TemplateCharacter | string)[];
  /** block_action text: "Ana walks to the lantern, turns to camera and waves". */
  action?: string;
  /** "wide → orbit → close-up with focus pull", or the steps. */
  camera?: string | CameraStep[];
  /** "dusk fading to night, warm", or { timeOfDay, timeTo, palette, post, preset }. */
  mood?: string | ShotMood;
  /** Seconds; default: the action's length + 1.5 s (at least 3 s), or the template's. */
  durationSec?: number;
  /** Who the cameras frame (default the first character that acts). */
  subject?: string;
  seed?: number;
  name?: string;
  /** Scene Phase 10 (#365): a style preset (anime | painterly | arcane | storybook | diorama, or a word for one). */
  style?: string;
}
export interface FilmShotReport {
  /** One line: what was made. */
  made: string;
  /** "0s wide camera → 4.7s orbit → 9.3s closeup close (focus pull)". */
  shots: string;
  beats?: string[];
  fixed: string[];
  /** Problems still found (messages). */
  open: string[];
  skipped?: string[];
  notes: string[];
  subject?: string;
  /** The time of day the shot ends at (a sequence's next shot starts there). */
  endsAt?: TimeOfDay;
  checked: number;
}

/** Check the input (messages name the choices). */
export function filmShotProblem(a: Record<string, unknown>): string | undefined {
  if (a.template !== undefined && typeof a.template !== "string") return '"template" must be a template id or title (list_scene_templates).';
  if (a.scene !== undefined && !isObj(a.scene)) return '"scene" must be a stage_scene brief object.';
  if (a.template !== undefined && a.scene !== undefined) return 'Give "template" or "scene", not both.';
  if (a.action !== undefined && typeof a.action !== "string") return '"action" must be text (block_action sentences).';
  if (a.camera !== undefined && typeof a.camera !== "string" && !Array.isArray(a.camera)) return '"camera" must be a plan in words ("wide → orbit → close-up with focus pull") or a list of steps { shot, move?, focusPull?, angle?, height? }.';
  if (a.durationSec !== undefined && !(num(a.durationSec) && a.durationSec > 0 && a.durationSec <= 600)) return '"durationSec" must be seconds (0–600).';
  if (a.subject !== undefined && typeof a.subject !== "string") return '"subject" must be an object id.';
  if (a.seed !== undefined && !num(a.seed)) return '"seed" must be a number.';
  if (a.name !== undefined && typeof a.name !== "string") return '"name" must be text.';
  if (a.style !== undefined && !styleNameOf(a.style)) return `"style" must be one of ${SCENE_STYLES.join(", ")} (or a word for one, like "anime cel" or "BotW-like").`;
  if (a.characters !== undefined && !Array.isArray(a.characters)) return '"characters" must be a list of names or { id?, name?, asset?, use? }.';
  return undefined;
}

function stepsOf(camera: FilmShotInput["camera"]): { steps: CameraStep[]; skipped: string[] } | { error: string } {
  if (camera === undefined) return { steps: [], skipped: [] };
  if (typeof camera === "string") { const p = parseCameraPlan(camera); if (!p.steps.length) return fail(`"camera": no shot in "${camera}" — use shot sizes (wide, full, medium, close-up, extreme close-up) and moves (${CAMERA_MOVES.join(", ")}), e.g. "wide → orbit → close-up with focus pull".`); return p; }
  const steps: CameraStep[] = [];
  for (const [i, s] of camera.entries()) {
    if (!isObj(s)) return fail(`camera[${i}] must be { shot, move?, focusPull?, angle?, height? }.`);
    if (!["wide", "full", "medium", "closeup", "extreme-closeup"].includes(String(s.shot))) return fail(`camera[${i}].shot must be wide, full, medium, closeup or extreme-closeup.`);
    if (s.move !== undefined && !(CAMERA_MOVES as readonly unknown[]).includes(s.move)) return fail(`camera[${i}].move must be one of ${CAMERA_MOVES.join(", ")}.`);
    steps.push(s as unknown as CameraStep);
  }
  return { steps, skipped: [] };
}

/** The first character a blocking text makes act, else the first character. */
function actorOf(d: SceneDoc, beats: { who: string }[]): string | undefined {
  const chars = objectsOf(d).filter(isCharacter).map((o) => o.id);
  return beats.map((b) => b.who).find((w) => chars.includes(w)) ?? chars[0];
}

/** The set: a template (with the mood and characters as overrides), a brief, or the scene as it is. */
function buildSet(input: FilmShotInput, mood: ShotMood, T: number | undefined, base: SceneDoc | undefined, lib: SceneLibraryStore | undefined): { doc: SceneDoc; notes: string[]; roles?: string[]; title: string; template?: string } | { error: string } {
  if (input.template !== undefined) {
    const o: TemplateOverrides = {
      ...(T ? { durationSec: T } : {}), ...(mood.timeOfDay ? { timeOfDay: mood.timeOfDay } : {}), ...(mood.timeTo ? { timeTo: mood.timeTo } : {}),
      ...(mood.palette ? { palette: mood.palette } : {}), ...(mood.post ? { post: mood.post } : {}), ...(input.characters ? { characters: input.characters } : {}),
      ...(num(input.seed) ? { seed: input.seed } : {}), ...(input.name ? { name: input.name } : {}), ...(mood.style ? { style: mood.style } : {}),
    };
    const t = sceneFromTemplate(input.template, o, lib);
    if ("error" in t) return t;
    let d = t.doc;
    const notes = [...t.report.notes];
    if (mood.preset) { const m = setMood(d, { preset: mood.preset }); if (!("error" in m)) d = m.doc; }
    return { doc: d, notes, roles: t.report.roles.map((r) => `${r.id} (${r.character})`), title: t.report.title, template: t.report.template };
  }
  if (input.scene !== undefined) {
    const brief: StageBrief = { ...(input.scene as StageBrief), ...(T ? { durationSec: T } : {}) };
    const s = stageScene(emptyScene(T ?? brief.durationSec ?? 10), brief);
    if ("error" in s) return s;
    let d = s.doc;
    const notes = [...s.report.notes];
    const m = applyMoodTo(d, mood);
    if ("error" in m) return m;
    d = m.doc; notes.push(...m.notes);
    if (input.name) d = { ...d, name: input.name };
    return { doc: d, notes, title: brief.name ?? "a staged set" };
  }
  if (!base) return fail('Give "template" (list_scene_templates), "scene" (a stage_scene brief) or a clipId whose scene to film.');
  let d = T ? { ...base, durationSec: T } : base;
  const m = applyMoodTo(d, mood);
  if ("error" in m) return m;
  d = m.doc;
  return { doc: d, notes: m.notes, title: base.name ?? "the scene" };
}
/** A mood on a scene that isn't a template: preset, time of day, a change of light, palette, post. */
function applyMoodTo(d: SceneDoc, m: ShotMood): { doc: SceneDoc; notes: string[] } | { error: string } {
  const notes: string[] = [];
  if (m.preset || m.timeOfDay || m.palette || m.post) { const r = setMood(d, { ...(m.preset ? { preset: m.preset } : {}), ...(m.timeOfDay ? { timeOfDay: m.timeOfDay } : {}), ...(m.palette ? { palette: m.palette } : {}), ...(m.post ? { post: m.post } : {}) }); if ("error" in r) return r; d = r.doc; }
  if (m.timeTo) {
    const T = num(d.durationSec) ? d.durationSec : 10;
    const r = setMood(d, { timeOfDay: m.timeTo, at: r3(T * 0.2), dur: r3(T * 0.65) });
    if ("error" in r) return r;
    d = r.doc; notes.push(`The light changes to ${m.timeTo} from ${r3(T * 0.2)}s.`);
  }
  if (m.style) { const r = setSceneStyle(d, m.style); if ("error" in r) return r; d = r.doc; }
  return { doc: d, notes };
}

/**
 * film_shot: a whole shot from a few words, reviewed and fixed in words. `base` is the current scene (used when there
 * is no template or brief); `continuity` starts it where a previous shot ended (filmSequence).
 */
export function filmShot(input: FilmShotInput, o: { base?: SceneDoc; lib?: SceneLibraryStore; aspect?: number; continuity?: ShotContinuity } = {}): { doc: SceneDoc; report: FilmShotReport } | { error: string } {
  const bad = filmShotProblem(input as Record<string, unknown>);
  if (bad) return fail(bad);
  const moodIn = parseMood(input.mood);
  if ("error" in moodIn) return moodIn;
  const mood: ShotMood = { ...moodIn };
  if (input.style !== undefined) mood.style = styleNameOf(input.style);
  if (o.continuity?.timeOfDay && !mood.timeOfDay) mood.timeOfDay = o.continuity.timeOfDay;
  const plan = stepsOf(input.camera);
  if ("error" in plan) return plan;
  const lengthFree = !num(input.durationSec);

  // Build (twice when the length is free: once to time the action, once at the length it needs).
  const build = (T: number | undefined) => {
    const set = buildSet(input, mood, T, o.base, o.lib);
    if ("error" in set) return set;
    let d = set.doc;
    const notes = [...set.notes];
    if (o.continuity) { const c = applyContinuity(d, o.continuity); d = c.doc; notes.push(...c.notes); }
    let beats: { who: string; text: string; at: number }[] = [], skipped: string[] = [], actionEnd = 0, camTurns: { who: string; at: number }[] = [];
    if (input.action?.trim()) {
      const b = blockAction(d, { text: input.action, at: 0.5 });
      if ("error" in b) return fail(`action: ${b.error}`);
      d = b.doc; actionEnd = b.endSec;
      beats = b.beats.map((x) => ({ who: x.beat.who, at: x.at, text: `${x.at}s ${x.beat.who} ${x.beat.do}${x.beat.target !== undefined ? ` ${typeof x.beat.target === "string" ? x.beat.target : JSON.stringify(x.beat.target)}` : ""}${x.dur ? ` (${x.dur}s)` : ""}` }));
      skipped = b.skipped.map((s) => `"${s.text}": ${s.why}`);
      camTurns = b.beats.filter((x) => x.beat.do === "turn" && typeof x.beat.target === "string" && /^(the\s+)?(camera|us|viewer|lens|cam)$/i.test(x.beat.target.trim())).map((x) => ({ who: x.beat.who, at: x.at }));
    }
    return { set, d, notes, beats, skipped, actionEnd, camTurns };
  };
  let b = build(num(input.durationSec) ? input.durationSec : undefined);
  if ("error" in b) return b;
  if (lengthFree && input.action?.trim()) {
    const want = r1(Math.max(3, b.actionEnd + 1.5));
    const T0 = num(b.d.durationSec) ? b.d.durationSec : want;
    if (Math.abs(want - T0) > 0.25) { const again = build(want); if ("error" in again) return again; b = again; }
  }
  let d = b.d;
  const notes = [...b.notes];
  const T = num(d.durationSec) ? d.durationSec : 10;
  const subject = input.subject ?? actorOf(d, b.beats);
  if (input.subject && !objectsOf(d).some((x) => x.id === input.subject)) return fail(`"subject": no object "${input.subject}". Objects: ${objectsOf(d).map((x) => x.id).join(", ")}.`);

  // Cameras: the plan replaces the set's own; without a plan a template keeps its cameras (framed on the subject).
  if (plan.steps.length) {
    const lay = layCameras(d, plan.steps, subject, T, input.template !== undefined, b.beats.map((x) => x.at));
    d = lay.doc; notes.push(...lay.notes);
  } else if (input.template === undefined && !sceneShots(d).length && subject && !eventsOf(d).some((e) => e.obj === SCENE_CAMERA && e.call === "frame")) {
    const lay = layCameras(d, [{ shot: "wide" }, { shot: "medium" }], subject, T, false, b.beats.map((x) => x.at));
    d = lay.doc; notes.push("No camera plan: a wide shot, then a medium shot of the subject.");
  }

  // Scene Phase 9 (#364): "turns to camera" faces the camera that shows the turn (blocking ran before the cameras).
  d = aimCameraTurns(d, b.camTurns);
  // Review in words, fix, review again.
  const r = reviewAndFix(d, { aspect: o.aspect, lengthFree });
  d = aimCameraTurns(r.doc, b.camTurns);
  const errors = validateScene(d).filter((i) => i.level === "error");
  if (errors.length) return fail(`The shot would not be valid: ${errors.slice(0, 4).map((i) => `${i.path}: ${i.message}`).join(" ")}`);
  const shots = sceneShots(d);
  const stepOf = (cam: string) => plan.steps[shots.findIndex((s) => s.camera === cam)];
  const shotLine = shots.length
    ? shots.map((s) => { const f = frameInForce(d, s.camera, s.at + 0.01); const st = stepOf(s.camera); return `${s.at}s ${s.camera}${f ? ` ${f.shot}` : ""}${st?.focusPull ? " (focus pull)" : ""}`; }).join(" → ")
    : "one camera throughout";
  const endsAt = mood.timeTo ?? mood.timeOfDay ?? (input.template ? findTemplateTime(input.template, o.lib) : undefined);
  const lightWord = mood.timeTo ? `${mood.timeOfDay ?? "its light"} → ${mood.timeTo}` : mood.timeOfDay ?? "";
  const made = `${b.set.title}${b.set.roles ? ` with ${b.set.roles.join(", ")}` : ""}; ${r1(num(d.durationSec) ? d.durationSec : T)}s; ${shots.length || 1} shot${shots.length === 1 ? "" : "s"}${b.beats.length ? `; ${b.beats.length} beats` : ""}${lightWord ? `; ${lightWord}` : ""}.`;
  return { doc: d, report: {
    made, shots: shotLine, ...(b.beats.length ? { beats: b.beats.map((x) => x.text) } : {}), fixed: r.fixed, open: r.open.map((c) => c.message),
    ...(b.skipped.length || plan.skipped.length ? { skipped: [...b.skipped, ...plan.skipped.map((s) => `camera "${s}": not a shot or move I know`)] } : {}),
    notes, ...(subject ? { subject } : {}), ...(endsAt ? { endsAt } : {}), checked: r.checked,
  } };
}
/** Scene Phase 9: point each turn-to-camera at the camera on screen when the turn ends (cameras laid out and fixed). */
function aimCameraTurns(doc: SceneDoc, turns: { who: string; at: number }[]): SceneDoc {
  if (!turns.length) return doc;
  const events = eventsOf(doc).map((e) => {
    if (e.call !== "turnTo" || !turns.some((x) => x.who === e.obj && Math.abs(x.at - e.at) < 1e-3)) return e;
    const p = stateAt(doc, e.at + (num(e.dur) ? e.dur : 0.6)).camera.position;
    return { ...e, args: { ...(isObj(e.args) ? e.args : {}), target: [r3(p[0]), r3(p[1]), r3(p[2])] as Vec3 } };
  });
  return { ...doc, events };
}
const findTemplateTime = (ref: string, lib: SceneLibraryStore | undefined) => { const t = findSceneTemplate(ref, lib); return t?.kind === "builtin" ? t.spec.timeOfDay : undefined; };

// ---------------------------------------------------------------------------------------------- storyboard → sequence

export interface ShotLine { action?: string; camera?: string | CameraStep[]; mood?: string | ShotMood; durationSec?: number; name?: string; subject?: string }
/** "Ana walks to the lantern | wide → orbit | 5s | night" → { action, camera, durationSec, mood }. */
export function parseShotLine(line: string): ShotLine {
  const parts = line.split("|").map((s) => s.trim()).filter(Boolean);
  const out: ShotLine = {};
  parts.forEach((p, i) => {
    const tagged = /^(action|camera|mood|time|length|duration)\s*:\s*(.*)$/i.exec(p);
    if (tagged) {
      const k = tagged[1].toLowerCase(), v = tagged[2].trim();
      if (k === "action") out.action = v; else if (k === "camera") out.camera = v; else if (k === "mood" || k === "time") out.mood = v; else { const n = parseFloat(v); if (n > 0) out.durationSec = n; }
      return;
    }
    const sec = /^(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds)?$/i.exec(p);
    if (sec && i > 0) { out.durationSec = Number(sec[1]); return; }
    if (i === 0) { out.action = p; return; }
    const m = parseMood(p);
    const c = parseCameraPlan(p);
    if (!("error" in m) && !c.steps.length) out.mood = p;
    else out.camera = p;
  });
  return out;
}

export interface FilmSequenceInput extends Omit<FilmShotInput, "action" | "camera" | "durationSec" | "name"> {
  /** One line per shot (parseShotLine) or { action, camera, mood?, durationSec?, name? }. */
  shots: (string | ShotLine)[];
  name?: string;
}
/**
 * film_sequence: every shot from the same set (template and seed), characters and look; each starts where the last
 * ended (positions, facing, seats, props, time of day). Returns each shot's scene and report.
 */
export function filmSequence(input: FilmSequenceInput, o: { base?: SceneDoc; lib?: SceneLibraryStore; aspect?: number } = {}): { shots: { doc: SceneDoc; report: FilmShotReport; line: ShotLine }[] } | { error: string } {
  if (!Array.isArray(input.shots) || !input.shots.length || input.shots.length > 24) return fail('"shots" must be a list of 1–24 lines ("Ana walks to the lantern | wide → orbit | 5s") or { action, camera, mood?, durationSec? }.');
  if (input.template === undefined && input.scene === undefined && !o.base) return fail(`Give "template" (${sceneTemplateList(o.lib).map((t) => t.id).join(", ")}) or "scene" (a stage_scene brief): every shot is filmed on that set.`);
  const seqMood = parseMood(input.mood);
  if ("error" in seqMood) return seqMood;
  const keep: ShotMood = { ...(seqMood.palette ? { palette: seqMood.palette } : {}), ...(seqMood.post ? { post: seqMood.post } : {}), ...(seqMood.style ? { style: seqMood.style } : {}) };
  const out: { doc: SceneDoc; report: FilmShotReport; line: ShotLine }[] = [];
  let continuity: ShotContinuity | undefined;
  for (const [i, raw] of input.shots.entries()) {
    const line: ShotLine = typeof raw === "string" ? parseShotLine(raw) : isObj(raw) ? raw : {};
    if (!line.action && !line.camera) return fail(`shots[${i}]: give the action (and the camera) — e.g. "Ana walks to the lantern | wide → orbit".`);
    // The mood: the sequence's for the first shot; later shots keep the light where the last one left it, unless the line says otherwise.
    let mood: string | ShotMood | undefined = line.mood ?? (i === 0 ? input.mood : Object.keys(keep).length ? keep : undefined);
    if (i > 0 && line.mood !== undefined) { const m = parseMood(line.mood); if (!("error" in m)) mood = { ...keep, ...m }; }
    const r = filmShot({
      ...(input.template !== undefined ? { template: input.template } : {}), ...(input.scene !== undefined ? { scene: input.scene } : {}),
      ...(input.characters ? { characters: input.characters } : {}), ...(num(input.seed) ? { seed: input.seed } : {}), ...(input.style !== undefined ? { style: input.style } : {}),
      ...(line.action ? { action: line.action } : {}), camera: line.camera ?? "wide → medium", ...(mood !== undefined ? { mood } : {}),
      ...(num(line.durationSec) ? { durationSec: line.durationSec } : {}), ...(line.subject ?? input.subject ? { subject: line.subject ?? input.subject } : {}),
      name: line.name ?? `${input.name ?? "Shot"} ${i + 1}`,
    }, { ...o, ...(continuity ? { continuity } : {}) });
    if ("error" in r) return fail(`shots[${i}]: ${r.error}`);
    out.push({ doc: r.doc, report: r.report, line });
    continuity = continuityFrom(r.doc, r.report.endsAt);
  }
  return { shots: out };
}

/** A sequence's one-line-per-shot summary. */
export const sequenceLine = (i: number, r: FilmShotReport) => `${i + 1}. ${r.shots}${r.fixed.length ? `; fixed ${r.fixed.length}` : ""}${r.open.length ? `; ${r.open.length} open` : ""}`;
