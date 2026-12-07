/**
 * Scene Phase 5 (#354): world building for `dionysus.scene/1`. Pure: no DOM, no three.js. Everything is optional, so a
 * scene without these fields renders exactly as before.
 *
 * An object becomes a world piece with one of four fields (not with `script` or `character`):
 * - `terrain`: ground from seeded noise or a height grid, with flat areas (a street, a yard), a raised rim, beds carved
 *   under water, and up to four painted / blended layers (colour and an optional tiled texture by height, slope or
 *   brush strokes).
 * - `scatter`: many copies of the object's model (a GLB, e.g. a library tree) or shape placed over an area by a seed —
 *   count, spacing, scale / rotation / tilt jitter, colour variation, exclusion zones (it avoids the scene's other
 *   objects and water by default), sitting on the terrain, swaying in the wind (a shader driven by scene time) and
 *   drawn as chunked instanced meshes (frustum culling, optional distance culling).
 * - `water`: a stylized stream (a ribbon along a path) or pond (a rectangle or ellipse): toon bands, foam at the edges
 *   and animated ripples, all from scene time.
 * - `particles`: presets (dust motes, fireflies, rain, snow, embers) moved in a shader by scene time and a seed.
 *
 * `world.wind` sets the wind (strength, speed, direction) for swaying scatters and drifting particles; `library`
 * records each file's licence and credit (the asset browser: CC0 packs and the built-in starter pack).
 *
 * Every placement (scatter instances, terrain heights and layer weights, water centre lines) is computed here from the
 * scene alone and handed to the page (render/scenePage.ts `worldDataTag`), so a frame depends only on the scene and t.
 */
import type { SceneDoc, SceneObject, Vec3 } from "./scene";

// ------------------------------------------------------------------------------------------------ types

export interface SceneWind { strength?: number; speed?: number; direction?: number }

/** A flat area of terrain (world x, z): a circle (radius) or a rectangle (size [w, d], turned by rotation degrees). */
export interface SceneTerrainFlat { at: [number, number]; radius?: number; size?: [number, number]; rotation?: number; height?: number; blend?: number }
/** A brush stroke that paints a layer: a circle at a world point. */
export interface SceneTerrainPaint { at: [number, number]; radius: number; strength?: number }
export interface SceneTerrainLayer {
  color: string;
  /** An image file in `files` (e.g. an ambientCG colour map), tiled every `tile` units and tinted by `color`. */
  texture?: string;
  tile?: number;
  /** Where the layer covers (layers after the first): a height band [min, max] and / or a slope band [min, max] degrees. */
  height?: [number, number];
  slope?: [number, number];
  paint?: SceneTerrainPaint[];
}
export interface SceneTerrain {
  /** Width and depth (a number for a square); default 40. */
  size?: number | [number, number];
  /** Grid segments along each side (8–256); default 64. */
  resolution?: number;
  /** Hill height (units); default 2. */
  height?: number;
  noise?: { scale?: number; octaves?: number; seed?: number };
  /** A height grid (rows from back to front, values 0–1 × height) instead of noise. */
  heights?: number[][];
  /** Extra height rising towards the edges (hides the horizon); default 0. */
  rim?: number;
  flat?: SceneTerrainFlat[];
  /** Flatten the ground under the scene's other objects (houses, props) to where they stand; default true. */
  flatUnder?: boolean;
  layers?: SceneTerrainLayer[];
}

/** An area scatter avoids: an object id (and its "<id>-…" parts), or a circle / rectangle at a world point. */
export type SceneScatterExclude = string | { at: [number, number]; radius?: number; size?: [number, number]; rotation?: number };
export interface SceneScatter {
  /** Copies (1–20000); default 200. */
  count?: number;
  /** The area around the object's position: a number (square) or [w, d]; default [20, 20]. `round`: an ellipse. */
  area?: number | [number, number];
  round?: boolean;
  seed?: number;
  /** Least distance between copies (units); default none. */
  spacing?: number;
  /** Scale range [min, max] (or one number); default [0.8, 1.2]. */
  scale?: number | [number, number];
  /** Random turn range in degrees (default 360) and random lean up to `tilt` degrees (default 0). */
  rotation?: number;
  tilt?: number;
  /** Brightness variation 0–1 between copies (default 0.15). */
  vary?: number;
  /** Avoid the scene's other objects and water (default true), plus these areas; margin around them (default 0.3). */
  avoid?: boolean;
  exclude?: SceneScatterExclude[];
  margin?: number;
  /** Skip spots steeper than this (degrees). */
  maxSlope?: number;
  /** Sit on the terrain (default true when there is one). */
  onTerrain?: boolean;
  /** Sway in the wind: 0 (still, default) to 2. */
  wind?: number;
  /**
   * Distance culling: chunks farther than `distance` from the camera are not drawn. Scene Phase 10 (#365): chunks
   * farther than `simplify` draw a simpler mesh (vertex clustering on a grid of `detail` cells across, 2–32, default 6).
   */
  lod?: { distance?: number; simplify?: number; detail?: number };
  /** Scene Phase 10 (#365): shadows and outlines sway with the copies, and copies draw the material's outline (default false). */
  fullSway?: boolean;
}

export interface SceneWater {
  /** A stream: a path of [x, z] points (relative to the object's position), smoothed. Without it, a pond. */
  path?: [number, number][];
  width?: number;
  /** A pond's size: a number (square) or [w, d]; default [8, 8]; `round`: an ellipse. */
  size?: number | [number, number];
  round?: boolean;
  color?: string;
  deep?: string;
  foam?: string;
  /** Foam band at the edges (units); default 0.25. */
  foamWidth?: number;
  /** Ripples 0–1 (default 0.5) and flow speed (units/s, default 0.6). */
  waves?: number;
  speed?: number;
  /** How deep it carves a bed into terrain (units); default 0.4. */
  depth?: number;
  opacity?: number;
  /**
   * Scene Phase 10 (#365): depth-aware shoreline (units, default 0 = off): foam where anything — banks, rocks, legs,
   * piers — meets the water, and colour that deepens with the real depth below the surface.
   */
  shore?: number;
}

export const PARTICLE_PRESETS = ["dust", "fireflies", "rain", "snow", "embers"] as const;
export type SceneParticlePreset = (typeof PARTICLE_PRESETS)[number];
export interface SceneParticles {
  preset?: SceneParticlePreset;
  count?: number;
  /** The box they live in: [w, h, d] from the object's position up. */
  area?: [number, number, number];
  color?: string;
  size?: number;
  speed?: number;
  seed?: number;
  /** Additive glow (fireflies, embers): 0 = drawn normally. */
  glow?: number;
}

/** Where a file came from: licence (e.g. "CC0-1.0") and credit. */
export interface SceneLibraryEntry { title?: string; author?: string; license: string; source?: string; pack?: string; kind?: string; tags?: string[] }

export const WORLD_KINDS = ["terrain", "scatter", "water", "particles"] as const;
export type SceneWorldKind = (typeof WORLD_KINDS)[number];

