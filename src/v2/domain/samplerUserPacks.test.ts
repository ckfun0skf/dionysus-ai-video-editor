/**
 * #347: user sample packs — file-name mapping, the SFZ subset, manifests, limits, refs in dionysus.audioclip/1, the
 * missing-pack fallback and clean-up.
 */
import { describe, expect, it } from "vitest";
import { AUDIO_TEMPLATES, parseAudioClip, stringifyAudioClip, type AudioClip } from "./audioClip";
import { applyCleanup, cleanupPlan } from "./cleanup";
import { createProject, type Asset, type Project } from "./model";
import {
  MAX_PACK_BYTES, MAX_PACK_FILE_BYTES, MAX_PACK_FILES, clipPackRefs, isUserPackRef, nearestBuiltin, noteFromFileName, packSummary, parseSfz, planSamplerPack,
  removeSamplerPack, resolveSamplerRef, samplerPackBlobKeys, samplerPackId, samplerPackUsers, samplerRefIssues, setSamplerPack, withPackFallbacks,
  type PackPlan, type ProjectSamplerPack,
} from "./samplerUserPacks";

const KB = 1024;
const plan = (files: { path: string; bytes?: number; text?: string }[], opts = {}) => planSamplerPack(files.map((f) => ({ bytes: 10 * KB, ...f })), opts);
const ok = (r: PackPlan | { error: string }): PackPlan => { if ("error" in r) throw new Error(r.error); return r; };

describe("note names in file names", () => {
  it.each([
    ["C4.wav", 60, undefined], ["F#3.wav", 54, undefined], ["Bb2.mp3", 46, undefined], ["piano_a0.wav", 21, undefined], ["db3.wav", 49, undefined],
    ["Cello_A2_sus_p.wav", 45, "p"], ["Strings C3 ff.wav", 48, "ff"], ["E3v1.wav", 52, "v1"], ["guitar-vel2-G2.flac", 43, "v2"],
    ["60.wav", 60, undefined], ["piano-060_v3.wav", 60, "v3"], ["48-p.mp3", 48, "p"], ["Kit 2 - 36.wav", 36, undefined],
    ["Grand Piano/2019/C-1.wav", 0, undefined], ["samples/layer2/C5.wav", 72, undefined],
  ])("%s → %s", (name, midi, layer) => {
    const r = noteFromFileName(name);
    expect(r.midi).toBe(midi);
    expect(r.layer?.label).toBe(layer);
  });
  it("no note → undefined", () => expect(noteFromFileName("pad loop.wav").midi).toBeUndefined());
});

