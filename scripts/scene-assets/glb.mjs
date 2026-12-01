/**
 * Scene Phase 6 (#361): a small glTF 2.0 toolkit for building the built-in CC0 asset set (scripts/scene-assets/build.mjs).
 * A document is `{ json, views }`: the glTF JSON and one byte array per bufferView (offsets are rebuilt on write).
 * Node only; no dependencies.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const pad4 = (n) => (n + 3) & ~3;
const WHITE_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");

/** Read a .glb or a .gltf (with external .bin buffers and image files) into a document; image URIs become bufferViews. */
export function readGltf(path) {
  const buf = readFileSync(path);
  let json, bins;
  if (buf.toString("latin1", 0, 4) === "glTF") {
    let off = 12;
    while (off < buf.length) {
      const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4);
      const chunk = buf.subarray(off + 8, off + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(chunk.toString("utf8"));
      else if (type === 0x004e4942) bins = [chunk];
      off += 8 + len;
    }
  } else {
    json = JSON.parse(buf.toString("utf8"));
    bins = (json.buffers ?? []).map((b) => readFileSync(join(dirname(path), decodeURIComponent(b.uri))));
  }
  bins ??= [];
  const views = (json.bufferViews ?? []).map((v) => Buffer.from(bins[v.buffer].subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)));
  const doc = { json, views };
  for (const img of json.images ?? []) {
    if (img.uri && !img.uri.startsWith("data:")) {
      // A missing image (some packs reference maps they don't ship) becomes a 1 × 1 white PNG.
      const file = join(dirname(path), decodeURIComponent(img.uri));
      const bytes = existsSync(file) ? readFileSync(file) : WHITE_PNG;
      img.name ??= decodeURIComponent(img.uri).split("/").pop().replace(/\.[a-z]+$/i, "");
      setImage(doc, img, bytes, /\.jpe?g$/i.test(img.uri) ? "image/jpeg" : "image/png");
    }
  }
  return doc;
}

/** Replace an image's bytes (embedded as a bufferView). */
export function setImage(doc, img, bytes, mime) {
  const i = doc.views.length;
  doc.views.push(Buffer.from(bytes));
  doc.json.bufferViews ??= [];
  doc.json.bufferViews.push({ buffer: 0, byteLength: bytes.length });
  delete img.uri;
  img.bufferView = i;
  img.mimeType = mime;
}