// ------------------------------------------------------------------------------------------------ helpers

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const isColor = (v: unknown): v is string => typeof v === "string" && HEX_RE.test(v);
const isXZ = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(num);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { if (a === b) return x < a ? 0 : 1; const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const D2R = Math.PI / 180;

/** The world kind of an object, if it is a world piece. */
export function worldKindOf(o: unknown): SceneWorldKind | undefined {
  if (!isObj(o)) return undefined;
  for (const k of WORLD_KINDS) if (o[k] !== undefined) return k;
  return undefined;
}

/** A seeded generator (mulberry32): the same numbers for one seed every time. */
export function seeded(seed: number): () => number {
  let a = (Math.floor(seed * 9973) ^ 0x9e3779b9) >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hash2(x: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth value noise in [0, 1]. */
export function valueNoise(x: number, z: number, seed: number): number {
  const x0 = Math.floor(x), z0 = Math.floor(z), fx = x - x0, fz = z - z0;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(x0, z0, seed), b = hash2(x0 + 1, z0, seed), c = hash2(x0, z0 + 1, seed), d = hash2(x0 + 1, z0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
/** Fractal noise in [0, 1]. */
export function fbm(x: number, z: number, octaves: number, seed: number): number {
  let sum = 0, amp = 1, norm = 0, f = 1;
  for (let i = 0; i < octaves; i++) { sum += valueNoise(x * f, z * f, seed + i * 17) * amp; norm += amp; amp *= 0.5; f *= 2.03; }
  return sum / norm;
}

const sizeOf = (v: unknown, d: [number, number]): [number, number] => num(v) && v > 0 ? [v, v] : isXZ(v) && v[0] > 0 && v[1] > 0 ? [v[0], v[1]] : d;
const objectsOf = (doc: Pick<SceneDoc, "objects">) => (Array.isArray(doc.objects) ? doc.objects : []).filter((o): o is SceneObject => isObj(o) && typeof o.id === "string");
const posOf = (o: SceneObject): Vec3 => (Array.isArray(o.position) && o.position.length === 3 && o.position.every(num) ? o.position as Vec3 : [0, 0, 0]);

// ------------------------------------------------------------------------------------------------ water

/** A water object's smoothed centre line (relative points) or its pond rectangle, plus its level. */
export function waterShape(o: SceneObject): { kind: "stream"; points: [number, number][]; width: number } | { kind: "pond"; size: [number, number]; round: boolean } | undefined {
  const w = o.water;
  if (!isObj(w)) return undefined;
  if (Array.isArray(w.path) && w.path.length >= 2 && w.path.every(isXZ)) return { kind: "stream", points: smoothPath(w.path), width: num(w.width) && w.width > 0 ? w.width : 1.6 };
  return { kind: "pond", size: sizeOf(w.size, [8, 8]), round: w.round === true };
}

/** A Catmull-Rom curve through the points, sampled about every 0.4 units. */
export function smoothPath(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) {
    const [a, b] = pts, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.4));
    return Array.from({ length: n + 1 }, (_, i) => [r3(a[0] + ((b[0] - a[0]) * i) / n), r3(a[1] + ((b[1] - a[1]) * i) / n)]);
  }
  const out: [number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 0.4));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([r3(f(p0[0], p1[0], p2[0], p3[0])), r3(f(p0[1], p1[1], p2[1], p3[1]))]);
    }
  }
  out.push([...pts[pts.length - 1]]);
  return out;
}

/** Distance from a point to a polyline. */
function polylineDistance(pts: [number, number][], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz || 1e-9;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / len2, 0, 1);
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

/** How far a world point is inside a water object (> 0 inside, < 0 outside, in units from its edge) and its level. */
export function waterDepthAt(o: SceneObject, x: number, z: number): { inside: number; half: number; y: number } | undefined {
  const s = waterShape(o);
  if (!s) return undefined;
  const p = posOf(o), lx = x - p[0], lz = z - p[2];
  if (s.kind === "stream") { const half = s.width / 2; return { inside: half - polylineDistance(s.points, lx, lz), half, y: p[1] }; }
  const hx = s.size[0] / 2, hz = s.size[1] / 2;
  if (s.round) { const r = Math.hypot(lx / hx, lz / hz); return { inside: (1 - r) * Math.min(hx, hz), half: Math.min(hx, hz), y: p[1] }; }
  return { inside: Math.min(hx - Math.abs(lx), hz - Math.abs(lz)), half: Math.min(hx, hz), y: p[1] };
}

// ------------------------------------------------------------------------------------------------ terrain

export interface TerrainGrid { id: string; size: [number, number]; n: number; origin: Vec3; heights: Float32Array; weights: Uint8Array; slopes: Float32Array }

function flatWeight(f: SceneTerrainFlat, x: number, z: number): number {
  const blend = num(f.blend) && f.blend >= 0 ? f.blend : 1.5;
  let d: number;
  if (isXZ(f.size)) {
    const a = -(num(f.rotation) ? f.rotation : 0) * D2R, dx = x - f.at[0], dz = z - f.at[1];
    const lx = dx * Math.cos(a) - dz * Math.sin(a), lz = dx * Math.sin(a) + dz * Math.cos(a);
    d = Math.max(Math.abs(lx) - f.size[0] / 2, Math.abs(lz) - f.size[1] / 2);
  } else d = Math.hypot(x - f.at[0], z - f.at[1]) - (num(f.radius) ? f.radius : 2);
  return 1 - smooth(0, Math.max(1e-3, blend), d);
}

/** Terrain height at a local grid point before flats and water (noise or the height grid, plus the rim). */
function rawHeight(t: SceneTerrain, lx: number, lz: number, size: [number, number]): number {
  const H = num(t.height) ? t.height : 2;
  let h: number;
  if (Array.isArray(t.heights) && t.heights.length >= 2 && t.heights.every((r) => Array.isArray(r) && r.length >= 2)) {
    const rows = t.heights, nz = rows.length - 1, nx = rows[0].length - 1;
    const u = clamp((lx / size[0] + 0.5) * nx, 0, nx), v = clamp((lz / size[1] + 0.5) * nz, 0, nz);
    const i = Math.min(nx - 1, Math.floor(u)), j = Math.min(nz - 1, Math.floor(v)), fu = u - i, fv = v - j;
    const g = (r: number, c: number) => (num(rows[r]?.[c]) ? rows[r][c] : 0);
    h = (g(j, i) * (1 - fu) + g(j, i + 1) * fu) * (1 - fv) + (g(j + 1, i) * (1 - fu) + g(j + 1, i + 1) * fu) * fv;
  } else {
    const n = isObj(t.noise) ? t.noise : {};
    const scale = num(n.scale) && n.scale > 0 ? n.scale : 12, oct = num(n.octaves) ? clamp(Math.round(n.octaves), 1, 6) : 4, seed = num(n.seed) ? n.seed : 1;
    h = fbm(lx / scale + 1000, lz / scale + 1000, oct, Math.round(seed * 7919));
    h = clamp((h - 0.25) / 0.5, 0, 1); // spread the bell of fBm over 0–1
  }
  let out = h * H;
  if (num(t.rim) && t.rim) {
    const e = Math.max(Math.abs(lx) / (size[0] / 2), Math.abs(lz) / (size[1] / 2));
    out += t.rim * smooth(0.55, 1, e);
  }
  return out;
}

