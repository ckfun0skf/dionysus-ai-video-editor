/**
 * Scene Phase 6 (#361): builds the curated built-in CC0 asset set into public/assets/scene/ and its catalog
 * (src/v2/domain/sceneAssetCatalog.ts). Run from the repo root:
 *
 *   node scripts/scene-assets/build.mjs <downloads> [--only houses]
 *
 * <downloads> holds the unzipped source packs (all CC0 1.0):
 *   fantasy-town-kit/   Kenney "Fantasy Town Kit" 2.0      https://kenney.nl/assets/fantasy-town-kit
 *   nature-kit/         Kenney "Nature Kit" 2.1            https://kenney.nl/assets/nature-kit
 *   ual/                Quaternius "Universal Animation Library" [Standard]  https://quaternius.itch.io/universal-animation-library
 *   ubc/                Quaternius "Universal Base Characters" [Standard]    https://quaternius.itch.io/universal-base-characters
 *   outfits/x/          Quaternius "Modular Character Outfits - Fantasy" [Standard] (glTF outfits and their textures)
 *                       https://quaternius.itch.io/modular-character-outfits-fantasy
 *   polyhaven/          Poly Haven HDRIs (<id>_1k.hdr) and textures (<id>_diff_1k.jpg), each with <id>.info.json from
 *                       https://api.polyhaven.com/info/<id>
 *   prep/               the character textures at 1024 px as JPEG (scripts/scene-assets/prep-textures.ps1)
 *
 * What it makes:
 *   - town props from the Fantasy Town Kit (its shared colour map embedded) and houses assembled from its modular walls
 *     and roofs (1 kit cell = 3 m);
 *   - nature props from the Nature Kit;
 *   - two rigged characters (body, eyes, brows and hair in one GLB; normal and roughness maps dropped for the toon look);
 *   - animation clips cut from the Universal Animation Library: one animation-only GLB each (the skeleton, no mesh),
 *     with the stride of walking clips measured from the root-motion version;
 *   - the HDRIs and textures as they are.
 * Thumbnails are rendered separately into thumbs.jpg (scripts/scene-assets/thumbs.html); this script keeps their order.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bounds, compact, keepTrianglesByJoints, merge, readGltf, setImage, writeGlb } from "./glb.mjs";

const args = process.argv.slice(2);
const SRC = args[0];
if (!SRC) { console.error("usage: node scripts/scene-assets/build.mjs <downloads> [--only houses]"); process.exit(1); }
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
const OUT = only ? join(SRC, "..", "www", "build") : "public/assets/scene";
mkdirSync(OUT, { recursive: true });

const PACKS = {
  "kenney-fantasy-town": { title: "Fantasy Town Kit", author: "Kenney", source: "https://kenney.nl/assets/fantasy-town-kit", license: "CC0-1.0" },
  "kenney-nature": { title: "Nature Kit", author: "Kenney", source: "https://kenney.nl/assets/nature-kit", license: "CC0-1.0" },
  "quaternius-ubc": { title: "Universal Base Characters + Modular Character Outfits – Fantasy", author: "Quaternius", source: "https://quaternius.itch.io/universal-base-characters", license: "CC0-1.0" },
  "quaternius-ual": { title: "Universal Animation Library", author: "Quaternius", source: "https://quaternius.itch.io/universal-animation-library", license: "CC0-1.0" },
  "polyhaven": { title: "Poly Haven", author: "Poly Haven", source: "https://polyhaven.com", license: "CC0-1.0" },
};
const entries = [];
const r3 = (v) => Math.round(v * 1000) / 1000;
function emit(e, bytes, file) {
  const dir = join(OUT, file.split("/").slice(0, -1).join("/"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(OUT, file), bytes);
  entries.push({ ...e, file, bytes: bytes.length });
}
const boxOf = (doc, scale = 1) => { const b = bounds(doc); return [0, 1, 2].map((k) => r3((b.max[k] - b.min[k]) * scale)); };

// ---------------------------------------------------------------- Kenney Fantasy Town Kit
const TOWN = join(SRC, "fantasy-town-kit/Models/GLB format");
const townCache = {};
const T = (n) => (townCache[n] ??= readGltf(join(TOWN, `${n}.glb`)));
const CELL = 3;
const EDGE_ROT = { "+x": 0, "-z": 90, "-x": 180, "+z": -90 };

/**
 * A house from the kit's modular pieces. Cells are 1 × 1 kit units (× CELL m); the front faces +z.
 * floors: wall style per storey ("stone" | "wood"); front: per-cell piece names of the ground-floor front (others get
 * windows); roof: "low" (the kit's flat-pitched roof) or "high" (steep); colour: "teal" | "red" (the kit's high roofs
 * are red, the low ones teal).
 */
