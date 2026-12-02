/**
 * Scene Phase 10 (#365): one-word style presets for `dionysus.scene/1`. Pure: no DOM, no three.js.
 *
 * `world.style` names a preset ("anime", "painterly", "arcane", "storybook", "diorama") that sets the materials,
 * outlines, rim light, cel / face shading, grading, post-processing (god rays, brush strokes, paper, tilt-shift),
 * shadow filter, lamp halos, water shoreline and scatter sway together. An object's `style` picks another preset for
 * that object (its materials) or "none" to keep the plain look; anything the scene sets itself wins over the preset
 * (an object's `material`, a field of `world.post`, a light's `shadow.radius` or `halo`, a water's `shore`, a
 * scatter's `fullSway`), merged field by field.
 *
 * `styledDoc(doc)` returns the document with the preset filled in — the same object when nothing has a style, so
 * older scenes are untouched. The evaluator (`stateAt`) and the scene pages draw the styled document; the stored scene
 * keeps only the word, so changing the preset later restyles everything.
 */
import type { SceneDoc, SceneObject } from "./scene";
import type { SceneMaterial, SceneMaterialType, ScenePost, SceneShadowType } from "./sceneLook";

export const SCENE_STYLES = ["anime", "painterly", "arcane", "storybook", "diorama"] as const;
export type SceneStyleName = (typeof SCENE_STYLES)[number];

/** What a preset sets. Materials are per kind of object; the rest is the world's. */
export interface SceneStylePreset {
  label: string;
  /** One line for people and agents: what the look is. */
  description: string;
  /** Shapes and models (not characters, terrain or scatter). */
  material: SceneMaterial;
  character: SceneMaterial;
  terrain: SceneMaterial;
  scatter: SceneMaterial;
  post: ScenePost;
  shadows: SceneShadowType;
  /** shadow.radius for shadow-casting lights that set none (vsm blurs by it). */
  shadowRadius: number;
  /** Halo on point lights (lamps) that set none. */
  halo?: { size: number; strength: number };
  /** Water shoreline foam width (units) for water that sets none. */
  shore: number;
  /** Scatters sway their shadows and outlines. */
  fullSway: boolean;
}

const outline = (color: string, width: number) => ({ color, width });
const rim = (color: string, strength: number, power: number) => ({ color, strength, power });