const terrainCache = new WeakMap<SceneDoc, Map<string, TerrainGrid>>();
/** The terrain's grid: heights (local), slopes (degrees) and four layer weights per vertex (0–255). */
export function terrainGrid(doc: SceneDoc, o: SceneObject): TerrainGrid | undefined {
  const t = o.terrain;
  if (!isObj(t)) return undefined;
  let cache = terrainCache.get(doc);
  if (!cache) { cache = new Map(); terrainCache.set(doc, cache); }
  const hit = cache.get(o.id);
  if (hit) return hit;
  const size = sizeOf(t.size, [40, 40]);
  const n = num(t.resolution) ? clamp(Math.round(t.resolution), 8, 256) : 64;
  const origin = posOf(o);
  const waters = objectsOf(doc).filter((w) => isObj(w.water));
  const flats = Array.isArray(t.flat) ? t.flat.filter((f) => isObj(f) && isXZ(f.at)) : [];
  // Flat ground under the other objects (not characters, which move, nor other world pieces).
  // Objects floating above the ground (a lamp's light, a sign) are skipped: only what stands on or sinks into it counts.
  const groundAt = (wx: number, wz: number) => {
    let h = rawHeight(t, wx - origin[0], wz - origin[2], size);
    for (const f of flats) { const k = flatWeight(f, wx, wz); if (k > 0) h += ((num(f.height) ? f.height - origin[1] : 0) - h) * k; }
    return h + origin[1];
  };
  const under = t.flatUnder === false ? [] : objectsOf(doc).filter((x) => x.id !== o.id && !isObj(x.character)).map((x) => {
    const z = zoneOfObject(x, 0.6);
    if (!z || z.kind === "water") return undefined;
    const y = baseY(x);
    return y <= groundAt(z.x, z.z) + 0.3 ? { z, y } : undefined;
  }).filter((x): x is NonNullable<typeof x> => !!x);
  const N = n + 1, heights = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const lx = (i / n - 0.5) * size[0], lz = (j / n - 0.5) * size[1], wx = lx + origin[0], wz = lz + origin[2];
    let h = rawHeight(t, lx, lz, size);
    for (const f of flats) { const k = flatWeight(f, wx, wz); if (k > 0) h += ((num(f.height) ? f.height - origin[1] : 0) - h) * k; }
    for (const u of under) { const k = 1 - smooth(0, 1.5, zoneDistance(u.z, wx, wz)); if (k > 0) h += (u.y - origin[1] - h) * k; }
    for (const w of waters) {
      const d = waterDepthAt(w, wx, wz);
      if (!d) continue;
      const depth = num(w.water!.depth) ? Math.max(0, w.water!.depth) : 0.4;
      const bed = d.y - origin[1] - 0.06 - depth * clamp(d.inside / Math.max(0.2, d.half), 0, 1);
      const k = smooth(-Math.max(0.6, d.half), 0, d.inside);
      if (k > 0 && h > bed) h += (bed - h) * k;
    }
    heights[j * N + i] = h;
  }
  const slopes = new Float32Array(N * N), cell = [size[0] / n, size[1] / n];
  const H = (i: number, j: number) => heights[clamp(j, 0, n) * N + clamp(i, 0, n)];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const gx = (H(i + 1, j) - H(i - 1, j)) / (2 * cell[0]), gz = (H(i, j + 1) - H(i, j - 1)) / (2 * cell[1]);
    slopes[j * N + i] = Math.atan(Math.hypot(gx, gz)) / D2R;
  }
  const layers = Array.isArray(t.layers) ? t.layers.slice(0, 4) : [];
  const weights = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, h = heights[k] + origin[1], s = slopes[k];
    const wx = (i / n - 0.5) * size[0] + origin[0], wz = (j / n - 0.5) * size[1] + origin[2];
    const w = [1, 0, 0, 0];
    for (let L = 1; L < layers.length; L++) {
      const lay = layers[L];
      if (!isObj(lay)) continue;
      let c = 0;
      if (isXZ(lay.height) || isXZ(lay.slope)) {
        c = 1;
        if (isXZ(lay.height)) c *= smooth(lay.height[0] - 0.25, lay.height[0] + 0.25, h) * (1 - smooth(lay.height[1] - 0.25, lay.height[1] + 0.25, h));
        if (isXZ(lay.slope)) c *= smooth(lay.slope[0] - 4, lay.slope[0] + 4, s) * (1 - smooth(lay.slope[1] - 4, lay.slope[1] + 4, s));
      }
      if (Array.isArray(lay.paint)) for (const p of lay.paint) {
        if (!isObj(p) || !isXZ(p.at) || !num(p.radius)) continue;
        const st = num(p.strength) ? clamp(p.strength, 0, 1) : 1;
        // A soft brush with a slightly ragged edge (seeded by the point), so painted paths don't look stamped.
        const d = Math.hypot(wx - p.at[0], wz - p.at[1]) / Math.max(0.05, p.radius) + (valueNoise(wx * 1.7, wz * 1.7, 31) - 0.5) * 0.35;
        c = Math.max(c, st * (1 - smooth(0.6, 1, d)));
      }
      for (let m = 0; m < 4; m++) w[m] *= 1 - c;
      w[L] += c;
    }
    for (let m = 0; m < 4; m++) weights[k * 4 + m] = Math.round(w[m] * 255);
  }
  const g: TerrainGrid = { id: o.id, size, n, origin, heights, weights, slopes };
  cache.set(o.id, g);
  return g;
}

/** Bilinear sample of a terrain grid at a world point: its world height and slope, or undefined outside it. */
function sampleGrid(g: TerrainGrid, x: number, z: number): { y: number; slope: number } | undefined {
  const lx = x - g.origin[0], lz = z - g.origin[2];
  if (Math.abs(lx) > g.size[0] / 2 || Math.abs(lz) > g.size[1] / 2) return undefined;
  const u = (lx / g.size[0] + 0.5) * g.n, v = (lz / g.size[1] + 0.5) * g.n, N = g.n + 1;
  const i = Math.min(g.n - 1, Math.floor(u)), j = Math.min(g.n - 1, Math.floor(v)), fu = u - i, fv = v - j;
  const lerp2 = (a: Float32Array) => (a[j * N + i] * (1 - fu) + a[j * N + i + 1] * fu) * (1 - fv) + (a[(j + 1) * N + i] * (1 - fu) + a[(j + 1) * N + i + 1] * fu) * fv;
  return { y: lerp2(g.heights) + g.origin[1], slope: lerp2(g.slopes) };
}

