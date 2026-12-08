/**
 * P109 (scene gaps): a minimal humanoid model made in code, for tests that need a real VRM or rigged GLB without
 * downloading one. Made by Dionysus for its tests; CC0-1.0 (public domain), like the built-in starter pack.
 *
 * A blocky figure about 1.6 m tall in T-pose: a skinned body (each box bound rigidly to one bone) and a head mesh
 * with eyes and a mouth that has two morph targets, "blink" (the eyes close) and "aa" (the mouth opens).
 *
 * - "vrm1": VRM 1.0 (VRMC_vrm): humanoid bones, meta with a CC0 licence, expressions blink and aa; faces +z.
 * - "vrm0": VRM 0.x (the VRM extension, as VRoid Studio 0.x exports it): humanoid, meta (licenseName CC0) and the blend
 *   shape groups Blink and A; faces -z, as VRM 0.x does (the page turns it with VRMUtils.rotateVRM0).
 * - "glb": a plain glTF with Mixamo bone names ("mixamorig:Hips" …) and the morph targets by name; faces +z.
 *
 * Pure and deterministic: the same bytes every time.
 */

export type HumanoidFlavour = "vrm1" | "vrm0" | "glb";

type V3 = [number, number, number];
interface Bone { name: string; vrm: string; parent?: string; at: V3 }

/** The skeleton in metres (facing +z, the figure's left is +x), world positions in T-pose. */
const BONES: Bone[] = [
  { name: "Hips", vrm: "hips", at: [0, 0.92, 0] },
  { name: "Spine", vrm: "spine", parent: "hips", at: [0, 1.02, 0] },
  { name: "Spine2", vrm: "chest", parent: "spine", at: [0, 1.18, 0] },
  { name: "Neck", vrm: "neck", parent: "chest", at: [0, 1.4, 0] },
  { name: "Head", vrm: "head", parent: "neck", at: [0, 1.48, 0] },
  ...(["left", "right"] as const).flatMap((side): Bone[] => {
    const s = side === "left" ? 1 : -1, S = side === "left" ? "Left" : "Right";
    return [
      { name: `${S}Shoulder`, vrm: `${side}Shoulder`, parent: "chest", at: [0.06 * s, 1.36, 0] },
      { name: `${S}Arm`, vrm: `${side}UpperArm`, parent: `${side}Shoulder`, at: [0.18 * s, 1.36, 0] },
      { name: `${S}ForeArm`, vrm: `${side}LowerArm`, parent: `${side}UpperArm`, at: [0.44 * s, 1.36, 0] },
      { name: `${S}Hand`, vrm: `${side}Hand`, parent: `${side}LowerArm`, at: [0.68 * s, 1.36, 0] },
      { name: `${S}UpLeg`, vrm: `${side}UpperLeg`, parent: "hips", at: [0.09 * s, 0.88, 0] },
      { name: `${S}Leg`, vrm: `${side}LowerLeg`, parent: `${side}UpperLeg`, at: [0.09 * s, 0.48, 0] },
      { name: `${S}Foot`, vrm: `${side}Foot`, parent: `${side}LowerLeg`, at: [0.09 * s, 0.08, 0] },
      { name: `${S}ToeBase`, vrm: `${side}Toes`, parent: `${side}Foot`, at: [0.09 * s, 0.02, 0.12] },
    ];
  }),
];