/** Drop everything no scene, animation or skin uses, and renumber. */
export function compact(doc) {
  const j = doc.json;
  const used = { nodes: new Set(), meshes: new Set(), skins: new Set(), materials: new Set(), textures: new Set(), images: new Set(), samplers: new Set(), accessors: new Set(), bufferViews: new Set() };
  const visit = (n) => {
    if (used.nodes.has(n)) return;
    used.nodes.add(n);
    const node = j.nodes[n];
    if (node.mesh !== undefined) used.meshes.add(node.mesh);
    if (node.skin !== undefined) used.skins.add(node.skin);
    for (const c of node.children ?? []) visit(c);
  };
  for (const s of j.scenes ?? []) for (const n of s.nodes) visit(n);
  for (const s of used.skins) { const sk = j.skins[s]; for (const n of sk.joints) visit(n); if (sk.skeleton !== undefined) visit(sk.skeleton); if (sk.inverseBindMatrices !== undefined) used.accessors.add(sk.inverseBindMatrices); }
  for (const a of j.animations ?? []) for (const s of a.samplers) { used.accessors.add(s.input); used.accessors.add(s.output); }
  for (const m of used.meshes) for (const p of j.meshes[m].primitives) {
    for (const a of Object.values(p.attributes)) used.accessors.add(a);
    if (p.indices !== undefined) used.accessors.add(p.indices);
    for (const t of p.targets ?? []) for (const a of Object.values(t)) used.accessors.add(a);
    if (p.material !== undefined) used.materials.add(p.material);
  }
  const texOf = (o) => { if (!o || typeof o !== "object") return; for (const [k, v] of Object.entries(o)) { if (/Texture$/.test(k) && v && typeof v.index === "number") used.textures.add(v.index); else if (typeof v === "object") texOf(v); } };
  for (const m of used.materials) texOf(j.materials[m]);
  for (const t of used.textures) { const tex = j.textures[t]; if (tex.source !== undefined) used.images.add(tex.source); if (tex.sampler !== undefined) used.samplers.add(tex.sampler); }
  for (const i of used.images) if (j.images[i].bufferView !== undefined) used.bufferViews.add(j.images[i].bufferView);
  for (const a of used.accessors) { const acc = j.accessors[a]; if (acc.bufferView !== undefined) used.bufferViews.add(acc.bufferView); if (acc.sparse) { used.bufferViews.add(acc.sparse.indices.bufferView); used.bufferViews.add(acc.sparse.values.bufferView); } }
  const map = {};
  for (const k of Object.keys(used)) { map[k] = new Map(); [...used[k]].sort((a, b) => a - b).forEach((old, i) => map[k].set(old, i)); }
  const pick = (k) => (j[k] ? [...map[k].keys()].map((old) => j[k][old]) : undefined);
  const views = [...map.bufferViews.keys()].map((old) => doc.views[old]);
  const out = { ...j };
  for (const k of Object.keys(used)) { const v = pick(k); if (v && v.length) out[k] = v; else delete out[k]; }
  const M = (k, i) => map[k].get(i);
  for (const n of out.nodes ?? []) {
    if (n.mesh !== undefined) n.mesh = M("meshes", n.mesh);
    if (n.skin !== undefined) n.skin = M("skins", n.skin);
    if (n.children) { n.children = n.children.filter((c) => map.nodes.has(c)).map((c) => M("nodes", c)); if (!n.children.length) delete n.children; }
  }
  for (const s of out.scenes ?? []) s.nodes = s.nodes.filter((n) => map.nodes.has(n)).map((n) => M("nodes", n));
  for (const s of out.skins ?? []) { s.joints = s.joints.map((n) => M("nodes", n)); if (s.skeleton !== undefined) s.skeleton = M("nodes", s.skeleton); if (s.inverseBindMatrices !== undefined) s.inverseBindMatrices = M("accessors", s.inverseBindMatrices); }
  for (const a of out.animations ?? []) { for (const s of a.samplers) { s.input = M("accessors", s.input); s.output = M("accessors", s.output); } a.channels = a.channels.filter((c) => map.nodes.has(c.target.node)); for (const c of a.channels) c.target.node = M("nodes", c.target.node); }
  for (const m of out.meshes ?? []) for (const p of m.primitives) {
    for (const k of Object.keys(p.attributes)) p.attributes[k] = M("accessors", p.attributes[k]);
    if (p.indices !== undefined) p.indices = M("accessors", p.indices);
    for (const t of p.targets ?? []) for (const k of Object.keys(t)) t[k] = M("accessors", t[k]);
    if (p.material !== undefined) p.material = M("materials", p.material);
  }
  const fixTex = (o) => { if (!o || typeof o !== "object") return; for (const [k, v] of Object.entries(o)) { if (/Texture$/.test(k) && v && typeof v.index === "number") v.index = M("textures", v.index); else if (typeof v === "object") fixTex(v); } };
  for (const m of out.materials ?? []) fixTex(m);
  for (const t of out.textures ?? []) { if (t.source !== undefined) t.source = M("images", t.source); if (t.sampler !== undefined) t.sampler = M("samplers", t.sampler); }
  for (const i of out.images ?? []) if (i.bufferView !== undefined) i.bufferView = M("bufferViews", i.bufferView);
  for (const a of out.accessors ?? []) { if (a.bufferView !== undefined) a.bufferView = M("bufferViews", a.bufferView); if (a.sparse) { a.sparse.indices.bufferView = M("bufferViews", a.sparse.indices.bufferView); a.sparse.values.bufferView = M("bufferViews", a.sparse.values.bufferView); } }
  doc.json = out; doc.views = views;
  return doc;
}

/** Write a document as a .glb (one buffer). */
export function writeGlb(doc) {
  const j = structuredClone(doc.json);
  let off = 0;
  const parts = [];
  (j.bufferViews ?? []).forEach((v, i) => {
    const b = doc.views[i];
    v.buffer = 0; v.byteOffset = off; v.byteLength = b.length;
    parts.push(b);
    const p = pad4(b.length) - b.length;
    if (p) parts.push(Buffer.alloc(p));
    off += pad4(b.length);
  });
  if (off) j.buffers = [{ byteLength: off }]; else delete j.buffers;
  j.asset = { version: "2.0", generator: "dionysus scene-assets", ...(j.asset?.copyright ? { copyright: j.asset.copyright } : {}) };
  delete j.extensionsUsed?.KHR_materials_emissive_strength; // keep the list honest below
  const exts = new Set();
  JSON.stringify(j, (k, v) => { if (k === "extensions" && v && typeof v === "object") for (const e of Object.keys(v)) exts.add(e); return v; });
  if (exts.size) j.extensionsUsed = [...exts]; else delete j.extensionsUsed;
  if (j.extensionsRequired) { j.extensionsRequired = j.extensionsRequired.filter((e) => exts.has(e)); if (!j.extensionsRequired.length) delete j.extensionsRequired; }
  let js = Buffer.from(JSON.stringify(j), "utf8");
  js = Buffer.concat([js, Buffer.alloc(pad4(js.length) - js.length, 0x20)]);
  const bin = Buffer.concat(parts);
  const head = Buffer.alloc(12);
  const total = 12 + 8 + js.length + (bin.length ? 8 + bin.length : 0);
  head.write("glTF", 0, "latin1"); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8);
  const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
  return Buffer.concat([head, ch(js.length, 0x4e4f534a), js, ...(bin.length ? [ch(bin.length, 0x004e4942), bin] : [])]);
}