/** The ground at a world point: the first terrain covering it (world height and slope), else undefined. */
const terrainLists = new WeakMap<SceneDoc, SceneObject[]>();
export function terrainAt(doc: SceneDoc, x: number, z: number): { y: number; slope: number; id: string } | undefined {
  // Scene Phase 9: the terrain objects, once per document (characters ask for the ground every frame).
  let list = terrainLists.get(doc);
  if (!list) terrainLists.set(doc, (list = objectsOf(doc).filter((o) => isObj(o.terrain))));
  for (const o of list) {
    const g = terrainGrid(doc, o);
    const s = g && sampleGrid(g, x, z);
    if (s) return { ...s, id: o.id };
  }
  return undefined;
}

// ------------------------------------------------------------------------------------------------ scatter

/** Footprints scatter avoids (world x, z): circles, rotated rectangles and water. */
type Zone = { kind: "circle"; x: number; z: number; r: number } | { kind: "rect"; x: number; z: number; hx: number; hz: number; a: number } | { kind: "water"; o: SceneObject; m: number };

function zoneOfObject(o: SceneObject, margin: number): Zone | undefined {
  if (isObj(o.water)) return { kind: "water", o, m: margin };
  if (worldKindOf(o) || o.script) return undefined;
  const p = posOf(o);
  const sc = num(o.scale) ? o.scale : Array.isArray(o.scale) && o.scale.length === 3 ? Math.max(o.scale[0], o.scale[2]) : 1;
  if (isObj(o.character)) return { kind: "circle", x: p[0], z: p[2], r: 0.45 * sc + margin };
  if (typeof o.model === "string") return { kind: "circle", x: p[0], z: p[2], r: ((num(o.size) ? o.size : 1.6) / 2) * sc + margin };
  const s = o.size, arr = (k: number, d: number[]) => (num(s) ? Array(k).fill(s) : Array.isArray(s) && s.length ? (s.length === 1 ? Array(k).fill(s[0]) : s) : d) as number[];
  const yaw = Array.isArray(o.rotation) ? (o.rotation[1] ?? 0) : 0;
  switch (o.shape) {
    case "plane": return undefined; // ground planes and signs
    case "sphere": return { kind: "circle", x: p[0], z: p[2], r: arr(1, [0.5])[0] * sc + margin };
    case "cylinder": case "cone": return { kind: "circle", x: p[0], z: p[2], r: arr(2, [0.5, 1])[0] * sc + margin };
    case "torus": { const [r, t] = arr(2, [0.5, 0.15]); return { kind: "circle", x: p[0], z: p[2], r: (r + t) * sc + margin }; }
    default: {
      const [w, , d] = arr(3, [1, 1, 1]);
      const sx = Array.isArray(o.scale) ? o.scale[0] : sc, sz = Array.isArray(o.scale) ? o.scale[2] : sc;
      return { kind: "rect", x: p[0], z: p[2], hx: ((w ?? 1) / 2) * sx + margin, hz: ((d ?? w ?? 1) / 2) * sz + margin, a: yaw * D2R };
    }
  }
}

/** Signed distance from a zone's edge (< 0 inside); water zones are not used here. */
function zoneDistance(z: Zone, x: number, y: number): number {
  if (z.kind === "circle") return Math.hypot(x - z.x, y - z.z) - z.r;
  if (z.kind === "rect") {
    const dx = x - z.x, dz = y - z.z, c = Math.cos(z.a), s = Math.sin(z.a);
    return Math.max(Math.abs(dx * c - dz * s) - z.hx, Math.abs(dx * s + dz * c) - z.hz);
  }
  return Infinity;
}

/** Where an object stands (the bottom of a shape, a model's or character's position). */
function baseY(o: SceneObject): number {
  const p = posOf(o);
  if (typeof o.model === "string" || isObj(o.character)) return p[1];
  const s = o.size, first = num(s) ? s : Array.isArray(s) && num(s[0]) ? s[0] : undefined;
  const sc = num(o.scale) ? o.scale : Array.isArray(o.scale) && num(o.scale[1]) ? o.scale[1] : 1;
  switch (o.shape) {
    case "sphere": return p[1] - (first ?? 0.5) * sc;
    case "cylinder": case "cone": return p[1] - ((Array.isArray(s) && num(s[1]) ? s[1] : num(s) ? s : 1) / 2) * sc;
    case "torus": case "plane": return p[1];
    default: return p[1] - ((Array.isArray(s) && num(s[1]) ? s[1] : first ?? 1) / 2) * sc;
  }
}

function inZone(z: Zone, x: number, y: number): boolean {
  if (z.kind === "circle") return Math.hypot(x - z.x, y - z.z) < z.r;
  if (z.kind === "rect") {
    const dx = x - z.x, dz = y - z.z, c = Math.cos(z.a), s = Math.sin(z.a);
    // three.js turns +y by yaw: local = R(-yaw) · d
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    return Math.abs(lx) < z.hx && Math.abs(lz) < z.hz;
  }
  const d = waterDepthAt(z.o, x, y);
  return !!d && d.inside > -z.m;
}

/** The zones a scatter object avoids. */
export function scatterZones(doc: SceneDoc, o: SceneObject): Zone[] {
  const s = o.scatter;
  if (!isObj(s)) return [];
  const margin = num(s.margin) && s.margin >= 0 ? s.margin : 0.3;
  const zones: Zone[] = [];
  const all = objectsOf(doc).filter((x) => x.id !== o.id);
  // Characters move, so only an explicit exclude keeps copies off where one stands.
  if (s.avoid !== false) for (const x of all) { if (isObj(x.character)) continue; const z = zoneOfObject(x, margin); if (z) zones.push(z); }
  for (const e of Array.isArray(s.exclude) ? s.exclude : []) {
    if (typeof e === "string") {
      for (const x of all.filter((y) => y.id === e || y.id.startsWith(`${e}-`))) { const z = zoneOfObject(x, margin); if (z) zones.push(z); }
    } else if (isObj(e) && isXZ(e.at)) {
      if (isXZ(e.size)) zones.push({ kind: "rect", x: e.at[0], z: e.at[1], hx: e.size[0] / 2, hz: e.size[1] / 2, a: (num(e.rotation) ? e.rotation : 0) * D2R });
      else zones.push({ kind: "circle", x: e.at[0], z: e.at[1], r: num(e.radius) ? e.radius : 1 });
    }
  }
  return zones;
}

export const SCATTER_MAX = 20000;
/** Floats per instance: x, y, z (relative to the object), yaw, tilt, tilt direction (radians), scale, shade. */
export const SCATTER_STRIDE = 8;
const scatterCache = new WeakMap<SceneDoc, Map<string, Float32Array>>();
/**
 * Where a scatter object's copies go, from the scene alone: seeded candidates over the area, dropped where they fall
 * in an excluded zone, too close to another copy (spacing) or too steep; on the terrain when there is one.
 */
