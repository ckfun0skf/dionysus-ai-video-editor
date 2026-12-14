/**
 * P110: WebMCP tools for 3D models in the project media library: list them (with metadata and the scenes that use
 * them), import one (a GLB, a glTF with its files, a VRM or an animation-only GLB, from URLs or data: URLs, with its
 * licence), delete one (refused while a scene or saved block uses it unless force), and start a new 3D scene clip
 * showing models. Inside a scene, use_asset places a model by id or name (the scene tools).
 */
import { agentMedia, isModelKind, libraryUsage, MODEL_FILTERS, modelSummary, sceneWithModels, searchProjectModels, secondsToTicks, usageText, newId, findSceneAsset, type ModelKind } from "../../domain";
import { cmd, type Engine } from "../../engine";
import { importProjectModel, readSceneRefs } from "../../persistence";
import type { BlobStore } from "../../ports";
import { renderModelThumb } from "../modelThumb";
import { sceneAsset } from "../sceneAsset";
import type { MediaIO } from "./mediaTools";

interface Result { ok: boolean; text: string; changed: boolean }
const fail = (text: string): Result => ({ ok: false, text, changed: false });
export const MODEL_TOOL_NAMES = ["list_project_models", "import_model", "delete_model", "new_scene_with_models"] as const;

const dataUrlBlob = (dataUrl: string): Blob => {
  const mime = /^data:([^;,]*)[;,]/.exec(dataUrl)?.[1] || "application/octet-stream";
  const body = dataUrl.slice(dataUrl.indexOf(",") + 1);
  if (!/;base64,/.test(dataUrl.slice(0, dataUrl.indexOf(",") + 1))) return new Blob([decodeURIComponent(body)], { type: mime });
  const bin = atob(body), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
};

