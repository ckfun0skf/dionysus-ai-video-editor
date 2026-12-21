/**
 * Scene Phase 7 (#362): scene templates — whole starting scenes (set, lighting, mood, world pieces, characters and
 * cameras already placed) built from the Phase 6 built-in CC0 set, so ONE call replaces a dozen edits. A template is
 * code (a spec compiled here into an ordinary dionysus.scene/1 scene: nothing new in the format) and takes a few
 * overrides: the time of day (and a change of light over the clip), the palette and post grade, the characters (which
 * fill the template's roles: a walker, someone seated …), the length, a seed for the world scatters, and blocking text
 * (block_action) so the action is in the same call. Cameras that frame a character are framed again at their cut on
 * where the character is then (a `frame` event), and turned to another angle when the checks find the character hidden
 * or outside the frame.
 *
 * Users save their own: any scene becomes a project template (`templateFromScene`, kind "template" in the project's
 * 3D library) and takes the same overrides — its characters are its roles.
 *
 * Pure and deterministic: no clock, no randomness (scatter seeds are fixed or given).
 */
import { SCENE_CAMERA, sceneShots, validateScene, type SceneDoc, type SceneEvent, type SceneLight, type SceneObject, type Vec3 } from "./scene";
import { addSceneCamera, removeSceneObject, setSceneShots, updateSceneCamera } from "./sceneEdit";
import {
  blockAction, checkScene, emptyScene, setMood, stageScene, TIME_OF_DAY_LIGHT, TIMES_OF_DAY, SCENE_PALETTES, SCENE_POST_PRESETS,
  type ScenePalette, type ScenePostPreset, type TimeOfDay,
} from "./sceneStage";
import type { SceneShotAngle, SceneShotHeight, SceneShotSize } from "./sceneCamera";
import { addWorldPiece, setSceneWind } from "./sceneWorldEdit";
import { SCENE_STYLES, setSceneStyle, styleNameOf } from "./sceneStyle";
import { findSceneAsset, placeSceneAsset, sceneAssetRefs, projectAssetId, useSceneBlock, type SceneLibraryStore } from "./sceneAssets";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const objectsOf = (d: SceneDoc): SceneObject[] => (Array.isArray(d.objects) ? d.objects : []);
const eventsOf = (d: SceneDoc): SceneEvent[] => (Array.isArray(d.events) ? d.events : []);
const worldOf = (d: SceneDoc): Record<string, unknown> => (isObj(d.world) ? d.world : {});
const v3 = (at: [number, number] | Vec3): Vec3 => (at.length === 3 ? [at[0], at[1], at[2]] : [at[0], 0, at[1]]);

// ---------------------------------------------------------------------------------------------- spec types

/** A set piece: a built-in model asset (by id) or a stage_scene kind (house, table, lamp …), placed exactly. */
export interface TemplatePiece {
  id: string;
  /** A built-in model asset id (search_assets). */
  asset?: string;
  /** Or a stage_scene set piece kind. */
  kind?: string;
  /** [x, z] on the floor or [x, y, z]. */
  at: [number, number] | Vec3;
  /** Degrees about y. */
  turn?: number;
  /** Assets: the largest side; kinds: a scale. */
  size?: number;
  color?: string;
  /** Other object fields merged in. */
  props?: Partial<SceneObject>;
}
export interface TemplateWorldPiece { kind: string; id?: string; at?: [number, number] | Vec3; asset?: string; seed?: number; spec?: Record<string, unknown>; props?: Partial<SceneObject> }
/** A character slot: the overrides' characters fill the roles in order. */
export interface TemplateRole {
  id: string; name: string;
  /** The default character asset (or "mannequin"). */
  asset: string;
  at: [number, number]; turn?: number;
  /** Sits on this object from 0 s. */
  seat?: string; facing?: string | number;
  /** Looks at this role (by role id) from 0.8 s. */
  watch?: string;
}
export interface TemplateCamera {
  id: string; name: string;
  /** When it is cut to, as a fraction of the length (0 = the first shot). */
  cut: number;
  pose?: { position: Vec3; lookAt: Vec3; fov?: number };
  /** Framed on a role (or an object) at its cut. */
  frame?: { subject: string; shot: SceneShotSize; angle?: SceneShotAngle; height?: SceneShotHeight; focalLength?: number; fallback?: string };
}
export interface SceneTemplateSpec {
  id: string; title: string; description: string; tags: string[];
  durationSec: number;
  stage: { width: number; depth: number };
  /** A look preset (set_mood preset) and the default time of day, palette and post. */
  look: string; timeOfDay: TimeOfDay; palette?: ScenePalette; post?: ScenePostPreset;
  /** No sky (indoors, or a night without one): another time of day sets the sun and fill lights only; the background stays. */
  interior?: boolean;
  /** Tuning after the time of day: exposure added, fill intensity multiplied (also on a change of light). */
  exposure?: number; fill?: number;
  set: TemplatePiece[];
  objects?: SceneObject[];
  lights?: SceneLight[];
  world?: TemplateWorldPiece[];
  wind?: { strength?: number; speed?: number; direction?: number };
  /** An HDRI asset for reflections (not the background). */
  sky?: string;
  roles: TemplateRole[];
  cameras: TemplateCamera[];
  /** Objects that belong to dusk and night (fireflies, embers): shown in the dark, faded in as the light fades (out as it comes back), gone by day. */
  nightOnly?: string[];
}

// ---------------------------------------------------------------------------------------------- overrides

export interface TemplateCharacter {
  id?: string; name?: string;
  /** A character asset id (search_assets kind "character") or "mannequin". */
  asset?: string;
  /** A saved character (save_asset) by name or id. */
  use?: string;
  height?: number;
  body?: Record<string, unknown>;
}
export interface TemplateOverrides {
  name?: string;
  durationSec?: number;
  timeOfDay?: TimeOfDay;
  /** The light changes to this time of day over the clip (e.g. dusk → night; fireflies fade in). */
  timeTo?: TimeOfDay;
  palette?: ScenePalette;
  post?: ScenePostPreset;
  /** Fill the roles in order (names, or { id, name, asset | use }); more than the roles stand beside the first; [] = none. */
  characters?: (TemplateCharacter | string)[];
  /** block_action text, run after the scene is built (the cameras are framed again around it). */
  blocking?: string;
  /** Re-seeds the world scatters (another arrangement of the same kinds). */
  seed?: number;
  /** Scene Phase 10 (#365): a style preset (anime | painterly | arcane | storybook | diorama, or a word for one). */
  style?: string;
}

export interface TemplateReport {
  template: string; title: string;
  roles: { role: string; id: string; character: string }[];
  cameras: string[]; shots: string;
  notes: string[];
  beats?: string[]; skipped?: { text: string; why: string }[];
}

// ---------------------------------------------------------------------------------------------- the built-in templates

const OUT = { width: 0.03 };
/** Scenes made from a built-in template export at 2× and scale down (clean edges); project templates keep what they saved. */
const TEMPLATE_SUPERSAMPLE = 2;
const toon = (outline = true): SceneObject["material"] => ({ type: "toon", steps: 3, ...(outline ? { outline: OUT } : {}) });
const box = (id: string, size: Vec3, position: Vec3, color: string, extra: Partial<SceneObject> = {}): SceneObject => ({ id, shape: "box", size, position, color, material: toon(false), ...extra });
const glow = (id: string, position: Vec3, color: string, size = 0.08, strength = 1.4): SceneObject => ({ id, shape: "sphere", size, position, color, material: { type: "toon", steps: 3, emissive: color, emissiveIntensity: strength } });
const point = (id: string, position: Vec3, color: string, intensity: number, shadow = false): SceneLight => ({ id, type: "point", color, intensity, position, ...(shadow ? { shadow: { mapSize: 1024, radius: 4 } } : {}) });