export function scatterInstances(doc: SceneDoc, o: SceneObject): Float32Array {
  const s = o.scatter;
  if (!isObj(s)) return new Float32Array(0);
  let cache = scatterCache.get(doc);
  if (!cache) { cache = new Map(); scatterCache.set(doc, cache); }
  const hit = cache.get(o.id);
  if (hit) return hit;
  const count = num(s.count) ? clamp(Math.round(s.count), 0, SCATTER_MAX) : 200;
  const [aw, ad] = sizeOf(s.area, [20, 20]);
  const rand = seeded(num(s.seed) ? s.seed : 1);
  const [smin, smax] = num(s.scale) ? [s.scale, s.scale] : isXZ(s.scale) ? [Math.min(...s.scale), Math.max(...s.scale)] : [0.8, 1.2];
  const rotRange = (num(s.rotation) ? s.rotation : 360) * D2R, tilt = (num(s.tilt) ? s.tilt : 0) * D2R, vary = num(s.vary) ? clamp(s.vary, 0, 1) : 0.15;
  const zones = scatterZones(doc, o);
  const p = posOf(o);
  const onTerrain = s.onTerrain !== false;
  const spacing = num(s.spacing) && s.spacing > 0 ? s.spacing : 0;
  const grid = new Map<string, [number, number][]>();
  const cellKey = (x: number, z: number) => `${Math.floor(x / spacing)},${Math.floor(z / spacing)}`;
  const tooClose = (x: number, z: number) => {
    if (!spacing) return false;
    const cx = Math.floor(x / spacing), cz = Math.floor(z / spacing);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get(`${cx + i},${cz + j}`) ?? []) if (Math.hypot(q[0] - x, q[1] - z) < spacing) return true;
    return false;
  };
  const out: number[] = [];
  let tries = 0, placed = 0;
  const maxTries = count * 12 + 50;
  while (placed < count && tries < maxTries) {
    tries++;
    // Every candidate draws the same amount of random numbers, so changing one rule doesn't reshuffle the rest.
    const u = rand(), v = rand(), r1 = rand(), r2 = rand(), r3_ = rand(), r4 = rand(), r5 = rand();
    let lx = (u - 0.5) * aw, lz = (v - 0.5) * ad;
    if (s.round === true) { const a = u * Math.PI * 2, rr = Math.sqrt(v) / 2; lx = Math.cos(a) * rr * aw; lz = Math.sin(a) * rr * ad; }
    const wx = p[0] + lx, wz = p[2] + lz;
    if (zones.some((z) => inZone(z, wx, wz))) continue;
    const ground = onTerrain ? terrainAt(doc, wx, wz) : undefined;
    if (num(s.maxSlope) && ground && ground.slope > s.maxSlope) continue;
    if (tooClose(wx, wz)) continue;
    if (spacing) { const k = cellKey(wx, wz); const l = grid.get(k) ?? []; l.push([wx, wz]); grid.set(k, l); }
    const y = ground ? ground.y - p[1] : 0;
    out.push(r3(lx), r3(y), r3(lz), r3((r1 - 0.5) * rotRange), r3(r2 * tilt), r3(r3_ * Math.PI * 2), r3(smin + (smax - smin) * r4), r3(1 - vary * r5));
    placed++;
  }
  const arr = new Float32Array(out);
  cache.set(o.id, arr);
  return arr;
}

// ------------------------------------------------------------------------------------------------ particles

export interface ParticleSpec { preset: SceneParticlePreset; count: number; area: [number, number, number]; color: string; size: number; speed: number; seed: number; glow: number }
export const PARTICLE_DEFAULTS: Record<SceneParticlePreset, Omit<ParticleSpec, "preset" | "seed">> = {
  dust: { count: 300, area: [12, 4, 12], color: "#fff2d0", size: 0.035, speed: 0.15, glow: 0 },
  fireflies: { count: 70, area: [12, 2.4, 10], color: "#d8ff70", size: 0.09, speed: 0.4, glow: 2.5 },
  rain: { count: 2500, area: [16, 10, 16], color: "#a8c0e0", size: 0.12, speed: 9, glow: 0 },
  snow: { count: 1200, area: [16, 8, 16], color: "#ffffff", size: 0.06, speed: 0.8, glow: 0 },
  embers: { count: 160, area: [3, 4, 3], color: "#ff8a30", size: 0.06, speed: 1.2, glow: 3 },
};
export const PARTICLE_MAX = 20000;
/** A particles object's settings with the preset's defaults filled in. */
export function particleSpec(o: SceneObject): ParticleSpec | undefined {
  const p = o.particles;
  if (!isObj(p)) return undefined;
  const preset = (PARTICLE_PRESETS as readonly string[]).includes(String(p.preset)) ? p.preset as SceneParticlePreset : "dust";
  const d = PARTICLE_DEFAULTS[preset];
  return {
    preset,
    count: num(p.count) ? clamp(Math.round(p.count), 0, PARTICLE_MAX) : d.count,
    area: Array.isArray(p.area) && p.area.length === 3 && p.area.every((x) => num(x) && x > 0) ? p.area as [number, number, number] : d.area,
    color: isColor(p.color) ? p.color : d.color,
    size: num(p.size) && p.size > 0 ? p.size : d.size,
    speed: num(p.speed) && p.speed >= 0 ? p.speed : d.speed,
    seed: num(p.seed) ? p.seed : 1,
    glow: num(p.glow) && p.glow >= 0 ? p.glow : d.glow,
  };
}

// ------------------------------------------------------------------------------------------------ wind

export interface SceneWindState { strength: number; speed: number; direction: number }
export function windOf(w: unknown): SceneWindState | undefined {
  if (!isObj(w) || !isObj(w.wind)) return undefined;
  const x = w.wind;
  return { strength: num(x.strength) && x.strength >= 0 ? x.strength : 1, speed: num(x.speed) && x.speed >= 0 ? x.speed : 1, direction: num(x.direction) ? x.direction : 0 };
}

// ------------------------------------------------------------------------------------------------ page data

/** Base64 of bytes (chunked, so large arrays don't overflow the argument list). */
export function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const f32 = (a: Float32Array) => bytesToBase64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));

/**
 * What the page needs to build the world pieces, by object id: terrain grids (heights as base64 float32, weights as
 * base64 bytes), scatter instances (base64 float32, SCATTER_STRIDE per copy), water shapes and particle settings.
 * Memoized per scene object.
 */
