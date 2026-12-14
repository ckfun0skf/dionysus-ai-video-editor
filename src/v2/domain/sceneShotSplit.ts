/**
 * P105 (scene gaps): split a 3D scene clip into one timeline clip per shot.
 *
 * A scene with shots (`shots`: camera cuts, domain/scene.ts) plays as one clip. "Split into shots" cuts that clip at
 * every shot start inside the part of the scene it plays, so each piece plays exactly its shot's time range of the
 * SAME scene asset (its source in point is the shot's start on the scene clock, like any split half). The pieces carry
 * `sceneShot` { group, index, camera, name }: one group per split, `index` the shot's place in the scene's shot list.
 *
 * Edits reach every piece:
 * - "replace" saves overwrite the version all of them show (as for any clip sharing a version);
 * - "new version" saves move the whole group to the new version (other clips of the asset keep theirs: clipVersion);
 * - when a save changes the shot times, the group is cut again at the new times (`resplitSceneGroup`), as long as
 *   its pieces still play one unbroken stretch of the scene back to back on one track (nothing moved, trimmed or
 *   retimed in between); otherwise the pieces keep their ranges and the caller says so.
 *
 * Pure functions on a Project: the engine command and the WebMCP tool (`split_scene_shots`) wrap them.
 */
import { findPlacement, newId, type Composition, type Placement, type Project } from "./model";
import { splitPlacement } from "./ops";
import { secondsToTicks, ticksToSeconds } from "./time";
import { SCENE_CAMERA, sceneShots, type SceneDoc } from "./scene";

/** One shot's stretch of the scene clock (seconds). `to` is the next shot's start (undefined: until the end). */
export interface SceneShotRange { index: number; camera: string; name?: string; from: number; to?: number }

/** What a split piece remembers: its group (one per split) and the shot it plays. */
export interface SceneShotTag { group: string; index: number; camera: string; name?: string }

/**
 * The shots of a scene as ranges of the scene clock. Before the first shot (when it starts after 0 s) the default
 * camera is seen: that stretch is a shot of its own (index -1). Shots at the same time: the last one is seen.
 */
export function sceneShotRanges(doc: Pick<SceneDoc, "shots" | "objects" | "world">): SceneShotRange[] {
  const shots = sceneShots(doc);
  if (!shots.length) return [];
  const all = Array.isArray(doc.shots) ? doc.shots : [];
  const out: SceneShotRange[] = [];
  if (shots[0].at > 0) out.push({ index: -1, camera: SCENE_CAMERA, from: 0 });
  shots.forEach((s, i) => {
    const next = shots[i + 1];
    if (next && next.at === s.at) return; // the later one at the same time is seen
    out.push({ index: all.indexOf(s), camera: s.camera, ...(typeof s.name === "string" && s.name ? { name: s.name } : {}), from: s.at });
  });
  for (let i = 0; i < out.length - 1; i += 1) out[i].to = out[i + 1].from;
  return out;
}

/** Short words for a shot piece ("Shot 2 · closeup · cam2"). */
export function sceneShotLabel(tag: Pick<SceneShotTag, "index" | "camera" | "name">, n?: number): string {
  const head = n !== undefined ? `Shot ${n}` : tag.index < 0 ? "Opening" : `Shot ${tag.index + 1}`;
  return [head, tag.name, tag.camera].filter(Boolean).join(" · ");
}

const rootOf = (p: Project) => p.compositions[p.rootCompositionId];
const withRoot = (p: Project, c: Composition): Project => (c === rootOf(p) ? p : { ...p, compositions: { ...p.compositions, [c.id]: c } });
function setClip(c: Composition, id: string, f: (p: Placement) => Placement): Composition {
  return { ...c, tracks: c.tracks.map((t) => (t.placements.some((p) => p.id === id) ? { ...t, placements: t.placements.map((p) => (p.id === id ? f(p) : p)) } : t)) };
}

export type SplitShotsResult =
  | { ok: true; project: Project; clips: string[]; group: string; note?: string }
  | { ok: false; error: string };

/** Why a clip can't be split into shots (undefined: it can). */
export function cantSplitShots(p: Placement): string | undefined {
  if (p.clipType !== "scene") return "Only a 3D scene clip can be split into shots.";
  if (p.reverse) return "This scene clip plays backwards; turn Reverse off to split it into shots.";
  if (p.freeze) return "This scene clip is a freeze frame; it shows one moment, not shots.";
  return undefined;
}

/**
 * Cut one scene clip at every shot start inside the part of the scene it plays. Each piece gets a `sceneShot` tag of
 * the shot it shows; `ids` names the new pieces in order (made when missing). One shot inside the clip: nothing to cut.
 */
