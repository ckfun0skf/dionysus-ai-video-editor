/**
 * Scene documents (`dionysus.scene/1`, P74, docs/v2/CLIP_PLUGIN_ARCHITECTURE.md Phase 2 step 2.1): a 3D world as JSON,
 * stored as the version blob of a `scene` asset (decision 2). Pure: no DOM, no three.js.
 *
 * - `validateScene(raw)` / `parseScene(text)`: errors and warnings with JSON paths, like the storyboard importer.
 * - `stateAt(doc, t)`: the state of every object and the camera at clip-local second `t`, computed from the document
 *   alone (no state carried between frames), so any seek in any order, preview and export give the same frame.
 *
 * Event model: events are stable-sorted by `at` (array order breaks ties). Each event sets or (with `dur`) tweens one
 * or more properties of one object. For one property the event that started last wins from its start; an earlier
 * tween still running is cut there and the new one starts from the value it had reached. Different properties never
 * conflict. `moveTo` and `position` are the same property; `lookAt` and `rotation` are the same property.
 * Custom functions are declarative (decision 4): typed params plus a `set` map and/or a `states` table that name base
 * properties; a call expands into those properties and tweens like a base call.
 *
 * GLB models (P75, step 2.2): an object with `model` names a file of the document's `files` map (data: URLs, like an
 * HTML clip package). Its animation is one more property: `animation` on the object (from 0 s), the base functions
 * `play` / `stop`, or `animation` in a custom function's row. The evaluator gives, per model object, the clips that
 * play at `t` with their local time (`(t - at) × speed + from`, unwrapped: the page loops or clamps it with the clip's
 * length) and weight (a cross-fade over `fade` seconds is computed from `t` too). Nothing is carried between frames.
 *
 * Script objects (P82): an object with `script: { file, params? }` is built by JavaScript in the document's `files`
 * (domain/sceneScriptCode.ts: `build(THREE, params, ctx)` returns a THREE.Object3D, an optional `update(obj, t, …)`
 * sets it from scene time alone). Its base properties (position, rotation, scale, visible, opacity) and events work as
 * for any object; the script runs only in the sandboxed scene page, and a script that fails draws the object's shape.
 */
import { checkParamValue, cleanParamDecls, validateParamDecls, type HtmlClipParam, type HtmlParamValue } from "./htmlClipPackage";
import { glbInfoOfDataUrl } from "./glb";
import { isAssetRefValue, sceneFileTable, validateSceneAssets } from "./sceneAssets";
import { scriptCodeOf, scriptParamsProblem, scriptProblems, type SceneScriptParams } from "./sceneScriptCode";
import {
  fogBase, getLookProp, lookValueProblem, postBase, postHas, SCENE_LOOK_CALLS, SCENE_LOOK_IDS, setLookProp, skyBase, SUN_DISTANCE, sunDirection,
  validateLightLook, validateMaterial, validateWorldLook,
  type SceneEnvironment, type SceneExport, type SceneFog, type SceneFogState, type SceneLightState, type SceneLookTarget, type SceneMaterial,
  type SceneMaterialType, type ScenePost, type ScenePostState, type SceneShadow, type SceneSky, type SceneSkyState,
  type SceneHalo, type SceneShadows,
} from "./sceneLook";
import { styledDoc, validateStyles, type SceneStyleName } from "./sceneStyle";
import { validateEditorPrefs, type SceneEditorPrefs } from "./sceneGuides";
import {
  autoRig, BUILTIN_CLIPS, blendYaw, blinkAt, expressionsProblem, floorPath, HUMAN_BONES, pathPoints, SCENE_CHARACTER_CALLS, SCENE_EXPRESSIONS,
  visemeKeysProblem, visemesAt, visemesFromText, walkProfile,
  type SceneAnimationEntry, type SceneCharacter, type SceneExpression, type SceneViseme, type SceneVisemeKey,
} from "./sceneCharacter";
import {
  actingOf, actingProblem, eyeDartAt, faceChannels, gazeBlink, isMood, mixExpressions, MOOD_SPECS, SCENE_MOODS, SIT_POSES, visemesBlendAt, visemesFromSpeech, walkSpeedOf,
  type FaceChannels, type SceneMood,
} from "./sceneActing";
import type { HumanBone } from "./sceneCharacter";
import { terrainAt, validateLibrary, validateWind, validateWorldObject, windOf, type SceneLibraryEntry, type SceneParticles, type SceneScatter, type SceneTerrain, type SceneWater, type SceneWind, type SceneWindState } from "./sceneWorld";
import { focalToFov, framePose, fStopToAperture, SCENE_CAMERA_RIGS, shake, SHOT_ANGLES, SHOT_HEIGHTS, SHOT_SIZES, splineAt, type SceneCameraDef, type SceneLens, type SceneShot, type SceneShotAngle, type SceneShotHeight, type SceneShotSize } from "./sceneCamera";

export const SCENE_FORMAT = "dionysus.scene/1" as const;
/** MIME type of a scene asset version's blob. */
export const SCENE_MIME = "application/vnd.dionysus.scene+json";
/** The reserved object id for the camera in events (`position` / `moveTo`, `lookAt`, `fov`). */
export const SCENE_CAMERA = "camera";

export type Vec3 = [number, number, number];
export type SceneShape = "box" | "sphere" | "cylinder" | "cone" | "torus" | "plane";
export const SCENE_SHAPES: readonly SceneShape[] = ["box", "sphere", "cylinder", "cone", "torus", "plane"];
export type SceneLightType = "ambient" | "hemisphere" | "directional" | "point";
export const SCENE_LIGHTS: readonly SceneLightType[] = ["ambient", "hemisphere", "directional", "point"];

/**
 * A light. P81b: an optional `id` names it (unique among objects and lights, not "camera") so the editor and agents can
 * refer to it. Scene Phase 1 (#350): a light with an id takes events (intensity, color, position / moveTo, lookAt);
 * `groundColor` (hemisphere), `lookAt` (where a directional light aims, default the origin) and `shadow` (directional
 * and point lights: true or { mapSize, bias, normalBias, radius, area }).
 */
export interface SceneLight { id?: string; type: SceneLightType; color?: string; intensity?: number; position?: Vec3; groundColor?: string; lookAt?: Vec3; shadow?: boolean | SceneShadow; /** Scene Phase 10 (#365): a lamp's glow in the air. */ halo?: boolean | SceneHalo }
/** The default camera's start. Scene Phase 3 (#352): `lens` (focal length, sensor, focus, f-stop) instead of fov. */
export interface SceneCamera { fov?: number; position?: Vec3; lookAt?: Vec3; lens?: SceneLens }
/** Scene Phase 1 (#350): fog, sky, environment, post and export are optional (domain/sceneLook.ts). */
export interface SceneWorld { background?: string; camera?: SceneCamera; /** Scene Phase 3: more cameras, each with an id. */ cameras?: SceneCameraDef[]; lights?: SceneLight[]; fog?: SceneFog; sky?: SceneSky; environment?: SceneEnvironment; post?: ScenePost; export?: SceneExport; /** Scene Phase 5 (#354): wind for swaying scatters and drifting particles. */ wind?: SceneWind;
  /** Scene Phase 10 (#365): a one-word style preset (domain/sceneStyle.ts) and the shadow filter. */ style?: SceneStyleName; shadows?: SceneShadows }

/** Base properties every object has (the evaluator's output per object). */
export interface SceneProps { position: Vec3; rotation: Vec3; scale: Vec3; visible: boolean; opacity: number; color: string }
export type ScenePropName = keyof SceneProps;
export const SCENE_PROPS: readonly ScenePropName[] = ["position", "rotation", "scale", "visible", "opacity", "color"];

/** How a model's animation clip repeats: `repeat` (default), `once` (holds the last pose) or `pingpong`. */
export type SceneLoop = "repeat" | "once" | "pingpong";
export const SCENE_LOOPS: readonly SceneLoop[] = ["repeat", "once", "pingpong"];
/** A GLB animation clip to play: by name (as in the file), with speed (≥ 0), loop mode and start offset (seconds). */
export interface SceneAnimation { clip: string; speed?: number; loop?: SceneLoop; from?: number }
/** One clip playing at `t` (per model object): its unwrapped local time in seconds and its blend weight (0–1). */
export interface SceneAnimState { clip: string; time: number; loop: SceneLoop; weight: number }

/**
 * A function row may also set `animation` (a clip name, "$param" or { clip, speed, loop, from }; it fades over the
 * event's `dur`) and `nodes` (model parts by node name → shown or hidden; switches at `at`).
 */
export type SceneRowKey = ScenePropName | "animation" | "nodes";
/** A declarative custom function: typed params; `set` maps properties to constants or "$param"; `states` picks a row by a param's value. */
export interface SceneFunction {
  params?: Record<string, HtmlClipParam>;
  set?: Partial<Record<SceneRowKey, unknown>>;
  states?: { param: string; table: Record<string, Partial<Record<SceneRowKey, unknown>>> };
  description?: string;
}

export interface SceneObject {
  id: string;
  /** Primitive shape (default box). `size`: box [w,h,d] or one number; sphere radius; cylinder/cone [radius, height]; torus [radius, tube]; plane [w,h]. */
  shape?: SceneShape;
  size?: number | number[];
  /**
   * A GLB model: the name of a file in the document's `files` (P75). With a number `size` the model is scaled so its
   * largest side is `size` units, centred on x/z and standing on y = 0; without, it keeps the file's units. A missing
   * or broken file draws the object's shape (a box by default) with a warning.
   */
  model?: string;
  /** The model's animation from 0 s: a clip name or { clip, speed, loop, from }. */
  animation?: string | SceneAnimation;
  /** Parts of the model shown (true) or hidden (false) from 0 s, by node name; unnamed parts keep the file's setting. */
  nodes?: Record<string, boolean>;
  /**
   * P82: a Script object: `file` names a JavaScript file in `files` (see domain/sceneScriptCode.ts) and `params` are
   * the values its build / update get. Not with `model`. A missing or failing script draws the object's shape.
   */
  script?: SceneScript;
  name?: string;
  color?: string;
  position?: Vec3;
  /** Degrees, XYZ order. */
  rotation?: Vec3;
  scale?: number | Vec3;
  visible?: boolean;
  opacity?: number;
  /**
   * Scene Phase 1 (#350): how it is shaded: "standard" (default for shapes), "toon", "unlit", "keep" (a model's or
   * script's own materials, their default), or { type, steps, roughness, metalness, emissive, emissiveIntensity,
   * outline, rim } (domain/sceneLook.ts). A Script object opts in by having one.
   */
  material?: SceneMaterialType | SceneMaterial;
  /** Scene Phase 10 (#365): this object's style preset instead of the scene's (world.style), or "none" to opt out. */
  style?: SceneStyleName | "none";
  /**
   * Scene Phase 2 (#351): a humanoid character — the built-in mannequin (no model), a VRM model or a humanoid GLB —
   * with walkTo / runTo, turnTo, lookAt (head and eyes), sit / stand, gesture, expression, speak, pickUp / drop and
   * play / stop (domain/sceneCharacter.ts).
   */
  character?: SceneCharacter;
  /**
   * Scene Phase 5 (#354): a world piece (one of these; domain/sceneWorld.ts) — ground from noise or a height grid with
   * painted layers, many copies of the object's model or shape over an area (swaying in the wind), a stream or pond,
   * or particles (dust, fireflies, rain, snow, embers). Its shape is drawn if the piece can't be.
   */
  terrain?: SceneTerrain;
  scatter?: SceneScatter;
  water?: SceneWater;
  particles?: SceneParticles;
  functions?: Record<string, SceneFunction>;
}

/** P82: a Script object's code file and param values. */
export interface SceneScript { file: string; params?: SceneScriptParams }

export const SCENE_EASES = ["linear", "in", "out", "inOut", "inCubic", "outCubic", "inOutCubic", "inQuad", "outQuad", "inOutQuad", "inOutSine", "outBack"] as const;
export type SceneEase = (typeof SCENE_EASES)[number];

export interface SceneEvent { at: number; obj: string; call: string; args?: Record<string, unknown>; dur?: number; ease?: SceneEase }

export interface SceneDoc {
  format: typeof SCENE_FORMAT;
  name?: string;
  /** Suggested clip length when the scene is added to the timeline (seconds). */
  durationSec?: number;
  world?: SceneWorld;
  objects: SceneObject[];
  events?: SceneEvent[];
  /** Embedded files by name (P75): GLB models as data: URLs, stored in the scene asset's version like an HTML clip package. */
  files?: Record<string, string>;
  /** Scene Phase 2 (#351): the animation library — clips from animation-only GLBs in `files`, retargeted onto characters. */
  animations?: Record<string, SceneAnimationEntry>;
  /** Scene Phase 3 (#352): the camera seen from each time on (cuts), by camera id ("camera" = the default). */
  shots?: SceneShot[];
  /** P106: how the scene editor shows the scene (framing guides, the Arrange viewfinder); never rendered (domain/sceneGuides.ts). */
  editor?: SceneEditorPrefs;
  /** Scene Phase 5 (#354): where each file came from (licence and credit), by file name. */
  library?: Record<string, SceneLibraryEntry>;
  /**
   * Scene Phase 6 (#361): files by reference — file name → asset id in the built-in CC0 set or the project library
   * (domain/sceneAssets.ts). Used like `files` names; loaded when the scene is drawn, never copied into the scene.
   */
  assets?: Record<string, string>;
}

export interface SceneIssue { level: "error" | "warning"; path: string; message: string }

/** The base functions every object has, with the property each writes. */
export const SCENE_BASE_FUNCTIONS: Record<string, { prop: SceneRowKey | "target" | "fov"; arg: string; description: string }> = {
  position: { prop: "position", arg: "value", description: "Move to [x, y, z] (a tween with dur)." },
  moveTo: { prop: "position", arg: "position", description: "Same as position; the argument is named position." },
  rotation: { prop: "rotation", arg: "value", description: "Rotate to [x, y, z] degrees." },
  lookAt: { prop: "rotation", arg: "target", description: "Turn to face an object id or a point [x, y, z] (evaluated where both are when the event ends)." },
  scale: { prop: "scale", arg: "value", description: "Scale to a number or [x, y, z]." },
  visible: { prop: "visible", arg: "value", description: "Show (true) or hide (false). Never tweens." },
  opacity: { prop: "opacity", arg: "value", description: "Opacity 0–1." },
  color: { prop: "color", arg: "value", description: "Material colour \"#rrggbb\" (shapes only; a model keeps its own materials)." },
  play: { prop: "animation", arg: "clip", description: "Models: play an animation clip by name; optional speed, loop (repeat/once/pingpong), from (s) and fade (s, else dur)." },
  stop: { prop: "animation", arg: "fade", description: "Models: stop the animation (back to the rest pose), fading over fade (s, else dur)." },
  nodes: { prop: "nodes", arg: "value", description: "Models: show or hide parts by node name, e.g. { \"Hat\": false }. Never tweens." },
};
/** Functions of the reserved `camera` object. */
export const SCENE_CAMERA_FUNCTIONS: Record<string, { prop: "position" | "target" | "fov"; arg: string }> = {
  position: { prop: "position", arg: "value" },
  moveTo: { prop: "position", arg: "position" },
  lookAt: { prop: "target", arg: "target" },
  fov: { prop: "fov", arg: "value" },
};

// ---------------------------------------------------------------- easing

const backC = 1.70158;
/** Named easings (0..1 → 0..1). */
export const SCENE_EASE: Record<SceneEase, (x: number) => number> = {
  linear: (x) => x,
  in: (x) => x * x * x,
  out: (x) => 1 - (1 - x) ** 3,
  inOut: (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
  inCubic: (x) => x * x * x,
  outCubic: (x) => 1 - (1 - x) ** 3,
  inOutCubic: (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
  inQuad: (x) => x * x,
  outQuad: (x) => 1 - (1 - x) * (1 - x),
  inOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2),
  inOutSine: (x) => -(Math.cos(Math.PI * x) - 1) / 2,
  outBack: (x) => 1 + (backC + 1) * (x - 1) ** 3 + backC * (x - 1) ** 2,
};

// ---------------------------------------------------------------- small checks

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(num);
const HEX_RE = /^#[0-9a-f]{6}$/i;
export const isSceneColor = (v: unknown): v is string => typeof v === "string" && HEX_RE.test(v);
const ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** Problem with a value for a base property, or undefined when it fits. */
function propProblem(prop: ScenePropName, v: unknown): string | undefined {
  switch (prop) {
    case "position": case "rotation": return isVec3(v) ? undefined : "must be [x, y, z] numbers";
    case "scale": return (num(v) && v > 0) || (isVec3(v) && v.every((x) => x > 0)) ? undefined : "must be a number or [x, y, z] above 0";
    case "visible": return typeof v === "boolean" ? undefined : "must be true or false";
    case "opacity": return num(v) && v >= 0 && v <= 1 ? undefined : "must be a number from 0 to 1";
    case "color": return isSceneColor(v) ? undefined : "must be a colour like \"#ffcc00\"";
  }
}

/** A clip name or { clip, speed, loop, from } as a normalised animation, or a problem. */
function animOf(v: unknown): { anim?: Required<SceneAnimation>; problem?: string } {
  const spec = typeof v === "string" ? { clip: v } : v;
  if (!isObj(spec) || typeof spec.clip !== "string" || !spec.clip) return { problem: "must be a clip name or { \"clip\": name, \"speed\", \"loop\", \"from\" }" };
  if (spec.speed !== undefined && !(num(spec.speed) && spec.speed >= 0)) return { problem: "has a speed that is not a number ≥ 0" };
  if (spec.loop !== undefined && !(SCENE_LOOPS as readonly string[]).includes(String(spec.loop))) return { problem: `has a loop that is not one of ${SCENE_LOOPS.join(", ")}` };
  if (spec.from !== undefined && !(num(spec.from) && spec.from >= 0)) return { problem: "has a from that is not a number of seconds ≥ 0" };
  return { anim: { clip: spec.clip, speed: num(spec.speed) ? spec.speed : 1, loop: (spec.loop as SceneLoop | undefined) ?? "repeat", from: num(spec.from) ? spec.from : 0 } };
}
const nodesProblem = (v: unknown): string | undefined =>
  isObj(v) && Object.keys(v).length > 0 && Object.values(v).every((x) => typeof x === "boolean") ? undefined : "must be an object of node name → true or false";
const rowProblem = (k: SceneRowKey, v: unknown): string | undefined => (k === "animation" ? animOf(v).problem : k === "nodes" ? nodesProblem(v) : propProblem(k, v));
const ROW_KEYS: readonly string[] = [...SCENE_PROPS, "animation", "nodes"];
const MODEL_KEYS: readonly string[] = ["animation", "nodes"];
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9 _.()-]{0,127}$/;

