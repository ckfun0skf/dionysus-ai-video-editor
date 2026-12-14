/**
 * P78 (Phase 2 step 2.5): runs the scene clip type's WebMCP tools (declared in ./agentDefs.ts). Loaded lazily by the
 * core (`import("./agent")`), so this module may use the domain at runtime without a load cycle (the domain reads the
 * clip type registry). Each edit: read the clip's scene from its version's blob, apply the pure operation
 * (domain/sceneAgent.ts; refused edits change nothing), store the new scene as a blob and make ONE undo step that
 * points the clip at it through the version-save rules (`clipVersion.applyMediaFromClip`, mode new or replace).
 *
 * P79: no version per call. In mode "new" the agent works in an editing session (P80: the editor saves on Save): the first
 * edit of a clip adds a version and later edits of the same clip update that version (one undo step each) until
 * another scene clip is edited, the call passes `newVersion: true`, the clip shows another version (the user picked
 * one, undo, the editor), or SCENE_SESSION_MS pass without an edit. create_scene_clip opens a session on its first
 * version. `apply_scene_edits` runs a list of edits as one undo step and one save. GLB files may come from a URL
 * (`file: { url }`), fetched with the attach_asset_version rules (https, localhost or this site; no credentials).
 */
import {
  activeCameraAt, agentMedia, applySceneEdits, applySceneTool, board, checkScene, clipVersion, draftSceneFromShot, findPlacement, isSceneEditTool, lumaVerdict, mergeSceneDraft,
  newId, newSceneFromInput, ops, parseScene, presetSummary, reviewTimes, SCENE_MIME, SCENE_PALETTES, SCENE_POST_PRESETS, SCENE_PRESETS, sceneCameraDefs, sceneForAgent,
  sceneMediaRef, sceneObjectsForAgent, secondsToTicks, SET_PIECES, setSceneShots, STAGE_SPOTS, ticksToSeconds, TIMES_OF_DAY, timelineReview, validateScene, versionOfPlacement,
  emptyScene, sceneCredits, sceneLibrary, WORLD_RECIPES,
  sceneShotLabel, sceneShotRanges, splitSceneClipIntoShots, parseSceneGuides, sceneGuidesOf, type SceneGuide,
  sceneBrief, sceneDetail, sceneDiff, sceneObjectsSummary, sceneTemplateList, templateFromScene, templateOverridesProblem, sceneFromTemplate, SCENE_PALETTES as PALETTES, SCENE_POST_PRESETS as POSTS, TIMES_OF_DAY as TIMES,
  type TemplateOverrides, type TemplateReport,
  contrastVerdict, filmSequence, filmShot, fixLight, reviewShotText, type FilmShotInput, type FilmShotReport, type FilmSequenceInput, type ShotLine,
  libraryAssetUsers, moveEntry, planMoveToLibrary, scanSceneRefs, usageText,
  blockFromScene, projectAssetId, projectAssetProblem, removeProjectSceneAsset, sceneAssetCredits, searchSceneAssets, setProjectSceneAsset, SCENE_ASSET_KINDS,
  type AssetVersion, type Placement, type Project, type ProjectSceneAsset, type SceneAssetKind, type SceneCheck, type SceneDoc, type StageBrief,
} from "../../domain";
import type { ClipAgentApi, ClipAgentResult } from "../types";
import { polyHavenDownload, polyHavenSearch } from "./polyHaven";

const fail = (text: string): ClipAgentResult => ({ ok: false, changed: false, text });

/** P79: how long an agent editing session stays open without an edit. */
export const SCENE_SESSION_MS = 10 * 60_000;
/** P79: the agent's open editing session: edits of this clip update `versionId` while it is the version shown. */
let session: { assetId: string; clipId: string; versionId: string; at: number } | undefined;
/** Tests and a new project: forget the session. */
export function resetSceneAgentSession() { session = undefined; }
export const sceneAgentSession = () => session;

/** P79: the largest GLB the tools fetch from a URL. */
export const MAX_GLB_BYTES = 64 * 1024 * 1024;
function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}
/**
 * P79: `file: { url, name? }` → `{ name, dataUrl }`: the URL rules of attach_asset_version (https:, http on
 * localhost / 127.0.0.1 / [::1], or this site; data: URLs go in "dataUrl"), fetched without credentials; the bytes must
 * be a binary glTF (.glb). Other inputs pass through.
 */
async function resolveFile(file: unknown, images = false): Promise<unknown | { error: string }> {
  if (!file || typeof file !== "object" || Array.isArray(file)) return file;
  const f = file as Record<string, unknown>;
  if (typeof f.url !== "string") return file;
  if (f.dataUrl !== undefined) return { error: '"file": give "url" or "dataUrl", not both.' };
  const ok = agentMedia.checkAgentUrl(f.url, { origin: typeof location !== "undefined" ? location.origin : undefined });
  if (!ok.ok) return { error: `"file.url": ${ok.error}` };
  let name = typeof f.name === "string" && f.name ? f.name : "";
  if (!name) { try { name = decodeURIComponent(new URL(ok.url).pathname.split("/").pop() ?? ""); } catch { name = ""; } }
  // Scene Phase 5 (#354): the asset library also takes images (terrain layer textures, HDRIs / skies).
  const IMG: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", hdr: "application/octet-stream" };
  const img = images ? IMG[(/\.([a-z]+)$/i.exec(name)?.[1] ?? "").toLowerCase()] : undefined;
  if (!img && !/\.(glb|vrm)$/i.test(name)) return { error: `"file": the model needs a .glb (or .vrm) name; give "name" (e.g. "robot.glb")${name ? ` — "${name}" is not one` : ""}.` };
  let res: Response;
  try { res = await fetch(ok.url, { credentials: "omit" }); } catch (e) { return { error: `Couldn't fetch ${ok.url.slice(0, 120)}: ${(e as Error).message || "network error"} (the server must allow this site with CORS).` }; }
  if (!res.ok) return { error: `Couldn't fetch ${ok.url.slice(0, 120)}: HTTP ${res.status}.` };
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_GLB_BYTES) return { error: `${name} is ${Math.round(bytes.length / 1048576)} MB; the limit is ${MAX_GLB_BYTES / 1048576} MB.` };
  if (img) return { name, dataUrl: bytesToDataUrl(bytes, img) };
  if (bytes.length < 12 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== "glTF") return { error: `${name} is not a binary glTF (.glb) file.` };
  return { name, dataUrl: bytesToDataUrl(bytes, "model/gltf-binary") };
}
/** Resolve `file.url` in a tool input (and in each edit of a batch). */
async function withFiles(name: string, a: Record<string, unknown>): Promise<Record<string, unknown> | { error: string }> {
  const one = async (x: Record<string, unknown>, where: string) => {
    if (x.file === undefined) return x;
    const f = await resolveFile(x.file, name === "set_scene_library" || x.tool === "set_scene_library");
    if (f && typeof f === "object" && "error" in (f as object)) return { error: `${where}${(f as { error: string }).error}` };
    return { ...x, file: f };
  };
  if (name !== "apply_scene_edits") return one(a, "");
  if (!Array.isArray(a.edits)) return a;
  const edits: unknown[] = [];
  for (let i = 0; i < a.edits.length; i++) {
    const e = a.edits[i];
    if (!e || typeof e !== "object" || Array.isArray(e)) { edits.push(e); continue; }
    const r = await one(e as Record<string, unknown>, `edits[${i}]: `);
    if ("error" in r && typeof r.error === "string" && Object.keys(r).length === 1) return r as { error: string };
    edits.push(r);
  }
  return { ...a, edits };
}
/** Phase 6 and before: results as indented JSON (kept for the token benchmark's baseline). */
const json = (v: unknown) => JSON.stringify(v, null, 1);
/** Scene Phase 7 (#362): compact JSON. */
const compact = (v: unknown) => JSON.stringify(v);

