/**
 * #347: user sample packs in storage — import from a zip (the project-archive zip reader) or loose files, size limits
 * before anything is stored, project export / import carrying the recordings, and the blob GC keeping them.
 */
import { describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { createProject, MAX_PACK_FILE_BYTES, setSamplerPack, type Project } from "../domain";
import { collectUnusedBlobs } from "./gc";
import { createMemoryStorage } from "./memory";
import { BlobSink, exportProjectArchive, importProjectArchive, readProjectArchive } from "./archive/projectArchive";
import { ZipWriter } from "./archive/zip";
import { importSamplerPack } from "./samplerPackImport";

const enc = new TextEncoder();
const wav = (n: number) => new Uint8Array(n).fill(7);
async function zipOf(entries: [string, Uint8Array][]): Promise<Blob> {
  const sink = new BlobSink();
  const z = new ZipWriter(sink, new Date(2026, 11, 7));
  for (const [n, b] of entries) await z.addBytes(n, b);
  await z.finish();
  return sink.blob();
}

describe("importing a sample pack", () => {
  it("reads a zip with a manifest and stores only the recordings it uses", async () => {
    const storage = createMemoryStorage();
    const manifest = { format: "dionysus.samplerpack/1", name: "Bells", kind: "decay", attack: 0.001, release: 1, gain: 1, zones: [{ file: "samples/c5.wav", root: 72, lo: 0, hi: 127, velLo: 1, velHi: 127 }] };
    const zip = await zipOf([["Bells/manifest.json", enc.encode(JSON.stringify(manifest))], ["Bells/samples/c5.wav", wav(40)], ["Bells/samples/unused.wav", wav(9)], ["Bells/notes.txt", enc.encode("hi")]]);
    const r = await importSamplerPack(storage.blobs, undefined, [{ name: "bells.zip", blob: zip }], { now: "2026-12-07T00:00:00Z" });
    if ("error" in r) throw new Error(r.error);
    expect(r.pack).toMatchObject({ id: "bells", name: "Bells", mapping: "manifest", range: [72, 72], createdAt: "2026-12-07T00:00:00Z" });
    expect(r.pack.manifest.id).toBe("bells");
    expect(Object.keys(r.pack.files)).toEqual(["c5.wav"]);
    const f = r.pack.files["c5.wav"];
    expect(f).toMatchObject({ mime: "audio/wav", bytes: 40 });
    expect((await storage.blobs.get(f.blobKey))?.size).toBe(40);
    expect((await storage.blobs.keys()).length).toBe(1);
    expect(r.warnings.join(" ")).toMatch(/not used by the manifest/);
  });

  it("maps loose files by note name and names the pack uniquely", async () => {
    const storage = createMemoryStorage();
    const files = ["E2_p.wav", "E2_f.wav", "A2_p.wav"].map((name) => ({ name, blob: new Blob([wav(8)]) }));
    const first = await importSamplerPack(storage.blobs, undefined, files, { name: "Guitar" });
    if ("error" in first) throw new Error(first.error);
    expect(first.pack.manifest.zones.map((z) => [z.root, z.velLo, z.velHi])).toEqual([[40, 1, 63], [45, 1, 63], [40, 64, 127]]);
    const again = await importSamplerPack(storage.blobs, { guitar: first.pack }, files, { name: "Guitar" });
    expect("pack" in again && again.pack.id).toBe("guitar-2");
  });

  it("refuses an over-limit recording before storing anything, and a damaged zip", async () => {
    const storage = createMemoryStorage();
    const big = await importSamplerPack(storage.blobs, undefined, [{ name: "C4.wav", blob: new Blob([new Uint8Array(MAX_PACK_FILE_BYTES + 1)]) }]);
    expect(big).toEqual({ error: expect.stringMatching(/"C4.wav" is 16\.0 MB; one recording may be at most 16 MB/) });
    const bad = await importSamplerPack(storage.blobs, undefined, [{ name: "pack.zip", blob: new Blob([enc.encode("not a zip at all, sorry")]) }]);
    expect(bad).toEqual({ error: expect.stringMatching(/^pack\.zip: /) });
    expect(await importSamplerPack(storage.blobs, undefined, [])).toEqual({ error: "Choose a zip or audio files." });
    expect(await storage.blobs.keys()).toEqual([]);
  });
});

describe("sample packs travel with the project", () => {
  const withPack = async (storage = createMemoryStorage()): Promise<{ storage: ReturnType<typeof createMemoryStorage>; p: Project }> => {
    const r = await importSamplerPack(storage.blobs, undefined, [{ name: "C4.wav", blob: new Blob([wav(12)], { type: "audio/wav" }) }, { name: "G4.wav", blob: new Blob([wav(12)], { type: "audio/wav" }) }], { name: "Keys" });
    if ("error" in r) throw new Error(r.error);
    return { storage, p: setSamplerPack(createProject("p"), r.pack) };
  };
  it("project export carries the recordings (identical files once) and import gives them fresh keys", async () => {
    const { storage, p } = await withPack();
    const sink = new BlobSink();
    const { manifest } = await exportProjectArchive(p, storage.blobs, sink);
    const keys = Object.values(p.samplerPacks!.keys.files).map((f) => f.blobKey);
    expect(manifest.media.filter((m) => keys.includes(m.key))).toHaveLength(2);
    expect(new Set(manifest.media.map((m) => m.path)).size).toBe(1); // same bytes → one file in the zip
    const dst = createMemoryStorage();
    const imported = await importProjectArchive(dst, await readProjectArchive(sink.blob()), "copy");
    const pack = imported.samplerPacks!.keys;
    expect(pack.manifest).toEqual(p.samplerPacks!.keys.manifest);
    for (const f of Object.values(pack.files)) {
      expect(keys).not.toContain(f.blobKey);
      expect((await dst.blobs.get(f.blobKey))?.size).toBe(12);
    }
  });
  it("the GC keeps a pack's recordings while the pack is in a project", async () => {
    const { storage, p } = await withPack();
    await storage.blobs.put("orphan", new Blob(["x"]));
    await storage.projects.save(p);
    let t = 0;
    await collectUnusedBlobs(storage, { now: () => t, locks: null });
    t = 2 * 24 * 3600_000;
    expect(await collectUnusedBlobs(storage, { now: () => t, locks: null })).toBe(1);
    for (const f of Object.values(p.samplerPacks!.keys.files)) expect(await storage.blobs.keys()).toContain(f.blobKey);
  });
});