/** Animation clip names of a model object's GLB (undefined when the file is missing or not a readable GLB). */
export function modelAnimations(doc: Pick<SceneDoc, "files">, model: string | undefined): string[] | undefined {
  const url = model && isObj(doc.files) ? doc.files[model] : undefined;
  return typeof url === "string" ? glbInfoOfDataUrl(url)?.animations.map((a) => a.name) : undefined;
}
/** Node names of a model object's GLB (undefined when unknown). */
export function modelNodes(doc: Pick<SceneDoc, "files">, model: string | undefined): string[] | undefined {
  const url = model && isObj(doc.files) ? doc.files[model] : undefined;
  return typeof url === "string" ? glbInfoOfDataUrl(url)?.nodeNames : undefined;
}
/** Warn when a model's GLB is readable and has no node of a name. */
function nodeWarnings(doc: SceneDoc, model: string, v: unknown, path: string, warn: (path: string, m: string) => void) {
  const names = modelNodes(doc, model);
  if (names && isObj(v)) for (const k of Object.keys(v)) if (!names.includes(k)) warn(`${path}.${k}`, `"${model}" has no node "${k}".`);
}

const sizeOk = (shape: SceneShape, v: unknown): boolean => {
  if (num(v)) return v > 0;
  if (!Array.isArray(v) || !v.every((x) => num(x) && x > 0)) return false;
  const n = shape === "box" ? 3 : shape === "sphere" ? 1 : 2;
  return v.length === n || (shape === "box" && v.length === 1);
};

// ---------------------------------------------------------------- validation

/**
 * Validate a parsed scene document. Errors make the document unusable in that place (the evaluator skips the bad
 * event or field); warnings are allowed (overlapping tweens of one property, models not drawn yet, …).
 */
export function validateScene(raw: unknown): SceneIssue[] {
  const out: SceneIssue[] = [];
  const err = (path: string, message: string) => out.push({ level: "error", path, message });
  const warn = (path: string, message: string) => out.push({ level: "warning", path, message });
  if (!isObj(raw)) { err("", "A scene must be a JSON object."); return out; }
  if (raw.format !== SCENE_FORMAT) err("format", `"format" must be "${SCENE_FORMAT}".`);
  if (raw.name !== undefined && typeof raw.name !== "string") err("name", "\"name\" must be a string.");
  if (raw.durationSec !== undefined && !(num(raw.durationSec) && raw.durationSec > 0)) err("durationSec", "\"durationSec\" must be a number above 0.");
  // Scene Phase 6 (#361): asset refs count as files for the checks below (a marker, never a data: URL).
  const files: Record<string, unknown> = sceneFileTable({ files: isObj(raw.files) ? raw.files as Record<string, string> : undefined, assets: isObj(raw.assets) ? raw.assets as Record<string, string> : undefined });
  validateSceneAssets(raw.assets, isObj(raw.files) ? raw.files : {}, err, warn);
  if (raw.files !== undefined) {
    if (!isObj(raw.files)) err("files", "\"files\" must be an object of file name → data: URL.");
    else for (const [n, d] of Object.entries(raw.files)) {
      if (!FILE_RE.test(n)) err(`files.${n}`, "File names use letters, digits, spaces, \"_\", \"-\", \".\" and brackets.");
      if (typeof d !== "string" || !/^data:[^,]*,/.test(d)) err(`files.${n}`, "must be a data: URL.");
    }
  }
  // world
  const lightIds = new Map<string, number>();
  if (raw.world !== undefined) {
    const w = raw.world;
    if (!isObj(w)) err("world", "\"world\" must be an object.");
    else {
      if (w.background !== undefined && !isSceneColor(w.background)) err("world.background", "must be a colour like \"#101018\".");
      if (w.camera !== undefined) {
        const c = w.camera;
        if (!isObj(c)) err("world.camera", "must be an object.");
        else {
          if (c.fov !== undefined && !(num(c.fov) && c.fov > 1 && c.fov < 179)) err("world.camera.fov", "must be a number of degrees between 1 and 179.");
          for (const k of ["position", "lookAt"] as const) if (c[k] !== undefined && !isVec3(c[k])) err(`world.camera.${k}`, "must be [x, y, z] numbers.");
          if (c.lens !== undefined) validateLens(c.lens, "world.camera.lens", raw as unknown as SceneDoc, err);
        }
      }
      if (w.cameras !== undefined) validateCameras(raw as unknown as SceneDoc, err);
      if (w.lights !== undefined) {
        if (!Array.isArray(w.lights)) err("world.lights", "must be a list.");
        else w.lights.forEach((l, i) => {
          const p = `world.lights[${i}]`;
          if (!isObj(l)) { err(p, "must be an object."); return; }
          if (!(SCENE_LIGHTS as readonly string[]).includes(String(l.type))) err(`${p}.type`, `must be one of ${SCENE_LIGHTS.map((x) => `"${x}"`).join(", ")}.`);
          if (l.color !== undefined && !isSceneColor(l.color)) err(`${p}.color`, "must be a colour like \"#ffffff\".");
          if (l.intensity !== undefined && !(num(l.intensity) && l.intensity >= 0)) err(`${p}.intensity`, "must be a number ≥ 0.");
          if (l.position !== undefined && !isVec3(l.position)) err(`${p}.position`, "must be [x, y, z] numbers.");
          validateLightLook(l, p, err, warn);
          if (l.id !== undefined) {
            if (typeof l.id !== "string" || !ID_RE.test(l.id)) err(`${p}.id`, "must start with a letter and use letters, digits, \"_\" or \"-\".");
            else if (l.id === SCENE_CAMERA) err(`${p}.id`, `"${SCENE_CAMERA}" is reserved for the camera.`);
            else if (lightIds.has(l.id)) err(`${p}.id`, `"${l.id}" is used twice.`);
            else lightIds.set(l.id, i);
          }
        });
      }
      validateWind(w, err);
      validateWorldLook(w, files, Array.isArray(w.lights) ? w.lights.filter(isObj) : [], err, warn);
    }
  }
  // objects
  const objects = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(raw.objects)) err("objects", "\"objects\" must be a list.");
  else raw.objects.forEach((o, i) => {
    const p = `objects[${i}]`;
    if (!isObj(o)) { err(p, "must be an object."); return; }
    const id = o.id;
    if (typeof id !== "string" || !ID_RE.test(id)) err(`${p}.id`, "needs an \"id\" that starts with a letter and uses letters, digits, \"_\" or \"-\".");
    else if (id === SCENE_CAMERA) err(`${p}.id`, `"${SCENE_CAMERA}" is reserved for the camera.`);
    else if (objects.has(id)) err(`${p}.id`, `"${id}" is used twice.`);
    else {
      // An object with a light's id is an error, but it is still an object (its events are checked as usual).
      if (lightIds.has(id)) err(`${p}.id`, `"${id}" is the id of a light (world.lights[${lightIds.get(id)}]).`);
      objects.set(id, o);
    }
    const shape = (o.shape ?? "box") as SceneShape;
    if (!SCENE_SHAPES.includes(shape)) err(`${p}.shape`, `must be one of ${SCENE_SHAPES.map((x) => `"${x}"`).join(", ")}.`);
    else if (o.size !== undefined && !sizeOk(shape, o.size)) err(`${p}.size`, `has the wrong form for a ${shape}.`);
    const fallback = SCENE_SHAPES.includes(shape) ? shape : "box";
    if (o.model !== undefined) {
      if (typeof o.model !== "string" || !o.model) err(`${p}.model`, "must be a file name.");
      else if (typeof files[o.model] !== "string") warn(`${p}.model`, `"${o.model}" is not in "files"; the object is drawn as a ${fallback}.`);
      else if (!/\.(glb|gltf)$/i.test(o.model) && !(/\.vrm$/i.test(o.model) && isObj(o.character))) warn(`${p}.model`, `"${o.model}" is not a .glb or .gltf file (or a .vrm character); it may not load (then a ${fallback} is drawn).`);
      else if (/\.(glb|vrm)$/i.test(o.model) && !isAssetRefValue(files[o.model]) && !glbInfoOfDataUrl(files[o.model] as string)) warn(`${p}.model`, `"${o.model}" is not a readable GLB; the object is drawn as a ${fallback}.`);
    }
    if (o.animation !== undefined) {
      const a = animOf(o.animation);
      if (a.problem) err(`${p}.animation`, `${a.problem}.`);
      else if (typeof o.model !== "string") err(`${p}.animation`, "only a model object (with \"model\") has animations.");
      else clipWarning(raw as unknown as SceneDoc, o.model, a.anim!.clip, `${p}.animation`, warn);
    }
    if (o.nodes !== undefined) {
      const why = nodesProblem(o.nodes);
      if (why) err(`${p}.nodes`, `${why}.`);
      else if (typeof o.model !== "string") err(`${p}.nodes`, "only a model object (with \"model\") has nodes.");
      else nodeWarnings(raw as unknown as SceneDoc, o.model, o.nodes, `${p}.nodes`, warn);
    }
    if (o.script !== undefined) {
      const sc = o.script;
      if (!isObj(sc) || typeof sc.file !== "string" || !sc.file) err(`${p}.script`, "must be { \"file\": \"<name>.js\", \"params\"?: { name: value } }.");
      else {
        if (o.model !== undefined) err(`${p}.script`, "An object has a model or a script, not both.");
        const data = files[sc.file];
        if (typeof data !== "string") warn(`${p}.script.file`, `"${sc.file}" is not in "files"; the object is drawn as a ${fallback}.`);
        else if (isAssetRefValue(data)) err(`${p}.script.file`, `"${sc.file}" is an asset ref; a script must be an embedded file.`);
        else {
          const code = scriptCodeOf(data);
          if (code === undefined) err(`${p}.script.file`, `"${sc.file}" can't be read as text (a data: URL of UTF-8 JavaScript).`);
          else for (const m of scriptProblems(code)) err(`${p}.script.file`, m);
        }
        if (sc.params !== undefined) { const why = scriptParamsProblem(sc.params); if (why) err(`${p}.script.params`, `${why}.`); }
        for (const k of Object.keys(sc)) if (k !== "file" && k !== "params") err(`${p}.script.${k}`, "is not a script field (file, params).");
      }
    }
    if (o.name !== undefined && typeof o.name !== "string") err(`${p}.name`, "must be a string.");
    if (o.material !== undefined) validateMaterial(o.material, `${p}.material`, err);
    if (o.character !== undefined) validateCharacter(raw as unknown as SceneDoc, o, p, err, warn);
    validateWorldObject(o, p, files, err, warn);
    if (typeof id === "string" && SCENE_LOOK_IDS.includes(id) && isObj(raw.world) && raw.world[id] !== undefined)
      warn(`${p}.id`, `An object is called "${id}", so events on "${id}" change the object, not world.${id}; rename the object to animate world.${id}.`);
    for (const prop of SCENE_PROPS) if (o[prop] !== undefined) { const why = propProblem(prop, o[prop]); if (why) err(`${p}.${prop}`, `${why}.`); }
    if (o.functions !== undefined) {
      if (!isObj(o.functions)) err(`${p}.functions`, "must be an object of function name → { params, set, states }.");
      else for (const [fn, f] of Object.entries(o.functions)) validateFunction(f, fn, `${p}.functions.${fn}`, err, typeof o.model === "string" ? o.model : undefined, raw as unknown as SceneDoc, warn);
    }
  });
  validateAnimations(raw as unknown as SceneDoc, files, err, warn);
  validateLibrary(raw.library, files, err, warn);
  validateStyles(raw, err, warn);
  validateEditorPrefs(raw.editor, err, warn);
  if (raw.shots !== undefined) validateShots(raw as unknown as SceneDoc, err, warn);
  // events
  if (raw.events !== undefined) {
    if (!Array.isArray(raw.events)) err("events", "\"events\" must be a list.");
    else {
      raw.events.forEach((e, i) => validateEvent(e, `events[${i}]`, objects, err, raw as unknown as SceneDoc, warn));
      overlapWarnings(raw as unknown as SceneDoc, warn);
    }
  }
  return out;
}

/** Warn when a model's GLB is readable and has no clip of that name. */
function clipWarning(doc: SceneDoc, model: string, clip: string, path: string, warn: (path: string, m: string) => void) {
  const names = modelAnimations(doc, model);
  if (names && !names.includes(clip)) warn(path, names.length ? `"${model}" has no animation "${clip}" (it has ${names.map((n) => `"${n}"`).join(", ")}).` : `"${model}" has no animations.`);
}

function validateFunction(f: unknown, name: string, p: string, err: (path: string, m: string) => void, model?: string, doc?: SceneDoc, warn?: (path: string, m: string) => void) {
  if (!ID_RE.test(name)) err(p, `Function name "${name}" must start with a letter and use letters, digits, "_" or "-".`);
  if (SCENE_BASE_FUNCTIONS[name]) err(p, `"${name}" is a base function; pick another name.`);
  if (!isObj(f)) { err(p, "must be an object { params, set, states }."); return; }
  const params = f.params === undefined ? {} : f.params;
  if (f.params !== undefined) for (const i of validateParamDecls(f.params)) err(`${p}.params`, i.message);
  const decls = cleanParamDecls(params);
  const checkRow = (row: unknown, rp: string) => {
    if (!isObj(row)) { err(rp, "must be an object of property → value."); return; }
    for (const [k, v] of Object.entries(row)) {
      if (!ROW_KEYS.includes(k)) { err(`${rp}.${k}`, `is not a property (${ROW_KEYS.join(", ")}).`); continue; }
      if (MODEL_KEYS.includes(k) && !model) { err(`${rp}.${k}`, `only a model object (with "model") has ${k === "nodes" ? "nodes" : "animations"}.`); continue; }
      if (k === "nodes" && typeof v === "string") { err(`${rp}.${k}`, "must be an object of node name → true or false (not a param)."); continue; }
      if (typeof v === "string" && v.startsWith("$")) { if (!decls[v.slice(1)]) err(`${rp}.${k}`, `names an undeclared param "${v.slice(1)}".`); continue; }
      const why = rowProblem(k as SceneRowKey, v); if (why) { err(`${rp}.${k}`, `${why}.`); continue; }
      if (k === "animation" && model && doc && warn) clipWarning(doc, model, animOf(v).anim!.clip, `${rp}.${k}`, warn);
      if (k === "nodes" && model && doc && warn) nodeWarnings(doc, model, v, `${rp}.${k}`, warn);
    }
  };
  if (f.set !== undefined) checkRow(f.set, `${p}.set`);
  if (f.states !== undefined) {
    const s = f.states;
    if (!isObj(s) || typeof s.param !== "string" || !isObj(s.table)) err(`${p}.states`, "must be { \"param\": \"<param>\", \"table\": { \"<value>\": { property: value } } }.");
    else {
      const d = decls[s.param];
      if (!d) err(`${p}.states.param`, `names an undeclared param "${s.param}".`);
      else if (d.type !== "select") err(`${p}.states.param`, `"${s.param}" must be a select param.`);
      for (const [k, row] of Object.entries(s.table)) {
        if (d?.type === "select" && !d.options?.includes(k)) err(`${p}.states.table.${k}`, `"${k}" is not an option of "${s.param}".`);
        checkRow(row, `${p}.states.table.${k}`);
      }
    }
  }
  if (f.set === undefined && f.states === undefined) err(p, "needs \"set\" or \"states\" (what the function changes).");
  if (f.description !== undefined && typeof f.description !== "string") err(`${p}.description`, "must be a string.");
}

