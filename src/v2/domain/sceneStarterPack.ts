/**
 * Scene Phase 5 (#354): the built-in starter pack — stylized low-poly models made by code (CC0, part of Dionysus), so
 * a world can be built before the user downloads any CC0 pack. Each asset is written as a real GLB (flat-shaded meshes
 * with vertex colours; glowing parts as an emissive primitive) and goes into a scene's `files` with a `library` entry
 * like any imported model. Pure and deterministic: the same bytes every time.
 */
import { bytesToBase64, seeded } from "./sceneWorld";
import type { SceneLibraryEntry } from "./sceneWorld";

type V3 = [number, number, number];
interface Mesh { pos: number[]; col: number[] }
/** One asset under construction: a solid part and a glowing part. */
interface Build { solid: Mesh; glow: Mesh; doubleSided?: boolean }

const hex = (c: string): V3 => [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255].map((v) => v ** 2.2) as V3; // sRGB → linear (glTF vertex colours are linear)
const mix = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

interface Xf { at?: V3; rot?: V3; scale?: V3 | number }
function xf(p: V3, t: Xf): V3 {
  const s = t.scale === undefined ? [1, 1, 1] : typeof t.scale === "number" ? [t.scale, t.scale, t.scale] : t.scale;
  let [x, y, z] = [p[0] * s[0], p[1] * s[1], p[2] * s[2]];
  const [a, b, c] = (t.rot ?? [0, 0, 0]).map((d) => (d * Math.PI) / 180);
  [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
  [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)];
  [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
  const o = t.at ?? [0, 0, 0];
  return [x + o[0], y + o[1], z + o[2]];
}
/** Add triangles (counter-clockwise from outside) with a colour per vertex (or one for all). */
function tri(m: Mesh, a: V3, b: V3, c: V3, col: V3 | [V3, V3, V3]) {
  m.pos.push(...a, ...b, ...c);
  const cs = (col[0] as unknown as number[]).length ? col as [V3, V3, V3] : [col as V3, col as V3, col as V3];
  for (const k of cs) m.col.push(...k);
}
const quad = (m: Mesh, a: V3, b: V3, c: V3, d: V3, col: V3) => { tri(m, a, b, c, col); tri(m, a, c, d, col); };

/** A box from its size, centred on x / z, standing on y = 0 (before the transform). */
function box(m: Mesh, size: V3, col: V3, t: Xf = {}, shade = true) {
  const [w, h, d] = [size[0] / 2, size[1], size[2] / 2];
  const P = (x: number, y: number, z: number) => xf([x, y, z], t);
  const k = (f: number): V3 => (shade ? mix(col, [0, 0, 0], f) : col);
  quad(m, P(-w, 0, d), P(w, 0, d), P(w, h, d), P(-w, h, d), k(0.05)); // front
  quad(m, P(w, 0, -d), P(-w, 0, -d), P(-w, h, -d), P(w, h, -d), k(0.12)); // back
  quad(m, P(w, 0, d), P(w, 0, -d), P(w, h, -d), P(w, h, d), k(0.08));
  quad(m, P(-w, 0, -d), P(-w, 0, d), P(-w, h, d), P(-w, h, -d), k(0.1));
  quad(m, P(-w, h, d), P(w, h, d), P(w, h, -d), P(-w, h, -d), col); // top
  quad(m, P(-w, 0, -d), P(w, 0, -d), P(w, 0, d), P(-w, 0, d), k(0.2));
}
/** A cylinder / cone / frustum standing on y = 0. */
function cylinder(m: Mesh, rBottom: number, rTop: number, h: number, segs: number, col: V3, t: Xf = {}, top: V3 = col) {
  const P = (x: number, y: number, z: number) => xf([x, y, z], t);
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    const b0 = P(Math.sin(a0) * rBottom, 0, Math.cos(a0) * rBottom), b1 = P(Math.sin(a1) * rBottom, 0, Math.cos(a1) * rBottom);
    const t0 = P(Math.sin(a0) * rTop, h, Math.cos(a0) * rTop), t1 = P(Math.sin(a1) * rTop, h, Math.cos(a1) * rTop);
    if (rTop > 1e-4) { tri(m, b0, b1, t1, [col, col, top]); tri(m, b0, t1, t0, [col, top, top]); tri(m, P(0, h, 0), t0, t1, top); }
    else tri(m, b0, b1, P(0, h, 0), [col, col, top]);
    tri(m, P(0, 0, 0), b1, b0, mix(col, [0, 0, 0], 0.3));
  }
}
/** A lumpy low-poly ball (an icosahedron, subdivided once, its points pushed by a seed), standing on its centre. */
function blob(m: Mesh, r: number, col: V3, seed: number, t: Xf = {}, lump = 0.18, dark: V3 = mix(col, [0, 0, 0], 0.35)) {
  const g = (1 + Math.sqrt(5)) / 2;
  const v: V3[] = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map((p) => { const l = Math.hypot(...p); return [p[0] / l, p[1] / l, p[2] / l] as V3; });
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const mid = new Map<string, number>();
  const half = (a: number, b: number) => {
    const k = a < b ? `${a},${b}` : `${b},${a}`;
    const hit = mid.get(k); if (hit !== undefined) return hit;
    const p: V3 = [(v[a][0] + v[b][0]) / 2, (v[a][1] + v[b][1]) / 2, (v[a][2] + v[b][2]) / 2], l = Math.hypot(...p);
    v.push([p[0] / l, p[1] / l, p[2] / l]); mid.set(k, v.length - 1); return v.length - 1;
  };
  f = f.flatMap(([a, b, c]) => { const ab = half(a, b), bc = half(b, c), ca = half(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]; });
  const rand = seeded(seed);
  const pts = v.map((p) => { const k = r * (1 + (rand() - 0.5) * 2 * lump); return xf([p[0] * k, p[1] * k, p[2] * k], t); });
  // Darker underneath: a simple baked occlusion that reads well in toon shading.
  const shade = (i: number): V3 => mix(dark, col, Math.min(1, Math.max(0, (v[i][1] + 1) / 1.6)));
  for (const [a, b, c] of f) tri(m, pts[a], pts[b], pts[c], [shade(a), shade(b), shade(c)]);
}
/** A grass blade: a thin tapered triangle pair, darker at the root. */
function blade(m: Mesh, at: V3, h: number, w: number, yaw: number, lean: number, base: V3, tip: V3) {
  const t: Xf = { at, rot: [lean, yaw, 0] };
  const a = xf([-w / 2, 0, 0], t), b = xf([w / 2, 0, 0], t), c = xf([w * 0.12, h * 0.6, 0.02], t), d = xf([0, h, 0.04], t), e = xf([-w * 0.12, h * 0.6, 0.02], t);
  const mid = mix(base, tip, 0.6);
  tri(m, a, b, c, [base, base, mid]); tri(m, a, c, e, [base, mid, mid]); tri(m, e, c, d, [mid, mid, tip]);
}

