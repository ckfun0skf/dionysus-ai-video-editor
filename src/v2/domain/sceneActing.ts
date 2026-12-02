/**
 * Scene Phase 9 (#364): character acting. Pure: no DOM, no three.js, no clock, no randomness (seeded schedules only).
 *
 *   acting       `character.acting: true` (or { feet, ground, eyes, face, turn } to turn parts off) switches a character
 *                to the Phase 9 performance: feet planted on the ground and the terrain (the page's foot IK, the body
 *                following the terrain's height), small steps when it turns in place, eyes that lead the head on
 *                lookAt with small seeded eye movements and gaze blinks, and the expressive face (blended expressions,
 *                coarticulated lip sync). Off by default, so scenes made before render exactly as they did.
 *   moods        a mood picks a clip variant and an expression together: the walk (walkTired …), the idle, the talk
 *                gesture, a posture on top of any clip (a library walk too) and the face. Set with the `mood` call
 *                (or `character.mood` from 0 s), or per walk (`walkTo` { mood }), and by adverbs in block_action /
 *                film_shot text ("walks nervously to the door", "angrily says …").
 *   expressions  blended expressions (laugh, worried, tired, thinking …) mix the VRM presets (happy, angry, sad,
 *                surprised, relaxed, blink, visemes), so they work on VRM and on GLB morph targets too; the mannequin's
 *                face gets more channels from them (`faceChannels`).
 *   lip sync     `visemesFromSpeech`: syllables from vowel groups (digraphs and diphthongs), lips closing on m / b / p,
 *                rounding on w / oo, pauses at word gaps and punctuation; keys crossfade (`visemesBlendAt`).
 */
import type { HumanBone, SceneExpression, SceneViseme, SceneVisemeKey } from "./sceneCharacter";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ------------------------------------------------------------------------------------------------ acting flags

export interface SceneActing {
  /** Feet planted on the ground (foot IK: no floating or sinking; steps on slopes). Default true. */
  feet?: boolean;
  /** The body follows the terrain's height as it walks. Default true. */
  ground?: boolean;
  /** Eyes lead the head on lookAt, small seeded eye movements, a blink on big gaze shifts. Default true. */
  eyes?: boolean;
  /** The expressive face: blended expressions on the mannequin, coarticulated lip sync. Default true. */
  face?: boolean;
  /** Small steps when it turns in place (turnTo). Default true. */
  turn?: boolean;
}
export type SceneActingFlags = Required<SceneActing>;
export const ACTING_PARTS = ["feet", "ground", "eyes", "face", "turn"] as const;
const OFF: SceneActingFlags = { feet: false, ground: false, eyes: false, face: false, turn: false };
/** The acting parts in force for a character (`acting` true, an object of parts, or absent = all off). */
export function actingOf(c: { acting?: unknown } | undefined): SceneActingFlags {
  const a = c?.acting;
  if (a === true) return { feet: true, ground: true, eyes: true, face: true, turn: true };
  if (!isObj(a)) return OFF;
  const on = (k: keyof SceneActing) => a[k] !== false;
  return { feet: on("feet"), ground: on("ground"), eyes: on("eyes"), face: on("face"), turn: on("turn") };
}
/** Problems with `character.acting`. */
export function actingProblem(v: unknown): string | undefined {
  if (typeof v === "boolean") return undefined;
  if (!isObj(v)) return `must be true / false or { ${ACTING_PARTS.join(", ")} } (each true / false)`;
  for (const [k, x] of Object.entries(v)) {
    if (!(ACTING_PARTS as readonly string[]).includes(k)) return `has "${k}", which is not an acting part (${ACTING_PARTS.join(", ")})`;
    if (typeof x !== "boolean") return `has ${k} that is not true or false`;
  }
  return undefined;
}

// ------------------------------------------------------------------------------------------------ moods

