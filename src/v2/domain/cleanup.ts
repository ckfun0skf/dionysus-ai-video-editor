/**
 * P38 (item 9): Clean up project. Unused media = assets nothing uses (no clip in any composition, no code effect or
 * transition, no storyboard slot or shot, no binding of a used code clip, not the source of a used asset's version).
 * Old versions = versions of kept assets that are not selected and that no clip, storyboard record or derived version
 * points at. Removing them is one undo step; their files are freed by the next start's storage clean-up.
 * #347: unused instrument packs = project sampler packs no audio version's clip plays (`media.samplerPacks`); a pack a
 * clip refers to is never offered, and removing one is refused while any version still uses it.
 * P110: unused 3D models = project library files (models, characters, clips, textures, skies) that no version of any
 * scene and no saved block or template refers to; none is offered while a scene's refs are not known (`sceneRefs`
 * holds the refs read from scene versions stored before P110), and removing one is refused while anything uses it.
 */
import type { Asset, AssetVersion, Project } from "./model";
import { codeAssetOf } from "./codeRoles";
import { packBytes, removeSamplerPack, samplerPackEntries, samplerPackUsers } from "./samplerUserPacks";
import { removeProjectSceneAsset } from "./sceneAssets";
import { unusedLibraryFiles, type SceneRefsRead } from "./sceneModels";

export interface UnusedAsset { assetId: string; name: string; kind: Asset["kind"]; blobKeys: string[] }
export interface OldVersion { assetId: string; versionId: string; name: string; index: number; createdAt: string; blobKey: string }
/** #347: a sampler pack no audio clip plays. */
export interface UnusedPack { packId: string; name: string; bytes: number; blobKeys: string[] }
/** P110: a project library file nothing uses. */
export interface UnusedModel { id: string; title: string; kind: string; bytes: number; blobKeys: string[] }
export interface CleanupPlan { unused: UnusedAsset[]; oldVersions: OldVersion[]; packs: UnusedPack[]; models: UnusedModel[] }

/** P110: project library files nothing uses (see unusedLibraryFiles). */
export function unusedModels(p: Project, sceneRefs?: SceneRefsRead): UnusedModel[] {
  return unusedLibraryFiles(p, sceneRefs).map((a) => ({ id: a.id, title: a.title, kind: a.kind, bytes: a.file?.bytes ?? 0, blobKeys: [a.file!.blobKey, ...(a.thumbKey ? [a.thumbKey] : [])] }));
}

/** #347: project sampler packs that no version of any asset plays. */
export function unusedSamplerPacks(p: Project): UnusedPack[] {
  return samplerPackEntries(p).filter((k) => !samplerPackUsers(p, k.id).length).map((k) => ({ packId: k.id, name: k.name, bytes: packBytes(k), blobKeys: Object.values(k.files).map((f) => f.blobKey) }));
}

const sel = (a: Asset): AssetVersion | undefined => a.versions.find((v) => v.id === a.selectedVersionId) ?? a.versions[a.versions.length - 1];
const keysOf = (v: AssetVersion) => [v.media.blobKey, ...(v.media.thumbKey ? [v.media.thumbKey] : []), ...(v.media.specKey ? [v.media.specKey] : [])];

/**
 * `bindingRefs`: asset ids (or storyboard asset ids) named by the bindings of code clips in use; the caller reads them
 * from the clips' manifests (the files are not in the project JSON).
 */
export function cleanupPlan(p: Project, bindingRefs: Iterable<string> = [], sceneRefs?: SceneRefsRead): CleanupPlan {
  const used = new Set<string>(), usedVersions = new Set<string>();
  for (const c of Object.values(p.compositions)) for (const t of c.tracks) for (const pl of t.placements) {
    used.add(pl.source.assetId); usedVersions.add(pl.source.versionId); if (pl.versionId) usedVersions.add(pl.versionId);
    const fx = codeAssetOf(pl.effect?.preset), tr = codeAssetOf(pl.transitionIn?.kind);
    if (fx) used.add(fx);
    if (tr) used.add(tr);
  }
  const sb = p.storyboard;
  const sbText = sb ? JSON.stringify(sb) : "";
  if (sb) {
    for (const s of Object.values(sb.slots ?? {})) if (s.assetId) used.add(s.assetId);
    for (const id of Object.keys(p.assets)) if (sbText.includes(`"${id}"`)) used.add(id);
  }
  for (const r of bindingRefs) used.add(sb?.slots?.[r]?.assetId ?? r);
  // Sources of what is kept stay too (a derived version's inputs, audio taken from a video).
  const queue = [...used];
  while (queue.length) {
    const a = p.assets[queue.pop()!];
    for (const v of a?.versions ?? []) {
      const refs = [...v.provenance.inputs.map((i) => i.assetId), ...(v.provenance.fromVideo ? [v.provenance.fromVideo.assetId] : [])];
      for (const i of v.provenance.inputs) usedVersions.add(i.versionId);
      for (const r of refs) if (!used.has(r)) { used.add(r); queue.push(r); }
    }
  }
  const unused: UnusedAsset[] = [], oldVersions: OldVersion[] = [];
  for (const a of Object.values(p.assets)) {
    if (a.kind === "text" || a.kind === "effect") continue;
    if (!used.has(a.id)) { unused.push({ assetId: a.id, name: a.name, kind: a.kind, blobKeys: a.versions.flatMap(keysOf) }); continue; }
    const keep = sel(a)?.id;
    a.versions.forEach((v, index) => {
      if (v.id === keep || usedVersions.has(v.id) || sbText.includes(`"${v.id}"`)) return;
      oldVersions.push({ assetId: a.id, versionId: v.id, name: a.name, index, createdAt: v.createdAt, blobKey: v.media.blobKey });
    });
  }
  return { unused, oldVersions, packs: unusedSamplerPacks(p), models: unusedModels(p, sceneRefs) };
}

/** Remove the chosen assets and versions (only ones the plan lists, so nothing in use can go). */
export function applyCleanup(p: Project, assetIds: string[], versions: { assetId: string; versionId: string }[], bindingRefs: Iterable<string> = [], packIds: string[] = [], modelIds: string[] = [], sceneRefs?: SceneRefsRead): Project {
  const plan = cleanupPlan(p, bindingRefs);
  const drop = new Set(assetIds.filter((id) => plan.unused.some((u) => u.assetId === id)));
  const dropV = new Set(versions.filter((v) => plan.oldVersions.some((o) => o.assetId === v.assetId && o.versionId === v.versionId)).map((v) => `${v.assetId}/${v.versionId}`));
  const assets: Project["assets"] = {};
  for (const [id, a] of Object.entries(p.assets)) {
    if (drop.has(id)) continue;
    const vs = a.versions.filter((v) => !dropV.has(`${id}/${v.id}`));
    assets[id] = vs.length === a.versions.length ? a : { ...a, versions: vs };
  }
  // #347: a pack goes only when nothing left uses it (a clip removed in the same step frees its pack).
  let out: Project = { ...p, assets };
  for (const id of packIds) if (out.samplerPacks?.[id] && !samplerPackUsers(out, id).length) out = removeSamplerPack(out, id);
  // P110: a model goes only when nothing left uses it (scenes removed in the same step free theirs).
  if (modelIds.length) { const free = new Set(unusedModels(out, sceneRefs).map((m) => m.id)); for (const id of modelIds) if (free.has(id)) out = removeProjectSceneAsset(out, id); }
  return out;
}