export const SCENE_STYLE_PRESETS: Record<SceneStyleName, SceneStylePreset> = {
  anime: {
    label: "Anime cel",
    description: "Genshin-like: crisp cel shading with cool tinted shadows, clean ink outlines, soft face shading, bright saturated colour, bloom and god rays.",
    material: { type: "cel", threshold: 0.5, softness: 0.03, shadowColor: "#a99cc8", outline: outline("#2b2433", 0.012), rim: rim("#fff3df", 0.35, 4) },
    character: { type: "cel", threshold: 0.47, softness: 0.025, shadowColor: "#e7a597", face: 0.85, outline: outline("#3a2626", 0.008), rim: rim("#ffffff", 0.55, 3.5) },
    terrain: { type: "cel", threshold: 0.45, softness: 0.08, shadowColor: "#9aacce" },
    scatter: { type: "cel", threshold: 0.45, softness: 0.06, shadowColor: "#8ea4c6", outline: outline("#1f2a1c", 0.006) },
    post: { toneMapping: "aces", exposure: 1.05, contrast: 1.08, saturation: 1.25, lift: [0.02, 0.01, 0.04], gain: [1.02, 1, 0.98], vignette: 0.15, bloom: { strength: 0.55, radius: 0.5, threshold: 0.8 }, godRays: { strength: 0.6 }, aa: "smaa" },
    shadows: "pcfsoft", shadowRadius: 2, halo: { size: 1.4, strength: 0.9 }, shore: 0.6, fullSway: true,
  },
  painterly: {
    label: "Painterly",
    description: "BotW-like: soft wide light bands, blue shadows, brushy painted texture and brush-stroke filter, gentle contrast, long soft shadows and light shafts.",
    material: { type: "cel", threshold: 0.45, softness: 0.18, shadowColor: "#7484b4", grain: 0.35, rim: rim("#fff1c9", 0.25, 3) },
    character: { type: "cel", threshold: 0.45, softness: 0.12, shadowColor: "#c99288", face: 0.7, grain: 0.2, rim: rim("#fff1c9", 0.35, 3) },
    terrain: { type: "cel", threshold: 0.42, softness: 0.22, shadowColor: "#7d8fb8", grain: 0.5 },
    scatter: { type: "cel", threshold: 0.42, softness: 0.2, shadowColor: "#6f86b0", grain: 0.45 },
    post: { toneMapping: "aces", exposure: 1.1, contrast: 0.95, saturation: 1.1, lift: [0.04, 0.04, 0.06], gamma: [1.05, 1.02, 1], bloom: { strength: 0.35, radius: 0.6, threshold: 0.85 }, godRays: { strength: 0.75 }, paint: 0.6, aa: "fxaa" },
    shadows: "vsm", shadowRadius: 6, halo: { size: 1.8, strength: 0.7 }, shore: 0.8, fullSway: true,
  },
  arcane: {
    label: "Arcane-like",
    description: "Textured painted surfaces, hard high-contrast light with deep blue shadows and warm orange rims, heavy ink outlines, canvas texture, grain and vignette.",
    material: { type: "cel", threshold: 0.55, softness: 0.06, shadowColor: "#2e3552", grain: 0.6, outline: outline("#140f1a", 0.016), rim: rim("#ffb36b", 0.7, 2.5) },
    character: { type: "cel", threshold: 0.52, softness: 0.05, shadowColor: "#5c3c4c", face: 0.6, grain: 0.35, outline: outline("#140f1a", 0.01), rim: rim("#ffb36b", 0.8, 2.5) },
    terrain: { type: "cel", threshold: 0.5, softness: 0.1, shadowColor: "#2b3150", grain: 0.7 },
    scatter: { type: "cel", threshold: 0.5, softness: 0.08, shadowColor: "#26304a", grain: 0.6, outline: outline("#120e16", 0.008) },
    post: { toneMapping: "aces", exposure: 1, contrast: 1.35, saturation: 0.9, lift: [-0.02, 0, 0.04], gamma: [1, 0.98, 0.92], gain: [1.08, 1, 0.92], vignette: 0.45, grain: 0.18, bloom: { strength: 0.7, radius: 0.4, threshold: 0.7 }, godRays: { strength: 0.9 }, paper: 0.25, aa: "smaa" },
    shadows: "pcf", shadowRadius: 1, halo: { size: 1.2, strength: 1.2 }, shore: 0.4, fullSway: true,
  },
  storybook: {
    label: "Storybook",
    description: "A picture book: pastel banded toon light, thin brown outlines, warm soft shadows, watercolour-paper texture and a warm vignette.",
    material: { type: "toon", steps: 4, grain: 0.2, outline: outline("#4a3426", 0.014), rim: rim("#fff7e8", 0.3, 3) },
    character: { type: "cel", threshold: 0.45, softness: 0.1, shadowColor: "#d9a08f", face: 0.9, outline: outline("#4a3426", 0.009), rim: rim("#fff7e8", 0.4, 3) },
    terrain: { type: "toon", steps: 4, grain: 0.3 },
    scatter: { type: "toon", steps: 4, grain: 0.25, outline: outline("#4a3426", 0.008) },
    post: { toneMapping: "aces", exposure: 1.12, contrast: 0.9, saturation: 0.85, lift: [0.06, 0.05, 0.03], gain: [1.04, 1, 0.92], vignette: 0.35, bloom: { strength: 0.3, radius: 0.7, threshold: 0.9 }, paper: 0.6, aa: "fxaa" },
    shadows: "vsm", shadowRadius: 8, halo: { size: 1.6, strength: 0.6 }, shore: 0.5, fullSway: true,
  },
  diorama: {
    label: "Low-poly diorama",
    description: "A tabletop miniature: flat faceted shading, saturated toy colours, crisp soft-edged shadows and a tilt-shift blur.",
    material: { type: "standard", flat: true, roughness: 0.9, metalness: 0 },
    character: { type: "standard", flat: true, roughness: 0.85, metalness: 0 },
    terrain: { type: "standard", flat: true, roughness: 1, metalness: 0 },
    scatter: { type: "standard", flat: true, roughness: 0.9, metalness: 0 },
    post: { toneMapping: "aces", exposure: 1.15, contrast: 1.1, saturation: 1.35, vignette: 0.2, bloom: { strength: 0.25, radius: 0.4, threshold: 0.9 }, tiltShift: 0.7, aa: "smaa" },
    shadows: "pcfsoft", shadowRadius: 2, shore: 0.4, fullSway: false,
  },
};