/**
 * Scene Phase 7 (#362): how results are written. "compact" (the default): summary reads, diff-only edit results, JSON
 * without indentation. "phase6": the results as Phase 6 wrote them (full reads, whole objects in edit results, indented
 * JSON) — only the token benchmark asks for it, to measure the saving.
 */
export interface SceneToolOptions { results?: "compact" | "phase6" }

/** Keys of an edit's info that the diff already says (or that repeat whole objects): left out of compact results. */
const HEAVY_INFO = new Set(["object", "event", "world", "light", "script", "entry", "animation", "library", "shots", "wind", "removed", "added", "results", "unchanged"]);
/** An edit's info without what the diff says; beats as one-liners. */
function compactInfo(info: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(info)) {
    if (HEAVY_INFO.has(k) || v === undefined) continue;
    if (Array.isArray(v) && !v.length) continue;
    if (k === "beats" && Array.isArray(v)) { out.beats = v.map((b: { at: number; who: string; do: string; dur?: number }) => `${b.at}s ${b.who} ${b.do}${b.dur ? ` (${b.dur}s)` : ""}`); continue; }
    out[k] = v;
  }
  return out;
}
/** A diff without its empty lists. */
const diffOut = (d: { added: string[]; changed: string[]; removed: string[]; summary: string }) => ({ summary: d.summary, ...(d.added.length ? { added: d.added } : {}), ...(d.changed.length ? { changed: d.changed } : {}), ...(d.removed.length ? { removed: d.removed } : {}) });

async function blobText(b: Blob): Promise<string> {
  if (typeof b.text === "function") return b.text();
  return new Response(b).text();
}

function findClip(p: Project, id: string): Placement | undefined {
  for (const c of Object.values(p.compositions)) { const f = findPlacement(c, id); if (f) return f.placement; }
  return undefined;
}

async function store(blobs: NonNullable<ClipAgentApi["blobs"]>, assetId: string, doc: SceneDoc): Promise<AssetVersion> {
  const id = newId("ver"), blobKey = `${assetId}/${id}`;
  await blobs.put(blobKey, new Blob([JSON.stringify(doc, null, 2)], { type: SCENE_MIME }));
  return { id, createdAt: new Date().toISOString(), media: sceneMediaRef(blobKey, doc), provenance: { source: "import", inputs: [] } };
}

/** Add a scene clip holding `doc` on the main track (one undo step) and open the editing session on its first version. */
async function createClip(api: ClipAgentApi, blobs: NonNullable<ClipAgentApi["blobs"]>, doc: SceneDoc, a: Record<string, unknown>): Promise<{ clip: ReturnType<typeof timelineReview.clipJson>; assetId: string } | { error: string }> {
  const r = await createClips(api, blobs, [{ doc, name: typeof a.name === "string" && a.name ? a.name : undefined, durationSec: typeof a.durationSec === "number" ? a.durationSec : undefined }], typeof a.atSec === "number" ? a.atSec : undefined, "Add 3D scene");
  return "error" in r ? r : r[0];
}
/** Scene Phase 8 (#363): add scene clips back to back on the main track (one undo step); the session opens on the last. */
async function createClips(api: ClipAgentApi, blobs: NonNullable<ClipAgentApi["blobs"]>, list: { doc: SceneDoc; name?: string; durationSec?: number }[], atSec: number | undefined, label: string): Promise<{ clip: ReturnType<typeof timelineReview.clipJson>; assetId: string }[] | { error: string }> {
  const p0 = api.project();
  const root = p0.compositions[p0.rootCompositionId];
  const main = ops.mainTrack(root);
  if (!main) return { error: "The timeline has no main track." };
  let at = atSec !== undefined ? secondsToTicks(atSec) : main.placements.reduce((m, x) => Math.max(m, x.startTicks + x.durationTicks), 0);
  const made: { assetId: string; version: AssetVersion; pl: Placement; name: string }[] = [];
  for (const x of list) {
    const assetId = newId("ast");
    const version = await store(blobs, assetId, x.doc);
    const durSec = x.durationSec ?? x.doc.durationSec ?? 5;
    const pl: Placement = { id: newId("plc"), startTicks: at, durationTicks: Math.max(1, secondsToTicks(durSec)), sourceInTicks: 0, source: { kind: "assetVersion", assetId, versionId: version.id }, clipType: "scene" };
    at += pl.durationTicks;
    made.push({ assetId, version, pl, name: x.name || x.doc.name || "3D scene" });
  }
  const changed = api.edit(label, (p) => {
    let q: Project = { ...p, assets: { ...p.assets } };
    for (const m of made) {
      q.assets[m.assetId] = { id: m.assetId, kind: "scene", name: m.name, selectedVersionId: m.version.id, versions: [m.version] };
      const id = q.rootCompositionId;
      q = { ...q, compositions: { ...q.compositions, [id]: ops.insertPlacement(q.compositions[id], main.id, m.pl) } };
    }
    return q;
  });
  if (!changed) return { error: "The clip could not be added." };
  const p = api.project();
  const last = made[made.length - 1];
  // P79: the agent's next edits of the last clip update its first version (mode "new"), not one version per call.
  session = clipVersion.versionSaveModeOf(p) === "new" ? { assetId: last.assetId, clipId: last.pl.id, versionId: last.version.id, at: Date.now() } : undefined;
  return made.map((m) => ({ clip: timelineReview.clipJson(p, findClip(p, m.pl.id)!), assetId: m.assetId }));
}

/** Scene Phase 7 (#362): a template and its overrides from a tool input -> the scene. */
function templateFromInput(a: Record<string, unknown>, api: ClipAgentApi): { doc: SceneDoc; report: TemplateReport } | { error: string } {
  if (typeof a.template !== "string" || !a.template) return { error: `Give "template": ${sceneTemplateList(api.project().sceneLibrary).map((t) => t.id).join(", ")} (list_scene_templates).` };
  const o: Record<string, unknown> = {};
  for (const k of ["name", "durationSec", "timeOfDay", "timeTo", "palette", "post", "characters", "blocking", "seed", "style"]) if (a[k] !== undefined) o[k] = a[k];
  const bad = templateOverridesProblem(o);
  if (bad) return { error: bad };
  return sceneFromTemplate(a.template, o as TemplateOverrides, api.project().sceneLibrary);
}
/** What use_template reports: the roles, cameras, shots, beats and counts — not the scene. */
function templateResult(doc: SceneDoc, r: TemplateReport): Record<string, unknown> {
  const warnings = validateScene(doc).filter((i) => i.level === "warning").length;
  return {
    template: r.template, roles: r.roles.map((x) => `${x.role}: ${x.id} (${x.character})`), cameras: r.cameras, shots: r.shots,
    objects: doc.objects.length, events: doc.events?.length ?? 0, ...(r.beats ? { beats: r.beats } : {}), ...(r.skipped ? { skipped: r.skipped } : {}),
    ...(r.notes.length ? { notes: r.notes } : {}), ...(warnings ? { warnings: `${warnings} (get_scene lists them)` } : {}),
  };
}

/** Scene Phase 4: a one-clip project that plays `doc` (stored under a temporary key) from scene time 0. */
function reviewProject(p: Project, pl: Placement, asset: Project["assets"][string], key: string, maxSec: number): Project {
  const root = p.compositions[p.rootCompositionId];
  const main = root.tracks.find((t) => t.placements.some((x) => x.id === pl.id)) ?? ops.mainTrack(root) ?? root.tracks[0];
  const version: AssetVersion = { id: "scene-review", createdAt: "", media: sceneMediaRef(key), provenance: { source: "import", inputs: [] } };
  // Pinned (versionId): the asset's selected version would otherwise win over source.versionId (versionOfPlacement),
  // and the stills would show the stored scene — its own shots — instead of this review copy (P112).
  const clip: Placement = { id: "scene-review", startTicks: 0, durationTicks: Math.max(1, secondsToTicks(maxSec)), sourceInTicks: 0, source: { kind: "assetVersion", assetId: asset.id, versionId: version.id }, versionId: version.id, clipType: "scene" };
  const tracks = root.tracks.map((t) => ({ ...t, hidden: false, muted: false, placements: t.id === main.id ? [clip] : [] }));
  return { ...p, assets: { ...p.assets, [asset.id]: { ...asset, versions: [...asset.versions, version] } }, compositions: { ...p.compositions, [root.id]: { ...root, tracks, subtitles: [] } } };
}

