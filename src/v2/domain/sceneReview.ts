/**
 * Scene Phase 8 (#363): the text-first review — more checks in words, so a contact sheet is rarely needed. On top of
 * Phase 4's staging checks (`checkScene`: overlaps, out of frame, hidden, head cut, camera inside geometry):
 *  - framing: the subject too small for the shot it asks for (too far away), headroom (tight or too much), feet cut off
 *    in a full or wide shot, the eyes below the middle of a close shot (rule of thirds);
 *  - cuts: screen direction (a subject walking left → right that walks right → left after the cut), the line between
 *    two characters crossed (they swap sides), eyelines (a character looking away from the one it looks at);
 *  - pacing: nothing happening for a long stretch;
 *  - light: too dark / too bright (`lumaVerdict`) and flat (low contrast) from a tiny offscreen histogram the host
 *    measures (`contrastVerdict`; no image is returned).
 *
 * Pure geometry from the scene's state at a few times: deterministic, no rendering.
 */
import { characterHeight, sceneShots, SCENE_CAMERA, stateAt, type SceneDoc, type SceneEvent, type SceneObject, type Vec3 } from "./scene";
import { cameraSubjects, checkScene, projectPoint, reviewTimes, type SceneCheck } from "./sceneStage";
import { SCENE_LOOK_IDS } from "./sceneLook";
import type { SceneShotSize } from "./sceneCamera";
import { floorPath, walkProfile } from "./sceneCharacter";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const objectsOf = (d: SceneDoc): SceneObject[] => (Array.isArray(d.objects) ? d.objects : []);
const eventsOf = (d: SceneDoc): SceneEvent[] => (Array.isArray(d.events) ? d.events : []);
const isCharacter = (o: SceneObject | undefined) => !!o && isObj(o.character);
const lengthOf = (d: SceneDoc) => (num(d.durationSec) && d.durationSec > 0 ? d.durationSec : Math.max(1, ...eventsOf(d).map((e) => e.at + (e.dur ?? 0))));

/** How tall a character should read in the frame (its height / the frame's height) for each shot size: [least, most]. */
const SIZE_RANGE: Record<SceneShotSize, [number, number]> = { wide: [0.12, 0.9], full: [0.5, 1.15], medium: [1, 2.6], closeup: [2, 6], "extreme-closeup": [3.5, 12] };
const TIGHTER: Record<SceneShotSize, SceneShotSize> = { wide: "full", full: "medium", medium: "closeup", closeup: "extreme-closeup", "extreme-closeup": "extreme-closeup" };

/** The `frame` event of camera `cam` in force at `t` (its index and shot size), if any. */
export function frameInForce(doc: SceneDoc, cam: string, t: number): { index: number; shot: SceneShotSize; subject: string } | undefined {
  let best: { index: number; shot: SceneShotSize; subject: string; at: number } | undefined;
  eventsOf(doc).forEach((e, i) => {
    if (e.obj !== cam || e.call !== "frame" || e.at > t + 1e-6 || !isObj(e.args) || typeof e.args.subject !== "string") return;
    if (!best || e.at >= best.at) best = { index: i, shot: (typeof e.args.shot === "string" ? e.args.shot : "medium") as SceneShotSize, subject: e.args.subject, at: e.at };
  });
  return best && { index: best.index, shot: best.shot, subject: best.subject };
}