function house({ w, d, floors, front = [], upperFront = [], side = [], roof = "high", chimney, extras = [] }) {
  const parts = [];
  const put = (n, at, rot = 0) => parts.push({ doc: T(n), at, rot });
  const wall = (style, kind) => (style === "wood" ? `wall-wood${kind ? `-${kind}` : ""}` : `wall${kind ? `-${kind}` : ""}`);
  floors.forEach((style, f) => {
    for (let cx = 0; cx < w; cx++) for (let cz = 0; cz < d; cz++) {
      const at = [cx, f, cz];
      if (cz === d - 1) put(f === 0 ? (front[cx] ?? wall(style, "window-shutters")) : (upperFront[cx] ?? wall(style, "window-shutters")), at, EDGE_ROT["+z"]);
      if (cz === 0) put(wall(style, f === 0 ? "" : "window-shutters"), at, EDGE_ROT["-z"]);
      if (cx === w - 1) put(side[cz] && f === 0 ? side[cz] : wall(style, cz % 2 ? "window-shutters" : ""), at, EDGE_ROT["+x"]);
      if (cx === 0) put(wall(style, cz % 2 ? "" : "window-shutters"), at, EDGE_ROT["-x"]);
    }
  });
  const y = floors.length;
  const piece = roof === "high" ? "roof-high" : "roof";
  const gable = roof === "high" ? "wall-slope" : undefined;
  // The ridge runs along x: the front half slopes down to +z, the back half to -z.
  for (let cx = 0; cx < w; cx++) for (let cz = 0; cz < d; cz++) put(piece, [cx, y, cz], cz >= d / 2 ? 90 : -90);
  if (gable) for (let cz = 0; cz < d; cz++) {
    // The slope wall rises towards +z on a +x edge: the back half uses it as it is, the front half from the
    // neighbouring cell turned round (the same edge, rising towards -z).
    const back = cz < d / 2;
    put(gable, back ? [w - 1, y, cz] : [w, y, cz], back ? 0 : 180);
    put(gable, back ? [-1, y, cz] : [0, y, cz], back ? 0 : 180);
  }
  if (chimney) put("chimney", [chimney[0], y, chimney[1]], 0);
  for (const x of extras) put(x.piece, x.at, x.rot ?? 0);
  // Centre the footprint on x / z (cells run 0..w-1 with walls on their edges).
  return merge(parts.map((p) => ({ ...p, at: [p.at[0] - (w - 1) / 2, p.at[1], p.at[2] - (d - 1) / 2] })), CELL);
}

const HOUSES = [
  { id: "house-cottage", title: "Stone cottage", tags: ["house", "cottage", "building", "village", "medieval"], spec: { w: 2, d: 2, floors: ["stone"], front: ["wall-door", "wall-window-shutters"], roof: "high", chimney: [1, 0] } },
  { id: "house-timber", title: "Timber-framed house", tags: ["house", "building", "village", "medieval", "two storeys"], spec: { w: 2, d: 2, floors: ["stone", "wood"], front: ["wall-door", "wall-window-shutters"], roof: "low" } },
  { id: "house-tall", title: "Tall town house", tags: ["house", "building", "town", "medieval", "three storeys"], spec: { w: 2, d: 2, floors: ["stone", "wood", "wood"], front: ["wall-window-shutters", "wall-door"], roof: "high", chimney: [0, 0] } },
  { id: "house-wide", title: "Wide house", tags: ["house", "building", "village", "medieval", "two storeys"], spec: { w: 3, d: 2, floors: ["stone", "wood"], front: ["wall-window-shutters", "wall-doorway-round", "wall-window-shutters"], roof: "high", chimney: [2, 0], extras: [{ piece: "banner-red", at: [1, 1, 1], rot: -90 }] } },
  { id: "tavern", title: "Tavern", tags: ["tavern", "inn", "building", "village", "medieval"], spec: { w: 3, d: 2, floors: ["wood", "wood"], front: ["wall-wood-window-shutters", "wall-wood-door", "wall-wood-window-shutters"], roof: "low", chimney: [0, 0], extras: [{ piece: "banner-green", at: [0, 1, 1], rot: -90 }, { piece: "banner-green", at: [2, 1, 1], rot: -90 }, { piece: "overhang", at: [1, 0, 1], rot: -90 }] } },
  { id: "shop", title: "Shop with awning", tags: ["shop", "market", "building", "village", "medieval"], spec: { w: 2, d: 2, floors: ["stone", "wood"], front: ["wall-doorway-square-wide", "wall-door"], roof: "low", extras: [{ piece: "overhang", at: [0, 0, 1], rot: -90 }, { piece: "overhang", at: [1, 0, 1], rot: -90 }] } },
];