function validateEvent(e: unknown, p: string, objects: Map<string, Record<string, unknown>>, err: (path: string, m: string) => void, doc: SceneDoc, warn: (path: string, m: string) => void) {
  if (!isObj(e)) { err(p, "must be an object { at, obj, call, args, dur, ease }."); return; }
  if (!num(e.at) || e.at < 0) err(`${p}.at`, "must be a number of seconds ≥ 0.");
  if (e.dur !== undefined && !(num(e.dur) && e.dur >= 0)) err(`${p}.dur`, "must be a number of seconds ≥ 0.");
  if (e.ease !== undefined && !(SCENE_EASES as readonly string[]).includes(String(e.ease))) err(`${p}.ease`, `must be one of ${SCENE_EASES.join(", ")}.`);
  if (e.args !== undefined && !isObj(e.args)) { err(`${p}.args`, "must be an object."); return; }
  const args = (e.args ?? {}) as Record<string, unknown>;
  if (typeof e.obj !== "string") { err(`${p}.obj`, "must be an object id."); return; }
  if (typeof e.call !== "string") { err(`${p}.call`, "must be a function name."); return; }
  if (e.obj === SCENE_CAMERA || cameraKeyOf(doc, e.obj)) {
    const f = SCENE_CAMERA_FUNCTIONS[e.call];
    // Scene Phase 3: rigs, lens and focus calls.
    if (!f && SCENE_CAMERA_RIGS[e.call]) { validateRig(doc, e as unknown as SceneEvent, args, p, objects, err, warn); return; }
    if (!f) { err(`${p}.call`, `The camera${e.obj === SCENE_CAMERA ? "" : ` "${e.obj}"`} has no function "${e.call}" (${[...Object.keys(SCENE_CAMERA_FUNCTIONS), ...Object.keys(SCENE_CAMERA_RIGS)].join(", ")}).`); return; }
    const v = args[f.arg] ?? (f.arg === "position" ? args.value : undefined);
    if (f.prop === "fov") { if (!(num(v) && v > 1 && v < 179)) err(`${p}.args.${f.arg}`, "must be degrees between 1 and 179."); }
    else if (f.prop === "target") { if (!isVec3(v) && !(typeof v === "string" && objects.has(v))) err(`${p}.args.target`, "must be an object id or [x, y, z]."); }
    else if (!isVec3(v)) err(`${p}.args.${f.arg}`, "must be [x, y, z] numbers.");
    return;
  }
  const o = objects.get(e.obj);
  if (!o) {
    const look = lookTargetOf(doc, e.obj);
    if (look) { validateLookEvent(doc, e as unknown as SceneEvent, look.kind, args, p, objects, err, warn); return; }
    err(`${p}.obj`, `There is no object "${e.obj}".`);
    return;
  }
  if (isObj(o.character) && isCharacterCall(e.call)) { validateCharacterEvent(doc, e as unknown as SceneEvent, args, p, objects, err); return; }
  const base = SCENE_BASE_FUNCTIONS[e.call];
  if (base) {
    const v = args[base.arg] ?? (base.arg === "position" ? args.value : undefined);
    if (e.call === "lookAt") { if (!isVec3(v) && !(typeof v === "string" && objects.has(v) && v !== e.obj)) err(`${p}.args.target`, "must be another object id or [x, y, z]."); }
    else if (base.prop === "nodes") {
      if (typeof o.model !== "string") { err(`${p}.call`, `"${e.obj}" has no model, so it has no nodes.`); return; }
      const why = nodesProblem(v); if (why) err(`${p}.args.value`, `${why}.`); else nodeWarnings(doc, o.model, v, `${p}.args.value`, warn);
    }
    else if (base.prop === "animation") {
      if (typeof o.model !== "string") { err(`${p}.call`, `"${e.obj}" has no model, so it can't ${e.call} an animation.`); return; }
      if (args.fade !== undefined && !(num(args.fade) && args.fade >= 0)) err(`${p}.args.fade`, "must be a number of seconds ≥ 0.");
      if (e.call === "play") {
        const a = animOf({ clip: args.clip, speed: args.speed, loop: args.loop, from: args.from });
        if (a.problem) err(`${p}.args`, `${a.problem}.`);
        else clipWarning(doc, o.model, a.anim!.clip, `${p}.args.clip`, warn);
      }
    }
    else { const why = propProblem(base.prop as ScenePropName, v); if (why) err(`${p}.args.${base.arg}`, `${why}.`); }
    return;
  }
  const fns = isObj(o.functions) ? o.functions : {};
  const f = fns[e.call];
  if (!isObj(f)) { err(`${p}.call`, `"${e.obj}" has no function "${e.call}" (base: ${Object.keys(SCENE_BASE_FUNCTIONS).join(", ")}${Object.keys(fns).length ? `; declared: ${Object.keys(fns).join(", ")}` : ""}).`); return; }
  const decls = cleanParamDecls(f.params ?? {});
  for (const [k, v] of Object.entries(args)) {
    const d = decls[k];
    if (!d) { err(`${p}.args.${k}`, `"${e.call}" has no param "${k}".`); continue; }
    const c = checkParamValue(d, v);
    if (c.value === undefined || c.clamped) err(`${p}.args.${k}`, c.problem ?? "has the wrong type.");
  }
}

/** Scene Phase 2 (#351): an object's `character`. */
function validateCharacter(doc: SceneDoc, o: Record<string, unknown>, p: string, err: (path: string, m: string) => void, warn: (path: string, m: string) => void) {
  const c = o.character, cp = `${p}.character`;
  if (!isObj(c)) { err(cp, "must be { rig?, body?, idle?, walk?, run?, blink?, expressions?, acting?, mood? }."); return; }
  const known = ["rig", "body", "idle", "walk", "run", "blink", "expressions", "acting", "mood"];
  for (const k of Object.keys(c)) if (!known.includes(k)) err(`${cp}.${k}`, `is not a character field (${known.join(", ")}).`);
  if (o.script !== undefined) err(cp, "A Script object can't be a character (use the mannequin, a .vrm or a humanoid .glb).");
  if (c.rig !== undefined && c.rig !== "auto") {
    if (!isObj(c.rig)) err(`${cp}.rig`, "must be \"auto\" or { humanoid bone: node name }.");
    else for (const [b, n] of Object.entries(c.rig)) {
      if (!(HUMAN_BONES as readonly string[]).includes(b)) err(`${cp}.rig.${b}`, `is not a humanoid bone (${HUMAN_BONES.join(", ")}).`);
      else if (typeof n !== "string" || !n) err(`${cp}.rig.${b}`, "must be a node name.");
    }
  }
  if (c.body !== undefined) {
    if (!isObj(c.body)) err(`${cp}.body`, "must be { height, skin, cloth, pants, hair, shoes }.");
    else for (const [k, v] of Object.entries(c.body)) {
      if (k === "height") { if (!(num(v) && v >= 0.3 && v <= 4)) err(`${cp}.body.height`, "must be a number of units from 0.3 to 4."); }
      else if (["skin", "cloth", "pants", "hair", "shoes"].includes(k)) { if (!isSceneColor(v)) err(`${cp}.body.${k}`, "must be a colour like \"#ffcc00\"."); }
      else err(`${cp}.body.${k}`, "is not a body field (height, skin, cloth, pants, hair, shoes).");
    }
    if (typeof o.model === "string") warn(`${cp}.body`, "A model character keeps the model's look; body applies to the mannequin only.");
  }
  for (const k of ["idle", "walk", "run"] as const) {
    if (c[k] === undefined) continue;
    if (typeof c[k] !== "string" || !c[k]) err(`${cp}.${k}`, "must be a clip name.");
    else if (!sceneClipInfo(doc, c[k] as string).known) warn(`${cp}.${k}`, `"${c[k]}" is not a built-in clip (${Object.keys(BUILTIN_CLIPS).join(", ")}) or in "animations".`);
  }
  if (c.blink !== undefined && typeof c.blink !== "boolean") err(`${cp}.blink`, "must be true or false.");
  if (c.expressions !== undefined) { const why = expressionsProblem(c.expressions); if (why) err(`${cp}.expressions`, `${why}.`); }
  // Scene Phase 9 (#364): acting and the starting mood.
  if (c.acting !== undefined) { const why = actingProblem(c.acting); if (why) err(`${cp}.acting`, `${why}.`); }
  if (c.mood !== undefined && !isMood(c.mood)) err(`${cp}.mood`, `must be one of ${SCENE_MOODS.join(", ")}.`);
  // A humanoid GLB needs the required bones (VRM models carry their own humanoid).
  const files = isObj(doc.files) ? doc.files : {};
  if (typeof o.model === "string" && /\.glb$/i.test(o.model) && typeof files[o.model] === "string") {
    const names = glbInfoOfDataUrl(files[o.model] as string)?.nodeNames;
    if (names) {
      const rig: Record<string, string | undefined> = isObj(c.rig) ? c.rig as Record<string, string> : autoRig(names).rig;
      const missing = ["hips", "spine", "head", "leftUpperArm", "leftLowerArm", "rightUpperArm", "rightLowerArm", "leftUpperLeg", "leftLowerLeg", "rightUpperLeg", "rightLowerLeg"].filter((b) => !rig[b] || !names.includes(rig[b]!));
      if (missing.length) warn(`${cp}.rig`, `"${o.model}" has no ${missing.join(", ")} bone${missing.length > 1 ? "s" : ""} the rig can find; those parts won't move (map them in "rig").`);
    }
  }
}

/** Scene Phase 2: the animation library (`animations`). */
function validateAnimations(doc: SceneDoc, files: Record<string, unknown>, err: (path: string, m: string) => void, warn: (path: string, m: string) => void) {
  const a = (doc as unknown as Record<string, unknown>).animations;
  if (a === undefined) return;
  if (!isObj(a)) { err("animations", "\"animations\" must be an object of clip name → { file, clip?, rig?, stride?, length?, loop?, mask? }."); return; }
  for (const [name, x] of Object.entries(a)) {
    const p = `animations.${name}`;
    if (!ID_RE.test(name)) err(p, "Clip names start with a letter and use letters, digits, \"_\" or \"-\".");
    if (BUILTIN_CLIPS[name]) warn(p, `"${name}" is also a built-in clip; this library clip is used instead.`);
    if (!isObj(x) || typeof x.file !== "string" || !x.file) { err(p, "must be { \"file\": \"<name>.glb\", clip?, rig?, stride?, length?, loop?, mask? }."); continue; }
    const known = ["file", "clip", "rig", "stride", "length", "loop", "mask"];
    for (const k of Object.keys(x)) if (!known.includes(k)) err(`${p}.${k}`, `is not a field (${known.join(", ")}).`);
    if (typeof files[x.file] !== "string") { warn(`${p}.file`, `"${x.file}" is not in "files"; the clip does nothing.`); continue; }
    const info = isAssetRefValue(files[x.file]) ? undefined : glbInfoOfDataUrl(files[x.file] as string);
    if (isAssetRefValue(files[x.file])) { /* checked when the scene is drawn */ }
    else if (!info) warn(`${p}.file`, `"${x.file}" is not a readable GLB.`);
    else {
      const clips = info.animations.map((c) => c.name);
      if (x.clip !== undefined && (typeof x.clip !== "string" || !clips.includes(x.clip))) warn(`${p}.clip`, `"${x.file}" has no animation ${JSON.stringify(x.clip)} (it has ${clips.map((c) => `"${c}"`).join(", ") || "none"}).`);
      else if (!clips.length) warn(`${p}.file`, `"${x.file}" has no animations.`);
    }
    if (x.stride !== undefined && !(num(x.stride) && x.stride > 0)) err(`${p}.stride`, "must be metres per cycle above 0.");
    if (x.length !== undefined && !(num(x.length) && x.length > 0)) err(`${p}.length`, "must be seconds above 0.");
    if (x.loop !== undefined && !(SCENE_LOOPS as readonly string[]).includes(String(x.loop))) err(`${p}.loop`, `must be one of ${SCENE_LOOPS.join(", ")}.`);
    if (x.mask !== undefined && x.mask !== "full" && x.mask !== "upper") err(`${p}.mask`, "must be \"full\" or \"upper\".");
    if (x.rig !== undefined && x.rig !== "auto" && !isObj(x.rig)) err(`${p}.rig`, "must be \"auto\" or { humanoid bone: node name }.");
  }
}

/** Scene Phase 2: an event of a character call. */
function validateCharacterEvent(doc: SceneDoc, e: SceneEvent, args: Record<string, unknown>, p: string, objects: Map<string, Record<string, unknown>>, err: (path: string, m: string) => void) {
  const ARGS: Record<string, string[]> = {
    walkTo: ["path", "speed", "mood"], runTo: ["path", "speed", "mood"], turnTo: ["target"], lookAt: ["target", "weight"], sit: ["seat", "facing", "pose"], stand: [],
    gesture: ["clip", "fade"], expression: ["value"], speak: ["text", "visemes"], pickUp: ["object", "hand"], drop: ["object", "position"],
    play: ["clip", "speed", "loop", "from", "fade"], stop: ["fade"],
    mood: ["value"], reach: ["target", "hand", "mode", "weight"], give: ["object", "to"],
  };
  for (const k of Object.keys(args)) if (!ARGS[e.call].includes(k)) err(`${p}.args.${k}`, `${e.call} takes ${ARGS[e.call].join(", ") || "no arguments"}.`);
  const other = (v: unknown) => typeof v === "string" && v !== e.obj && objects.has(v);
  const clipKnown = (v: unknown, path: string) => {
    if (typeof v !== "string" || !v) { err(path, "must be a clip name."); return; }
    if (!sceneClipInfo(doc, v).known) err(path, `"${v}" is not a built-in clip (${Object.keys(BUILTIN_CLIPS).join(", ")}) or in "animations".`);
  };
  switch (e.call) {
    case "walkTo": case "runTo":
      if (!pathPoints(args.path)) err(`${p}.args.path`, "must be a point [x, y, z] or a list of points (at most 256).");
      if (args.speed !== undefined && !(num(args.speed) && args.speed > 0 && args.speed <= 12)) err(`${p}.args.speed`, "must be metres per second above 0, at most 12.");
      if (args.mood !== undefined && !isMood(args.mood)) err(`${p}.args.mood`, `must be one of ${SCENE_MOODS.join(", ")}.`);
      break;
    case "turnTo": if (!num(args.target) && !isVec3(args.target) && !other(args.target)) err(`${p}.args.target`, "must be another object id, [x, y, z] or an angle in degrees."); break;
    case "lookAt":
      if (args.target !== SCENE_CAMERA && !isVec3(args.target) && !other(args.target)) err(`${p}.args.target`, "must be another object id, [x, y, z] or \"camera\".");
      if (args.weight !== undefined && !(num(args.weight) && args.weight >= 0 && args.weight <= 1)) err(`${p}.args.weight`, "must be a number from 0 to 1.");
      break;
    case "sit":
      if (args.seat !== undefined && !isVec3(args.seat) && !other(args.seat)) err(`${p}.args.seat`, "must be another object id or [x, y, z].");
      if (args.facing !== undefined && !num(args.facing) && !other(args.facing)) err(`${p}.args.facing`, "must be an angle in degrees or an object id.");
      if (args.pose !== undefined && !SIT_POSES[String(args.pose)]) err(`${p}.args.pose`, `must be one of ${Object.keys(SIT_POSES).join(", ")}.`);
      break;
    case "mood": if (!isMood(args.value)) err(`${p}.args.value`, `must be one of ${SCENE_MOODS.join(", ")}.`); break;
    case "reach":
      if (!isVec3(args.target) && !other(args.target)) err(`${p}.args.target`, "must be another object id or [x, y, z].");
      if (args.hand !== undefined && args.hand !== "left" && args.hand !== "right") err(`${p}.args.hand`, "must be \"left\" or \"right\".");
      if (args.mode !== undefined && !(SCENE_REACH_MODES as readonly string[]).includes(String(args.mode))) err(`${p}.args.mode`, `must be one of ${SCENE_REACH_MODES.join(", ")}.`);
      if (args.weight !== undefined && !(num(args.weight) && args.weight >= 0 && args.weight <= 1)) err(`${p}.args.weight`, "must be a number from 0 to 1.");
      break;
    case "give":
      if (!other(args.object)) err(`${p}.args.object`, "must be another object's id (one the character holds).");
      else if (isObj(objects.get(args.object as string)?.character)) err(`${p}.args.object`, "A character can't be handed over.");
      if (!other(args.to) || !isObj(objects.get(args.to as string)?.character)) err(`${p}.args.to`, "must be another character's id.");
      break;
    case "gesture":
      clipKnown(args.clip, `${p}.args.clip`);
      if (args.fade !== undefined && !(num(args.fade) && args.fade >= 0)) err(`${p}.args.fade`, "must be seconds ≥ 0.");
      break;
    case "expression": { const why = expressionsProblem(args.value); if (why) err(`${p}.args.value`, `${why}.`); break; }
    case "speak":
      if (args.text === undefined && args.visemes === undefined) err(`${p}.args`, "speak needs text or visemes.");
      if (args.text !== undefined && typeof args.text !== "string") err(`${p}.args.text`, "must be text.");
      if (args.visemes !== undefined) { const why = visemeKeysProblem(args.visemes); if (why) err(`${p}.args.visemes`, `${why}.`); }
      break;
    case "pickUp": case "drop": {
      if (!other(args.object)) err(`${p}.args.object`, "must be another object's id.");
      else if (isObj(objects.get(args.object as string)?.character)) err(`${p}.args.object`, "A character can't be picked up.");
      if (e.call === "pickUp" && args.hand !== undefined && args.hand !== "left" && args.hand !== "right") err(`${p}.args.hand`, "must be \"left\" or \"right\".");
      if (e.call === "drop" && args.position !== undefined && !isVec3(args.position)) err(`${p}.args.position`, "must be [x, y, z] numbers.");
      break;
    }
    case "play": {
      clipKnown(args.clip, `${p}.args.clip`);
      const a = animOf({ clip: args.clip, speed: args.speed, loop: args.loop, from: args.from });
      if (a.problem && typeof args.clip === "string") err(`${p}.args`, `${a.problem}.`);
      if (args.fade !== undefined && !(num(args.fade) && args.fade >= 0)) err(`${p}.args.fade`, "must be seconds ≥ 0.");
      break;
    }
    case "stop": if (args.fade !== undefined && !(num(args.fade) && args.fade >= 0)) err(`${p}.args.fade`, "must be seconds ≥ 0."); break;
  }
}

/** Scene Phase 1 (#350): an event on a light, "post", "fog" or "sky". */
function validateLookEvent(doc: SceneDoc, e: SceneEvent, kind: SceneLookTarget, args: Record<string, unknown>, p: string, objects: Map<string, Record<string, unknown>>, err: (path: string, m: string) => void, warn: (path: string, m: string) => void) {
  const calls = SCENE_LOOK_CALLS[kind];
  const c = calls[e.call];
  const what = kind === "light" ? `The light "${e.obj}"` : `"${e.obj}"`;
  if (!c) { err(`${p}.call`, `${what} has no function "${e.call}" (${Object.keys(calls).join(", ")}).`); return; }
  for (const k of Object.keys(args)) if (k !== c.arg && !(c.arg === "position" && k === "value")) err(`${p}.args.${k}`, `"${e.call}" takes "${c.arg}" only.`);
  const v = args[c.arg] ?? (c.arg === "position" ? args.value : undefined);
  const why = lookValueProblem(c, v, (id) => objects.has(id));
  if (why) { err(`${p}.args.${c.arg}`, `${why}.`); return; }
  const w = isObj(doc.world) ? doc.world : {};
  if (kind === "light") {
    const l = (Array.isArray(w.lights) ? w.lights : []).find((x) => isObj(x) && x.id === e.obj);
    const type = l?.type;
    if (c.prop === "position" && type !== "directional" && type !== "point") warn(`${p}.call`, `"${e.obj}" is a ${type} light: it lights from everywhere, so moving it changes nothing.`);
    if (c.prop === "target" && type !== "directional") warn(`${p}.call`, `"${e.obj}" is a ${type} light; only a directional light is aimed.`);
    if (c.prop === "position" && isObj(w.sky) && w.sky.light === e.obj) warn(`${p}.call`, `The sky places "${e.obj}" (world.sky.light), so this move is overridden; move the sun with "sky" events.`);
    return;
  }
  const own = (w as Record<string, unknown>)[kind];
  if (!isObj(own)) { warn(`${p}.obj`, `The scene has no world.${kind}, so this event changes nothing.`); return; }
  if (kind === "post" && c.needs) {
    if (!postHas(own, c.needs)) warn(`${p}.call`, `world.post.${c.needs} is off, so "${e.call}" changes nothing.`);
  }
}