/** One `files[i]`: { url, name? } (fetched; https, localhost or this site) or { name, dataUrl }. */
async function sourceFile(f: unknown, i: number, io: MediaIO): Promise<{ name: string; blob: Blob } | string> {
  if (!f || typeof f !== "object" || Array.isArray(f)) return `files[${i}] must be { url, name? } or { name, dataUrl }.`;
  const x = f as Record<string, unknown>;
  if (typeof x.dataUrl === "string") {
    if (typeof x.name !== "string" || !x.name) return `files[${i}]: give "name" (e.g. "ana.vrm") with "dataUrl".`;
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
  let name = typeof x.name === "string" && x.name ? x.name : "";
  if (!name) { try { name = decodeURIComponent(new URL(ok.url).pathname.split("/").pop() ?? ""); } catch { name = ""; } }
  return { name: name || `model-${i + 1}.glb`, blob };
}

export async function runModelTool(engine: Engine, name: string, a: Record<string, unknown>, blobs: BlobStore | undefined, io: MediaIO = {}): Promise<Result> {
  const project = () => engine.getState().project;
  const refs = async () => (blobs ? readSceneRefs(project(), blobs) : undefined);
  if (name === "list_project_models") {
    const kind = a.kind;
    if (kind !== undefined && kind !== "all" && !isModelKind(kind)) return fail('"kind" must be model, character, animation or all.');
    const p = project(), u = libraryUsage(p, await refs());
    const list = searchProjectModels(p.sceneLibrary, { ...(typeof a.query === "string" ? { query: a.query } : {}), ...(kind ? { kind: kind as ModelKind | "all" } : {}), ...(a.rigged === true ? { rigged: true } : {}), ...(a.animated === true ? { animated: true } : {}) });
    return { ok: true, changed: false, text: JSON.stringify({
      models: list.map((m) => {
        const use = u.byId.get(m.id);
        return {
          id: m.id, title: m.title, kind: m.kind, summary: modelSummary(m), ...(m.model?.bounds ? { bounds: m.model.bounds } : {}), rig: m.model?.rig ?? (m.kind === "character" ? "humanoid" : "unknown"),
          ...(m.model?.clips.length ? { clips: m.model.clips.map((c) => c.name) } : {}), ...(m.size ? { size: m.size } : {}), license: m.license, ...(m.author ? { author: m.author } : {}),
          usedBy: (use?.scenes ?? []).map((s) => s.assetId), ...(use?.blocks.length ? { usedByBlocks: use.blocks.map((b) => b.id) } : {}),
        };
      }),
      ...(u.unknown.length ? { note: "Some scenes could not be read: their models count as in use." } : {}),
      filters: MODEL_FILTERS.map((f) => f.id),
      use: 'In a 3D scene: use_asset { clipId, asset: "<id or title>", at? } places a model (characters act, animations join the clips). new_scene_with_models starts a scene with them.',
    }) };
  }
  if (name === "delete_model") {
    const id = typeof a.id === "string" ? a.id : "";
    const p = project();
    const e = p.sceneLibrary?.[id] ?? (id ? Object.values(p.sceneLibrary ?? {}).find((x) => x.title.toLowerCase() === id.toLowerCase() && x.file) : undefined);
    if (!e || !e.file) return fail(`No 3D model "${id}" in this project. list_project_models lists them.`);
    const sceneRefs = await refs();
    const u = libraryUsage(p, sceneRefs), use = u.byId.get(e.id);
    const used = (use?.scenes.length ?? 0) + (use?.blocks.length ?? 0) + u.unknown.length;
    if (used && a.force !== true) return fail(`${usageText({ ...(use ?? { scenes: [], blocks: [] }), unknown: u.unknown }, p.sceneLibrary)} Those scenes would show it as a missing file. Pass "force": true only if the user confirmed.`);
    if (!engine.dispatch(cmd.deleteProjectModel(e.id, { force: a.force === true, sceneRefs }), name)) return fail("Nothing was removed.");
    return { ok: true, changed: true, text: JSON.stringify({ removed: e.id, ...(used ? { warning: usageText({ ...(use ?? { scenes: [], blocks: [] }), unknown: u.unknown }, p.sceneLibrary) } : {}), note: "One undo step; the file is freed after the next start." }) };
  }
  if (name === "new_scene_with_models") {
    if (!blobs) return fail("Scenes can only be made in the editor (no media store here).");
    const ids = Array.isArray(a.models) ? a.models.filter((x): x is string => typeof x === "string") : typeof a.model === "string" ? [a.model] : [];
    if (!ids.length) return fail('Give "models": ids or titles from list_project_models.');
    const lib = project().sceneLibrary;
    const bad = ids.filter((x) => { const f = findSceneAsset(x, lib); return !f || f.block; });
    if (bad.length) return fail(`No 3D model ${bad.map((b) => `"${b}"`).join(", ")}. list_project_models lists them.`);
    const r = sceneWithModels(ids, lib);
    const asset = await sceneAsset(blobs, r.doc);
    const at = typeof a.atSec === "number" && a.atSec >= 0 ? secondsToTicks(a.atSec) : 0;
    const clipId = newId("plc");
    if (!engine.dispatch([cmd.importAsset(asset), cmd.addSceneClip(asset.id, at, secondsToTicks(r.doc.durationSec ?? 5), clipId)], name)) return fail("The scene could not be added.");
    return { ok: true, changed: true, text: JSON.stringify({ clipId, assetId: asset.id, objects: r.placed, ...(r.notes.length ? { notes: r.notes } : {}), next: "Edit it with the scene tools (get_scene, use_asset, film_shot …) on this clipId." }) };
  }
  // import_model
  if (!blobs) return fail("Models can only be imported in the editor (no media store here).");
  const list = Array.isArray(a.files) ? a.files : a.file ? [a.file] : [];
  if (!list.length) return fail('Give "files": the model ({ url } or { name, dataUrl }); a .gltf with its .bin and textures.');
  if (typeof a.license !== "string" || !a.license.trim()) return fail('Give "license" (e.g. "CC0-1.0"). Import only models the user gave you or chose; never download third-party models without the user\'s OK.');
  if (a.kind !== undefined && !isModelKind(a.kind)) return fail('"kind" must be model, character or animation (default: detected).');
  const files: { name: string; blob: Blob }[] = [];
  for (let i = 0; i < list.length; i++) { const f = await sourceFile(list[i], i, io); if (typeof f === "string") return fail(f); files.push(f); }
  const r = await importProjectModel(blobs, project().sceneLibrary, files, {
    ...(typeof a.name === "string" && a.name.trim() ? { title: a.name.trim().slice(0, 80) } : {}), ...(isModelKind(a.kind) ? { kind: a.kind } : {}),
    license: a.license.trim(), ...(typeof a.author === "string" ? { author: a.author } : {}), ...(typeof a.source === "string" ? { source: a.source } : {}),
    ...(Array.isArray(a.tags) ? { tags: a.tags.filter((t): t is string => typeof t === "string").slice(0, 12) } : {}), thumb: renderModelThumb,
  });
  if ("error" in r) return fail(r.error);
  if (!r.reused && !engine.dispatch(cmd.setSceneLibraryAsset(r.entry, `Import 3D model ${r.entry.title}`), name)) return fail("The model could not be added to the project.");
  const m = r.entry;
  return { ok: true, changed: !r.reused, text: JSON.stringify({ id: m.id, title: m.title, kind: m.kind, summary: modelSummary(m), ...(m.model?.clips.length ? { clips: m.model.clips.map((c) => c.name) } : {}), ...(r.reused ? { reused: true } : {}), ...(r.warnings.length ? { warnings: r.warnings } : {}), next: `use_asset { clipId, asset: "${m.id}" } places it in a 3D scene; new_scene_with_models { models: ["${m.id}"] } starts one.` }) };
}