/** Scene Phase 4: render stills at `times` as a labelled contact sheet (the host draws it) and add brightness checks. */
async function reviewScene(api: ClipAgentApi, p: Project, pl: Placement, asset: Project["assets"][string], doc: SceneDoc, times: number[], checks: SceneCheck[], camera: string | undefined, clipId: string, maxWidth: number, out: (v: unknown) => string = json, guides: SceneGuide[] = []): Promise<ClipAgentResult> {
  if (!api.stills) return fail("Rendering stills isn't available here (open the project in the app); check_scene runs the checks without rendering.");
  const view: SceneDoc = camera ? setSceneShots(doc, [{ at: 0, camera }]) : doc;
  const key = `scene-review/${asset.id}/${newId("rev")}`;
  const proj = reviewProject(p, pl, asset, key, Math.max(...times) + 1);
  const cams = times.map((t) => camera ?? activeCameraAt(doc, t));
  const marked = times.map((t) => checks.some((c) => c.level === "warning" && Math.abs(c.at - t) < 1e-6));
  const r = await api.stills(proj, times.map((t) => secondsToTicks(t)), {
    sheetWidth: Math.max(320, Math.min(2048, Math.round(maxWidth))), labels: times.map((t, i) => `${i + 1}. ${t.toFixed(2)}s · ${cams[i]}`), marked, ...(guides.length ? { guides } : {}),
    extraBlobs: { [key]: new Blob([JSON.stringify(view)], { type: SCENE_MIME }) },
  });
  const all = [...checks];
  r.luma.forEach((l, i) => { const v = l && (lumaVerdict(l, times[i], cams[i]) ?? (out === json ? undefined : contrastVerdict(l, times[i], cams[i]))); if (v) all.push(v); });
  const warnings = all.filter((c) => c.level === "warning").length;
  return { ok: true, changed: false, ...(r.image ? { image: r.image } : {}), text: out({
    clipId, frames: times.map((t, i) => ({ index: i + 1, at: t, camera: cams[i], ...(r.luma[i] ? { luma: r.luma[i] } : {}) })), problems: all,
    summary: warnings ? `${warnings} problem${warnings === 1 ? "" : "s"} to fix; then review again.` : "No problems found by the checks; look at the sheet for composition and mood.",
  }) };
}

// ---------------------------------------------------------------- Scene Phase 8 (#363): one-call shots, text-first review

/**
 * Brightness and contrast of `doc` at `times` from tiny offscreen frames — no image goes back to the agent. Undefined
 * when the host can't render (tests, no app).
 */
async function measureLight(api: ClipAgentApi, p: Project, doc: SceneDoc, times: number[], at?: { pl: Placement; asset: Project["assets"][string] }): Promise<SceneCheck[] | undefined> {
  if (!api.stills || !times.length) return undefined;
  const asset = at?.asset ?? ({ id: "scene-measure", kind: "scene", name: "measure", versions: [] } as unknown as Project["assets"][string]);
  const pl = at?.pl ?? ({ id: "scene-measure" } as Placement);
  const key = `scene-review/${asset.id}/${newId("lum")}`;
  const proj = reviewProject(p, pl, asset, key, Math.max(...times) + 1);
  let r: Awaited<ReturnType<NonNullable<ClipAgentApi["stills"]>>>;
  try { r = await api.stills(proj, times.map((t) => secondsToTicks(t)), { sheetWidth: 160, labels: times.map((t) => `${t}s`), image: false, extraBlobs: { [key]: new Blob([JSON.stringify(doc)], { type: SCENE_MIME }) } }); } catch { return undefined; }
  const out: SceneCheck[] = [];
  r.luma.forEach((l, i) => {
    if (!l) return;
    const cam = activeCameraAt(doc, times[i]);
    const v = lumaVerdict(l, times[i], cam) ?? contrastVerdict(l, times[i], cam);
    if (v) out.push(v);
  });
  return out;
}

/** film_shot's light pass: measure, fix (`fixLight`), measure again (two rounds at most). */
async function lightPass(api: ClipAgentApi, p: Project, doc: SceneDoc): Promise<{ doc: SceneDoc; fixed: string[]; open: SceneCheck[]; measured: number }> {
  const times = reviewTimes(doc, 6);
  let d = doc, v = await measureLight(api, p, d, times);
  if (!v) return { doc, fixed: [], open: [], measured: 0 };
  const fixed: string[] = [];
  for (let round = 0; round < 2 && v.length; round++) {
    const f = fixLight(d, v, times);
    if (!f.fixed.length) break;
    d = f.doc; fixed.push(...f.fixed);
    v = (await measureLight(api, p, d, times)) ?? [];
  }
  return { doc: d, fixed, open: v, measured: times.length };
}

/** What film_shot reports: what was made, what it fixed and what it couldn't — a few lines. */
function shotResult(r: FilmShotReport, light: { fixed: string[]; open: SceneCheck[]; measured: number }): Record<string, unknown> {
  const fixed = [...r.fixed, ...light.fixed], open = [...r.open, ...light.open.map((c) => c.message)];
  return {
    made: r.made, shots: r.shots, ...(fixed.length ? { fixed } : {}), ...(open.length ? { open } : {}), ...(r.skipped?.length ? { skipped: r.skipped } : {}),
    review: open.length ? `${open.length} problem${open.length === 1 ? "" : "s"} left (open).` : `Clean: staging, framing, cuts and pacing checked in words${light.measured ? `, light measured on ${light.measured} frames` : ""}; no image needed.`,
  };
}

/** The film_shot input from a tool call. */
const SHOT_KEYS = ["template", "scene", "characters", "action", "camera", "mood", "durationSec", "subject", "seed", "name", "style"] as const;
function shotInput(a: Record<string, unknown>): FilmShotInput {
  const o: Record<string, unknown> = {};
  for (const k of SHOT_KEYS) if (a[k] !== undefined) o[k] = a[k];
  return o as FilmShotInput;
}

/** film_shot: build (pure), measure the light offscreen and fix it. */
async function filmShotDoc(a: Record<string, unknown>, api: ClipAgentApi, base: SceneDoc | undefined): Promise<{ doc: SceneDoc; info: Record<string, unknown> } | { error: string }> {
  const p = api.project();
  const r = filmShot(shotInput(a), { base, lib: p.sceneLibrary, aspect: p.settings.width / p.settings.height });
  if ("error" in r) return r;
  const light = await lightPass(api, p, r.doc);
  return { doc: light.doc, info: shotResult(r.report, light) };
}