export const SCENE_TEMPLATES: readonly SceneTemplateSpec[] = [
  {
    id: "village-street", title: "Village street at dusk", tags: ["village", "street", "town", "dusk", "exterior", "lantern", "fireflies"],
    description: "A cobbled street in front of timber houses and a tavern, a lantern post, a bench, oaks, a pine forest behind, swaying grass and flowers, a stream in front and fireflies. Roles: a walker on the street (left) and someone on the bench. Cameras: a wide establishing shot, a full shot of the walker to orbit, a close-up.",
    durationSec: 14, stage: { width: 14, depth: 8 }, look: "dusk-village", timeOfDay: "dusk", post: "cinematic", exposure: 0.2, fill: 1.5,
    set: [
      { id: "street", kind: "street", at: [0, 0.6] },
      { id: "house", asset: "house-timber", at: [1.2, -5.2], size: 7.9 },
      { id: "house2", asset: "house-cottage", at: [-6.2, -5.6], size: 6.6, turn: 10 },
      { id: "tavern", asset: "tavern", at: [12.8, -6.6], size: 9, turn: -18 },
      { id: "house3", asset: "house-tall", at: [-12.5, -6.2], turn: 14 },
      { id: "lantern", asset: "lantern-post", at: [3.1, 2.35], size: 2.2 },
      { id: "tree", asset: "oak-tree", at: [5.4, -2.6], size: 5.2 },
      { id: "tree2", asset: "tree-tall-round", at: [-10.2, -0.9], size: 6.2 },
      { id: "bench", asset: "bench", at: [-2.4, -1.5], size: 1.6 },
    ],
    objects: [glow("lantern-light", [3.1, 2.29, 2.35], "#ffb060", 0.07, 1.2), glow("porch-lamp", [-0.4, 2.7, -1.85], "#ffb060", 0.09, 1.4)],
    lights: [point("lantern-glow", [3.1, 2.1, 2.05], "#ffb060", 1.4), point("porch-glow", [-0.4, 2.4, -1.4], "#ffb060", 1.1)],
    world: [
      { kind: "terrain", spec: { noise: { scale: 9, seed: 4 } } },
      { kind: "forest", seed: 7, asset: "tree-pine-town", props: { size: 6.5 }, spec: { exclude: [{ at: [0, 4], size: [22.4, 19.2] }, { at: [0.5, 17], size: [16, 14] }] } },
      { kind: "grass", seed: 3, asset: "grass-tall", props: { size: 0.5 }, spec: { count: 5000 } },
      { kind: "flowers", seed: 5, asset: "flowers-red", props: { size: 0.45 } },
      { kind: "stream", at: [0, 0.04, 3.3], spec: { width: 1.4 } },
      { kind: "fireflies", at: [0, 0.3, 0.5] },
    ],
    wind: { strength: 1.2, speed: 1, direction: 20 }, sky: "sky-dusk",
    roles: [
      { id: "hero", name: "Hero", asset: "character-woman", at: [-5, 0.6], turn: 90 },
      { id: "elder", name: "Elder", asset: "character-man", at: [-2.4, -0.6], seat: "bench", watch: "hero" },
    ],
    cameras: [
      { id: SCENE_CAMERA, name: "Wide", cut: 0, pose: { position: [0.5, 3.6, 16.5], lookAt: [0.3, 2.3, -3], fov: 42 } },
      { id: "orbit", name: "Orbit", cut: 0.464, frame: { subject: "hero", shot: "full", angle: "three-quarter-left", fallback: "lantern" } },
      { id: "close", name: "Close-up", cut: 0.75, frame: { subject: "hero", shot: "closeup", focalLength: 50, fallback: "bench" } },
    ],
    nightOnly: ["fireflies"],
  },
  {
    id: "forest-clearing", title: "Forest clearing", tags: ["forest", "clearing", "camp", "woods", "nature", "exterior", "campfire"],
    description: "A sunlit clearing ringed by tall pines: a campfire, a fallen log to sit on, a tent, rocks, stumps and mushrooms, grass and yellow flowers, dust motes in the light. Roles: a ranger walking in from the left and someone on the log. Cameras: wide, a medium shot of the ranger, a close-up of the one seated.",
    durationSec: 10, stage: { width: 12, depth: 10 }, look: "noon-sunny", timeOfDay: "afternoon", post: "soft", palette: "warm", fill: 1.1,
    set: [
      { id: "campfire", asset: "campfire", at: [0.6, -0.6], size: 1.2 },
      { id: "log", asset: "log-fallen", at: [-1.6, -1.1], size: 1.9, turn: 90 },
      { id: "stump", asset: "stump", at: [2.7, -1.6], size: 0.8 },
      { id: "mushrooms", asset: "mushrooms", at: [3.2, -1.1], size: 0.4 },
      { id: "tent", asset: "tent", at: [-3.8, -3.8], size: 2.6, turn: 25 },
      { id: "rock", asset: "rock-large", at: [4.6, -3.9], size: 2.5, turn: 30 },
      { id: "boulder", asset: "boulder-grey", at: [-5.4, -1.2], size: 2.2 },
      { id: "rock2", asset: "rock-small", at: [3.3, 0.8], size: 0.6 },
      { id: "bush", asset: "bush-large", at: [-6.8, 2.6], size: 2 },
      { id: "bush2", asset: "bush-detailed", at: [5.4, 0.9], size: 1.3 },
      { id: "oak", asset: "oak-tree", at: [6.6, -6], size: 5.5 },
      { id: "tree", asset: "tree-detailed", at: [-6.6, -4.6], size: 5 },
    ],
    lights: [point("campfire-glow", [0.6, 0.7, -0.6], "#ff9040", 0.8)],
    world: [
      { kind: "terrain", spec: { noise: { scale: 8, seed: 2 } } },
      { kind: "forest", seed: 11, asset: "pine-tall", props: { size: 8 }, spec: { exclude: [{ at: [0, 5], size: [19.2, 24] }, { at: [0, 14], size: [14, 12] }] } },
      { kind: "grass", seed: 2, asset: "grass-tall", props: { size: 0.5 }, spec: { count: 3500 } },
      { kind: "flowers", seed: 6, asset: "flowers-yellow", props: { size: 0.45 } },
      { kind: "embers", id: "embers", at: [0.6, 0.2, -0.6], spec: { count: 60, area: [0.8, 1.8, 0.8] } },
      { kind: "dust", at: [0, 0.3, 0] },
    ],
    wind: { strength: 0.8, speed: 0.8, direction: 40 }, sky: "sky-day",
    roles: [
      { id: "ranger", name: "Ranger", asset: "character-ranger", at: [-4.6, 1.4], turn: 90 },
      { id: "friend", name: "Friend", asset: "character-woman", at: [-1.6, -0.5], turn: 90, seat: "log", facing: 90, watch: "ranger" },
    ],
    cameras: [
      { id: SCENE_CAMERA, name: "Wide", cut: 0, pose: { position: [0, 3.2, 12], lookAt: [0, 1, -1.5], fov: 40 } },
      { id: "medium", name: "Medium", cut: 0.45, frame: { subject: "ranger", shot: "medium", angle: "three-quarter-right", fallback: "campfire" } },
      { id: "fireside", name: "By the fire", cut: 0.75, pose: { position: [2.4, 1.15, 1.5], lookAt: [-1.3, 0.75, -0.9], fov: 38 } },
    ],
    nightOnly: ["embers"],
  },
  {
    id: "tavern-interior", title: "Tavern interior", tags: ["tavern", "inn", "pub", "interior", "indoors", "room", "night", "fireplace"],
    description: "A lamp-lit tavern room: plank floor, timber walls and beams, a bar counter with shelves and barrels behind it, a stone hearth with a fire, two tables with stools and hanging lanterns; night outside. Roles: a keeper behind the bar and a patron on a stool. Cameras: wide, a medium shot of the patron, a close-up of the keeper.",
    durationSec: 10, stage: { width: 10, depth: 8 }, look: "interior-lamp", timeOfDay: "night", interior: true, post: "cinematic", exposure: 0.25, fill: 1.6,
    set: [
      { id: "shelf", kind: "shelf", at: [2.2, -4.6], size: 1.4 },
      { id: "barrel", kind: "barrel", at: [4.3, -4.2] },
      { id: "barrel2", kind: "barrel", at: [4.45, -2.1] },
      { id: "table", kind: "table", at: [-1.6, -0.6] },
      { id: "table2", kind: "table", at: [1.4, 1] },
      { id: "stool", asset: "stool", at: [-2.5, -0.6], size: 0.5 },
      { id: "stool2", asset: "stool", at: [-0.7, -0.6], size: 0.5 },
      { id: "stool3", asset: "stool", at: [0.5, 1], size: 0.5 },
      { id: "stool4", asset: "stool", at: [2.3, 1], size: 0.5 },
      { id: "logs", asset: "log-pile", at: [-4.3, -4.1], size: 1.4, turn: 90 },
      { id: "fire", asset: "campfire", at: [-4.05, -1.9], size: 0.8 },
      { id: "pot", asset: "pot", at: [1.3, 1.12, -3.2], size: 0.45 },
    ],
    objects: [
      box("floor", [10, 0.1, 8], [0, -0.05, -1], "#6b4a32"),
      box("wall", [10, 3.6, 0.2], [0, 1.8, -5], "#8a6a48"),
      box("wall-left", [0.2, 3.6, 8], [-5, 1.8, -1], "#80603f"),
      box("wall-right", [0.2, 3.6, 8], [5, 1.8, -1], "#80603f"),
      box("beam", [10, 0.25, 0.3], [0, 3.3, -3.6], "#4a3020"),
      box("beam2", [10, 0.25, 0.3], [0, 3.3, -0.6], "#4a3020"),
      box("door", [1.2, 2.2, 0.08], [-0.6, 1.1, -4.86], "#4a3020"),
      box("pane", [1.1, 1.1, 0.05], [-2.9, 1.9, -4.87], "#26324f", { material: { type: "toon", steps: 3, emissive: "#3a4a78", emissiveIntensity: 0.6 } }),
      box("pane2", [0.05, 1.1, 1.1], [4.87, 1.9, 0.6], "#26324f", { material: { type: "toon", steps: 3, emissive: "#3a4a78", emissiveIntensity: 0.6 } }),
      box("hearth", [0.4, 1.6, 2.2], [-4.72, 0.8, -1.9], "#8a8478"),
      box("bar", [4, 1.1, 0.7], [2.2, 0.55, -3.2], "#7a5236"),
      glow("lantern", [-1.6, 2.4, -0.6], "#ffc070", 0.14, 1.6),
      glow("lantern2", [1.4, 2.4, 1], "#ffc070", 0.14, 1.6),
    ],
    lights: [point("lamp2", [1.4, 2.2, 1], "#ffb060", 1.4), point("bar-lamp", [2.2, 2.4, -2.6], "#ffc890", 1.3), point("hearth-glow", [-3.4, 0.8, -1.9], "#ff8030", 1.1)],
    world: [{ kind: "embers", id: "sparks", at: [-4.05, 0.2, -1.9], spec: { count: 40, area: [0.6, 1.4, 0.6] } }],
    roles: [
      { id: "keeper", name: "Keeper", asset: "character-man", at: [2.2, -3.95], turn: 0 },
      { id: "patron", name: "Patron", asset: "character-woman", at: [-0.7, 0], turn: -90, seat: "stool2", facing: -90, watch: "keeper" },
    ],
    cameras: [
      { id: SCENE_CAMERA, name: "Wide", cut: 0, pose: { position: [0, 2.7, 7], lookAt: [0, 1.2, -2], fov: 50 } },
      { id: "medium", name: "At the table", cut: 0.4, pose: { position: [-2.7, 1.3, 0.5], lookAt: [-0.7, 0.85, -0.6], fov: 40 } },
      { id: "close", name: "Close-up", cut: 0.72, frame: { subject: "keeper", shot: "closeup", focalLength: 50, fallback: "bar" } },
    ],
  },
  {
    id: "rooftop-night", title: "Rooftop at night", tags: ["rooftop", "roof", "city", "night", "moon", "exterior", "skyline"],
    description: "A flat slate rooftop with a low parapet, a chimney, a water tank and a lamp, high above a moonlit town of rooftops fading into fog. Roles: one looking out over the town and one walking up. Cameras: wide, a shot over the first one's shoulder, a close-up of the second.",
    durationSec: 10, stage: { width: 10, depth: 7 }, look: "moonlit", timeOfDay: "night", interior: true, post: "cinematic", palette: "cool", exposure: 1.15, fill: 3,
    set: [
      { id: "lamp", kind: "lamp", at: [1.8, -3.8] },
      { id: "town", asset: "house-tall", at: [-9, -7, -13], size: 12.4, turn: 15 },
      { id: "town2", asset: "house-wide", at: [6, -6.5, -14], size: 9.6, turn: -10 },
      { id: "town3", asset: "house-cottage", at: [-1.5, -5.5, -17], size: 6.6 },
      { id: "town4", asset: "tavern", at: [14, -6.5, -9], size: 9, turn: -35 },
      { id: "town5", asset: "house-timber", at: [-16, -6, -6], size: 7.9, turn: 40 },
      { id: "town6", asset: "shop", at: [11, -6, -21], size: 7.9 },
    ],
    objects: [
      box("ground", [120, 0.1, 120], [0, -7.05, -30], "#1a1e2a"),
      box("parapet", [10, 0.9, 0.25], [0, 0.45, -4.4], "#6a5e56"),
      box("parapet-left", [0.25, 0.9, 7], [-4.9, 0.45, -1], "#6a5e56"),
      box("parapet-right", [0.25, 0.9, 7], [4.9, 0.45, -1], "#6a5e56"),
      box("building", [10, 7, 7], [0, -3.5, -1], "#4a4448"),
      box("chimney", [0.8, 1.6, 0.8], [-3.4, 0.8, -3.3], "#7a4436"),
      { id: "tank", shape: "cylinder", size: [0.7, 1.6], position: [3.6, 0.8, -3.2], color: "#5e5650", material: toon(false) },
      { id: "antenna", shape: "cylinder", size: [0.03, 2.4], position: [4.3, 1.2, -1], color: "#2c2a30", material: toon(false) },
    ],
    lights: [point("town-glow", [0, -2, -11], "#ffb060", 1.6), point("roof-lamp", [0.6, 2.2, -2.4], "#ffcf90", 1.2)],
    roles: [
      { id: "watcher", name: "Watcher", asset: "character-woman", at: [-1.2, -3.7], turn: 180 },
      { id: "visitor", name: "Visitor", asset: "character-man", at: [3.4, 0.6], turn: -90 },
    ],
    cameras: [
      { id: SCENE_CAMERA, name: "Wide", cut: 0, pose: { position: [0.4, 2.6, 7.5], lookAt: [0, 0.9, -3], fov: 46 } },
      { id: "over", name: "Over the shoulder", cut: 0.4, frame: { subject: "watcher", shot: "medium", angle: "three-quarter-right", fallback: "parapet" } },
      { id: "close", name: "Close-up", cut: 0.72, frame: { subject: "visitor", shot: "closeup", focalLength: 50, fallback: "lamp" } },
    ],
  },
  {
    id: "beach-golden", title: "Beach at golden hour", tags: ["beach", "sea", "shore", "coast", "ocean", "golden hour", "sunset", "exterior"],
    description: "A sandy shore at golden hour: the sea with gentle waves, driftwood to sit on, rocks and boulders, crooked trees, sparse dune grass and a signpost, warm low sun. Roles: a walker along the shore and someone on the driftwood. Cameras: wide with the sea behind, a full shot of the walker, a close-up of the one seated.",
    durationSec: 10, stage: { width: 14, depth: 8 }, look: "golden-hour", timeOfDay: "golden", post: "soft", palette: "warm",
    set: [
      { id: "driftwood", asset: "log-fallen", at: [-1.6, -1.4], size: 1.9, turn: 80 },
      { id: "rock", asset: "rock-wide", at: [-5.2, -4.2], size: 3 },
      { id: "boulder", asset: "boulder-grey", at: [5.6, -5.4], size: 2.6, turn: 40 },
      { id: "rock2", asset: "rock-small", at: [2.6, -2.4], size: 0.6 },
      { id: "tree", asset: "tree-fat", at: [6.6, -1.4], size: 4.5 },
      { id: "tree2", asset: "tree-round", at: [-7.8, -0.8], size: 5 },
      { id: "sign", asset: "signpost", at: [-3.5, 1.3], size: 1.4, turn: 20 },
    ],
    world: [
      { kind: "terrain", spec: { height: 0.5, rim: 0, noise: { scale: 12, seed: 9 }, layers: [{ color: "#e2c48c" }, { color: "#cdb07a", slope: [10, 90] }] } },
      { kind: "pond", id: "sea", at: [0, 0.02, -20], spec: { size: [140, 28], round: false, color: "#3a9ab0", deep: "#1f5f7c", waves: 0.7, depth: 1.2 } },
      { kind: "grass", id: "dune-grass", seed: 4, asset: "grass-tuft", props: { size: 0.4 }, spec: { count: 260 } },
      { kind: "rocks", seed: 8, asset: "rock-small", props: { size: 0.4 }, spec: { count: 40 } },
    ],
    wind: { strength: 1.4, speed: 1.2, direction: 10 }, sky: "sky-sunset",
    roles: [
      { id: "walker", name: "Walker", asset: "character-woman", at: [-5, 0.6], turn: 90 },
      { id: "sitter", name: "Sitter", asset: "character-man", at: [-1.6, -0.8], seat: "driftwood", watch: "walker" },
    ],
    cameras: [
      { id: SCENE_CAMERA, name: "Wide", cut: 0, pose: { position: [0, 2.3, 11], lookAt: [0, 1.3, -6], fov: 42 } },
      { id: "full", name: "Full", cut: 0.45, frame: { subject: "walker", shot: "full", angle: "three-quarter-left", fallback: "driftwood" } },
      { id: "close", name: "On the driftwood", cut: 0.75, pose: { position: [-0.4, 1.05, 1.4], lookAt: [-1.6, 0.85, -1.2], fov: 34 } },
    ],
  },
  {
    id: "classroom", title: "Classroom", tags: ["classroom", "school", "class", "lesson", "interior", "indoors", "room", "day"],
    description: "A bright classroom in the morning: a blackboard on the back wall, the teacher's desk, two rows of desks and chairs facing it, a shelf, a potted plant, daylight through the glass. Roles: a teacher at the front and a student at a desk. Cameras: wide from the back, a medium shot of the teacher, a close-up of the student.",
    durationSec: 10, stage: { width: 9, depth: 8 }, look: "overcast", timeOfDay: "morning", interior: true, post: "soft", palette: "neutral", exposure: 0.1,
    set: [
      { id: "desk", kind: "table", at: [1.8, -3.3] },
      { id: "chair", asset: "stool", at: [1.8, -4], size: 0.5 },
      { id: "shelf", kind: "shelf", at: [3.6, -4.6] },
      { id: "table-a", kind: "table", at: [-2.4, -1.2], size: 0.8 },
      { id: "table-b", kind: "table", at: [0, -1.2], size: 0.8 },
      { id: "table-c", kind: "table", at: [2.4, -1.2], size: 0.8 },
      { id: "table-d", kind: "table", at: [-2.4, 1], size: 0.8 },
      { id: "table-e", kind: "table", at: [0, 1], size: 0.8 },
      { id: "table-f", kind: "table", at: [2.4, 1], size: 0.8 },
      { id: "chair-a", asset: "stool", at: [-2.4, -0.55], size: 0.5 },
      { id: "chair-b", asset: "stool", at: [0, -0.55], size: 0.5 },
      { id: "chair-c", asset: "stool", at: [2.4, -0.55], size: 0.5 },
      { id: "chair-d", asset: "stool", at: [-2.4, 1.65], size: 0.5 },
      { id: "chair-e", asset: "stool", at: [0, 1.65], size: 0.5 },
      { id: "chair-f", asset: "stool", at: [2.4, 1.65], size: 0.5 },
      { id: "pot", asset: "pot", at: [-3.8, -4.4], size: 0.6 },
      { id: "plant", asset: "bush-round", at: [-3.8, 0.35, -4.4], size: 0.9 },
    ],
    objects: [
      box("floor", [9, 0.1, 8], [0, -0.05, -1], "#b08a5a"),
      box("wall", [9, 3.4, 0.2], [0, 1.7, -5], "#e8dcc0"),
      box("wall-left", [0.2, 3.4, 8], [-4.5, 1.7, -1], "#e0d4b8"),
      box("wall-right", [0.2, 3.4, 8], [4.5, 1.7, -1], "#e0d4b8"),
      box("blackboard", [3.4, 1.2, 0.05], [-0.6, 1.6, -4.87], "#2f4a3a"),
      box("pane", [0.05, 1.4, 1.4], [-4.38, 1.8, -3], "#cfe6ff", { material: { type: "toon", steps: 3, emissive: "#cfe6ff", emissiveIntensity: 0.7 } }),
      box("pane2", [0.05, 1.4, 1.4], [-4.38, 1.8, 0.2], "#cfe6ff", { material: { type: "toon", steps: 3, emissive: "#cfe6ff", emissiveIntensity: 0.7 } }),
      box("door", [0.06, 2.1, 1], [4.38, 1.05, -3.2], "#7a5236"),
    ],
    lights: [point("lamp", [-1, 3, -1.5], "#fff4e0", 1.2), point("lamp2", [1.5, 3, 1], "#fff4e0", 1)],
    roles: [
      { id: "teacher", name: "Teacher", asset: "character-man", at: [-0.4, -3.9], turn: 0 },
      { id: "student", name: "Student", asset: "character-woman", at: [0, -0.1], turn: 180, seat: "chair-b", facing: 180, watch: "teacher" },
    ],
    cameras: [
      { id: SCENE_CAMERA, name: "Wide", cut: 0, pose: { position: [0, 2.6, 6.2], lookAt: [0, 1.2, -2.5], fov: 52 } },
      { id: "medium", name: "Medium", cut: 0.4, frame: { subject: "teacher", shot: "medium", fallback: "blackboard" } },
      { id: "close", name: "The student", cut: 0.72, pose: { position: [0.9, 1.3, -2.3], lookAt: [0, 0.95, -0.5], fov: 36 } },
    ],
  },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** A built-in template by id or title ("village street", "Tavern interior"). */
export function builtinTemplate(ref: unknown): SceneTemplateSpec | undefined {
  if (typeof ref !== "string") return undefined;
  const n = norm(ref);
  return SCENE_TEMPLATES.find((t) => t.id === ref || norm(t.id) === n || norm(t.title) === n) ?? SCENE_TEMPLATES.find((t) => norm(t.title).startsWith(n) || norm(t.id).startsWith(n));
}

/** The templates for listing: built-in and the project's, compact. */
export function sceneTemplateList(lib: SceneLibraryStore | undefined): { id: string; title: string; from: "builtin" | "project"; description: string; roles: string[]; cameras: string[]; timeOfDay?: TimeOfDay; tags?: string[]; durationSec?: number }[] {
  const built = SCENE_TEMPLATES.map((t) => ({ id: t.id, title: t.title, from: "builtin" as const, description: t.description, roles: t.roles.map((r) => r.id), cameras: t.cameras.map((c) => c.id), timeOfDay: t.timeOfDay, tags: t.tags, durationSec: t.durationSec }));
  const mine = Object.values(lib ?? {}).filter((a) => a.kind === "template" && a.block?.scene).map((a) => {
    const d = a.block!.scene!;
    return { id: a.id, title: a.title, from: "project" as const, description: `Saved from a scene: ${objectsOf(d).length} objects, ${eventsOf(d).length} events.`, roles: objectsOf(d).filter((o) => isObj(o.character)).map((o) => o.id), cameras: [SCENE_CAMERA, ...((worldOf(d).cameras as { id: string }[] | undefined) ?? []).map((c) => c.id)], ...(a.tags ? { tags: a.tags } : {}), ...(num(d.durationSec) ? { durationSec: d.durationSec } : {}) };
  });
  return [...built, ...mine];
}

// ---------------------------------------------------------------------------------------------- building

type Built = { doc: SceneDoc; notes: string[] };
const fail = (error: string) => ({ error });

/** The character a role (or an extra) gets: an asset, the mannequin, or a saved character. */
function addCharacter(d: SceneDoc, c: TemplateCharacter & { at: Vec3; turn?: number }, lib: SceneLibraryStore | undefined, idWanted: string): { doc: SceneDoc; id: string; label: string } | { error: string } {
  const taken = new Set([...objectsOf(d).map((o) => o.id), SCENE_CAMERA, ...(((worldOf(d).cameras as { id: string }[] | undefined) ?? []).map((x) => x.id))]);
  let id = idWanted;
  for (let k = 2; taken.has(id); k++) id = `${idWanted}${k}`;
  const rot = num(c.turn) && c.turn ? { rotation: [0, r3(c.turn), 0] as Vec3 } : {};
  const material: SceneObject["material"] = { type: "toon", steps: 3, outline: { width: 0.008 }, rim: { color: "#ffd0a0", strength: 0.25, power: 4 } };
  if (c.use) {
    const info = findSceneAsset(c.use, lib);
    if (!info?.block || info.kind !== "character") return fail(`No saved character "${c.use}" (save_asset kind "character" saves one).`);
    const r = useSceneBlock(d, info, { id, at: [c.at[0], c.at[2]], ...(c.name ? { name: c.name } : {}) });
    if ("error" in r) return r;
    const placed = r.ids[0];
    return { doc: { ...r.doc, objects: objectsOf(r.doc).map((o) => (o.id === placed ? { ...o, ...rot } : o)) }, id: placed, label: `saved "${info.title}"` };
  }
  const want = c.asset ?? "mannequin";
  if (want === "mannequin") {
    const o: SceneObject = { id, ...(c.name ? { name: c.name } : {}), position: c.at, ...rot, character: { body: { height: num(c.height) ? c.height : 1.7, ...(isObj(c.body) ? c.body : {}) }, acting: true }, material };
    return { doc: { ...d, objects: [...objectsOf(d), o] }, id, label: "mannequin" };
  }
  const info = findSceneAsset(want, lib);
  if (!info || info.kind !== "character") return fail(`No character asset "${want}". search_assets { kind: "character" } lists them (or "mannequin").`);
  if (info.block) return addCharacter(d, { ...c, use: want, asset: undefined }, lib, idWanted);
  const r = placeSceneAsset(d, info, { id, at: c.at, ...(num(c.turn) ? { turn: c.turn } : {}), ...(num(c.height) ? { size: c.height } : {}), ...(c.name ? { name: c.name } : {}) });
  if ("error" in r) return r;
  let doc = r.doc;
  // Built-in rigged characters idle and walk with the Universal Animation Library clips.
  // Scene Phase 9 (#364): template characters act (feet planted on the terrain, eyes leading the head, the face).
  const character: Record<string, unknown> = { acting: true };
  if (info.origin === "builtin") {
    for (const clip of ["anim-idle", "anim-walk"]) { const a = findSceneAsset(clip, lib); if (a) { const p = placeSceneAsset(doc, a); if (!("error" in p)) doc = p.doc; } }
    character.idle = "anim-idle"; character.walk = "anim-walk";
  }
  doc = { ...doc, objects: objectsOf(doc).map((o) => (o.id === id ? { ...o, character: { ...(isObj(o.character) ? o.character : {}), ...character }, material } : o)) };
  return { doc, id, label: info.id };
}

const charOf = (c: TemplateCharacter | string | undefined): TemplateCharacter => (typeof c === "string" ? { name: c } : isObj(c) ? c : {});
const idFrom = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "") || "character";