export const SCENE_MOODS = ["neutral", "happy", "sad", "angry", "nervous", "tired", "sneaky", "hurried", "excited", "calm", "proud", "shy", "thoughtful", "surprised", "bored"] as const;
export type SceneMood = (typeof SCENE_MOODS)[number];
export interface ActingMoodSpec {
  walk: string; run: string; idle: string; talk: string; sit: string;
  /** Walk speed multiplier (for a walkTo with this mood and no speed). */
  speed: number;
  /** Expressions (plain and blended), 0–1. */
  face: Partial<Record<SceneExpression, number>>;
  /** Degrees added to bones over any clip (x, y, z), so a library walk carries the mood too. */
  posture: Partial<Record<HumanBone, [number, number, number]>>;
  description: string;
}
const M = (walk: string, idle: string, talk: string, speed: number, face: ActingMoodSpec["face"], posture: ActingMoodSpec["posture"], description: string, sit = "sit", run = "run"): ActingMoodSpec => ({ walk, run, idle, talk, sit, speed, face, posture, description });
export const MOOD_SPECS: Record<SceneMood, ActingMoodSpec> = {
  neutral: M("walk", "idle", "talk", 1, {}, {}, "No mood: the character's own clips and face."),
  happy: M("walkHappy", "idleHappy", "talkExcited", 1.1, { happy: 0.75 }, { chest: [-3, 0, 0], head: [-3, 0, 0] }, "Bouncy walk, light idle, a smile."),
  sad: M("walkTired", "idleSad", "talk", 0.8, { sad: 0.75 }, { spine: [5, 0, 0], neck: [6, 0, 0], head: [10, 0, 0] }, "Slow slumped walk, head down, a sad face.", "sitForward"),
  angry: M("walkHurried", "idleAngry", "talkAngry", 1.15, { angry: 0.8 }, { chest: [2, 0, 0], head: [5, 0, 0] }, "Quick hard walk, arms crossed, jabbing gestures, a scowl."),
  nervous: M("walkSneaky", "idleNervous", "talk", 0.95, { worried: 0.75 }, { neck: [4, 0, 0], head: [3, 0, 0] }, "Hunched tiptoe walk, fidgeting idle, a worried face."),
  tired: M("walkTired", "idleTired", "talk", 0.75, { tired: 0.85 }, { spine: [6, 0, 0], head: [7, 0, 0] }, "Dragging walk, slumped idle, heavy eyelids.", "sitRelaxed"),
  sneaky: M("walkSneaky", "idleNervous", "talk", 0.7, { smirk: 0.55 }, { spine: [6, 0, 0] }, "Crouched tiptoe walk, a sly smirk."),
  hurried: M("walkHurried", "idle", "talkExcited", 1.4, { worried: 0.35 }, { spine: [4, 0, 0] }, "Fast leaning walk, a tense face."),
  excited: M("walkHappy", "idleHappy", "talkExcited", 1.2, { happy: 1, surprised: 0.2 }, { chest: [-4, 0, 0], head: [-4, 0, 0] }, "Bouncy walk, big gestures, a beaming face."),
  calm: M("walk", "idle", "talk", 0.9, { relaxed: 0.6 }, {}, "Easy walk, a relaxed face."),
  proud: M("walkProud", "idleProud", "talk", 1, { smirk: 0.5, determined: 0.3 }, { chest: [-5, 0, 0], head: [-5, 0, 0] }, "Chest-out walk, hands on the hips, a confident look."),
  shy: M("walkSneaky", "idleNervous", "talk", 0.85, { shy: 0.85 }, { neck: [6, 0, 0], head: [9, 0, -4] }, "Small hesitant walk, head down, a shy smile and blush."),
  thoughtful: M("walk", "idle", "talk", 0.85, { thinking: 0.75 }, { head: [3, 0, -3] }, "Slow walk, a thinking face; pair with the think gesture."),
  surprised: M("walk", "idle", "talkExcited", 1, { surprised: 0.8 }, { chest: [-3, 0, 0] }, "A surprised face; pair with the surprise gesture."),
  bored: M("walkTired", "idleTired", "talk", 0.85, { tired: 0.4, relaxed: 0.3 }, { head: [4, 0, 5] }, "Shuffling walk, droopy idle, half-closed eyes."),
};
/** The mood a word names: an adverb ("nervously"), an adjective ("nervous") or a phrase ("in a hurry"). */
const MOOD_WORDS: Record<string, SceneMood> = {
  happily: "happy", cheerfully: "happy", gladly: "happy", joyfully: "happy", merrily: "happy", happy: "happy", cheerful: "happy",
  sadly: "sad", sorrowfully: "sad", gloomily: "sad", glumly: "sad", mournfully: "sad", sad: "sad",
  angrily: "angry", furiously: "angry", crossly: "angry", irritably: "angry", angry: "angry", furious: "angry",
  nervously: "nervous", anxiously: "nervous", uneasily: "nervous", worriedly: "nervous", nervous: "nervous", anxious: "nervous",
  tiredly: "tired", wearily: "tired", sleepily: "tired", tired: "tired", weary: "tired", exhausted: "tired",
  sneakily: "sneaky", stealthily: "sneaky", furtively: "sneaky", sneaky: "sneaky",
  hurriedly: "hurried", hastily: "hurried", quickly: "hurried", briskly: "hurried", "in a hurry": "hurried",
  excitedly: "excited", eagerly: "excited", enthusiastically: "excited", excited: "excited",
  calmly: "calm", gently: "calm", peacefully: "calm", calm: "calm",
  proudly: "proud", confidently: "proud", boldly: "proud", proud: "proud", confident: "proud",
  shyly: "shy", timidly: "shy", bashfully: "shy", shy: "shy",
  thoughtfully: "thoughtful", pensively: "thoughtful", thoughtful: "thoughtful",
  "in surprise": "surprised", "in shock": "surprised",
  lazily: "bored", listlessly: "bored", bored: "bored",
};
/** The adverbs block_action and film_shot understand, by mood. */
export const ACTING_ADVERBS: Readonly<Record<SceneMood, string[]>> = Object.fromEntries(SCENE_MOODS.map((m) => [m, Object.entries(MOOD_WORDS).filter(([w, x]) => x === m && (/ly$/.test(w) || w.includes(" "))).map(([w]) => w)])) as Record<SceneMood, string[]>;
const ADVERB_RE = new RegExp(`\\b(${Object.keys(MOOD_WORDS).filter((w) => /ly$/.test(w) || w.includes(" ")).sort((a, b) => b.length - a.length).map((w) => w.replace(/ /g, "\\s+")).join("|")})\\b`, "i");
/** A mood from a word ("nervously", "tired", "in a hurry"). */
export const moodOfWord = (w: string): SceneMood | undefined => (SCENE_MOODS as readonly string[]).includes(w.toLowerCase()) ? (w.toLowerCase() as SceneMood) : MOOD_WORDS[w.toLowerCase().replace(/\s+/g, " ")];
/** The acting adverb in a clause, and the clause without it ("walks nervously to the door" → nervous, "walks to the door"). */
export function adverbOf(text: string): { mood?: SceneMood; rest: string } {
  const m = ADVERB_RE.exec(text);
  if (!m) return { rest: text };
  return { mood: MOOD_WORDS[m[1].toLowerCase().replace(/\s+/g, " ")], rest: (text.slice(0, m.index) + text.slice(m.index + m[0].length)).replace(/\s{2,}/g, " ").replace(/\s+([,.!?])/g, "$1").trim() };
}
export const isMood = (v: unknown): v is SceneMood => typeof v === "string" && (SCENE_MOODS as readonly string[]).includes(v);
/** A walkTo / runTo's speed in m/s: its speed, else the default (1.3 walking, 3.6 running) times its mood's factor; at most 12. */
export function walkSpeedOf(args: Record<string, unknown> | undefined, run: boolean): number {
  const s = args?.speed;
  if (typeof s === "number" && Number.isFinite(s) && s > 0) return Math.min(12, s);
  return (run ? 3.6 : 1.3) * (isMood(args?.mood) ? MOOD_SPECS[args!.mood as SceneMood].speed : 1);
}
/** The sit clip for a sit pose (upright, relaxed, forward). */
export const SIT_POSES: Record<string, string> = { upright: "sit", relaxed: "sitRelaxed", forward: "sitForward" };