describe("planning a pack from file names", () => {
  it("maps one layer to key ranges halfway between roots, lowest from 0 and highest to 127", () => {
    const r = ok(plan([{ path: "Guitar/E2.wav" }, { path: "Guitar/A2.wav" }, { path: "Guitar/D3.wav" }, { path: "Guitar/readme.txt" }], { name: "Guitar" }));
    expect(r.mapping).toBe("names");
    expect(r.manifest.zones.map((z) => [z.root, z.lo, z.hi, z.velLo, z.velHi])).toEqual([[40, 0, 42, 1, 127], [45, 43, 47, 1, 127], [50, 48, 127, 1, 127]]);
    expect(Object.keys(r.files).sort()).toEqual(["A2.wav", "D3.wav", "E2.wav"]);
    expect(r.range).toEqual([40, 50]);
    expect(r.manifest.kind).toBe("decay");
    expect(r.fallback).toBe(nearestBuiltin("decay", [40, 50]));
    expect(r.warnings).toEqual([]);
  });
  it("orders velocity layers softest first and splits 1–127 evenly; unlabelled files count as mf", () => {
    const r = ok(plan([{ path: "C4_f.wav" }, { path: "C4_p.wav" }, { path: "C4.wav" }, { path: "G4_p.wav" }]));
    const layers = r.manifest.zones.map((z) => [z.file, z.velLo, z.velHi]);
    expect(layers).toEqual([["C4_p.wav", 1, 42], ["G4_p.wav", 1, 42], ["C4.wav", 43, 84], ["C4_f.wav", 85, 127]]);
    expect(r.warnings.join(" ")).toMatch(/3 velocity layers \(p, mf, f\)/);
  });
  it("skips files without a note and repeated notes, with warnings; renames unsafe names uniquely", () => {
    const r = ok(plan([{ path: "a/C#4 soft.wav" }, { path: "b/C#4 soft.wav" }, { path: "noise.wav" }, { path: "__MACOSX/._C4.wav" }]));
    expect(r.manifest.zones).toHaveLength(1);
    expect(r.manifest.zones[0].file).toBe("Cs4-soft.wav");
    expect(r.warnings.join(" ")).toMatch(/no note in the name.*noise\.wav/);
    expect(r.warnings.join(" ")).toMatch(/round robins/);
  });
  it("warns about formats that don't decode everywhere", () => {
    expect(ok(plan([{ path: "C4.ogg" }])).warnings.join(" ")).toMatch(/Safari/);
  });
  it("explains what's wrong instead of storing anything", () => {
    expect(plan([{ path: "notes.txt" }])).toEqual({ error: expect.stringMatching(/No audio files found/) });
    expect(plan([{ path: "loop.wav" }])).toEqual({ error: expect.stringMatching(/No file name has a note/) });
    expect(plan([{ path: "C4.wav", bytes: MAX_PACK_FILE_BYTES + 1 }])).toEqual({ error: expect.stringMatching(/"C4.wav" is 16\.0 MB; one recording may be at most 16 MB/) });
    const many = Array.from({ length: 128 }, (_, i) => ({ path: `${i}.wav`, bytes: Math.ceil(MAX_PACK_BYTES / 100) }));
    expect(plan(many)).toEqual({ error: expect.stringMatching(/limit is 64 MB per pack/) });
    const tooMany = Array.from({ length: MAX_PACK_FILES + 1 }, (_, i) => ({ path: `${i % 128}_v${Math.floor(i / 128) + 1}.wav`, bytes: 10 }));
    expect(plan(tooMany)).toEqual({ error: expect.stringMatching(/the limit is 256/) });
  });
});

describe("planning a pack from a manifest or SFZ", () => {
  it("uses a dionysus.samplerpack/1 manifest whose files name the import (paths or names)", () => {
    const manifest = { format: "dionysus.samplerpack/1", id: "x", name: "Bowed", kind: "sustain", attack: 0.1, release: 0.8, gain: 0.9, license: "CC-BY-4.0",
      zones: [{ file: "low.wav", root: 48, lo: 0, hi: 54, velLo: 1, velHi: 127, loopStart: 0.5, loopEnd: 1.5 }, { file: "./wav/high.wav", root: 60, lo: 55, hi: 127, velLo: 1, velHi: 127 }] };
    const r = ok(plan([{ path: "pack/manifest.json", text: JSON.stringify(manifest) }, { path: "pack/low.wav" }, { path: "pack/wav/high.wav" }, { path: "pack/extra.wav" }]));
    expect(r.mapping).toBe("manifest");
    expect(r.name).toBe("Bowed");
    expect(r.manifest).toMatchObject({ kind: "sustain", attack: 0.1, release: 0.8, gain: 0.9, license: "CC-BY-4.0" });
    expect(r.manifest.zones[0]).toMatchObject({ file: "low.wav", loopStart: 0.5, loopEnd: 1.5 });
    expect(r.manifest.zones[1].file).toBe("high.wav");
    expect(r.warnings.join(" ")).toMatch(/1 audio file is not used by the manifest/);
    const bad = plan([{ path: "manifest.json", text: JSON.stringify({ ...manifest, zones: [{ ...manifest.zones[0], file: "gone.wav" }] }) }, { path: "low.wav" }]);
    expect(bad).toEqual({ error: expect.stringMatching(/names files that are not in the pack: gone\.wav/) });
  });
  it("parses the basic SFZ subset with inheritance, note names, dB and ignored opcodes", () => {
    const sfz = `// a comment
<control> default_path=samples\\
<global> ampeg_release=0.7 ampeg_attack=0.01
<group> lovel=1 hivel=64 volume=-6
<region> sample=Soft C4.wav lokey=c4 hikey=d#4 pitch_keycenter=c4
<region> sample=Soft F4.wav key=65 tune=-12 loop_mode=loop_continuous
<group> lovel=65 hivel=127
/* block
comment */
<region> sample=Hard C4.wav lokey=48 hikey=71 pitch_keycenter=60 trigger=attack`;
    const s = parseSfz(sfz);
    expect(s.regions).toEqual([
      { sample: "samples/Soft C4.wav", root: 60, lo: 60, hi: 63, velLo: 1, velHi: 64, gain: expect.closeTo(0.501, 3) },
      { sample: "samples/Soft F4.wav", root: 65, lo: 65, hi: 65, velLo: 1, velHi: 64, gain: expect.closeTo(0.501, 3), tune: -12 },
      { sample: "samples/Hard C4.wav", root: 60, lo: 48, hi: 71, velLo: 65, velHi: 127 },
    ]);
    expect(s).toMatchObject({ attack: 0.01, release: 0.7, ignored: ["loop_mode", "trigger"] });
    const r = ok(plan([{ path: "Keys/keys.sfz", text: sfz }, { path: "Keys/samples/Soft C4.wav" }, { path: "Keys/samples/Soft F4.wav" }, { path: "Keys/samples/Hard C4.wav" }]));
    expect(r.mapping).toBe("sfz");
    expect(r.name).toBe("keys");
    expect(r.manifest.release).toBe(0.7);
    expect(r.manifest.zones.map((z) => z.file)).toEqual(["Soft-C4.wav", "Soft-F4.wav", "Hard-C4.wav"]);
    expect(r.warnings.join(" ")).toMatch(/SFZ opcodes not supported \(ignored\): loop_mode, trigger/);
  });
});

