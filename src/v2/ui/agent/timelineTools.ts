/**
 * P12-REVIEW: the WebMCP timeline tools. Schemas and the model checks live in domain/timelineReview; this runs the
 * edits as engine commands (each call = ONE undo step labelled with the tool name, returning the clip) and the checks
 * that need decoded media: frame capture / contact sheet (an offline Player, same path as export), black frames and
 * audio clipping / silence (the export audio mix).
 */
import { audioClipAsset } from "../audioClipAsset";
import { runSamplerPackTool } from "./samplerPackTools";
import { runModelTool } from "./modelTools";
import { readSceneRefs } from "../../persistence";
import { blobText } from "../AssetPreview";
import { bindingRefsOf } from "../CleanupDialog";
import { captureFrameAt, storePickedFrame } from "../storyboard/frameCapture";
import { lumaStats, captions, cleanup, clipVersion, DEFAULT_SOURCE, INPUT_TYPES, readManifest, resolveSource, versionOf, codePresetId, codeRoleIssue, transitions, audioOutputOf, board, chain, edit as editDomain, mergeLayer, ops, promote, findPlacement, slip, subs, newId, audioClipPrompt, parseAudioClip, runtimeAiLinks, panToAzimuth, positionErrors, secondsToTicks, TICKS_PER_SECOND, timelineReview, text as T, words as W, samplerRefIssues, withPackFallbacks, type Placement, type Project } from "../../domain";

import { getPreset, listPresets } from "../../registry";
import { tracking, sourceAt, ticksToSeconds, masking, motion, storyPaths, type Box, type MotionTrack, type NamedTrack, type TrackMask } from "../../domain";
import { drawGuides, type SceneGuide } from "../../domain";
import { makeTrackAnalyse, nearestIndex, rangeTrack, trackTicks } from "../trackAnalyse";

/** P39: the analyser track_clip uses (tests swap it; jsdom can't decode video). */
export const trackAnalyser = { make: makeTrackAnalyse };
/** Positions of tracker `trackId` of clip `id` on the canvas every `every` seconds across its range (found:false = no position). */
function trackRows(p: Project, id: string, trackId: string, every: number) {
  const pl = findPlacement(p.compositions[p.rootCompositionId], id)!.placement, tr = tracking.tracksOf(pl).find((t) => t.id === trackId)!, out: Record<string, number | boolean>[] = [];
  const step = Math.max(1, Math.round(every * TICKS_PER_SECOND)), r = (v: number) => Math.round(v * 1000) / 1000, sp = tracking.trackSpan(pl, tr);
  for (let t = sp.start; t < sp.end; t += step) {
    const q = tracking.trackPosAt(p, pl, t, tr);
    out.push(q ? { t: r(ticksToSeconds(t)), found: q.conf >= tracking.UNSTABLE_CONF, x: r(q.x + 0.5), y: r(q.y + 0.5), width: r(q.width), height: r(q.height), scale: r(q.scale), conf: q.conf } : { t: r(ticksToSeconds(t)), found: false });
  }
  return out;
}
/** fromSec / toSec of a tool call as a timeline range inside clip `pl` (default `def` or the whole clip). */
function rangeOfArgs(a: Record<string, unknown>, pl: Placement, def?: { start: number; end: number }): { from: number; to: number } | string {
  const num = (k: string) => (typeof a[k] === "number" && Number.isFinite(a[k]) ? secondsToTicks(a[k] as number) : undefined);
  const from = num("fromSec") ?? def?.start ?? pl.startTicks, to = num("toSec") ?? def?.end ?? pl.startTicks + pl.durationTicks;
  if (from < pl.startTicks - 1 || to > pl.startTicks + pl.durationTicks + 1) return '"fromSec" / "toSec" must lie inside the clip.';
  if (!(to - from >= TICKS_PER_SECOND / 10)) return 'The range must be at least 0.1 s ("toSec" after "fromSec").';
  return { from: Math.max(pl.startTicks, from), to: Math.min(pl.startTicks + pl.durationTicks, to) };
}
import { cmd, type Command, type Engine } from "../../engine";
import { agentToolOwner, clipPropFits, clipToolFits, clipTypeOf, PLUGIN_HOST_TOOL_NAMES } from "../../clipTypes";
import { runPluginTool } from "./pluginTools";
import { runAttachTool, runImportStoryboard, type MediaIO } from "./mediaTools";
import type { BlobStore } from "../../ports";
import type { ClipAgentApi } from "../../clipTypes";
import { ExportVideoFrames, Player, audioPlan, exportDuration, mixAudio } from "../../render";

export type McpContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface TimelineResult { ok: boolean; text: string; image?: { data: string; mimeType: string }; changed: boolean }

/** Renders frames like export; injectable for tests (jsdom has no canvas). */
export interface FrameSource {
  /** Draw the frame at `ticks` into a fresh canvas `width` px wide; returns the canvas. */
  frames(project: Project, ticksList: number[], width: number): Promise<HTMLCanvasElement[]>;
  /** The export audio mix (undefined = no audio). */
  audio(project: Project): Promise<{ channels: Float32Array[]; sampleRate: number } | undefined>;
  /** P15: grab one frame of a video blob at `sec` as a PNG (default: captureFrameAt; injectable for tests). */
  videoFrame?(video: Blob, sec: number): Promise<{ blob: Blob; width: number; height: number; atSec: number }>;
  /** Mean luma 0..255 of a frame (default: meanLuma). */
  luma?(c: HTMLCanvasElement): number;
}

const still = { kind: "wall" as const, now: () => 0 };
/** Scene Phase 4: columns of a contact sheet of `n` frames. */
const sheetCols = (n: number) => Math.max(1, Math.ceil(Math.sqrt(n * 1.3)));
/** Scene Phase 4: frames → one captioned contact sheet (JPEG) and each frame's brightness. */
function stillsSheet(frames: HTMLCanvasElement[], labels: string[], marked: boolean[], image = true, guides: readonly SceneGuide[] = []): { image?: { data: string; mimeType: string }; luma: ({ mean: number; dark: number; bright: number; contrast?: number } | undefined)[] } {
  const luma = frames.map((f) => { try { const g = f.getContext("2d"); return g ? lumaStats(g.getImageData(0, 0, f.width, f.height).data, image ? 7 : 2) : undefined; } catch { return undefined; } });
  // Scene Phase 8 (#363): the text-first review measures brightness and contrast only (no sheet).
  if (!frames.length || !image) return { luma };
  const cols = sheetCols(frames.length), cellW = frames[0].width, cellH = frames[0].height, label = 18, rows = Math.ceil(frames.length / cols);
  const sheet = document.createElement("canvas"); sheet.width = cols * cellW; sheet.height = rows * (cellH + label);
  const g = sheet.getContext("2d");
  if (!g) return { luma };
  g.fillStyle = "#111"; g.fillRect(0, 0, sheet.width, sheet.height); g.font = "13px system-ui, sans-serif"; g.textBaseline = "middle";
  frames.forEach((f, i) => {
    const x = (i % cols) * cellW, y = Math.floor(i / cols) * (cellH + label);
    g.drawImage(f, x, y);
    if (guides.length) drawGuides(g, guides, x, y, cellW, cellH); // P106: after the light was measured
    g.fillStyle = marked[i] ? "#ffb347" : "#eee"; g.fillText(`${labels[i] ?? ""}${marked[i] ? " ⚠" : ""}`, x + 4, y + cellH + label / 2);
  });
  const data = jpeg(sheet);
  return { ...(data ? { image: { data, mimeType: "image/jpeg" } } : {}), luma };
}
/** Scene Phase 4: a media store that serves `extra` blobs first (a scene under review), the rest from `blobs`. */
function withExtraBlobs(blobs: BlobStore, extra: Record<string, Blob>): BlobStore {
  const w = Object.create(blobs) as BlobStore;
  w.get = (k: string) => (k in extra ? Promise.resolve(extra[k]) : blobs.get(k));
  return w;
}
export function playerFrameSource(blobs: BlobStore): FrameSource {
  return {
    async frames(project, ticksList, width) {
      const w = Math.max(16, Math.round(width)), h = Math.max(16, Math.round((w * project.settings.height) / project.settings.width));
      const player = new Player(project, blobs, still as never);
      const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
      player.canvas = canvas; player.offline = true; player.exportVideo = new ExportVideoFrames((k) => blobs.get(k));
      const out: HTMLCanvasElement[] = [];
      try {
        for (const t of ticksList) {
          await player.renderAt(t);
          const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d")?.drawImage(canvas, 0, 0); out.push(c);
        }
      } finally { player.dispose(); }
      return out;
    },
    async audio(project) {
      const secs = exportDuration(project), plan = audioPlan(project);
      if (secs <= 0 || !plan.length) return undefined;
      const buf = await mixAudio(plan, secs, blobs, undefined, audioOutputOf(project));
      if (!buf) return undefined;
      return { channels: Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)), sampleRate: buf.sampleRate };
    },
  };
}

function blobBase64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}
const jpeg = (c: HTMLCanvasElement, q = 0.8) => String(c.toDataURL("image/jpeg", q) ?? "").replace(/^data:image\/jpeg;base64,/, "");
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const fmtT = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

