/**
 * Scene Phase 6 (#361): the asset browser in the scene editor's World section (desktop and phone). It searches the
 * built-in CC0 set (thumbnails from one sheet), the project library (imports and saved building blocks) and Poly
 * Haven on demand; puts an asset into the scene by reference (domain/sceneAssets.ts: placeSceneAsset — nothing is
 * copied into the scene); scatters models; imports a file into the project library with its licence; and saves a
 * character, location or camera rig from the scene under a name for any scene of the project. Scene edits are one step
 * of the editor's undo; project library changes are one project undo step each.
 * P110: project models show their thumbnails; removing one that scenes use asks first, naming them; a model file
 * imported here is read like the media library's 3D models (bounds, rig, clips, thumbnail; the same file once); and a
 * scene's embedded .glb / .vrm files can move to the project library (the scene keeps their names, so it draws as before).
 */
import { useMemo, useRef, useState } from "react";
import {
  addWorldPiece, allSceneAssets, blockFromScene, BUILTIN_BYTES, BUILTIN_THUMB_SHEET, newId, placeSceneAsset, projectAssetId, sceneAssetCredits, sceneAssetRefs,
  sceneFileUsers, removeAssetRef, worldRecipe, type ProjectSceneAsset, type Project, type SceneAssetInfo, type SceneAssetKind, type SceneDoc,
} from "../domain";
import { cmd, type Engine } from "../engine";
import type { BlobStore } from "../ports";
import { builtinAssetUrl } from "../render";
import { polyHavenDownload, polyHavenSearch, type PolyHavenHit } from "../clipTypes";
import { embeddedModelFiles, libraryUsage, planMoveToLibrary, projectModels, usageText } from "../domain";
import { importProjectModel, storeMovedModels } from "../persistence";
import { Ic } from "./Icon";
import { renderModelThumb, useModelThumbs } from "./modelThumb";
import { useSceneRefs } from "./ProjectModels";

type Edit = (label: string, fn: (d: SceneDoc) => { doc: SceneDoc; sel?: { kind: "object"; id: string }; note?: string } | SceneDoc) => Promise<void>;
export interface SceneLibraryHost { project: Project; engine: Engine; blobs: BlobStore }

const FILTERS: { id: string; label: string; kinds?: SceneAssetKind[] }[] = [
  { id: "all", label: "All" }, { id: "model", label: "Models", kinds: ["model"] }, { id: "character", label: "Characters", kinds: ["character"] },
  { id: "animation", label: "Clips", kinds: ["animation"] }, { id: "hdri", label: "Skies", kinds: ["hdri"] }, { id: "texture", label: "Textures", kinds: ["texture"] },
  { id: "blocks", label: "Saved", kinds: ["location", "rig"] },
];
const KIND_ICON: Partial<Record<SceneAssetKind, string>> = { character: "person", animation: "anim-loop", hdri: "scene", texture: "effect", location: "scene", rig: "camera", model: "move3d" };
const LICENSES = ["CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0", "other"];
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);
const fileDataUrl = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(f); });
const dataUrlBlob = (u: string) => { const mime = /^data:([^;,]*)/.exec(u)?.[1] || "application/octet-stream"; const bin = atob(u.slice(u.indexOf(",") + 1)); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return new Blob([b], { type: mime }); };
/** The scatter recipe that suits a model (by its tags). */
const scatterRecipe = (a: SceneAssetInfo) => worldRecipe(a.tags.includes("pine") || a.tags.includes("conifer") ? "forest" : a.tags.includes("tree") ? "trees" : a.tags.includes("grass") ? "grass" : a.tags.includes("flower") ? "flowers" : a.tags.includes("bush") || a.tags.includes("hedge") ? "bushes" : a.tags.includes("reed") ? "reeds" : "rocks")!;