function buildTown() {
  for (const h of HOUSES) {
    const doc = house(h.spec);
    const box = boxOf(doc);
    emit({ id: h.id, title: h.title, kind: "model", tags: h.tags, style: "toon", pack: "kenney-fantasy-town", size: r3(Math.max(...box)), bounds: box, note: "Assembled from the kit's walls and roofs." }, writeGlb(doc), `town/${h.id}.glb`);
  }
  if (only === "houses") return;
  // [kit name, id, title, tags, size in metres (largest side)]
  const PROPS = [
    ["cart", "cart", "Cart", ["cart", "prop", "village", "wood"], 2.4],
    ["cart-high", "cart-hay", "Hay cart", ["cart", "prop", "farm", "village"], 2.4],
    ["stall", "stall", "Market stall", ["market", "stall", "prop"], 2.6],
    ["stall-red", "stall-red", "Market stall (red awning)", ["market", "stall", "prop"], 2.8],
    ["stall-green", "stall-green", "Market stall (green awning)", ["market", "stall", "prop"], 2.8],
    ["stall-bench", "bench", "Bench", ["bench", "seat", "prop"], 1.6],
    ["stall-stool", "stool", "Stool", ["stool", "seat", "prop"], 0.5],
    ["lantern", "lantern-post", "Lantern post", ["lantern", "lamp", "light", "street", "prop"], 2.6],
    ["fountain-round", "fountain", "Round fountain", ["fountain", "water", "square", "prop"], 4],
    ["banner-red", "banner-red", "Red banner", ["banner", "flag", "prop"], 1.6],
    ["banner-green", "banner-green", "Green banner", ["banner", "flag", "prop"], 1.6],
    ["fence", "fence-wood", "Wooden fence", ["fence", "prop"], 2.2],
    ["fence-gate", "fence-gate", "Fence gate", ["fence", "gate", "prop"], 2.2],
    ["hedge", "hedge", "Hedge", ["hedge", "plant", "garden"], 2.2],
    ["hedge-large", "hedge-large", "Tall hedge", ["hedge", "plant", "garden"], 2.6],
    ["pillar-stone", "pillar-stone", "Stone pillar", ["pillar", "column", "prop"], 2.6],
    ["wheel", "wheel", "Cart wheel", ["wheel", "prop"], 1.2],
    ["windmill", "windmill-sails", "Windmill sails", ["windmill", "sails", "prop"], 9],
    ["watermill", "waterwheel", "Water wheel", ["watermill", "wheel", "water", "prop"], 4],
    ["stairs-stone", "stairs-stone", "Stone stairs", ["stairs", "steps", "prop"], 3],
    ["road", "road-tile", "Cobbled road tile", ["road", "street", "ground", "tile"], 3],
    ["rock-large", "rock-tall", "Tall rock", ["rock", "stone", "nature"], 3],
    ["rock-wide", "rock-wide", "Wide rock", ["rock", "stone", "nature"], 3],
    ["tree", "tree-round", "Round tree", ["tree", "nature"], 4],
    ["tree-high", "tree-pine-town", "Tall pine", ["tree", "pine", "conifer", "nature"], 7],
    ["tree-high-round", "tree-tall-round", "Tall round tree", ["tree", "nature"], 7],
    ["tree-crooked", "tree-crooked", "Crooked tree", ["tree", "nature"], 6],
  ];
  for (const [kit, id, title, tags, size] of PROPS) {
    const doc = compact(merge([{ doc: T(kit) }]));
    emit({ id, title, kind: "model", tags, style: "toon", pack: "kenney-fantasy-town", size, bounds: boxOf(doc) }, writeGlb(doc), `town/${id}.glb`);
  }
}