const dataCache = new WeakMap<SceneDoc, Record<string, unknown> | null>();
export function sceneWorldData(doc: SceneDoc | undefined): Record<string, unknown> | null {
  if (!doc) return null;
  if (dataCache.has(doc)) return dataCache.get(doc)!;
  const out: Record<string, unknown> = {};
  for (const o of objectsOf(doc)) {
    const k = worldKindOf(o);
    if (!k) continue;
    if (k === "terrain") {
      const g = terrainGrid(doc, o)!;
      const t = o.terrain!;
      const layers = (Array.isArray(t.layers) && t.layers.length ? t.layers.slice(0, 4) : [{ color: "#6f8f4e" }]).map((l) => ({ color: isColor(l?.color) ? l.color : "#6f8f4e", texture: typeof l?.texture === "string" ? l.texture : null, tile: num(l?.tile) && l.tile > 0 ? l.tile : 4 }));
      out[o.id] = { kind: k, size: g.size, n: g.n, heights: f32(g.heights), weights: bytesToBase64(g.weights), layers };
    } else if (k === "scatter") {
      const s = o.scatter!;
      out[o.id] = { kind: k, instances: f32(scatterInstances(doc, o)), stride: SCATTER_STRIDE, wind: num(s.wind) ? clamp(s.wind, 0, 4) : 0, lod: isObj(s.lod) && num(s.lod.distance) && s.lod.distance > 0 ? s.lod.distance : 0, area: sizeOf(s.area, [20, 20]) };
      // Scene Phase 10 (#365): only when used, so older scenes' data (and page keys) stay the same.
      if (isObj(s.lod) && num(s.lod.simplify) && s.lod.simplify > 0) Object.assign(out[o.id] as object, { simplify: s.lod.simplify, detail: num(s.lod.detail) ? clamp(Math.round(s.lod.detail), 2, 32) : 6 });
      if (s.fullSway === true) Object.assign(out[o.id] as object, { fullSway: true });
    } else if (k === "water") {
      const w = o.water!, sh = waterShape(o)!;
      out[o.id] = {
        kind: k, shape: sh, color: isColor(w.color) ? w.color : "#3fa7c9", deep: isColor(w.deep) ? w.deep : "#1d5f8a", foam: isColor(w.foam) ? w.foam : "#ffffff",
        foamWidth: num(w.foamWidth) && w.foamWidth >= 0 ? w.foamWidth : 0.25, waves: num(w.waves) ? clamp(w.waves, 0, 1) : 0.5, speed: num(w.speed) ? w.speed : 0.6, opacity: num(w.opacity) ? clamp(w.opacity, 0, 1) : 0.88,
        ...(num(w.shore) && w.shore > 0 ? { shore: Math.min(w.shore, 20) } : {}),
      };
    } else out[o.id] = { kind: k, ...particleSpec(o)! };
  }
  const res = Object.keys(out).length ? out : null;
  dataCache.set(doc, res);
  return res;
}

/** Files the world pieces use (terrain layer textures). */
export function worldTextures(doc: Pick<SceneDoc, "objects">): string[] {
  const out: string[] = [];
  for (const o of objectsOf(doc)) if (isObj(o.terrain) && Array.isArray(o.terrain.layers)) for (const l of o.terrain.layers) if (isObj(l) && typeof l.texture === "string") out.push(l.texture);
  return out;
}

// ------------------------------------------------------------------------------------------------ validation

type Report = (path: string, m: string) => void;
const rangeOk = (v: unknown, a: number, b: number) => num(v) && v >= a && v <= b;
const sizeOk = (v: unknown) => (num(v) && v > 0) || (isXZ(v) && v[0] > 0 && v[1] > 0);

function checkKeys(o: Record<string, unknown>, keys: string[], p: string, err: Report) {
  for (const k of Object.keys(o)) if (!keys.includes(k)) err(`${p}.${k}`, `is not a field here (${keys.join(", ")}).`);
}