export function splitSceneClipIntoShots(project: Project, clipId: string, ranges: SceneShotRange[], opts: { ids?: string[]; group?: string } = {}): SplitShotsResult {
  const root = rootOf(project);
  const f = findPlacement(root, clipId);
  if (!f) return { ok: false, error: `No clip "${clipId}".` };
  const why = cantSplitShots(f.placement);
  if (why) return { ok: false, error: why };
  if (!ranges.length) return { ok: false, error: "This scene has no shots: add cameras and shots (set_scene_shots, or the Film page) first." };
  const p = f.placement, speed = p.speed ?? 1;
  const inSec = ticksToSeconds(p.sourceInTicks), outSec = ticksToSeconds(p.sourceInTicks + Math.round(p.durationTicks * speed));
  const seen = ranges.filter((r) => r.from < outSec - 1e-6 && (r.to === undefined || r.to > inSec + 1e-6));
  if (seen.length < 2) return { ok: false, error: `Only one shot plays in this clip (${sceneShotLabel(seen[0] ?? ranges[0])}); there is nothing to split.` };
  const group = opts.group ?? (p.sceneShot?.group ?? newId("shots"));
  const ids = opts.ids ?? [];
  let c: Composition = setClip(root, p.id, (x) => ({ ...x, sceneShot: tagOf(group, seen[0]) }));
  let cur = p.id;
  const clips = [p.id];
  let skipped = 0;
  for (let i = 1; i < seen.length; i += 1) {
    const at = p.startTicks + Math.round((secondsToTicks(seen[i].from) - p.sourceInTicks) / speed);
    const id = ids[clips.length - 1] ?? newId("plc");
    const next = splitPlacement(c, cur, at, id);
    if (next === c) { skipped += 1; continue; } // too short to cut (under the shortest clip)
    c = setClip(next, id, (x) => ({ ...x, sceneShot: tagOf(group, seen[i]) }));
    clips.push(id); cur = id;
  }
  if (clips.length < 2) return { ok: false, error: "The shots in this clip are too short to split." };
  const note = skipped ? `${skipped} shot${skipped > 1 ? "s were" : " was"} too short to get a clip of ${skipped > 1 ? "their" : "its"} own.` : undefined;
  return { ok: true, project: withRoot(project, c), clips, group, ...(note ? { note } : {}) };
}

const tagOf = (group: string, r: SceneShotRange): SceneShotTag => ({ group, index: r.index, camera: r.camera, ...(r.name ? { name: r.name } : {}) });

/** The clips of one split group (root composition), in timeline order. */
export function sceneShotGroup(project: Project, group: string): Placement[] {
  return rootOf(project).tracks.flatMap((t) => t.placements.filter((p) => p.sceneShot?.group === group)).sort((a, b) => a.startTicks - b.startTicks);
}

/**
 * The group as one unbroken stretch: all on one track, back to back, at one speed, each starting on the scene clock
 * where the one before ends. undefined when anything was moved, trimmed or retimed apart (the group can't be re-cut).
 */
export function sceneGroupSpan(project: Project, group: string): { track: string; clips: Placement[]; startTicks: number; durationTicks: number; sourceInTicks: number } | undefined {
  const clips = sceneShotGroup(project, group);
  if (!clips.length) return undefined;
  const root = rootOf(project);
  const track = root.tracks.find((t) => t.placements.some((p) => p.id === clips[0].id))!;
  const speed = clips[0].speed ?? 1;
  for (let i = 0; i < clips.length; i += 1) {
    const x = clips[i];
    if (!track.placements.includes(x) || (x.speed ?? 1) !== speed || x.reverse || x.freeze || x.source.assetId !== clips[0].source.assetId) return undefined;
    if (i > 0) {
      const prev = clips[i - 1];
      if (prev.startTicks + prev.durationTicks !== x.startTicks) return undefined;
      if (Math.abs(prev.sourceInTicks + Math.round(prev.durationTicks * speed) - x.sourceInTicks) > 1) return undefined;
    }
  }
  const last = clips[clips.length - 1];
  return { track: track.id, clips, startTicks: clips[0].startTicks, durationTicks: last.startTicks + last.durationTicks - clips[0].startTicks, sourceInTicks: clips[0].sourceInTicks };
}

const sameCuts = (clips: Placement[], ranges: SceneShotRange[]): boolean => {
  const speed = clips[0].speed ?? 1;
  const inT = clips[0].sourceInTicks, outT = inT + Math.round((clips[clips.length - 1].startTicks + clips[clips.length - 1].durationTicks - clips[0].startTicks) * speed);
  const want = ranges.filter((r) => secondsToTicks(r.from) < outT && (r.to === undefined || secondsToTicks(r.to) > inT));
  return want.length === clips.length && want.every((r, i) => i === 0 || Math.abs(secondsToTicks(r.from) - clips[i].sourceInTicks) <= 1)
    && want.every((r, i) => clips[i].sceneShot?.index === r.index && clips[i].sceneShot?.camera === r.camera && (clips[i].sceneShot?.name ?? undefined) === (r.name ?? undefined));
};