// ---------------------------------------------------------------- Kenney Nature Kit
function buildNature() {
  const NAT = join(SRC, "nature-kit/Models/GLTF format");
  const LIST = [
    ["tree_oak", "oak-tree", "Oak tree", ["tree", "oak", "nature", "forest"], 5],
    ["tree_default", "tree", "Leafy tree", ["tree", "nature", "forest"], 5.5],
    ["tree_detailed", "tree-detailed", "Bushy tree", ["tree", "nature", "forest"], 5],
    ["tree_fat", "tree-fat", "Fat tree", ["tree", "nature", "forest"], 4.5],
    ["tree_tall", "tree-tall", "Tall tree", ["tree", "nature", "forest"], 7],
    ["tree_oak_fall", "oak-tree-autumn", "Oak tree (autumn)", ["tree", "oak", "autumn", "fall", "nature"], 5],
    ["tree_pineRoundA", "pine-round", "Round pine", ["tree", "pine", "conifer", "nature", "forest"], 6],
    ["tree_pineTallA_detailed", "pine-tall", "Tall pine", ["tree", "pine", "conifer", "nature", "forest"], 8],
    ["tree_pineDefaultA", "pine-classic", "Classic pine", ["tree", "pine", "conifer", "nature", "forest"], 6.5],
    ["plant_bush", "bush-round", "Round bush", ["bush", "shrub", "plant", "nature"], 1.2],
    ["plant_bushDetailed", "bush-detailed", "Leafy bush", ["bush", "shrub", "plant", "nature"], 1.3],
    ["plant_bushLarge", "bush-large", "Large bush", ["bush", "shrub", "plant", "nature"], 2],
    ["grass", "grass-tuft", "Grass tuft", ["grass", "plant", "ground", "nature"], 0.5],
    ["grass_large", "grass-tall", "Tall grass", ["grass", "plant", "ground", "nature"], 0.8],
    ["flower_redA", "flowers-red", "Red flowers", ["flower", "plant", "meadow", "nature"], 0.5],
    ["flower_yellowA", "flowers-yellow", "Yellow flowers", ["flower", "plant", "meadow", "nature"], 0.5],
    ["flower_purpleA", "flowers-purple", "Purple flowers", ["flower", "plant", "meadow", "nature"], 0.5],
    ["mushroom_red", "mushroom-red", "Red mushroom", ["mushroom", "plant", "forest", "nature"], 0.35],
    ["mushroom_tanGroup", "mushrooms", "Mushroom cluster", ["mushroom", "plant", "forest", "nature"], 0.4],
    ["rock_largeA", "rock-large", "Large rock", ["rock", "stone", "nature"], 2.5],
    ["rock_tallA", "rock-standing", "Standing rock", ["rock", "stone", "nature"], 2.4],
    ["rock_smallA", "rock-small", "Small rock", ["rock", "stone", "pebble", "nature"], 0.6],
    ["stone_largeA", "boulder-grey", "Grey boulder", ["rock", "stone", "boulder", "nature"], 2.2],
    ["log", "log-fallen", "Fallen log", ["log", "wood", "forest", "nature"], 1.8],
    ["log_stack", "log-pile", "Log pile", ["log", "wood", "firewood", "prop"], 1.8],
    ["stump_round", "stump", "Tree stump", ["stump", "wood", "forest", "nature"], 0.8],
    ["lily_large", "lily-pad", "Lily pad", ["lily", "water", "pond", "plant"], 0.8],
    ["campfire_stones", "campfire", "Campfire", ["campfire", "fire", "camp", "prop"], 1.2],
    ["tent_detailedOpen", "tent", "Tent", ["tent", "camp", "prop"], 2.6],
    ["sign", "signpost", "Signpost", ["sign", "signpost", "road", "prop"], 1.4],
    ["pot_large", "pot", "Clay pot", ["pot", "jar", "prop"], 0.7],
    ["crops_wheatStageB", "wheat", "Wheat", ["wheat", "crop", "farm", "field"], 1],
    ["crop_pumpkin", "pumpkin", "Pumpkin", ["pumpkin", "crop", "farm"], 0.5],
    ["bridge_wood", "bridge-wood", "Wooden bridge", ["bridge", "wood", "river", "prop"], 4],
    ["fence_simple", "fence-rail", "Rail fence", ["fence", "farm", "prop"], 2],
    ["statue_obelisk", "obelisk", "Obelisk", ["statue", "obelisk", "monument", "prop"], 3],
  ];
  for (const [kit, id, title, tags, size] of LIST) {
    const doc = compact(merge([{ doc: readGltf(join(NAT, `${kit}.glb`)) }]));
    // The kit exports every material fully metallic, which mirrors the sky; they are painted surfaces.
    for (const m of doc.json.materials ?? []) {
      const pbr = (m.pbrMetallicRoughness ??= {}); pbr.metallicFactor = 0; pbr.roughnessFactor = 0.9;
      // Its foliage is teal (it reads as blue under a dusk or night fill light): warmed to leaf green.
      if (/leaf|leafs|grass/i.test(m.name ?? "") && pbr.baseColorFactor) { const [r, g, b, a] = pbr.baseColorFactor; pbr.baseColorFactor = [r * 1.25, g * 0.92, Math.min(b, g * 0.4), a]; }
    }
    emit({ id, title, kind: "model", tags, style: "toon", pack: "kenney-nature", size, bounds: boxOf(doc) }, writeGlb(doc), `nature/${id}.glb`);
  }
}