/** Problems of an object's world field (terrain, scatter, water or particles). */
export function validateWorldObject(o: Record<string, unknown>, p: string, files: Record<string, unknown>, err: Report, warn: Report) {
  const kinds = WORLD_KINDS.filter((k) => o[k] !== undefined);
  if (kinds.length > 1) err(`${p}.${kinds[1]}`, `An object is one world piece: ${kinds.join(" and ")} can't be combined.`);
  if (kinds.length && o.script !== undefined) err(`${p}.${kinds[0]}`, "A world piece can't also be a Script object.");
  if (kinds.length && o.character !== undefined) err(`${p}.${kinds[0]}`, "A world piece can't also be a character.");
  if (kinds.length && kinds[0] !== "scatter" && o.model !== undefined) err(`${p}.model`, `A ${kinds[0]} has no model (only scatter copies a model).`);
  if (o.terrain !== undefined) {
    const t = o.terrain, q = `${p}.terrain`;
    if (!isObj(t)) { err(q, "must be an object { size?, resolution?, height?, noise?, heights?, rim?, flat?, layers? }."); return; }
    checkKeys(t, ["size", "resolution", "height", "noise", "heights", "rim", "flat", "flatUnder", "layers"], q, err);
    if (t.flatUnder !== undefined && typeof t.flatUnder !== "boolean") err(`${q}.flatUnder`, "must be true or false.");
    if (t.size !== undefined && !sizeOk(t.size)) err(`${q}.size`, "must be a number or [width, depth] above 0.");
    if (t.resolution !== undefined && !rangeOk(t.resolution, 8, 256)) err(`${q}.resolution`, "must be 8–256 segments.");
    if (t.height !== undefined && !rangeOk(t.height, -100, 100)) err(`${q}.height`, "must be a number of units (-100 to 100).");
    if (t.rim !== undefined && !rangeOk(t.rim, -100, 100)) err(`${q}.rim`, "must be a number of units (-100 to 100).");
    if (t.noise !== undefined) {
      if (!isObj(t.noise)) err(`${q}.noise`, "must be { scale?, octaves?, seed? }.");
      else {
        checkKeys(t.noise, ["scale", "octaves", "seed"], `${q}.noise`, err);
        if (t.noise.scale !== undefined && !(num(t.noise.scale) && t.noise.scale > 0)) err(`${q}.noise.scale`, "must be a feature size in units above 0.");
        if (t.noise.octaves !== undefined && !rangeOk(t.noise.octaves, 1, 6)) err(`${q}.noise.octaves`, "must be 1–6.");
        if (t.noise.seed !== undefined && !num(t.noise.seed)) err(`${q}.noise.seed`, "must be a number.");
      }
    }
    if (t.heights !== undefined && !(Array.isArray(t.heights) && t.heights.length >= 2 && t.heights.length <= 257 && t.heights.every((r) => Array.isArray(r) && r.length === (t.heights as unknown[][])[0].length && r.length >= 2 && r.length <= 257 && r.every(num))))
      err(`${q}.heights`, "must be a grid of 2–257 rows of the same number (2–257) of numbers (0–1 × height).");
    if (t.flat !== undefined) {
      if (!Array.isArray(t.flat)) err(`${q}.flat`, "must be a list of { at: [x, z], radius? | size?: [w, d], rotation?, height?, blend? }.");
      else t.flat.forEach((f, i) => {
        const fp = `${q}.flat[${i}]`;
        if (!isObj(f) || !isXZ(f.at)) { err(fp, "needs \"at\": [x, z]."); return; }
        checkKeys(f, ["at", "radius", "size", "rotation", "height", "blend"], fp, err);
        if (f.radius !== undefined && !(num(f.radius) && f.radius > 0)) err(`${fp}.radius`, "must be above 0.");
        if (f.size !== undefined && !(isXZ(f.size) && f.size[0] > 0 && f.size[1] > 0)) err(`${fp}.size`, "must be [w, d] above 0.");
        for (const k of ["rotation", "height", "blend"] as const) if (f[k] !== undefined && !num(f[k])) err(`${fp}.${k}`, "must be a number.");
      });
    }
    if (t.layers !== undefined) {
      if (!Array.isArray(t.layers)) err(`${q}.layers`, "must be a list of up to 4 layers { color, texture?, tile?, height?, slope?, paint? }.");
      else {
        if (t.layers.length > 4) err(`${q}.layers`, "has more than 4 layers.");
        t.layers.forEach((l, i) => {
          const lp = `${q}.layers[${i}]`;
          if (!isObj(l)) { err(lp, "must be an object { color, texture?, tile?, height?, slope?, paint? }."); return; }
          checkKeys(l, ["color", "texture", "tile", "height", "slope", "paint"], lp, err);
          if (!isColor(l.color)) err(`${lp}.color`, "must be a colour like \"#6f8f4e\".");
          if (l.texture !== undefined) {
            if (typeof l.texture !== "string" || !l.texture) err(`${lp}.texture`, "must be a file name.");
            else if (typeof files[l.texture] !== "string") warn(`${lp}.texture`, `"${l.texture}" is not in "files"; the layer is its colour only.`);
            else if (!/\.(png|jpe?g|webp)$/i.test(l.texture)) warn(`${lp}.texture`, `"${l.texture}" is not a .png, .jpg or .webp image; it may not load.`);
          }
          if (l.tile !== undefined && !(num(l.tile) && l.tile > 0)) err(`${lp}.tile`, "must be units per repeat above 0.");
          for (const k of ["height", "slope"] as const) if (l[k] !== undefined && !(isXZ(l[k]) && (l[k] as number[])[0] <= (l[k] as number[])[1])) err(`${lp}.${k}`, "must be [min, max].");
          if (l.paint !== undefined) {
            if (!Array.isArray(l.paint)) err(`${lp}.paint`, "must be a list of { at: [x, z], radius, strength? }.");
            else l.paint.forEach((s, j) => { if (!isObj(s) || !isXZ(s.at) || !(num(s.radius) && s.radius > 0) || (s.strength !== undefined && !rangeOk(s.strength, 0, 1))) err(`${lp}.paint[${j}]`, "must be { at: [x, z], radius > 0, strength?: 0–1 }."); });
          }
          if (i === 0 && (l.height !== undefined || l.slope !== undefined || l.paint !== undefined)) warn(`${lp}`, "The first layer covers everything; height, slope and paint apply to the layers after it.");
        });
      }
    }
    if (Array.isArray(o.rotation) && o.rotation.some((x) => x !== 0)) warn(`${p}.rotation`, "A terrain doesn't turn (it lies on x and z); rotation is ignored.");
    if (o.scale !== undefined && o.scale !== 1) warn(`${p}.scale`, "Set a terrain's size and height instead of scale; scale is ignored.");
  }
  if (o.scatter !== undefined) {
    const s = o.scatter, q = `${p}.scatter`;
    if (!isObj(s)) { err(q, "must be an object { count?, area?, seed?, spacing?, scale?, rotation?, tilt?, vary?, avoid?, exclude?, wind?, lod? }."); return; }
    checkKeys(s, ["count", "area", "round", "seed", "spacing", "scale", "rotation", "tilt", "vary", "avoid", "exclude", "margin", "maxSlope", "onTerrain", "wind", "lod", "fullSway"], q, err);
    if (s.count !== undefined && !(num(s.count) && s.count >= 0 && s.count <= SCATTER_MAX)) err(`${q}.count`, `must be 0–${SCATTER_MAX}.`);
    if (s.area !== undefined && !sizeOk(s.area)) err(`${q}.area`, "must be a number or [width, depth] above 0.");
    if (s.seed !== undefined && !num(s.seed)) err(`${q}.seed`, "must be a number.");
    if (s.spacing !== undefined && !(num(s.spacing) && s.spacing >= 0)) err(`${q}.spacing`, "must be units ≥ 0.");
    if (s.scale !== undefined && !((num(s.scale) && s.scale > 0) || (isXZ(s.scale) && s.scale[0] > 0 && s.scale[1] > 0))) err(`${q}.scale`, "must be a number or [min, max] above 0.");
    for (const k of ["rotation", "tilt", "maxSlope"] as const) if (s[k] !== undefined && !rangeOk(s[k], 0, 360)) err(`${q}.${k}`, "must be 0–360 degrees.");
    if (s.vary !== undefined && !rangeOk(s.vary, 0, 1)) err(`${q}.vary`, "must be 0–1.");
    if (s.margin !== undefined && !(num(s.margin) && s.margin >= 0)) err(`${q}.margin`, "must be units ≥ 0.");
    if (s.wind !== undefined && !rangeOk(s.wind, 0, 4)) err(`${q}.wind`, "must be 0 (still) to 4.");
    for (const k of ["round", "avoid", "onTerrain", "fullSway"] as const) if (s[k] !== undefined && typeof s[k] !== "boolean") err(`${q}.${k}`, "must be true or false.");
    if (s.lod !== undefined) {
      const l = s.lod as Record<string, unknown>;
      const pos = (v: unknown) => v === undefined || (num(v) && v > 0);
      if (!isObj(l) || (l.distance === undefined && l.simplify === undefined) || !pos(l.distance) || !pos(l.simplify)) err(`${q}.lod`, "must be { distance?: units above 0, simplify?: units above 0, detail?: 2–32 } with distance or simplify.");
      else {
        checkKeys(l, ["distance", "simplify", "detail"], `${q}.lod`, err);
        if (l.detail !== undefined && !rangeOk(l.detail, 2, 32)) err(`${q}.lod.detail`, "must be 2–32 grid cells.");
        if (num(l.distance) && num(l.simplify) && l.simplify >= l.distance) warn(`${q}.lod.simplify`, "is not nearer than lod.distance, so no simple copies are drawn.");
      }
    }
    if (s.exclude !== undefined) {
      if (!Array.isArray(s.exclude)) err(`${q}.exclude`, "must be a list of object ids or { at: [x, z], radius? | size?: [w, d], rotation? }.");
      else s.exclude.forEach((e, i) => { if (!(typeof e === "string" && e) && !(isObj(e) && isXZ(e.at))) err(`${q}.exclude[${i}]`, "must be an object id or { at: [x, z], radius? | size?: [w, d], rotation? }."); });
    }
    if (num(s.count) && s.count > 5000 && num(s.spacing) && s.spacing > 0) warn(`${q}.spacing`, "Spacing with more than 5000 copies is slow to place; use vary and a larger area instead.");
  }
  if (o.water !== undefined) {
    const w = o.water, q = `${p}.water`;
    if (!isObj(w)) { err(q, "must be an object { path?, width?, size?, round?, color?, deep?, foam?, foamWidth?, waves?, speed?, depth?, opacity? }."); return; }
    checkKeys(w, ["path", "width", "size", "round", "color", "deep", "foam", "foamWidth", "waves", "speed", "depth", "opacity", "shore"], q, err);
    if (w.path !== undefined && !(Array.isArray(w.path) && w.path.length >= 2 && w.path.length <= 200 && w.path.every(isXZ))) err(`${q}.path`, "must be a list of 2–200 [x, z] points.");
    if (w.width !== undefined && !(num(w.width) && w.width > 0)) err(`${q}.width`, "must be above 0.");
    if (w.size !== undefined && !sizeOk(w.size)) err(`${q}.size`, "must be a number or [width, depth] above 0.");
    for (const k of ["color", "deep", "foam"] as const) if (w[k] !== undefined && !isColor(w[k])) err(`${q}.${k}`, "must be a colour like \"#3fa7c9\".");
    for (const k of ["waves", "opacity"] as const) if (w[k] !== undefined && !rangeOk(w[k], 0, 1)) err(`${q}.${k}`, "must be 0–1.");
    for (const k of ["foamWidth", "depth", "shore"] as const) if (w[k] !== undefined && !(num(w[k]) && (w[k] as number) >= 0)) err(`${q}.${k}`, "must be units ≥ 0.");
    if (w.speed !== undefined && !num(w.speed)) err(`${q}.speed`, "must be a number (units per second).");
    if (w.round !== undefined && typeof w.round !== "boolean") err(`${q}.round`, "must be true or false.");
    if (w.path !== undefined && (w.size !== undefined || w.round !== undefined)) warn(`${q}`, "A stream (path) ignores size and round, which are for ponds.");
  }
  if (o.particles !== undefined) {
    const x = o.particles, q = `${p}.particles`;
    if (!isObj(x)) { err(q, `must be an object { preset?: ${PARTICLE_PRESETS.join(" | ")}, count?, area?, color?, size?, speed?, seed?, glow? }.`); return; }
    checkKeys(x, ["preset", "count", "area", "color", "size", "speed", "seed", "glow"], q, err);
    if (x.preset !== undefined && !(PARTICLE_PRESETS as readonly string[]).includes(String(x.preset))) err(`${q}.preset`, `must be one of ${PARTICLE_PRESETS.map((v) => `"${v}"`).join(", ")}.`);
    if (x.count !== undefined && !(num(x.count) && x.count >= 0 && x.count <= PARTICLE_MAX)) err(`${q}.count`, `must be 0–${PARTICLE_MAX}.`);
    if (x.area !== undefined && !(Array.isArray(x.area) && x.area.length === 3 && x.area.every((v) => num(v) && v > 0))) err(`${q}.area`, "must be [w, h, d] above 0.");
    if (x.color !== undefined && !isColor(x.color)) err(`${q}.color`, "must be a colour like \"#d8ff70\".");
    for (const k of ["size", "speed", "glow"] as const) if (x[k] !== undefined && !(num(x[k]) && (x[k] as number) >= 0)) err(`${q}.${k}`, "must be a number ≥ 0.");
    if (x.seed !== undefined && !num(x.seed)) err(`${q}.seed`, "must be a number.");
  }
}