/** Scene Phase 1 (#350): what an event's `obj` names besides the camera and objects (an object id always wins). */
export function lookTargetOf(doc: Pick<SceneDoc, "objects" | "world">, id: unknown): { kind: SceneLookTarget; key: string } | undefined {
  if (typeof id !== "string" || id === SCENE_CAMERA) return undefined;
  if ((Array.isArray(doc.objects) ? doc.objects : []).some((o) => isObj(o) && o.id === id)) return undefined;
  const w = isObj(doc.world) ? doc.world : {};
  if (Array.isArray(w.lights) && w.lights.some((l) => isObj(l) && l.id === id)) return { kind: "light", key: `\u0001light:${id}` };
  if (SCENE_LOOK_IDS.includes(id)) return { kind: id as SceneLookTarget, key: `\u0001${id}` };
  return undefined;
}

/** Warn when a tween starts while an earlier tween of the same object property is still running (the later one wins). */
function overlapWarnings(doc: SceneDoc, warn: (path: string, m: string) => void) {
  const running = new Map<string, { end: number; i: number }>();
  for (const { e, i } of sortedEvents(doc)) {
    for (const prop of eventProps(doc, e)) {
      const key = `${e.obj}.${prop}`, prev = running.get(key);
      if (prev && e.at < prev.end) warn(`events[${i}]`, `starts at ${e.at}s while events[${prev.i}] still changes ${key} (until ${+prev.end.toFixed(3)}s); the later event wins from ${e.at}s.`);
      if ((e.dur ?? 0) > 0) running.set(key, { end: e.at + (e.dur ?? 0), i }); else running.delete(key);
    }
  }
}