/** Boxes of the body: [bone, centre, size, material]. */
const SKIN = 0, CLOTH = 1, PANTS = 2, DARK = 3;
const MATERIALS: [string, [number, number, number, number]][] = [
  ["skin", [0.93, 0.76, 0.64, 1]], ["cloth", [0.2, 0.45, 0.8, 1]], ["pants", [0.22, 0.22, 0.28, 1]], ["dark", [0.08, 0.06, 0.06, 1]],
];
const BODY: [string, V3, V3, number][] = [
  ["hips", [0, 0.93, 0], [0.3, 0.14, 0.18], PANTS],
  ["spine", [0, 1.1, 0], [0.3, 0.16, 0.17], CLOTH],
  ["chest", [0, 1.28, 0], [0.34, 0.2, 0.19], CLOTH],
  ["neck", [0, 1.44, 0], [0.08, 0.08, 0.08], SKIN],
  ...(["left", "right"] as const).flatMap((side): [string, V3, V3, number][] => {
    const s = side === "left" ? 1 : -1;
    return [
      [`${side}UpperArm`, [0.31 * s, 1.36, 0], [0.26, 0.09, 0.09], CLOTH],
      [`${side}LowerArm`, [0.56 * s, 1.36, 0], [0.24, 0.075, 0.075], SKIN],
      [`${side}Hand`, [0.73 * s, 1.36, 0], [0.1, 0.035, 0.08], SKIN],
      [`${side}UpperLeg`, [0.09 * s, 0.68, 0], [0.12, 0.4, 0.13], PANTS],
      [`${side}LowerLeg`, [0.09 * s, 0.28, 0], [0.1, 0.4, 0.1], PANTS],
      [`${side}Foot`, [0.09 * s, 0.04, 0.04], [0.1, 0.08, 0.2], DARK],
    ];
  }),
];

interface Prim { pos: number[]; nrm: number[]; jnt: number[]; idx: number[]; morphs: number[][] }
const prim = (morphs = 0): Prim => ({ pos: [], nrm: [], jnt: [], idx: [], morphs: Array.from({ length: morphs }, () => []) });