export function validateWind(w: Record<string, unknown>, err: Report) {
  if (w.wind === undefined) return;
  const x = w.wind;
  if (!isObj(x)) { err("world.wind", "must be { strength?, speed?, direction? }."); return; }
  checkKeys(x, ["strength", "speed", "direction"], "world.wind", err);
  if (x.strength !== undefined && !rangeOk(x.strength, 0, 10)) err("world.wind.strength", "must be 0–10.");
  if (x.speed !== undefined && !rangeOk(x.speed, 0, 20)) err("world.wind.speed", "must be 0–20.");
  if (x.direction !== undefined && !num(x.direction)) err("world.wind.direction", "must be degrees (0 = towards +x).");
}

export function validateLibrary(lib: unknown, files: Record<string, unknown>, err: Report, warn: Report) {
  if (lib === undefined) return;
  if (!isObj(lib)) { err("library", "must be an object of file name → { license, title?, author?, source?, pack?, kind?, tags? }."); return; }
  for (const [name, e] of Object.entries(lib)) {
    const p = `library.${name}`;
    if (!isObj(e)) { err(p, "must be { license, title?, author?, source?, pack?, kind?, tags? }."); continue; }
    checkKeys(e, ["title", "author", "license", "source", "pack", "kind", "tags"], p, err);
    if (typeof e.license !== "string" || !e.license.trim()) err(`${p}.license`, "needs the licence, e.g. \"CC0-1.0\" or \"CC-BY-4.0\".");
    for (const k of ["title", "author", "pack", "kind"] as const) if (e[k] !== undefined && typeof e[k] !== "string") err(`${p}.${k}`, "must be a string.");
    if (e.source !== undefined && !(typeof e.source === "string" && /^(https?:\/\/|dionysus:)/.test(e.source))) err(`${p}.source`, "must be a web address (https://…).");
    if (e.tags !== undefined && !(Array.isArray(e.tags) && e.tags.every((t) => typeof t === "string"))) err(`${p}.tags`, "must be a list of strings.");
    if (typeof files[name] !== "string") warn(p, `"${name}" is not in "files" (the entry is kept as a credit only).`);
    else if (typeof e.license === "string" && /\bBY\b/i.test(e.license) && !(typeof e.author === "string" && e.author.trim())) warn(`${p}.author`, `${e.license} asks for credit: give the author.`);
  }
}

/** Credits for the scene's library files (one line each), e.g. for the end of a film. */
export function sceneCredits(doc: Pick<SceneDoc, "library">): string[] {
  const lib = isObj(doc.library) ? doc.library : {};
  return Object.entries(lib).filter(([, e]) => isObj(e)).map(([name, e]) => {
    const x = e as SceneLibraryEntry;
    return `${x.title || name}${x.author ? ` by ${x.author}` : ""}${x.pack ? ` (${x.pack})` : ""} — ${x.license}${x.source ? `, ${x.source}` : ""}`;
  });
}

/** CC0 / free stylized asset sources the asset browser points to (downloads happen on the user's side). */
export const CC0_SOURCES = [
  { id: "kenney", name: "Kenney", url: "https://kenney.nl/assets", license: "CC0-1.0", what: "Low-poly nature, town, furniture and character kits (GLB / glTF)." },
  { id: "quaternius", name: "Quaternius", url: "https://quaternius.com", license: "CC0-1.0", what: "Stylized nature, buildings, props and animated characters (glTF)." },
  { id: "polyhaven", name: "Poly Haven", url: "https://polyhaven.com", license: "CC0-1.0", what: "HDRIs for the sky and reflections, models and textures." },
  { id: "ambientcg", name: "ambientCG", url: "https://ambientcg.com", license: "CC0-1.0", what: "Ground, rock and grass textures for terrain layers." },
] as const;

/** Rounded to 3 decimals (re-exported for tests and edits). */
export const round3 = r3;
