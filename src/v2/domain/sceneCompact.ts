/**
 * Scene Phase 7 (#362): compact reads and diff results — the scene tools' answers in as few characters as an agent
 * needs. `sceneBrief` (get_scene) and `sceneObjectsSummary` (list_scene_objects) give one line per object, light,
 * camera and event, leaving files, functions and calls out; `sceneDetail` expands ONE object, camera, light, look entry
 * or event (its full JSON and the calls it takes). `sceneDiff` is what an edit changed: added / changed / removed ids
 * and a one-line summary, instead of the whole object or scene.
 */
import { SCENE_CAMERA, sceneCameraDefs, sceneShots, sortedEvents, type SceneDoc, type SceneEvent, type SceneIssue, type SceneLight, type SceneObject } from "./scene";
import { callTweens, sceneCallArgs, sceneCalls, sceneLights } from "./sceneEdit";
import { argHint } from "./sceneAgent";
import { sceneScriptCode } from "./sceneScript";
import { sceneAssetRefs } from "./sceneAssets";
import { SCENE_LOOK_IDS } from "./sceneLook";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const r2 = (n: number) => Math.round(n * 100) / 100;
const vec = (v: unknown) => (Array.isArray(v) ? `[${v.map((x) => (num(x) ? r2(x) : x)).join(", ")}]` : num(v) ? String(r2(v)) : String(v));
const objectsOf = (d: SceneDoc): SceneObject[] => (Array.isArray(d.objects) ? d.objects.filter((o) => isObj(o) && typeof o.id === "string") : []);
const eventsOf = (d: SceneDoc): SceneEvent[] => (Array.isArray(d.events) ? d.events : []);
const worldOf = (d: SceneDoc): Record<string, unknown> => (isObj(d.world) ? d.world : {});
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A value in a one-liner: numbers rounded, short. */
function short(v: unknown, n = 70): string {
  const s = JSON.stringify(v, (_k, x) => (num(x) ? r2(x) : x));
  return clip(s ?? String(v), n);
}

/** The model an object shows: its asset id (a library ref) or its file name. */
function modelOf(doc: SceneDoc, file: string): string {
  const id = sceneAssetRefs(doc)[file];
  return id ? id : file;
}

/** One line for an object: id, name, what it is, where, how big. */
export function objectLine(doc: SceneDoc, o: SceneObject): string {
  const parts: string[] = [];
  let kind: string;
  if (isObj(o.character)) kind = `character ${typeof o.model === "string" ? modelOf(doc, o.model) : "mannequin"}`;
  else if (o.script) kind = `script ${isObj(o.script) ? String((o.script as { file?: string }).file ?? "") : ""}`.trim();
  else if (isObj(o.terrain)) kind = "terrain";
  else if (isObj(o.scatter)) kind = `scatter ${typeof o.model === "string" ? modelOf(doc, o.model) : o.shape ?? "box"} ×${num(o.scatter.count) ? o.scatter.count : "?"}`;
  else if (isObj(o.water)) kind = Array.isArray(o.water.path) ? "stream" : "pond";
  else if (isObj(o.particles)) kind = `particles ${String(o.particles.preset ?? "")}`.trim();
  else if (typeof o.model === "string") kind = `model ${modelOf(doc, o.model)}`;
  else kind = o.shape ?? "box";
  parts.push(`${o.id}${o.name ? ` "${o.name}"` : ""}: ${kind}`);
  if (Array.isArray(o.position) && !(isObj(o.terrain) || isObj(o.scatter)) || (Array.isArray(o.position) && o.position.some((x) => x !== 0))) parts.push(`at ${vec(o.position)}`);
  if (o.size !== undefined && !isObj(o.character)) parts.push(`size ${vec(o.size)}`);
  if (isObj(o.character) && num(o.size)) parts.push(`h ${r2(o.size)}`);
  if (Array.isArray(o.rotation) && o.rotation.some((x) => x)) parts.push(o.rotation[0] || o.rotation[2] ? `rot ${vec(o.rotation)}` : `turn ${r2(o.rotation[1])}°`);
  if (o.scale !== undefined && o.scale !== 1) parts.push(`scale ${vec(o.scale)}`);
  if (typeof o.color === "string") parts.push(o.color);
  if (num(o.opacity) && o.opacity !== 1) parts.push(`opacity ${r2(o.opacity)}`);
  if (o.visible === false) parts.push("hidden");
  if (isObj(o.functions)) parts.push(`fns ${Object.keys(o.functions).join(",")}`);
  return parts.join(" ");
}