/** Framing at `times`: subject size, headroom, feet cut off, the eyes below the middle of a close shot. */
export function framingChecks(doc: SceneDoc, times: number[], aspect = 16 / 9): SceneCheck[] {
  const out: SceneCheck[] = [];
  const seen = new Set<string>();
  const push = (c: SceneCheck, key: string) => { if (seen.has(key)) return; seen.add(key); out.push(c); };
  const byId = new Map(objectsOf(doc).map((o) => [o.id, o]));
  for (const t of times) {
    const st = stateAt(doc, t);
    const cam = st.camera, camId = st.cameraId ?? SCENE_CAMERA;
    const subjects = [...cameraSubjects(doc, camId, t)].filter((id) => isCharacter(byId.get(id)));
    const fr = frameInForce(doc, camId, t);
    for (const id of subjects) {
      const s = st.objects.find((x) => x.id === id);
      const o = byId.get(id)!;
      if (!s || !s.visible || s.opacity <= 0.02) continue;
      const h = characterHeight(o);
      const at = (k: number) => projectPoint(cam, [s.position[0], s.position[1] + h * k, s.position[2]], aspect);
      const feet = at(0.02), head = at(1), eyes = at(0.93), mid = at(0.5);
      if (feet.behind || head.behind || mid.behind || Math.abs(mid.x) > 1.2) continue; // out of frame is checkScene's
      const size = (head.y - feet.y) / 2; // character height / frame height
      const shot = fr && fr.subject === id ? fr.shot : undefined;
      if (shot) {
        const [lo] = SIZE_RANGE[shot];
        if (size < lo * 0.6) push({ kind: "small-subject", level: "warning", at: t, camera: camId, objects: [id], message: `${id} reads small in ${camId}'s ${shot} shot at ${t}s (${Math.round(size * 100)}% of the frame's height; a ${shot} wants ${Math.round(lo * 100)}% or more): too far away.`, fix: `Frame ${camId} tighter (shot "${TIGHTER[shot]}") or move it closer.` }, `small|${camId}|${id}`);
      } else if (size < 0.06) push({ kind: "small-subject", level: "info", at: t, camera: camId, objects: [id], message: `${id} is tiny in ${camId} at ${t}s (${Math.round(size * 100)}% of the frame's height).`, fix: `Cut to a closer shot of ${id} or frame ${camId} on it.` }, `tiny|${camId}|${id}`);
      const headIn = Math.abs(head.x) <= 1 && head.y <= 1 && head.y >= -1;
      const room = (1 - head.y) / 2; // headroom as a fraction of the frame height
      if (headIn && (shot === "medium" || shot === "full") && room < 0.015) push({ kind: "headroom", level: "info", at: t, camera: camId, objects: [id], message: `${id}'s head touches the top of ${camId}'s frame at ${t}s (headroom ${Math.round(room * 100)}%).`, fix: `Frame ${camId} a little wider.` }, `tight|${camId}|${id}`);
      if (headIn && (shot === "medium" || shot === "closeup") && room > 0.4) push({ kind: "headroom", level: "warning", at: t, camera: camId, objects: [id], message: `Too much headroom over ${id} in ${camId} at ${t}s (${Math.round(room * 100)}% of the frame is above the head).`, fix: `Frame ${camId} on ${id} again (frame { subject: "${id}" }) or tilt it up.` }, `room|${camId}|${id}`);
      if ((shot === "full" || shot === "wide") && feet.y < -1 && head.y <= 1) push({ kind: "limbs-cut", level: "warning", at: t, camera: camId, objects: [id], message: `${id}'s feet are cut off by the bottom of ${camId}'s ${shot} shot at ${t}s.`, fix: `Frame ${camId} wider (or raise it) so the whole body shows.` }, `feet|${camId}|${id}`);
      if ((shot === "closeup" || shot === "medium") && headIn && eyes.y < -0.05) push({ kind: "composition", level: "info", at: t, camera: camId, objects: [id], message: `${id}'s eyes sit below the middle of ${camId}'s frame at ${t}s; the rule of thirds puts them about a third from the top.`, fix: `Frame ${camId} on ${id} again or tilt it down.` }, `thirds|${camId}|${id}`);
    }
  }
  return out;
}

/** Where `id` is on screen through `cam` at `t` (x −1..1), its motion over ±0.25 s, and the pose. */
function screenOf(doc: SceneDoc, id: string, cam: { fov: number; position: Vec3; target: Vec3 }, t: number, aspect: number) {
  const s = stateAt(doc, t).objects.find((x) => x.id === id);
  const o = objectsOf(doc).find((x) => x.id === id);
  if (!s || !o || !s.visible || s.opacity <= 0.02) return undefined;
  const h = characterHeight(o);
  const p = projectPoint(cam, [s.position[0], s.position[1] + h * 0.5, s.position[2]], aspect);
  if (p.behind || Math.abs(p.x) > 1.05 || Math.abs(p.y) > 1.05) return undefined;
  const a = stateAt(doc, Math.max(0, t - 0.25)).objects.find((x) => x.id === id)!, b = stateAt(doc, t + 0.25).objects.find((x) => x.id === id)!;
  const moved = Math.hypot(b.position[0] - a.position[0], b.position[2] - a.position[2]) > 0.08;
  const pa = projectPoint(cam, [a.position[0], a.position[1] + h * 0.5, a.position[2]], aspect), pb = projectPoint(cam, [b.position[0], b.position[1] + h * 0.5, b.position[2]], aspect);
  const head: Vec3 = [s.position[0], s.position[1] + h * 0.93, s.position[2]];
  return { x: p.x, dx: moved && !pa.behind && !pb.behind ? pb.x - pa.x : 0, head, yaw: s.rotation[1] ?? 0 };
}