// ------------------------------------------------------------------------------------------------ expressions

/** The plain expressions (VRM presets) and visemes. */
export const BASE_EXPRESSIONS = ["happy", "angry", "sad", "surprised", "relaxed", "blink", "aa", "ih", "ou", "ee", "oh"] as const;
/** Blended expressions: each a mix of the presets (so VRM and GLB morphs show it) plus mannequin face channels. */
export const BLENDED_EXPRESSIONS = ["laugh", "worried", "tired", "thinking", "disgusted", "shy", "smirk", "determined"] as const;
export type BlendedExpression = (typeof BLENDED_EXPRESSIONS)[number];
type Base = (typeof BASE_EXPRESSIONS)[number];
export const EXPRESSION_MIX: Record<BlendedExpression, Partial<Record<Base, number>>> = {
  laugh: { happy: 1, aa: 0.45 },
  worried: { sad: 0.55, surprised: 0.25 },
  tired: { relaxed: 0.45, blink: 0.42, sad: 0.15 },
  thinking: { relaxed: 0.25, surprised: 0.08 },
  disgusted: { angry: 0.45, sad: 0.25, ih: 0.25 },
  shy: { happy: 0.45, relaxed: 0.35 },
  smirk: { happy: 0.35, relaxed: 0.2 },
  determined: { angry: 0.35, relaxed: 0.1 },
};
/** Blended expressions mixed into the presets (each preset the largest of its own value and the mixes'). */
export function mixExpressions(ex: Partial<Record<string, number>>): Partial<Record<Base, number>> {
  const out: Partial<Record<Base, number>> = {};
  for (const b of BASE_EXPRESSIONS) if ((ex[b] ?? 0) > 0) out[b] = ex[b];
  for (const name of BLENDED_EXPRESSIONS) {
    const w = ex[name] ?? 0;
    if (!(w > 0)) continue;
    for (const [b, x] of Object.entries(EXPRESSION_MIX[name]) as [Base, number][]) out[b] = Math.min(1, Math.max(out[b] ?? 0, x * w));
  }
  return out;
}