/** film_sequence: every shot on one set with continuity; clips back to back, or the storyboard's scene shots. */
async function filmSequenceTool(a: Record<string, unknown>, api: ClipAgentApi, blobs: NonNullable<ClipAgentApi["blobs"]>, out: (v: unknown) => string): Promise<ClipAgentResult> {
  const p = api.project();
  const input = { ...shotInput(a), shots: a.shots } as FilmSequenceInput;
  let slots: { slotId: string; shotId: string; assetId?: string }[] | undefined;
  if (a.storyboard === true) {
    const b = p.storyboard;
    if (!b) return fail('No storyboard yet (create_storyboard), or give "shots".');
    const scene = b.order.map((id) => b.shots[id]).filter((x) => x && x.render === "scene" && x.clipSlot && b.slots[x.clipSlot]?.type === "scene");
    if (!scene.length) return fail('The storyboard has no 3D scene shots (render "scene" with a scene asset as "clip").');
    slots = scene.map((x) => ({ slotId: x.clipSlot!, shotId: x.id, assetId: b.slots[x.clipSlot!].assetId }));
    // The shot's own words are the action (the scene asset's brief describes the set, which the template gives).
    input.shots = scene.map((x): ShotLine => ({ action: x.prompt || x.description || b.slots[x.clipSlot!].prompt, ...(x.camera ? { camera: x.camera } : {}), ...(typeof x.durationSec === "number" ? { durationSec: x.durationSec } : {}), ...(x.title ? { name: x.title } : {}) }));
    // The shots' character references play the template's roles (the same people in every shot).
    if (input.characters === undefined) {
      const names = [...new Set(scene.flatMap((x) => x.slotIds.map((id) => b.slots[id]).filter((s) => s?.type === "character").map((s) => s!.name)))];
      if (names.length) input.characters = names;
    }
  } else if (a.storyboard !== undefined && a.storyboard !== false) return fail('"storyboard" must be true (film the storyboard 3D scene shots) or left out.');
  const seq = filmSequence(input, { lib: p.sceneLibrary, aspect: p.settings.width / p.settings.height });
  if ("error" in seq) return fail(seq.error);
  const docs: SceneDoc[] = [], lines: string[] = [], open: string[] = [];
  let measured = 0, fixes = 0;
  for (const [i, x] of seq.shots.entries()) {
    const light = await lightPass(api, p, x.doc);
    docs.push(light.doc); measured += light.measured;
    const res = shotResult(x.report, light);
    const nFixed = (res.fixed as string[] | undefined)?.length ?? 0;
    fixes += nFixed;
    lines.push(`${i + 1}. ${light.doc.durationSec}s ${x.report.shots}${nFixed ? `; fixed ${nFixed}` : ""}${x.report.skipped?.length ? `; skipped ${x.report.skipped.join(" ")}` : ""}`);
    for (const m of (res.open as string[] | undefined) ?? []) open.push(`${i + 1}: ${m}`);
  }
  const review = open.length ? `${open.length} problem${open.length === 1 ? "" : "s"} left (open).` : `Clean: every shot checked in words${measured ? `, light measured on ${measured} frames` : ""}; continuity carried from shot to shot.`;
  if (slots) {
    const keys: { slotId: string; key: string; versionId: string; doc: SceneDoc }[] = [];
    for (const [i, s] of slots.entries()) {
      const versionId = newId("ver"), key = `${s.assetId ?? newId("ast")}/${versionId}`;
      await blobs.put(key, new Blob([JSON.stringify(docs[i], null, 2)], { type: SCENE_MIME }));
      keys.push({ slotId: s.slotId, key, versionId, doc: docs[i] });
    }
    const changed = api.edit("AI: film storyboard sequence", (q) => keys.reduce((acc, k) => board.addStoryVersion(acc, { slot: k.slotId }, sceneMediaRef(k.key, k.doc), { versionId: k.versionId }), q));
    if (!changed) return fail("The sequence could not be stored.");
    return { ok: true, changed, text: out({ storyboardShots: slots.map((s) => s.shotId), shots: lines, ...(fixes ? { fixes } : {}), ...(open.length ? { open } : {}), review, next: "Send the storyboard to the timeline (or update it) to get the scene clips." }) };
  }
  const made = await createClips(api, blobs, docs.map((d) => ({ doc: d })), typeof a.atSec === "number" ? a.atSec : undefined, "Add 3D scene sequence");
  if ("error" in made) return fail(made.error);
  return { ok: true, changed: true, text: out({ clipIds: made.map((m) => m.clip.id), shots: lines, ...(fixes ? { fixes } : {}), ...(open.length ? { open } : {}), review }) };
}

/** Scene Phase 4: draft_scene_from_shot — a first-draft scene for a storyboard shot, merged with the current version. */
async function draftFromShot(a: Record<string, unknown>, api: ClipAgentApi, blobs: NonNullable<ClipAgentApi["blobs"]>): Promise<ClipAgentResult> {
  const p = api.project(), b = p.storyboard;
  if (!b) return fail('No storyboard yet. Create one (create_storyboard) with a shot that has render "scene".');
  const shotId = typeof a.shotId === "string" ? a.shotId : undefined, slotArg = typeof a.slotId === "string" ? a.slotId : undefined;
  if (!shotId && !slotArg) return fail('Give "shotId" (a shot with render "scene") or "slotId" (a scene asset).');
  let shot = shotId ? b.shots[shotId] : undefined;
  if (shotId && !shot) return fail(`No shot "${shotId}". Shots: ${b.order.join(", ")}.`);
  if (shot && shot.render !== "scene") return fail(`Shot "${shotId}" is not a 3D scene shot (render "${shot.render ?? "ai"}"). Set render "scene" with "clip" set to a scene asset first (update_shot).`);
  const slotId = slotArg ?? shot?.clipSlot;
  const slot = slotId ? b.slots[slotId] : undefined;
  if (!slot || slot.type !== "scene") return fail(slotArg ? `"${slotArg}" is not a scene asset.` : `Shot "${shotId}" has no scene asset ("clip"); give it one first.`);
  shot ??= b.order.map((id) => b.shots[id]).find((x) => x?.clipSlot === slot.id);
  if (a.brief !== undefined && (!a.brief || typeof a.brief !== "object" || Array.isArray(a.brief))) return fail('"brief" must be a stage_scene brief object.');
  if (a.blocking !== undefined && typeof a.blocking !== "string") return fail('"blocking" must be text.');
  const input = board.sceneDraftInput(p, slot.id, shot?.id);
  const draft = draftSceneFromShot(input, { ...(a.brief ? { brief: a.brief as StageBrief } : {}), ...(typeof a.blocking === "string" ? { blocking: a.blocking } : {}) });
  // The current version (if any) wins wherever ids match.
  let prev: SceneDoc | undefined;
  const sel = slot.assetId ? p.assets[slot.assetId] : undefined, v = sel?.versions.find((x) => x.id === sel.selectedVersionId);
  if (v && a.fresh !== true) {
    const blob = await blobs.get(v.media.blobKey);
    if (blob) prev = parseScene(await blobText(blob)).doc;
  }
  const merged = prev ? mergeSceneDraft(prev, draft.doc) : { doc: draft.doc, kept: [] as string[], added: draft.doc.objects.map((o) => o.id) };
  const errors = validateScene(merged.doc).filter((i) => i.level === "error");
  if (errors.length) return fail(`The draft would not be valid: ${errors.slice(0, 4).map((i) => `${i.path}: ${i.message}`).join(" ")}`);
  const versionId = newId("ver"), key = `${slot.assetId ?? newId("ast")}/${versionId}`;
  await blobs.put(key, new Blob([JSON.stringify(merged.doc, null, 2)], { type: SCENE_MIME }));
  const changed = api.edit(prev ? "AI: regenerate scene draft" : "AI: draft scene", (q) => board.addStoryVersion(q, { slot: slot.id }, sceneMediaRef(key, merged.doc), { versionId }));
  if (!changed) return fail("The draft could not be stored.");
  return { ok: true, changed, text: json({
    slotId: slot.id, ...(shot ? { shotId: shot.id } : {}), versionId, merged: !!prev, kept: merged.kept, added: merged.added,
    objects: merged.doc.objects.length, events: merged.doc.events?.length ?? 0, brief: draft.brief, blocking: draft.blocking,
    ...(draft.skipped.length ? { skipped: draft.skipped } : {}), ...(draft.notes.length ? { notes: draft.notes } : {}),
    next: "Send the storyboard to the timeline (or update it) to get the scene clip, then review_scene it and fix what it reports.",
  }) };
}