/** Compile a built-in spec with the overrides' length, seed and characters. */
function compileSpec(t: SceneTemplateSpec, o: TemplateOverrides, lib: SceneLibraryStore | undefined): (Built & { roles: TemplateReport["roles"]; subjects: Map<string, string> }) | { error: string } {
  const dur = num(o.durationSec) && o.durationSec > 0 ? o.durationSec : t.durationSec;
  const notes: string[] = [];
  let d: SceneDoc = { ...emptyScene(dur), name: t.title };
  const m = setMood(d, { preset: t.look });
  if ("error" in m) return m;
  d = m.doc;
  // Set pieces in order: assets by reference, stage kinds through stage_scene (exact spots).
  for (const p of t.set) {
    if (p.asset) {
      const info = findSceneAsset(p.asset, lib);
      if (!info) return fail(`template ${t.id}: no asset ${p.asset}`);
      const r = placeSceneAsset(d, info, { id: p.id, at: p.at, ...(num(p.turn) ? { turn: p.turn } : {}), ...(num(p.size) ? { size: p.size } : {}) });
      if ("error" in r) return r;
      d = { ...r.doc, objects: objectsOf(r.doc).map((x) => (x.id === p.id ? { ...x, material: toon(), ...(p.props ?? {}) } : x)) };
    } else {
      const at = v3(p.at);
      const r = stageScene(d, { stage: { ...t.stage, ground: false }, set: [{ id: p.id, kind: p.kind!, at, ...(num(p.turn) ? { facing: p.turn } : {}), ...(num(p.size) ? { size: p.size } : {}), ...(p.color ? { color: p.color } : {}) }] });
      if ("error" in r) return r;
      d = r.doc;
    }
  }
  if (t.objects?.length) d = { ...d, objects: [...objectsOf(d), ...structuredClone(t.objects)] };
  if (t.lights?.length) {
    const w = worldOf(d);
    d = { ...d, world: { ...w, lights: [...((w.lights as SceneLight[] | undefined) ?? []), ...structuredClone(t.lights)] } as SceneDoc["world"] };
  }
  for (const [i, p] of (t.world ?? []).entries()) {
    const seed = num(o.seed) ? Math.round(o.seed) * 31 + i : p.seed;
    const r = addWorldPiece(d, p.kind, { ...(p.id ? { id: p.id } : {}), ...(p.at ? { at: p.at } : {}), stage: t.stage, ...(p.asset ? { asset: p.asset } : {}), lib, ...(num(seed) ? { seed } : {}), ...(p.spec ? { spec: p.spec } : {}), ...(p.props ? { props: p.props } : {}) });
    if ("error" in r) return fail(`template ${t.id}: ${r.error}`);
    d = r.doc;
  }
  if (t.wind) d = setSceneWind(d, t.wind);
  if (t.sky) {
    const info = findSceneAsset(t.sky, lib);
    if (info) { const r = placeSceneAsset(d, info, { background: false }); if (!("error" in r)) d = r.doc; }
  }
  // Characters fill the roles in order; more stand beside the first role; [] leaves the roles empty.
  const given = o.characters;
  const roles: TemplateReport["roles"] = [];
  const subjects = new Map<string, string>();
  const list = given === undefined ? t.roles.map(() => ({}) as TemplateCharacter) : given.map(charOf);
  for (let i = 0; i < list.length; i++) {
    const role = t.roles[i];
    const c = list[i];
    const base = role ?? { ...t.roles[0], id: `extra${i}`, at: [t.roles[0].at[0] + 1.2 * (i - t.roles.length + 1), t.roles[0].at[1] + 0.9] as [number, number], seat: undefined, watch: undefined };
    if (!base) break;
    const wantId = c.id ?? (c.name ? idFrom(c.name) : role?.id ?? `character${i + 1}`);
    const r = addCharacter(d, { ...c, name: c.name ?? (given === undefined ? base.name : c.use ?? base.name), asset: c.use ? undefined : c.asset ?? base.asset, at: [base.at[0], 0, base.at[1]], turn: base.turn }, lib, wantId);
    if ("error" in r) return fail(`characters[${i}]: ${r.error}`);
    d = r.doc;
    if (role) subjects.set(role.id, r.id);
    roles.push({ role: role?.id ?? "extra", id: r.id, character: r.label });
  }
  // Seated roles sit from 0 s (the UAL sitting loop as their idle) and watch who they are told to.
  for (const role of t.roles) {
    const id = subjects.get(role.id);
    if (!id || !role.seat) continue;
    d = { ...d, events: [...eventsOf(d), { at: 0, obj: id, call: "sit", args: { seat: role.seat, ...(role.facing !== undefined ? { facing: role.facing } : {}) }, dur: 0.8 }] };
    const o2 = objectsOf(d).find((x) => x.id === id);
    if (o2 && typeof o2.model === "string" && sceneAssetRefs(d)[o2.model]?.startsWith("character-")) {
      const a = findSceneAsset("anim-sit", lib);
      if (a) { const p = placeSceneAsset(d, a); if (!("error" in p)) d = p.doc; }
      d = { ...d, objects: objectsOf(d).map((x) => (x.id === id ? { ...x, character: { ...(isObj(x.character) ? x.character : {}), idle: "anim-sit" } } : x)) };
    }
    const w = role.watch ? subjects.get(role.watch) : undefined;
    if (w) d = { ...d, events: [...eventsOf(d), { at: 0.8, obj: id, call: "lookAt", args: { target: w }, dur: 0.6, ease: "inOutSine" }] };
  }
  // Cameras: the template's poses, and frames on a role at each cut (on its fallback object when the role is empty).
  const shots: { at: number; camera: string; name: string }[] = [];
  for (const c of t.cameras) {
    const at = r3(c.cut * dur);
    if (c.pose) {
      if (c.id === SCENE_CAMERA) d = updateSceneCamera(d, SCENE_CAMERA, { position: c.pose.position, lookAt: c.pose.lookAt, fov: c.pose.fov ?? 40 });
      else d = addSceneCamera(d, 0, { id: c.id, name: c.name, position: c.pose.position, lookAt: c.pose.lookAt, fov: c.pose.fov ?? 40 }).doc;
    } else if (c.frame) {
      const subject = subjects.get(c.frame.subject) ?? (objectsOf(d).some((x) => x.id === c.frame!.subject) ? c.frame.subject : c.frame.fallback);
      if (!subject || !objectsOf(d).some((x) => x.id === subject)) { notes.push(`Camera "${c.id}" left out: nothing to frame.`); continue; }
      const r = stageScene(d, { stage: { ...t.stage, ground: false }, cameras: [{ id: c.id, name: c.name, subject, shot: c.frame.shot, ...(c.frame.angle ? { angle: c.frame.angle } : {}), ...(c.frame.height ? { height: c.frame.height } : {}), ...(c.frame.focalLength ? { focalLength: c.frame.focalLength } : {}) }] });
      if ("error" in r) return r;
      d = r.doc;
      d = { ...d, events: [...eventsOf(d), { at, obj: c.id, call: "frame", args: { subject, shot: c.frame.shot, angle: c.frame.angle ?? "front", ...(c.frame.height ? { height: c.frame.height } : {}) } }] };
    }
    shots.push({ at, camera: c.id, name: c.name });
  }
  if (shots.length > 1) d = setSceneShots(d, shots);
  d = { ...d, world: { ...worldOf(d), export: { supersample: TEMPLATE_SUPERSAMPLE } } as SceneDoc["world"] };
  return { doc: d, notes, roles, subjects };
}