/**
 * Merge documents into one: each part is `{ doc, at?, rot? (degrees about y), scale? }` under a root node. Images with
 * the same bytes are shared. Returns a new document.
 */
export function merge(parts, rootScale = 1) {
  const out = { json: { asset: { version: "2.0" }, scenes: [{ nodes: [0] }], scene: 0, nodes: [{ name: "root", ...(rootScale !== 1 ? { scale: [rootScale, rootScale, rootScale] } : {}), children: [] }], meshes: [], materials: [], textures: [], images: [], samplers: [], accessors: [], bufferViews: [], skins: [], animations: [] }, views: [] };
  const imageKey = new Map();
  /** A document used again (no skins) shares its meshes: only its nodes are added. */
  const seen = new Map();
  for (const part of parts) {
    const { json: j, views } = part.doc;
    const again = seen.get(part.doc);
    if (again && !(j.skins ?? []).length) {
      const base = out.json.nodes.length;
      for (const n of j.nodes) out.json.nodes.push({ ...n, ...(n.mesh !== undefined ? { mesh: n.mesh + again.meshes } : {}), ...(n.children ? { children: n.children.map((c) => c + base) } : {}) });
      const holder = out.json.nodes.length;
      const r = ((part.rot ?? 0) * Math.PI) / 360;
      out.json.nodes.push({ ...(part.name ? { name: part.name } : {}), ...(part.at ? { translation: part.at } : {}), ...(part.rot ? { rotation: [0, Math.sin(r), 0, Math.cos(r)] } : {}), ...(part.scale ? { scale: Array.isArray(part.scale) ? part.scale : [part.scale, part.scale, part.scale] } : {}), children: (j.scenes?.[j.scene ?? 0]?.nodes ?? []).map((n) => n + base) });
      out.json.nodes[0].children.push(holder);
      continue;
    }
    const o = { nodes: out.json.nodes.length, meshes: out.json.meshes.length, materials: out.json.materials.length, textures: out.json.textures.length, samplers: out.json.samplers.length, accessors: out.json.accessors.length, bufferViews: out.json.bufferViews.length, skins: out.json.skins.length };
    seen.set(part.doc, o);
    views.forEach((v) => out.views.push(v));
    (j.bufferViews ?? []).forEach((v) => out.json.bufferViews.push({ ...v }));
    for (const a of j.accessors ?? []) out.json.accessors.push({ ...a, ...(a.bufferView !== undefined ? { bufferView: a.bufferView + o.bufferViews } : {}) });
    const imgMap = [];
    for (const img of j.images ?? []) {
      const bytes = views[img.bufferView];
      const key = bytes.toString("base64").slice(0, 200) + bytes.length;
      if (!imageKey.has(key)) { imageKey.set(key, out.json.images.length); out.json.images.push({ ...img, bufferView: img.bufferView + o.bufferViews }); }
      imgMap.push(imageKey.get(key));
    }
    for (const s of j.samplers ?? []) out.json.samplers.push({ ...s });
    for (const t of j.textures ?? []) out.json.textures.push({ ...t, ...(t.source !== undefined ? { source: imgMap[t.source] } : {}), ...(t.sampler !== undefined ? { sampler: t.sampler + o.samplers } : {}) });
    const fixTex = (m) => JSON.parse(JSON.stringify(m), (k, v) => (/Texture$/.test(k) && v && typeof v.index === "number" ? { ...v, index: v.index + o.textures } : v));
    for (const m of j.materials ?? []) out.json.materials.push(fixTex(m));
    for (const m of j.meshes ?? []) out.json.meshes.push({ ...m, primitives: m.primitives.map((p) => ({ ...p, attributes: Object.fromEntries(Object.entries(p.attributes).map(([k, v]) => [k, v + o.accessors])), ...(p.indices !== undefined ? { indices: p.indices + o.accessors } : {}), ...(p.material !== undefined ? { material: p.material + o.materials } : {}), ...(p.targets ? { targets: p.targets.map((t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v + o.accessors]))) } : {}) })) });
    for (const s of j.skins ?? []) out.json.skins.push({ ...s, joints: s.joints.map((n) => n + o.nodes), ...(s.skeleton !== undefined ? { skeleton: s.skeleton + o.nodes } : {}), ...(s.inverseBindMatrices !== undefined ? { inverseBindMatrices: s.inverseBindMatrices + o.accessors } : {}) });
    for (const n of j.nodes) out.json.nodes.push({ ...n, ...(n.mesh !== undefined ? { mesh: n.mesh + o.meshes } : {}), ...(n.skin !== undefined ? { skin: n.skin + o.skins } : {}), ...(n.children ? { children: n.children.map((c) => c + o.nodes) } : {}) });
    const holder = out.json.nodes.length;
    const r = ((part.rot ?? 0) * Math.PI) / 360;
    out.json.nodes.push({ ...(part.name ? { name: part.name } : {}), ...(part.at ? { translation: part.at } : {}), ...(part.rot ? { rotation: [0, Math.sin(r), 0, Math.cos(r)] } : {}), ...(part.scale ? { scale: Array.isArray(part.scale) ? part.scale : [part.scale, part.scale, part.scale] } : {}), children: (j.scenes?.[j.scene ?? 0]?.nodes ?? []).map((n) => n + o.nodes) });
    out.json.nodes[0].children.push(holder);
  }
  return compact(out);
}