// ---------------------------------------------------------------- Quaternius characters
/** Add the skinned meshes of `extra` to `body`, bound to the body's joints by name. */
function attachSkinned(body, extra) {
  const b = body.json, e = extra.json;
  const byName = new Map(b.nodes.map((n, i) => [n.name, i]));
  const vOff = body.views.length;
  extra.views.forEach((v) => body.views.push(v));
  for (const v of e.bufferViews ?? []) b.bufferViews.push({ ...v });
  const aOff = b.accessors.length;
  for (const a of e.accessors ?? []) b.accessors.push({ ...a, ...(a.bufferView !== undefined ? { bufferView: a.bufferView + vOff } : {}) });
  const iOff = (b.images ??= []).length;
  for (const i of e.images ?? []) b.images.push({ ...i, ...(i.bufferView !== undefined ? { bufferView: i.bufferView + vOff } : {}) });
  const sOff = (b.samplers ??= []).length;
  for (const s of e.samplers ?? []) b.samplers.push({ ...s });
  const tOff = (b.textures ??= []).length;
  for (const t of e.textures ?? []) b.textures.push({ ...t, ...(t.source !== undefined ? { source: t.source + iOff } : {}), ...(t.sampler !== undefined ? { sampler: t.sampler + sOff } : {}) });
  const mOff = b.materials.length;
  for (const m of e.materials ?? []) b.materials.push(JSON.parse(JSON.stringify(m), (k, v) => (/Texture$/.test(k) && v && typeof v.index === "number" ? { ...v, index: v.index + tOff } : v)));
  const meshOff = b.meshes.length;
  for (const m of e.meshes) b.meshes.push({ ...m, primitives: m.primitives.map((p) => ({ ...p, attributes: Object.fromEntries(Object.entries(p.attributes).map(([k, v]) => [k, v + aOff])), ...(p.indices !== undefined ? { indices: p.indices + aOff } : {}), ...(p.material !== undefined ? { material: p.material + mOff } : {}) })) });
  const skOff = b.skins.length;
  for (const s of e.skins) b.skins.push({ joints: s.joints.map((j) => { const i = byName.get(e.nodes[j].name); if (i === undefined) throw new Error(`no joint ${e.nodes[j].name}`); return i; }), inverseBindMatrices: s.inverseBindMatrices + aOff });
  const root = b.scenes[b.scene ?? 0].nodes;
  for (const n of e.nodes) if (n.mesh !== undefined) { b.nodes.push({ name: n.name, mesh: n.mesh + meshOff, ...(n.skin !== undefined ? { skin: n.skin + skOff } : {}) }); root.push(b.nodes.length - 1); }
  return body;
}
/** The toon look: base colour only (no normal / roughness / metal maps), the base colour from a smaller JPEG. */
function toonMaterials(doc, jpegs, hair) {
  const j = doc.json;
  for (const m of j.materials) {
    // The pack's hair (and brow) maps are grey, meant to be tinted.
    if (hair && /hair/i.test(m.name ?? "")) (m.pbrMetallicRoughness ??= {}).baseColorFactor = [...hair, 1];
    delete m.normalTexture; delete m.occlusionTexture;
    const pbr = m.pbrMetallicRoughness ?? (m.pbrMetallicRoughness = {});
    delete pbr.metallicRoughnessTexture; pbr.metallicFactor = 0; pbr.roughnessFactor = 0.9;
  }
  for (const img of j.images ?? []) {
    const name = img.name ?? "";
    const k = Object.keys(jpegs).find((x) => name.startsWith(x));
    if (k) setImage(doc, img, readFileSync(jpegs[k]), "image/jpeg");
  }
  return compact(doc);
}
function buildCharacters() {
  const UBC = join(SRC, "ubc/Universal Base Characters[Standard]");
  const OUT_FITS = join(SRC, "outfits/x/Modular Character Outfits - Fantasy[Standard]/Exports/glTF (Godot-Unreal)/Outfits");
  const PREP = join(SRC, "prep");
  const HAIR = join(UBC, "Hairstyles/Rigged to Head Bone/glTF (Godot -Unreal)");
  // The outfit covers the body: only the base body's head is kept (as the outfit pack's readme says), so nothing clips.
  const CHARS = [
    { id: "character-woman", title: "Villager woman", body: "Superhero_Female_FullBody", outfit: "Female_Peasant", hair: ["Hair_Long"], hairColor: [0.32, 0.14, 0.06], tags: ["character", "woman", "female", "villager", "peasant", "rigged"], height: 1.68 },
    { id: "character-man", title: "Villager man (beard)", body: "Superhero_Male_FullBody", outfit: "Male_Peasant", hair: ["Hair_SimpleParted", "Hair_Beard"], hairColor: [0.14, 0.09, 0.05], tags: ["character", "man", "male", "villager", "peasant", "rigged"], height: 1.8 },
    { id: "character-ranger", title: "Ranger (hooded)", body: "Superhero_Female_FullBody", outfit: "Female_Ranger", hair: [], tags: ["character", "woman", "female", "ranger", "hood", "adventurer", "rigged"], height: 1.7 },
  ];
  const jpegs = {
    T_Superhero_Female: join(PREP, "female.jpg"), T_Superhero_Male: join(PREP, "male.jpg"),
    T_Hair_1_BaseColor: join(PREP, "hair1.jpg"), T_Hair_2_BaseColor: join(PREP, "hair2.jpg"), T_Eye_Brown: join(PREP, "eye.jpg"),
    T_Peasant_BaseColor: join(PREP, "peasant.jpg"), T_Ranger_BaseColor: join(PREP, "ranger.jpg"),
    T_Regular_Female_Dark_BaseColor: join(PREP, "skin-female.jpg"), T_Regular_Male_Dark_BaseColor: join(PREP, "skin-male.jpg"),
  };
  for (const c of CHARS) {
    let doc = readGltf(join(UBC, "Base Characters/Godot - UE", `${c.body}.gltf`));
    // The body is the mesh with the most triangles (the others are the eyes and brows).
    const j = doc.json;
    const tris = (m) => m.primitives.reduce((s, p) => s + j.accessors[p.indices].count, 0);
    const bodyMesh = j.meshes.reduce((best, m, i) => (tris(m) > tris(j.meshes[best]) ? i : best), 0);
    const bodyNode = j.nodes.find((n) => n.mesh === bodyMesh);
    doc = keepTrianglesByJoints(doc, bodyMesh, bodyNode.skin, ["Head", "neck_01"], 0.5);
    doc = attachSkinned(doc, readGltf(join(OUT_FITS, `${c.outfit}.gltf`)));
    for (const h of c.hair) doc = attachSkinned(doc, readGltf(join(HAIR, `${h}.gltf`)));
    doc = toonMaterials(doc, jpegs, c.hairColor ?? [0.2, 0.12, 0.07]);
    delete doc.json.animations;
    emit({ id: c.id, title: c.title, kind: "character", tags: c.tags, style: "stylized", pack: "quaternius-ubc", size: c.height, rig: "auto", bounds: [0.5, c.height, 0.3], note: "Rigged (UE mannequin bones), dressed with a Modular Character Outfits outfit; plays the built-in clips and the animation library." }, writeGlb(compact(doc)), `characters/${c.id}.glb`);
  }
}

