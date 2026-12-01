/**
 * Read what a scene needs from a `.glb` without three.js (P75, Phase 2 step 2.2): its animation clips (name and length)
 * and its nodes (count and names, for showing or hiding parts). Pure: bytes in, facts out, so validation and the Scene tab can name the clips
 * a model has. Lengths come from the `max` of each sampler's input accessor, which glTF 2.0 requires.
 */
export interface GlbAnimation { name: string; duration: number }
export interface GlbInfo { animations: GlbAnimation[]; meshes: number; nodes: number; skinned: boolean; nodeNames: string[] }

const GLB_MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The glTF JSON of a binary glTF, or undefined when the bytes are not a GLB. */
export function glbJson(bytes: Uint8Array): Record<string, unknown> | undefined {
  if (bytes.length < 20) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== 2) return undefined;
  const len = view.getUint32(12, true);
  if (view.getUint32(16, true) !== JSON_CHUNK || 20 + len > bytes.length) return undefined;
  try {
    const j: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len)));
    return isObj(j) ? j : undefined;
  } catch { return undefined; }
}

/** Animations (unnamed ones are called "Animation <n>", as three.js's GLTFLoader names them), meshes, nodes. */
export function glbInfoFromJson(j: Record<string, unknown>): GlbInfo {
  const arr = (k: string) => (Array.isArray(j[k]) ? (j[k] as unknown[]) : []);
  const accessors = arr("accessors");
  const animations = arr("animations").map((a, i): GlbAnimation => {
    const an = isObj(a) ? a : {};
    const samplers = Array.isArray(an.samplers) ? an.samplers : [];
    let duration = 0;
    for (const s of samplers) {
      const acc = isObj(s) && typeof s.input === "number" ? accessors[s.input] : undefined;
      const max = isObj(acc) && Array.isArray(acc.max) ? acc.max[0] : undefined;
      if (typeof max === "number" && Number.isFinite(max)) duration = Math.max(duration, max);
    }
    return { name: typeof an.name === "string" && an.name ? an.name : `Animation ${i}`, duration };
  });
  const nodeNames = arr("nodes").map((n) => (isObj(n) && typeof n.name === "string" ? n.name : "")).filter(Boolean);
  return { animations, meshes: arr("meshes").length, nodes: arr("nodes").length, skinned: arr("skins").length > 0, nodeNames };
}

export function glbInfo(bytes: Uint8Array): GlbInfo | undefined {
  const j = glbJson(bytes);
  return j ? glbInfoFromJson(j) : undefined;
}

/** Bytes of a base64 (or percent-encoded) data: URL; undefined when it is not one. */
export function dataUrlToBytes(url: string): Uint8Array | undefined {
  const m = /^data:([^,]*?),([\s\S]*)$/.exec(url);
  if (!m) return undefined;
  try {
    const raw = /;base64/i.test(m[1]) ? atob(m[2]) : decodeURIComponent(m[2]);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch { return undefined; }
}

const infoCache = new Map<string, GlbInfo | null>();
/** `glbInfo` of a data: URL (a small cache, keyed by the URL, so validating on every edit stays cheap). */
/**
 * Scene Phase 5 (#354): a GLB's size [x, y, z] from its POSITION accessors' min / max (which glTF requires), placed by
 * each node's translation and scale (rotations are ignored), so checks know a model's proportions. Undefined when the
 * bytes are not a GLB or carry no bounds.
 */
const sizeCache = new Map<string, [number, number, number] | null>();
export function glbSizeOfDataUrl(url: string): [number, number, number] | undefined {
  if (sizeCache.has(url)) return sizeCache.get(url) ?? undefined;
  const bytes = dataUrlToBytes(url);
  const j = bytes ? glbJson(bytes) : undefined;
  let out: [number, number, number] | null = null;
  if (j) {
    const arr = (v: unknown) => (Array.isArray(v) ? v : []);
    const nodes = arr(j.nodes), meshes = arr(j.meshes), accessors = arr(j.accessors);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    const visit = (i: number, t: number[], s: number[], depth: number) => {
      const n = nodes[i];
      if (!isObj(n) || depth > 32) return;
      let tt = t, ss = s;
      const tr = Array.isArray(n.translation) ? n.translation as number[] : Array.isArray(n.matrix) ? [n.matrix[12], n.matrix[13], n.matrix[14]] as number[] : [0, 0, 0];
      const sc = Array.isArray(n.scale) ? n.scale as number[] : Array.isArray(n.matrix) ? [0, 1, 2].map((k) => { const mm = n.matrix as number[]; return Math.hypot(mm[k * 4], mm[k * 4 + 1], mm[k * 4 + 2]); }) : [1, 1, 1];
      tt = [0, 1, 2].map((k) => t[k] + tr[k] * s[k]); ss = [0, 1, 2].map((k) => s[k] * sc[k]);
      const m = typeof n.mesh === "number" ? meshes[n.mesh] : undefined;
      for (const p of isObj(m) ? arr(m.primitives) : []) {
        const a = isObj(p) && isObj(p.attributes) && typeof p.attributes.POSITION === "number" ? accessors[p.attributes.POSITION] : undefined;
        if (!isObj(a) || !Array.isArray(a.min) || !Array.isArray(a.max)) continue;
        for (let k = 0; k < 3; k++) {
          const lo = tt[k] + (a.min[k] as number) * ss[k], hi = tt[k] + (a.max[k] as number) * ss[k];
          min[k] = Math.min(min[k], lo, hi); max[k] = Math.max(max[k], lo, hi);
        }
      }
      for (const c of arr(n.children)) if (typeof c === "number") visit(c, tt, ss, depth + 1);
    };
    const scenes = arr(j.scenes), sc0 = isObj(scenes[typeof j.scene === "number" ? j.scene : 0]) ? scenes[typeof j.scene === "number" ? j.scene : 0] as Record<string, unknown> : undefined;
    const roots = sc0 ? arr(sc0.nodes) : nodes.map((_, i) => i);
    for (const r of roots) if (typeof r === "number") visit(r, [0, 0, 0], [1, 1, 1], 0);
    if (min.every(Number.isFinite) && max.every(Number.isFinite)) out = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  }
  if (sizeCache.size >= 32) sizeCache.delete(sizeCache.keys().next().value as string);
  sizeCache.set(url, out);
  return out ?? undefined;
}

export function glbInfoOfDataUrl(url: string): GlbInfo | undefined {
  if (infoCache.has(url)) return infoCache.get(url) ?? undefined;
  const bytes = dataUrlToBytes(url);
  const info = bytes ? glbInfo(bytes) ?? null : null;
  if (infoCache.size >= 16) infoCache.delete(infoCache.keys().next().value as string);
  infoCache.set(url, info);
  return info ?? undefined;
}
