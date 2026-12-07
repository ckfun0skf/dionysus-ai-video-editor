/**
 * #347: WebMCP tools for user sampler packs: list the packs a sampler track can play (built-in and imported), import
 * one from URLs or data: URLs (a zip, audio files, a manifest or an SFZ), and remove one no audio clip plays.
 */
import { agentMedia, MAX_PACK_BYTES, packSummary, SAMPLER_PACKS, samplerPackUsers, userPackId, type SamplerManifest } from "../../domain";
import { cmd, type Engine } from "../../engine";
import { importSamplerPack, type PackSourceFile } from "../../persistence";
import type { BlobStore } from "../../ports";
import type { MediaIO } from "./mediaTools";

interface Result { ok: boolean; text: string; changed: boolean }
const fail = (text: string): Result => ({ ok: false, text, changed: false });

const dataUrlBlob = (dataUrl: string): Blob => {
  const mime = /^data:([^;,]*)[;,]/.exec(dataUrl)?.[1] || "application/octet-stream";
  const body = dataUrl.slice(dataUrl.indexOf(",") + 1);
  if (!/;base64,/.test(dataUrl.slice(0, dataUrl.indexOf(",") + 1))) return new Blob([decodeURIComponent(body)], { type: mime });
  const bin = atob(body), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
};

/** One `files[i]`: { url, name? } (fetched; https, localhost or this site) or { name, dataUrl }. */
async function sourceFile(f: unknown, i: number, io: MediaIO): Promise<PackSourceFile | string> {
  if (!f || typeof f !== "object" || Array.isArray(f)) return `files[${i}] must be { url, name? } or { name, dataUrl }.`;
  const x = f as Record<string, unknown>;
  if (typeof x.dataUrl === "string") {
    if (typeof x.name !== "string" || !x.name) return `files[${i}]: give "name" (e.g. "C4.wav") with "dataUrl".`;
    if (!x.dataUrl.startsWith("data:")) return `files[${i}].dataUrl must be a data: URL.`;
    return { name: x.name, blob: dataUrlBlob(x.dataUrl) };
  }
  if (typeof x.url !== "string") return `files[${i}] must be { url, name? } or { name, dataUrl }.`;
  const ok = agentMedia.checkAgentUrl(x.url, { origin: io.origin ?? (typeof location !== "undefined" ? location.origin : undefined) });
  if (!ok.ok) return `files[${i}].url: ${ok.error}`;
  let res: Response;
  try { res = await (io.fetch ?? ((u: string) => fetch(u, { credentials: "omit" })))(ok.url); } catch (e) { return `Couldn't fetch ${ok.url.slice(0, 120)}: ${(e as Error).message || "network error"} (the server must allow this site with CORS).`; }
  if (!res.ok) return `Couldn't fetch ${ok.url.slice(0, 120)}: HTTP ${res.status}.`;
  const blob = await res.blob();
  if (blob.size > MAX_PACK_BYTES * 4) return `${ok.url.slice(0, 120)} is ${Math.round(blob.size / 1048576)} MB; a pack may be at most ${MAX_PACK_BYTES / 1048576} MB.`;
  let name = typeof x.name === "string" && x.name ? x.name : "";
  if (!name) { try { name = decodeURIComponent(new URL(ok.url).pathname.split("/").pop() ?? ""); } catch { name = ""; } }
  return { name: name || `file-${i + 1}`, blob };
}


export async function runSamplerPackTool(engine: Engine, name: string, a: Record<string, unknown>, blobs: BlobStore | undefined, io: MediaIO = {}): Promise<Result> {
  const project = () => engine.getState().project;
  if (name === "list_sampler_packs") {
    const p = project();
    return { ok: true, changed: false, text: JSON.stringify({
      builtin: SAMPLER_PACKS.map((b) => ({ ref: b.id, name: b.name, kind: b.kind, range: b.range })),
      project: Object.values(p.samplerPacks ?? {}).map((k) => ({ ...packSummary(k), usedBy: samplerPackUsers(p, k.id).map((u) => u.assetId) })),
      use: 'A sampler track: { "instrument": "sampler", "sampler": "<ref>" }. For a project pack also give "samplerFallback" (its "fallback"): the built-in pack that plays where the pack is missing.',
    }) };
  }
  if (name === "delete_sampler_pack") {
    const raw = typeof a.id === "string" ? a.id : "";
    const id = userPackId(raw) ?? raw;
    const p = project();
    if (!id || !p.samplerPacks?.[id]) return fail(`No instrument pack "${raw}" in this project. list_sampler_packs lists them.`);
    const users = samplerPackUsers(p, id);
    if (users.length) return fail(`"asset:${id}" is played by ${users.map((u) => `${u.assetId} ("${u.name}")`).join(", ")}; re-create those clips with another pack or delete them first (list_unused_assets / delete_assets).`);
    if (!engine.dispatch(cmd.deleteSamplerPack(id), name)) return fail("Nothing was removed.");
    return { ok: true, changed: true, text: JSON.stringify({ removed: `asset:${id}`, note: "One undo step; the recordings are freed after the next start." }) };
  }
  // import_sampler_pack
  if (!blobs) return fail("Packs can only be imported in the editor (no media store here).");
  const list = Array.isArray(a.files) ? a.files : [];
  const files: PackSourceFile[] = [];
  for (let i = 0; i < list.length; i++) { const f = await sourceFile(list[i], i, io); if (typeof f === "string") return fail(f); files.push(f); }
  if (a.manifest !== undefined) {
    if (!a.manifest || typeof a.manifest !== "object") return fail('"manifest" must be a dionysus.samplerpack/1 object.');
    files.push({ name: "manifest.json", blob: new Blob([JSON.stringify({ ...(a.manifest as SamplerManifest), format: "dionysus.samplerpack/1" })], { type: "application/json" }) });
  }
  if (typeof a.sfz === "string" && a.sfz.trim()) files.push({ name: "pack.sfz", blob: new Blob([a.sfz], { type: "text/plain" }) });
  if (!files.some((f) => !/\.(json|sfz)$/i.test(f.name))) return fail('Give "files": a zip or the audio files ({ url } or { name, dataUrl }), plus an optional "manifest" or "sfz".');
  const kind = a.kind === "sustain" || a.kind === "decay" ? a.kind : undefined;
  if (a.kind !== undefined && !kind) return fail('"kind" must be "sustain" (loops while held) or "decay" (rings and fades).');
  const r = await importSamplerPack(blobs, project().samplerPacks, files, {
    ...(typeof a.name === "string" && a.name.trim() ? { name: a.name.trim() } : {}), ...(kind ? { kind } : {}),
    ...(typeof a.license === "string" ? { license: a.license } : {}), ...(typeof a.source === "string" ? { source: a.source } : {}),
  });
  if ("error" in r) return fail(r.error);
  if (!engine.dispatch(cmd.addSamplerPack(r.pack), name)) return fail("The pack could not be added to the project.");
  const s = packSummary(r.pack);
  return { ok: true, changed: true, text: JSON.stringify({ ...s, warnings: r.warnings, next: `Use it in create_audio: { "instrument": "sampler", "sampler": "${s.ref}", "samplerFallback": "${s.fallback}", "notes": [...] }.` }) };
}