const pack = (id = "gtr", extra: Partial<ProjectSamplerPack> = {}): ProjectSamplerPack => ({
  id, name: "Guitar", manifest: { format: "dionysus.samplerpack/1", id, name: "Guitar", kind: "decay", attack: 0.003, release: 0.3, gain: 1, zones: [{ file: "E2.wav", root: 40, lo: 0, hi: 127, velLo: 1, velHi: 127 }] },
  files: { "E2.wav": { blobKey: `sampler-pack/${id}-e2`, mime: "audio/wav", bytes: 2048 } }, range: [40, 40], octave: 2, fallback: "harp", mapping: "names", createdAt: "2026-12-07T00:00:00Z", ...extra,
});
const clipWith = (sampler: string, more: Record<string, unknown> = {}) => ({ format: "dionysus.audioclip/1", name: "c", tempo: 120, tracks: [{ id: "t", instrument: "sampler", sampler, notes: [{ step: 0, pitch: "E2" }], ...more }] });

describe("pack refs in dionysus.audioclip/1", () => {
  it("accepts asset:<id> with an optional built-in fallback; built-in ids and old clips are unchanged", () => {
    const r = parseAudioClip(clipWith("asset:gtr", { samplerFallback: "harp" }));
    expect(r.ok && r.clip.tracks[0]).toMatchObject({ sampler: "asset:gtr", samplerFallback: "harp" });
    expect(r.issues).toEqual([]);
    for (const t of AUDIO_TEMPLATES) {
      const again = parseAudioClip(stringifyAudioClip(t.clip));
      expect(again.ok && again.clip).toEqual(t.clip);
    }
  });
  it("rejects bad refs and fallbacks with the reason", () => {
    const bad = (x: unknown) => { const r = parseAudioClip(x); return r.ok ? [] : r.issues.filter((i) => i.level === "error").map((i) => `${i.path}: ${i.message}`); };
    expect(bad(clipWith("asset:My Pack"))).toEqual([expect.stringMatching(/^tracks\[0\]\.sampler: "asset:My Pack" is not a valid pack ref/)]);
    expect(bad(clipWith("guitar"))).toEqual([expect.stringMatching(/or "asset:<id>" for a pack imported into the project/)]);
    expect(bad(clipWith("asset:gtr", { samplerFallback: "kazoo" }))).toEqual([expect.stringMatching(/samplerFallback" must be a built-in pack/)]);
    const w = parseAudioClip(clipWith("piano", { samplerFallback: "harp" }));
    expect(w.ok && w.clip.tracks[0].samplerFallback).toBeUndefined();
    expect(w.issues.map((i) => i.path)).toEqual(["tracks[0].samplerFallback"]);
  });
  it("resolves refs: built-in, project pack, missing pack → fallback (else piano)", () => {
    const store = { gtr: pack() };
    expect(resolveSamplerRef("strings", store)).toMatchObject({ source: "builtin", id: "strings" });
    expect(resolveSamplerRef("asset:gtr", store)).toMatchObject({ source: "project", id: "gtr", name: "Guitar", octave: 2 });
    expect(resolveSamplerRef("asset:gone", store, "cello")).toMatchObject({ source: "fallback", id: "cello" });
    expect(resolveSamplerRef("asset:gone", undefined)).toMatchObject({ source: "fallback", id: "piano" });
  });
  it("reports a missing pack as an error naming the fallback and the packs there are", () => {
    const c = parseAudioClip(clipWith("asset:gone", { samplerFallback: "cello" }));
    if (!c.ok) throw new Error("parse");
    expect(samplerRefIssues(c.clip, { gtr: pack() })).toEqual([{ path: "tracks[0].sampler", level: "error", message: expect.stringMatching(/"asset:gone" is not in this project, so this track plays the built-in "cello" pack.*"asset:gtr"/) }]);
    expect(samplerRefIssues(c.clip, { gone: pack("gone") })).toEqual([]);
    expect(clipPackRefs(c.clip)).toEqual(["gone"]);
  });
  it("fills in the pack's fallback where a track has none", () => {
    const c = clipWith("asset:gtr") as unknown as AudioClip;
    expect(withPackFallbacks(c, { gtr: pack() }).tracks[0].samplerFallback).toBe("harp");
    const same = withPackFallbacks(c, {});
    expect(same).toBe(c);
  });
  it("names packs uniquely, never as a built-in id", () => {
    expect(samplerPackId(undefined, "My Guitar!")).toBe("my-guitar");
    expect(samplerPackId({ "my-guitar": pack("my-guitar") }, "My Guitar")).toBe("my-guitar-2");
    expect(samplerPackId(undefined, "Piano")).toBe("piano-2");
    expect(isUserPackRef(`asset:${samplerPackId(undefined, "Ünïcode ☃")}`)).toBe(true);
  });
  it("picks the nearest built-in by kind, then range", () => {
    expect(nearestBuiltin("sustain", [36, 77])).toBe("cello");
    expect(nearestBuiltin("decay", [79, 108])).toBe("glockenspiel");
    expect(nearestBuiltin("decay", [36, 60])).not.toBe("strings");
  });
  it("summarises a pack", () => {
    expect(packSummary(pack())).toEqual({ ref: "asset:gtr", id: "gtr", name: "Guitar", kind: "decay", range: [40, 40], zones: 1, layers: 1, kb: 2, mapping: "names", fallback: "harp" });
  });
});

describe("packs in the project: usage and clean-up", () => {
  const audio = (id: string, packs?: string[]): Asset => ({ id, kind: "audio", name: id, selectedVersionId: "v1", versions: [{ id: "v1", createdAt: "", media: { blobKey: `${id}/v1`, mime: "audio/wav", ...(packs ? { samplerPacks: packs } : {}) }, provenance: { source: "import", inputs: [] } }] });
  const project = (): Project => {
    let p = createProject("p");
    p = { ...p, assets: { song: audio("song", ["gtr"]), other: audio("other") } };
    return setSamplerPack(setSamplerPack(p, pack()), pack("spare"));
  };
  it("finds the audio that plays a pack and the blobs packs keep", () => {
    const p = project();
    expect(samplerPackUsers(p, "gtr")).toEqual([{ assetId: "song", versionId: "v1", name: "song" }]);
    expect(samplerPackUsers(p, "spare")).toEqual([]);
    expect(samplerPackBlobKeys(p).sort()).toEqual(["sampler-pack/gtr-e2", "sampler-pack/spare-e2"]);
    expect(removeSamplerPack(removeSamplerPack(p, "gtr"), "spare").samplerPacks).toBeUndefined();
  });
  it("offers only packs nothing plays, and removes a pack only when nothing left plays it", () => {
    const p = project();
    const plan = cleanupPlan(p);
    expect(plan.packs).toEqual([{ packId: "spare", name: "Guitar", bytes: 2048, blobKeys: ["sampler-pack/spare-e2"] }]);
    expect(plan.unused.map((u) => u.assetId).sort()).toEqual(["other", "song"]);
    // A pack a kept clip plays is not removed even if asked.
    expect(Object.keys(applyCleanup(p, [], [], [], ["gtr", "spare"]).samplerPacks!)).toEqual(["gtr"]);
    // Removing the clip in the same step frees its pack.
    expect(applyCleanup(p, ["song"], [], [], ["gtr", "spare"]).samplerPacks).toBeUndefined();
  });
});
