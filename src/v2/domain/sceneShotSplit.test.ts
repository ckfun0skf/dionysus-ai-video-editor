/** P105: a 3D scene clip split into one timeline clip per shot; saves reach every piece. */
import { describe, expect, it } from "vitest";
import { createProject, findPlacement, sourceAt, type MediaRef, type Placement, type Project } from "./model";
import { mainTrack } from "./ops";
import { secondsToTicks as s } from "./time";
import * as cv from "./clipVersion";
import type { SceneDoc } from "./scene";
import { cantSplitShots, resplitSceneGroup, sceneGroupSpan, sceneShotGroup, sceneShotLabel, sceneShotRanges, splitSceneClipIntoShots } from "./sceneShotSplit";

const CAMS = { world: { cameras: [{ id: "wide", position: [0, 2, 8], lookAt: [0, 1, 0] }, { id: "close", position: [0, 1.6, 2], lookAt: [0, 1.5, 0] }] } };
const doc = (shots: unknown[]): SceneDoc => ({ format: "dionysus.scene/1", objects: [], ...CAMS, shots } as unknown as SceneDoc);
const media = (k: string): MediaRef => ({ blobKey: k, mime: "application/vnd.dionysus.scene+json" });
const root = (p: Project) => p.compositions[p.rootCompositionId];
const pl = (p: Project, id: string) => findPlacement(root(p), id)!.placement;

function withScene(durSec = 10, extra: Partial<Placement> = {}): Project {
  const p = createProject("t");
  const c = root(p), main = mainTrack(c)!;
  const clip: Placement = { id: "A", startTicks: s(2), durationTicks: s(durSec), sourceInTicks: 0, source: { kind: "assetVersion", assetId: "sc", versionId: "v1" }, clipType: "scene", ...extra };
  return {
    ...p,
    assets: { ...p.assets, sc: { id: "sc", kind: "scene", name: "Scene", selectedVersionId: "v1", versions: [{ id: "v1", createdAt: "", media: media("k1"), provenance: { source: "import", inputs: [] } }] } },
    compositions: { ...p.compositions, [c.id]: { ...c, tracks: c.tracks.map((t) => (t.id === main.id ? { ...t, placements: [clip] } : t)) } },
  } as Project;
}
const ids = ["B", "C", "D", "E"];

describe("shot ranges", () => {
  it("lists each shot's stretch of the scene clock, the default camera first when the first shot starts later", () => {
    expect(sceneShotRanges(doc([{ at: 0, camera: "wide" }, { at: 4, camera: "close", name: "closeup" }]))).toEqual([
      { index: 0, camera: "wide", from: 0, to: 4 }, { index: 1, camera: "close", name: "closeup", from: 4 },
    ]);
    expect(sceneShotRanges(doc([{ at: 3, camera: "close" }])).map((r) => [r.index, r.camera, r.from, r.to])).toEqual([[-1, "camera", 0, 3], [0, "close", 3, undefined]]);
    // Same time: the later one is seen; unknown cameras are not shots.
    expect(sceneShotRanges(doc([{ at: 0, camera: "wide" }, { at: 0, camera: "close" }, { at: 5, camera: "nope" }])).map((r) => r.camera)).toEqual(["close"]);
    expect(sceneShotRanges(doc([]))).toEqual([]);
    expect(sceneShotLabel({ index: 1, camera: "close", name: "closeup" })).toBe("Shot 2 · closeup · close");
  });
});