export interface StarterAsset { id: string; title: string; kind: string; tags: string[]; size: number; build: () => Build }
const B = (): Build => ({ solid: { pos: [], col: [] }, glow: { pos: [], col: [] } });

export const STARTER_ASSETS: StarterAsset[] = [
  { id: "pine", title: "Pine tree", kind: "tree", tags: ["tree", "forest", "conifer"], size: 4.2, build: () => {
    const b = B(), bark = hex("#6b4a32");
    cylinder(b.solid, 0.16, 0.1, 1.1, 7, bark);
    const greens = ["#2f5e3a", "#3a7042", "#4a8a4c"].map(hex);
    [[1.25, 1.5, 0.75], [1.0, 1.35, 1.55], [0.7, 1.2, 2.3], [0.4, 0.9, 2.95]].forEach(([r, h, y], i) => cylinder(b.solid, r, 0, h, 8, greens[Math.min(2, i)], { at: [0, y, 0], rot: [0, i * 20, 0] }, mix(greens[Math.min(2, i)], hex("#a8d070"), 0.35)));
    return b;
  } },
  { id: "oak", title: "Round tree", kind: "tree", tags: ["tree", "forest", "deciduous"], size: 4, build: () => {
    const b = B(), bark = hex("#71503a");
    cylinder(b.solid, 0.2, 0.13, 1.6, 7, bark);
    cylinder(b.solid, 0.08, 0.04, 0.8, 5, bark, { at: [0.1, 1.3, 0], rot: [0, 0, -40] });
    const leaf = hex("#4f8a3c"), light = hex("#78b04a");
    blob(b.solid, 1.15, leaf, 3, { at: [0, 2.45, 0], scale: [1, 0.9, 1] }, 0.16, hex("#2c5a2c"));
    blob(b.solid, 0.8, light, 4, { at: [0.75, 2.1, 0.25] }, 0.18, hex("#2c5a2c"));
    blob(b.solid, 0.75, light, 5, { at: [-0.7, 2.2, -0.2] }, 0.18, hex("#2c5a2c"));
    blob(b.solid, 0.6, leaf, 6, { at: [0.1, 3.05, -0.25] }, 0.18, hex("#2c5a2c"));
    return b;
  } },
  { id: "bush", title: "Bush", kind: "bush", tags: ["bush", "shrub", "hedge"], size: 1.2, build: () => {
    const b = B(), c = hex("#4a7a3e"), l = hex("#6c9e48");
    blob(b.solid, 0.5, c, 11, { at: [0, 0.38, 0], scale: [1, 0.8, 1] }, 0.2, hex("#24461f"));
    blob(b.solid, 0.36, l, 12, { at: [0.35, 0.3, 0.12] }, 0.2, hex("#24461f"));
    blob(b.solid, 0.34, l, 13, { at: [-0.32, 0.28, -0.1] }, 0.2, hex("#24461f"));
    return b;
  } },
  { id: "grass", title: "Grass tuft", kind: "grass", tags: ["grass", "ground cover"], size: 0.45, build: () => {
    const b = B(); b.doubleSided = true;
    const rand = seeded(21), base = hex("#2f5a26"), tips = [hex("#8cc157"), hex("#a3cf62"), hex("#7bb04c")];
    for (let i = 0; i < 9; i++) {
      const a = rand() * Math.PI * 2, r = rand() * 0.09;
      blade(b.solid, [Math.cos(a) * r, 0, Math.sin(a) * r], 0.28 + rand() * 0.17, 0.05, rand() * 360, (rand() - 0.5) * 30, base, tips[i % 3]);
    }
    return b;
  } },
  { id: "flowers", title: "Wild flowers", kind: "grass", tags: ["flowers", "grass", "meadow"], size: 0.5, build: () => {
    const b = B(); b.doubleSided = true;
    const rand = seeded(33), base = hex("#2f5a26"), tip = hex("#8cc157"), heads = ["#f2d14a", "#f0f0f0", "#d86aa8", "#7a8ae8"].map(hex);
    for (let i = 0; i < 6; i++) { const a = rand() * Math.PI * 2, r = rand() * 0.1; blade(b.solid, [Math.cos(a) * r, 0, Math.sin(a) * r], 0.25 + rand() * 0.12, 0.045, rand() * 360, (rand() - 0.5) * 24, base, tip); }
    for (let i = 0; i < 4; i++) {
      const a = rand() * Math.PI * 2, r = 0.04 + rand() * 0.1, h = 0.3 + rand() * 0.15, x = Math.cos(a) * r, z = Math.sin(a) * r;
      cylinder(b.solid, 0.008, 0.006, h, 3, base, { at: [x, 0, z] }, tip);
      blob(b.solid, 0.035, heads[i % heads.length], 40 + i, { at: [x, h + 0.01, z], scale: [1, 0.6, 1] }, 0.1, heads[i % heads.length]);
    }
    return b;
  } },
  { id: "reeds", title: "Reeds", kind: "grass", tags: ["reeds", "water", "grass"], size: 1.1, build: () => {
    const b = B(); b.doubleSided = true;
    const rand = seeded(55), base = hex("#3e5a2a"), tip = hex("#b4b46a"), head = hex("#6b4a2e");
    for (let i = 0; i < 9; i++) {
      const a = rand() * Math.PI * 2, r = rand() * 0.15, h = 0.7 + rand() * 0.4, x = Math.cos(a) * r, z = Math.sin(a) * r;
      blade(b.solid, [x, 0, z], h, 0.04, rand() * 360, (rand() - 0.5) * 16, base, tip);
      if (i % 3 === 0) cylinder(b.solid, 0.025, 0.025, 0.14, 5, head, { at: [x, h * 0.75, z] });
    }
    return b;
  } },
  { id: "rock", title: "Rock", kind: "rock", tags: ["rock", "stone", "boulder"], size: 1, build: () => {
    const b = B();
    blob(b.solid, 0.5, hex("#9a968c"), 71, { at: [0, 0.22, 0], scale: [1.1, 0.65, 0.9] }, 0.28, hex("#5a5852"));
    return b;
  } },
  { id: "pebbles", title: "Pebbles", kind: "rock", tags: ["rock", "stones", "path"], size: 0.6, build: () => {
    const b = B(), rand = seeded(81);
    for (let i = 0; i < 5; i++) blob(b.solid, 0.06 + rand() * 0.06, hex("#a29e94"), 90 + i, { at: [(rand() - 0.5) * 0.5, 0.03, (rand() - 0.5) * 0.5], scale: [1, 0.55, 1] }, 0.25, hex("#66625a"));
    return b;
  } },
  { id: "mushroom", title: "Mushroom", kind: "prop", tags: ["mushroom", "forest"], size: 0.35, build: () => {
    const b = B();
    cylinder(b.solid, 0.05, 0.04, 0.18, 7, hex("#efe6d2"));
    cylinder(b.solid, 0.15, 0.02, 0.12, 9, hex("#c8402e"), { at: [0, 0.16, 0] }, hex("#e05a40"));
    return b;
  } },
  { id: "log", title: "Fallen log", kind: "prop", tags: ["log", "wood", "forest"], size: 1.6, build: () => {
    const b = B();
    cylinder(b.solid, 0.2, 0.18, 1.6, 8, hex("#6b4a32"), { at: [-0.8, 0.2, 0], rot: [0, 0, -90] }, hex("#c8a070"));
    return b;
  } },
  { id: "cottage", title: "Cottage", kind: "building", tags: ["house", "cottage", "village", "building"], size: 4.2, build: () => {
    const b = B(), wall = hex("#ead8b4"), beam = hex("#6b4a32"), roof = hex("#a84c38");
    box(b.solid, [3, 2.2, 2.6], wall);
    box(b.solid, [3.1, 0.25, 2.7], hex("#8a8478"), { at: [0, -0.05, 0] });
    for (const x of [-1.45, 1.45]) for (const z of [-1.25, 1.25]) box(b.solid, [0.14, 2.2, 0.14], beam, { at: [x, 0, z] });
    box(b.solid, [3.06, 0.14, 0.14], beam, { at: [0, 2.1, 1.28] }); box(b.solid, [3.06, 0.14, 0.14], beam, { at: [0, 2.1, -1.28] });
    // Gable roof: two slanted slabs and the gable ends.
    const P = (x: number, y: number, z: number): V3 => [x, y, z];
    const eave = 2.2, ridge = 3.55, hw = 1.75, hd = 1.6;
    quad(b.solid, P(-hw, eave - 0.1, hd), P(hw, eave - 0.1, hd), P(hw, ridge, 0), P(-hw, ridge, 0), roof);
    quad(b.solid, P(hw, eave - 0.1, -hd), P(-hw, eave - 0.1, -hd), P(-hw, ridge, 0), P(hw, ridge, 0), mix(roof, [0, 0, 0], 0.15));
    quad(b.solid, P(-hw, eave - 0.1, -hd), P(-hw, eave - 0.1, hd), P(-hw, eave - 0.24, hd), P(-hw, eave - 0.24, -hd), mix(roof, [0, 0, 0], 0.3));
    tri(b.solid, P(1.5, eave, 1.3), P(1.5, eave, -1.3), P(1.5, ridge - 0.08, 0), mix(wall, [0, 0, 0], 0.08));
    tri(b.solid, P(-1.5, eave, -1.3), P(-1.5, eave, 1.3), P(-1.5, ridge - 0.08, 0), mix(wall, [0, 0, 0], 0.1));
    box(b.solid, [0.45, 1.2, 0.45], hex("#8a7f72"), { at: [0.9, 2.7, -0.5] });
    box(b.solid, [0.75, 1.35, 0.08], hex("#5a3a26"), { at: [-0.6, 0, 1.31] });
    for (const x of [0.65]) { box(b.glow, [0.62, 0.55, 0.06], hex("#ffd27a"), { at: [x, 1.0, 1.31] }, false); box(b.solid, [0.74, 0.08, 0.1], beam, { at: [x, 0.96, 1.33] }); }
    box(b.glow, [0.06, 0.55, 0.62], hex("#ffd27a"), { at: [1.51, 1.0, 0] }, false);
    box(b.glow, [0.06, 0.55, 0.62], hex("#ffd27a"), { at: [-1.51, 1.0, 0.2] }, false);
    return b;
  } },
  { id: "lantern", title: "Street lantern", kind: "prop", tags: ["lantern", "lamp", "street", "light"], size: 2.4, build: () => {
    const b = B(), iron = hex("#2c2a30");
    box(b.solid, [0.3, 0.12, 0.3], iron);
    cylinder(b.solid, 0.05, 0.04, 2.1, 6, iron);
    box(b.solid, [0.5, 0.05, 0.05], iron, { at: [0.22, 2.0, 0] });
    box(b.solid, [0.26, 0.04, 0.26], iron, { at: [0.45, 1.66, 0] });
    box(b.glow, [0.2, 0.28, 0.2], hex("#ffcf70"), { at: [0.45, 1.7, 0] }, false);
    cylinder(b.solid, 0.19, 0.02, 0.14, 4, iron, { at: [0.45, 1.98, 0], rot: [0, 45, 0] });
    box(b.solid, [0.02, 0.06, 0.02], iron, { at: [0.45, 1.98, 0] });
    return b;
  } },
  { id: "fence", title: "Fence", kind: "prop", tags: ["fence", "village", "farm"], size: 2, build: () => {
    const b = B(), wood = hex("#9a7a52");
    for (const x of [-0.95, 0, 0.95]) box(b.solid, [0.1, 0.9, 0.1], wood, { at: [x, 0, 0] });
    box(b.solid, [2.0, 0.08, 0.06], mix(wood, [1, 1, 1], 0.08), { at: [0, 0.35, 0.05] });
    box(b.solid, [2.0, 0.08, 0.06], mix(wood, [1, 1, 1], 0.08), { at: [0, 0.68, 0.05] });
    return b;
  } },
];

