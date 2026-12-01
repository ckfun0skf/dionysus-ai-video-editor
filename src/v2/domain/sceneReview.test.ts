/**
 * Scene Phase 8 (#363): the text-first review — framing, cuts, pacing and contrast in words.
 */
import { describe, expect, it } from "vitest";
import type { SceneDoc } from "./scene";
import { contrastVerdict, cutChecks, eventSpan, framingChecks, idleStretches, reviewShotText } from "./sceneReview";
import { lumaStats } from "./sceneStage";

const man = (id: string, x: number, z = 0, yaw = 0) => ({ id, position: [x, 0, z] as [number, number, number], rotation: [0, yaw, 0] as [number, number, number], character: { body: { height: 1.7 } } });
const base = (extra: Partial<SceneDoc> = {}): SceneDoc => ({ format: "dionysus.scene/1", durationSec: 6, world: { camera: { position: [0, 1.6, 8], lookAt: [0, 1, 0], fov: 40 } }, objects: [man("ana", 0)], events: [], ...extra });

describe("framing", () => {
  it("a subject too small for the shot it asks for", () => {
    const d = base({ objects: [man("ana", 0, -30)], events: [{ at: 0, obj: "camera", call: "frame", args: { subject: "ana", shot: "closeup" } }, { at: 0.1, obj: "camera", call: "position", args: { value: [0, 1.6, 8] } }, { at: 0.1, obj: "camera", call: "lookAt", args: { target: [0, 1, -30] } }] });
    const c = framingChecks(d, [1]);
    expect(c.map((x) => x.kind)).toContain("small-subject");
    expect(c.find((x) => x.kind === "small-subject")!.fix).toContain("extreme-closeup");
  });
  it("feet cut off in a full shot", () => {
    const d = base({ events: [{ at: 0, obj: "camera", call: "frame", args: { subject: "ana", shot: "full" } }, { at: 0.1, obj: "camera", call: "position", args: { value: [0, 1.4, 2.4] } }, { at: 0.1, obj: "camera", call: "lookAt", args: { target: [0, 1.5, 0] } }] });
    expect(framingChecks(d, [1]).map((x) => x.kind)).toContain("limbs-cut");
  });
  it("a well-framed full shot is clean", () => {
    const d = base({ events: [{ at: 0, obj: "camera", call: "frame", args: { subject: "ana", shot: "full" } }] });
    expect(framingChecks(d, [1]).filter((x) => x.level === "warning")).toEqual([]);
  });
});

describe("cuts", () => {
  it("screen direction flips when the second camera is across the line", () => {
    // Ana walks along +x; camera A in front (z +), camera B behind (z −).
    const d = base({ durationSec: 6, objects: [man("ana", -3, 0, 90)], world: { camera: { position: [0, 1.6, 8], lookAt: [0, 1, 0], fov: 40 }, cameras: [{ id: "b", position: [0, 1.6, -8], lookAt: [0, 1, 0], fov: 40 }] } as SceneDoc["world"],
      shots: [{ at: 0, camera: "camera" }, { at: 2, camera: "b" }], events: [{ at: 0, obj: "ana", call: "walkTo", args: { path: [[3, 0, 0]] } }] });
    const c = cutChecks(d);
    expect(c.map((x) => x.kind)).toContain("screen-direction");
    // Same side: no flip.
    const same = { ...d, world: { ...d.world, cameras: [{ id: "b", position: [2, 1.6, 6], lookAt: [0, 1, 0], fov: 40 }] } } as SceneDoc;
    expect(cutChecks(same).map((x) => x.kind)).not.toContain("screen-direction");
  });
  it("two characters swap sides at a cut across their line", () => {
    const d = base({ objects: [man("ana", -1), man("ben", 1)], world: { camera: { position: [0, 1.6, 8], lookAt: [0, 1, 0], fov: 40 }, cameras: [{ id: "b", position: [0, 1.6, -8], lookAt: [0, 1, 0], fov: 40 }] } as SceneDoc["world"],
      shots: [{ at: 0, camera: "camera" }, { at: 3, camera: "b" }] });
    expect(cutChecks(d).map((x) => x.kind)).toContain("line-cross");
  });
});

describe("pacing and light", () => {
  it("long stretches with nothing happening (a walk lasts as long as it walks)", () => {
    const d = base({ durationSec: 12, events: [{ at: 0.5, obj: "ana", call: "walkTo", args: { path: [[2.6, 0, 0]] } }] });
    expect(eventSpan(d, d.events![0])).toBeGreaterThan(2);
    const idle = idleStretches(d);
    expect(idle).toHaveLength(1);
    expect(idle[0].to).toBe(12);
    expect(reviewShotText(d).map((c) => c.kind)).toContain("idle");
  });
  it("flat frames from the histogram's contrast", () => {
    const px = (f: (i: number) => number) => { const a = new Uint8ClampedArray(64 * 4); for (let i = 0; i < 64; i++) { const v = f(i); a.set([v, v, v, 255], i * 4); } return a; };
    const flat = lumaStats(px(() => 110), 1), rich = lumaStats(px((i) => (i % 2 ? 30 : 200)), 1);
    expect(flat.contrast).toBe(0);
    expect(contrastVerdict(flat, 1)?.kind).toBe("flat");
    expect(contrastVerdict(rich, 1)).toBeUndefined();
    expect(contrastVerdict({ mean: 10, contrast: 2 }, 1)).toBeUndefined(); // dark is lumaVerdict's
  });
});