export async function runSceneTool(name: string, a: Record<string, unknown>, api: ClipAgentApi, toolOpts: SceneToolOptions = {}): Promise<ClipAgentResult> {
  const blobs = api.blobs;
  const legacy = toolOpts.results === "phase6";
  const out = legacy ? json : compact;
  if (!blobs) return fail("Scene tools need the project's media store (open the project in the app).");
  if (a.mode !== undefined && a.mode !== "new" && a.mode !== "replace") return fail('"mode" must be "new" or "replace".');

  if (name === "create_scene_clip") {
    if (a.durationSec !== undefined && !(typeof a.durationSec === "number" && a.durationSec > 0)) return fail('"durationSec" must be seconds > 0.');
    if (a.atSec !== undefined && !(typeof a.atSec === "number" && a.atSec >= 0)) return fail('"atSec" must be seconds ≥ 0.');
    const made = newSceneFromInput(a.scene, a.durationSec as number | undefined);
    if ("error" in made) return fail(made.error);
    const c = await createClip(api, blobs, made.doc, a);
    if ("error" in c) return fail(c.error);
    return { ok: true, changed: true, text: out({ clip: c.clip, assetId: c.assetId, objects: made.doc.objects.length, events: made.doc.events?.length ?? 0, ...(made.warnings.length ? { warnings: made.warnings } : {}) }) };
  }
  // Scene Phase 7 (#362): scene templates — a whole starting scene in one call.
  if (name === "list_scene_templates") {
    return { ok: true, changed: false, text: out({
      templates: sceneTemplateList(api.project().sceneLibrary).map((t) => ({ id: t.id, title: t.title, ...(t.from === "project" ? { from: "project" } : {}), roles: t.roles, cameras: t.cameras, ...(a.full === true ? { description: t.description, tags: t.tags } : {}) })),
      overrides: { timeOfDay: TIMES, timeTo: "a later time of day (the light changes over the clip)", palette: PALETTES, post: POSTS, characters: "names or { id?, name?, asset? (character asset id or \"mannequin\"), use? (a saved character) } filling the roles in order", blocking: "block_action text", durationSec: "seconds", seed: "re-seeds scatters", style: "a style preset: anime | painterly | arcane | storybook | diorama" },
      next: "use_template { template, …overrides } makes the clip (or replaces clipId's scene).",
    }) };
  }
  if (name === "use_template" && (a.clipId === undefined || a.clipId === "")) {
    const t = templateFromInput(a, api);
    if ("error" in t) return fail(t.error);
    if (a.atSec !== undefined && !(typeof a.atSec === "number" && a.atSec >= 0)) return fail('"atSec" must be seconds ≥ 0.');
    const c = await createClip(api, blobs, t.doc, { ...a, name: a.name ?? t.doc.name });
    if ("error" in c) return fail(c.error);
    return { ok: true, changed: true, text: out({ clipId: c.clip.id, assetId: c.assetId, ...templateResult(t.doc, t.report), next: "review_scene { clipId } to look at it; block_action / set_mood / use_asset to change it." }) };
  }
  // Scene Phase 8 (#363): one-call shots and sequences.
  if (name === "film_sequence") {
    if (a.atSec !== undefined && !(typeof a.atSec === "number" && a.atSec >= 0)) return fail('"atSec" must be seconds ≥ 0.');
    return filmSequenceTool(a, api, blobs, out);
  }
  if (name === "film_shot" && (a.clipId === undefined || a.clipId === "")) {
    if (a.atSec !== undefined && !(typeof a.atSec === "number" && a.atSec >= 0)) return fail('"atSec" must be seconds ≥ 0.');
    const f = await filmShotDoc(a, api, undefined);
    if ("error" in f) return fail(f.error);
    const c = await createClip(api, blobs, f.doc, { ...a, name: a.name ?? f.doc.name, durationSec: f.doc.durationSec });
    if ("error" in c) return fail(c.error);
    const pic = a.image === true ? await runSceneTool("review_scene", { clipId: c.clip.id }, api, toolOpts) : undefined;
    return { ok: true, changed: true, ...(pic?.image ? { image: pic.image } : {}), text: out({ clipId: c.clip.id, ...f.info }) };
  }
  // Scene Phase 4 (#353): presets need no clip; drafting works on the storyboard.
  if (name === "list_scene_presets") {
    const full = a.full !== false;
    return { ok: true, changed: false, text: out({
      presets: SCENE_PRESETS.map((x) => (full ? x : presetSummary(x))), setPieces: Object.keys(SET_PIECES), spots: STAGE_SPOTS, timesOfDay: TIMES_OF_DAY, palettes: SCENE_PALETTES, post: SCENE_POST_PRESETS,
    }) };
  }
  if (name === "draft_scene_from_shot") return draftFromShot(a, api, blobs);
  // Scene Phase 6 (#361): the shared asset library (search and project-level saves need no clip).
  if (name === "search_assets") return searchAssets(a, api);
  if (name === "save_asset" && (a.clipId === undefined || a.clipId === "")) return saveAsset(a, api, blobs, undefined);
  // Scene Phase 5 (#354): the asset library (the starter pack and CC0 sources need no clip).
  if (name === "list_scene_library" && (a.clipId === undefined || a.clipId === "")) {
    const lib = sceneLibrary(emptyScene());
    return { ok: true, changed: false, text: json({ starter: lib.starter.map(({ inScene: _x, ...s }) => (void _x, s)), sources: lib.sources, recipes: WORLD_RECIPES }) };
  }

  const clipId = typeof a.clipId === "string" ? a.clipId : "";
  const p = api.project();
  const pl = clipId ? findClip(p, clipId) : undefined;
  if (!pl) return fail(`No clip "${clipId}". Call get_timeline for clip ids (3D scene clips have type "scene"), or create_scene_clip.`);
  if (pl.clipType !== "scene") return fail(`Clip ${clipId} is a ${pl.clipType} clip; scene tools work on 3D scene clips (type "scene").`);
  const version = versionOfPlacement(p, pl), asset = p.assets[pl.source.assetId];
  if (!version || !asset) return fail(`Clip ${clipId} has no scene version.`);
  const blob = await blobs.get(version.media.blobKey);
  if (!blob) return fail(`The scene file of clip ${clipId} is missing.`);
  const parsed = parseScene(await blobText(blob));
  if (!parsed.doc) return fail(`The scene of clip ${clipId} can't be read: ${parsed.issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join(" ")}`);
  const doc = parsed.doc;
  const n = asset.versions.findIndex((v) => v.id === version.id) + 1;
  const versionInfo = { id: version.id, number: n, of: asset.versions.length };

  // Scene Phase 7 (#362): compact reads by default; detail expands one item; full: true gives what Phase 6 gave.
  if ((name === "get_scene" || name === "list_scene_objects") && a.detail !== undefined && a.detail !== null && !legacy) {
    const d = sceneDetail(doc, a.detail);
    return "error" in d && typeof d.error === "string" ? fail(d.error) : { ok: true, changed: false, text: out({ clipId, ...d }) };
  }
  if (name === "get_scene") {
    if (legacy || a.full === true) return { ok: true, changed: false, text: out({ clipId, assetId: asset.id, version: versionInfo, clipSec: { start: ticksToSeconds(pl.startTicks), length: ticksToSeconds(pl.durationTicks), sceneFrom: ticksToSeconds(pl.sourceInTicks) }, scene: sceneForAgent(doc), problems: validateScene(doc) }) };
    return { ok: true, changed: false, text: out({ clipId, version: `v${versionInfo.number} of ${versionInfo.of}`, clip: `${ticksToSeconds(pl.startTicks)}s +${ticksToSeconds(pl.durationTicks)}s${pl.sourceInTicks ? ` from scene ${ticksToSeconds(pl.sourceInTicks)}s` : ""}`, ...sceneBrief(doc, validateScene(doc)) }) };
  }
  if (name === "list_scene_library") return { ok: true, changed: false, text: out({ clipId, ...sceneLibrary(doc), recipes: WORLD_RECIPES, credits: [...sceneCredits(doc), ...sceneAssetCredits(doc, p.sceneLibrary)], assets: doc.assets ?? {} }) };
  if (name === "save_asset") return saveAsset(a, api, blobs, doc);
  if (name === "list_scene_objects") {
    if (legacy || a.full === true) return { ok: true, changed: false, text: out({ clipId, version: versionInfo, ...sceneObjectsForAgent(doc) }) };
    return { ok: true, changed: false, text: out({ clipId, ...sceneObjectsSummary(doc) }) };
  }
  if (name === "check_scene" || name === "review_scene") {
    const camera = typeof a.camera === "string" && a.camera ? a.camera : undefined;
    if (camera && !sceneCameraDefs(doc).some((c) => c.id === camera)) return fail(`No camera "${camera}". Cameras: ${sceneCameraDefs(doc).map((c) => c.id).join(", ")}.`);
    if (a.times !== undefined && !(Array.isArray(a.times) && a.times.every((t) => typeof t === "number" && Number.isFinite(t) && t >= 0))) return fail('"times" must be a list of scene seconds ≥ 0.');
    const count = typeof a.count === "number" ? Math.max(1, Math.min(24, Math.round(a.count))) : 6;
    const times = (Array.isArray(a.times) && a.times.length ? (a.times as number[]) : reviewTimes(doc, count)).slice(0, name === "review_scene" ? 24 : 72);
    // Scene Phase 8 (#363): the text-first review (framing, cuts, pacing on top of the staging checks); Phase 6
    // results keep Phase 4's checks only.
    const checks = legacy ? checkScene(doc, { times, aspect: p.settings.width / p.settings.height, camera }) : reviewShotText(doc, { times, aspect: p.settings.width / p.settings.height, camera });
    if (name === "check_scene") {
      if (legacy) return { ok: true, changed: false, text: out({ clipId, times, problems: checks, ...(checks.length ? {} : { note: "No problems found at these times." }) }) };
      // …and the light from tiny offscreen frames when the host can render (light: false skips it).
      const light = a.light !== false ? await measureLight(api, p, camera ? setSceneShots(doc, [{ at: 0, camera }]) : doc, times.slice(0, 24), { pl, asset }) : undefined;
      const all = [...checks, ...(light ?? [])];
      const warn = all.filter((c) => c.level === "warning").length;
      return { ok: true, changed: false, text: out({ clipId, times, problems: all.map(({ at, kind, level, camera: c, objects, message, fix }) => ({ at, kind, level, ...(c ? { camera: c } : {}), ...(objects?.length ? { objects } : {}), message, ...(fix ? { fix } : {}) })),
        summary: warn ? `${warn} problem${warn === 1 ? "" : "s"} to fix.` : `No problems${light ? "; light measured" : ""}${all.length ? " (notes only)" : ""}.` }) };
    }
    // P106: framing guides over the frames: guides (a list, true for the scene's or thirds + title safe), else the scene's own.
    let guides = sceneGuidesOf(doc);
    if (a.guides !== undefined) {
      const g = a.guides === true ? (guides.length ? guides : ["thirds", "title-safe"] as SceneGuide[]) : parseSceneGuides(a.guides);
      if ("error" in g) return fail(g.error);
      guides = g;
    }
    return reviewScene(api, p, pl, asset, doc, times, checks, camera, clipId, typeof a.maxWidth === "number" ? a.maxWidth : legacy ? 1280 : 640, out, guides);
  }
  // P105: one timeline clip per shot (the same scene asset; saving any of them updates all of them).
  if (name === "split_scene_shots") {
    const ranges = sceneShotRanges(doc);
    const r = splitSceneClipIntoShots(p, clipId, ranges);
    if (!r.ok) return fail(r.error);
    const changed = api.edit("Split scene into shots", (q) => { const x = splitSceneClipIntoShots(q, clipId, ranges, { ids: r.clips.slice(1), group: r.group }); if (!x.ok) throw new Error(x.error); return x.project; });
    if (!changed) return fail("The clip could not be split.");
    const after = api.project();
    const clips = r.clips.map((id, i) => { const x = findClip(after, id)!; return { id, shot: sceneShotLabel(x.sceneShot!, i + 1), atSec: ticksToSeconds(x.startTicks), lengthSec: ticksToSeconds(x.durationTicks), sceneFromSec: ticksToSeconds(x.sourceInTicks) }; });
    return { ok: true, changed, text: out({ clips, ...(r.note ? { note: r.note } : {}), next: "Each clip plays its shot of the same scene: edit the scene through any of them (every edit reaches all of them, and the clips are cut again when a shot moves); trim, reorder or add transitions per clip on the timeline." }) };
  }
  if (!isSceneEditTool(name) && name !== "apply_scene_edits" && name !== "use_template" && name !== "film_shot" && name !== "move_to_project_library") return fail(`Unknown tool ${name}.`);
  if (a.newVersion !== undefined && typeof a.newVersion !== "boolean") return fail('"newVersion" must be true or false.');

  const input = await withFiles(name, a);
  if ("error" in input && typeof input.error === "string" && Object.keys(input).length === 1) return fail(input.error);
  // Scene Phase 6 (#361): a Poly Haven asset ("polyhaven/<id>") is fetched into the project library on first use.
  for (const ref of polyHavenRefs(name, input as Record<string, unknown>)) {
    const got = await fetchPolyHaven(api, blobs, ref);
    if ("error" in got) return fail(got.error);
  }
  let r: { ok: true; doc: SceneDoc; info: Record<string, unknown>; warnings: string[] } | { ok: false; error: string };
  if (name === "film_shot") {
    // Scene Phase 8 (#363): film this clip's scene (or a template / brief in its place) as a new version.
    const f = await filmShotDoc(a, api, doc);
    if ("error" in f) return fail(f.error);
    r = { ok: true, doc: f.doc, info: f.info, warnings: [] };
  } else if (name === "use_template") {
    // Scene Phase 7 (#362): replace this clip's scene with a template's (a new version under the version rules).
    const t = templateFromInput(a, api);
    if ("error" in t) return fail(t.error);
    r = { ok: true, doc: t.doc, info: templateResult(t.doc, t.report), warnings: [] };
  } else if (name === "move_to_project_library") {
    // P110: embedded model files become project models (stored once); the scene refers to them under the same names.
    const only = Array.isArray(a.files) ? a.files.filter((x): x is string => typeof x === "string") : undefined;
    const plan = planMoveToLibrary(doc, api.project().sceneLibrary, only);
    if (!plan.moves.length) return fail(plan.skipped.length ? `Nothing moved: ${plan.skipped.map((s) => `${s.file}: ${s.why}`).join("; ")}` : "The scene has no embedded .glb or .vrm files: its models are already used by reference.");
    const entries: ProjectSceneAsset[] = [];
    for (const m of plan.moves) {
      if (m.reuse || !m.read) continue;
      const blobKey = `scene-library/${newId("mdl")}`;
      await blobs.put(blobKey, new Blob([m.read.bytes], { type: m.read.mime }));
      const e = moveEntry(m, blobKey);
      if (e) entries.push(e);
    }
    if (entries.length && !api.edit(`Library: ${entries.length} 3D model${entries.length === 1 ? "" : "s"} from the scene`, (q) => entries.reduce((acc, e) => setProjectSceneAsset(acc, e), q))) return fail("The models could not be added to the project library.");
    r = { ok: true, doc: plan.doc, info: { moved: plan.moves.map((m) => ({ file: m.file, id: m.id, ...(m.reuse ? { reused: true } : {}) })), ...(plan.skipped.length ? { skipped: plan.skipped } : {}) }, warnings: [] };
  } else if (name === "apply_scene_edits") {
    const b = applySceneEdits(doc, (input as Record<string, unknown>).edits, { lib: api.project().sceneLibrary });
    r = b.ok ? { ok: true, doc: b.doc, info: { edits: b.results.length, results: b.results }, warnings: b.warnings } : b;
  } else r = applySceneTool(name as Parameters<typeof applySceneTool>[0], doc, input as Record<string, unknown>, { lib: api.project().sceneLibrary });
  if (!r.ok) return fail(r.error);
  if (r.doc === doc) return { ok: true, changed: false, text: legacy ? json({ clipId, ...r.info, unchanged: true, version: versionInfo }) : out({ clipId, summary: "Nothing changed.", ...compactInfo(r.info) }) };
  const mode = (a.mode as clipVersion.VersionSaveMode | undefined) ?? clipVersion.versionSaveModeOf(p);
  const now = Date.now();
  // P79: in mode "new", later edits of the session's clip update the session's version (see the header).
  const s0 = session;
  const coalesce = mode === "new" && a.newVersion !== true && !!s0 && s0.assetId === asset.id && s0.clipId === clipId && s0.versionId === version.id && now - s0.at <= SCENE_SESSION_MS;
  const next = await store(blobs, asset.id, r.doc);
  // P105: a clip split into shots: the save reaches every shot clip and re-cuts them when the shot times changed.
  const shots = pl.sceneShot ? { shots: sceneShotRanges(r.doc) } : {};
  const opts = coalesce ? { mode: "replace" as const, remember: false, ...shots } : { mode, versionId: next.id, seed: next, remember: a.mode !== undefined, ...shots };
  const check = clipVersion.applyMediaFromClip(api.project(), clipId, next.media, opts);
  if (!check.ok) return fail(check.error);
  let shotNote: string | undefined;
  const changed = api.edit(`Scene: ${name}`, (q) => {
    const res = clipVersion.applyMediaFromClip(q, clipId, next.media, opts);
    if (!res.ok) throw new Error(res.error);
    shotNote = pl.sceneShot ? (res.note ?? "").split(/(?<=\.)\s+/).filter((x) => /shot clips/.test(x)).join(" ") || undefined : undefined;
    return res.project;
  });
  if (!changed) return fail("The edit could not be saved.");
  const after = api.project(), a2 = after.assets[asset.id], shown = versionOfPlacement(after, findClip(after, clipId)!);
  session = mode === "new" && shown ? { assetId: asset.id, clipId, versionId: shown.id, at: now } : undefined;
  const saved = coalesce ? "updated this session's version" : mode === "new" ? "new version" : "replaced the shown version";
  const info = { id: shown?.id, number: a2.versions.findIndex((v) => v.id === shown?.id) + 1, of: a2.versions.length, mode, saved };
  if (legacy) return { ok: true, changed, text: json({ clipId, ...r.info, ...(r.warnings.length ? { warnings: r.warnings } : {}), version: info }) };
  if (name === "film_shot") {
    const pic = a.image === true ? await runSceneTool("review_scene", { clipId }, api, toolOpts) : undefined;
    return { ok: true, changed, ...(pic?.image ? { image: pic.image } : {}), text: out({ clipId, ...r.info, version: `v${info.number} of ${info.of} (${info.saved})` }) };
  }
  // Scene Phase 7 (#362): only what changed — added / changed / removed ids and a one-line summary.
  let extra: Record<string, unknown> = compactInfo(r.info);
  if (name === "apply_scene_edits") {
    // Each edit's own result (its index in "edits", then e.g. a new object id or an event's index).
    const res = (r.info.results as Record<string, unknown>[]).map((x, k) => {
      const { tool, index, ...rest } = compactInfo(x);
      return { edit: k, tool, ...(index !== k || String(tool).endsWith("_scene_event") ? { index } : {}), ...rest };
    }).filter((x) => Object.keys(x).length > 2);
    extra = { edits: r.info.edits, ...(res.length ? { results: res } : {}) };
  }
  return { ok: true, changed, text: out({ clipId, ...diffOut(sceneDiff(doc, r.doc)), ...extra, ...(r.warnings.length ? { warnings: r.warnings } : {}), ...(shotNote ? { shotClips: shotNote } : {}), version: info }) };
}