/** An axis-aligned box bound to one joint; `move(v, k)` gives each morph target's offset for a corner. */
function box(p: Prim, joint: number, c: V3, sz: V3, move?: (corner: V3, k: number) => V3) {
  const faces: [V3, V3, V3][] = [ // normal, u axis, v axis
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  for (const [n, u, v] of faces) {
    const base = p.pos.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const q: V3 = [0, 1, 2].map((i) => c[i] + (n[i] + u[i] * a + v[i] * b) * sz[i] / 2) as V3;
      p.pos.push(...q); p.nrm.push(...n); p.jnt.push(joint, 0, 0, 0);
      p.morphs.forEach((m, k) => m.push(...(move ? move(q, k) : [0, 0, 0])));
    }
    p.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/** The model as GLB bytes. */
export function humanoidModel(flavour: HumanoidFlavour = "vrm1"): Uint8Array {
  // VRM 0.x faces -z: the same figure turned half way round (x and z negated), its left still its left.
  const turn = flavour === "vrm0" ? (v: V3): V3 => [-v[0], v[1], -v[2]] : (v: V3): V3 => v;
  const byVrm = new Map(BONES.map((b, i) => [b.vrm, { ...b, i, at: turn(b.at) }]));
  const nodeName = (b: Bone) => (flavour === "glb" ? `mixamorig:${b.name}` : `J_Bip_${b.vrm}`);

  // Nodes: 0 root, 1.. bones (in BONES order), then the body and head mesh nodes.
  const boneNode = (vrm: string) => 1 + byVrm.get(vrm)!.i;
  const nodes: Record<string, unknown>[] = [{ name: "Root", children: [] as number[] }];
  for (const b of BONES) {
    const w = byVrm.get(b.vrm)!.at, par = b.parent ? byVrm.get(b.parent)!.at : ([0, 0, 0] as V3);
    nodes.push({ name: nodeName(b), translation: [w[0] - par[0], w[1] - par[1], w[2] - par[2]], children: [] as number[] });
  }
  for (const b of BONES) (b.parent ? (nodes[boneNode(b.parent)].children as number[]) : (nodes[0].children as number[])).push(boneNode(b.vrm));
  const BODY_NODE = nodes.length, HEAD_NODE = nodes.length + 1;
  nodes.push({ name: "Body", mesh: 0, skin: 0 }, { name: "Face", mesh: 1, skin: 0 });
  (nodes[0].children as number[]).push(BODY_NODE, HEAD_NODE);

  // Geometry (joint indices are indices into skin.joints = the bones in BONES order).
  const joint = (vrm: string) => byVrm.get(vrm)!.i;
  const body = MATERIALS.map(() => prim());
  for (const [bone, c, sz, m] of BODY) box(body[m], joint(bone), turn(c), turn(sz).map(Math.abs) as V3);
  const head = [prim(2), prim(2)]; // skin, dark
  const H = joint("head");
  box(head[0], H, turn([0, 1.6, 0]), [0.22, 0.24, 0.22]);
  const eyeY = 1.63, mouthY = 1.53;
  for (const x of [0.05, -0.05]) {
    // blink: the eye's top comes down to its bottom.
    box(head[1], H, turn([x, eyeY, 0.112]), [0.035, 0.04, 0.008], (q, k) => (k === 0 && q[1] > eyeY ? [0, -0.04, 0] : [0, 0, 0]));
  }
  // aa: the mouth's bottom drops.
  box(head[1], H, turn([0, mouthY, 0.112]), [0.08, 0.012, 0.008], (q, k) => (k === 1 && q[1] < mouthY ? [0, -0.04, 0] : [0, 0, 0]));

  // Binary chunk.
  const chunks: Uint8Array[] = [];
  let len = 0;
  const views: Record<string, unknown>[] = [], accessors: Record<string, unknown>[] = [];
  const view = (bytes: Uint8Array, target?: number) => {
    const pad = (4 - (len % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); len += pad; }
    views.push({ buffer: 0, byteOffset: len, byteLength: bytes.length, ...(target ? { target } : {}) });
    chunks.push(bytes); len += bytes.length;
    return views.length - 1;
  };
  const f32 = (a: number[], type: string, target?: number, minmax = false) => {
    const n = { VEC3: 3, VEC4: 4, MAT4: 16 }[type]!;
    const acc: Record<string, unknown> = { bufferView: view(new Uint8Array(new Float32Array(a).buffer), target), componentType: 5126, count: a.length / n, type };
    if (minmax) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < a.length; i++) { const f = Math.fround(a[i]); min[i % 3] = Math.min(min[i % 3], f); max[i % 3] = Math.max(max[i % 3], f); }
      Object.assign(acc, { min, max });
    }
    accessors.push(acc); return accessors.length - 1;
  };
  const primitive = (p: Prim, material: number) => {
    const out: Record<string, unknown> = {
      attributes: {
        POSITION: f32(p.pos, "VEC3", 34962, true), NORMAL: f32(p.nrm, "VEC3", 34962),
        JOINTS_0: (accessors.push({ bufferView: view(new Uint8Array(p.jnt), 34962), componentType: 5121, count: p.jnt.length / 4, type: "VEC4" }), accessors.length - 1),
        WEIGHTS_0: f32(p.jnt.map((_, i) => (i % 4 === 0 ? 1 : 0)), "VEC4", 34962),
      },
      indices: (accessors.push({ bufferView: view(new Uint8Array(new Uint16Array(p.idx).buffer), 34963), componentType: 5123, count: p.idx.length, type: "SCALAR" }), accessors.length - 1),
      material,
    };
    if (p.morphs.length) out.targets = p.morphs.map((m) => ({ POSITION: f32(m, "VEC3", 34962, true) }));
    return out;
  };
  const meshes = [
    { name: "Body", primitives: body.map((p, m) => primitive(p, m)).filter((_, m) => body[m].idx.length) },
    { name: "Face", primitives: [primitive(head[0], SKIN), primitive(head[1], DARK)], weights: [0, 0], extras: { targetNames: ["blink", "aa"] } },
  ];
  // Inverse bind matrices: the bones are only translated (T-pose), so each is a translation by minus its position.
  const ibm: number[] = [];
  for (const b of BONES) { const w = byVrm.get(b.vrm)!.at; ibm.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -w[0], -w[1], -w[2], 1); }
  const skins = [{ name: "Armature", joints: BONES.map((b) => boneNode(b.vrm)), skeleton: boneNode("hips"), inverseBindMatrices: f32(ibm, "MAT4") }];

  const json: Record<string, unknown> = {
    asset: { version: "2.0", generator: "Dionysus test humanoid (CC0-1.0)" },
    scene: 0, scenes: [{ name: "Scene", nodes: [0] }], nodes, meshes, skins, accessors, bufferViews: views,
    buffers: [{ byteLength: 0 }],
    materials: MATERIALS.map(([name, c]) => ({ name, pbrMetallicRoughness: { baseColorFactor: c, metallicFactor: 0, roughnessFactor: 0.8 } })),
  };
  const human = BONES;
  if (flavour === "vrm1") {
    json.extensionsUsed = ["VRMC_vrm"];
    json.extensions = {
      VRMC_vrm: {
        specVersion: "1.0",
        meta: {
          name: "Dionysus test humanoid", version: "1", authors: ["Dionysus"], licenseUrl: "https://vrm.dev/licenses/1.0/",
          otherLicenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", avatarPermission: "everyone", commercialUsage: "corporation",
          creditNotation: "unnecessary", allowRedistribution: true, modification: "allowModificationRedistribution",
          allowExcessivelyViolentUsage: false, allowExcessivelySexualUsage: false, allowPoliticalOrReligiousUsage: false, allowAntisocialOrHateUsage: false,
        },
        humanoid: { humanBones: Object.fromEntries(human.map((b) => [b.vrm, { node: boneNode(b.vrm) }])) },
        expressions: { preset: {
          blink: { morphTargetBinds: [{ node: HEAD_NODE, index: 0, weight: 1 }], isBinary: false },
          aa: { morphTargetBinds: [{ node: HEAD_NODE, index: 1, weight: 1 }], isBinary: false },
        } },
      },
    };
  } else if (flavour === "vrm0") {
    json.extensionsUsed = ["VRM"];
    json.extensions = {
      VRM: {
        exporterVersion: "Dionysus test humanoid", specVersion: "0.0",
        meta: {
          title: "Dionysus test humanoid", version: "1", author: "Dionysus", allowedUserName: "Everyone", violentUssageName: "Disallow",
          sexualUssageName: "Disallow", commercialUssageName: "Allow", licenseName: "CC0", otherLicenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
        },
        humanoid: { humanBones: human.map((b) => ({ bone: b.vrm, node: boneNode(b.vrm), useDefaultValues: true })) },
        blendShapeMaster: { blendShapeGroups: [
          { name: "Blink", presetName: "blink", binds: [{ mesh: 1, index: 0, weight: 100 }], materialValues: [], isBinary: false },
          { name: "A", presetName: "a", binds: [{ mesh: 1, index: 1, weight: 100 }], materialValues: [], isBinary: false },
        ] },
        secondaryAnimation: { boneGroups: [], colliderGroups: [] },
        materialProperties: [],
      },
    };
  }

  const bin = new Uint8Array(len + ((4 - (len % 4)) % 4));
  let o = 0;
  for (const c of chunks) { bin.set(c, o); o += c.length; }
  (json.buffers as { byteLength: number }[])[0].byteLength = bin.length;
  let text = JSON.stringify(json);
  while (text.length % 4) text += " ";
  const jsonBytes = new TextEncoder().encode(text);
  const out = new Uint8Array(12 + 8 + jsonBytes.length + 8 + bin.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jsonBytes.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jsonBytes, 20);
  const b0 = 20 + jsonBytes.length;
  dv.setUint32(b0, bin.length, true); dv.setUint32(b0 + 4, 0x004e4942, true); out.set(bin, b0 + 8);
  return out;
}

/** The model as a data: URL (base64), for a scene's embedded files. */
export function humanoidModelDataUrl(flavour: HumanoidFlavour = "vrm1"): string {
  const b = humanoidModel(flavour);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return `data:model/gltf-binary;base64,${btoa(s)}`;
}
