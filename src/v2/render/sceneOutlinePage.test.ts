/** Scene outlines: the page's `outlineNormals` run on real geometries (the shader part is checked in a browser). */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { SCENE_OUTLINE_JS } from "./sceneOutlinePage";

/* eslint-disable @typescript-eslint/no-explicit-any */
const page = new Function("THREE", "isObj", `${SCENE_OUTLINE_JS}; return { outlineNormals, outlineMaterial, addOutline, outlineParts, outlineSig, syncOutlines };`)(THREE, (v: unknown) => !!v && typeof v === "object") as Record<string, any>;
const vec = (a: any, i: number) => new THREE.Vector3().fromBufferAttribute(a, i);
const outline = (g: any, i: number) => vec(g.attributes.outlineNormal, i);
const geometry = (tris: number[][][]) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(tris.flat(2), 3)); g.computeVertexNormals(); return g; };
/** The smallest dot of an outline direction with the normal of a face it belongs to. */
const worst = (g: any) => {
  let min = 1;
  const idx = g.index ? Array.from(g.index.array as number[]) : [...Array(g.attributes.position.count).keys()];
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => vec(g.attributes.position, idx[t + k]));
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for (let k = 0; k < 3; k++) min = Math.min(min, n.dot(outline(g, idx[t + k]).normalize()));
  }
  return min;
};

describe("outlineNormals", () => {
  it("a box's split corner vertices share one mitred direction (each face moves out by the full width)", () => {
    const g = new THREE.BoxGeometry(2, 1, 4);
    page.outlineNormals([g]);
    for (let i = 0; i < 24; i++) {
      const p = vec(g.attributes.position, i), o = outline(g, i);
      expect([o.x, o.y, o.z].map((x) => Math.round(x * 100) / 100)).toEqual([Math.sign(p.x), Math.sign(p.y), Math.sign(p.z)]);
    }
  });

  it("smooth surfaces keep their own normals", () => {
    const g = new THREE.SphereGeometry(1, 16, 8);
    page.outlineNormals([g]);
    for (let i = 0; i < g.attributes.position.count; i++) if (outline(g, i).length() > 0) expect(outline(g, i).distanceTo(vec(g.attributes.normal, i))).toBeLessThan(1e-3);
  });

  it("a tent of two coincident layers: the layers stay apart, and each one's ridge stays joined", () => {
    const L = [-1, 0, 0], R = [1, 0, 0], T = [0, 1, 0], z = (p: number[], d: number) => [p[0], p[1], d];
    const quad = (a: number[], b: number[]) => [[z(a, 0), z(a, 2), z(b, 2)], [z(a, 0), z(b, 2), z(b, 0)]];
    const outer = [...quad(L, T), ...quad(T, R)], inner = outer.map(([a, b, c]) => [a, c, b]);
    const g = geometry([...outer, ...inner]);
    page.outlineNormals([g]);
    expect(worst(g)).toBeGreaterThan(0.15); // never through its own cloth: no side turns black
    const ridge = [...Array(g.attributes.position.count).keys()].filter((i) => g.attributes.position.getY(i) === 1);
    const up = ridge.filter((i) => vec(g.attributes.normal, i).y > 0), down = ridge.filter((i) => vec(g.attributes.normal, i).y < 0);
    expect(up.length).toBe(down.length);
    for (const i of up) expect(outline(g, i).normalize().y).toBeCloseTo(1, 5);
    for (const i of down) expect(outline(g, i).normalize().y).toBeCloseTo(-1, 5);
  });

  it("parts split by material join; a reshaped or replaced script geometry is worked out again", () => {
    const top = geometry([[[0, 0, 0], [0, 0, 1], [1, 0, 0]]]), side = geometry([[[0, 0, 0], [1, 0, 0], [0, -1, 0]]]);
    const group = new THREE.Group(), a = new THREE.Mesh(top), b = new THREE.Mesh(side);
    group.add(a, b);
    const parts = page.outlineParts([a, b]).map((p: any) => ({ meshes: p, sig: page.outlineSig(p) }));
    expect(parts.length).toBe(1);
    expect(outline(top, 0).distanceTo(outline(side, 0))).toBeLessThan(1e-6);
    page.addOutline(a, { width: 0.02 });
    const before = outline(top, 1).clone();
    top.attributes.position.setXYZ(1, 0, 1, 1); top.attributes.position.needsUpdate = true; top.computeVertexNormals();
    page.syncOutlines(parts);
    expect(outline(top, 1).distanceTo(before)).toBeGreaterThan(0.01);
    a.geometry = new THREE.BoxGeometry();
    page.syncOutlines(parts);
    expect(a.children[0].geometry).toBe(a.geometry);
    expect(a.geometry.attributes.outlineNormal).toBeDefined();
  });
});

describe("addOutline", () => {
  it("shares the skeleton, morph influences and instances of its mesh", () => {
    const bone = new THREE.Bone(), sm = new THREE.SkinnedMesh(new THREE.BoxGeometry()); sm.add(bone); sm.bind(new THREE.Skeleton([bone]));
    page.addOutline(sm, true);
    const skinned = sm.children.find((c: any) => c.userData.outline);
    expect(skinned.isSkinnedMesh && skinned.skeleton === sm.skeleton).toBe(true);
    const mm = new THREE.Mesh(new THREE.BoxGeometry()); mm.morphTargetInfluences = [0.5];
    page.addOutline(mm, true);
    expect(mm.children[0].morphTargetInfluences).toBe(mm.morphTargetInfluences);
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(), undefined, 3);
    page.addOutline(im, true);
    expect(im.children[0].instanceMatrix).toBe(im.instanceMatrix);
    im.count = 2;
    expect(im.children[0].count).toBe(2);
  });

  it("pushes after the projection chunk (morphs, skin, instances and sway applied) and caps the width on screen", () => {
    const m = page.outlineMaterial({ width: 0.03 }), sh = { vertexShader: "#include <project_vertex>" };
    m.onBeforeCompile(sh);
    expect(sh.vertexShader.indexOf("#include <project_vertex>")).toBeLessThan(sh.vertexShader.indexOf("mvPosition.xyz +="));
    expect(sh.vertexShader).toContain("min(0.03000, olMax)");
  });
});