/** A project template's scene with its characters swapped / named by the overrides (its characters are its roles). */
function fromSaved(scene: SceneDoc, o: TemplateOverrides, lib: SceneLibraryStore | undefined): (Built & { roles: TemplateReport["roles"] }) | { error: string } {
  let d: SceneDoc = structuredClone(scene);
  const notes: string[] = [];
  if (num(o.durationSec) && o.durationSec > 0) d = { ...d, durationSec: o.durationSec };
  const cast = objectsOf(d).filter((x) => isObj(x.character)).map((x) => x.id);
  const roles: TemplateReport["roles"] = cast.map((id) => ({ role: id, id, character: "as saved" }));
  if (o.characters === undefined) return { doc: d, notes, roles };
  const list = o.characters.map(charOf);
  const out: TemplateReport["roles"] = [];
  for (let i = 0; i < Math.max(list.length, cast.length); i++) {
    const old = cast[i], c = list[i];
    const cur = old ? objectsOf(d).find((x) => x.id === old)! : undefined;
    if (!c) { // fewer characters than roles: the rest go
      if (old) { d = dropRefs(removeSceneObject(d, old).doc, old); notes.push(`"${old}" removed (no character for it).`); }
      continue;
    }
    const at: Vec3 = cur?.position ?? (cast[0] ? (() => { const p = objectsOf(d).find((x) => x.id === cast[0])?.position ?? [0, 0, 0]; return [p[0] + 1.2 * i, 0, p[2] + 0.9] as Vec3; })() : [0, 0, 0]);
    const turn = cur?.rotation?.[1];
    const want = c.id ?? (c.name ? idFrom(c.name) : old ?? `character${i + 1}`);
    if (old && !c.asset && !c.use && !c.id) { // just a new name
      if (c.name) d = { ...d, objects: objectsOf(d).map((x) => (x.id === old ? { ...x, name: c.name } : x)) };
      out.push({ role: old, id: old, character: "as saved" });
      continue;
    }
    if (old) d = { ...d, objects: objectsOf(d).filter((x) => x.id !== old) };
    const r = addCharacter(d, { ...c, at, ...(num(turn) ? { turn } : {}) }, lib, old && want !== old && objectsOf(d).some((x) => x.id === want) ? old : want);
    if ("error" in r) return fail(`characters[${i}]: ${r.error}`);
    d = r.doc;
    if (old && r.id !== old) d = reId(d, old, r.id);
    out.push({ role: old ?? "extra", id: r.id, character: r.label });
  }
  return { doc: d, notes, roles: out };
}

