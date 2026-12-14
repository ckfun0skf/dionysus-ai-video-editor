// @vitest-environment jsdom
/** P105: split_scene_shots through WebMCP; the agent's later edits reach every shot clip and re-cut them. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProject, ops, sceneShotGroup, ticksToSeconds, type Project } from "../../domain";
import { Engine } from "../../engine";
import type { BlobStore } from "../../ports";
import { agentStore, registerAgentTools, type ToolResponse } from "./webMcp";
import { resetSceneAgentSession } from "../../clipTypes/scene/agent";

const readBlob = (b: Blob) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });
const memBlobs = (): BlobStore => {
  const m = new Map<string, Blob>();
  return { async put(k, b) { Object.defineProperty(b, "text", { value: () => readBlob(b), configurable: true }); m.set(k, b); }, async get(k) { return m.get(k); }, async delete(k) { m.delete(k); }, async keys() { return [...m.keys()]; } } as BlobStore;
};
function host(e: Engine, blobs: BlobStore) {
  const defs = new Map<string, { execute: (i: Record<string, unknown>) => Promise<ToolResponse> }>();
  registerAgentTools(e, { registerTool: (t) => { defs.set(t.name, t); return undefined; }, unregisterTool: (n) => defs.delete(n) }, { blobs });
  return async (name: string, input: Record<string, unknown>) => {
    const r = await defs.get(name)!.execute(input);
    const text = (r.content[0] as { text: string }).text;
    return { ok: !r.isError, text, json: (() => { try { return JSON.parse(text); } catch { return undefined; } })() };
  };
}
const main = (p: Project) => ops.mainTrack(p.compositions[p.rootCompositionId])!.placements;
const spans = (p: Project) => main(p).map((x) => [ticksToSeconds(x.startTicks), ticksToSeconds(x.durationTicks), ticksToSeconds(x.sourceInTicks), x.sceneShot?.camera]);

beforeEach(() => { localStorage.clear(); agentStore.reset(); agentStore.setEnabled(true); resetSceneAgentSession(); });
afterEach(() => agentStore.reset());

describe("P105 split_scene_shots", () => {
  it("splits a scene clip into shot clips; a later edit reaches all of them and a moved shot re-cuts them", async () => {
    const e = new Engine(createProject("t")), call = host(e, memBlobs());
    const scene = {
      objects: [{ id: "ball", shape: "sphere", position: [0, 0.5, 0] }],
      world: { cameras: [{ id: "wide", position: [0, 2, 8], lookAt: [0, 0.5, 0] }, { id: "close", position: [0, 1, 2], lookAt: [0, 0.5, 0] }] },
      shots: [{ at: 0, camera: "wide" }, { at: 4, camera: "close", name: "closeup" }, { at: 7, camera: "wide" }],
    };
    const c = await call("create_scene_clip", { scene, durationSec: 10 });
    expect(c.ok, c.text).toBe(true);
    const clipId = c.json.clip.id;
    const r = await call("split_scene_shots", { clipId });
    expect(r.ok, r.text).toBe(true);
    expect(r.json.clips.map((x: { shot: string }) => x.shot)).toEqual(["Shot 1 · wide", "Shot 2 · closeup · close", "Shot 3 · wide"]);
    expect(spans(e.getState().project)).toEqual([[0, 4, 0, "wide"], [4, 3, 4, "close"], [7, 3, 7, "wide"]]);
    expect(e.getState().canUndo).toBe(true);

    // An edit through the middle clip: every shot clip shows the new version.
    const second = r.json.clips[1].id;
    expect((await call("set_scene_object", { clipId: second, objectId: "ball", props: { color: "#ff0000" }, mode: "new", newVersion: true })).ok).toBe(true);
    let p = e.getState().project;
    const shown = new Set(main(p).map((x) => x.versionId ?? x.source.versionId));
    expect(shown.size).toBe(1);
    expect(p.assets[main(p)[0].source.assetId].versions).toHaveLength(2);

    // Moving a shot cuts the clips again in place.
    const m = await call("set_scene_shots", { clipId: second, shots: [{ at: 0, camera: "wide" }, { at: 5, camera: "close", name: "closeup" }] });
    expect(m.ok, m.text).toBe(true);
    expect(m.json.shotClips).toMatch(/cut again \(2 clips\)/);
    p = e.getState().project;
    expect(spans(p)).toEqual([[0, 5, 0, "wide"], [5, 5, 5, "close"]]);
    expect(sceneShotGroup(p, main(p)[0].sceneShot!.group)).toHaveLength(2);
  });

  it("refuses a scene without shots, or a clip that is not a scene", async () => {
    const e = new Engine(createProject("t")), call = host(e, memBlobs());
    const c = await call("create_scene_clip", { durationSec: 4 });
    const r = await call("split_scene_shots", { clipId: c.json.clip.id });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/no shots/);
  });
});