/** Words a person or an agent may use for each preset (lower case). */
const STYLE_ALIASES: [SceneStyleName, RegExp][] = [
  ["anime", /\b(anime(?:[ -]?cel)?|cel[ -]?shaded|genshin(?:-like)?|toon[ -]?anime|manga)\b/],
  ["painterly", /\b(painterly|painted|botw(?:-like)?|zelda|breath of the wild|ghibli|gouache|oil[ -]?paint(?:ing)?)\b/],
  ["arcane", /\b(arcane(?:-like)?|textured high[ -]contrast|graphic[ -]novel|fortiche)\b/],
  ["storybook", /\b(storybook|story[ -]book|picture[ -]book|children'?s book|watercolou?r)\b/],
  ["diorama", /\b(diorama|low[ -]?poly(?: diorama)?|miniature|tilt[ -]?shift|tabletop)\b/],
];

/** The preset a word or phrase names ("anime cel", "BotW-like", "low-poly diorama"), if any. */
export function styleNameOf(text: unknown): SceneStyleName | undefined {
  if (typeof text !== "string") return undefined;
  const s = text.toLowerCase().trim();
  if ((SCENE_STYLES as readonly string[]).includes(s)) return s as SceneStyleName;
  for (const [name, re] of STYLE_ALIASES) if (re.test(s)) return name;
  return undefined;
}
export const isSceneStyle = (v: unknown): v is SceneStyleName => typeof v === "string" && (SCENE_STYLES as readonly string[]).includes(v);

// ------------------------------------------------------------------------------------------------ merging

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Preset material under the object's own (a name sets the type; an object's fields win; outline / rim merge). */
export function mergeMaterial(preset: SceneMaterial, own: unknown): SceneMaterial {
  if (typeof own === "string") return { ...preset, type: own as SceneMaterialType };
  if (!isObj(own)) return { ...preset };
  const out: Record<string, unknown> = { ...preset, ...own };
  for (const k of ["outline", "rim"] as const) {
    const p = preset[k], o = own[k];
    if (isObj(o) && isObj(p)) out[k] = { ...p, ...o };
    else if (o === true && p !== undefined) out[k] = p;
  }
  return out as SceneMaterial;
}

/** Preset post under the scene's own: fields of the scene win; effect objects merge; `false` turns an effect off. */
export function mergePost(preset: ScenePost, own: unknown): ScenePost {
  if (!isObj(own)) return structuredClone(preset);
  const out: Record<string, unknown> = { ...structuredClone(preset), ...own };
  for (const k of ["bloom", "dof", "ssao", "godRays"] as const) {
    const p = (preset as Record<string, unknown>)[k], o = own[k];
    if (isObj(o) && isObj(p)) out[k] = { ...p, ...o };
    else if (o === true && p !== undefined) out[k] = p;
  }
  return out as ScenePost;
}

type MaterialKind = "material" | "character" | "terrain" | "scatter";
/** Which preset material an object takes (undefined: the preset leaves it alone). */
function kindOf(o: SceneObject, own: boolean): MaterialKind | undefined {
  if (o.water || o.particles) return undefined;
  if (o.character) return "character";
  if (o.terrain) return "terrain";
  if (o.scatter) return "scatter";
  // A Script object keeps its own look unless it names a style itself.
  if (o.script && !own) return undefined;
  return "material";
}

const memo = new WeakMap<SceneDoc, SceneDoc>();
/** The document with its style presets filled in (the same object when nothing has a style). */
export function styledDoc(doc: SceneDoc): SceneDoc {
  if (!doc || typeof doc !== "object") return doc;
  const hit = memo.get(doc);
  if (hit) return hit;
  const w = isObj(doc.world) ? doc.world : undefined;
  const ws = w && isSceneStyle(w.style) ? w.style : undefined;
  const objects = Array.isArray(doc.objects) ? doc.objects : [];
  const anyOwn = objects.some((o) => isObj(o) && isSceneStyle(o.style));
  if (!ws && !anyOwn) { memo.set(doc, doc); return doc; }
  const P = ws ? SCENE_STYLE_PRESETS[ws] : undefined;
  let world = w;
  if (P && w) {
    const lights = Array.isArray(w.lights) ? w.lights.map((l) => {
      if (!isObj(l)) return l;
      let x = l;
      const casts = l.shadow === true || isObj(l.shadow);
      if (casts && !(isObj(l.shadow) && typeof l.shadow.radius === "number")) x = { ...x, shadow: { ...(isObj(l.shadow) ? l.shadow : {}), radius: P.shadowRadius } };
      if (l.type === "point" && l.halo === undefined && P.halo) x = { ...x, halo: { ...P.halo } };
      return x;
    }) : w.lights;
    world = {
      ...w,
      ...(lights ? { lights } : {}),
      post: mergePost(P.post, w.post),
      shadows: isObj(w.shadows) ? { type: P.shadows, ...w.shadows } : { type: P.shadows },
    };
  }
  const objs = objects.map((o) => {
    if (!isObj(o)) return o;
    if (o.style === "none") return o;
    const name = isSceneStyle(o.style) ? o.style : ws;
    if (!name) return o;
    const p = SCENE_STYLE_PRESETS[name];
    let x: SceneObject = o;
    const kind = kindOf(o, isSceneStyle(o.style));
    if (kind) x = { ...x, material: mergeMaterial(p[kind], o.material) };
    if (o.water && isObj(o.water) && o.water.shore === undefined && p.shore > 0) x = { ...x, water: { ...o.water, shore: p.shore } };
    if (o.scatter && isObj(o.scatter) && o.scatter.fullSway === undefined && p.fullSway) x = { ...x, scatter: { ...o.scatter, fullSway: true } };
    return x;
  });
  const out: SceneDoc = { ...doc, ...(world ? { world } : {}), objects: objs };
  memo.set(doc, out);
  return out;
}

// ------------------------------------------------------------------------------------------------ checks

type Report = (path: string, message: string) => void;
const STYLE_LIST = SCENE_STYLES.map((s) => `"${s}"`).join(", ");

/** Problems with world.style and objects' style. */
export function validateStyles(raw: Record<string, unknown>, err: Report, warn: Report) {
  const w = isObj(raw.world) ? raw.world : undefined;
  if (w && w.style !== undefined && !isSceneStyle(w.style)) {
    const guess = styleNameOf(w.style);
    err("world.style", `must be one of ${STYLE_LIST}${guess ? ` (did you mean "${guess}"?)` : ""}.`);
  }
  const objects = Array.isArray(raw.objects) ? raw.objects : [];
  objects.forEach((o, i) => {
    if (!isObj(o) || o.style === undefined) return;
    if (o.style !== "none" && !isSceneStyle(o.style)) {
      const guess = styleNameOf(o.style);
      err(`objects[${i}].style`, `must be one of ${STYLE_LIST} or "none"${guess ? ` (did you mean "${guess}"?)` : ""}.`);
    } else if (o.style === "none" && !(w && isSceneStyle(w.style))) warn(`objects[${i}].style`, "\"none\" opts out of the scene's style, but the scene has no world.style.");
    else if ((o.water || o.particles) && o.style !== "none") warn(`objects[${i}].style`, "Water and particles keep their own look; only the scene's style sets a water's shoreline.");
  });
}

/** A short text of the presets, for tool descriptions and guides. */
export function styleGuideText(): string {
  return SCENE_STYLES.map((s) => `"${s}" — ${SCENE_STYLE_PRESETS[s].description}`).join(" ");
}