// ---------------------------------------------------------------- Scene Phase 6 (#361): the shared asset library

/** search_assets: compact hits from the built-in set and the project library, or Poly Haven on demand. */
async function searchAssets(a: Record<string, unknown>, api: ClipAgentApi): Promise<ClipAgentResult> {
  const kinds = SCENE_ASSET_KINDS as readonly string[];
  const kind = a.kind;
  if (kind !== undefined && !(typeof kind === "string" && kinds.includes(kind)) && !(Array.isArray(kind) && kind.every((k) => kinds.includes(k as string)))) return fail(`"kind" must be one of ${SCENE_ASSET_KINDS.join(", ")} (or a list).`);
  if (a.tags !== undefined && !(Array.isArray(a.tags) && a.tags.every((t) => typeof t === "string"))) return fail('"tags" must be a list of words.');
  const limit = typeof a.limit === "number" ? a.limit : 20;
  if (a.source === "polyhaven") return searchPolyHaven(typeof a.query === "string" ? a.query : "", typeof kind === "string" ? kind : undefined, limit);
  if (a.source !== undefined && a.source !== "builtin" && a.source !== "project" && a.source !== "all") return fail('"source" must be builtin, project, all (default) or polyhaven.');
  const r = searchSceneAssets(api.project().sceneLibrary, { query: typeof a.query === "string" ? a.query : undefined, kind: kind as SceneAssetKind | undefined, tags: a.tags as string[] | undefined, style: typeof a.style === "string" ? a.style : undefined, source: a.source as "builtin" | "project" | "all" | undefined, limit });
  return { ok: true, changed: false, text: JSON.stringify({ ...r, ...(r.total > r.hits.length ? { more: r.total - r.hits.length } : {}), next: "use_asset { clipId, asset: id, at? } adds one (files load when drawn; nothing is copied into the scene)." }) };
}