/** The object or point a character looks at by `t` (its last lookAt / turnTo target that is an object). */
function gazeTarget(doc: SceneDoc, id: string, t: number): string | undefined {
  const e = eventsOf(doc).filter((x) => x.obj === id && (x.call === "lookAt" || x.call === "turnTo") && x.at <= t + 1e-6 && isObj(x.args)).sort((a, b) => a.at - b.at).pop();
  const v = e && isObj(e.args) ? e.args.target : undefined;
  return typeof v === "string" && v !== SCENE_CAMERA && objectsOf(doc).some((o) => o.id === v) ? v : undefined;
}

/**
 * Across each cut: screen direction (a subject moving one way, then the other), the line between two characters
 * (they swap sides) and eyelines (after the cut a character looks away from the side its partner was on).
 */
export function cutChecks(doc: SceneDoc, aspect = 16 / 9): SceneCheck[] {
  const shots = sceneShots(doc);
  const out: SceneCheck[] = [];
  const chars = objectsOf(doc).filter(isCharacter).map((o) => o.id);
  for (let i = 1; i < shots.length; i++) {
    const cut = shots[i].at, A = shots[i - 1].camera, B = shots[i].camera;
    if (A === B) continue;
    const ta = r3(Math.max(0, cut - 0.05)), tb = r3(cut + 0.05);
    const camA = stateAt(doc, ta).camera, camB = stateAt(doc, tb).camera;
    const inA = new Map(chars.map((id) => [id, screenOf(doc, id, camA, ta, aspect)] as const).filter(([, v]) => !!v)) as Map<string, NonNullable<ReturnType<typeof screenOf>>>;
    const inB = new Map(chars.map((id) => [id, screenOf(doc, id, camB, tb, aspect)] as const).filter(([, v]) => !!v)) as Map<string, NonNullable<ReturnType<typeof screenOf>>>;
    for (const [id, a] of inA) {
      const b = inB.get(id);
      if (!b) continue;
      if (Math.abs(a.dx) > 0.03 && Math.abs(b.dx) > 0.03 && Math.sign(a.dx) !== Math.sign(b.dx)) {
        const dir = (dx: number) => (dx > 0 ? "left → right" : "right → left");
        out.push({ kind: "screen-direction", level: "warning", at: cut, camera: B, objects: [id], message: `Screen direction flips at the cut to ${B} (${cut}s): ${id} moves ${dir(a.dx)} in ${A}, ${dir(b.dx)} in ${B} (the camera crossed the line).`, fix: `Shoot ${B} from the same side as ${A} (frame { subject: "${id}", angle } on the other side).` });
      }
    }
    const both = [...inA.keys()].filter((id) => inB.has(id));
    for (let x = 0; x < both.length; x++) for (let y = x + 1; y < both.length; y++) {
      const p = both[x], q = both[y];
      const sa = Math.sign(inA.get(q)!.x - inA.get(p)!.x), sb = Math.sign(inB.get(q)!.x - inB.get(p)!.x);
      if (sa && sb && sa !== sb && Math.abs(inA.get(q)!.x - inA.get(p)!.x) > 0.1 && Math.abs(inB.get(q)!.x - inB.get(p)!.x) > 0.1)
        out.push({ kind: "line-cross", level: "warning", at: cut, camera: B, objects: [p, q], message: `${p} and ${q} swap sides at the cut to ${B} (${cut}s): the camera crossed the line between them.`, fix: `Keep ${B} on ${A}'s side of the line from ${p} to ${q}.` });
    }
    // Eyelines: a character seen after the cut, looking at someone seen before it.
    for (const [id, b] of inB) {
      const tgt = gazeTarget(doc, id, tb);
      if (!tgt || !inA.has(tgt) || !inA.has(id) || inB.has(tgt)) continue;
      const side = Math.sign(inA.get(tgt)!.x - inA.get(id)!.x);
      const ts = stateAt(doc, tb).objects.find((o) => o.id === tgt);
      if (!ts || !side) continue;
      const to = [ts.position[0] - b.head[0], 0, ts.position[2] - b.head[2]], l = Math.hypot(to[0], to[2]) || 1;
      const g0 = projectPoint(camB, b.head, aspect), g1 = projectPoint(camB, [b.head[0] + (to[0] / l) * 0.6, b.head[1], b.head[2] + (to[2] / l) * 0.6], aspect);
      if (g0.behind || g1.behind) continue;
      const gaze = g1.x - g0.x;
      if (Math.abs(gaze) > 0.02 && Math.sign(gaze) !== side) out.push({ kind: "eyeline", level: "warning", at: cut, camera: B, objects: [id, tgt], message: `Eyeline breaks at the cut to ${B} (${cut}s): ${tgt} was ${side > 0 ? "right" : "left"} of ${id} in ${A}, but ${id} looks ${gaze > 0 ? "right" : "left"} in ${B}.`, fix: `Shoot ${B} from ${A}'s side of the line between ${id} and ${tgt}.` });
    }
  }
  return out;
}