/** The mannequin's face channels (Phase 9 face). */
export interface FaceChannels {
  /** Brows up (+) / down (−), −1..1. */ browUp: number;
  /** Inner ends up (sad, worried +) or down and in (angry −), −1..1. */ browInner: number;
  /** One brow raised (thinking, smirk), −1..1 (+ = the left). */ browAsym: number;
  /** Lids closing, 0..1 (blink 1). */ lid: number;
  /** Happy eyes: lids pushed up into arcs, 0..1. */ squint: number;
  /** Eyes wide open, 0..1. */ wide: number;
  /** Jaw open, 0..1. */ open: number;
  /** Lips wide (+, ee) or round (−, ou), −1..1. */ wide2: number;
  /** Mouth corners up (+) or down (−), −1..1. */ smile: number;
  /** A one-sided smile, −1..1 (+ = the left corner up). */ smileAsym: number;
  /** Cheeks flushed, 0..1. */ blush: number;
}
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
/** Face channels from expressions (plain and blended, plus visemes), for the mannequin's expressive face. */
export function faceChannels(ex: Partial<Record<string, number>>): FaceChannels {
  const g = (k: string) => ex[k] ?? 0;
  const happy = g("happy"), angry = g("angry"), sad = g("sad"), sur = g("surprised"), rel = g("relaxed");
  const laugh = g("laugh"), worried = g("worried"), tired = g("tired"), think = g("thinking"), disg = g("disgusted"), shy = g("shy"), smirk = g("smirk"), det = g("determined");
  const vis = { aa: g("aa"), ih: g("ih"), ou: g("ou"), ee: g("ee"), oh: g("oh") };
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return {
    browUp: r(clamp(sur * 0.9 + worried * 0.3 + think * 0.15 + happy * 0.15 - angry * 0.55 - det * 0.45 - disg * 0.35 - tired * 0.25, -1, 1)),
    browInner: r(clamp(sad * 0.8 + worried * 0.9 + shy * 0.35 + tired * 0.2 - angry * 0.85 - det * 0.6 - disg * 0.5, -1, 1)),
    browAsym: r(clamp(think * 0.7 + smirk * 0.45 + disg * 0.2, -1, 1)),
    lid: r(clamp(g("blink") + tired * 0.45 + rel * 0.15 + det * 0.15 + disg * 0.2 - sur * 0.3, 0, 1)),
    squint: r(clamp(happy * 0.75 + laugh * 1 + shy * 0.35 - sur * 0.6, 0, 1)),
    wide: r(clamp(sur * 1 + worried * 0.25 - tired * 0.5, 0, 1)),
    open: r(clamp(vis.aa + vis.oh * 0.8 + vis.ou * 0.55 + vis.ih * 0.45 + vis.ee * 0.35 + sur * 0.5 + laugh * 0.55, 0, 1)),
    wide2: r(clamp(vis.ee * 0.8 + vis.ih * 0.5 + happy * 0.3 + laugh * 0.3 + disg * 0.3 - vis.ou * 0.9 - vis.oh * 0.5 - sur * 0.2, -1, 1)),
    smile: r(clamp(happy * 0.9 + laugh * 1 + shy * 0.5 + rel * 0.3 + smirk * 0.35 - sad * 0.9 - angry * 0.55 - worried * 0.5 - disg * 0.6 - tired * 0.25 - det * 0.15, -1, 1)),
    smileAsym: r(clamp(smirk * 0.8 + think * 0.25 + disg * 0.3, -1, 1)),
    blush: r(clamp(shy * 0.9 + laugh * 0.35 + happy * 0.15 + angry * 0.2, 0, 1)),
  };
}