/** Poly Haven's HDRIs and textures by words: ids as "polyhaven/<slug>". */
async function searchPolyHaven(query: string, kind: string | undefined, limit: number): Promise<ClipAgentResult> {
  if (kind !== undefined && kind !== "hdri" && kind !== "texture") return fail('Poly Haven has kind "hdri" and "texture" assets (models stay in the built-in set and your imports).');
  const r = await polyHavenSearch(query, kind, limit);
  if ("error" in r) return fail(r.error);
  return { ok: true, changed: false, text: JSON.stringify({ ...r, note: "CC0. use_asset { asset: \"polyhaven/<slug>\" } fetches it at 1K into the project library (once) with its credit." }) };
}

/** Asset refs in a tool input that name a Poly Haven asset (use_asset, also inside apply_scene_edits). */
function polyHavenRefs(name: string, a: Record<string, unknown>): string[] {
  const one = (x: Record<string, unknown>, tool: string) => (tool === "use_asset" && typeof x.asset === "string" && x.asset.startsWith("polyhaven/") ? [x.asset] : []);
  if (name === "apply_scene_edits" && Array.isArray(a.edits)) return a.edits.flatMap((e) => (e && typeof e === "object" ? one(e as Record<string, unknown>, String((e as Record<string, unknown>).tool)) : []));
  return one(a, name);
}

/** Fetch a Poly Haven HDRI (1K .hdr) or texture (1K diffuse .jpg) into the project library, once. */
async function fetchPolyHaven(api: ClipAgentApi, blobs: NonNullable<ClipAgentApi["blobs"]>, ref: string): Promise<{ ok: true } | { error: string }> {
  if (api.project().sceneLibrary?.[ref]) return { ok: true };
  const got = await polyHavenDownload(ref);
  if ("error" in got) return got;
  const blobKey = `scene-library/${newId("ast")}`;
  await blobs.put(blobKey, got.blob);
  const entry: ProjectSceneAsset = { ...got.entry, file: { ...got.entry.file, blobKey } };
  const changed = api.edit(`Library: ${entry.title}`, (p) => setProjectSceneAsset(p, entry));
  return changed ? { ok: true } : { error: "The asset could not be added to the project library." };
}

const dataUrlBytes = (dataUrl: string): { bytes: Uint8Array; mime: string } => {
  const mime = /^data:([^;,]*)[;,]/.exec(dataUrl)?.[1] || "application/octet-stream";
  const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, mime };
};