/** Bounds of a document's meshes in its root space (node TRS applied; skinned meshes use their bind pose). */
export function bounds(doc) {
  const j = doc.json;
  const mul = (a, b) => { const o = new Array(16).fill(0); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const trs = (n) => {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = n.scale ?? [1, 1, 1], [tx, ty, tz] = n.translation ?? [0, 0, 0];
    return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0, 2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
  };
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const walk = (i, m) => {
    const n = j.nodes[i], w = mul(m, trs(n));
    if (n.mesh !== undefined) for (const p of j.meshes[n.mesh].primitives) {
      const a = j.accessors[p.attributes.POSITION];
      const wm = n.skin !== undefined ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] : w;
      for (const cx of [a.min[0], a.max[0]]) for (const cy of [a.min[1], a.max[1]]) for (const cz of [a.min[2], a.max[2]]) {
        const v = [0, 1, 2].map((r) => wm[r] * cx + wm[4 + r] * cy + wm[8 + r] * cz + wm[12 + r]);
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); }
      }
    }
    for (const c of n.children ?? []) walk(c, w);
  };
  for (const n of j.scenes[j.scene ?? 0].nodes) walk(n, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return { min, max };
}

const COMPONENT = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
/** A typed view of an accessor's data (not interleaved). */
export function accessorData(doc, i) {
  const a = doc.json.accessors[i], v = doc.views[a.bufferView], T = COMPONENT[a.componentType];
  const n = a.count * SIZE[a.type], off = (a.byteOffset ?? 0);
  const copy = Buffer.from(v.subarray(off, off + n * T.BYTES_PER_ELEMENT));
  return new T(copy.buffer, copy.byteOffset, n);
}
/**
 * Keep the triangles of a skinned mesh whose three corners are mostly bound to the given joints (e.g. the head of a
 * full body that an outfit covers), dropping the rest. The vertex data stays; only the index list shrinks.
 */
export function keepTrianglesByJoints(doc, meshIndex, skinIndex, jointNames, minWeight = 0.5) {
  const j = doc.json, skin = j.skins[skinIndex];
  const want = new Set(skin.joints.map((n, k) => (jointNames.includes(j.nodes[n].name) ? k : -1)).filter((k) => k >= 0));
  for (const p of j.meshes[meshIndex].primitives) {
    const joints = accessorData(doc, p.attributes.JOINTS_0), weights = accessorData(doc, p.attributes.WEIGHTS_0);
    const wScale = j.accessors[p.attributes.WEIGHTS_0].componentType === 5126 ? 1 : j.accessors[p.attributes.WEIGHTS_0].componentType === 5121 ? 255 : 65535;
    const on = (v) => { let s = 0; for (let k = 0; k < 4; k++) if (want.has(joints[v * 4 + k])) s += weights[v * 4 + k] / wScale; return s >= minWeight; };
    const idx = accessorData(doc, p.indices);
    const kept = [];
    for (let t = 0; t < idx.length; t += 3) if (on(idx[t]) && on(idx[t + 1]) && on(idx[t + 2])) kept.push(idx[t], idx[t + 1], idx[t + 2]);
    const out = new Uint32Array(kept);
    const vi = doc.views.length;
    doc.views.push(Buffer.from(out.buffer));
    j.bufferViews.push({ buffer: 0, byteLength: out.byteLength });
    j.accessors.push({ bufferView: vi, componentType: 5125, count: out.length, type: "SCALAR" });
    p.indices = j.accessors.length - 1;
  }
  return doc;
}