// ------------------------------------------------------------------------------------------------ eyes

/** FNV-1a of a string, for seeded schedules. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** A seeded generator (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const dartCache = new Map<string, { at: number; yaw: number; pitch: number }[]>();
/**
 * Small eye movements (saccades) at `t` for an object id: the gaze jumps to a new small offset (yaw ±5°, pitch ±3°)
 * every 0.5–2.3 s (seeded by the id), each jump taking 45 ms. Returns [yaw, pitch] in degrees.
 */
export function eyeDartAt(id: string, t: number): [number, number] {
  let darts = dartCache.get(id);
  if (!darts) {
    const r = seeded(hash(`eyes:${id}`));
    darts = [{ at: 0, yaw: 0, pitch: 0 }];
    // Back to the centre about every third jump, so the gaze stays on its target.
    for (let at = 0.4 + r() * 1.2, n = 0; at < 600; at += 0.5 + r() * 1.8, n++) darts.push({ at, yaw: n % 3 === 2 ? 0 : (r() * 2 - 1) * 5, pitch: n % 3 === 2 ? 0 : (r() * 2 - 1) * 3 });
    if (dartCache.size > 256) dartCache.clear();
    dartCache.set(id, darts);
  }
  let lo = 0, hi = darts.length - 1, i = 0;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (darts[m].at <= t) { i = m; lo = m + 1; } else hi = m - 1; }
  const cur = darts[i], prev = darts[Math.max(0, i - 1)];
  const k = i === 0 ? 1 : Math.min(1, Math.max(0, (t - cur.at) / 0.045));
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return [r(prev.yaw + (cur.yaw - prev.yaw) * k), r(prev.pitch + (cur.pitch - prev.pitch) * k)];
}
/** A quick blink (0–1) `tau` seconds after a gaze shift starts (lasting 0.14 s). */
export const gazeBlink = (tau: number) => (tau < 0 || tau > 0.14 ? 0 : 1 - Math.abs(2 * (tau / 0.14) - 1));

// ------------------------------------------------------------------------------------------------ lip sync

type Unit = { v: SceneViseme | null; w: number; len: number };
const VOWEL: Record<string, SceneViseme> = { a: "aa", á: "aa", à: "aa", ä: "aa", e: "ee", é: "ee", è: "ee", ê: "ee", i: "ih", í: "ih", y: "ih", o: "oh", ó: "oh", ö: "oh", u: "ou", ú: "ou", ü: "ou" };
/** Vowel groups: digraphs and diphthongs (in English spelling) → one or two mouth shapes. */
const DIGRAPHS: [string, SceneViseme[]][] = [
  ["oo", ["ou"]], ["ee", ["ee"]], ["ea", ["ee"]], ["ie", ["ih"]], ["ai", ["aa", "ih"]], ["ay", ["ee", "ih"]], ["ei", ["ee", "ih"]],
  ["ou", ["aa", "ou"]], ["ow", ["aa", "ou"]], ["oi", ["oh", "ih"]], ["oy", ["oh", "ih"]], ["au", ["oh"]], ["aw", ["oh"]], ["oa", ["oh"]], ["ue", ["ou"]], ["ui", ["ou", "ih"]],
];
/** Consonants that shape the mouth: lips closed (m b p), lip to teeth (f v), rounded (w r sh ch j), spread (s z t d n l th). */
const CONSONANT: Record<string, Unit> = {
  m: { v: null, w: 0, len: 0.55 }, b: { v: null, w: 0, len: 0.5 }, p: { v: null, w: 0, len: 0.5 },
  f: { v: "ih", w: 0.22, len: 0.5 }, v: { v: "ih", w: 0.22, len: 0.45 },
  w: { v: "ou", w: 0.6, len: 0.45 }, r: { v: "ou", w: 0.35, len: 0.4 },
  s: { v: "ih", w: 0.3, len: 0.45 }, z: { v: "ih", w: 0.3, len: 0.4 }, t: { v: "ih", w: 0.28, len: 0.35 }, d: { v: "ih", w: 0.28, len: 0.35 },
  n: { v: "ih", w: 0.25, len: 0.4 }, l: { v: "ih", w: 0.3, len: 0.4 }, c: { v: "ih", w: 0.25, len: 0.35 }, k: { v: "aa", w: 0.25, len: 0.35 }, g: { v: "aa", w: 0.25, len: 0.35 },
  h: { v: "aa", w: 0.3, len: 0.3 }, j: { v: "ou", w: 0.4, len: 0.45 }, q: { v: "ou", w: 0.4, len: 0.4 }, x: { v: "ih", w: 0.3, len: 0.45 },
};
const CJK = /[぀-ヿ㐀-鿿가-힯]/;
/**
 * Visemes from text for the expressive face, spread over `dur` seconds by the length of each sound: vowels (longer
 * for digraphs), consonants (shorter), word gaps and punctuation pauses. Lips close on m / b / p (a key with weight 0),
 * round on w / oo / sh. CJK characters are one syllable each, alternating open shapes. Keys are [seconds, viseme, weight].
 */