/** One line for an event: index, time, object.call, its arguments (short). */
export function eventLine(e: SceneEvent, i: number): string {
  const args = isObj(e.args) ? Object.entries(e.args).map(([k, v]) => `${k}=${short(v, 40)}`).join(" ") : "";
  return `#${i} ${r2(e.at)}s${num(e.dur) && e.dur > 0 ? `+${r2(e.dur)}` : ""} ${e.obj}.${e.call}${args ? ` ${args}` : ""}${e.ease ? ` ~${e.ease}` : ""}`;
}

/** One line for a light. */
export function lightLine(l: SceneLight, i: number): string {
  return `${l.id ?? `#${i}`}: ${l.type}${l.color ? ` ${l.color}` : ""} ×${r2(l.intensity ?? 1)}${l.position ? ` at ${vec(l.position)}` : ""}${l.lookAt ? ` → ${vec(l.lookAt)}` : ""}${l.shadow ? " shadow" : ""}`;
}

/** One line per camera. */
export function cameraLines(doc: SceneDoc): string[] {
  return sceneCameraDefs(doc).map((c) => `${c.id}${c.name ? ` "${c.name}"` : ""}: fov ${r2(c.fov)} at ${vec(c.position)} → ${vec(c.target)}${c.lens?.focalLength ? ` ${c.lens.focalLength}mm` : ""}${c.lens?.focus !== undefined ? ` focus ${short(c.lens.focus, 20)}` : ""}`);
}

/** The world / look as a few lines. */
function worldLines(doc: SceneDoc): string[] {
  const w = worldOf(doc), out: string[] = [];
  if (typeof w.background === "string") out.push(`background ${w.background}`);
  const sky = isObj(w.sky) ? w.sky : undefined;
  if (sky) out.push(`sky: sun ${r2(Number(sky.elevation ?? 0))}° az ${r2(Number(sky.azimuth ?? 0))}°${sky.light ? ` drives ${sky.light}` : ""}`);
  const fog = isObj(w.fog) ? w.fog : undefined;
  if (fog) out.push(`fog: ${fog.type ?? "linear"} ${fog.color ?? ""}${num(fog.near) ? ` ${fog.near}–${fog.far}` : num(fog.density) ? ` density ${fog.density}` : ""}`.trim());
  const post = isObj(w.post) ? w.post : undefined;
  if (post) out.push(`post: ${Object.entries(post).map(([k, v]) => (isObj(v) ? k : `${k} ${short(v, 18)}`)).join(", ")}`);
  if (isObj(w.environment)) out.push(`environment ${modelOf(doc, String(w.environment.file))}${w.environment.background ? " (background)" : ""}`);
  if (isObj(w.wind)) out.push(`wind ${short(w.wind, 60)}`);
  if (isObj(w.export)) out.push(`export ${short(w.export, 40)}`);
  return out;
}

const shotsLine = (doc: SceneDoc) => sceneShots(doc).map((s) => `${r2(s.at)}s ${s.camera}${s.name ? ` (${s.name})` : ""}`).join(" → ");
const MORE = "detail: an object, camera or light id, \"post\" / \"fog\" / \"sky\" / \"world\", or an event index expands one item (full JSON and its calls); full: true gives the whole scene.";

/** get_scene's compact answer. */
export function sceneBrief(doc: SceneDoc, problems: SceneIssue[] = []) {
  const objs = objectsOf(doc), events = sortedEvents(doc);
  const { lights, defaults } = sceneLights(doc);
  const refs = Object.values(sceneAssetRefs(doc));
  const files = Object.keys(isObj(doc.files) ? doc.files : {});
  const clips = Object.keys(isObj(doc.animations) ? doc.animations : {});
  const errors = problems.filter((p) => p.level === "error"), warnings = problems.filter((p) => p.level === "warning");
  return {
    scene: `${doc.name ? `"${doc.name}" · ` : ""}${num(doc.durationSec) ? `${doc.durationSec}s` : "no planned length"} · ${objs.length} objects · ${events.length} events · ${sceneCameraDefs(doc).length} cameras`,
    world: worldLines(doc),
    lights: defaults ? ["default lights"] : lights.map(lightLine),
    cameras: cameraLines(doc),
    ...(sceneShots(doc).length ? { shots: shotsLine(doc) } : {}),
    objects: objs.map((o) => objectLine(doc, o)),
    events: events.map(({ e, i }) => eventLine(e, i)),
    ...(refs.length ? { assets: [...new Set(refs)].join(", ") } : {}),
    ...(files.length ? { files: files.join(", ") } : {}),
    ...(clips.length ? { clips: clips.join(", ") } : {}),
    problems: errors.length || warnings.length ? { errors: errors.length, warnings: warnings.length, first: [...errors, ...warnings].slice(0, 5).map((i) => `${i.level} ${i.path}: ${i.message}`) } : "none",
    more: MORE,
  };
}