// ---------------------------------------------------------------- Quaternius animation clips
function clipLength(doc, a) { let t = 0; for (const s of a.samplers) t = Math.max(t, doc.json.accessors[s.input].max[0]); return t; }
/** The root's travel (metres) over a root-motion clip. */
function rootTravel(doc, name) {
  const j = doc.json, a = j.animations.find((x) => x.name === name);
  const rootIdx = j.nodes.findIndex((n) => n.name === "root");
  const ch = a?.channels.find((c) => c.target.node === rootIdx && c.target.path === "translation");
  if (!ch) return 0;
  const acc = j.accessors[a.samplers[ch.sampler].output];
  const v = doc.views[acc.bufferView], off = acc.byteOffset ?? 0;
  const f = new Float32Array(v.buffer, v.byteOffset + off, acc.count * 3);
  const n = acc.count - 1;
  return Math.hypot(f[n * 3] - f[0], f[n * 3 + 2] - f[2]); // metres (the armature is unscaled, y up)
}
function buildClips() {
  const UAL = join(SRC, "ual/Universal Animation Library[Standard]/Unreal-Godot");
  const CLIPS = [
    ["Idle_Loop", "anim-idle", "Idle", ["idle", "stand", "breathe"], "repeat"],
    ["Idle_Talking_Loop", "anim-talk", "Talk (standing)", ["talk", "conversation", "idle", "gesture"], "repeat"],
    ["Walk_Loop", "anim-walk", "Walk", ["walk", "locomotion"], "repeat", true],
    ["Walk_Formal_Loop", "anim-walk-formal", "Walk (formal)", ["walk", "locomotion", "formal"], "repeat", true],
    ["Jog_Fwd_Loop", "anim-jog", "Jog", ["run", "jog", "locomotion"], "repeat", true],
    ["Sprint_Loop", "anim-sprint", "Sprint", ["run", "sprint", "locomotion"], "repeat", true],
    ["Sitting_Enter", "anim-sit-down", "Sit down", ["sit", "chair"], "once"],
    ["Sitting_Idle_Loop", "anim-sit", "Sitting", ["sit", "idle", "chair"], "repeat"],
    ["Sitting_Talking_Loop", "anim-sit-talk", "Sitting and talking", ["sit", "talk", "conversation"], "repeat"],
    ["Sitting_Exit", "anim-stand-up", "Stand up", ["sit", "stand", "chair"], "once"],
    ["Interact", "anim-interact", "Interact (reach)", ["interact", "reach", "use", "gesture"], "once"],
    ["PickUp_Table", "anim-pick-up", "Pick up", ["pick up", "take", "gesture"], "once"],
    ["Dance_Loop", "anim-dance", "Dance", ["dance", "celebrate"], "repeat"],
    ["Crouch_Idle_Loop", "anim-crouch", "Crouch", ["crouch", "hide", "idle"], "repeat"],
    ["Fixing_Kneeling", "anim-kneel-work", "Kneel and work", ["kneel", "fix", "work"], "repeat"],
    ["Hit_Chest", "anim-hit", "Hit reaction", ["hit", "react", "fight"], "once"],
    ["Spell_Simple_Shoot", "anim-cast", "Cast a spell", ["magic", "spell", "cast", "gesture"], "once"],
    ["Jump_Start", "anim-jump", "Jump", ["jump"], "once"],
  ];
  const src = readGltf(join(UAL, "UAL1_Standard.glb"));
  const rm = readGltf(join(UAL, "UAL1_Standard_RM.glb"));
  for (const [clip, id, title, tags, loop, locomotion] of CLIPS) {
    const doc = { json: structuredClone(src.json), views: src.views };
    const j = doc.json;
    j.animations = j.animations.filter((a) => a.name === clip);
    if (!j.animations.length) throw new Error(`no clip ${clip}`);
    // Keep the skeleton only.
    for (const n of j.nodes) { delete n.mesh; delete n.skin; }
    delete j.skins; delete j.meshes; delete j.materials; delete j.textures; delete j.images; delete j.samplers;
    // Drop finger channels: the retarget uses the common humanoid bones only.
    const finger = (i) => /^(index|middle|ring|pinky|thumb)_|_leaf/.test(j.nodes[i].name ?? "");
    j.animations[0].channels = j.animations[0].channels.filter((c) => !finger(c.target.node));
    const length = r3(clipLength(doc, j.animations[0]));
    const stride = locomotion ? r3(rootTravel(rm, clip)) : undefined;
    emit({ id, title, kind: "animation", tags, style: "stylized", pack: "quaternius-ual", clip, length, loop, ...(stride ? { stride } : {}) }, writeGlb(compact(doc)), `clips/${id}.glb`);
  }
}