export function visemesFromSpeech(text: string, dur: number): SceneVisemeKey[] {
  const units: Unit[] = [];
  const s = text.toLowerCase().replace(/sh|ch/g, "j").replace(/th/g, "t").replace(/ph/g, "f").replace(/ck/g, "k").replace(/qu/g, "w");
  const cycle: SceneViseme[] = ["aa", "oh", "ih", "ee", "ou"];
  let ci = 0;
  for (let i = 0; i < s.length;) {
    const two = s.slice(i, i + 2);
    const dg = DIGRAPHS.find(([d]) => d === two);
    if (dg) { dg[1].forEach((v, n) => units.push({ v, w: n ? 0.7 : 1, len: n ? 0.55 : 1.05 })); i += 2; continue; }
    const ch = s[i];
    if (VOWEL[ch]) { units.push({ v: VOWEL[ch], w: 1, len: 1 }); i++; continue; }
    if (CONSONANT[ch]) { const c = CONSONANT[ch]; units.push({ ...c }); i++; continue; }
    if (/[.!?;:。！？…]/.test(ch)) units.push({ v: null, w: 0, len: 1.6 });
    else if (/[,、]/.test(ch)) units.push({ v: null, w: 0, len: 1 });
    else if (/\s/.test(ch)) { if (units.length && units[units.length - 1].len !== 0.3) units.push({ v: null, w: 0, len: 0.3 }); }
    else if (CJK.test(ch)) { units.push({ v: cycle[ci++ % cycle.length], w: 0.9, len: 1 }); units.push({ v: null, w: 0.15, len: 0.25 }); }
    i++;
  }
  while (units.length && units[units.length - 1].v === null) units.pop();
  while (units.length && units[0].v === null) units.shift();
  if (!units.some((u) => u.v) || !(dur > 0)) return [];
  const total = units.reduce((a, u) => a + u.len, 0), step = dur / total;
  const out: SceneVisemeKey[] = [];
  let at = 0;
  for (const u of units) {
    const t = +((at + u.len / 2) * step).toFixed(3);
    out.push([t, u.v ?? "aa", u.v ? u.w : 0]);
    at += u.len;
  }
  return out;
}

/**
 * Viseme weights at `tau` seconds into a speak event from its keys, crossfading from key to key (smoothstep), so the
 * mouth moves through the shapes instead of popping between them; it opens over the 80 ms before the first key and
 * closes over the 120 ms after the last.
 */
export function visemesBlendAt(keys: readonly SceneVisemeKey[], tau: number): Partial<Record<SceneViseme, number>> {
  const out: Partial<Record<SceneViseme, number>> = {};
  if (!keys.length) return out;
  const first = keys[0], last = keys[keys.length - 1];
  const put = (v: SceneViseme, w: number) => { if (w > 1e-4) out[v] = Math.min(1, (out[v] ?? 0) + w); };
  if (tau <= first[0]) { const f = 1 - (first[0] - tau) / 0.08; if (f > 0) put(first[1], first[2] * f * f * (3 - 2 * f)); return out; }
  if (tau >= last[0]) { const f = 1 - (tau - last[0]) / 0.12; if (f > 0) put(last[1], last[2] * f * f * (3 - 2 * f)); return out; }
  let lo = 0, hi = keys.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (keys[m][0] <= tau) lo = m; else hi = m; }
  const a = keys[lo], b = keys[hi];
  const x = b[0] > a[0] ? (tau - a[0]) / (b[0] - a[0]) : 1, f = x * x * (3 - 2 * x);
  put(a[1], a[2] * (1 - f)); put(b[1], b[2] * f);
  return out;
}