/** Rename every reference to an object (events, camera subjects, seats, focus). */
function reId(d: SceneDoc, from: string, to: string): SceneDoc {
  const keys = new Set(["obj", "target", "subject", "focus", "to", "seat", "object", "facing", "light"]);
  const fix = <T>(v: T): T => JSON.parse(JSON.stringify(v), (k, x) => (typeof x === "string" && x === from && keys.has(k) ? to : x));
  return { ...d, events: fix(eventsOf(d)), world: fix(worldOf(d)) as SceneDoc["world"] };
}
/** Drop events that still name a removed object (a camera framing it, someone looking at it). */
function dropRefs(d: SceneDoc, id: string): SceneDoc {
  return { ...d, events: eventsOf(d).filter((e) => e.obj !== id && !JSON.stringify(e.args ?? {}).includes(JSON.stringify(id))) };
}

/** Time of day, a change of light over the clip, palette and post; the template's tuning on top. */
function applyMood(d: SceneDoc, o: TemplateOverrides, base: { timeOfDay?: TimeOfDay; palette?: ScenePalette; post?: ScenePostPreset; interior?: boolean; exposure?: number; fill?: number; nightOnly?: string[] }): Built | { error: string } {
  const notes: string[] = [];
  const time = o.timeOfDay ?? base.timeOfDay;
  const dur = num(d.durationSec) ? d.durationSec : 10;
  const interior = base.interior ?? !isObj(worldOf(d).sky);
  const nEvents = eventsOf(d).length;
  // The template's own time of day is its look as authored; another one relights it.
  if (time && o.timeOfDay && o.timeOfDay !== base.timeOfDay) {
    if (interior) d = interiorLight(d, time);
    else { const m = setMood(d, { timeOfDay: time }); if ("error" in m) return m; d = m.doc; }
  }
  const change = o.timeTo && o.timeTo !== time ? { at: r3(dur * 0.2), dur: r3(dur * 0.65) } : undefined;
  if (change) {
    if (interior) d = interiorLight(d, o.timeTo!, change);
    else { const m = setMood(d, { timeOfDay: o.timeTo, ...change }); if ("error" in m) return m; d = m.doc; }
    notes.push(`The light changes from ${time ?? "the start"} to ${o.timeTo} from ${change.at}s over ${change.dur}s.`);
  }
  const palette = o.palette ?? base.palette, post = o.post ?? base.post;
  if (palette || post) { const m = setMood(d, { ...(post ? { post } : {}), ...(palette ? { palette } : {}) }); if ("error" in m) return m; d = m.doc; }
  // Tuning (start values and the change's events).
  if (num(base.exposure) || num(base.fill)) {
    const w = { ...worldOf(d) };
    if (num(base.exposure) && isObj(w.post)) w.post = { ...w.post, exposure: r3(((w.post.exposure as number | undefined) ?? 1) + base.exposure) };
    if (num(base.fill)) w.lights = ((w.lights as SceneLight[] | undefined) ?? []).map((l) => (l.id === "fill" ? { ...l, intensity: r3((l.intensity ?? 1) * base.fill!) } : l));
    d = { ...d, world: w as SceneDoc["world"], events: eventsOf(d).map((e, i) => {
      if (i < nEvents) return e;
      if (num(base.exposure) && e.obj === "post" && e.call === "exposure" && num(e.args?.value)) return { ...e, args: { value: r3((e.args!.value as number) + base.exposure!) } };
      if (num(base.fill) && e.obj === "fill" && e.call === "intensity" && num(e.args?.value)) return { ...e, args: { value: r3((e.args!.value as number) * base.fill!) } };
      return e;
    }) };
  }
  // Night-only objects: shown in the dark, faded in as the light fades, gone by day.
  const dark = (t?: TimeOfDay) => t === "dusk" || t === "night";
  for (const id of base.nightOnly ?? []) {
    if (!objectsOf(d).some((x) => x.id === id)) continue;
    if (dark(time) && !change) continue;
    // The light fades (into dusk or night): they appear as it does.
    if (change && dark(o.timeTo)) {
      d = { ...d, objects: objectsOf(d).map((x) => (x.id === id ? { ...x, opacity: 0 } : x)), events: [...eventsOf(d), { at: r3(change.at + change.dur * 0.3), obj: id, call: "opacity", args: { value: 1 }, dur: r3(change.dur * 0.7), ease: "inOutSine" }] };
    } else if (change && dark(time)) {
      d = { ...d, events: [...eventsOf(d), { at: change.at, obj: id, call: "opacity", args: { value: 0 }, dur: r3(change.dur * 0.6), ease: "inOutSine" }] };
    } else { d = removeSceneObject(d, id).doc; notes.push(`"${id}" left out (it belongs to dusk and night).`); }
  }
  return { doc: d, notes };
}