/** Mean luma (0..255) of a canvas, sampled on a small grid. */
export function meanLuma(c: HTMLCanvasElement): number {
  const ctx = c.getContext("2d"); if (!ctx) return 255;
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let sum = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 16) { sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; n++; }
  return n ? sum / n : 255;
}

/** Clipping runs (|sample| ≥ 0.999) and silences (RMS < -60 dBFS for ≥ 2 s) in the mix. */
export function audioIssues(a: { channels: Float32Array[]; sampleRate: number }): timelineReview.LintIssue[] {
  const out: timelineReview.LintIssue[] = [], sr = a.sampleRate, len = a.channels[0]?.length ?? 0;
  const win = Math.max(1, Math.round(sr * 0.1)), clipAt: number[] = [];
  let silentFrom = -1;
  const flush = (end: number) => { if (silentFrom >= 0 && (end - silentFrom) / sr >= 2) out.push({ kind: "audio-silence", severity: "info", atSec: Math.round((silentFrom / sr) * 10) / 10, message: `Silence from ${fmtT(silentFrom / sr)} to ${fmtT(end / sr)}.` }); silentFrom = -1; };
  for (let s = 0; s < len; s += win) {
    let sq = 0, clip = false; const e = Math.min(len, s + win);
    for (const ch of a.channels) for (let i = s; i < e; i++) { const v = ch[i]; sq += v * v; if (v >= 0.999 || v <= -0.999) clip = true; }
    const rms = Math.sqrt(sq / ((e - s) * a.channels.length));
    if (clip && (!clipAt.length || s / sr - clipAt[clipAt.length - 1] > 1)) clipAt.push(s / sr);
    if (rms < 0.001) { if (silentFrom < 0) silentFrom = s; } else flush(s);
  }
  flush(len);
  for (const t of clipAt.slice(0, 20)) out.push({ kind: "audio-clipping", severity: "warning", atSec: Math.round(t * 10) / 10, message: `Audio clips (peaks at full scale) around ${fmtT(t)}: lower the volume of the clips there.` });
  return out;
}

const PROP_KEYS = new Set(["id", "volume", "transform", "effect", "fades", "speed", "blend", "text", "position", "positionKeys", "pan", "trackPosition", "audioOutput"]);
const TF_RANGE: Record<string, [number, number]> = { x: [-2, 2], y: [-2, 2], scale: [0.05, 10], rotation: [-360, 360], opacity: [0, 1] };
const numIn = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const ids = (k: Parameters<typeof listPresets>[0]) => listPresets(k).map((d) => d.id).join(", ");

/** P13: why set_clip_props input is invalid for this clip (empty = valid). Never clamps silently. */
export function clipPropsErrors(a: Record<string, unknown>, pl: Placement): string[] {
  const e: string[] = [];
  for (const k of Object.keys(a)) if (!PROP_KEYS.has(k)) e.push(`Unknown property "${k}" (use volume, transform, effect, fades, speed, blend, text, position, positionKeys, pan, trackPosition, audioOutput).`);
  if ("volume" in a && !numIn(a.volume, 0, 2)) e.push(`"volume" must be a number from 0 to 2 (got ${JSON.stringify(a.volume)}).`);
  if ("speed" in a && !numIn(a.speed, 0.25, 4)) e.push(`"speed" must be a number from 0.25 to 4 (got ${JSON.stringify(a.speed)}).`);
  if ("transform" in a && a.transform !== null) {
    if (!a.transform || typeof a.transform !== "object") e.push('"transform" must be an object { x, y, scale, rotation, opacity, crop } or null.');
    else for (const [k, v] of Object.entries(a.transform as Record<string, unknown>)) {
      if (k === "crop") { if (!v || typeof v !== "object" || Object.entries(v).some(([ck, cv]) => !["l", "t", "r", "b"].includes(ck) || !numIn(cv, 0, 0.95))) e.push('"transform.crop" must be { l, t, r, b } with each 0 to 0.95.'); }
      else if (!TF_RANGE[k]) e.push(`Unknown transform field "${k}" (use x, y, scale, rotation, opacity, crop).`);
      else if (!numIn(v, ...TF_RANGE[k])) e.push(`"transform.${k}" must be a number from ${TF_RANGE[k][0]} to ${TF_RANGE[k][1]} (got ${JSON.stringify(v)}).`);
    }
  }
  if ("effect" in a) {
    const fx = a.effect as { preset?: unknown; params?: unknown } | null;
    if (!clipPropFits(pl, "effect")) e.push(`"effect" only applies to effect clips (clip ${pl.id} is ${pl.clipType}); add an effect clip over it instead.`);
    else if (!fx || typeof fx !== "object") e.push('"effect" must be { preset, params }.');
    else {
      const id = fx.preset === undefined ? pl.effect?.preset : fx.preset;
      const d = typeof id === "string" ? getPreset("videoEffect", id) : undefined;
      if (!d) e.push(`Unknown effect preset ${JSON.stringify(fx.preset)}. Use one of: ${ids("videoEffect")}.`);
      else if (fx.params !== undefined) {
        if (!fx.params || typeof fx.params !== "object") e.push('"effect.params" must be an object.');
        else for (const [k, v] of Object.entries(fx.params as Record<string, unknown>)) {
          const sp = d.params.find((x) => x.key === k);
          if (!sp) e.push(`Effect "${d.id}" has no param "${k}" (params: ${d.params.map((x) => x.key).join(", ") || "none"}).`);
          else if (sp.type === "number" && !numIn(v, sp.min, sp.max)) e.push(`"effect.params.${k}" must be a number from ${sp.min} to ${sp.max} (got ${JSON.stringify(v)}).`);
          else if (sp.type === "select" && !sp.options.includes(v as string)) e.push(`"effect.params.${k}" must be one of ${sp.options.join(", ")}.`);
          else if ((sp.type === "color" || sp.type === "string") && typeof v !== "string") e.push(`"effect.params.${k}" must be a string.`);
        }
      }
    }
  }
  if ("fades" in a) {
    const f = a.fades as Record<string, unknown> | null;
    if (!f || typeof f !== "object" || Object.entries(f).some(([k, v]) => !["inSec", "outSec"].includes(k) || !numIn(v, 0, Infinity))) e.push('"fades" must be { inSec, outSec } with seconds of 0 or more.');
  }
  if ("blend" in a && !(a.blend === "" || (typeof a.blend === "string" && getPreset("blend", a.blend)))) e.push(`Unknown blend ${JSON.stringify(a.blend)}. Use "" (normal) or one of: ${ids("blend")}.`);
  if ("text" in a) {
    if (!clipPropFits(pl, "text")) e.push(`"text" only applies to text clips (clip ${pl.id} is ${pl.clipType}).`);
    else if (!a.text || typeof a.text !== "object") e.push('"text" must be an object like { text, size, color }.');
    else { const t = a.text as Record<string, unknown>; if ("size" in t && !numIn(t.size, 0.005, 1)) e.push('"text.size" must be a share of the frame height from 0.005 to 1.'); if ("text" in t && typeof t.text !== "string") e.push('"text.text" must be a string.'); }
  }
  // P14-SPATIAL: sound position (clips with sound only), track default and project output.
  const soundy = clipTypeOf(pl).caps.sound;
  for (const k of ["position", "positionKeys", "pan", "trackPosition"]) if (k in a && !soundy) e.push(`"${k}" only applies to clips with sound (clip ${pl.id} is ${pl.clipType}).`);
  if ("pan" in a && "position" in a) e.push('Give "pan" or "position", not both.');
  if ("pan" in a && !numIn(a.pan, -1, 1)) e.push(`"pan" must be a number from -1 (left) to 1 (right) (got ${JSON.stringify(a.pan)}).`);
  if ("position" in a && a.position !== null) e.push(...positionErrors('"position"', a.position));
  if ("trackPosition" in a && a.trackPosition !== null) e.push(...positionErrors('"trackPosition"', a.trackPosition));
  if ("positionKeys" in a && a.positionKeys !== null) {
    if (!Array.isArray(a.positionKeys)) e.push('"positionKeys" must be a list of { t: seconds from the clip start, azimuth, distance } or null.');
    else a.positionKeys.forEach((k, i) => { e.push(...positionErrors(`"positionKeys[${i}]"`, k, false)); if (!k || typeof k !== "object" || !numIn((k as { t?: unknown }).t, 0, Infinity)) e.push(`"positionKeys[${i}].t" must be seconds from the clip start, 0 or more.`); });
  }
  if ("audioOutput" in a) {
    const o = a.audioOutput as Record<string, unknown> | null;
    if (!o || typeof o !== "object" || !["stereo", "binaural"].includes(o.mode as string) || Object.keys(o).some((k) => !["mode", "environment"].includes(k)) || (o.environment !== undefined && !["room", "outdoor"].includes(o.environment as string)))
      e.push('"audioOutput" must be { mode: "stereo" | "binaural", environment?: "room" | "outdoor" } (whole project).');
  }
  return e;
}

const fail = (text: string): TimelineResult => ({ ok: false, text, changed: false });
const rootOf = (p: Project) => p.compositions[p.rootCompositionId];