/** list_scene_objects' compact answer: what get_scene gives for objects and events, plus the call names. */
export function sceneObjectsSummary(doc: SceneDoc) {
  const objs = objectsOf(doc);
  const groups: Record<string, string[]> = {};
  const own: Record<string, string[]> = {};
  const sig = new Map<string, string[]>();
  for (const o of objs) {
    const calls = sceneCalls(doc, o.id);
    const fns = calls.filter((c) => c.kind === "custom").map((c) => c.call);
    if (fns.length) own[o.id] = fns;
    const base = calls.filter((c) => c.kind !== "custom").map((c) => c.call);
    const key = base.join(",");
    if (!sig.has(key)) sig.set(key, base);
    (groups[key] ??= []).push(o.id);
  }
  const callSets = [...sig.entries()].map(([key, calls]) => ({ objects: clip(groups[key].join(", "), 160), calls: calls.join(", ") }));
  const { lights } = sceneLights(doc);
  const lookIds = SCENE_LOOK_IDS.filter((id) => isObj(worldOf(doc)[id]));
  return {
    objects: objs.map((o) => objectLine(doc, o)),
    calls: callSets,
    ...(Object.keys(own).length ? { functions: own } : {}),
    cameraCalls: sceneCalls(doc, SCENE_CAMERA).map((c) => c.call).join(", "),
    cameras: cameraLines(doc),
    lights: lights.map(lightLine),
    ...(lookIds.length ? { look: lookIds.map((id) => `${id}: ${sceneCalls(doc, id).map((c) => c.call).join(", ")}`) } : {}),
    events: sortedEvents(doc).map(({ e, i }) => eventLine(e, i)),
    ...(sceneShots(doc).length ? { shots: shotsLine(doc) } : {}),
    more: `${MORE} The detail of an object lists each call's arguments.`,
  };
}

const callsFor = (doc: SceneDoc, obj: string) => sceneCalls(doc, obj).map((c) => ({
  call: c.call, ...(c.kind === "custom" ? { own: true } : {}), ...(callTweens(doc, obj, c.call) ? {} : { instant: true }),
  args: Object.fromEntries(sceneCallArgs(doc, obj, c.call).map((f) => [f.name, argHint(f)])),
}));

/**
 * One item in full: an object (its JSON, a Script's code, its calls with argument types, its events), a camera, a
 * light, world.post / fog / sky (or "world"), or an event by index (with its call's arguments).
 */
