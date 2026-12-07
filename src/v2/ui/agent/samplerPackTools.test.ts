// @vitest-environment jsdom
/**
 * #347: the agent's sample pack tools — import (data: URLs and fetched URLs, a zip or loose files), list, delete
 * (refused while played), create_audio's missing-pack error, and the clean-up tools.
 */
import { describe, expect, it } from "vitest";
import { createProject, type Asset } from "../../domain";
import { cmd, Engine } from "../../engine";
import { createMemoryStorage } from "../../persistence";
import { runTimelineTool } from "./timelineTools";

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const wavUrl = `data:audio/wav;base64,${b64(new Uint8Array(32).fill(3))}`;
const json = (t: string) => JSON.parse(t);
const audio = (id: string, packs: string[]): Asset => ({ id, kind: "audio", name: id, selectedVersionId: "v1", versions: [{ id: "v1", createdAt: "", media: { blobKey: `${id}/v1`, mime: "audio/wav", samplerPacks: packs }, provenance: { source: "import", inputs: [] } }] });

describe("sample pack agent tools (#347)", () => {
  it("imports a pack from data: URLs and lists it with its ref and fallback", async () => {
    const e = new Engine(createProject("t")), storage = createMemoryStorage();
    const r = await runTimelineTool(e, undefined, "import_sampler_pack", { name: "Kalimba", files: [{ name: "C5.wav", dataUrl: wavUrl }, { name: "G5.wav", dataUrl: wavUrl }] }, undefined, storage.blobs);
    expect(r.ok).toBe(true);
    const out = json(r.text);
    expect(out).toMatchObject({ ref: "asset:kalimba", name: "Kalimba", kind: "decay", range: [72, 79], zones: 2, mapping: "names", warnings: [] });
    expect(out.next).toContain('"sampler": "asset:kalimba"');
    expect((await storage.blobs.keys()).length).toBe(2);
    const list = json((await runTimelineTool(e, undefined, "list_sampler_packs", {})).text);
    expect(list.builtin.map((b: { ref: string }) => b.ref)).toContain("piano");
    expect(list.project).toEqual([expect.objectContaining({ ref: "asset:kalimba", fallback: out.fallback, usedBy: [] })]);
    // One undo step.
    expect(e.undo()).toBe(true);
    expect(e.getState().project.samplerPacks).toBeUndefined();
  });

  it("fetches files from allowed URLs and explains refusals", async () => {
    const e = new Engine(createProject("t")), storage = createMemoryStorage();
    const fetched: string[] = [];
    const io = { origin: "https://app.test", fetch: async (u: string) => { fetched.push(u); return new Response(new Uint8Array(16), { status: 200 }); } };
    const { runSamplerPackTool } = await import("./samplerPackTools");
    const ok = await runSamplerPackTool(e, "import_sampler_pack", { files: [{ url: "http://localhost:8000/pack/A3.wav" }], kind: "sustain" }, storage.blobs, io);
    expect(ok.ok).toBe(true);
    expect(fetched).toEqual(["http://localhost:8000/pack/A3.wav"]);
    expect(json(ok.text)).toMatchObject({ kind: "sustain", range: [57, 57] });
    expect((await runSamplerPackTool(e, "import_sampler_pack", { files: [{ url: "http://example.com/C4.wav" }] }, storage.blobs, io)).text).toMatch(/URL not allowed/);
    expect((await runSamplerPackTool(e, "import_sampler_pack", { files: [{ name: "loop.wav", dataUrl: wavUrl }] }, storage.blobs, io)).text).toMatch(/No file name has a note/);
    expect((await runSamplerPackTool(e, "import_sampler_pack", { files: [], sfz: "<region> sample=a.wav" }, storage.blobs, io)).text).toMatch(/Give "files"/);
    expect((await runSamplerPackTool(e, "import_sampler_pack", { files: [{ name: "C4.wav", dataUrl: wavUrl }], kind: "loop" }, storage.blobs, io)).text).toMatch(/"kind" must be/);
  });

  it("maps files with an inline SFZ", async () => {
    const e = new Engine(createProject("t")), storage = createMemoryStorage();
    const r = await runTimelineTool(e, undefined, "import_sampler_pack", { name: "Bass", sfz: "<region> sample=low.wav lokey=0 hikey=40 pitch_keycenter=36\n<region> sample=high.wav lokey=41 hikey=127 pitch_keycenter=48 opcode_x=1", files: [{ name: "low.wav", dataUrl: wavUrl }, { name: "high.wav", dataUrl: wavUrl }] }, undefined, storage.blobs);
    expect(json(r.text)).toMatchObject({ mapping: "sfz", zones: 2, range: [36, 48] });
    expect(json(r.text).warnings.join(" ")).toMatch(/opcode_x/);
  });

  it("create_audio refuses a pack the project doesn't have; delete is refused while a clip plays the pack", async () => {
    const e = new Engine(createProject("t")), storage = createMemoryStorage();
    await runTimelineTool(e, undefined, "import_sampler_pack", { name: "Kalimba", files: [{ name: "C5.wav", dataUrl: wavUrl }] }, undefined, storage.blobs);
    const clip = { format: "dionysus.audioclip/1", name: "x", tempo: 120, tracks: [{ id: "k", instrument: "sampler", sampler: "asset:nope", notes: [{ step: 0, pitch: "C5" }] }] };
    const bad = await runTimelineTool(e, undefined, "create_audio", { json: clip }, undefined, storage.blobs);
    expect(bad.ok).toBe(false);
    expect(bad.text).toMatch(/tracks\[0\]\.sampler: The instrument pack "asset:nope" is not in this project.*"asset:kalimba".*list_sampler_packs/);
    e.dispatch(cmd.importAsset(audio("song", ["kalimba"])));
    const del = await runTimelineTool(e, undefined, "delete_sampler_pack", { id: "asset:kalimba" });
    expect(del.ok).toBe(false);
    expect(del.text).toMatch(/played by song/);
    expect(json((await runTimelineTool(e, undefined, "list_unused_assets", {})).text).instrumentPacks).toBeUndefined();
    expect((await runTimelineTool(e, undefined, "delete_assets", { samplerPacks: ["kalimba"] })).text).toMatch(/Not removable.*asset:kalimba/);
    // Once the clip is gone the pack is unused: clean-up offers it and removes it.
    e.dispatch(cmd.removeAsset("song"));
    expect(json((await runTimelineTool(e, undefined, "list_unused_assets", {})).text).instrumentPacks).toEqual([{ packId: "kalimba", name: "Kalimba", kb: 0 }]);
    const rm = await runTimelineTool(e, undefined, "delete_assets", { samplerPacks: ["asset:kalimba"] });
    expect(json(rm.text)).toMatchObject({ removedInstrumentPacks: 1 });
    expect(e.getState().project.samplerPacks).toBeUndefined();
    expect((await runTimelineTool(e, undefined, "delete_sampler_pack", { id: "kalimba" })).text).toMatch(/No instrument pack "kalimba"/);
  });

  it("delete_sampler_pack removes an unused pack in one undo step", async () => {
    const e = new Engine(createProject("t")), storage = createMemoryStorage();
    await runTimelineTool(e, undefined, "import_sampler_pack", { name: "Kalimba", files: [{ name: "C5.wav", dataUrl: wavUrl }] }, undefined, storage.blobs);
    const r = await runTimelineTool(e, undefined, "delete_sampler_pack", { id: "kalimba" });
    expect(json(r.text)).toMatchObject({ removed: "asset:kalimba" });
    expect(e.undo()).toBe(true);
    expect(Object.keys(e.getState().project.samplerPacks!)).toEqual(["kalimba"]);
  });
});