export const STARTER_PACK = "Dionysus starter pack";
export const starterAsset = (id: unknown) => STARTER_ASSETS.find((a) => a.id === id);
export const starterFileName = (id: string) => `${id}.glb`;
export const starterLibraryEntry = (a: StarterAsset): SceneLibraryEntry => ({ title: a.title, author: "Dionysus", license: "CC0-1.0", source: `dionysus:starter/${a.id}`, pack: STARTER_PACK, kind: a.kind, tags: a.tags });

/** Flat normals for a triangle list. */
function normals(pos: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < pos.length; i += 9) {
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
    const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    out.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }
  return out;
}

/** A GLB (glTF 2.0 binary) of one mesh: a vertex-coloured primitive and, if any, a glowing one. */
export function writeGlb(name: string, b: Build): Uint8Array {
  const prims = [{ m: b.solid, glow: false }, { m: b.glow, glow: true }].filter((p) => p.m.pos.length);
  const chunks: Float32Array[] = [];
  const accessors: Record<string, unknown>[] = [], views: Record<string, unknown>[] = [];
  let offset = 0;
  const add = (data: number[], withBounds: boolean) => {
    const a = new Float32Array(data);
    views.push({ buffer: 0, byteOffset: offset, byteLength: a.byteLength, target: 34962 });
    const acc: Record<string, unknown> = { bufferView: views.length - 1, componentType: 5126, count: data.length / 3, type: "VEC3" };
    if (withBounds) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < data.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], a[i + k]); max[k] = Math.max(max[k], a[i + k]); }
      acc.min = min; acc.max = max;
    }
    accessors.push(acc); chunks.push(a); offset += a.byteLength;
    return accessors.length - 1;
  };
  const primitives = prims.map((p) => ({ attributes: { POSITION: add(p.m.pos, true), NORMAL: add(normals(p.m.pos), false), COLOR_0: add(p.m.col, false) }, material: p.glow ? 1 : 0 }));
  const json = {
    asset: { version: "2.0", generator: "Dionysus starter pack" },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name, mesh: 0 }], meshes: [{ name, primitives }],
    materials: [
      { name: `${name}-solid`, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.9 }, ...(b.doubleSided ? { doubleSided: true } : {}) },
      { name: `${name}-glow`, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.6 }, emissiveFactor: [1, 0.78, 0.42] },
    ],
    accessors, bufferViews: views, buffers: [{ byteLength: offset }],
  };
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  if (jsonPad) { const p = new Uint8Array(jsonBytes.length + jsonPad); p.set(jsonBytes); p.fill(0x20, jsonBytes.length); jsonBytes = p; }
  const total = 12 + 8 + jsonBytes.length + 8 + offset;
  const out = new Uint8Array(total), view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.length, true); view.setUint32(16, 0x4e4f534a, true); out.set(jsonBytes, 20);
  let at = 20 + jsonBytes.length;
  view.setUint32(at, offset, true); view.setUint32(at + 4, 0x004e4942, true); at += 8;
  for (const c of chunks) { out.set(new Uint8Array(c.buffer), at); at += c.byteLength; }
  return out;
}

const urls = new Map<string, string>();
/** The starter asset as a GLB data: URL (built once). */
export function starterAssetDataUrl(id: string): string | undefined {
  const a = starterAsset(id);
  if (!a) return undefined;
  let u = urls.get(id);
  if (!u) { u = `data:model/gltf-binary;base64,${bytesToBase64(writeGlb(a.id, a.build()))}`; urls.set(id, u); }
  return u;
}