// ---------------------------------------------------------------- Poly Haven
function buildPolyHaven() {
  const PH = join(SRC, "polyhaven");
  const info = (id) => JSON.parse(readFileSync(join(PH, `${id}.info.json`), "utf8"));
  const HDRI = [
    ["kloofendal_48d_partly_cloudy_puresky", "sky-day", "Day sky, scattered clouds", ["sky", "day", "clouds", "hdri"]],
    ["belfast_sunset_puresky", "sky-sunset", "Sunset sky", ["sky", "sunset", "golden hour", "hdri"]],
    ["qwantani_dusk_2_puresky", "sky-dusk", "Dusk sky", ["sky", "dusk", "evening", "hdri"]],
    ["rogland_clear_night", "sky-night", "Clear night sky", ["sky", "night", "stars", "hdri"]],
  ];
  for (const [src, id, title, tags] of HDRI) {
    const i = info(src);
    emit({ id, title, kind: "hdri", tags, style: "photo", pack: "polyhaven", author: Object.keys(i.authors ?? {}).join(", "), source: `https://polyhaven.com/a/${src}` }, readFileSync(join(PH, `${src}_1k.hdr`)), `skies/${id}.hdr`);
  }
  const TEX = [
    ["aerial_grass_rock", "tex-grass", "Grass and rock", ["grass", "ground", "terrain", "texture"]],
    ["cobblestone_floor_01", "tex-cobblestone", "Cobblestones", ["cobblestone", "street", "road", "texture"]],
    ["brown_mud_02", "tex-dirt", "Dirt path", ["dirt", "mud", "path", "ground", "texture"]],
    ["rocky_terrain_02", "tex-rock", "Rocky ground", ["rock", "cliff", "terrain", "texture"]],
    ["forrest_ground_01", "tex-forest-floor", "Forest floor", ["forest", "leaves", "ground", "texture"]],
    ["snow_02", "tex-snow", "Snow", ["snow", "winter", "ground", "texture"]],
  ];
  for (const [src, id, title, tags] of TEX) {
    const i = info(src);
    emit({ id, title, kind: "texture", tags, style: "photo", pack: "polyhaven", author: Object.keys(i.authors ?? {}).join(", "), source: `https://polyhaven.com/a/${src}`, tile: 4 }, readFileSync(join(PH, `${src}_diff_1k.jpg`)), `textures/${id}.jpg`);
  }
}

