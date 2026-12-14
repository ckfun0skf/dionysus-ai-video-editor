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
  const out = j ? glbSizeFromJson(j) ?? null : null;
  if (sizeCache.size >= 32) sizeCache.delete(sizeCache.keys().next().value as string);
  sizeCache.set(url, out);
  return out ?? undefined;
}

/** P110: a glTF's size [x, y, z] from its JSON (see glbSizeOfDataUrl). */
export function glbSizeFromJson(j: Record<string, unknown>): [number, number, number] | undefined {
  let out: [number, number, number] | undefined;
  {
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
  return out;
}

export function glbInfoOfDataUrl(url: string): GlbInfo | undefined {
  if (infoCache.has(url)) return infoCache.get(url) ?? undefined;
  const bytes = dataUrlToBytes(url);
  const info = bytes ? glbInfo(bytes) ?? null : null;
  if (infoCache.size >= 16) infoCache.delete(infoCache.keys().next().value as string);
  infoCache.set(url, info);
  return info ?? undefined;
}

// ---------------------------------------------------------------- P110: glTF → GLB, content hash

const pad4 = (n: number) => (n + 3) & ~3;
const baseName = (u: string) => { let s = u; try { s = decodeURIComponent(u); } catch { /* keep */ } return s.replace(/[?#].*$/, "").split(/[\/]/).pop() ?? s; };
const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", ktx2: "image/ktx2" };

/**
 * P110: pack a `.gltf` (JSON) and its resources (buffers and images by file name, or data: URIs inside it) into one
 * binary glTF, so a model is one file in the project library. Missing resources are named in the error.
 */
export function packGltf(gltfText: string, resources: Record<string, Uint8Array> = {}): { bytes: Uint8Array } | { error: string; missing?: string[] } {
  let j: Record<string, unknown>;
  try { const v: unknown = JSON.parse(gltfText); if (!isObj(v)) return { error: "The .gltf is not a glTF JSON object." }; j = structuredClone(v); } catch { return { error: "The .gltf is not valid JSON." }; }
  const byName = new Map(Object.entries(resources).map(([k, v]) => [baseName(k).toLowerCase(), v]));
  const missing: string[] = [];
  const read = (uri: string): Uint8Array | undefined => {
    if (uri.startsWith("data:")) return dataUrlToBytes(uri);
    const hit = byName.get(baseName(uri).toLowerCase());
    if (!hit) missing.push(baseName(uri));
    return hit;
  };
  const buffers = Array.isArray(j.buffers) ? j.buffers : [];
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let total = 0;
  const append = (b: Uint8Array) => { const at = total; chunks.push(b); total = pad4(total + b.length); return at; };
  for (const b of buffers) {
    const uri = isObj(b) && typeof b.uri === "string" ? b.uri : undefined;
    const bytes = uri ? read(uri) : new Uint8Array(isObj(b) && typeof b.byteLength === "number" ? b.byteLength : 0);
    offsets.push(append(bytes ?? new Uint8Array(0)));
  }
  const views = Array.isArray(j.bufferViews) ? j.bufferViews : [];
  for (const v of views) if (isObj(v) && typeof v.buffer === "number") { v.byteOffset = (typeof v.byteOffset === "number" ? v.byteOffset : 0) + (offsets[v.buffer] ?? 0); v.buffer = 0; }
  for (const img of Array.isArray(j.images) ? j.images : []) {
    if (!isObj(img) || typeof img.uri !== "string") continue;
    const bytes = read(img.uri);
    if (!bytes) continue;
    const mime = img.uri.startsWith("data:") ? (/^data:([^;,]+)/.exec(img.uri)?.[1] ?? "image/png") : IMAGE_MIME[/\.([a-z0-9]+)$/i.exec(baseName(img.uri))?.[1]?.toLowerCase() ?? ""] ?? "image/png";
    const at = append(bytes);
    views.push({ buffer: 0, byteOffset: at, byteLength: bytes.length });
    img.bufferView = views.length - 1; img.mimeType = mime; delete img.uri;
  }
  if (missing.length) return { error: `The .gltf needs ${[...new Set(missing)].join(", ")}: choose those files together with it.`, missing: [...new Set(missing)] };
  if (views.length) j.bufferViews = views;
  if (total) j.buffers = [{ byteLength: total }]; else delete j.buffers;
  const bin = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { bin.set(c, at); at = pad4(at + c.length); }
  const json = new TextEncoder().encode(JSON.stringify(j));
  const jsonLen = pad4(json.length), binLen = total;
  const out = new Uint8Array(12 + 8 + jsonLen + (binLen ? 8 + binLen : 0));
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true); view.setUint32(4, 2, true); view.setUint32(8, out.length, true);
  view.setUint32(12, jsonLen, true); view.setUint32(16, JSON_CHUNK, true);
  out.set(json, 20); out.fill(0x20, 20 + json.length, 20 + jsonLen);
  if (binLen) { view.setUint32(20 + jsonLen, binLen, true); view.setUint32(24 + jsonLen, 0x004e4942, true); out.set(bin, 28 + jsonLen); }
  return { bytes: out };
}

/** P110: a content hash of a file (two FNV-1a passes and the length), so the same file is stored once. */
export function contentHash(bytes: Uint8Array): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) { a = Math.imul(a ^ bytes[i], 0x01000193) >>> 0; b = Math.imul(b ^ bytes[i] ^ (i & 0xff), 0x5bd1e995) >>> 0; }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}-${bytes.length.toString(36)}`;
}