export type ResplitResult = { project: Project; changed: boolean; note?: string };

/**
 * After a save changed the scene's shots: cut the group of `clipId` again at the new shot times, keeping the group's
 * place, length and first clip (its id, effects and links); the other pieces are made again (ids from `ids`). Nothing
 * changes when the cuts are the same, and a group that was moved or trimmed apart keeps its ranges (with a note).
 */
export function resplitSceneGroup(project: Project, clipId: string, ranges: SceneShotRange[], ids: string[] = []): ResplitResult {
  const f = findPlacement(rootOf(project), clipId);
  const group = f?.placement.sceneShot?.group;
  if (!group) return { project, changed: false };
  const span = sceneGroupSpan(project, group);
  if (!span) {
    // Moved or trimmed apart: say so only when a piece no longer plays inside its shot.
    const off = sceneShotGroup(project, group).some((x) => {
      const r = ranges.find((y) => y.index === x.sceneShot!.index && y.camera === x.sceneShot!.camera);
      const at = ticksToSeconds(x.sourceInTicks) + 1e-6;
      return !r || at < r.from || (r.to !== undefined && at >= r.to);
    });
    return { project, changed: false, ...(off ? { note: "The shot clips were moved or trimmed apart, so they keep their ranges: split the scene into shots again to re-cut them." } : {}) };
  }
  if (sameCuts(span.clips, ranges)) return { project, changed: false };
  const first = span.clips[0], last = span.clips[span.clips.length - 1];
  // One clip again (the first piece over the whole stretch, its fade out from the last piece), then cut anew.
  const whole: Placement = { ...first, durationTicks: span.durationTicks };
  delete whole.sceneShot;
  if (last.fadeOutTicks) whole.fadeOutTicks = last.fadeOutTicks; else delete whole.fadeOutTicks;
  const drop = new Set(span.clips.slice(1).map((x) => x.id));
  const root = rootOf(project);
  const joined: Composition = { ...root, tracks: root.tracks.map((t) => (t.id !== span.track ? t : { ...t, placements: t.placements.filter((x) => !drop.has(x.id)).map((x) => (x.id === first.id ? whole : x)) })) };
  const base = withRoot(project, joined);
  const tmp = ranges.map((_, k) => `${first.id}~shot${k}`);
  const r = splitSceneClipIntoShots(base, first.id, ranges, { ids: tmp, group });
  if (!r.ok) {
    // Now one shot (or none) plays here: one clip, still tagged with its group (the edited clip's id, so it stays open).
    const one = ranges.find((x) => secondsToTicks(x.from) <= whole.sourceInTicks) ?? ranges[0];
    const tagged = withRoot(base, setClip(joined, first.id, (x) => ({ ...x, id: clipId, ...(one ? { sceneShot: tagOf(group, one) } : {}) })));
    return { project: tagged, changed: true, note: "The shots changed: the shot clips were joined into one clip." };
  }
  // The pieces keep the old ids where they show the same shot (clips linked to them stay), then the others in order;
  // the clip being edited always keeps its id (on the piece now playing its old start).
  const pieces = r.clips.map((id) => findPlacement(rootOf(r.project), id)!.placement);
  const final: (string | undefined)[] = pieces.map(() => undefined), used = new Set<string>();
  pieces.forEach((x, k) => { const o = span.clips.find((c) => !used.has(c.id) && c.sceneShot?.index === x.sceneShot?.index && c.sceneShot?.camera === x.sceneShot?.camera); if (o) { final[k] = o.id; used.add(o.id); } });
  if (!used.has(clipId)) {
    const was = f!.placement.sourceInTicks;
    const k = Math.max(0, pieces.findIndex((x, n) => was >= x.sourceInTicks && (n === pieces.length - 1 || was < pieces[n + 1].sourceInTicks)));
    if (final[k]) used.delete(final[k]!);
    final[k] = clipId; used.add(clipId);
  }
  const spare = [...span.clips.map((c) => c.id).filter((id) => !used.has(id)), ...ids];
  const names = final.map((id) => id ?? spare.shift() ?? newId("plc"));
  const rename = new Map(r.clips.map((id, k) => [id, names[k]]));
  const c = rootOf(r.project);
  const out: Composition = { ...c, tracks: c.tracks.map((t) => (t.id !== span.track ? t : { ...t, placements: t.placements.map((x) => (rename.has(x.id) ? { ...x, id: rename.get(x.id)! } : x)) })) };
  return { project: withRoot(r.project, out), changed: true, note: `The shots changed: the shot clips were cut again (${r.clips.length} clips).` };
}