export function sceneDetail(doc: SceneDoc, detail: unknown): Record<string, unknown> | { error: string } {
  const evs = eventsOf(doc);
  const own = (id: string) => sortedEvents(doc).filter(({ e }) => e.obj === id).map(({ e, i }) => eventLine(e, i));
  if (num(detail) || (typeof detail === "string" && /^#?\d+$/.test(detail))) {
    const i = Number(String(detail).replace("#", ""));
    const e = evs[i];
    if (!e) return { error: evs.length ? `No event ${i}: indices 0..${evs.length - 1}.` : "The scene has no events." };
    const args = sceneCallArgs(doc, e.obj, e.call);
    return { index: i, event: e, args: Object.fromEntries(args.map((f) => [f.name, argHint(f)])), tweens: callTweens(doc, e.obj, e.call) };
  }
  if (typeof detail !== "string" || !detail) return { error: '"detail" is an object, camera or light id, "post" / "fog" / "sky" / "world", or an event index.' };
  const o = objectsOf(doc).find((x) => x.id === detail);
  if (o) {
    const code = o.script ? sceneScriptCode(doc, o.id) : undefined;
    return { object: o, ...(code !== undefined ? { code } : {}), ...(typeof o.model === "string" ? { file: modelOf(doc, o.model) } : {}), calls: callsFor(doc, o.id), events: own(o.id) };
  }
  const cam = sceneCameraDefs(doc).find((c) => c.id === detail);
  if (cam) return { camera: cam, calls: callsFor(doc, cam.id), events: own(cam.id) };
  const { lights } = sceneLights(doc);
  const li = lights.findIndex((l) => l.id === detail);
  if (li >= 0) return { lightIndex: li, light: lights[li], calls: lights[li].id ? callsFor(doc, detail) : [], events: own(detail) };
  if (detail === "world") { const { cameras: _c, ...w } = worldOf(doc); void _c; return { world: w, durationSec: doc.durationSec, name: doc.name }; }
  if ((SCENE_LOOK_IDS as readonly string[]).includes(detail)) {
    const v = worldOf(doc)[detail];
    return v === undefined ? { error: `The scene has no world.${detail}.` } : { [detail]: v, calls: callsFor(doc, detail), events: own(detail) };
  }
  return { error: `Nothing called "${detail}". Objects: ${clip(objectsOf(doc).map((x) => x.id).join(", "), 300)}; cameras: ${sceneCameraDefs(doc).map((c) => c.id).join(", ")}; or an event index.` };
}

// ---------------------------------------------------------------------------------------------- diff

export interface SceneDiff { added: string[]; changed: string[]; removed: string[]; summary: string }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const evTag = (e: SceneEvent, i: number) => `#${i} ${e.obj}.${e.call}@${r2(e.at)}`;

/** Events: the common start and end match; the middle is changed (same length) or added / removed. */
function diffEvents(a: SceneEvent[], b: SceneEvent[], out: SceneDiff) {
  let s = 0;
  while (s < a.length && s < b.length && same(a[s], b[s])) s++;
  let ea = a.length - 1, eb = b.length - 1;
  while (ea >= s && eb >= s && same(a[ea], b[eb])) { ea--; eb--; }
  const midA = a.slice(s, ea + 1), midB = b.slice(s, eb + 1);
  const pairs = Math.min(midA.length, midB.length);
  // Same count in the middle: changed in place (update / retime); else what was there went and the rest is new.
  if (midA.length === midB.length) { for (let k = 0; k < pairs; k++) out.changed.push(evTag(midB[k], s + k)); return; }
  midA.forEach((e, k) => out.removed.push(evTag(e, s + k)));
  midB.forEach((e, k) => out.added.push(evTag(e, s + k)));
}

function diffById<T>(a: T[], b: T[], key: (x: T, i: number) => string, tag: (k: string) => string, out: SceneDiff) {
  const A = new Map(a.map((x, i) => [key(x, i), x])), B = new Map(b.map((x, i) => [key(x, i), x]));
  for (const [k, x] of B) { const y = A.get(k); if (y === undefined) out.added.push(tag(k)); else if (!same(x, y)) out.changed.push(tag(k)); }
  for (const k of A.keys()) if (!B.has(k)) out.removed.push(tag(k));
}

/** What changed between two versions of a scene: ids (objects bare; events "#i obj.call@t"; "light:id", "camera:id", "world.post" …). */
export function sceneDiff(before: SceneDoc, after: SceneDoc): SceneDiff {
  const out: SceneDiff = { added: [], changed: [], removed: [], summary: "" };
  if (before === after) { out.summary = "Nothing changed."; return out; }
  diffById(objectsOf(before), objectsOf(after), (o) => o.id, (k) => k, out);
  diffEvents(eventsOf(before), eventsOf(after), out);
  const wa = worldOf(before), wb = worldOf(after);
  const la = sceneLights(before), lb = sceneLights(after);
  if (la.defaults !== lb.defaults || !same(la.lights, lb.lights)) diffById(la.lights, lb.lights, (l, i) => l.id ?? `#${i}`, (k) => `light:${k}`, out);
  if (!same(wa.camera, wb.camera)) out.changed.push("camera");
  diffById((wa.cameras as { id: string }[] | undefined) ?? [], (wb.cameras as { id: string }[] | undefined) ?? [], (c) => c.id, (k) => `camera:${k}`, out);
  for (const k of new Set([...Object.keys(wa), ...Object.keys(wb)])) {
    if (k === "lights" || k === "camera" || k === "cameras") continue;
    if (same(wa[k], wb[k])) continue;
    (wa[k] === undefined ? out.added : wb[k] === undefined ? out.removed : out.changed).push(`world.${k}`);
  }
  // P106: "editor" (guides, viewfinder) changes only the editor, but the agent should hear that it did.
  for (const k of ["name", "durationSec", "shots", "editor"] as const) if (!same(before[k], after[k])) (before[k] === undefined ? out.added : after[k] === undefined ? out.removed : out.changed).push(k);
  const rec = (d: SceneDoc, k: "files" | "assets" | "animations" | "library") => (isObj(d[k]) ? (d[k] as Record<string, unknown>) : {});
  const tagOf: Record<string, string> = { files: "file", assets: "asset", animations: "clip", library: "library" };
  for (const k of ["files", "assets", "animations"] as const) diffById(Object.entries(rec(before, k)), Object.entries(rec(after, k)), ([n]) => n, (n) => `${tagOf[k]}:${n}`, out);
  out.summary = diffSummary(out);
  return out;
}

/** "+3 (hero, elder, bench) · ~2 (world.post, light:sun) · −1 (#4 hero.wave@2)" — at most a few ids per group. */
export function diffSummary(d: Pick<SceneDiff, "added" | "changed" | "removed">): string {
  const g = (sign: string, list: string[]) => (list.length ? `${sign}${list.length} (${list.slice(0, 6).join(", ")}${list.length > 6 ? `, +${list.length - 6} more` : ""})` : "");
  return [g("+", d.added), g("~", d.changed), g("−", d.removed)].filter(Boolean).join(" · ") || "Nothing changed.";
}
