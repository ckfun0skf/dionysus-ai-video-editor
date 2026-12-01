/**
 * Scene Phase 6 (#361): Poly Haven on demand (https://polyhaven.com, CC0): search its HDRIs and textures through its
 * open API and download one at 1K (an HDR sky, or a texture's diffuse map) for the project library, with its credit.
 * Used by the agent (search_assets source "polyhaven", use_asset "polyhaven/<id>") and the scene editor's asset browser.
 */
import type { ProjectSceneAsset } from "../../domain/sceneAssets";

export const POLYHAVEN_API = "https://api.polyhaven.com";
interface ListItem { name: string; tags?: string[]; categories?: string[]; download_count?: number }
export interface PolyHavenHit { id: string; title: string; kind: "hdri" | "texture"; tags: string[] }

/** Search Poly Haven's HDRIs and / or textures by words (all when no words: the most downloaded first). */
export async function polyHavenSearch(query: string, kind: "hdri" | "texture" | undefined, limit = 20, f: typeof fetch = fetch): Promise<{ hits: PolyHavenHit[]; total: number } | { error: string }> {
  const types = kind === "hdri" ? ["hdris"] : kind === "texture" ? ["textures"] : ["hdris", "textures"];
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const hits: (PolyHavenHit & { score: number })[] = [];
  for (const t of types) {
    let list: Record<string, ListItem>;
    try {
      const res = await f(`${POLYHAVEN_API}/assets?t=${t}`, { credentials: "omit" });
      if (!res.ok) return { error: `Poly Haven answered HTTP ${res.status}.` };
      list = await res.json() as Record<string, ListItem>;
    } catch (e) { return { error: `Couldn't reach Poly Haven: ${(e as Error).message || "network error"}.` }; }
    for (const [slug, x] of Object.entries(list)) {
      const tags = [...(x.categories ?? []), ...(x.tags ?? [])].map((s) => s.toLowerCase());
      const hay = `${slug} ${x.name}`.toLowerCase();
      const score = words.reduce((s, w) => s + (tags.includes(w) ? 2 : hay.includes(w) ? 1 : 0), 0);
      if (words.length && !score) continue;
      hits.push({ id: `polyhaven/${slug}`, title: x.name, kind: t === "hdris" ? "hdri" : "texture", tags: tags.slice(0, 5), score: score * 1e9 + (x.download_count ?? 0) });
    }
  }
  hits.sort((x, y) => y.score - x.score);
  return { total: hits.length, hits: hits.slice(0, Math.max(1, Math.min(50, limit))).map(({ score: _s, ...h }) => (void _s, h)) };
}

/**
 * Download "polyhaven/<slug>" at 1K: the bytes and the library entry for them (without the blob key, which the caller
 * picks when it stores the bytes).
 */
export async function polyHavenDownload(ref: string, f: typeof fetch = fetch): Promise<{ blob: Blob; entry: Omit<ProjectSceneAsset, "file"> & { file: Omit<NonNullable<ProjectSceneAsset["file"]>, "blobKey"> } } | { error: string }> {
  const slug = ref.replace(/^polyhaven\//, "");
  if (!/^[a-z0-9_]+$/.test(slug)) return { error: `"${ref}" is not a Poly Haven id (search_assets source "polyhaven").` };
  type Files = Record<string, Record<string, Record<string, { url: string; size: number }> | undefined> | undefined>;
  let info: { name?: string; type?: number; authors?: Record<string, string>; categories?: string[]; tags?: string[] }, files: Files;
  try {
    const [i, fl] = await Promise.all([f(`${POLYHAVEN_API}/info/${slug}`, { credentials: "omit" }), f(`${POLYHAVEN_API}/files/${slug}`, { credentials: "omit" })]);
    if (!i.ok || !fl.ok) return { error: `Poly Haven has no asset "${slug}".` };
    info = await i.json(); files = await fl.json() as Files;
  } catch (e) { return { error: `Couldn't reach Poly Haven: ${(e as Error).message || "network error"}.` }; }
  const hdri = info.type === 0;
  const pick = hdri ? files.hdri?.["1k"]?.hdr : (files.Diffuse ?? files.diff ?? files.Color)?.["1k"]?.jpg;
  if (!pick) return { error: `"${slug}" has no 1K ${hdri ? "HDR" : "diffuse texture"} (HDRIs and textures come on demand; models are in the built-in set).` };
  let blob: Blob;
  try { const r = await f(pick.url, { credentials: "omit" }); if (!r.ok) return { error: `Couldn't download ${slug}: HTTP ${r.status}.` }; blob = await r.blob(); }
  catch (e) { return { error: `Couldn't download ${slug}: ${(e as Error).message || "network error"}.` }; }
  const mime = hdri ? "application/octet-stream" : "image/jpeg";
  return {
    blob: new Blob([blob], { type: mime }),
    entry: {
      id: `polyhaven/${slug}`, title: info.name ?? slug, kind: hdri ? "hdri" : "texture", tags: [...(info.categories ?? []), ...(info.tags ?? [])].slice(0, 8),
      license: "CC0-1.0", author: Object.keys(info.authors ?? {}).join(", ") || "Poly Haven", source: `https://polyhaven.com/a/${slug}`, pack: "Poly Haven",
      file: { name: `${slug}.${hdri ? "hdr" : "jpg"}`, mime, bytes: blob.size }, createdAt: new Date().toISOString(),
    },
  };
}