/** A thumbnail: the built-in sheet's cell, or the kind's icon. */
function Thumb({ a, url }: { a: SceneAssetInfo; url?: string }) {
  const S = 56;
  if (url) return <span className="v2-asset-thumb" aria-hidden style={{ backgroundImage: `url(${url})`, backgroundSize: "cover", backgroundPosition: "center" }} />;
  if (a.thumb === undefined) return <span className="v2-asset-thumb v2-asset-icon" aria-hidden><Ic g={KIND_ICON[a.kind] ?? "scene"} size={26} /></span>;
  const { cell, cols } = BUILTIN_THUMB_SHEET, k = S / cell;
  return <span className="v2-asset-thumb" aria-hidden style={{ backgroundImage: `url(${builtinAssetUrl(BUILTIN_THUMB_SHEET.file)})`, backgroundSize: `${cols * cell * k}px auto`, backgroundPosition: `-${(a.thumb % cols) * cell * k}px -${Math.floor(a.thumb / cols) * cell * k}px` }} />;
}

export function SceneAssetBrowser({ doc, edit, host, selected }: { doc: SceneDoc; edit: Edit; host: SceneLibraryHost; selected?: string }) {
  const { project, engine, blobs } = host;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [source, setSource] = useState<"all" | "builtin" | "project" | "polyhaven">("all");
  const [ph, setPh] = useState<{ busy?: boolean; hits?: PolyHavenHit[]; error?: string }>({});
  const [note, setNote] = useState<string>();
  const [save, setSave] = useState<{ kind: "character" | "location" | "rig"; name: string; objects: string[]; camera: string }>();
  const [pending, setPending] = useState<{ name: string; url: string; kind: SceneAssetKind; title: string }>();
  const [lic, setLic] = useState({ license: "CC0-1.0", other: "", author: "", source: "" });
  const input = useRef<HTMLInputElement>(null);
  const lib = project.sceneLibrary;
  const refs = sceneAssetRefs(doc);
  const inScene = new Set(Object.values(refs));
  // P110: thumbnails of the project's models; who uses a project asset (asked before removing it).
  const models = useMemo(() => projectModels(lib), [lib]);
  const thumbs = useModelThumbs(models, blobs);
  const sceneRefs = useSceneRefs(project, blobs);
  const [removing, setRemoving] = useState<string>();
  const embedded = embeddedModelFiles(doc);
  const [moving, setMoving] = useState(false);

  const list = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filter);
    const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return allSceneAssets(lib, source === "polyhaven" ? "all" : source).filter((a) => {
      if (filter === "character" ? !(a.kind === "character") : f?.kinds && !f.kinds.includes(a.kind)) return false;
      if (filter === "blocks" && !a.block) return false;
      if (!words.length) return true;
      const hay = `${a.title} ${a.id} ${a.tags.join(" ")}`.toLowerCase();
      return words.every((w) => hay.includes(w.replace(/(es|s)$/, "")));
    });
  }, [lib, filter, query, source]);

  const use = (a: SceneAssetInfo, how: "add" | "scatter" = "add") => void edit(how === "scatter" ? "scatter asset" : `add ${a.title}`, (d) => {
    if (how === "scatter") {
      const r = addWorldPiece(d, scatterRecipe(a), { asset: a.id, lib, props: a.size ? { size: a.size } : undefined });
      if ("error" in r) return { doc: d, note: r.error };
      return { doc: r.doc, sel: { kind: "object", id: r.ids[0] }, note: `Scattered ${a.title} (“${r.ids[0]}”).` };
    }
    const r = placeSceneAsset(d, a, {});
    if ("error" in r) return { doc: d, note: r.error };
    return { doc: r.doc, ...(r.ids[0] ? { sel: { kind: "object" as const, id: r.ids[0] } } : {}), note: [`Added ${a.title}${r.ids.length ? ` (“${r.ids.join("”, “")}”)` : ""}.`, ...r.notes].join(" ") };
  });
  const store = async (entry: Omit<ProjectSceneAsset, "file"> & { file?: Omit<NonNullable<ProjectSceneAsset["file"]>, "blobKey"> }, blob?: Blob) => {
    let e = entry as ProjectSceneAsset;
    if (blob && entry.file) { const blobKey = `scene-library/${newId("ast")}`; await blobs.put(blobKey, blob); e = { ...entry, file: { ...entry.file, blobKey } }; }
    return engine.dispatch(cmd.setSceneLibraryAsset(e));
  };
  const getPolyHaven = async (h: PolyHavenHit) => {
    setPh({ ...ph, busy: true });
    try {
      if (!lib?.[h.id]) {
        const got = await polyHavenDownload(h.id);
        if ("error" in got) { setPh({ ...ph, busy: false, error: got.error }); return; }
        if (!(await store(got.entry, got.blob))) { setPh({ ...ph, busy: false, error: "Couldn't add it to the project library." }); return; }
      }
      setPh({ ...ph, busy: false });
      const info = allSceneAssets(engine.getState().project.sceneLibrary, "project").find((x) => x.id === h.id);
      if (info) use(info);
    } catch (e) { setPh({ ...ph, busy: false, error: (e as Error).message }); }
  };
  const searchPh = async () => {
    setPh({ busy: true });
    const k = filter === "hdri" ? "hdri" : filter === "texture" ? "texture" : undefined;
    const r = await polyHavenSearch(query, k, 24);
    setPh("error" in r ? { error: r.error } : { hits: r.hits });
  };
  const saveBlock = async () => {
    if (!save || !save.name.trim()) return;
    const b = blockFromScene(doc, save.kind, { objects: save.kind === "character" ? [save.objects[0]] : save.objects, camera: save.camera }, lib);
    if ("error" in b) { setNote(b.error); return; }
    const now = new Date().toISOString();
    for (const e of b.embedded) {
      const blob = dataUrlBlob(e.dataUrl);
      await store({ id: e.id, title: e.title ?? e.file, kind: /\.hdr$/i.test(e.file) ? "hdri" : /\.(jpe?g|png|webp)$/i.test(e.file) ? "texture" : "model", license: e.license ?? "as in the scene it came from", ...(e.author ? { author: e.author } : {}), ...(e.source ? { source: e.source } : {}), file: { name: e.file, mime: blob.type, bytes: blob.size }, createdAt: now }, blob);
    }
    const same = Object.values(lib ?? {}).find((x) => x.kind === save.kind && x.title.toLowerCase() === save.name.trim().toLowerCase());
    const id = same?.id ?? projectAssetId(lib, save.name);
    const ok = await store({ id, title: save.name.trim(), kind: save.kind, license: "project building block (its files keep their own licences)", block: b.block, createdAt: now });
    setNote(ok ? `Saved “${save.name.trim()}” to the project library: Add it in any scene of this project.` : "Couldn't save it.");
    if (ok) setSave(undefined);
  };
  const importFile = async () => {
    const p = pending; if (!p) return;
    const license = lic.license === "other" ? lic.other.trim() : lic.license;
    const blob = dataUrlBlob(p.url);
    if (/\.(glb|vrm)$/i.test(p.name) && (p.kind === "model" || p.kind === "character" || p.kind === "animation")) {
      // P110: read like a media-library model (metadata, thumbnail; the same file is stored once).
      const r = await importProjectModel(blobs, lib, [{ name: p.name, blob }], { title: p.title || p.name, ...(p.kind !== "model" ? { kind: p.kind } : {}), license, ...(lic.author ? { author: lic.author } : {}), ...(lic.source ? { source: lic.source } : {}), thumb: renderModelThumb });
      setPending(undefined);
      if ("error" in r) { setNote(r.error); return; }
      const ok = r.reused || engine.dispatch(cmd.setSceneLibraryAsset(r.entry, `Import 3D model ${r.entry.title}`));
      setNote(ok ? (r.reused ? r.warnings[r.warnings.length - 1] : `${r.entry.title} is in the project library (stored once for every scene).`) : "Couldn't import it.");
      return;
    }
    const id = projectAssetId(lib, p.title || p.name.replace(/\.[^.]+$/, ""));
    const ok = await store({ id, title: p.title || p.name, kind: p.kind, license, ...(lic.author ? { author: lic.author } : {}), ...(lic.source ? { source: lic.source } : {}), file: { name: p.name, mime: blob.type, bytes: blob.size }, createdAt: new Date().toISOString() }, blob);
    setPending(undefined);
    setNote(ok ? `${p.title || p.name} is in the project library (stored once for every scene).` : "Couldn't import it.");
  };

  /** P110: embedded model files → project models (one project undo step), then the scene refers to them (one scene step). */
  const moveToLibrary = async () => {
    setMoving(true);
    try {
      const plan = planMoveToLibrary(doc, lib);
      if (!plan.moves.length) { setNote(plan.skipped.map((x) => `${x.file}: ${x.why}`).join(" ") || "Nothing to move."); return; }
      const entries = await storeMovedModels(blobs, plan.moves, renderModelThumb);
      if (entries.length && !engine.dispatch(entries.map((e) => cmd.setSceneLibraryAsset(e)), `Library: ${entries.length} 3D model${entries.length === 1 ? "" : "s"} from the scene`)) { setNote("Couldn't add them to the project library."); return; }
      const lib2 = engine.getState().project.sceneLibrary;
      await edit("move models to project library", (d) => {
        const p2 = planMoveToLibrary(d, lib2);
        return { doc: p2.doc, note: `Moved ${p2.moves.map((m) => m.file).join(", ")} to the project library${p2.skipped.length ? ` (kept: ${p2.skipped.map((x) => x.file).join(", ")})` : ""}.` };
      });
    } finally { setMoving(false); }
  };

  const objects = Array.isArray(doc.objects) ? doc.objects : [];
  const characters = objects.filter((o) => o.character && typeof o.character === "object");
  const cameras = ["camera", ...(Array.isArray(doc.world?.cameras) ? doc.world!.cameras!.map((c) => c.id) : [])];
  const credits = sceneAssetCredits(doc, lib);

  return <div className="v2-asset-browser" data-testid="scene-asset-browser">
    <h6>Asset library</h6>
    <p className="v2-abnote">Built-in CC0 set ({kb(BUILTIN_BYTES)}: Kenney, Quaternius, Poly Haven; files load only when a scene uses them) and this project’s library. Scenes refer to assets, so nothing is copied.</p>
    <input className="v2-asset-search" type="search" placeholder="Search assets (house, pine, walk, dusk…)" aria-label="Search assets" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="scene-asset-search" />
    <div className="v2-sed-row v2-asset-filters" role="tablist" aria-label="Asset kind">
      {FILTERS.map((f) => <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={`v2-btn${filter === f.id ? " v2-on" : ""}`} data-filter={f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
    </div>
    <div className="v2-sed-row v2-asset-filters" role="tablist" aria-label="Where">
      {(["all", "builtin", "project", "polyhaven"] as const).map((s) => <button key={s} type="button" role="tab" aria-selected={source === s} className={`v2-btn${source === s ? " v2-on" : ""}`} data-source={s} onClick={() => { setSource(s); setPh({}); }}>{{ all: "Everywhere", builtin: "Built-in", project: "This project", polyhaven: "Poly Haven" }[s]}</button>)}
    </div>
    {source === "polyhaven" ? <div data-testid="scene-polyhaven">
      <p className="v2-abnote">Poly Haven (CC0) skies and textures, fetched at 1K into this project’s library when you add one.</p>
      <button type="button" className="v2-btn" disabled={ph.busy} onClick={() => void searchPh()}><Ic g="⇪" size={16} /> {ph.busy ? "Working…" : "Search Poly Haven"}</button>
      {ph.error && <p className="v2-abnote" role="alert">{ph.error}</p>}
      <ul className="v2-scene-list" aria-label="Poly Haven results">
        {(ph.hits ?? []).map((h) => <li key={h.id} className="v2-sed-row"><span>{h.title}</span> <small>{h.kind}{lib?.[h.id] ? " · in project" : ""}</small>
          <button type="button" className="v2-btn" disabled={ph.busy} onClick={() => void getPolyHaven(h)}>{h.kind === "hdri" ? "Use as sky" : "Add"}</button></li>)}
      </ul>
    </div> : <ul className="v2-asset-grid" aria-label="Assets" data-testid="scene-asset-grid">
      {list.slice(0, 120).map((a) => <li key={`${a.origin}:${a.id}`} className="v2-asset-card" data-asset={a.id} title={`${a.title} — ${a.tags.join(", ")}${a.author ? ` · ${a.author}` : ""} · ${a.license}`}>
        <Thumb a={a} url={a.origin === "project" ? thumbs[a.id] : undefined} />
        <span className="v2-asset-name">{a.title}</span>
        <small>{a.block ? a.kind : `${a.kind} · ${kb(a.bytes)}`}{a.origin === "project" ? " · project" : ""}{inScene.has(a.id) ? " · in scene" : ""}</small>
        <span className="v2-asset-actions">
          <button type="button" className="v2-btn" data-use={a.id} onClick={() => use(a)}>{a.kind === "hdri" ? "Sky" : a.kind === "animation" ? "Add clip" : a.block ? "Place" : "Add"}</button>
          {a.kind === "model" && <button type="button" className="v2-btn" data-scatter={a.id} onClick={() => use(a, "scatter")} title="Scatter copies over the ground">Scatter</button>}
          {a.origin === "project" && <button type="button" className="v2-icon" aria-label={`Remove ${a.title} from the project library`} onClick={() => { const u = libraryUsage(project, sceneRefs).byId.get(a.id); if (u?.scenes.length || u?.blocks.length) setRemoving(a.id); else engine.dispatch(cmd.removeSceneLibraryAsset(a.id)); }}><Ic g="🗑" size={14} /></button>}
        </span>
      </li>)}
      {!list.length && <li className="v2-abnote">Nothing matches{source === "project" ? " in this project’s library" : ""}.</li>}
    </ul>}
    {note && <p className="v2-abnote" role="status">{note}</p>}
    {removing && lib?.[removing] && <div className="v2-sed-form v2-model-confirm" role="alertdialog" aria-label={`Remove ${lib[removing].title}?`} data-testid="scene-library-remove-confirm">
      <p><b>Remove {lib[removing].title} from the project?</b> {usageText({ ...(libraryUsage(project, sceneRefs).byId.get(removing) ?? { scenes: [], blocks: [] }) }, lib)} Those scenes will show it as a missing file until you undo.</p>
      <span className="v2-sed-row">
        <button type="button" className="v2-btn danger" onClick={() => { engine.dispatch(cmd.removeSceneLibraryAsset(removing)); setRemoving(undefined); }}>Remove anyway</button>
        <button type="button" className="v2-btn" onClick={() => setRemoving(undefined)}>Keep it</button>
      </span>
    </div>}

    {embedded.length > 0 && <div className="v2-sed-form" data-testid="scene-move-to-library">
      <p className="v2-abnote">This scene embeds {embedded.length} model file{embedded.length === 1 ? "" : "s"} ({embedded.join(", ")}). Move {embedded.length === 1 ? "it" : "them"} to the project library: stored once, usable by every scene, and this scene draws exactly as before.</p>
      <button type="button" className="v2-btn" disabled={moving} onClick={() => void moveToLibrary()}><Ic g="⇪" size={16} /> {moving ? "Moving…" : "Move to project library"}</button>
    </div>}
    {Object.keys(refs).length > 0 && <>
      <p className="v2-abnote">Used by reference in this scene:</p>
      <ul className="v2-scene-list" aria-label="Scene asset refs" data-testid="scene-asset-refs">
        {Object.entries(refs).map(([file, id]) => {
          const users = sceneFileUsers(doc, file);
          return <li key={file} className="v2-sed-row"><code>{file}</code> <small>{id}{users.length ? ` · ${users.join(", ")}` : " · unused"}</small>
            {!users.length && <button type="button" className="v2-icon" aria-label={`Remove ${file}`} onClick={() => void edit("remove asset ref", (d) => { const r = removeAssetRef(d, file); return "error" in r ? { doc: d, note: r.error } : r.doc; })}><Ic g="🗑" size={14} /></button>}
          </li>;
        })}
      </ul>
      {credits.length > 0 && <details><summary>Credits</summary><ul className="v2-scene-list">{credits.map((c) => <li key={c}><small>{c}</small></li>)}</ul></details>}
    </>}

    <h6>Save to the project library</h6>
    {!save ? <div className="v2-sed-row" data-testid="scene-save-block">
      <button type="button" className="v2-btn" disabled={!characters.length} onClick={() => { const c = characters.find((o) => o.id === selected) ?? characters[0]; setSave({ kind: "character", name: c?.name ?? c?.id ?? "", objects: c ? [c.id] : [], camera: "camera" }); }}><Ic g="person" size={16} /> Save character…</button>
      <button type="button" className="v2-btn" disabled={!objects.length} onClick={() => setSave({ kind: "location", name: doc.name ?? "", objects: objects.filter((o) => !o.character).map((o) => o.id), camera: "camera" })}><Ic g="scene" size={16} /> Save location…</button>
      <button type="button" className="v2-btn" onClick={() => setSave({ kind: "rig", name: "", objects: [], camera: "camera" })}><Ic g="camera" size={16} /> Save camera rig…</button>
    </div> : <div className="v2-sed-form" data-testid="scene-save-form">
      <label className="v2-sed-field"><span>Name (scenes use it, e.g. “Ana”, “the tavern”)</span><input value={save.name} onChange={(e) => setSave({ ...save, name: e.target.value })} aria-label="Name" /></label>
      {save.kind === "character" && <label className="v2-sed-field"><span>Character</span><select value={save.objects[0]} onChange={(e) => setSave({ ...save, objects: [e.target.value] })}>{characters.map((o) => <option key={o.id} value={o.id}>{o.name ?? o.id}</option>)}</select></label>}
      {save.kind === "location" && <fieldset className="v2-asset-objects"><legend>Objects in the location</legend>
        {objects.map((o) => <label key={o.id}><input type="checkbox" checked={save.objects.includes(o.id)} onChange={(e) => setSave({ ...save, objects: e.target.checked ? [...save.objects, o.id] : save.objects.filter((x) => x !== o.id) })} /> {o.name ?? o.id}</label>)}
      </fieldset>}
      {save.kind === "rig" && <label className="v2-sed-field"><span>Camera (with its moves)</span><select value={save.camera} onChange={(e) => setSave({ ...save, camera: e.target.value })}>{cameras.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>}
      <span className="v2-sed-row">
        <button type="button" className="v2-btn" disabled={!save.name.trim() || (save.kind !== "rig" && !save.objects.length)} onClick={() => void saveBlock()}>Save</button>
        <button type="button" className="v2-btn" onClick={() => setSave(undefined)}>Cancel</button>
      </span>
    </div>}

    <button type="button" className="v2-btn" onClick={() => input.current?.click()}><Ic g="⇪" size={16} /> Import into the project library (GLB, VRM, clip, texture, HDRI)…</button>
    <input ref={input} type="file" hidden accept=".glb,.vrm,.png,.jpg,.jpeg,.webp,.hdr" data-testid="scene-project-import" onChange={(e) => {
      const f = e.target.files?.[0]; e.target.value = "";
      if (f) void fileDataUrl(f).then((url) => {
        const name = f.name.replace(/[^A-Za-z0-9 _.()-]/g, "_").replace(/^[^A-Za-z0-9]+/, "") || "asset.glb";
        const kind: SceneAssetKind = /\.hdr$/i.test(name) ? "hdri" : /\.(png|jpe?g|webp)$/i.test(name) ? "texture" : /\.vrm$/i.test(name) ? "character" : "model";
        setPending({ name, url, kind, title: name.replace(/\.[^.]+$/, "") });
      });
    }} />
    {pending && <div className="v2-sed-form" data-testid="scene-project-import-form">
      <p className="v2-abnote">{pending.name}: what it is and where it came from.</p>
      <label className="v2-sed-field"><span>Name</span><input value={pending.title} onChange={(e) => setPending({ ...pending, title: e.target.value })} aria-label="Asset name" /></label>
      <label className="v2-sed-field"><span>Kind</span><select value={pending.kind} onChange={(e) => setPending({ ...pending, kind: e.target.value as SceneAssetKind })}>{(["model", "character", "animation", "texture", "hdri"] as const).map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
      <label className="v2-sed-field"><span>Licence</span><select value={lic.license} onChange={(e) => setLic({ ...lic, license: e.target.value })}>{LICENSES.map((l) => <option key={l} value={l}>{l === "other" ? "Other…" : l}</option>)}</select></label>
      {lic.license === "other" && <label className="v2-sed-field"><span>Licence name</span><input value={lic.other} onChange={(e) => setLic({ ...lic, other: e.target.value })} /></label>}
      <label className="v2-sed-field"><span>Author</span><input value={lic.author} onChange={(e) => setLic({ ...lic, author: e.target.value })} /></label>
      <label className="v2-sed-field"><span>Source (https://…)</span><input value={lic.source} onChange={(e) => setLic({ ...lic, source: e.target.value })} /></label>
      <span className="v2-sed-row">
        <button type="button" className="v2-btn" disabled={lic.license === "other" && !lic.other.trim()} onClick={() => void importFile()}>Add to project library</button>
        <button type="button" className="v2-btn" onClick={() => setPending(undefined)}>Cancel</button>
      </span>
    </div>}
  </div>;
}