/** How long an event runs: its dur, or for walkTo / runTo (no dur) the walk's length from where it starts. */
export function eventSpan(doc: SceneDoc, e: SceneEvent): number {
  if (num(e.dur) && e.dur > 0) return e.dur;
  if ((e.call === "walkTo" || e.call === "runTo") && isObj(e.args) && Array.isArray(e.args.path) && e.args.path.length) {
    const from = stateAt(doc, e.at).objects.find((o) => o.id === e.obj)?.position;
    if (!from) return 2;
    const speed = num(e.args.speed) && e.args.speed > 0 ? e.args.speed : e.call === "runTo" ? 3.6 : 1.3;
    return walkProfile(floorPath(from, e.args.path as Vec3[]).len, speed).total;
  }
  return 0;
}

/** Calls that change the light or the grade (not action on screen). */
const LIGHTING = (doc: SceneDoc) => new Set<string>([...SCENE_LOOK_IDS, ...((isObj(doc.world) && Array.isArray(doc.world.lights) ? doc.world.lights : []) as { id?: string }[]).map((l) => l.id).filter((x): x is string => !!x)]);

/** Stretches where nothing happens: no character or camera move, no cut, for `minSec` (default max(4 s, 30 % of the length)). */
export function idleStretches(doc: SceneDoc, minSec?: number): { from: number; to: number }[] {
  const total = lengthOf(doc);
  const min = minSec ?? Math.max(4, total * 0.3);
  const light = LIGHTING(doc);
  const spans: [number, number][] = [];
  for (const e of eventsOf(doc)) {
    if (!num(e.at) || light.has(e.obj)) continue;
    if (e.call === "opacity" || e.call === "color" || e.call === "visible") continue; // fades are not action
    const len = eventSpan(doc, e) || 0.5; // a follow or handheld (dur 0) is not action by itself
    spans.push([e.at, e.at + len]);
  }
  for (const s of sceneShots(doc)) spans.push([s.at, s.at + 0.5]);
  spans.sort((a, b) => a[0] - b[0]);
  const out: { from: number; to: number }[] = [];
  let cursor = 0;
  for (const [a, b] of spans) { if (a - cursor >= min) out.push({ from: r2(cursor), to: r2(a) }); cursor = Math.max(cursor, b); }
  if (total - cursor >= min) out.push({ from: r2(cursor), to: r2(total) });
  return out;
}
export function idleChecks(doc: SceneDoc): SceneCheck[] {
  return idleStretches(doc).map((g) => ({ kind: "idle", level: "warning", at: g.from, message: `Nothing happens from ${g.from}s to ${g.to}s (${r2(g.to - g.from)}s): no action, camera move or cut.`, fix: g.to >= lengthOf(doc) - 0.01 ? "End the scene sooner (durationSec) or add action." : "Add action, a slow camera move or a cut there." }));
}

/** Low contrast from the host's histogram (luma standard deviation). */
export function contrastVerdict(s: { mean: number; contrast?: number }, at: number, camera?: string): SceneCheck | undefined {
  if (!num(s.contrast) || s.contrast >= 16 || s.mean < 38 || s.mean > 218) return undefined;
  return { kind: "flat", level: "warning", at, ...(camera ? { camera } : {}), message: `The frame at ${at}s looks flat (contrast ${Math.round(s.contrast)}; 16 or more reads well).`, fix: "Raise post contrast, add a rim or key light, or a darker background (set_mood post \"crisp\")." };
}

/**
 * The text-first review: Phase 4's staging checks plus framing, cuts and pacing (times default `reviewTimes`, around
 * every shot). Brightness and contrast need the host's histogram (`lumaVerdict`, `contrastVerdict`).
 */
export function reviewShotText(doc: SceneDoc, opts: { times?: number[]; aspect?: number; camera?: string } = {}): SceneCheck[] {
  const times = opts.times?.length ? opts.times : reviewTimes(doc);
  const base = checkScene(doc, { ...opts, times });
  if (opts.camera) return base; // one camera throughout: no cuts to check, and framing follows the shots
  return [...base, ...framingChecks(doc, times, opts.aspect), ...cutChecks(doc, opts.aspect), ...idleChecks(doc)];
}

/** One line per problem for a text summary: "close 11.2s: hero's head is cut off …". */
export const checkLine = (c: SceneCheck) => c.message;