/** Indoors: the window light of a time of day on "sun" and "fill" (no sky; the background stays). */
function interiorLight(d: SceneDoc, time: TimeOfDay, change?: { at: number; dur: number }): SceneDoc {
  const L = TIME_OF_DAY_LIGHT[time];
  const lights = (worldOf(d).lights as SceneLight[] | undefined) ?? [];
  const has = (id: string) => lights.some((l) => l.id === id);
  if (change) {
    const ev = (obj: string, call: string, value: unknown): SceneEvent => ({ at: change.at, obj, call, args: { value }, dur: change.dur, ease: "inOutSine" });
    const add: SceneEvent[] = [];
    if (has("fill")) add.push(ev("fill", "color", L.fill), ev("fill", "intensity", r3(L.fillI * 0.8 + 0.15)));
    if (has("sun")) add.push(ev("sun", "color", L.sun), ev("sun", "intensity", r3(L.sunI * 0.5)));
    return { ...d, events: [...eventsOf(d), ...add] };
  }
  const next = lights.map((l) => (l.id === "fill" ? { ...l, color: L.fill, intensity: r3(Math.max(l.intensity ?? 0.3, L.fillI * 0.8 + 0.15)) } : l.id === "sun" ? { ...l, color: L.sun, intensity: r3(L.sunI * 0.5) } : l));
  return { ...d, world: { ...worldOf(d), lights: next } as SceneDoc["world"] };
}