/** Parse and validate JSON text; `doc` is set when the document is an object with the right format (errors elsewhere are skipped at render). */
export function parseScene(text: string): { doc?: SceneDoc; issues: SceneIssue[] } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return { issues: [{ level: "error", path: "", message: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}` }] }; }
  const issues = validateScene(raw);
  const usable = isObj(raw) && raw.format === SCENE_FORMAT && Array.isArray(raw.objects);
  return { ...(usable ? { doc: raw as unknown as SceneDoc } : {}), issues };
}

// ---------------------------------------------------------------- evaluation

export interface SceneObjectState extends SceneProps {
  id: string;
  /** Model objects only (P75): the clips playing at `t`, a fading-out one first; empty = rest pose. */
  animation?: SceneAnimState[];
  /** Model objects with `nodes` set somewhere (P75): parts shown or hidden at `t`, by node name. */
  nodes?: Record<string, boolean>;
  /** Scene Phase 2: a character's pose layers, look target and expressions at `t`. */
  character?: SceneCharacterState;
  /** Scene Phase 2: held in a character's hand at `t` (the page puts it in the hand). */
  held?: { by: string; hand: "left" | "right" };
}
/** Scene Phase 2: one pose layer of a character (a built-in or library clip at its local time). */
export interface SceneCharacterLayer { clip: string; time: number; weight: number; loop: SceneLoop; mask: "full" | "upper" }
export interface SceneCharacterState {
  height: number;
  layers: SceneCharacterLayer[];
  look?: { target: Vec3; weight: number };
  /** The VRM presets and visemes in force (blended expressions already mixed in). */
  expressions: Partial<Record<SceneExpression, number>>;
  /** Scene Phase 9 (#364): the mood in force (when not neutral). */
  mood?: SceneMood;
  /** Scene Phase 9: degrees added to bones over every clip (the mood's posture). */
  posture?: Partial<Record<HumanBone, Vec3>>;
  /** Scene Phase 9 (acting.feet): the ground under the character — height and slope (dy/dx, dy/dz) — for foot IK. */
  ground?: { y: number; gx: number; gz: number };
  /** Scene Phase 9 (acting.eyes): where the eyes look (they lead the head), with small seeded movements [yaw, pitch]°. */
  eyes?: { target?: Vec3; weight: number; offset: [number, number] };
  /** Scene Phase 9: hands reaching for targets (arm IK). */
  hands?: { hand: "left" | "right"; target: Vec3; weight: number; mode: SceneReachMode }[];
  /** Scene Phase 9 (acting.face): the expressive face's channels (the mannequin). */
  face?: FaceChannels;
}
export type SceneReachMode = "touch" | "point" | "hold";
export const SCENE_REACH_MODES: readonly SceneReachMode[] = ["touch", "point", "hold"];
export interface SceneState {
  t: number;
  background: string;
  camera: { fov: number; position: Vec3; target: Vec3 };
  objects: SceneObjectState[];
  /** Scene Phase 1 (#350): every drawn light (the defaults when the scene has none) at `t`. */
  lights: SceneLightState[];
  /** Scene Phase 3 (#352): with more cameras or shots — the active camera's id and every camera's pose at `t`. */
  cameraId?: string;
  cameras?: { id: string; fov: number; position: Vec3; target: Vec3 }[];
  /** Scene Phase 1: world.post / fog / sky at `t`, when the scene has them. */
  post?: ScenePostState;
  fog?: SceneFogState;
  sky?: SceneSkyState;
  /** Scene Phase 5 (#354): world.wind (only when the scene sets it). */
  wind?: SceneWindState;
}

/** The lights a scene without `world.lights` (or with an empty list) is lit by (as the scene page draws them). */
export const SCENE_DEFAULT_LIGHTS: readonly SceneLight[] = [{ type: "hemisphere", intensity: 1 }, { type: "directional", position: [3, 5, 2], intensity: 1.5 }];

export const SCENE_DEFAULTS = { background: "#101018", fov: 40, cameraPosition: [0, 1.6, 6] as Vec3, cameraTarget: [0, 1, 0] as Vec3 };

/** Events with their array index, stable-sorted by `at` (invalid `at` dropped). */
export function sortedEvents(doc: Pick<SceneDoc, "events">): { e: SceneEvent; i: number }[] {
  return (Array.isArray(doc.events) ? doc.events : []).map((e, i) => ({ e, i })).filter(({ e }) => isObj(e) && num(e.at) && e.at >= 0)
    .sort((a, b) => a.e.at - b.e.at || a.i - b.i);
}

const objOf = (doc: SceneDoc, id: string) => (Array.isArray(doc.objects) ? doc.objects : []).find((o) => isObj(o) && o.id === id);

/** Property → target value for one event on an object (only values that pass the property check). `lookAt` is resolved later. */
type Targets = Partial<Record<ScenePropName, unknown>> & { lookAt?: unknown; animation?: { anim: Required<SceneAnimation> | null; fade?: number }; nodes?: Record<string, boolean> };
function eventTargets(doc: SceneDoc, e: SceneEvent): Targets {
  const o = objOf(doc, e.obj);
  if (!o || typeof e.call !== "string") return {};
  const args = isObj(e.args) ? e.args : {};
  const base = SCENE_BASE_FUNCTIONS[e.call];
  if (base) {
    const v = args[base.arg] ?? (base.arg === "position" ? args.value : undefined);
    if (e.call === "lookAt") return isVec3(v) || (typeof v === "string" && v !== e.obj && objOf(doc, v)) ? { lookAt: v } : {};
    if (base.prop === "nodes") return typeof o.model === "string" && !nodesProblem(v) ? { nodes: v as Record<string, boolean> } : {};
    if (base.prop === "animation") {
      if (typeof o.model !== "string") return {};
      const fade = num(args.fade) && args.fade >= 0 ? args.fade : undefined;
      if (e.call === "stop") return { animation: { anim: null, fade } };
      const a = animOf({ clip: args.clip, speed: args.speed, loop: args.loop, from: args.from }).anim;
      return a ? { animation: { anim: a, fade } } : {};
    }
    return propProblem(base.prop as ScenePropName, v) ? {} : { [base.prop]: v };
  }
  const f = isObj(o.functions) ? o.functions[e.call] : undefined;
  if (!isObj(f)) return {};
  const decls = cleanParamDecls(f.params ?? {});
  const vals: Record<string, HtmlParamValue> = {};
  for (const [k, d] of Object.entries(decls)) {
    const c = args[k] === undefined ? undefined : checkParamValue(d, args[k]);
    vals[k] = c?.value ?? d.default;
  }
  const out: Targets = {};
  const apply = (row: unknown) => {
    if (!isObj(row)) return;
    for (const [k, raw] of Object.entries(row)) {
      if (!ROW_KEYS.includes(k)) continue;
      const v = typeof raw === "string" && raw.startsWith("$") ? vals[raw.slice(1)] : raw;
      if (k === "animation") { const a = typeof o.model === "string" ? animOf(v).anim : undefined; if (a) out.animation = { anim: a }; continue; }
      if (k === "nodes") { if (typeof o.model === "string" && !nodesProblem(raw)) out.nodes = { ...out.nodes, ...(raw as Record<string, boolean>) }; continue; }
      if (!propProblem(k as ScenePropName, v)) out[k as ScenePropName] = v;
    }
  };
  if (isObj(f.states) && typeof f.states.param === "string" && isObj(f.states.table)) apply(f.states.table[String(vals[f.states.param])]);
  apply(f.set);
  return out;
}

/** The properties one event writes (for overlap warnings). */
function eventProps(doc: SceneDoc, e: SceneEvent): string[] {
  if (e.obj === SCENE_CAMERA || cameraKeyOf(doc, e.obj)) {
    const f = SCENE_CAMERA_FUNCTIONS[e.call];
    if (f) return [f.prop];
    const RIG_PROPS: Record<string, string[]> = { focalLength: ["fov"], focus: ["focus"], rackFocus: ["focus"], fStop: ["fStop"], dolly: ["position"], truck: ["position", "target"], crane: ["position", "target"], orbit: ["position", "target"], follow: ["position", "target"], frame: ["position", "target"] };
    return RIG_PROPS[e.call] ?? [];
  }
  const look = lookTargetOf(doc, e.obj);
  if (look) { const c = SCENE_LOOK_CALLS[look.kind][e.call]; return c ? [c.prop] : []; }
  const co = objOf(doc, e.obj);
  if (isCharacter(co) && isCharacterCall(e.call)) {
    const args = isObj(e.args) ? e.args : {};
    switch (e.call) {
      case "walkTo": case "runTo": return ["position", "rotation"];
      case "sit": return ["position", "rotation", "sit"];
      case "stand": return ["sit"];
      case "turnTo": return ["rotation"];
      case "lookAt": return ["look"];
      case "expression": return isObj(args.value) ? Object.keys(args.value).map((k) => `expr:${k}`) : [];
      default: return [];
    }
  }
  return Object.keys(eventTargets(doc, e)).map((k) => (k === "lookAt" ? "rotation" : k));
}

type Val = Vec3 | number | boolean | string;
/**
 * A segment of one property's chain. `to` may be resolved late: `{ lookAt }` (face a target where it is when the event
 * ends; `yawOnly` keeps the pitch at 0), `{ pointOf }` (an object's position then, at height `y`). Scene Phase 2:
 * `curve` replaces the straight tween (walk paths): it gets the value at the segment's start and the eased progress.
 */
type SegTo = Val | { lookAt: Vec3 | string; obj: string; yawOnly?: boolean } | { pointOf: string; y: number };
interface Seg {
  at: number; dur: number; ease: (x: number) => number; to: SegTo; curve?: (from: Val, k: number, to: Val) => Val;
  /** Scene Phase 3: a value computed from the time itself (camera rigs), from the segment's start on (it holds the end). */
  live?: (from: Val, time: number, env: ChainEnv) => Val;
}
/** What live segments may read at evaluation: other objects' positions and rotations, heights, a camera's fov. */
interface ChainEnv { positionAt: (id: string, at: number) => Vec3; rotationAt: (id: string, at: number) => Vec3; heightOf: (id: string) => number; fovAt: (cam: string, at: number) => number }
const ROUGH_ENV: ChainEnv = { positionAt: () => [0, 0, 0], rotationAt: () => [0, 0, 0], heightOf: () => 1.7, fovAt: () => SCENE_DEFAULTS.fov };

const vec3Of = (v: number | Vec3): Vec3 => (typeof v === "number" ? [v, v, v] : [v[0], v[1], v[2]]);
const hexToRgb = (h: string): Vec3 => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgbToHex = (c: Vec3) => `#${c.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, "0")).join("")}`;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

function mix(a: Val, b: Val, k: number): Val {
  if (Array.isArray(a) && Array.isArray(b)) return a.map((x, i) => lerp(x, b[i], k)) as Vec3;
  if (typeof a === "number" && typeof b === "number") return lerp(a, b, k);
  if (typeof a === "string" && typeof b === "string") return a.toLowerCase() === b.toLowerCase() ? b : rgbToHex(mix(hexToRgb(a), hexToRgb(b), k) as Vec3);
  return b; // booleans snap at the start
}

/** Yaw/pitch (degrees, XYZ) that turn an object's +Z axis from `from` towards `to`; roll 0. */
export function lookRotation(from: Vec3, to: Vec3, fallback: Vec3): Vec3 {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const h = Math.hypot(dx, dz);
  if (h < 1e-9 && Math.abs(dy) < 1e-9) return fallback;
  const deg = 180 / Math.PI;
  return [-Math.atan2(dy, h) * deg, Math.atan2(dx, dz) * deg, 0];
}

/**
 * Evaluate one property's segment chain at `t`. Segments are in event order; each starts from the value the chain has
 * at its own `at` (so a running tween is cut there).
 */
function evalChain(base: Val, segs: Seg[], t: number, resolve: (s: Seg) => Val, env: ChainEnv = ROUGH_ENV): Val {
  let v = base, cur: { seg: Seg; from: Val; to: Val } | undefined;
  const valueAt = (time: number): Val => {
    if (!cur) return v;
    const { seg, from, to } = cur;
    if (seg.live) return seg.live(from, time, env);
    if (seg.dur <= 0 || time >= seg.at + seg.dur || typeof to === "boolean") return seg.curve && seg.dur > 0 ? seg.curve(from, 1, to) : to;
    const k = seg.ease(Math.max(0, (time - seg.at) / seg.dur));
    return seg.curve ? seg.curve(from, k, to) : mix(from, to, k);
  };
  for (const seg of segs) {
    if (seg.at > t) break;
    const from = valueAt(seg.at);
    cur = { seg, from, to: resolve(seg) };
    v = from;
  }
  return valueAt(t);
}

const objBase = (o: SceneObject): SceneProps => ({
  position: isVec3(o.position) ? o.position : [0, 0, 0],
  rotation: isVec3(o.rotation) ? o.rotation : [0, 0, 0],
  scale: num(o.scale) && o.scale > 0 ? vec3Of(o.scale) : isVec3(o.scale) && o.scale.every((x) => x > 0) ? o.scale : [1, 1, 1],
  visible: typeof o.visible === "boolean" ? o.visible : true,
  opacity: num(o.opacity) && o.opacity >= 0 && o.opacity <= 1 ? o.opacity : 1,
  color: isSceneColor(o.color) ? o.color : "#cccccc",
});

/** Per object and property, its segments (and the camera's), built once per document. */
interface AnimSeg { at: number; fade: number; ease: (x: number) => number; anim: Required<SceneAnimation> | null }
/** Scene Phase 2: per character, its walks, looks, gestures and speech; per held object, its pick-ups and drops. */
interface WalkSeg { at: number; total: number; prof: ReturnType<typeof walkProfile>; run: boolean; speed: number; /** Phase 9: the walk's own mood. */ mood?: SceneMood }
interface LookSeg { at: number; dur: number; ease: (x: number) => number; target: Vec3 | string; weight: number }
/** Scene Phase 9 (#364): a reach target: a point, an object (followed live) or the middle between two characters (give). */
type ReachTarget = Vec3 | string | { between: [string, string] };
interface CharPlan {
  walks: WalkSeg[]; looks: LookSeg[]; gestures: { at: number; clip: string; dur: number; fade: number }[]; speech: { at: number; dur: number; keys: SceneVisemeKey[]; blend?: boolean }[];
  /** Phase 9: mood changes, turns in place, full-body one-shots (pickUp), sit poses and hand reaches. */
  moods: { at: number; dur: number; mood: SceneMood }[];
  turns: { at: number; dur: number; deg: number }[];
  actions: { at: number; clip: string; dur: number; fade: number }[];
  sits: { at: number; clip: string }[];
  reaches: { at: number; dur: number; hand: "left" | "right"; target: ReachTarget; mode: SceneReachMode; weight: number }[];
}
interface HoldSeg { at: number; by?: string; hand?: "left" | "right"; drop?: boolean }
interface Plan {
  props: Map<string, Map<string, Seg[]>>; anims: Map<string, AnimSeg[]>; nodes: Map<string, { at: number; nodes: Record<string, boolean> }[]>;
  chars: Map<string, CharPlan>; holds: Map<string, HoldSeg[]>;
  /** Scene Phase 3: handheld shakes per camera key. */
  shakes: Map<string, ShakeSeg[]>;
}
interface ShakeSeg { at: number; end: number; amp: number; freq: number; seed: string }
const plans = new WeakMap<SceneDoc, Plan>();

/** Scene Phase 2: a clip's length, loop, mask and stride (built-in or a library entry; library defaults 1 s, repeat, full, 1.3 m). */
export function sceneClipInfo(doc: Pick<SceneDoc, "animations">, name: string): { length: number; loop: SceneLoop; mask: "full" | "upper"; stride: number; known: boolean } {
  const b = BUILTIN_CLIPS[name];
  if (b) return { length: b.length, loop: b.loop, mask: b.mask, stride: b.stride ?? 1.3, known: true };
  const a = isObj(doc.animations) ? doc.animations[name] : undefined;
  if (isObj(a)) return {
    length: num(a.length) && a.length > 0 ? a.length : 1, loop: SCENE_LOOPS.includes(a.loop as SceneLoop) ? a.loop as SceneLoop : "repeat",
    mask: a.mask === "upper" ? "upper" : "full", stride: num(a.stride) && a.stride > 0 ? a.stride : 1.3, known: true,
  };
  return { length: 1, loop: "repeat", mask: "full", stride: 1.3, known: false };
}
/** A character's height in units: the mannequin's body.height, a model's fit size, else 1.7. */
export function characterHeight(o: Pick<SceneObject, "character" | "model" | "size">): number {
  const h = isObj(o.character) && isObj(o.character.body) ? o.character.body.height : undefined;
  if (num(h) && h > 0) return h;
  if (typeof o.model === "string" && num(o.size) && o.size > 0) return o.size;
  return 1.7;
}
const isCharacter = (o: SceneObject | undefined): o is SceneObject & { character: SceneCharacter } => !!o && isObj(o.character);
function planOf(doc: SceneDoc): Plan {
  const hit = plans.get(doc);
  if (hit) return hit;
  const props = new Map<string, Map<string, Seg[]>>();
  const push = (obj: string, prop: string, seg: Seg) => {
    let m = props.get(obj); if (!m) props.set(obj, (m = new Map()));
    let l = m.get(prop); if (!l) m.set(prop, (l = []));
    l.push(seg);
  };
  const anims = new Map<string, AnimSeg[]>();
  const nodes = new Map<string, { at: number; nodes: Record<string, boolean> }[]>();
  const chars = new Map<string, CharPlan>(), holds = new Map<string, HoldSeg[]>();
  const shakes = new Map<string, ShakeSeg[]>();
  const charOf = (id: string) => { let c = chars.get(id); if (!c) chars.set(id, (c = { walks: [], looks: [], gestures: [], speech: [], moods: [], turns: [], actions: [], sits: [], reaches: [] })); return c; };
  const holdsOf = (id: string) => { let h = holds.get(id); if (!h) holds.set(id, (h = [])); return h; };
  // A property's value at `at` from the segments planned so far (late targets taken roughly: seats at their start).
  const chainAt = (o: SceneObject, prop: "position" | "rotation", at: number): Vec3 => evalChain(objBase(o)[prop], props.get(o.id)?.get(prop) ?? [], at, (s) => {
    const to = s.to;
    if (to && typeof to === "object" && !Array.isArray(to)) {
      if ("pointOf" in to) { const so = objOf(doc, to.pointOf); const p = so ? objBase(so).position : [0, 0, 0]; return [p[0], to.y, p[2]]; }
      return objBase(o)[prop];
    }
    return to;
  }) as Vec3;
  const yawCurve = (from: Val, k: number, to: Val): Val => [0, blendYaw(Array.isArray(from) ? from[1] : 0, Array.isArray(to) ? to[1] : 0, k), 0];
  /** Scene Phase 2: one character event (walkTo, turnTo, lookAt, sit, stand, gesture, expression, speak, pickUp, drop, play, stop). */
  const planCharacter = (o: SceneObject, e: SceneEvent, dur: number, ease: (x: number) => number) => {
    const args = isObj(e.args) ? e.args : {};
    const smooth = e.ease ? ease : SCENE_EASE.inOutSine;
    const ac = actingOf(isObj(o.character) ? o.character : undefined);
    switch (e.call) {
      case "walkTo": case "runTo": {
        const pts = pathPoints(args.path ?? args.position ?? args.value);
        if (!pts) return;
        const run = e.call === "runTo";
        const speed = walkSpeedOf(args, run);
        const from = chainAt(o, "position", e.at);
        const path = floorPath(from, pts);
        if (path.len < 1e-6) return;
        const prof = walkProfile(path.len, speed), total = prof.total, end = path.at(path.len);
        push(o.id, "position", { at: e.at, dur: total, ease: SCENE_EASE.linear, to: end.p, curve: (_f, x) => path.at(prof.at(x * total).d).p });
        push(o.id, "rotation", {
          at: e.at, dur: total, ease: SCENE_EASE.linear, to: [0, end.yaw, 0],
          curve: (f, x) => {
            // Turn towards the path within the first half second, then follow its heading.
            const tau = x * total, p = path.at(prof.at(tau).d), fy = Array.isArray(f) ? f[1] : 0, kk = Math.min(1, tau / 0.5);
            return [0, blendYaw(fy, Number.isFinite(p.yaw) ? p.yaw : fy, kk * kk * (3 - 2 * kk)), 0];
          },
        });
        charOf(o.id).walks.push({ at: e.at, total, prof, run, speed, ...(isMood(args.mood) ? { mood: args.mood } : {}) });
        return;
      }
      case "turnTo": {
        const tg = args.target ?? args.value, d = dur || 0.6;
        const from = chainAt(o, "rotation", e.at)[1];
        let to: number | undefined;
        if (num(tg)) { push(o.id, "rotation", { at: e.at, dur: d, ease: smooth, to: [0, tg, 0], curve: yawCurve }); to = tg; }
        else if (isVec3(tg) || (typeof tg === "string" && tg !== o.id && objOf(doc, tg))) {
          push(o.id, "rotation", { at: e.at, dur: d, ease: smooth, to: { lookAt: tg as Vec3 | string, obj: o.id, yawOnly: true }, curve: yawCurve });
          // Phase 9: the turn's size, roughly (where the target is when the turn starts), for the turn steps.
          const me = chainAt(o, "position", e.at), there = isVec3(tg) ? tg : (() => { const so = objOf(doc, tg as string)!; return chainAt(so, "position", e.at); })();
          to = (Math.atan2(there[0] - me[0], there[2] - me[2]) * 180) / Math.PI;
        }
        if (ac.turn && to !== undefined) { const deg = blendYaw(from, to, 1) - from; if (Math.abs(deg) >= 20) charOf(o.id).turns.push({ at: e.at, dur: d, deg }); }
        return;
      }
      case "lookAt": {
        const tg = args.target ?? args.value;
        if (!(tg === SCENE_CAMERA || isVec3(tg) || (typeof tg === "string" && tg !== o.id && objOf(doc, tg)))) return;
        charOf(o.id).looks.push({ at: e.at, dur, ease: smooth, target: tg as Vec3 | string, weight: num(args.weight) ? Math.min(1, Math.max(0, args.weight)) : 1 });
        return;
      }
      case "sit": {
        const d = dur || 0.8, seat = args.seat ?? args.target, y = objBase(o).position[1];
        let yaw: number | undefined = num(args.facing) ? args.facing : undefined;
        if (typeof args.facing === "string") { const f = objOf(doc, args.facing); if (f) yaw = objBase(f).rotation[1]; }
        if (typeof seat === "string" && seat !== o.id && objOf(doc, seat)) {
          push(o.id, "position", { at: e.at, dur: d, ease: smooth, to: { pointOf: seat, y } });
          if (yaw === undefined) yaw = objBase(objOf(doc, seat)!).rotation[1];
        } else if (isVec3(seat)) push(o.id, "position", { at: e.at, dur: d, ease: smooth, to: [seat[0], y, seat[2]] });
        if (yaw !== undefined) push(o.id, "rotation", { at: e.at, dur: d, ease: smooth, to: [0, yaw, 0], curve: yawCurve });
        push(o.id, "sit", { at: e.at, dur: d, ease: smooth, to: 1 });
        // Phase 9: the sit pose (upright, relaxed, forward); without one, the mood's (tired: relaxed, sad: forward).
        const pose = typeof args.pose === "string" ? SIT_POSES[args.pose] : undefined;
        const cp = charOf(o.id);
        const moodSit = (() => { const m = [...cp.moods].reverse().find((x) => x.at <= e.at)?.mood ?? (isObj(o.character) && isMood(o.character.mood) ? o.character.mood : undefined); return m ? MOOD_SPECS[m].sit : undefined; })();
        if (pose || (moodSit && moodSit !== "sit")) cp.sits.push({ at: e.at, clip: pose ?? moodSit! });
        else if (cp.sits.length) cp.sits.push({ at: e.at, clip: "sit" });
        return;
      }
      case "mood": {
        const m = args.value ?? args.mood;
        if (!isMood(m)) return;
        const d = dur || 0.5;
        charOf(o.id).moods.push({ at: e.at, dur: d, mood: m });
        // The face changes with it: every expression a mood sets, to this mood's value (0 when it sets none).
        const names = new Set(SCENE_MOODS.flatMap((x) => Object.keys(MOOD_SPECS[x].face)));
        for (const name of names) push(o.id, `expr:${name}`, { at: e.at, dur: d, ease: smooth, to: MOOD_SPECS[m].face[name as SceneExpression] ?? 0 });
        return;
      }
      case "reach": {
        const tg = args.target ?? args.value;
        if (!(isVec3(tg) || (typeof tg === "string" && tg !== o.id && objOf(doc, tg)))) return;
        const mode = (SCENE_REACH_MODES as readonly string[]).includes(String(args.mode)) ? args.mode as SceneReachMode : "touch";
        charOf(o.id).reaches.push({ at: e.at, dur: dur || 0.4, hand: args.hand === "left" ? "left" : "right", target: tg as Vec3 | string, mode, weight: num(args.weight) ? Math.min(1, Math.max(0, args.weight)) : 1 });
        return;
      }
      case "give": {
        const held = typeof args.object === "string" ? objOf(doc, args.object) : undefined;
        const to = typeof args.to === "string" ? objOf(doc, args.to) : undefined;
        if (!held || isCharacter(held) || !to || to.id === o.id || !isCharacter(to)) return;
        const mid: ReachTarget = { between: [o.id, to.id] };
        charOf(o.id).reaches.push({ at: e.at, dur: 0.6, hand: "right", target: mid, mode: "hold", weight: 1 }, { at: e.at + 0.6, dur: 0.5, hand: "right", target: mid, mode: "hold", weight: 0 });
        charOf(to.id).reaches.push({ at: e.at + 0.15, dur: 0.45, hand: "right", target: mid, mode: "hold", weight: 1 }, { at: e.at + 0.7, dur: 0.5, hand: "right", target: mid, mode: "hold", weight: 0 });
        holdsOf(held.id).push({ at: e.at + 0.6, by: to.id, hand: "right" });
        return;
      }
      case "stand": push(o.id, "sit", { at: e.at, dur: dur || 0.8, ease: smooth, to: 0 }); return;
      case "gesture": {
        if (typeof args.clip !== "string" || !args.clip) return;
        const info = sceneClipInfo(doc, args.clip);
        charOf(o.id).gestures.push({ at: e.at, clip: args.clip, dur: dur || (info.loop === "once" ? info.length : 2), fade: num(args.fade) && args.fade >= 0 ? args.fade : 0.25 });
        return;
      }
      case "expression": {
        if (expressionsProblem(args.value)) return;
        for (const [name, v] of Object.entries(args.value as Record<string, number>)) push(o.id, `expr:${name}`, { at: e.at, dur, ease, to: v });
        return;
      }
      case "speak": {
        const keys = Array.isArray(args.visemes) && !visemeKeysProblem(args.visemes) ? (args.visemes as SceneVisemeKey[]) : undefined;
        const text = typeof args.text === "string" ? args.text : "";
        const d = dur || (keys ? Math.max(0, ...keys.map((x) => x[0])) + 0.3 : Math.max(0.4, visemesFromText(text, 1).length * 0.2));
        // Phase 9 (acting.face): coarticulated visemes from the text, crossfading key to key (audio keys too).
        if (ac.face) { charOf(o.id).speech.push({ at: e.at, dur: d, keys: keys ?? visemesFromSpeech(text, d), blend: true }); return; }
        charOf(o.id).speech.push({ at: e.at, dur: d, keys: keys ?? visemesFromText(text, d) });
        return;
      }
      case "pickUp": {
        const held = typeof args.object === "string" ? objOf(doc, args.object) : undefined;
        if (!held || held.id === o.id || isCharacter(held)) return;
        const hand = args.hand === "left" ? "left" : "right";
        if (!Object.values(ac).some(Boolean)) { holdsOf(held.id).push({ at: e.at, by: o.id, hand }); return; }
        // Phase 9 (acting): the hand reaches for it first (bending down for something low), then takes it.
        const p = chainAt(held, "position", e.at), base = chainAt(o, "position", e.at)[1];
        const low = p[1] - base < characterHeight(o) * 0.45;
        const grab = low ? 0.8 : 0.45;
        if (low) charOf(o.id).actions.push({ at: e.at, clip: "pickUp", dur: 1.8, fade: 0.2 });
        charOf(o.id).reaches.push({ at: e.at + (low ? 0.3 : 0), dur: low ? 0.5 : 0.45, hand, target: held.id, mode: "hold", weight: 1 }, { at: e.at + grab, dur: 0.45, hand, target: held.id, mode: "hold", weight: 0 });
        holdsOf(held.id).push({ at: e.at + grab, by: o.id, hand });
        return;
      }
      case "drop": {
        const held = typeof args.object === "string" ? objOf(doc, args.object) : undefined;
        if (!held || held.id === o.id) return;
        let to: Vec3;
        if (isVec3(args.position)) to = args.position;
        else {
          const p = chainAt(o, "position", e.at), r = (chainAt(o, "rotation", e.at)[1] * Math.PI) / 180;
          to = [p[0] + Math.sin(r) * 0.45, objBase(held).position[1], p[2] + Math.cos(r) * 0.45];
        }
        holdsOf(held.id).push({ at: e.at, drop: true });
        push(held.id, "position", { at: e.at, dur: 0, ease, to });
        return;
      }
      case "play": case "stop": {
        const fade = num(args.fade) && args.fade >= 0 ? args.fade : dur;
        const a = e.call === "stop" ? null : animOf({ clip: args.clip, speed: args.speed, loop: args.loop, from: args.from }).anim;
        if (e.call === "play" && !a) return;
        let l = anims.get(o.id); if (!l) anims.set(o.id, (l = []));
        l.push({ at: e.at, fade, ease, anim: a ?? null });
        return;
      }
    }
  };
  for (const { e } of sortedEvents(doc)) {
    const dur = num(e.dur) && e.dur > 0 ? e.dur : 0;
    const ease = SCENE_EASE[(e.ease ?? "linear") as SceneEase] ?? SCENE_EASE.linear;
    const camKey = cameraKeyOf(doc, e.obj);
    if (camKey) {
      const f = SCENE_CAMERA_FUNCTIONS[e.call];
      const args = isObj(e.args) ? e.args : {};
      if (!f) { planRig(doc, camKey, e, dur, ease, push, props, shakes); continue; }
      const v = args[f.arg] ?? (f.arg === "position" ? args.value : undefined);
      if (f.prop === "fov" ? num(v) && v > 1 && v < 179 : f.prop === "target" ? isVec3(v) || (typeof v === "string" && !!objOf(doc, v)) : isVec3(v))
        push(camKey, f.prop, { at: e.at, dur, ease, to: f.prop === "target" && typeof v === "string" ? { lookAt: v, obj: camKey } : (v as Val) });
      continue;
    }
    const look = lookTargetOf(doc, e.obj);
    if (look) {
      const c = SCENE_LOOK_CALLS[look.kind][e.call];
      const args = isObj(e.args) ? e.args : {};
      const v = c ? args[c.arg] ?? (c.arg === "position" ? args.value : undefined) : undefined;
      if (c && !lookValueProblem(c, v, (id) => !!objOf(doc, id)))
        push(look.key, c.prop, { at: e.at, dur, ease, to: c.kind === "target" && typeof v === "string" ? { lookAt: v, obj: e.obj } : (v as Val) });
      continue;
    }
    const co = objOf(doc, e.obj);
    if (isCharacter(co) && isCharacterCall(e.call)) { planCharacter(co, e, dur, ease); continue; }
    const targets = eventTargets(doc, e);
    for (const [k, v] of Object.entries(targets)) {
      if (k === "animation") {
        const a = v as { anim: Required<SceneAnimation> | null; fade?: number };
        let l = anims.get(e.obj); if (!l) anims.set(e.obj, (l = []));
        l.push({ at: e.at, fade: a.fade ?? dur, ease, anim: a.anim });
      }
      else if (k === "nodes") { let l = nodes.get(e.obj); if (!l) nodes.set(e.obj, (l = [])); l.push({ at: e.at, nodes: v as Record<string, boolean> }); }
      else if (k === "lookAt") push(e.obj, "rotation", { at: e.at, dur, ease, to: { lookAt: v as Vec3 | string, obj: e.obj } });
      else push(e.obj, k, { at: e.at, dur, ease, to: k === "scale" ? vec3Of(v as number | Vec3) : (v as Val) });
    }
  }
  const plan = { props, anims, nodes, chars, holds, shakes };
  plans.set(doc, plan);
  return plan;
}

/**
 * The clips a model plays at `t`. The latest `play` / `stop` (or function row) with `at <= t` decides; while its fade
 * runs, the one before it keeps playing (its own time going on) with weight 1 − k, k = ease((t − at) / fade).
 * Only those two take part: a fade that starts during another fade fades from the earlier event's clip.
 */
function animationAt(o: SceneObject, segs: AnimSeg[], t: number): SceneAnimState[] {
  const base = o.animation === undefined ? null : animOf(o.animation).anim ?? null;
  const all: AnimSeg[] = [{ at: 0, fade: 0, ease: SCENE_EASE.linear, anim: base }, ...segs];
  let i = 0;
  while (i + 1 < all.length && all[i + 1].at <= t) i++;
  const out: SceneAnimState[] = [];
  const run = (s: AnimSeg, w: number) => {
    if (s.anim && w > 0) out.push({ clip: s.anim.clip, time: Math.max(0, t - s.at) * s.anim.speed + s.anim.from, loop: s.anim.loop, weight: w });
  };
  const cur = all[i];
  if (i > 0 && cur.fade > 0 && t < cur.at + cur.fade) {
    const k = Math.min(1, Math.max(0, cur.ease((t - cur.at) / cur.fade)));
    run(all[i - 1], 1 - k); run(cur, k);
  } else run(cur, 1);
  return out;
}

const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** An object's height for framing: a character's, else its shape's size times its scale (roughly). */
function objectHeight(o: SceneObject): number {
  if (isCharacter(o)) return characterHeight(o);
  const s = o.size, k = num(o.scale) ? o.scale : isVec3(o.scale) ? o.scale[1] : 1;
  const h = num(s) ? (o.shape === "sphere" ? 2 * s : s) : Array.isArray(s) && s.length ? (o.shape === "box" ? (s[1] ?? s[0]) : o.shape === "sphere" ? 2 * s[0] : (s[1] ?? s[0])) : 1;
  return Math.max(0.05, (num(h) ? h : 1) * k);
}

/** Scene Phase 3: where to focus on an object at `p`: a character's eyes, else the object's position. */
const focusPoint = (doc: SceneDoc, id: string, p: Vec3): Vec3 => { const o = objOf(doc, id); return isCharacter(o) ? [p[0], p[1] + characterHeight(o) * 0.92, p[2]] : p; };

/** Scene Phase 3 (#352): the key of a camera's chains for an event's obj: "camera" or a world.cameras id (else undefined). */
export function cameraKeyOf(doc: Pick<SceneDoc, "objects" | "world">, id: unknown): string | undefined {
  if (id === SCENE_CAMERA) return SCENE_CAMERA;
  if (typeof id !== "string" || (Array.isArray(doc.objects) && doc.objects.some((o) => isObj(o) && o.id === id))) return undefined;
  const cams = isObj(doc.world) && Array.isArray(doc.world.cameras) ? doc.world.cameras : [];
  return cams.some((c) => isObj(c) && c.id === id) ? `\u0003cam:${id}` : undefined;
}
/** Scene Phase 3: every camera (the default first) with its start pose and lens. */
export function sceneCameraDefs(doc: Pick<SceneDoc, "objects" | "world">): { id: string; key: string; name?: string; fov: number; position: Vec3; target: Vec3; lens?: SceneLens }[] {
  const w = isObj(doc.world) ? doc.world : {};
  const def = (id: string, key: string, c: Record<string, unknown>, name?: string) => {
    const lens = isObj(c.lens) ? (c.lens as SceneLens) : undefined;
    const fov = num(lens?.focalLength) && lens!.focalLength! > 0 ? focalToFov(lens!.focalLength!, num(lens?.sensor) && lens!.sensor! > 0 ? lens!.sensor! : 36) : num(c.fov) && c.fov > 1 && c.fov < 179 ? c.fov : SCENE_DEFAULTS.fov;
    return { id, key, ...(name ? { name } : {}), fov, position: isVec3(c.position) ? c.position : SCENE_DEFAULTS.cameraPosition, target: isVec3(c.lookAt) ? c.lookAt : SCENE_DEFAULTS.cameraTarget, ...(lens ? { lens } : {}) };
  };
  const out = [def(SCENE_CAMERA, SCENE_CAMERA, isObj(w.camera) ? w.camera : {})];
  for (const c of Array.isArray(w.cameras) ? w.cameras : []) {
    if (!isObj(c) || typeof c.id !== "string" || c.id === SCENE_CAMERA || out.some((x) => x.id === c.id)) continue;
    const key = cameraKeyOf(doc, c.id);
    if (key) out.push(def(c.id, key, c, typeof c.name === "string" ? c.name : undefined));
  }
  return out;
}
/** Scene Phase 3: the valid shots, sorted by time (array order breaks ties). */
export function sceneShots(doc: Pick<SceneDoc, "shots" | "objects" | "world">): SceneShot[] {
  const list = Array.isArray(doc.shots) ? doc.shots : [];
  return list.map((x, i) => ({ x, i })).filter(({ x }) => isObj(x) && num(x.at) && x.at >= 0 && typeof x.camera === "string" && !!cameraKeyOf(doc, x.camera))
    .sort((a, b) => a.x.at - b.x.at || a.i - b.i).map(({ x }) => x);
}

/** Scene Phase 3: plan one camera rig / lens event into the camera's chains (values computed from time at evaluation). */
function planRig(doc: SceneDoc, key: string, e: SceneEvent, dur: number, ease: (x: number) => number, push: (obj: string, prop: string, seg: Seg) => void, props: Map<string, Map<string, Seg[]>>, shakes: Map<string, ShakeSeg[]>) {
  const args = isObj(e.args) ? e.args : {};
  const defs = sceneCameraDefs(doc), d = defs.find((x) => x.key === key) ?? defs[0];
  const chainAt = (prop: "position" | "target" | "fov", at: number): Val => evalChain(d[prop], props.get(key)?.get(prop) ?? [], at, (s) => {
    const to = s.to; return to && typeof to === "object" && !Array.isArray(to) ? (prop === "target" && "lookAt" in to && isVec3(to.lookAt) ? to.lookAt : d[prop]) : (to as Val);
  });
  const k01 = (time: number) => (dur > 0 ? ease(Math.min(1, Math.max(0, (time - e.at) / dur))) : 1);
  const live = (target: (time: number, env: ChainEnv, from: Val) => Val) => (from: Val, time: number, env: ChainEnv): Val => mix(from, target(time, env, from), k01(time));
  const subjectPoint = (v: unknown, env: ChainEnv, time: number): Vec3 | undefined => {
    if (isVec3(v)) return v;
    if (typeof v === "string" && objOf(doc, v)) { const p = env.positionAt(v, time), o = objOf(doc, v)!; return isCharacter(o) ? [p[0], p[1] + characterHeight(o) * 0.62, p[2]] : p; }
    return undefined;
  };
  switch (e.call) {
    case "focalLength": {
      const v = args.value;
      if (num(v) && v > 0) push(key, "fov", { at: e.at, dur, ease, to: focalToFov(v, num(d.lens?.sensor) && d.lens!.sensor! > 0 ? d.lens!.sensor! : 36) });
      return;
    }
    case "fStop": if (num(args.value) && args.value > 0) push(key, "fStop", { at: e.at, dur, ease, to: args.value }); return;
    case "focus": case "rackFocus": {
      const to = e.call === "focus" ? args.value : args.to, from = e.call === "rackFocus" ? args.from : undefined;
      const distTo = (v: unknown, time: number, env: ChainEnv, cur: Val): number => {
        if (num(v)) return v;
        if (typeof v === "string" && objOf(doc, v)) { const camP = evalChain(d.position, props.get(key)?.get("position") ?? [], time, (s) => s.to as Val, env) as Vec3; return dist(camP, focusPoint(doc, v, env.positionAt(v, time))); }
        return typeof cur === "number" ? cur : 6;
      };
      if (!(num(to) || (typeof to === "string" && objOf(doc, to)))) return;
      push(key, "focus", { at: e.at, dur, ease, to: 0, live: (f, time, env) => mix(from !== undefined ? distTo(from, time, env, f) : f, distTo(to, time, env, f), k01(time)) });
      return;
    }
    case "dolly": {
      const pts = Array.isArray(args.path) && args.path.length && args.path.every(isVec3) ? (args.path as Vec3[]) : isVec3(args.path) ? [args.path as Vec3] : undefined;
      if (pts) { push(key, "position", { at: e.at, dur, ease, to: pts[pts.length - 1], live: (f, time) => (dur > 0 ? splineAt([f as Vec3, ...pts], k01(time)) : pts[pts.length - 1]) }); return; }
      if (num(args.distance)) {
        const p0 = chainAt("position", e.at) as Vec3, t0 = chainAt("target", e.at) as Vec3;
        const v = sub3(t0, p0), n = Math.hypot(...v) || 1;
        push(key, "position", { at: e.at, dur, ease, to: add3(p0, v.map((x) => (x / n) * (args.distance as number)) as Vec3) });
      }
      return;
    }
    case "truck": case "crane": {
      if (!num(args.distance)) return;
      const p0 = chainAt("position", e.at) as Vec3, t0 = chainAt("target", e.at) as Vec3;
      let off: Vec3;
      if (e.call === "crane") off = [0, args.distance, 0];
      else { const v = sub3(t0, p0), h = Math.hypot(v[0], v[2]) || 1; off = [(-v[2] / h) * args.distance, 0, (v[0] / h) * args.distance]; }
      push(key, "position", { at: e.at, dur, ease, to: add3(p0, off) });
      push(key, "target", { at: e.at, dur, ease, to: add3(t0, off) });
      return;
    }
    case "orbit": {
      if (!num(args.to)) return;
      const toDeg = args.to, fromDeg = num(args.from) ? args.from : undefined;
      const centerAt = (time: number, env: ChainEnv): Vec3 => subjectPoint(args.target, env, time) ?? (chainAt("target", e.at) as Vec3);
      const posAt = (time: number, env: ChainEnv, from: Val): Vec3 => {
        const c0 = centerAt(e.at, env), f = from as Vec3;
        const r = num(args.radius) && args.radius > 0 ? args.radius : Math.hypot(f[0] - c0[0], f[2] - c0[2]) || 4;
        const h = num(args.height) ? args.height : f[1] - c0[1];
        const a0 = fromDeg ?? (Math.atan2(f[0] - c0[0], f[2] - c0[2]) * 180) / Math.PI;
        const a = ((a0 + (toDeg - a0) * k01(time)) * Math.PI) / 180, c = centerAt(time, env);
        return [c[0] + Math.sin(a) * r, c[1] + h, c[2] + Math.cos(a) * r];
      };
      push(key, "position", { at: e.at, dur, ease, to: 0, live: (f, time, env) => {
        // Glide onto the circle within the first half second when it starts somewhere else.
        const p = posAt(time, env, f), g = Math.min(1, (time - e.at) / 0.5);
        return g < 1 ? mix(f, p, g * g * (3 - 2 * g)) : p;
      } });
      push(key, "target", { at: e.at, dur, ease, to: 0, live: (f, time, env) => mix(f, centerAt(time, env), Math.min(1, (time - e.at) / 0.5)) });
      return;
    }
    case "follow": {
      const subj = typeof args.target === "string" && objOf(doc, args.target) ? args.target : undefined;
      if (!subj) return;
      const damp = num(args.damping) && args.damping >= 0 ? args.damping : 0.4;
      const span = dur > 0 ? dur : Infinity;
      // Smoothed subject position: a weighted look-back over its path (no state between frames).
      const smooth = (time: number, env: ChainEnv): Vec3 => {
        if (damp <= 0) return env.positionAt(subj, time);
        let w = 0; const acc: Vec3 = [0, 0, 0];
        for (let j = 0; j < 8; j++) { const at = Math.max(e.at, time - (j * damp) / 4), k = Math.exp(-j / 2), p = env.positionAt(subj, at); acc[0] += p[0] * k; acc[1] += p[1] * k; acc[2] += p[2] * k; w += k; }
        return [acc[0] / w, acc[1] / w, acc[2] / w];
      };
      push(key, "position", { at: e.at, dur: span, ease, to: 0, live: (f, time, env) => {
        const off: Vec3 = isVec3(args.offset) ? args.offset : sub3(f as Vec3, env.positionAt(subj, e.at));
        const g = Math.min(1, (time - e.at) / 0.6);
        return mix(f, add3(smooth(time, env), off), g * g * (3 - 2 * g));
      } });
      push(key, "target", { at: e.at, dur: span, ease, to: 0, live: (f, time, env) => mix(f, subjectPoint(subj, env, time)!, Math.min(1, (time - e.at) / 0.6)) });
      return;
    }
    case "handheld": {
      let l = shakes.get(key); if (!l) shakes.set(key, (l = []));
      for (const x of l) if (x.end > e.at) x.end = e.at; // a new handheld (or amplitude 0) ends the one before
      l.push({ at: e.at, end: dur > 0 ? e.at + dur : Infinity, amp: num(args.amplitude) && args.amplitude >= 0 ? Math.min(2, args.amplitude) : 0.03, freq: num(args.frequency) && args.frequency > 0 ? Math.min(20, args.frequency) : 1.2, seed: `${key}:${args.seed ?? e.at}` });
      return;
    }
    case "frame": {
      const subj = typeof args.subject === "string" && objOf(doc, args.subject) ? args.subject : undefined;
      if (!subj) return;
      const shot = (SHOT_SIZES as readonly string[]).includes(String(args.shot)) ? args.shot as SceneShotSize : "medium";
      const angle = (SHOT_ANGLES as readonly string[]).includes(String(args.angle)) ? args.angle as SceneShotAngle : "front";
      const height = (SHOT_HEIGHTS as readonly string[]).includes(String(args.height)) ? args.height as SceneShotHeight : "eye";
      // Framed where the subject is when the move ends, at the camera's fov then.
      const pose = (env: ChainEnv) => { const end = e.at + dur; return framePose(env.positionAt(subj, end), env.heightOf(subj), env.rotationAt(subj, end)[1], env.fovAt(key, end), shot, angle, height); };
      push(key, "position", { at: e.at, dur, ease, to: 0, live: live((_t, env) => pose(env).position) });
      push(key, "target", { at: e.at, dur, ease, to: 0, live: live((_t, env) => pose(env).target) });
      return;
    }
  }
}

/** Scene Phase 3: a lens (focal length, sensor, focus, f-stop). */
function validateLens(v: unknown, p: string, doc: SceneDoc, err: (path: string, m: string) => void) {
  if (!isObj(v)) { err(p, "must be { focalLength, sensor, focus, fStop }."); return; }
  for (const [k, x] of Object.entries(v)) {
    if (k === "focalLength") { if (!(num(x) && x >= 4 && x <= 1200)) err(`${p}.focalLength`, "must be millimetres from 4 to 1200."); }
    else if (k === "sensor") { if (!(num(x) && x >= 4 && x <= 100)) err(`${p}.sensor`, "must be the sensor width in millimetres, 4 to 100 (36 = full frame)."); }
    else if (k === "fStop") { if (!(num(x) && x >= 0.7 && x <= 64)) err(`${p}.fStop`, "must be an f-stop from 0.7 to 64."); }
    else if (k === "focus") { if (!(num(x) && x > 0) && !(typeof x === "string" && objOf(doc, x))) err(`${p}.focus`, "must be a distance above 0 or an object id."); }
    else err(`${p}.${k}`, "is not a lens field (focalLength, sensor, focus, fStop).");
  }
}
/** Scene Phase 3: world.cameras. */
function validateCameras(doc: SceneDoc, err: (path: string, m: string) => void) {
  const w = doc.world as Record<string, unknown>;
  if (!Array.isArray(w.cameras)) { err("world.cameras", "must be a list of { id, name?, position, lookAt, fov?, lens? }."); return; }
  const seen = new Set<string>();
  const objIds = new Set((Array.isArray(doc.objects) ? doc.objects : []).filter(isObj).map((o) => o.id));
  const lightIds = new Set((Array.isArray(w.lights) ? w.lights : []).filter(isObj).map((l) => l.id).filter((x): x is string => typeof x === "string"));
  w.cameras.forEach((c, i) => {
    const p = `world.cameras[${i}]`;
    if (!isObj(c)) { err(p, "must be an object."); return; }
    if (typeof c.id !== "string" || !ID_RE.test(c.id)) err(`${p}.id`, "needs an \"id\" that starts with a letter and uses letters, digits, \"_\" or \"-\".");
    else if (c.id === SCENE_CAMERA) err(`${p}.id`, `"${SCENE_CAMERA}" is the default camera (world.camera).`);
    else if (seen.has(c.id)) err(`${p}.id`, `"${c.id}" is used twice.`);
    else if (objIds.has(c.id) || lightIds.has(c.id) || SCENE_LOOK_IDS.includes(c.id)) err(`${p}.id`, `"${c.id}" is already the id of an object, a light or post / fog / sky.`);
    else seen.add(c.id);
    if (c.name !== undefined && typeof c.name !== "string") err(`${p}.name`, "must be a string.");
    if (c.fov !== undefined && !(num(c.fov) && c.fov > 1 && c.fov < 179)) err(`${p}.fov`, "must be a number of degrees between 1 and 179.");
    for (const k of ["position", "lookAt"] as const) if (c[k] !== undefined && !isVec3(c[k])) err(`${p}.${k}`, "must be [x, y, z] numbers.");
    if (c.lens !== undefined) validateLens(c.lens, `${p}.lens`, doc, err);
    for (const k of Object.keys(c)) if (!["id", "name", "position", "lookAt", "fov", "lens"].includes(k)) err(`${p}.${k}`, "is not a camera field (id, name, position, lookAt, fov, lens).");
  });
}
/** Scene Phase 3: shots. */
function validateShots(doc: SceneDoc, err: (path: string, m: string) => void, warn: (path: string, m: string) => void) {
  const s = (doc as unknown as Record<string, unknown>).shots;
  if (!Array.isArray(s)) { err("shots", "\"shots\" must be a list of { at, camera, name? }."); return; }
  const cams = sceneCameraDefs(doc).map((c) => c.id);
  let last = -1;
  s.forEach((x, i) => {
    const p = `shots[${i}]`;
    if (!isObj(x)) { err(p, "must be { at, camera, name? }."); return; }
    if (!num(x.at) || x.at < 0) err(`${p}.at`, "must be a number of seconds ≥ 0.");
    else { if (x.at < last) warn(`${p}.at`, "is earlier than the shot before; shots are taken in time order."); last = x.at; }
    if (typeof x.camera !== "string" || !cams.includes(x.camera)) err(`${p}.camera`, `must be a camera id (${cams.join(", ")}).`);
    if (x.name !== undefined && typeof x.name !== "string") err(`${p}.name`, "must be a string.");
  });
  if (s.length && isObj(s[0]) && num(s[0].at) && s[0].at > 0) warn("shots[0].at", "The first shot starts after 0 s; the default camera is seen before it.");
}
/** Scene Phase 3: a camera rig / lens event. */
function validateRig(doc: SceneDoc, e: SceneEvent, args: Record<string, unknown>, p: string, objects: Map<string, Record<string, unknown>>, err: (path: string, m: string) => void, warn: (path: string, m: string) => void) {
  const rig = SCENE_CAMERA_RIGS[e.call];
  for (const k of Object.keys(args)) if (!rig.args.includes(k)) err(`${p}.args.${k}`, `${e.call} takes ${rig.args.join(", ")}.`);
  const obj = (v: unknown) => typeof v === "string" && objects.has(v);
  const needDof = () => { const post = isObj(doc.world) && isObj(doc.world.post) ? doc.world.post : undefined; if (!(post && (post.dof === true || isObj(post.dof)))) warn(`${p}.call`, `world.post.dof is off, so "${e.call}" changes nothing you can see.`); };
  switch (e.call) {
    case "focalLength": if (!(num(args.value) && args.value >= 4 && args.value <= 1200)) err(`${p}.args.value`, "must be millimetres from 4 to 1200."); break;
    case "fStop": if (!(num(args.value) && args.value >= 0.7 && args.value <= 64)) err(`${p}.args.value`, "must be an f-stop from 0.7 to 64."); else needDof(); break;
    case "focus": if (!(num(args.value) && args.value > 0) && !obj(args.value)) err(`${p}.args.value`, "must be a distance above 0 or an object id."); else needDof(); break;
    case "rackFocus":
      if (!(num(args.to) && args.to > 0) && !obj(args.to)) err(`${p}.args.to`, "must be a distance above 0 or an object id.");
      if (args.from !== undefined && !(num(args.from) && args.from > 0) && !obj(args.from)) err(`${p}.args.from`, "must be a distance above 0 or an object id.");
      needDof();
      break;
    case "dolly":
      if (args.path === undefined && args.distance === undefined) err(`${p}.args`, "dolly needs path (points) or distance.");
      if (args.path !== undefined && !(isVec3(args.path) || (Array.isArray(args.path) && args.path.length > 0 && args.path.length <= 64 && args.path.every(isVec3)))) err(`${p}.args.path`, "must be a point or a list of points [x, y, z] (at most 64).");
      if (args.distance !== undefined && !num(args.distance)) err(`${p}.args.distance`, "must be a number of units.");
      break;
    case "truck": case "crane": if (!num(args.distance)) err(`${p}.args.distance`, "must be a number of units."); break;
    case "orbit":
      if (!num(args.to)) err(`${p}.args.to`, "must be the end angle in degrees.");
      if (args.from !== undefined && !num(args.from)) err(`${p}.args.from`, "must be an angle in degrees.");
      if (args.target !== undefined && !isVec3(args.target) && !obj(args.target)) err(`${p}.args.target`, "must be an object id or [x, y, z].");
      if (args.radius !== undefined && !(num(args.radius) && args.radius > 0)) err(`${p}.args.radius`, "must be a number above 0.");
      if (args.height !== undefined && !num(args.height)) err(`${p}.args.height`, "must be a number.");
      if (!(num(e.dur) && e.dur > 0)) warn(`${p}.dur`, "An orbit without dur jumps to its end angle.");
      break;
    case "follow":
      if (!obj(args.target)) err(`${p}.args.target`, "must be an object id.");
      if (args.offset !== undefined && !isVec3(args.offset)) err(`${p}.args.offset`, "must be [x, y, z] numbers.");
      if (args.damping !== undefined && !(num(args.damping) && args.damping >= 0 && args.damping <= 5)) err(`${p}.args.damping`, "must be seconds from 0 to 5.");
      break;
    case "handheld":
      if (args.amplitude !== undefined && !(num(args.amplitude) && args.amplitude >= 0 && args.amplitude <= 2)) err(`${p}.args.amplitude`, "must be units from 0 to 2.");
      if (args.frequency !== undefined && !(num(args.frequency) && args.frequency > 0 && args.frequency <= 20)) err(`${p}.args.frequency`, "must be Hz above 0, at most 20.");
      if (args.seed !== undefined && !num(args.seed) && typeof args.seed !== "string") err(`${p}.args.seed`, "must be a number or text.");
      break;
    case "frame":
      if (!obj(args.subject)) err(`${p}.args.subject`, "must be an object id.");
      if (args.shot !== undefined && !(SHOT_SIZES as readonly string[]).includes(String(args.shot))) err(`${p}.args.shot`, `must be one of ${SHOT_SIZES.join(", ")}.`);
      if (args.angle !== undefined && !(SHOT_ANGLES as readonly string[]).includes(String(args.angle))) err(`${p}.args.angle`, `must be one of ${SHOT_ANGLES.join(", ")}.`);
      if (args.height !== undefined && !(SHOT_HEIGHTS as readonly string[]).includes(String(args.height))) err(`${p}.args.height`, `must be one of ${SHOT_HEIGHTS.join(", ")}.`);
      break;
  }
}

/** Scene Phase 2: whether `call` is handled as a character call on a character object. */
const isCharacterCall = (call: string) => !!SCENE_CHARACTER_CALLS[call] || call === "play" || call === "stop";

/**
 * Scene Phase 2: a character at `t`. Layers (bottom to top): the base — `play` clips, else the idle clip — blended
 * into walking / running by speed (the cycle's time is the distance walked over its stride, so feet don't slide),
 * then the sit pose by its weight, then gestures on the upper body. Look: the latest lookAt event's target (an
 * object, a point or the camera, followed live), blending from the previous one over the event's dur. Expressions:
 * the object's own, their events, automatic blinks and the visemes of a running speak event.
 *
 * Scene Phase 9 (#364): the mood in force picks the idle, walk, talk and sit variants (crossfading over the mood
 * event's dur) and adds its posture; with `acting`, turns in place add steps, pickUp bends down for low objects, the
 * eyes lead the head on lookAt (with small seeded movements and a blink on big gaze shifts), hands reach for their
 * targets, the ground under the feet goes to the page's foot IK and the expressive face gets its channels.
 */
function characterStateAt(doc: SceneDoc, o: SceneObject & { character: SceneCharacter }, plan: Plan, t: number, positionAt: (id: string, at: number) => Vec3, cameraPos: Vec3, pos: Vec3, yaw: number): SceneCharacterState {
  const ch = o.character, cp = plan.chars.get(o.id), scale = characterHeight(o) / 1.7, h = characterHeight(o);
  const ac = actingOf(ch);
  const layers: SceneCharacterLayer[] = [];
  const layer = (clip: string, time: number, weight: number, loop?: SceneLoop, mask?: "full" | "upper") => {
    const info = sceneClipInfo(doc, clip);
    if (weight > 1e-4) layers.push({ clip, time: Math.max(0, time), weight: Math.min(1, weight), loop: loop ?? info.loop, mask: mask ?? info.mask });
  };
  // Phase 9: the mood at a time — the latest mood event (crossfading from the one before over its dur), else character.mood.
  const mood0: SceneMood = isMood(ch.mood) ? ch.mood : "neutral";
  const moods = cp?.moods ?? [];
  const moodAt = (at: number): { cur: SceneMood; prev: SceneMood; k: number } => {
    let i = -1;
    for (let j = 0; j < moods.length; j++) if (moods[j].at <= at) i = j;
    if (i < 0) return { cur: mood0, prev: mood0, k: 1 };
    const m = moods[i], x = Math.min(1, Math.max(0, (at - m.at) / m.dur));
    return { cur: m.mood, prev: i > 0 ? moods[i - 1].mood : mood0, k: x * x * (3 - 2 * x) };
  };
  const md = moodAt(t);
  // A library clip the character names keeps playing (moods then change only its posture and face).
  const lib = (v: unknown) => (typeof v === "string" && v && !BUILTIN_CLIPS[v] ? v : undefined);
  const own = (v: unknown, d: string) => (typeof v === "string" && v ? v : d);
  const idleOf = (m: SceneMood) => lib(ch.idle) ?? (m !== "neutral" ? MOOD_SPECS[m].idle : own(ch.idle, "idle"));
  // Base: play / stop clips (with their fades), filled up with idling.
  for (const a of animationAt(o, plan.anims.get(o.id) ?? [], t)) layer(a.clip, a.time, a.weight, a.loop, "full");
  const used = layers.reduce((s, l) => s + l.weight, 0);
  if (used < 1) {
    const rest = 1 - used, a = idleOf(md.prev), b = idleOf(md.cur);
    if (a === b || md.k >= 1) layer(b, t, rest, "repeat", "full");
    else { layer(a, t, rest * (1 - md.k), "repeat", "full"); layer(b, t, rest * md.k, "repeat", "full"); }
  }
  const scaleAll = (k: number) => { for (const l of layers) l.weight *= k; };
  // Walking / running: the latest walk that has started, until it ends or a later move of the position cuts it.
  const walk = cp?.walks.filter((x) => x.at <= t).pop();
  let walking = false;
  if (walk) {
    const later = (plan.props.get(o.id)?.get("position") ?? []).find((s) => s.at > walk.at);
    const end = Math.min(walk.at + walk.total, later ? later.at : Infinity);
    if (t < end) {
      walking = true;
      const { d, speed } = walk.prof.at(t - walk.at);
      const wm = walk.mood ?? moodAt(walk.at).cur;
      const clip = walk.run ? own(ch.run, "run") : lib(ch.walk) ?? (wm !== "neutral" ? MOOD_SPECS[wm].walk : own(ch.walk, "walk"));
      const info = sceneClipInfo(doc, clip);
      const x = Math.min(1, speed / (walk.speed * 0.35)), ww = x * x * (3 - 2 * x);
      scaleAll(1 - ww);
      layer(clip, (d / (info.stride * scale)) * info.length, ww, "repeat", "full");
    }
  }
  // Phase 9: small steps while turning in place (not while walking).
  if (!walking) for (const tr of cp?.turns ?? []) {
    if (t < tr.at || t > tr.at + tr.dur) continue;
    const w = Math.sin((Math.PI * (t - tr.at)) / tr.dur) * Math.min(1, Math.abs(tr.deg) / 40) * 0.85;
    if (w > 1e-4) { scaleAll(1 - w); layer("turnStep", (t - tr.at) * Math.max(1, 0.8 / Math.max(0.3, tr.dur)), w, "repeat", "full"); }
  }
  // Phase 9: full-body one-shots (bending down to pick something up).
  for (const a of cp?.actions ?? []) {
    if (t < a.at || t >= a.at + a.dur) continue;
    const f = a.fade > 0 ? Math.min(1, (t - a.at) / a.fade, (a.at + a.dur - t) / a.fade) : 1;
    scaleAll(1 - f); layer(a.clip, t - a.at, f, "once", "full");
  }
  const sitSegs = plan.props.get(o.id)?.get("sit");
  const sit = sitSegs ? (evalChain(0, sitSegs, t, (s) => s.to as Val) as number) : 0;
  if (sit > 0) { scaleAll(1 - sit); layer((cp?.sits ?? []).filter((x) => x.at <= t).pop()?.clip ?? "sit", 0, sit, "once", "full"); }
  for (const g of cp?.gestures ?? []) {
    if (t < g.at || t >= g.at + g.dur) continue;
    const f = g.fade > 0 ? Math.min(1, (t - g.at) / g.fade, (g.at + g.dur - t) / g.fade) : 1;
    const gm = g.clip === "talk" ? moodAt(g.at).cur : "neutral";
    layer(gm !== "neutral" ? MOOD_SPECS[gm].talk : g.clip, t - g.at, f, undefined, "upper");
  }
  // Phase 9: the mood's posture, crossfading with the mood.
  let posture: SceneCharacterState["posture"];
  {
    const pa = MOOD_SPECS[md.prev].posture, pb = MOOD_SPECS[md.cur].posture;
    for (const b of new Set([...Object.keys(pa), ...Object.keys(pb)]) as Set<HumanBone>) {
      const va = pa[b] ?? [0, 0, 0], vb = pb[b] ?? [0, 0, 0];
      const v = [0, 1, 2].map((i) => Math.round(lerp(va[i], vb[i], md.k) * 100) / 100) as Vec3;
      if (v.some((x) => x !== 0)) (posture ??= {})[b] = v;
    }
  }
  // Look: targets followed live; a character's head height for a character target.
  const resolve = (tg: Vec3 | string): Vec3 => {
    if (tg === SCENE_CAMERA) return cameraPos;
    if (typeof tg !== "string") return tg;
    const p = positionAt(tg, t), other = objOf(doc, tg);
    return isCharacter(other) ? [p[0], p[1] + characterHeight(other) * 0.92, p[2]] : p;
  };
  const head: Vec3 = [pos[0], pos[1] + h * 0.92, pos[2]];
  const ahead: Vec3 = [head[0] + Math.sin((yaw * Math.PI) / 180) * 3, head[1], head[2] + Math.cos((yaw * Math.PI) / 180) * 3];
  let look: SceneCharacterState["look"];
  let eyes: SceneCharacterState["eyes"];
  let gaze = 0;
  const looks = cp?.looks ?? [];
  let li = -1;
  for (let i = 0; i < looks.length; i++) if (looks[i].at <= t) li = i;
  if (li >= 0) {
    const cur = looks[li], prev = looks[li - 1];
    const lin = cur.dur > 0 ? Math.min(1, Math.max(0, (t - cur.at) / cur.dur)) : 1;
    // Phase 9 (acting.eyes): the eyes get there first (in about 0.15 s); the head starts a beat later and settles after.
    const kk = cur.ease(ac.eyes ? Math.min(1, Math.max(0, (t - cur.at - 0.06) / (Math.max(cur.dur, 0.25) + 0.12))) : lin);
    const to = resolve(cur.target);
    const from = prev && prev.weight > 0 ? resolve(prev.target) : to;
    const w0 = prev ? prev.weight : 0;
    const weight = lerp(w0, cur.weight, kk);
    if (weight > 1e-4) look = { target: [lerp(from[0], to[0], kk), lerp(from[1], to[1], kk), lerp(from[2], to[2], kk)], weight };
    if (ac.eyes) {
      const x = Math.min(1, Math.max(0, (t - cur.at) / Math.min(0.15, Math.max(0.05, cur.dur || 0.15)))), ke = x * x * (3 - 2 * x);
      const ew = lerp(w0, cur.weight, ke);
      eyes = { ...(ew > 1e-4 ? { target: [lerp(from[0], to[0], ke), lerp(from[1], to[1], ke), lerp(from[2], to[2], ke)] as Vec3 } : {}), weight: Math.round(ew * 1e4) / 1e4, offset: eyeDartAt(o.id, t) };
      // A blink when the gaze swings far (more than 25°).
      const dirOf = (p: Vec3, w: number): Vec3 => { const q = w > 0 ? p : ahead, d = [q[0] - head[0], q[1] - head[1], q[2] - head[2]], n = Math.hypot(d[0], d[1], d[2]) || 1; return [d[0] / n, d[1] / n, d[2] / n]; };
      const a = dirOf(from, prev && prev.weight > 0 ? 1 : 0), b = dirOf(to, cur.weight);
      if (Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) > (25 * Math.PI) / 180) gaze = gazeBlink(t - cur.at - 0.02);
    }
  }
  if (ac.eyes && !eyes) eyes = { weight: 0, offset: eyeDartAt(o.id, t) };
  // Expressions: the object's own (or its starting mood's), their events, blinks and visemes; blended ones mixed in.
  const ex: Partial<Record<SceneExpression, number>> = {};
  const ownEx = isObj(ch.expressions) ? ch.expressions : {};
  const moodFace = MOOD_SPECS[mood0].face;
  for (const name of SCENE_EXPRESSIONS) {
    const b0 = num(ownEx[name]) ? Math.min(1, Math.max(0, ownEx[name] as number)) : moodFace[name] ?? 0;
    const segs = plan.props.get(o.id)?.get(`expr:${name}`);
    const v = segs ? (evalChain(b0, segs, t, (s) => s.to as Val) as number) : b0;
    if (v > 1e-4) ex[name] = v;
  }
  if (ch.blink !== false) { const bl = Math.max(blinkAt(o.id, t), gaze); if (bl > (ex.blink ?? 0)) ex.blink = bl; }
  for (const s of cp?.speech ?? []) {
    if (t < s.at || t > s.at + s.dur + 0.3) continue;
    const vis = s.blend ? visemesBlendAt(s.keys, t - s.at) : visemesAt(s.keys, t - s.at, s.dur);
    for (const [v, x] of Object.entries(vis) as [SceneViseme, number][]) if (x > (ex[v] ?? 0)) ex[v] = x;
  }
  const mixed = mixExpressions(ex) as Partial<Record<SceneExpression, number>>;
  for (const k2 of Object.keys(mixed) as SceneExpression[]) mixed[k2] = Math.round(mixed[k2]! * 1e4) / 1e4;
  // Phase 9: hands reaching (the latest reach of each hand, blending from the one before).
  let hands: SceneCharacterState["hands"];
  const reachPoint = (tg: ReachTarget): Vec3 => {
    if (isVec3(tg)) return tg;
    if (typeof tg === "string") { const p = positionAt(tg, t), other = objOf(doc, tg); return isCharacter(other) ? [p[0], p[1] + characterHeight(other) * 0.62, p[2]] : p; }
    const [a, b] = tg.between, pa = positionAt(a, t), pb = positionAt(b, t), oa = objOf(doc, a), ob = objOf(doc, b);
    const hh = Math.min(oa ? characterHeight(oa) : 1.7, ob ? characterHeight(ob) : 1.7);
    return [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2 + hh * 0.58, (pa[2] + pb[2]) / 2];
  };
  for (const hand of ["right", "left"] as const) {
    const list = (cp?.reaches ?? []).filter((r) => r.hand === hand && r.at <= t);
    const cur = list[list.length - 1], prev = list[list.length - 2];
    if (!cur) continue;
    const x = Math.min(1, Math.max(0, (t - cur.at) / cur.dur)), k = x * x * (3 - 2 * x);
    const w = lerp(prev ? prev.weight : 0, cur.weight, k);
    if (w < 1e-4) continue;
    const to = reachPoint(cur.target), from = prev && prev.weight > 0 ? reachPoint(prev.target) : to;
    (hands ??= []).push({ hand, target: [0, 1, 2].map((i) => Math.round(lerp(from[i], to[i], k) * 1e4) / 1e4) as Vec3, weight: Math.round(w * 1e4) / 1e4, mode: cur.weight > 0 || !prev ? cur.mode : prev.mode });
  }
  return {
    height: h, layers: layers.filter((l) => l.weight > 1e-4), ...(look ? { look } : {}), expressions: mixed,
    ...(md.cur !== "neutral" ? { mood: md.cur } : {}), ...(posture ? { posture } : {}),
    ...(ac.feet ? { ground: groundPlane(doc, pos) } : {}), ...(eyes ? { eyes } : {}), ...(hands ? { hands } : {}),
    ...(ac.face ? { face: faceChannels(ex) } : {}),
  };
}

/** Scene Phase 9 (#364): the ground under a point for foot IK — the terrain's height and slope there when the point is on it, else flat at the point's height. */
function groundPlane(doc: SceneDoc, p: Vec3): { y: number; gx: number; gz: number } {
  const g = hasTerrain(doc) ? terrainAt(doc, p[0], p[2]) : undefined;
  const r = (n: number) => Math.round(n * 1e4) / 1e4;
  if (!g || Math.abs(g.y - p[1]) > 0.05) return { y: r(p[1]), gx: 0, gz: 0 };
  const e = 0.25, at = (x: number, z: number) => terrainAt(doc, x, z)?.y ?? g.y;
  return { y: r(g.y), gx: r((at(p[0] + e, p[2]) - at(p[0] - e, p[2])) / (2 * e)), gz: r((at(p[0], p[2] + e) - at(p[0], p[2] - e)) / (2 * e)) };
}

/** Scene Phase 9: a character with acting.ground stands on the terrain wherever it goes (when it was placed on it). */
const terrainDocs = new WeakMap<SceneDoc, boolean>(), snapDocs = new WeakMap<SceneDoc, WeakMap<SceneObject, boolean>>();
/** Whether a document has a terrain (cached per document: documents are not mutated). */
const hasTerrain = (doc: SceneDoc) => {
  let v = terrainDocs.get(doc);
  if (v === undefined) terrainDocs.set(doc, (v = (Array.isArray(doc.objects) ? doc.objects : []).some((x) => isObj(x) && isObj(x.terrain))));
  return v;
};
function groundSnap(doc: SceneDoc, o: SceneObject, p: Vec3): Vec3 {
  if (!isCharacter(o) || !hasTerrain(doc)) return p;
  let snaps = snapDocs.get(doc);
  if (!snaps) snapDocs.set(doc, (snaps = new WeakMap()));
  let on = snaps.get(o);
  if (on === undefined) {
    const base = objBase(o).position, g0 = actingOf(o.character).ground ? terrainAt(doc, base[0], base[2]) : undefined;
    snaps.set(o, (on = !!g0 && Math.abs(base[1] - g0.y) <= 0.5));
  }
  if (!on) return p;
  const g = terrainAt(doc, p[0], p[2]);
  return g ? [p[0], Math.round(g.y * 1e4) / 1e4, p[2]] : p;
}

/**
 * The scene at clip-local second `t`: camera and every object's base properties. Pure and deterministic: the result
 * depends only on `doc` and `t`. Invalid events and fields are skipped (see `validateScene` for the messages).
 */
export function stateAt(source: SceneDoc, t: number): SceneState {
  // Scene Phase 10 (#365): a style preset fills in the look it sets (the same document when there is none).
  const doc = styledDoc(source);
  const plan = planOf(doc);
  const time = num(t) ? Math.max(0, t) : 0;
  const objs = (Array.isArray(doc.objects) ? doc.objects : []).filter((o) => isObj(o) && typeof o.id === "string" && o.id !== SCENE_CAMERA);
  let depth = 0;
  const positionAt = (id: string, at: number): Vec3 => {
    const o = objOf(doc, id);
    if (!o || depth > 8) return o ? objBase(o).position : [0, 0, 0];
    depth++;
    try {
      return groundSnap(doc, o, evalChain(objBase(o).position, plan.props.get(id)?.get("position") ?? [], at, (s) => {
        const to = s.to;
        // Scene Phase 2: a seat is where its object is when the move ends.
        if (to && typeof to === "object" && !Array.isArray(to) && "pointOf" in to) { const p = positionAt(to.pointOf, s.at + s.dur); return [p[0], to.y, p[2]]; }
        return to as Val;
      }) as Vec3);
    } finally { depth--; }
  };
  const w = isObj(doc.world) ? doc.world : {};
  // Scene Phase 3: rotations and heights for camera rigs (frame, follow), and every camera's pose at any time.
  const rotationAt = (id: string, at: number): Vec3 => {
    const o = objOf(doc, id);
    if (!o) return [0, 0, 0];
    return evalChain(objBase(o).rotation, plan.props.get(id)?.get("rotation") ?? [], at, (s) => {
      const to = s.to;
      if (to && typeof to === "object" && !Array.isArray(to) && "lookAt" in to) { const r = lookRotation(positionAt(id, s.at + s.dur), typeof to.lookAt === "string" ? positionAt(to.lookAt, s.at + s.dur) : to.lookAt, objBase(o).rotation); return to.yawOnly ? [0, r[1], 0] : r; }
      return Array.isArray(to) || typeof to !== "object" ? (to as Val) : objBase(o).rotation;
    }) as Vec3;
  };
  const heightOf = (id: string): number => { const o = objOf(doc, id); return o ? objectHeight(o) : 1; };
  const camDefs = sceneCameraDefs(doc);
  const fovAt = (key: string, at: number): number => { const d = camDefs.find((x) => x.key === key) ?? camDefs[0]; return evalChain(d.fov, plan.props.get(key)?.get("fov") ?? [], at, (s) => s.to as Val) as number; };
  const env: ChainEnv = { positionAt, rotationAt, heightOf, fovAt };
  const camPose = (d: (typeof camDefs)[number]) => {
    const segs = plan.props.get(d.key);
    const resolveTarget = (s: Seg): Val => { const to = s.to; return to && typeof to === "object" && !Array.isArray(to) && "lookAt" in to ? positionAt(String(to.lookAt), s.at + s.dur) : (to as Val); };
    const pose = {
      fov: evalChain(d.fov, segs?.get("fov") ?? [], time, (s) => s.to as Val, env) as number,
      position: evalChain(d.position, segs?.get("position") ?? [], time, (s) => s.to as Val, env) as Vec3,
      target: evalChain(d.target, segs?.get("target") ?? [], time, resolveTarget, env) as Vec3,
    };
    // Handheld: seeded noise added on top, ramping in and out over 0.4 s.
    const sh = (plan.shakes.get(d.key) ?? []).filter((x) => x.at <= time && time < x.end).pop();
    if (sh && sh.amp > 0) {
      const env2 = Math.min(1, (time - sh.at) / 0.4, Number.isFinite(sh.end) ? (sh.end - time) / 0.4 : 1);
      const a = shake(sh.seed, time, sh.freq), b = shake(`${sh.seed}:aim`, time, sh.freq * 0.8);
      pose.position = [0, 1, 2].map((i) => pose.position[i] + a[i] * sh.amp * env2) as Vec3;
      pose.target = [0, 1, 2].map((i) => pose.target[i] + b[i] * sh.amp * 0.6 * env2) as Vec3;
    }
    // Lens: focus (a distance, or an object followed) and f-stop.
    const focusSegs = segs?.get("focus");
    const focus0 = d.lens?.focus;
    let focus: number | undefined;
    if (focusSegs || focus0 !== undefined) {
      const base = typeof focus0 === "string" ? dist(pose.position, focusPoint(doc, focus0, positionAt(focus0, time))) : num(focus0) ? focus0 : 6;
      focus = evalChain(base, focusSegs ?? [], time, (s) => s.to as Val, env) as number;
    }
    const fSegs = segs?.get("fStop");
    const fStop = fSegs || num(d.lens?.fStop) ? evalChain(num(d.lens?.fStop) ? d.lens!.fStop! : 2.8, fSegs ?? [], time, (s) => s.to as Val, env) as number : undefined;
    return { ...pose, focus, fStop };
  };
  const shots = sceneShots(doc);
  const activeId = shots.filter((x) => x.at <= time).pop()?.camera ?? SCENE_CAMERA;
  const activeDef = camDefs.find((x) => x.id === activeId) ?? camDefs[0];
  const activePose = camPose(activeDef);
  const camera = { fov: activePose.fov, position: activePose.position, target: activePose.target };
  const multi = camDefs.length > 1 || shots.length > 0;
  const objects = objs.map((o): SceneObjectState => {
    const b = objBase(o), segs = plan.props.get(o.id);
    const prop = <K extends ScenePropName>(k: K): SceneProps[K] => {
      const list = segs?.get(k);
      if (!list) return b[k];
      return evalChain(b[k], list, time, (s) => {
        const to = s.to;
        if (to && typeof to === "object" && !Array.isArray(to)) {
          const end = s.at + s.dur;
          if ("pointOf" in to) { const p = positionAt(to.pointOf, end); return [p[0], to.y, p[2]]; }
          // lookAt: face the target from where both are when the event ends (turnTo: yaw only).
          const self = positionAt(o.id, end);
          const target = typeof to.lookAt === "string" ? positionAt(to.lookAt, end) : to.lookAt;
          const r = lookRotation(self, target, b.rotation);
          return to.yawOnly ? [0, r[1], 0] : r;
        }
        return to;
      }) as SceneProps[K];
    };
    const out: SceneObjectState = { id: o.id, position: groundSnap(doc, o, prop("position")), rotation: prop("rotation"), scale: prop("scale"), visible: prop("visible"), opacity: prop("opacity"), color: prop("color") };
    // Scene Phase 2: characters (pose layers, look, expressions) and objects held in a hand.
    if (isCharacter(o)) out.character = characterStateAt(doc, o, plan, time, positionAt, camera.position, out.position, out.rotation[1]);
    const hs = plan.holds.get(o.id);
    if (hs) { let last: HoldSeg | undefined; for (const h of hs) if (h.at <= time) last = h; if (last && !last.drop && last.by) out.held = { by: last.by, hand: last.hand ?? "right" }; }
    if (typeof o.model === "string" && o.model) {
      out.animation = animationAt(o, plan.anims.get(o.id) ?? [], time);
      const ev = plan.nodes.get(o.id) ?? [];
      if (ev.length || (isObj(o.nodes) && !nodesProblem(o.nodes))) {
        let n: Record<string, boolean> = isObj(o.nodes) && !nodesProblem(o.nodes) ? { ...o.nodes } : {};
        for (const x of ev) if (x.at <= time) n = { ...n, ...x.nodes };
        out.nodes = n;
      }
    }
    return out;
  });
  const background = isSceneColor(w.background) ? w.background : SCENE_DEFAULTS.background;
  // Scene Phase 1 (#350): lights, post, fog and sky: each property is a chain like an object's.
  const lookChain = (key: string, prop: string, base: unknown): unknown => {
    const segs = plan.props.get(key)?.get(prop);
    if (!segs || base === undefined) return base;
    return evalChain(base as Val, segs, time, (s) => {
      const to = s.to;
      return to && typeof to === "object" && !Array.isArray(to) && "lookAt" in to ? positionAt(String(to.lookAt), s.at + s.dur) : (to as Val);
    });
  };
  const resolveGroup = <T extends object>(key: string, base: T | undefined, kind: SceneLookTarget): T | undefined => {
    if (!base) return undefined;
    const out = { ...base } as Record<string, unknown>;
    for (const c of Object.values(SCENE_LOOK_CALLS[kind])) {
      const b = getLookProp(out, c.prop);
      if (b !== undefined) setLookProp(out, c.prop, lookChain(key, c.prop, b));
    }
    return out as T;
  };
  // An object with the id "post", "fog" or "sky" takes those events (old scenes), so the world's one has none.
  const lookKey = (id: string) => (objOf(doc, id) ? `\u0002${id}` : `\u0001${id}`);
  const sky = resolveGroup(lookKey("sky"), skyBase(w), "sky");
  const own = Array.isArray(w.lights) ? w.lights.filter(isObj) : [];
  const drawn = (own.length ? own : SCENE_DEFAULT_LIGHTS) as SceneLight[];
  const lights = drawn.map((l): SceneLightState => {
    const live = typeof l.id === "string" && !objOf(doc, l.id);
    const key = `\u0001light:${l.id}`;
    const val = (prop: string, base: unknown) => (live ? lookChain(key, prop, base) : base);
    const out: SceneLightState = {
      ...(typeof l.id === "string" ? { id: l.id } : {}), type: String(l.type),
      color: val("color", isSceneColor(l.color) ? l.color : "#ffffff") as string,
      intensity: val("intensity", num(l.intensity) && l.intensity >= 0 ? l.intensity : 1) as number,
    };
    if (l.type === "directional" || l.type === "point") out.position = val("position", isVec3(l.position) ? l.position : l.type === "directional" ? [0, 1, 0] : [0, 0, 0]) as Vec3;
    if (l.type === "directional") out.target = val("target", isVec3(l.lookAt) ? l.lookAt : [0, 0, 0]) as Vec3;
    if (l.type === "hemisphere") out.groundColor = isSceneColor(l.groundColor) ? l.groundColor : "#303040";
    if (sky?.light && l.id === sky.light && l.type === "directional") {
      const d = sunDirection(sky.elevation, sky.azimuth), t0 = out.target ?? [0, 0, 0];
      out.position = [t0[0] + d[0] * SUN_DISTANCE, t0[1] + d[1] * SUN_DISTANCE, t0[2] + d[2] * SUN_DISTANCE];
    }
    return out;
  });
  const post = resolveGroup(lookKey("post"), postBase(w), "post");
  const fog = resolveGroup(lookKey("fog"), fogBase(w, background), "fog");
  // Scene Phase 3: the active camera's lens drives the depth of field.
  if (post?.dof && (activePose.focus !== undefined || activePose.fStop !== undefined))
    post.dof = { ...post.dof, ...(activePose.focus !== undefined ? { focus: Math.max(0.01, activePose.focus) } : {}), ...(activePose.fStop !== undefined ? { aperture: Math.min(0.2, fStopToAperture(activePose.fStop)) } : {}) };
  const wind = windOf(w);
  const cams = multi ? { cameraId: activeDef.id, cameras: camDefs.map((d) => { const x = d === activeDef ? activePose : camPose(d); return { id: d.id, fov: x.fov, position: x.position, target: x.target }; }) } : {};
  return { t: time, background, camera, ...cams, objects, lights, ...(post ? { post } : {}), ...(fog ? { fog } : {}), ...(sky ? { sky } : {}), ...(wind ? { wind } : {}) };
}

/** A short summary for the inspector and agents: objects with their functions, and the events in time order. */
export function sceneSummary(doc: SceneDoc): { objects: { id: string; shape: string; functions: string[]; animations?: string[] }[]; events: { i: number; at: number; obj: string; call: string; dur?: number }[] } {
  const objects = (Array.isArray(doc.objects) ? doc.objects : []).filter((o) => isObj(o) && typeof o.id === "string")
    .map((o) => {
      const anims = typeof o.model === "string" ? modelAnimations(doc, o.model) : undefined;
      return { id: o.id, shape: o.model ? `model ${o.model}` : o.shape ?? "box", functions: isObj(o.functions) ? Object.keys(o.functions) : [], ...(anims ? { animations: anims } : {}) };
    });
  const events = sortedEvents(doc).map(({ e, i }) => ({ i, at: e.at, obj: String(e.obj), call: String(e.call), ...(num(e.dur) && e.dur > 0 ? { dur: e.dur } : {}) }));
  return { objects, events };
}

/** The scene a new "3D scene" clip starts with: a sphere that moves and changes mood, a turning box and a sign that fades. */
export const SAMPLE_SCENE: SceneDoc = {
  format: SCENE_FORMAT,
  name: "3D scene",
  durationSec: 5,
  world: {
    background: "#14161c",
    camera: { fov: 40, position: [0, 1.6, 6], lookAt: [0, 0.8, 0] },
    lights: [{ type: "hemisphere", intensity: 1.1 }, { type: "directional", position: [3, 5, 2], intensity: 1.6 }],
  },
  objects: [
    { id: "floor", shape: "plane", size: [12, 12], color: "#2a2f3a", rotation: [-90, 0, 0] },
    {
      id: "ball", shape: "sphere", size: 0.5, color: "#5ad1c8", position: [-1.6, 0.5, 0],
      functions: {
        setMood: {
          description: "Colour and size for a mood.",
          params: { mood: { type: "select", options: ["calm", "alert"], default: "calm" } },
          states: { param: "mood", table: { calm: { color: "#5ad1c8", scale: 1 }, alert: { color: "#ff6b4a", scale: 1.3 } } },
        },
      },
    },
    { id: "cube", shape: "box", size: [0.8, 0.8, 0.8], color: "#e8e8e8", position: [1.4, 0.4, -0.5] },
    { id: "sign", shape: "box", size: [1.6, 0.6, 0.06], color: "#ffcc00", position: [0, 1.9, -1.5] },
  ],
  events: [
    { at: 0, obj: "cube", call: "rotation", args: { value: [0, 360, 0] }, dur: 5, ease: "linear" },
    { at: 0.5, obj: "ball", call: "moveTo", args: { position: [0.2, 0.5, 0.8] }, dur: 1.5, ease: "inOutCubic" },
    { at: 2, obj: "ball", call: "setMood", args: { mood: "alert" }, dur: 0.4, ease: "out" },
    { at: 2.5, obj: "camera", call: "moveTo", args: { position: [1.5, 1.8, 5] }, dur: 2, ease: "inOutSine" },
    { at: 3, obj: "sign", call: "opacity", args: { value: 0 }, dur: 0.8, ease: "out" },
    { at: 3.8, obj: "sign", call: "visible", args: { value: false } },
  ],
};

/**
 * P75: the document with a GLB model added: the file under a free name in `files` and a new object that shows it
 * (fitted to `size` units, standing on the floor in front, beside earlier models) playing its first animation, if any.
 * Pure: returns a new document and the new object's id.
 */
export function addSceneModel(doc: SceneDoc, fileName: string, dataUrl: string, size = 1.6): { doc: SceneDoc; id: string } {
  const files = { ...(isObj(doc.files) ? doc.files : {}) };
  const clean = fileName.replace(/[^A-Za-z0-9 _.()-]/g, "_").replace(/^[^A-Za-z0-9]+/, "") || "model.glb";
  const ext = /\.[^.]+$/.exec(clean)?.[0] ?? "";
  const stem = clean.slice(0, clean.length - ext.length).slice(0, 100) || "model";
  let name = `${stem}${ext}`;
  for (let n = 2; files[name] !== undefined && files[name] !== dataUrl; n++) name = `${stem}-${n}${ext}`;
  files[name] = dataUrl;
  const objects = Array.isArray(doc.objects) ? doc.objects : [];
  const taken = new Set(objects.map((o) => (isObj(o) ? o.id : "")));
  const idStem = (/^[A-Za-z]/.test(stem) ? stem : `model-${stem}`).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 48) || "model";
  let id = idStem;
  for (let n = 2; taken.has(id) || id === SCENE_CAMERA; n++) id = `${idStem}-${n}`;
  const first = glbInfoOfDataUrl(dataUrl)?.animations[0]?.name;
  // Side by side in front of the camera: the n-th model at x = 0, -1.2, 1.2, -2.4, 2.4, then again.
  const n = objects.filter((o) => isObj(o) && typeof o.model === "string").length % 5;
  const x = [0, -1.2, 1.2, -2.4, 2.4][n];
  const obj: SceneObject = { id, model: name, size, position: [x, 0, 0.6], ...(first ? { animation: first } : {}) };
  return { doc: { ...doc, files, objects: [...objects, obj] }, id };
}