buildTown();
if (!only) { buildNature(); buildCharacters(); buildClips(); buildPolyHaven(); }

// ---------------------------------------------------------------- catalog
const total = entries.reduce((s, e) => s + e.bytes, 0);
console.log(`${entries.length} assets, ${(total / 1048576).toFixed(2)} MB`);
for (const e of entries) console.log(`${e.file.padEnd(36)} ${(e.bytes / 1024).toFixed(0).padStart(6)} KB  ${e.bounds ? e.bounds.join(" × ") : ""}`);
if (only) process.exit(0);
const thumbs = existsSync(join(OUT, "thumbs.json")) ? JSON.parse(readFileSync(join(OUT, "thumbs.json"), "utf8")) : { cell: 96, cols: 12, ids: [] };
const manifest = { format: "dionysus.assets/1", title: "Dionysus built-in CC0 set", packs: PACKS, thumbs: { file: "thumbs.jpg", cell: thumbs.cell, cols: thumbs.cols }, assets: entries.map((e) => ({ ...e, thumb: thumbs.ids.indexOf(e.id) })) };
writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
const credits = ["# Built-in 3D assets — credits", "", "Every file here is CC0 1.0 (public domain dedication, https://creativecommons.org/publicdomain/zero/1.0/); credit is given as thanks, not as a requirement.", "", ...Object.entries(PACKS).map(([k, p]) => `- **${p.title}** by ${p.author} (${p.source}): ${entries.filter((e) => e.pack === k).map((e) => e.file).join(", ")}`), "", "Poly Haven authors: " + entries.filter((e) => e.pack === "polyhaven").map((e) => `${e.title} — ${e.author} (${e.source})`).join("; ") + ".", "", "Houses are assembled from the Fantasy Town Kit's pieces; Nature Kit materials are made non-metallic and their teal foliage warmed to green; characters combine the Universal Base Characters' bodies and hair with smaller textures; clips are cut from the Universal Animation Library (one clip each, skeleton only). Built by scripts/scene-assets/build.mjs.", ""];
writeFileSync(join(OUT, "CREDITS.md"), credits.join("\n"));
// The catalog the app reads (domain code; no fetch needed to search or to check proportions).
const ts = `/**
 * Scene Phase 6 (#361): the built-in CC0 asset set's catalog — GENERATED by scripts/scene-assets/build.mjs from
 * public/assets/scene/manifest.json. Do not edit by hand. Files are served from /assets/scene/<file>.
 */
import type { BuiltinAssetPack, BuiltinSceneAsset } from "./sceneAssets";

export const BUILTIN_ASSET_PACKS: Record<string, BuiltinAssetPack> = ${JSON.stringify(PACKS, null, 1)};

export const BUILTIN_THUMBS = ${JSON.stringify(manifest.thumbs)};

export const BUILTIN_SCENE_ASSETS: BuiltinSceneAsset[] = [
${manifest.assets.map((e) => " " + JSON.stringify(e)).join(",\n")},
];
`;
writeFileSync("src/v2/domain/sceneAssetCatalog.ts", ts);
console.log("wrote manifest.json, CREDITS.md and src/v2/domain/sceneAssetCatalog.ts");
void statSync; void copyFileSync;