/** Angles a framing camera tries, in order, when its subject is hidden or outside the frame. */
const ANGLES: SceneShotAngle[] = ["front", "three-quarter-left", "three-quarter-right", "left", "right"];

/** Turn framing cameras whose subject the checks find hidden or outside the frame (up to six rounds: every angle once). */
export function fitFramingCameras(d: SceneDoc, rounds = 6): { doc: SceneDoc; notes: string[] } {
  const notes: string[] = [];
  const tried = new Map<number, Set<string>>();
  for (let round = 0; round < rounds; round++) {
    const warn = checkScene(d).filter((c) => c.level === "warning" && c.camera && (c.kind === "occluded" || c.kind === "out-of-frame"));
    if (!warn.length) break;
    let changed = false;
    const events = eventsOf(d).slice();
    const moved = new Set<number>();
    for (const c of warn) {
      // The camera's frame event in force at that time, on a subject the warning names.
      const k = events.map((e, i) => ({ e, i })).filter(({ e }) => e.obj === c.camera && e.call === "frame" && e.at <= c.at + 1e-6 && c.objects?.includes(String(e.args?.subject))).pop()?.i;
      if (k === undefined || moved.has(k)) continue;
      moved.add(k);
      const set = tried.get(k) ?? new Set([String(events[k].args?.angle ?? "front")]);
      const next = ANGLES.find((a) => !set.has(a));
      if (!next) continue;
      set.add(next); tried.set(k, set);
      events[k] = { ...events[k], args: { ...events[k].args, angle: next } };
      notes.push(`${c.camera}: ${c.kind === "occluded" ? "subject hidden" : "subject outside the frame"} at ${c.at}s → angle ${next}.`);
      changed = true;
    }
    if (!changed) break;
    d = { ...d, events };
  }
  return { doc: d, notes };
}

