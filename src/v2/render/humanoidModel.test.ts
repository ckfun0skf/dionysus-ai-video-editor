/** P109: the code-made humanoid (VRM 1.0, VRM 0.x, Mixamo-named GLB) loads through the same loaders the scene page uses. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm";

/** Only what the checks read ("three" is untyped here; see vite-env.d.ts). */
interface Node3 { name: string; isBone?: boolean; morphTargetInfluences?: number[]; morphTargetDictionary?: Record<string, number>; traverse(f: (o: Node3) => void): void }
interface GLTF { scene: Node3; userData: { vrm?: VRM } }
type Parser = ConstructorParameters<typeof VRMLoaderPlugin>[0];
import { autoRig, REQUIRED_BONES } from "../domain/sceneCharacter";
import { humanoidModel, humanoidModelDataUrl } from "../domain/__fixtures__/humanoidModel";

const load = (bytes: Uint8Array) => new Promise<GLTF>((ok, no) => {
  const l = new GLTFLoader();
  l.register((p: Parser) => new VRMLoaderPlugin(p));
  l.parse(bytes.slice().buffer, "", ok, no);
});

describe("P109 code-made humanoid", () => {
  it("is the same bytes every time and stays small", () => {
    expect(humanoidModel("vrm1")).toEqual(humanoidModel("vrm1"));
    expect(humanoidModel("vrm0").length).toBeLessThan(64 * 1024);
    expect(humanoidModelDataUrl("glb")).toMatch(/^data:model\/gltf-binary;base64,Z2xURg/);
  });

  for (const flavour of ["vrm1", "vrm0"] as const) {
    it(`${flavour}: three-vrm finds every required humanoid bone, the expressions and a CC0 meta`, async () => {
      const g = await load(humanoidModel(flavour));
      const vrm = g.userData.vrm!;
      expect(vrm).toBeTruthy();
      expect(vrm.meta.metaVersion).toBe(flavour === "vrm1" ? "1" : "0");
      if (vrm.meta.metaVersion === "0") expect(vrm.meta.licenseName).toBe("CC0");
      for (const b of REQUIRED_BONES) expect(vrm.humanoid.getNormalizedBoneNode(b), b).toBeTruthy();
      expect(vrm.expressionManager?.getExpression("blink")).toBeTruthy();
      expect(vrm.expressionManager?.getExpression("aa")).toBeTruthy();
      if (flavour === "vrm0") VRMUtils.rotateVRM0(vrm);
      // Turned like VRM 1.0: its left hand is at +x and its toes point at +z.
      vrm.scene.updateMatrixWorld(true);
      const hand = vrm.humanoid.getRawBoneNode("leftHand")!.getWorldPosition(new THREE.Vector3());
      const toes = vrm.humanoid.getRawBoneNode("leftToes")!.getWorldPosition(new THREE.Vector3());
      const foot = vrm.humanoid.getRawBoneNode("leftFoot")!.getWorldPosition(new THREE.Vector3());
      expect(hand.x).toBeGreaterThan(0.5);
      expect(toes.z - foot.z).toBeGreaterThan(0.05);
      // An expression moves the face's morph targets.
      vrm.expressionManager!.setValue("aa", 1);
      vrm.update(0);
      const face = vrm.scene.getObjectByName("Face") as unknown as Node3;
      const weights: number[] = [];
      face.traverse((m) => { if (m.morphTargetInfluences) weights.push(m.morphTargetInfluences[1]); });
      expect(Math.max(...weights)).toBeCloseTo(1);
    });
  }

  it("glb: the scene's auto rig maps every required bone from the Mixamo names", async () => {
    const g = await load(humanoidModel("glb"));
    expect(g.userData.vrm).toBeUndefined();
    const names: string[] = [];
    g.scene.traverse((o) => { if (o.isBone) names.push(o.name); });
    expect(autoRig(names).missing).toEqual([]);
    let morphs: Record<string, number> | undefined;
    g.scene.traverse((m) => { if (m.morphTargetDictionary) morphs = m.morphTargetDictionary; });
    expect(morphs).toEqual({ blink: 0, aa: 1 });
  });
});