describe("split a scene clip into shots", () => {
  const ranges = sceneShotRanges(doc([{ at: 0, camera: "wide" }, { at: 4, camera: "close" }, { at: 7, camera: "wide" }]));
  it("cuts at every shot start: each piece plays its shot's range of the same scene version", () => {
    const r = splitSceneClipIntoShots(withScene(), "A", ranges, { ids, group: "g1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.clips).toEqual(["A", "B", "C"]);
    const [a, b, c] = r.clips.map((id) => pl(r.project, id));
    expect([a, b, c].map((x) => [x.startTicks, x.durationTicks, x.sourceInTicks])).toEqual([[s(2), s(4), 0], [s(6), s(3), s(4)], [s(9), s(3), s(7)]]);
    expect([a, b, c].map((x) => x.source.versionId)).toEqual(["v1", "v1", "v1"]);
    expect([a, b, c].map((x) => x.sceneShot)).toEqual([{ group: "g1", index: 0, camera: "wide" }, { group: "g1", index: 1, camera: "close" }, { group: "g1", index: 2, camera: "wide" }]);
    // The timeline plays the same scene time as before the split.
    expect(sourceAt(b, s(7))).toBe(s(5));
    expect(sceneGroupSpan(r.project, "g1")).toMatchObject({ startTicks: s(2), durationTicks: s(10), sourceInTicks: 0 });
  });
  it("cuts only the shots inside the part of the scene the clip plays, at its speed", () => {
    const r = splitSceneClipIntoShots(withScene(4, { sourceInTicks: s(5), speed: 2 }), "A", ranges, { ids, group: "g" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Plays 5 s → 13 s of the scene at 2×: shots 1 (until 7 s) and 2.
    expect(r.clips.map((id) => [pl(r.project, id).startTicks, pl(r.project, id).durationTicks, pl(r.project, id).sourceInTicks])).toEqual([[s(2), s(1), s(5)], [s(3), s(3), s(7)]]);
  });
  it("refuses what it can't split, with the reason", () => {
    const one = splitSceneClipIntoShots(withScene(3), "A", ranges);
    expect(one).toMatchObject({ ok: false });
    expect(splitSceneClipIntoShots(withScene(), "A", [])).toMatchObject({ ok: false, error: expect.stringContaining("no shots") });
    expect(cantSplitShots({ clipType: "video" } as Placement)).toBeDefined();
    expect(cantSplitShots({ clipType: "scene", reverse: true } as Placement)).toContain("backwards");
  });
});

describe("edits reach every shot clip", () => {
  const ranges = sceneShotRanges(doc([{ at: 0, camera: "wide" }, { at: 4, camera: "close" }]));
  const split = () => { const r = splitSceneClipIntoShots(withScene(), "A", ranges, { ids, group: "g1" }); if (!r.ok) throw new Error(r.error); return r.project; };
  it("a new version moves the whole group; other clips of the asset keep theirs", () => {
    let p = split();
    // An unrelated copy of the scene on another place of the timeline.
    const c = root(p), main = mainTrack(c)!;
    p = { ...p, compositions: { ...p.compositions, [c.id]: { ...c, tracks: c.tracks.map((t) => (t.id === main.id ? { ...t, placements: [...t.placements, { ...pl(p, "A"), id: "X", startTicks: s(30), sceneShot: undefined }] } : t)) } } };
    const r = cv.applyMediaFromClip(p, "B", media("k2"), { mode: "new", versionId: "v2" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(["A", "B"].map((id) => cv.resolvedVersionId(r.project, pl(r.project, id)).versionId)).toEqual(["v2", "v2"]);
    expect(cv.resolvedVersionId(r.project, pl(r.project, "X")).versionId).toBe("v1");
    expect(pl(r.project, "A")).toMatchObject({ startTicks: s(2), durationTicks: s(4), sourceInTicks: 0 });
    expect(pl(r.project, "B")).toMatchObject({ startTicks: s(6), durationTicks: s(6), sourceInTicks: s(4) });
  });
  it("replace updates the version every piece shows", () => {
    const r = cv.applyMediaFromClip(split(), "A", media("k2"), { mode: "replace" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.assets.sc.versions).toHaveLength(1);
    expect(r.project.assets.sc.versions[0].media.blobKey).toBe("k2");
    expect(["A", "B"].map((id) => pl(r.project, id).source.versionId)).toEqual(["v1", "v1"]);
  });
  it("a save that moves a shot re-cuts the group in place (same stretch; pieces keep their ids by shot)", () => {
    const moved = sceneShotRanges(doc([{ at: 0, camera: "wide" }, { at: 3, camera: "close" }, { at: 8, camera: "wide", name: "end" }]));
    const r = cv.applyMediaFromClip(split(), "B", media("k2"), { mode: "new", versionId: "v2", shots: moved, shotIds: ["N1", "N2"] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const g = sceneShotGroup(r.project, "g1");
    expect(g.map((x) => [x.id, x.startTicks, x.durationTicks, x.sourceInTicks, x.sceneShot?.camera])).toEqual([
      ["A", s(2), s(3), 0, "wide"], ["B", s(5), s(5), s(3), "close"], ["N1", s(10), s(2), s(8), "wide"],
    ]);
    expect(g.every((x) => cv.resolvedVersionId(r.project, x).versionId === "v2")).toBe(true);
    expect(r.note).toContain("cut again");
    // The same shots again: nothing changes.
    expect(resplitSceneGroup(r.project, "A", moved).changed).toBe(false);
  });
  it("a group moved apart keeps its ranges and says why", () => {
    let p = split();
    const c = root(p);
    p = { ...p, compositions: { ...p.compositions, [c.id]: { ...c, tracks: c.tracks.map((t) => ({ ...t, placements: t.placements.map((x) => (x.id === "B" ? { ...x, startTicks: x.startTicks + s(1) } : x)) })) } } };
    const moved = sceneShotRanges(doc([{ at: 0, camera: "wide" }, { at: 5, camera: "close" }]));
    const r = resplitSceneGroup(p, "A", moved);
    expect(r.changed).toBe(false);
    expect(r.note).toContain("moved or trimmed apart");
  });
});