/** A project template (save_asset kind "template") or a built-in one, by id or title. */
export function findSceneTemplate(ref: unknown, lib: SceneLibraryStore | undefined): { kind: "builtin"; spec: SceneTemplateSpec } | { kind: "project"; id: string; title: string; scene: SceneDoc } | undefined {
  if (typeof ref !== "string" || !ref.trim()) return undefined;
  const mine = Object.values(lib ?? {}).filter((a) => a.kind === "template" && a.block?.scene);
  const n = norm(ref);
  const p = mine.find((a) => a.id === ref) ?? mine.find((a) => norm(a.title) === n);
  if (p) return { kind: "project", id: p.id, title: p.title, scene: p.block!.scene! };
  const b = builtinTemplate(ref);
  return b ? { kind: "builtin", spec: b } : undefined;
}

/** Check overrides (the messages name the choices). */
export function templateOverridesProblem(o: Record<string, unknown>): string | undefined {
  for (const k of ["timeOfDay", "timeTo"] as const) if (o[k] !== undefined && !(TIMES_OF_DAY as readonly unknown[]).includes(o[k])) return `"${k}" must be one of ${TIMES_OF_DAY.join(", ")}.`;
  if (o.palette !== undefined && !(SCENE_PALETTES as readonly unknown[]).includes(o.palette)) return `"palette" must be one of ${SCENE_PALETTES.join(", ")}.`;
  if (o.post !== undefined && !(SCENE_POST_PRESETS as readonly unknown[]).includes(o.post)) return `"post" must be one of ${SCENE_POST_PRESETS.join(", ")}.`;
  if (o.style !== undefined && !styleNameOf(o.style)) return `"style" must be one of ${SCENE_STYLES.join(", ")} (or a word for one).`;
  if (o.durationSec !== undefined && !(num(o.durationSec) && o.durationSec > 0 && o.durationSec <= 600)) return '"durationSec" must be seconds (0–600).';
  if (o.seed !== undefined && !num(o.seed)) return '"seed" must be a number.';
  if (o.name !== undefined && typeof o.name !== "string") return '"name" must be text.';
  if (o.blocking !== undefined && typeof o.blocking !== "string") return '"blocking" must be text (block_action sentences).';
  if (o.characters !== undefined) {
    if (!Array.isArray(o.characters) || o.characters.length > 8) return '"characters" must be a list (up to 8) of names or { id?, name?, asset?: a character asset id or "mannequin", use?: a saved character, height?, body? }.';
    for (const [i, c] of o.characters.entries()) {
      if (typeof c === "string") continue;
      if (!isObj(c)) return `characters[${i}] must be a name or { id?, name?, asset?, use? }.`;
      if (c.id !== undefined && (typeof c.id !== "string" || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(c.id) || c.id === SCENE_CAMERA)) return `characters[${i}].id must start with a letter (letters, digits, - and _).`;
      const extra = Object.keys(c).filter((k) => !["id", "name", "asset", "use", "height", "body"].includes(k));
      if (extra.length) return `characters[${i}]: unknown field ${extra.map((k) => `"${k}"`).join(", ")} (id, name, asset, use, height, body).`;
    }
  }
  return undefined;
}

/**
 * Start a scene from a template (built-in id / title or a project template) with overrides. Returns the whole scene
 * (validated) and a compact report: the roles and who fills them, the cameras and shots, the beats of the blocking.
 */
export function sceneFromTemplate(ref: unknown, o: TemplateOverrides = {}, lib?: SceneLibraryStore): { doc: SceneDoc; report: TemplateReport } | { error: string } {
  const t = findSceneTemplate(ref, lib);
  if (!t) return fail(`No template ${JSON.stringify(ref)}. Templates: ${sceneTemplateList(lib).map((x) => x.id).join(", ")}.`);
  const bad = templateOverridesProblem(o as Record<string, unknown>);
  if (bad) return fail(bad);
  const built = t.kind === "builtin" ? compileSpec(t.spec, o, lib) : fromSaved(t.scene, o, lib);
  if ("error" in built) return built;
  const notes = [...built.notes];
  const spec = t.kind === "builtin" ? t.spec : undefined;
  const mood = applyMood(built.doc, o, spec ? spec : {});
  if ("error" in mood) return mood;
  let d = mood.doc;
  notes.push(...mood.notes);
  d = { ...d, name: o.name ?? (t.kind === "builtin" ? t.spec.title : d.name ?? t.title) };
  if (o.style !== undefined) { const st = setSceneStyle(d, o.style); if ("error" in st) return st; d = st.doc; }
  let beats: string[] | undefined, skipped: TemplateReport["skipped"];
  if (o.blocking) {
    const b = blockAction(d, { text: o.blocking, at: 0.5 });
    if ("error" in b) return fail(`blocking: ${b.error}`);
    d = b.doc;
    beats = b.beats.map((x) => `${x.at}s ${x.beat.who} ${x.beat.do}${x.beat.target !== undefined ? ` ${typeof x.beat.target === "string" ? x.beat.target : JSON.stringify(x.beat.target)}` : ""}${x.dur ? ` (${x.dur}s)` : ""}`);
    if (b.skipped.length) skipped = b.skipped;
    // The planned length grows to fit the action.
    if (num(d.durationSec) && b.endSec > d.durationSec) notes.push(`The blocking ends at ${b.endSec}s.`);
  }
  const fit = fitFramingCameras(d);
  d = fit.doc; notes.push(...fit.notes);
  const errors = validateScene(d).filter((i) => i.level === "error");
  if (errors.length) return fail(`The template's scene would not be valid: ${errors.slice(0, 4).map((i) => `${i.path}: ${i.message}`).join(" ")}`);
  const cams = [SCENE_CAMERA, ...(((worldOf(d).cameras as { id: string }[] | undefined) ?? []).map((c) => c.id))];
  const shots = sceneShots(d).map((s) => `${s.at}s ${s.camera}`).join(" → ") || "camera throughout";
  return { doc: d, report: { template: t.kind === "builtin" ? t.spec.id : t.id, title: t.kind === "builtin" ? t.spec.title : t.title, roles: built.roles, cameras: cams, shots, notes, ...(beats ? { beats } : {}), ...(skipped ? { skipped } : {}) } };
}

// ---------------------------------------------------------------------------------------------- user templates

/** Embedded files that go to the project library when a scene is saved as a template (models and images; scripts stay). */
const LIBRARY_FILE = /\.(glb|vrm|hdr|jpe?g|png|webp)$/i;

/**
 * A scene saved as a project template: the whole scene; embedded models and images are listed to go to the project
 * library once (the template refers to them by the ids given here), small script files stay in it.
 */
export function templateFromScene(doc: SceneDoc, lib: SceneLibraryStore | undefined): { scene: SceneDoc; embedded: { file: string; id: string; dataUrl: string; license?: string; author?: string; source?: string; title?: string }[] } {
  const files = isObj(doc.files) ? (doc.files as Record<string, unknown>) : {};
  const keep: Record<string, string> = {};
  const assets: Record<string, string> = { ...sceneAssetRefs(doc) };
  const embedded: { file: string; id: string; dataUrl: string; license?: string; author?: string; source?: string; title?: string }[] = [];
  const taken: SceneLibraryStore = { ...(lib ?? {}) };
  for (const [name, data] of Object.entries(files)) {
    if (typeof data !== "string") continue;
    if (!LIBRARY_FILE.test(name)) { keep[name] = data; continue; }
    const entry = isObj(doc.library) ? (doc.library as Record<string, { license?: string; author?: string; source?: string; title?: string }>)[name] : undefined;
    const id = projectAssetId(taken, name.replace(/\.[^.]+$/, ""));
    taken[id] = { id } as never;
    embedded.push({ file: name, id, dataUrl: data, ...(entry ?? {}) });
    assets[name] = id;
  }
  const { files: _f, library: _l, assets: _a, ...rest } = doc; void _f; void _l; void _a;
  const scene: SceneDoc = { ...structuredClone(rest), ...(Object.keys(keep).length ? { files: keep } : {}), ...(Object.keys(assets).length ? { assets } : {}) } as SceneDoc;
  return { scene, embedded };
}