/** save_asset: a building block from a scene (character / location / rig), a file into the project library, or remove one. */
async function saveAsset(a: Record<string, unknown>, api: ClipAgentApi, blobs: NonNullable<ClipAgentApi["blobs"]>, doc: SceneDoc | undefined): Promise<ClipAgentResult> {
  const p0 = api.project();
  if (typeof a.remove === "string") {
    if (!p0.sceneLibrary?.[a.remove]) return fail(`No project asset "${a.remove}". search_assets { source: "project" } lists them.`);
    const id = a.remove;
    // P110: a model in use is never removed silently: the error names the scenes and saved blocks that use it.
    const read = await scanSceneRefs(p0, async (k) => { const b = await blobs.get(k).catch(() => undefined); return b ? blobText(b) : undefined; });
    const users = libraryAssetUsers(p0, id, read);
    if ((users.scenes.length || users.blocks.length || users.unknown.length) && a.force !== true) return fail(`${usageText(users, p0.sceneLibrary)} Those scenes would show it as a missing file. Pass "force": true only if the user confirmed.`);
    const changed = api.edit("Remove from library", (p) => removeProjectSceneAsset(p, id));
    return { ok: true, changed, text: JSON.stringify({ removed: id }) };
  }
  const kind = a.kind as SceneAssetKind | undefined;
  if (!kind || !(SCENE_ASSET_KINDS as readonly string[]).includes(kind)) return fail(`"kind" must be one of ${SCENE_ASSET_KINDS.join(", ")}.`);
  const title = typeof a.name === "string" && a.name.trim() ? a.name.trim().slice(0, 80) : undefined;
  if (!title) return fail('Give "name" (e.g. "Ana", "the tavern"): scenes use the asset by it.');
  const tags = Array.isArray(a.tags) ? a.tags.filter((t): t is string => typeof t === "string").slice(0, 12) : undefined;
  const existing = Object.values(p0.sceneLibrary ?? {}).find((x) => x.title.toLowerCase() === title.toLowerCase() && x.kind === kind);
  const id = existing?.id ?? projectAssetId(p0.sceneLibrary, title);
  const now = new Date().toISOString();
  if (kind === "template") {
    // Scene Phase 7 (#362): the whole scene as a project template (its embedded models and images go to the library once).
    if (!doc) return fail('Give "clipId": a template is saved from a 3D scene clip.');
    const t = templateFromScene(doc, p0.sceneLibrary);
    const files: ProjectSceneAsset[] = [];
    for (const e of t.embedded) {
      const { bytes, mime } = dataUrlBytes(e.dataUrl);
      const blobKey = `scene-library/${newId("ast")}`;
      await blobs.put(blobKey, new Blob([bytes], { type: mime }));
      const fileKind: SceneAssetKind = /\.hdr$/i.test(e.file) ? "hdri" : /\.(jpe?g|png|webp)$/i.test(e.file) ? "texture" : "model";
      files.push({ id: e.id, title: e.title ?? e.file, kind: fileKind, license: e.license ?? "as in the scene it came from", ...(e.author ? { author: e.author } : {}), ...(e.source ? { source: e.source } : {}), file: { blobKey, name: e.file, mime, bytes: bytes.length }, createdAt: now });
    }
    const entry: ProjectSceneAsset = { id, title, kind, ...(tags ? { tags } : {}), license: "project template (its files keep their own licences)", block: { scene: t.scene }, createdAt: now };
    const changed = api.edit(`Library: save template "${title}"`, (p) => [...files, entry].reduce((q, x) => setProjectSceneAsset(q, x), p));
    if (!changed) return fail("The template could not be saved.");
    const roles = t.scene.objects.filter((o) => o.character).map((o) => o.id);
    return { ok: true, changed, text: JSON.stringify({ id, name: title, kind, replaced: !!existing, objects: t.scene.objects.length, roles, ...(files.length ? { importedFiles: files.map((f) => f.id) } : {}), next: `use_template { template: "${title}", characters?, timeOfDay?, ... } starts a scene from it.` }) };
  }
  if (kind === "character" && !a.file || kind === "location" || kind === "rig") {
    if (!doc) return fail(`Give "clipId": a ${kind} is saved from a 3D scene clip (or a character from a "file").`);
    const objects = Array.isArray(a.objects) ? a.objects.filter((x): x is string => typeof x === "string") : typeof a.objectId === "string" ? [a.objectId] : undefined;
    const b = blockFromScene(doc, kind, { objects, camera: typeof a.camera === "string" ? a.camera : undefined }, p0.sceneLibrary);
    if ("error" in b) return fail(b.error);
    // Embedded files go to the library once; the block refers to them by id.
    const files: ProjectSceneAsset[] = [];
    for (const e of b.embedded) {
      const { bytes, mime } = dataUrlBytes(e.dataUrl);
      const blobKey = `scene-library/${newId("ast")}`;
      await blobs.put(blobKey, new Blob([bytes], { type: mime }));
      const fileKind: SceneAssetKind = /\.hdr$/i.test(e.file) ? "hdri" : /\.(jpe?g|png|webp)$/i.test(e.file) ? "texture" : "model";
      files.push({ id: e.id, title: e.title ?? e.file, kind: fileKind, license: e.license ?? "as in the scene it came from", ...(e.author ? { author: e.author } : {}), ...(e.source ? { source: e.source } : {}), file: { blobKey, name: e.file, mime, bytes: bytes.length }, createdAt: now });
    }
    const entry: ProjectSceneAsset = { id, title, kind, ...(tags ? { tags } : {}), license: "project building block (its files keep their own licences)", block: b.block, createdAt: now };
    const changed = api.edit(`Library: save ${kind} "${title}"`, (p) => [...files, entry].reduce((q, x) => setProjectSceneAsset(q, x), p));
    if (!changed) return fail("The asset could not be saved.");
    return { ok: true, changed, text: JSON.stringify({ id, name: title, kind, replaced: !!existing, objects: b.block.objects?.map((o) => o.id), cameras: b.block.cameras?.map((c) => c.id), files: Object.keys(b.block.assets ?? {}), ...(files.length ? { importedFiles: files.map((f) => f.id) } : {}), next: `use_asset { clipId, asset: "${title}", at? } places it in any scene of this project.` }) };
  }
  // A file into the project library (models, characters, clips, textures, HDRIs).
  const f = await resolveFile(a.file, true);
  if (!f || typeof f !== "object" || "error" in (f as object)) return fail((f as { error?: string } | undefined)?.error ?? 'Give "file" { url } or { name, dataUrl }.');
  const file = f as { name?: string; dataUrl?: string };
  if (typeof file.name !== "string" || typeof file.dataUrl !== "string" || !file.dataUrl.startsWith("data:")) return fail('"file" must be { url } or { name, dataUrl }.');
  const { bytes, mime } = dataUrlBytes(file.dataUrl);
  const blobKey = `scene-library/${newId("ast")}`;
  const entry: ProjectSceneAsset = {
    id, title, kind, ...(tags ? { tags } : {}), license: typeof a.license === "string" ? a.license : "",
    ...(typeof a.author === "string" ? { author: a.author } : {}), ...(typeof a.source === "string" ? { source: a.source } : {}),
    file: { blobKey, name: file.name, mime, bytes: bytes.length }, ...(typeof a.clip === "string" ? { clip: a.clip } : {}), ...(typeof a.size === "number" ? { size: a.size } : {}), createdAt: now,
  };
  const why = projectAssetProblem(entry);
  if (why) return fail(why);
  await blobs.put(blobKey, new Blob([bytes], { type: mime }));
  const changed = api.edit(`Library: ${title}`, (p) => setProjectSceneAsset(p, entry));
  return { ok: true, changed, text: JSON.stringify({ id, name: title, kind, kb: Math.round(bytes.length / 1024), next: `use_asset { clipId, asset: "${id}" } uses it in any scene (the file is stored once).` }) };
}