export async function runTimelineTool(engine: Engine, source: FrameSource | undefined, name: string, input: unknown, hasBlob?: (key: string) => boolean, blobs?: BlobStore, io?: MediaIO): Promise<TimelineResult> {
  const a = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const project = () => engine.getState().project;
  const n = (k: string) => (typeof a[k] === "number" && Number.isFinite(a[k]) ? (a[k] as number) : undefined);
  const s = (k: string) => (typeof a[k] === "string" && a[k] ? (a[k] as string) : undefined);
  const clip = (id: string) => { const f = findPlacement(rootOf(project()), id); return f && timelineReview.clipJson(project(), f.placement, f.track); };
  const needClip = (): string | TimelineResult => { const id = s("id") ?? s("clipId"); if (!id || !findPlacement(rootOf(project()), id)) return fail(`No clip "${id ?? ""}". Call get_timeline for clip ids.`); return id; };
  const rangeOf = (pl: Placement, def?: { start: number; end: number }) => rangeOfArgs(a, pl, def);
  const edit = (cmds: Command | Command[], id: string | string[]): TimelineResult => {
    const changed = engine.dispatch(cmds, name);
    const ids = Array.isArray(id) ? id : [id];
    const clips = ids.map(clip).filter(Boolean);
    return { ok: true, changed, text: changed ? JSON.stringify(clips.length === 1 ? clips[0] : clips, null, 1) : `No change. ${JSON.stringify(clips)}` };
  };
  switch (name) {
    case "list_sampler_packs": case "import_sampler_pack": case "delete_sampler_pack": return runSamplerPackTool(engine, name, a, blobs, io);
    // P110: 3D models in the project media library.
    case "list_project_models": case "import_model": case "delete_model": case "new_scene_with_models": return runModelTool(engine, name, a, blobs, io);
    case "get_timeline": return { ok: true, changed: false, text: JSON.stringify(timelineReview.timelineJson(project()), null, 1) };
    // P62 (#312): media and storyboard JSON from URLs, without driving the UI.
    case "attach_asset_version": case "attach_asset_versions": return runAttachTool(engine, blobs, name, a, io);
    case "import_storyboard": return runImportStoryboard(engine, a, io, blobs);
    case "capture_frame": {
      const t = n("timeSec"); if (t === undefined) return fail('"timeSec" is required.');
      if (!source) return fail("Frame capture isn't available here.");
      const [c] = await source.frames(project(), [secondsToTicks(Math.max(0, t))], clamp(n("maxWidth") ?? 640, 64, 1280));
      return { ok: true, changed: false, text: `Frame at ${t}s (${c.width}×${c.height}).`, image: { data: jpeg(c), mimeType: "image/jpeg" } };
    }
    case "capture_shot_frame": {
      const b = project().storyboard; if (!b) return fail("No storyboard yet.");
      const target = s("shotId"), from = s("frameOf");
      const candidates = s("slotId") ? [s("slotId")!] : target && b.shots[target] ? b.shots[target].slotIds.filter((id) => b.slots[id]?.source.type === "frameOf" && (!from || (b.slots[id].source as { shotId: string }).shotId === from)) : [];
      if (!candidates.length) return fail(target && !b.shots[target] ? `No shot "${target}".` : "No frameOf reference matches. Give the target \"shotId\" (and \"frameOf\" when it has several), or \"slotId\".");
      if (candidates.length > 1) return fail(`Shot "${target}" has several frame references (${candidates.join(", ")}). Give "frameOf" or "slotId".`);
      const slotId = candidates[0], slot = b.slots[slotId];
      if (slot?.source.type !== "frameOf") return fail(`"${slotId}" is not a frameOf reference.`);
      if (!blobs) return fail("Frame capture isn't available here.");
      const st = board.frameRefState(project(), slotId);
      const srcShot = b.shots[st.sourceShot];
      const v = srcShot && st.currentVersionId ? board.versionsOf(project(), srcShot).find((x) => x.id === st.currentVersionId) : undefined;
      if (!v) return fail(`Generate shot ${b.order.indexOf(st.sourceShot) + 1} ("${st.sourceShot}") first: it has no clip to take the frame from.`);
      const video = await blobs.get(v.media.blobKey); if (!video) return fail("The source clip's file is missing from this device.");
      const fr = await (source?.videoFrame ?? captureFrameAt)(video, n("atSec") ?? st.atSec ?? 0);
      const { media, frameRef } = await storePickedFrame(blobs, slotId, st.sourceShot, v.id, fr, fr.atSec);
      const changed = engine.dispatch(cmd.addStoryVersion({ slot: slotId }, media, { frameRef }), name);
      const data = await blobBase64(fr.blob);
      return { ok: true, changed, text: JSON.stringify({ slotId, ...frameRef, width: fr.width, height: fr.height, state: board.frameRefState(engine.getState().project, slotId).state }, null, 1), image: { data, mimeType: "image/png" } };
    }
    case "contact_sheet": {
      if (!source) return fail("Frame capture isn't available here.");
      const dur = exportDuration(project()); if (dur <= 0) return fail("The timeline is empty.");
      const iv = n("interval"), count = clamp(Math.round(iv ? dur / iv : n("count") ?? 12), 1, 36);
      const times = Array.from({ length: count }, (_, i) => (iv ? i * iv : ((i + 0.5) * dur) / count)).filter((x) => x < dur);
      const sheetW = clamp(n("maxWidth") ?? 1280, 320, 2048), cols = Math.ceil(Math.sqrt(times.length * 1.3)), cellW = Math.floor(sheetW / cols);
      const frames = await source.frames(project(), times.map(secondsToTicks), cellW);
      const cellH = frames[0]?.height ?? cellW, rows = Math.ceil(frames.length / cols), label = 18;
      const sheet = document.createElement("canvas"); sheet.width = cols * cellW; sheet.height = rows * (cellH + label);
      const ctx = sheet.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#111"; ctx.fillRect(0, 0, sheet.width, sheet.height); ctx.font = "13px system-ui, sans-serif"; ctx.textBaseline = "middle";
        frames.forEach((f, i) => { const x = (i % cols) * cellW, y = Math.floor(i / cols) * (cellH + label); ctx.drawImage(f, x, y); ctx.fillStyle = "#eee"; ctx.fillText(`${fmtT(times[i])}  (${times[i].toFixed(2)}s)`, x + 4, y + cellH + label / 2); });
      }
      return { ok: true, changed: false, text: `Contact sheet: ${frames.length} frames, ${cols} per row, at ${times.map((x) => x.toFixed(2)).join(", ")} s.`, image: { data: jpeg(sheet), mimeType: "image/jpeg" } };
    }
    case "review_lint": {
      const p = project(), issues = timelineReview.reviewLint(p, { minClipSec: n("minClipSec"), hasBlob });
      if (a.media !== false && source) {
        const dur = exportDuration(p);
        if (dur > 0) {
          const step = Math.max(0.5, dur / 40), times: number[] = [];
          for (let t = step / 2; t < dur; t += step) times.push(t);
          const frames = await source.frames(p, times.map(secondsToTicks), 96);
          let last = -10;
          const lum = source.luma ?? meanLuma;
          // P35: placeholders are black by design (review_lint already lists them).
          const holes = rootOf(p).tracks.flatMap((t) => t.placements.filter((x) => x.placeholder)).map((x) => [x.startTicks / TICKS_PER_SECOND, (x.startTicks + x.durationTicks) / TICKS_PER_SECOND] as const);
          const inHole = (t: number) => holes.some(([a, b]) => t >= a && t < b);
          frames.forEach((f, i) => { if (inHole(times[i])) return; if (lum(f) < 6 && times[i] - last > step * 1.5) { issues.push({ kind: "black-frame", severity: "warning", atSec: Math.round(times[i] * 100) / 100, message: `Black frame at ${fmtT(times[i])}.` }); last = times[i]; } else if (lum(f) < 6) last = times[i]; });
        }
        try { const au = await source.audio(p); if (au) issues.push(...audioIssues(au)); } catch (e) { issues.push({ kind: "missing-asset", severity: "warning", message: `Couldn't decode the audio mix: ${(e as Error).message}` }); }
      }
      issues.sort((x, y) => (x.atSec ?? -1) - (y.atSec ?? -1));
      return { ok: true, changed: false, text: issues.length ? `${issues.length} issue(s):\n${JSON.stringify(issues, null, 1)}` : "No issues found." };
    }
    case "move_clip": {
      const id = needClip(); if (typeof id !== "string") return id;
      const t = n("startSec"); if (t === undefined) return fail('"startSec" is required.');
      const f = findPlacement(rootOf(project()), id)!, tr = s("trackId") ?? f.track.id;
      const dest = rootOf(project()).tracks.find((x) => x.id === tr);
      if (!dest) return fail(`No track "${tr}".`);
      if (dest.kind !== f.track.kind) return fail(`Track ${tr} is a ${dest.kind} track; clip ${id} needs a ${f.track.kind} track.`);
      return edit(cmd.movePlacement(id, tr, secondsToTicks(Math.max(0, t))), id);
    }
    case "trim_clip": {
      const id = needClip(); if (typeof id !== "string") return id;
      const t = n("atSec"), edge = a.edge; if (t === undefined || (edge !== "left" && edge !== "right")) return fail('"edge" (left|right) and "atSec" are required.');
      return edit(cmd.trimPlacement(id, edge, secondsToTicks(t), a.ripple === true), id);
    }
    case "import_subtitles": {
      const text = s("text"); if (!text) return fail('"text" is required.');
      const list = subs.parseSrt(text);
      if (!list.length) return fail("No subtitles found: each cue needs a 00:00:01,000 --> 00:00:03,000 timing line.");
      const dest = s("trackId");
      if (dest && !rootOf(project()).tracks.some((t) => t.id === dest && t.kind === "text")) return fail(`No text track "${dest}".`);
      const changed = engine.dispatch(cmd.importSrtLayer(list, dest), "import_subtitles");
      return { ok: changed, changed, text: JSON.stringify({ imported: list.length, ...(dest ? { trackId: dest } : {}) }) };
    }
    case "add_blank_clip": {
      const where = a.track === "main" || a.track === "overlay" ? a.track : undefined;
      if (!where) return fail('"track" must be "main" or "overlay".');
      const at = n("atSec"); if (at === undefined) return fail('"atSec" is required.');
      const color = s("color"); if (!cmd.isHexColor(color)) return fail('"color" must be #rrggbb, e.g. "#000000".');
      const d = n("durationSec"); if (d !== undefined && !(d > 0)) return fail('"durationSec" must be more than 0.');
      const id = newId("plc");
      return edit(cmd.addBlankClip(secondsToTicks(Math.max(0, at)), color, where, d !== undefined ? secondsToTicks(d) : undefined, id), id);
    }
    case "add_code_effect": {
      const assetId = s("assetId") ?? "";
      const bad = codeRoleIssue(project(), assetId, "effect"); if (bad) return fail(bad);
      const at = n("atSec"); if (at === undefined) return fail('"atSec" is required.');
      const d = n("durationSec"); if (d !== undefined && !(d > 0)) return fail('"durationSec" must be more than 0.');
      const scope = s("applyTo"); if (scope !== undefined && scope !== "main" && scope !== "all") return fail('"applyTo" must be "main" or "all".');
      const id = newId("plc");
      const start = secondsToTicks(Math.max(0, at));
      const cmds: Command[] = [cmd.addEffectClip(start, codePresetId(assetId), undefined, id)];
      if (d !== undefined) cmds.push(cmd.trimPlacement(id, "right", start + secondsToTicks(d)));
      if (scope === "all") cmds.push(cmd.setEffectScope(id, "all"));
      return edit(cmds, id);
    }
    case "set_code_transition": {
      const id = needClip(); if (typeof id !== "string") return id;
      const assetId = s("assetId") ?? "";
      const bad = codeRoleIssue(project(), assetId, "transition"); if (bad) return fail(bad);
      const root = rootOf(project()), hit = findPlacement(root, id)!;
      if (hit.track.id !== ops.mainTrack(root)?.id) return fail(`Code transitions run on main-track cuts; clip ${id} is on another track.`);
      if (!transitions.previousAdjacent(hit.track, hit.placement)) return fail(`Clip ${id} doesn't start a cut: no clip on the main track ends where it starts.`);
      const d = n("durationSec"); if (d !== undefined && !(d > 0)) return fail('"durationSec" must be more than 0.');
      return edit(cmd.setTransition(id, { kind: codePresetId(assetId), durationTicks: secondsToTicks(d ?? 0.5) }), id);
    }
    case "set_clip_input": {
      const id = needClip(); if (typeof id !== "string") return id;
      const pl = findPlacement(rootOf(project()), id)!.placement;
      if (!clipToolFits(pl, name)) return fail(`Clip ${id} is not a code (html) clip.`);
      const input = s("input") ?? "";
      const v = versionOf(project(), pl.source), blob = v && blobs ? await blobs.get(v.media.blobKey).catch(() => undefined) : undefined;
      const decl = blob ? readManifest(await blobText(blob)).inputs?.[input] : undefined;
      if (!decl || !(INPUT_TYPES as readonly string[]).includes(decl.type)) return fail(`Clip ${id} has no input "${input}". Its manifest "inputs" declares the references (type "graphic", "audio" or "tracker").`);
      const raw = s("source");
      if (raw === undefined || raw === "") return edit(cmd.setClipInput(id, input, undefined), id);
      const r = resolveSource(project(), raw, decl.type);
      if ("error" in r) return fail(r.error);
      return edit(cmd.setClipInput(id, input, r.source === DEFAULT_SOURCE[decl.type] ? undefined : r.source), id);
    }
    case "rename_track": {
      const tid = s("trackId") ?? "", name = (s("name") ?? "").trim();
      if (!rootOf(project()).tracks.some((t) => t.id === tid)) return fail(`No track "${tid}". Call get_timeline for track ids.`);
      if (!name || name.length > 40) return fail('"name" must be 1-40 characters.');
      if (!engine.dispatch(cmd.renameTrack(tid, name), "rename_track")) return fail("Could not rename the track.");
      return { ok: true, changed: true, text: JSON.stringify({ track: { id: tid, name } }) };
    }
    case "track_clip": {
      const id = needClip(); if (typeof id !== "string") return id;
      const pl = findPlacement(rootOf(project()), id)!.placement;
      if (!tracking.canTrack(pl)) return fail(`Clip ${id} is not a video clip (only video clips can be tracked; not freeze frames).`);
      const r = a.region as Partial<Box> | undefined, bad = tracking.boxIssue(r);
      if (bad) return fail(bad);
      const mask = s("mask"); if (mask && mask !== "inside" && mask !== "outside") return fail('"mask" must be "inside" or "outside".');
      const followers = Array.isArray(a.followers) ? a.followers.map(String) : [];
      for (const f of followers) { const fp = findPlacement(rootOf(project()), f)?.placement; if (!fp) return fail(`No clip "${f}".`); if (!tracking.canFollow(fp)) return fail(`Clip ${f} can't follow (only text, photo, overlay and code clips).`); }
      const old = s("trackId") ? tracking.pickTrack(pl, s("trackId")) : undefined;
      if (typeof old === "string") return fail(old);
      const range = rangeOf(pl); if (typeof range === "string") return fail(range);
      const v = versionOf(project(), pl.source);
      if (!blobs || !v) return fail("Tracking needs the clip's video on this device.");
      const at = n("atSec") !== undefined ? secondsToTicks(n("atSec")!) : range.from;
      if (at < range.from || at >= range.to) return fail('"atSec" must be inside the tracker range (fromSec–toSec).');
      const span = { from: sourceAt(pl, range.from), to: sourceAt(pl, range.to - 1) + 1 };
      const ticks = trackTicks(project(), pl, span), start = nearestIndex(ticks, sourceAt(pl, at));
      let res0: MotionTrack;
      try { res0 = await trackAnalyser.make(() => blobs.get(v.media.blobKey))(ticks, start, r as Box, () => undefined, { cancelled: false }); } catch (e) { return fail((e as Error).message || "Tracking failed."); }
      const nm = old ?? { ...tracking.nextTrackName(pl), ...(s("name") ? { name: s("name")! } : {}) };
      const tr: NamedTrack = { ...res0, id: nm.id, name: nm.name, inS: span.from, outS: span.to, ...(mask ? { mask: mask as TrackMask } : {}) };
      const res = edit(cmd.commitTrack(id, tr, followers, at), [id, ...followers]);
      if (!res.ok) return res;
      const unstable = tr.samples.filter((x) => x.conf < tracking.UNSTABLE_CONF).length, lost = tr.samples.filter((x) => x.lost).length;
      return { ...res, text: JSON.stringify({ clipId: id, trackId: tr.id, name: tr.name, frames: tr.samples.length, unstable, lost, followers, mask: mask ?? null, positions: trackRows(project(), id, tr.id, 1).slice(0, 8) }) };
    }
    case "get_track": {
      const id = needClip(); if (typeof id !== "string") return id;
      const tr = tracking.pickTrack(findPlacement(rootOf(project()), id)!.placement, s("trackId")); if (typeof tr === "string") return fail(tr);
      const every = n("everySec") ?? 0.5; if (!(every >= 0.04)) return fail('"everySec" must be at least 0.04.');
      return { ok: true, changed: false, text: JSON.stringify({ clipId: id, trackId: tr.id, name: tr.name, positions: trackRows(project(), id, tr.id, every) }) };
    }
    case "attach_track": {
      const id = needClip(); if (typeof id !== "string") return id;
      const tid = s("targetId") ?? "", target = findPlacement(rootOf(project()), tid)?.placement;
      if (!target) return fail(`No clip "${tid}".`);
      const tr = tracking.pickTrack(target, s("trackId")); if (typeof tr === "string") return fail(tr);
      const f = findPlacement(rootOf(project()), id)!.placement;
      if (f.id === tid) return fail("A clip can't follow itself.");
      if (!tracking.canFollow(f)) return fail(`Clip ${id} can't follow (only text, photo, overlay and code clips; give a code effect a "track" input instead).`);
      const sp = tracking.trackSpan(target, tr);
      if (f.startTicks >= sp.end || sp.start >= f.startTicks + f.durationTicks) return fail(`Clip ${id} must overlap the range of ${tr.name} on ${tid} in time.`);
      const at = n("atSec") !== undefined ? secondsToTicks(n("atSec")!) : Math.max(sp.start, f.startTicks);
      return edit(cmd.attachTrack(id, tid, at, { scale: a.scale !== false }, tr.id), id);
    }
    case "set_track_mask": {
      const id = needClip(); if (typeof id !== "string") return id;
      const m = s("mask"); if (m !== "inside" && m !== "outside" && m !== "off") return fail('"mask" must be "inside", "outside" or "off".');
      const tr = tracking.pickTrack(findPlacement(rootOf(project()), id)!.placement, s("trackId")); if (typeof tr === "string") return fail(tr);
      return edit(cmd.setTrackMask(id, m === "off" ? undefined : m, tr.id), id);
    }
    case "set_track_range": {
      const id = needClip(); if (typeof id !== "string") return id;
      const pl = findPlacement(rootOf(project()), id)!.placement;
      const tr = tracking.pickTrack(pl, s("trackId")); if (typeof tr === "string") return fail(tr);
      const cmds: Command[] = [];
      if (n("fromSec") !== undefined || n("toSec") !== undefined) {
        const range = rangeOf(pl, tracking.trackSpan(pl, tr)); if (typeof range === "string") return fail(range);
        const inS = sourceAt(pl, range.from), outS = sourceAt(pl, range.to - 1) + 1;
        let next = tracking.withRange(tr, inS, outS);
        if (tracking.missingRanges(tr, inS, outS).length) {
          const v = versionOf(project(), pl.source);
          if (!blobs || !v) return fail("Extending a tracker needs the clip's video on this device.");
          try { next = await rangeTrack(trackAnalyser.make(() => blobs.get(v.media.blobKey)), project(), pl, tr, inS, outS); } catch (e) { return fail((e as Error).message || "Tracking failed."); }
        }
        cmds.push(cmd.commitTrack(id, next));
      }
      const name = s("name"); if (name) cmds.push(cmd.renameTracker(id, tr.id, name));
      if (!cmds.length) return fail('Pass fromSec / toSec and/or name.');
      const res = edit(cmds, id); if (!res.ok) return res;
      const now = tracking.pickTrack(findPlacement(rootOf(project()), id)!.placement, tr.id) as NamedTrack, sp = tracking.trackSpan(pl, now);
      return { ...res, text: JSON.stringify({ clipId: id, trackId: now.id, name: now.name, fromSec: ticksToSeconds(sp.start), toSec: ticksToSeconds(sp.end), frames: now.samples.length }) };
    }
    case "list_unused_assets": {
      const plan = cleanup.cleanupPlan(project(), blobs ? await bindingRefsOf(project(), blobs) : [], blobs ? await readSceneRefs(project(), blobs) : undefined);
      return { ok: true, changed: false, text: JSON.stringify({ unused: plan.unused.map((u) => ({ assetId: u.assetId, name: u.name, kind: u.kind })), oldVersions: plan.oldVersions.map((o) => ({ assetId: o.assetId, versionId: o.versionId, name: o.name, version: o.index + 1, createdAt: o.createdAt })), ...(plan.packs.length ? { instrumentPacks: plan.packs.map((k) => ({ packId: k.packId, name: k.name, kb: Math.round(k.bytes / 1024) })) } : {}), ...(plan.models.length ? { models: plan.models.map((m) => ({ id: m.id, title: m.title, kind: m.kind, kb: Math.round(m.bytes / 1024) })) } : {}) }) };
    }
    case "delete_assets": {
      const ids = Array.isArray(a.assetIds) ? a.assetIds.filter((x): x is string => typeof x === "string") : [];
      const vs = Array.isArray(a.versions) ? a.versions.filter((x): x is { assetId: string; versionId: string } => !!x && typeof x === "object" && typeof (x as { assetId?: unknown }).assetId === "string" && typeof (x as { versionId?: unknown }).versionId === "string") : [];
      const packs = Array.isArray(a.samplerPacks) ? a.samplerPacks.filter((x): x is string => typeof x === "string").map((x) => x.replace(/^asset:/, "")) : [];
      const models = Array.isArray(a.models) ? a.models.filter((x): x is string => typeof x === "string") : [];
      if (!ids.length && !vs.length && !packs.length && !models.length) return fail('Pass "assetIds", "versions", "samplerPacks" and/or "models" from list_unused_assets.');
      const refs = blobs ? await bindingRefsOf(project(), blobs) : [];
      const sceneRefs = blobs ? await readSceneRefs(project(), blobs) : undefined;
      const plan = cleanup.cleanupPlan(project(), refs, sceneRefs);
      const badA = ids.filter((id) => !plan.unused.some((u) => u.assetId === id));
      const badV = vs.filter((v) => !plan.oldVersions.some((o) => o.assetId === v.assetId && o.versionId === v.versionId));
      const badP = packs.filter((id) => !plan.packs.some((k) => k.packId === id));
      const badM = models.filter((id) => !plan.models.some((m) => m.id === id));
      if (badA.length || badV.length || badP.length || badM.length) return fail(`Not removable (missing, in use, or the selected version): ${[...badA, ...badV.map((v) => `${v.assetId}/${v.versionId}`), ...badP.map((id) => `asset:${id}`), ...badM].join(", ")}. Call list_unused_assets.`);
      if (!engine.dispatch(cmd.cleanupProject(ids, vs, refs, packs, models, sceneRefs), "delete_assets")) return fail("Nothing was removed.");
      return { ok: true, changed: true, text: JSON.stringify({ removedAssets: ids.length, removedVersions: vs.length, ...(packs.length ? { removedInstrumentPacks: packs.length } : {}), ...(models.length ? { removedModels: models.length } : {}) }) };
    }
    case "set_blank_color": {
      const id = needClip(); if (typeof id !== "string") return id;
      if (!clipToolFits(findPlacement(rootOf(project()), id)!.placement, name)) return fail(`Clip ${id} is not a blank clip.`);
      const color = s("color"); if (!cmd.isHexColor(color)) return fail('"color" must be #rrggbb.');
      return edit(cmd.setBlankColor(id, color), id);
    }
    case "audio_prompt": {
      const brief = s("brief"); if (!brief) return fail('"brief" is required.');
      const d = n("durationSec");
      return { ok: true, changed: false, text: audioClipPrompt({ name: s("name") || "Sound", brief, durationSec: d && d > 0 ? d : undefined, specUrl: runtimeAiLinks().audioClipSpec }) };
    }
    case "create_audio": {
      const raw = a.json; if (raw === undefined) return fail('"json" is required.');
      const r = parseAudioClip(typeof raw === "string" ? raw : JSON.stringify(raw));
      if (!r.ok) return fail(`Audio clip JSON rejected: ${r.issues.filter((i) => i.level === "error").map((i) => `${i.path ? `${i.path}: ` : ""}${i.message}`).join("; ")}`);
      // #347: a project pack the project doesn't have is an error here (in the editor the track plays its fallback).
      const packIssues = samplerRefIssues(r.clip, project().samplerPacks);
      if (packIssues.length) return fail(`Audio clip JSON rejected: ${packIssues.map((i) => `${i.path}: ${i.message}`).join("; ")} list_sampler_packs lists the packs; import_sampler_pack adds one.`);
      if (!blobs) return fail("Audio can only be created in the editor (no media store here).");
      const asset = await audioClipAsset(blobs, withPackFallbacks(r.clip, project().samplerPacks));
      const at = Math.max(0, n("atSec") ?? 0);
      const id = newId("plc");
      return edit([cmd.importAsset(asset), cmd.addAssetToTimeline(asset.id, secondsToTicks(at), undefined, id)], id);
    }
    case "slip_clip": {
      const id = needClip(); if (typeof id !== "string") return id;
      const t = n("inSec"); if (t === undefined) return fail('"inSec" is required.');
      const f = findPlacement(rootOf(project()), id)!;
      if (!slip.slipKind(f.placement)) return fail(`Clip ${id} has no source range to slip (images, text, freeze frames and effects cannot slip).`);
      return edit(cmd.slipClip(id, secondsToTicks(Math.max(0, t)), a.moveLinked === true), id);
    }
    case "replace_clip_asset": {
      const id = needClip(); if (typeof id !== "string") return id;
      const assetId = s("assetId"); if (!assetId) return fail('"assetId" is required.');
      const onShort = a.onShort === "shorten" || a.onShort === "hold" ? a.onShort : undefined;
      const fit = a.fit === "trim" || a.fit === "full" ? a.fit : undefined;
      const inSec = n("inSec");
      const ripple = a.ripple === true;
      const mode = a.mode === "replace" || a.mode === "new" ? a.mode : undefined;
      // P58/P59: a storyboard shot's main-track clip gets the asset as a new (or replaced) version pinned to this clip.
      const story = slip.storyTargetOf(project(), id), pick = story && slip.replaceVersion(project(), assetId);
      if (story && pick) {
        const want = project().assets[assetId]?.kind, have = project().assets[findPlacement(rootOf(project()), id)!.placement.source.assetId]?.kind;
        if (want !== have) return fail(`Asset ${assetId} is ${want ?? "missing"}; clip ${id} needs ${have}.`);
        const applyOpts: clipVersion.ApplyMediaOpts = { fit, inSec, ripple, mode: mode ?? "new" };
        const r = clipVersion.applyMediaFromClip(project(), id, pick.media, applyOpts);
        if (!r.ok) return fail(r.error);
        const res = edit(cmd.addStoryVersionFromClip(id, pick.media, applyOpts), id);
        return r.note ? { ...res, text: `${res.text}\n${r.note}` } : res;
      }
      if (mode) {
        const media = slip.replaceVersion(project(), assetId)?.media;
        if (!media) return fail(`Asset ${assetId} has no media to apply.`);
        const r = clipVersion.applyMediaFromClip(project(), id, media, { fit, inSec, ripple, mode });
        if (!r.ok) return fail(r.error);
        const res = edit(cmd.addStoryVersionFromClip(id, media, { fit, inSec, ripple, mode }), id);
        return r.note ? { ...res, text: `${res.text}\n${r.note}` } : res;
      }
      const r = slip.replaceClipAsset(project(), id, assetId, onShort);
      if (!r.ok) return fail(r.needsChoice ? `${r.error} Call again with onShort: "shorten" (clip ends with the new source) or "hold" (keep the length and freeze the last frame).` : r.error);
      return edit(cmd.replaceClipAsset(id, assetId, onShort), id);
    }
    case "split_clip": {
      const id = needClip(); if (typeof id !== "string") return id;
      const t = n("atSec"), pl = findPlacement(rootOf(project()), id)!.placement;
      if (t === undefined) return fail('"atSec" is required.');
      const at = secondsToTicks(t);
      if (at <= pl.startTicks || at >= pl.startTicks + pl.durationTicks) return fail(`${t}s is not inside clip ${id} (${pl.startTicks / 120000}s–${(pl.startTicks + pl.durationTicks) / 120000}s).`);
      const nid = newId("plc");
      return edit(cmd.splitPlacement(id, at, nid), [id, nid]);
    }
    case "promote_overlay": {
      const id = s("clipId"), comp = rootOf(project());
      if (!id || !findPlacement(comp, id)) return fail(`No clip "${id ?? ""}". Call get_timeline for clip ids.`);
      if (!promote.canPromote(comp, id)) return fail(`Clip ${id} is not a video, image or HTML clip on an overlay track.`);
      const mode = a.mode === undefined ? "replace" : a.mode, position = a.position;
      if (mode !== "replace" && mode !== "insert") return fail('"mode" must be "replace" or "insert".');
      if (position !== undefined && position !== "before" && position !== "after") return fail('"position" must be "before" or "after".');
      const opts = { mode, position, keepTransform: a.keepTransform !== false } as promote.PromoteOptions;
      const { plan } = promote.promoteOverlay(comp, id, opts);
      if (plan.inside && !position) return fail(`Clip ${id} starts inside main clip ${plan.inside.id} (${plan.inside.startTicks / 120000}s–${plan.inside.endTicks / 120000}s): call again with position "before" or "after".`);
      const changed = engine.dispatch(cmd.promoteOverlay(id, opts), name);
      const main = ops.mainTrack(rootOf(project()));
      return { ok: true, changed, text: JSON.stringify({ notes: plan.notes, mainTrack: main?.placements.map((x) => clip(x.id)) }, null, 1) };
    }
    case "merge_layer_up": {
      const id = s("trackId"), comp = rootOf(project()), target = s("targetTrackId");
      if (!id || !comp.tracks.some((t) => t.id === id)) return fail(`No track "${id ?? ""}". Call get_timeline for track ids.`);
      let plan: mergeLayer.MergePlan;
      try { plan = mergeLayer.planMergeUp(comp, id, target); } catch (err) { return fail(err instanceof Error ? err.message : String(err)); }
      const conflicts = plan.conflicts.map((c) => ({ clipId: c.incomingId, overlaps: c.existingIds, startSec: c.startTicks / 120000, endSec: c.endTicks / 120000 }));
      const r = a.resolve, ok = (v: unknown) => typeof v === "string" && (mergeLayer.MERGE_RESOLVES as string[]).includes(v);
      if (r !== undefined && !ok(r) && !(r && typeof r === "object" && !Array.isArray(r) && Object.values(r).every(ok))) return fail(`"resolve" must be one of ${mergeLayer.MERGE_RESOLVES.join(", ")} or { clipId: one of them }.`);
      const resolve = r as mergeLayer.MergeOptions["resolve"];
      const missing = plan.conflicts.filter((c) => !(typeof resolve === "string" || (resolve && (resolve as Record<string, string>)[c.incomingId]))).map((c) => c.incomingId);
      if (a.dryRun === true || missing.length) {
        const text = JSON.stringify({ source: plan.source.id, target: plan.target.id, conflicts }, null, 1);
        return a.dryRun === true ? { ok: true, changed: false, text } : fail(`Clips ${missing.join(", ")} overlap clips on ${plan.target.id}: call again with "resolve" (${mergeLayer.MERGE_RESOLVES.join(" | ")}, or per clip). ${text}`);
      }
      const changed = engine.dispatch(cmd.mergeLayerUp(id, { targetTrackId: target, resolve }), name);
      const t = rootOf(project()).tracks.find((x) => x.id === plan.target.id);
      return { ok: true, changed, text: JSON.stringify({ target: plan.target.id, removed: id, clips: t?.placements.map((x) => clip(x.id)) }, null, 1) };
    }
    case "delete_clip": {
      const ids = Array.isArray(a.ids) ? a.ids.filter((x): x is string => typeof x === "string") : [];
      const missing = ids.filter((x) => !findPlacement(rootOf(project()), x));
      if (!ids.length || missing.length) return fail(`No clip ${missing.join(", ") || "given"}. Call get_timeline for clip ids.`);
      const changed = engine.dispatch(cmd.deleteClips(ids, a.ripple === true), name);
      return { ok: true, changed, text: changed ? `Deleted ${ids.join(", ")}.` : "No change." };
    }
    case "set_clip_props": {
      const id = needClip(); if (typeof id !== "string") return id;
      // P13: every value is checked first; one bad value fails the whole call (nothing changes) with the reason.
      const bad = clipPropsErrors(a, findPlacement(rootOf(project()), id)!.placement);
      if (bad.length) return fail(`set_clip_props changed nothing: ${bad.join(" ")}`);
      const cmds: Command[] = [];
      const v = n("volume"); if (v !== undefined) cmds.push(cmd.setPlacementVolume(id, v));
      if (a.transform === null) cmds.push(cmd.setTransform(id, null));
      else if (a.transform && typeof a.transform === "object") cmds.push(cmd.setTransform(id, a.transform as never));
      if (a.effect && typeof a.effect === "object") cmds.push(cmd.setEffect(id, a.effect as never));
      if (a.fades && typeof a.fades === "object") { const f = a.fades as { inSec?: number; outSec?: number }; cmds.push(cmd.setFades(id, { ...(typeof f.inSec === "number" ? { in: secondsToTicks(f.inSec) } : {}), ...(typeof f.outSec === "number" ? { out: secondsToTicks(f.outSec) } : {}) })); }
      const sp = n("speed"); if (sp !== undefined) cmds.push(cmd.setSpeed(id, sp));
      if (typeof a.blend === "string") cmds.push(cmd.setBlend(id, a.blend || undefined));
      if (a.text && typeof a.text === "object") cmds.push(cmd.updateText(id, a.text as never));
      if (typeof a.pan === "number") cmds.push(cmd.setPosition(id, { azimuth: panToAzimuth(a.pan), distance: 0 }));
      if ("position" in a || "positionKeys" in a) cmds.push(cmd.setPosition(id, a.position === null ? null : (a.position as never) ?? undefined,
        a.positionKeys === null ? null : Array.isArray(a.positionKeys) ? (a.positionKeys as { t: number; azimuth: number; distance: number }[]).map((k) => ({ ...k, t: secondsToTicks(k.t) })) : undefined));
      if ("trackPosition" in a) cmds.push(cmd.setTrackPosition(findPlacement(rootOf(project()), id)!.track.id, a.trackPosition as never));
      if (a.audioOutput) cmds.push(cmd.setProjectSettings({ audioOutput: a.audioOutput as never }));
      if (!cmds.length) return fail("Give at least one of volume, transform, effect, fades, speed, blend, text, position, positionKeys, pan, trackPosition, audioOutput.");
      return edit(cmds, id);
    }
    case "insert_clip_after": {
      const assetId = s("assetId"), afterId = s("afterClipId"), p0 = project();
      if (!assetId || !p0.assets[assetId]) return fail(`No media asset "${assetId ?? ""}". Asset ids: ${Object.keys(p0.assets).join(", ") || "none"}.`);
      const kind = p0.assets[assetId].kind;
      if (kind !== "video" && kind !== "image" && kind !== "html") return fail(`insert_clip_after places a video, image or html asset on the main track, not ${kind}.`);
      const roleErr = codeRoleIssue(p0, assetId, "clip"); if (roleErr) return fail(roleErr);
      if (!afterId) return fail('"afterClipId" is required (a main-track clip id from get_timeline).');
      const root = rootOf(p0), found = findPlacement(root, afterId), main = ops.mainTrack(root);
      if (!found || !main || found.track.id !== main.id) return fail(`"${afterId}" is not a clip on the main track.`);
      const id = newId("plc");
      return edit(cmd.insertClipAfter({ at: found.placement.startTicks + found.placement.durationTicks, main: [assetId] }, [id]), id);
    }
    case "paste_clips": {
      const ids = Array.isArray(a.clipIds) ? a.clipIds.filter((x): x is string => typeof x === "string" && !!x) : [];
      const missing = ids.filter((x) => !findPlacement(rootOf(project()), x));
      if (!ids.length || missing.length) return fail(`No clip ${missing.join(", ") || "given"}. Call get_timeline for clip ids.`);
      const where = s("where");
      if (where !== "after" && where !== "end" && where !== "playhead") return fail('"where" must be "after", "end" or "playhead".');
      const root = rootOf(project());
      const items = editDomain.copyClips(root, ids);
      if (!items.length) return fail("Nothing to paste.");
      const afterId = s("afterClipId");
      if (afterId) {
        const found = findPlacement(root, afterId), main = ops.mainTrack(root);
        if (!found || !main || found.track.id !== main.id) return fail(`"${afterId}" is not a clip on the main track.`);
      }
      const point = { selectedIds: afterId ? [afterId] : ids, time: where === "playhead" ? secondsToTicks(n("playheadSec") ?? 0) : 0 };
      if (where === "playhead" && n("playheadSec") === undefined) return fail('"playheadSec" is required when where is "playhead".');
      if (where === "playhead") point.time = secondsToTicks(n("playheadSec")!);
      else if (afterId) {
        const found = findPlacement(root, afterId)!;
        point.time = found.placement.startTicks;
      }
      const at = chain.pasteOrigin(root, where, point);
      if (at === undefined) return fail("No current clip — pass afterClipId (a main-track clip id from get_timeline).");
      const rawTrack = s("trackId");
      let target: { trackId?: string; newTrack?: boolean } | undefined;
      if (rawTrack === chain.NEW_PASTE_TRACK) target = { newTrack: true };
      else if (rawTrack) {
        if (!root.tracks.some((t) => t.id === rawTrack)) return fail(`No track "${rawTrack}".`);
        target = { trackId: rawTrack };
      }
      if (where === "playhead" && chain.pasteOverlaps(root, items, at, target)) return fail("Can't paste at the playhead: a clip already occupies that gap on the receiving track.");
      const newIds = items.map(() => newId("plc"));
      return edit(cmd.pasteClips(items, at, newIds, where !== "playhead", { target, exact: where === "playhead" }), newIds);
    }
    case "add_clip": {
      const assetId = s("assetId"), t = n("startSec"), p = project();
      if (!assetId || !p.assets[assetId]) return fail(`No media asset "${assetId ?? ""}". Asset ids: ${Object.keys(p.assets).join(", ")}.`);
      if (t === undefined) return fail('"startSec" is required.');
      const tr = s("trackId"); if (tr && !rootOf(p).tracks.some((x) => x.id === tr)) return fail(`No track "${tr}".`);
      const pid = newId("plc");
      const r = edit(cmd.addAssetToTimeline(assetId, secondsToTicks(Math.max(0, t)), tr, pid), pid);
      return r.changed ? r : fail(`Couldn't place ${assetId} there.`);
    }
    case "even_split_words": {
      const id = needClip(); if (typeof id !== "string") return id;
      const pl = findPlacement(rootOf(project()), id)!.placement;
      if (!clipToolFits(pl, name)) return fail(`Clip ${id} is not a text clip.`);
      return edit(cmd.evenSplitCueWords(id), id);
    }
    case "set_caption_words": {
      const id = needClip(); if (typeof id !== "string") return id;
      const pl = findPlacement(rootOf(project()), id)!.placement;
      if (!clipToolFits(pl, name)) return fail(`Clip ${id} is not a text clip.`);
      const raw = a.words;
      if (!Array.isArray(raw) || !raw.length) return fail('"words" must be a non-empty array of { text, atSec }.');
      const parsed = W.parseWordsJson(JSON.stringify({ words: raw }));
      if (!parsed.ok) return fail(parsed.error);
      const mode = typeof a.mode === "string" ? a.mode : "keep";
      const entrance = typeof a.entrance === "string" ? a.entrance : "pop";
      const cmds: Command[] = [cmd.setCueWords(id, parsed.words)];
      if (mode === "word-highlight") cmds.push(cmd.applyWordHighlight(id));
      else if (mode === "word-pop") cmds.push(cmd.expandWordPop(id, entrance));
      return edit(cmds, id);
    }
    case "set_clip_mask": {
      const id = needClip(); if (typeof id !== "string") return id;
      const pl = findPlacement(rootOf(project()), id)!.placement;
      if (!masking.canMask(pl)) return fail(`Clip ${id} cannot be masked (only image, video and HTML picture clips).`);
      const parsed = masking.parseMask(a.mask, "mask");
      if (!parsed.ok || !parsed.mask) return fail(parsed.issues.map((i) => i.message).join(" ") || "The mask is not valid.");
      const warn = parsed.issues.filter((i) => i.level === "warning").map((i) => i.message);
      const res = edit(cmd.setClipMask(id, parsed.mask), id);
      return res.ok ? { ...res, text: warn.length ? `${res.text}\n${warn.join(" ")}` : res.text } : res;
    }
    case "clear_clip_mask": {
      const id = needClip(); if (typeof id !== "string") return id;
      if (!findPlacement(rootOf(project()), id)!.placement.mask) return fail(`Clip ${id} has no visibility mask.`);
      return edit(cmd.setClipMask(id, null), id);
    }
    case "set_clip_motion_path": {
      const id = needClip(); if (typeof id !== "string") return id;
      const root = rootOf(project()), pl = findPlacement(root, id)!.placement;
      if (!ops.canMotionPathIn(root, id)) return fail(`Clip ${id} cannot have a motion path (only overlay, text and code clips off the main track; not placeholders).`);
      const { width, height } = project().settings;
      const given = ["path", "ref", "saved"].filter((k) => a[k] !== undefined);
      if (given.length !== 1) return fail('Give exactly one of "path" (points), "ref" (a storyboard path id) or "saved" (a saved path id or name). list_motion_paths lists the named ones.');
      // P89b: link to a storyboard path (resolved for this clip's length now; Update and Sync keep them together).
      if (a.ref !== undefined) {
        const sp = storyPaths.findPath(project().storyboard, typeof a.ref === "string" ? a.ref : "");
        if (!sp) return fail(`No storyboard path "${String(a.ref)}". Paths: ${(project().storyboard?.paths ?? []).map((x) => x.id).join(", ") || "none (add one with set_story_path)"}.`);
        if (!storyPaths.hasPoints(sp)) return fail(`Storyboard path "${sp.id}" has no points yet: make it first (its guide step "${storyPaths.pathStepTitle(sp)}", or give it points with set_story_path).`);
        const off = a.offset as { x?: unknown; y?: unknown } | undefined;
        if (off !== undefined && !(off && typeof off.x === "number" && typeof off.y === "number")) return fail('"offset" is { x, y } (fractions of the frame).');
        const ref: storyPaths.StoryPathRef = { ref: sp.id, ...(a.stretch === false ? {} : { stretch: true as const }), ...(off && ((off.x as number) || (off.y as number)) ? { offset: { x: off.x as number, y: off.y as number } } : {}) };
        const mp = storyPaths.resolvePathRef(project().storyboard, ref, pl.durationTicks)!;
        return edit(cmd.setMotionPath(id, mp, `Path “${storyPaths.pathName(sp)}”`, { pathRef: ref }), id);
      }
      if (a.saved !== undefined) {
        const key = typeof a.saved === "string" ? a.saved.trim().toLowerCase() : "";
        const sv = (project().motionPaths ?? []).find((x) => x.id.toLowerCase() === key || x.name.toLowerCase() === key);
        if (!sv) return fail(`No saved path "${String(a.saved)}". Saved: ${(project().motionPaths ?? []).map((x) => `${x.id} "${x.name}"`).join(", ") || "none (save one with save_motion_path)"}.`);
        const mp = storyPaths.resolvePathRef({ paths: [{ id: "s", motionPath: sv.path }] }, { ref: "s", stretch: true }, pl.durationTicks)!;
        return edit(cmd.setMotionPath(id, mp, `Path “${sv.name}”`, { pathRef: null }), id);
      }
      const parsed = motion.parseMotionPath(a.path, { path: "path", durationSec: pl.durationTicks / TICKS_PER_SECOND, aspect: width / height, ticksPerSecond: TICKS_PER_SECOND });
      if (!parsed.path) return fail(parsed.issues.map((i) => `${i.path}: ${i.message}`).join(" ") || "The motion path is not valid.");
      const warn = parsed.issues.filter((i) => i.level === "warning").map((i) => `${i.path}: ${i.message}`);
      const res = edit(cmd.setMotionPath(id, parsed.path, undefined, { pathRef: null }), id);
      return res.ok ? { ...res, text: warn.length ? `${res.text}\n${warn.join(" ")}` : res.text } : res;
    }
    case "list_motion_paths": {
      const p = project(), tps = TICKS_PER_SECOND, b = p.storyboard;
      const story = (b?.paths ?? []).map((x) => ({
        id: x.id, name: storyPaths.pathName(x), points: x.motionPath?.nodes.length ?? 0, seconds: b ? Math.round(storyPaths.pathDurationSec(b, x, tps) * 1000) / 1000 : 0,
        ...(x.from ? { from: x.from } : {}), ...(x.track ? { track: x.track } : {}), made: x.createdBy ?? (x.skipped ? "skipped" : x.from ? false : x.motionPath?.nodes.length ? "planned" : false),
        usedBy: b ? storyPaths.pathUsers(b, x.id).map((u) => `${u.shot}/${u.layer}`) : [],
        clips: rootOf(p).tracks.flatMap((t) => t.placements.filter((pl) => pl.pathRef?.ref === x.id).map((pl) => pl.id)),
      }));
      const saved = (p.motionPaths ?? []).map((x) => ({ id: x.id, name: x.name, points: x.path.nodes.length, seconds: Math.round(((x.path.nodes.at(-1)?.t ?? 0) / tps) * 1000) / 1000 }));
      return { ok: true, changed: false, text: JSON.stringify({ storyboard: story, saved }, null, 1) };
    }
    case "save_motion_path": {
      const id = needClip(); if (typeof id !== "string") return id;
      const pl = findPlacement(rootOf(project()), id)!.placement, name = s("name")?.trim();
      if (!pl.motionPath?.nodes.length) return fail(`Clip ${id} has no motion path to save.`);
      if (!name) return fail('"name" is required.');
      const res = edit(cmd.saveMotionPath(name, pl.motionPath), id);
      const sv = project().motionPaths?.find((x) => x.name.toLowerCase() === name.toLowerCase());
      return res.ok && sv ? { ...res, text: `Saved path ${sv.id} "${sv.name}" (${sv.path.nodes.length} points).` } : res;
    }
    case "clear_clip_motion_path": {
      const id = needClip(); if (typeof id !== "string") return id;
      if (!findPlacement(rootOf(project()), id)!.placement.motionPath) return fail(`Clip ${id} has no motion path.`);
      return edit(cmd.setMotionPath(id, null), id);
    }
    case "set_clip_version": {
      const id = needClip(); if (typeof id !== "string") return id;
      if (!("versionId" in a)) return fail('"versionId" is required (a version id, or null to follow the storyboard).');
      const versionId: string | null = a.versionId === null || a.versionId === "" ? null : typeof a.versionId === "string" ? a.versionId : "";
      if (versionId === "") return fail('"versionId" must be a version id or null.');
      try { clipVersion.setClipVersion(project(), id, versionId); } catch (err) { return fail(err instanceof Error ? err.message : String(err)); }
      return edit(cmd.setClipVersion(id, versionId), id);
    }
    case "delete_version": {
      const assetId = s("assetId"); if (!assetId) return fail('"assetId" is required.');
      const versionId = s("versionId"); if (!versionId) return fail('"versionId" is required.');
      const plan = clipVersion.versionDeletePlan(project(), assetId, versionId);
      if (!plan.ok) return fail(plan.error);
      const fallback = s("fallbackVersionId");
      const changed = engine.dispatch(cmd.deleteAssetVersion(assetId, versionId, fallback), name);
      return { ok: true, changed, text: JSON.stringify({ deleted: versionId, fallback: fallback && project().assets[assetId]?.versions.some((v) => v.id === fallback) ? fallback : plan.fallbackId, affected: plan.affected, mediaRemoved: plan.dropKeys.length > 0 }, null, 1) };
    }
    case "word_align_prompt": {
      const id = needClip(); if (typeof id !== "string") return id;
      const pl = findPlacement(rootOf(project()), id)!.placement;
      if (!clipToolFits(pl, name)) return fail(`Clip ${id} is not a text clip.`);
      const d = T.textOf(pl.text);
      let audioDurationSec: number | undefined, audioName: string | undefined;
      const aid = typeof a.audioClipId === "string" ? a.audioClipId : undefined;
      if (aid) {
        const ap = findPlacement(rootOf(project()), aid)?.placement;
        if (!ap) return fail(`No audio clip "${aid}".`);
        audioDurationSec = ap.durationTicks / TICKS_PER_SECOND;
        audioName = aid;
      }
      const prompt = W.wordAlignPrompt({ text: d.text, cueDurationSec: pl.durationTicks / TICKS_PER_SECOND, audioDurationSec, audioName });
      return { ok: true, changed: false, text: prompt };
    }
    case "set_track_caption_style": {
      const trackId = s("trackId"); if (!trackId) return fail('"trackId" is required.');
      const tr = rootOf(project()).tracks.find((t) => t.id === trackId);
      if (!tr) return fail(`No track "${trackId}".`);
      if (tr.kind !== "text") return fail(`Track ${trackId} is a ${tr.kind} track; Caption style is for text/subtitle tracks.`);
      const parsed = captions.parseCaptionStyle({ mode: a.mode, highlight: a.highlight, entrance: a.entrance });
      if (!parsed.ok) return fail(parsed.error);
      if (!parsed.value) return fail('"mode" must be none, word-highlight or word-pop.');
      const changed = engine.dispatch(cmd.setTrackCaptionStyle(trackId, parsed.value), name);
      const next = rootOf(project()).tracks.find((t) => t.id === trackId);
      return { ok: true, changed, text: JSON.stringify({ trackId, captionStyle: next?.captionStyle ?? parsed.value, clips: next?.placements.filter((p) => p.clipType === "text").length ?? 0 }, null, 1) };
    }
    case "track_word_align_prompt": {
      const trackId = s("trackId"); if (!trackId) return fail('"trackId" is required.');
      const tr = rootOf(project()).tracks.find((t) => t.id === trackId);
      if (!tr) return fail(`No track "${trackId}".`);
      if (tr.kind !== "text") return fail(`Track ${trackId} is a ${tr.kind} track; Caption style is for text/subtitle tracks.`);
      const cueList = captions.trackCaptionCues(tr);
      if (!cueList.length) return fail(`Track ${trackId} has no caption clips.`);
      let audioDurationSec: number | undefined, audioName: string | undefined;
      const aid = typeof a.audioClipId === "string" ? a.audioClipId : undefined;
      if (aid) {
        const ap = findPlacement(rootOf(project()), aid)?.placement;
        if (!ap) return fail(`No audio clip "${aid}".`);
        audioDurationSec = ap.durationTicks / TICKS_PER_SECOND;
        audioName = aid;
      }
      return { ok: true, changed: false, text: captions.trackWordAlignPrompt({ cues: cueList, audioDurationSec, audioName }) };
    }
    case "set_track_caption_words": {
      const trackId = s("trackId"); if (!trackId) return fail('"trackId" is required.');
      const tr = rootOf(project()).tracks.find((t) => t.id === trackId);
      if (!tr) return fail(`No track "${trackId}".`);
      if (tr.kind !== "text") return fail(`Track ${trackId} is a ${tr.kind} track; Caption style is for text/subtitle tracks.`);
      const rawJson = typeof a.json === "string" ? a.json : a.cues !== undefined ? JSON.stringify({ cues: a.cues }) : "";
      const parsed = captions.parseTrackWordsJson(rawJson);
      if (!parsed.ok) return fail(parsed.error);
      const matched = captions.matchTrackWordUpdates(tr, parsed.cues);
      if (!matched.ok) return fail(matched.error);
      const changed = engine.dispatch(cmd.setTrackCaptionWords(trackId, matched.updates), name);
      return { ok: true, changed, text: JSON.stringify({ trackId, cues: matched.updates.map((u) => ({ id: u.id, words: u.words.length })) }, null, 1) };
    }
  }
  // P88: the plugin host's generic tools (no core owns them; they need the device library and the plugin dialog).
  if (PLUGIN_HOST_TOOL_NAMES.has(name)) return (await runPluginTool(engine, name, a))!;
  // P72: a tool contributed by a clip type core runs through its `agent.run` (one undo step per edit).
  const owner = agentToolOwner(name);
  if (owner?.agent?.run) {
    // Scene Phase 4 (#353): tools may render stills (review_scene), reading a temporary scene before the media store.
    const stills: ClipAgentApi["stills"] = source || blobs ? async (p, ticks, o) => {
      const src = o.extraBlobs && blobs ? playerFrameSource(withExtraBlobs(blobs, o.extraBlobs)) : source ?? playerFrameSource(blobs!);
      // Scene Phase 8 (#363): image false = a tiny offscreen frame per time (160 px wide at most) for the histogram only.
      const w = o.image === false ? Math.min(160, o.sheetWidth) : Math.floor(o.sheetWidth / sheetCols(ticks.length));
      return stillsSheet(await src.frames(p, ticks, w), o.labels, o.marked ?? [], o.image !== false, o.guides);
    } : undefined;
    return owner.agent.run(name, a, { project, edit: (label, apply) => engine.dispatch({ label, apply }, name), ...(blobs ? { blobs } : {}), ...(stills ? { stills } : {}) });
  }
  return fail(`Unknown tool ${name}.`);
}
