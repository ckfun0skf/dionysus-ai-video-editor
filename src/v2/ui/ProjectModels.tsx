/**
 * P110: 3D models in the project media library (the 3D tab of the desktop asset browser and of the phone's Add media
 * picker). Import a GLB, a glTF with its files, a VRM character or an animation-only GLB with its licence (read once:
 * bounds, rig, clips; a thumbnail rendered once); search and filter (props, characters, animations, rigged, with
 * clips); open one for its details, the scenes that use it, a new 3D scene with it, or delete it (warned with the
 * scenes and saved blocks that use it). Models live in the project's 3D asset library (`Project.sceneLibrary`), so
 * every scene refers to the same file by id. Each library change is one project undo step.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  isModelKind, libraryUsage, MODEL_FILTERS, MODEL_IMPORT_ACCEPT, MODEL_KINDS, modelSummary, readModelFiles, searchProjectModels, usageText,
  type ModelKind, type Project, type ProjectSceneAsset, type ReadModel, type SceneRefsRead,
} from "../domain";
import { cmd, type Engine } from "../engine";
import { importProjectModel, readBlobBytes, readSceneRefs } from "../persistence";
import type { BlobStore } from "../ports";
import { Ic } from "./Icon";
import { renderModelThumb, useModelThumbs } from "./modelThumb";

export interface ModelLibraryHost { project: Project; engine: Engine; blobs: BlobStore }

const LICENSES = ["CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0", "other"];
const KIND_LABEL: Record<ModelKind, string> = { model: "Prop", character: "Character", animation: "Animation" };
const KIND_ICON: Record<ModelKind, string> = { model: "move3d", character: "person", animation: "anim-loop" };

/** The refs of scene versions stored before P110 (read once from their blobs), for "in use" checks. */
export function useSceneRefs(project: Project, blobs: Pick<BlobStore, "get"> | undefined): SceneRefsRead | undefined {
  const [read, setRead] = useState<SceneRefsRead>();
  useEffect(() => {
    if (!blobs) { setRead({}); return; }
    let live = true;
    void readSceneRefs(project, blobs).then((r) => { if (live) setRead(r); }, () => { if (live) setRead({}); });
    return () => { live = false; };
  }, [project.assets, blobs]); // eslint-disable-line react-hooks/exhaustive-deps
  return read;
}

type Pending = { files: { name: string; blob: Blob }[]; read: ReadModel; title: string; kind: ModelKind };

export function ProjectModels({ host, onNewScene, layout = "picker" }: { host: ModelLibraryHost; onNewScene?: (modelIds: string[]) => void; layout?: "picker" | "panel" }) {
  const { project, engine, blobs } = host;
  const lib = project.sceneLibrary;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [lic, setLic] = useState({ license: "CC0-1.0", other: "", author: "", source: "" });
  const input = useRef<HTMLInputElement>(null);
  const refs = useSceneRefs(project, blobs);
  const usage = useMemo(() => libraryUsage(project, refs), [project, refs]);
  const list = useMemo(() => searchProjectModels(lib, { query, ...(MODEL_FILTERS.find((f) => f.id === filter)?.filter ?? {}) }), [lib, query, filter]);
  const all = useMemo(() => searchProjectModels(lib), [lib]);
  const thumbs = useModelThumbs(all, blobs);
  const sel = open ? lib?.[open] : undefined;
  useEffect(() => { setConfirm(false); }, [open]);

  const choose = async (fs: File[]) => {
    if (!fs.length) return;
    setNote(undefined);
    const files = fs.map((f) => ({ name: f.name, blob: f as Blob }));
    const read = readModelFiles(await Promise.all(files.map(async (f) => ({ name: f.name, bytes: await readBlobBytes(f.blob) }))));
    if ("error" in read) { setNote(read.error); return; }
    setPending({ files, read, title: read.name.replace(/\.[^.]+$/, ""), kind: read.kind });
  };
  const doImport = async () => {
    const p = pending; if (!p) return;
    const license = lic.license === "other" ? lic.other.trim() : lic.license;
    setBusy(true);
    try {
      const r = await importProjectModel(blobs, lib, p.files, { title: p.title, kind: p.kind, license, ...(lic.author.trim() ? { author: lic.author.trim() } : {}), ...(lic.source.trim() ? { source: lic.source.trim() } : {}), thumb: renderModelThumb });
      if ("error" in r) { setNote(r.error); return; }
      if (r.reused) { setNote(r.warnings[r.warnings.length - 1]); setPending(undefined); setOpen(r.entry.id); return; }
      if (!engine.dispatch(cmd.setSceneLibraryAsset(r.entry, `Import 3D model ${r.entry.title}`))) { setNote("Couldn't add the model."); return; }
      setPending(undefined);
      setOpen(r.entry.id);
      setNote([`${r.entry.title} is in the project (stored once; every scene can use it).`, ...r.warnings].join(" "));
    } finally { setBusy(false); }
  };
  const del = (a: ProjectSceneAsset, force: boolean) => {
    const ok = engine.dispatch(cmd.deleteProjectModel(a.id, { force, sceneRefs: refs }));
    if (ok) { setOpen(undefined); setNote(`Deleted ${a.title} (Undo restores it).`); }
    else setConfirm(true);
  };

  const users = (id: string) => usage.byId.get(id);
  const inUse = (id: string) => { const u = users(id); return (u?.scenes.length ?? 0) + (u?.blocks.length ?? 0); };

  return <section className={`v2-models is-${layout}`} aria-label="3D models" data-testid="project-models">
    <div className="v2-models-head">
      <h4 className="v2-pick-section">3D models <small>{all.length || ""}</small></h4>
      <button type="button" className="v2-btn" onClick={() => input.current?.click()} disabled={busy}><Ic g="⇪" size={16} /> Import model…</button>
    </div>
    <input ref={input} type="file" hidden multiple accept={MODEL_IMPORT_ACCEPT} aria-label="Import 3D model" data-testid="model-import-input"
      onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; void choose(fs); }} />
    {pending && <div className="v2-sed-form v2-models-form" data-testid="model-import-form">
      <p className="v2-abnote">{pending.read.name}: {modelSummary({ id: "", title: pending.title, kind: pending.kind, license: "", file: { blobKey: "", name: pending.read.name, mime: pending.read.mime, bytes: pending.read.bytes.length }, model: pending.read.meta })}{pending.read.meta.clips.length ? ` — clips: ${pending.read.meta.clips.map((c) => c.name).slice(0, 6).join(", ")}${pending.read.meta.clips.length > 6 ? "…" : ""}` : ""}</p>
      {pending.read.warnings.map((w) => <p key={w} className="v2-abnote">{w}</p>)}
      <label className="v2-sed-field"><span>Name</span><input value={pending.title} onChange={(e) => setPending({ ...pending, title: e.target.value })} aria-label="Model name" /></label>
      <label className="v2-sed-field"><span>Kind</span><select value={pending.kind} aria-label="Model kind" onChange={(e) => { const k = e.target.value; if (isModelKind(k)) setPending({ ...pending, kind: k }); }}>{MODEL_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
      <label className="v2-sed-field"><span>Licence</span><select value={lic.license} aria-label="Licence" onChange={(e) => setLic({ ...lic, license: e.target.value })}>{LICENSES.map((l) => <option key={l} value={l}>{l === "other" ? "Other…" : l}</option>)}</select></label>
      {lic.license === "other" && <label className="v2-sed-field"><span>Licence name</span><input value={lic.other} aria-label="Licence name" onChange={(e) => setLic({ ...lic, other: e.target.value })} /></label>}
      <label className="v2-sed-field"><span>Author</span><input value={lic.author} aria-label="Author" onChange={(e) => setLic({ ...lic, author: e.target.value })} /></label>
      <label className="v2-sed-field"><span>Source (https://…)</span><input value={lic.source} aria-label="Source" onChange={(e) => setLic({ ...lic, source: e.target.value })} /></label>
      <span className="v2-sed-row">
        <button type="button" className="v2-btn primary" disabled={busy || !pending.title.trim() || (lic.license === "other" && !lic.other.trim())} onClick={() => void doImport()}>{busy ? "Adding…" : "Add to project"}</button>
        <button type="button" className="v2-btn" onClick={() => setPending(undefined)}>Cancel</button>
      </span>
    </div>}
    {note && <p className="v2-abnote" role="status">{note}</p>}
    {all.length > 0 && <>
      <input className="v2-asset-search" type="search" placeholder="Search models (name, tag, clip…)" aria-label="Search 3D models" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="model-search" />
      <div className="v2-sed-row v2-asset-filters" role="tablist" aria-label="Model kind">
        {MODEL_FILTERS.map((f) => <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={`v2-btn${filter === f.id ? " v2-on" : ""}`} data-filter={f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
      </div>
    </>}
    {!all.length && !pending ? <p className="v2-muted v2-picker-empty">No 3D models yet. Import a .glb, .gltf (with its files) or .vrm: every 3D scene of this project can use it, and it is stored once.</p> : (
      <div className="v2-picker-grid v2-models-grid" data-testid="model-grid">
        {list.map((a) => { const n = inUse(a.id); return (
          <button key={a.id} type="button" className={`v2-pick-tile is-asset kind-model ${open === a.id ? "is-on" : ""}`} aria-pressed={open === a.id} title={`${a.title} — ${modelSummary(a)}`} aria-label={`${a.title}, ${KIND_LABEL[a.kind as ModelKind] ?? a.kind}`} data-model={a.id} onClick={() => setOpen(open === a.id ? undefined : a.id)}>
            {thumbs[a.id] ? <img src={thumbs[a.id]} alt="" draggable={false} /> : <b aria-hidden><Ic g={KIND_ICON[a.kind as ModelKind] ?? "move3d"} size={26} /></b>}
            <i className="v2-pick-kind" aria-hidden><Ic g={KIND_ICON[a.kind as ModelKind] ?? "move3d"} size={12} /></i>
            {n > 0 && <i className="v2-model-uses" title={`Used by ${n}`}>{n}</i>}
            <span className="v2-pick-name">{a.title}</span>
          </button>
        ); })}
        {!list.length && <p className="v2-muted">Nothing matches.</p>}
      </div>
    )}
    {sel && <div className="v2-model-details" role="region" aria-label={`3D model ${sel.title}`} data-testid="model-details">
      <div className="v2-model-details-head">
        {thumbs[sel.id] ? <img src={thumbs[sel.id]} alt="" className="v2-model-big" /> : <span className="v2-model-big v2-asset-icon" aria-hidden><Ic g={KIND_ICON[sel.kind as ModelKind] ?? "move3d"} size={40} /></span>}
        <div>
          <b>{sel.title}</b>
          <small className="v2-muted">{modelSummary(sel)}</small>
          <small className="v2-muted"><code>{sel.id}</code> · {sel.license}{sel.author ? ` · ${sel.author}` : ""}{sel.source ? <> · <a href={sel.source} target="_blank" rel="noreferrer noopener">source</a></> : null}</small>
        </div>
        <button type="button" className="v2-icon-btn" aria-label="Close details" onClick={() => setOpen(undefined)}><Ic g="✕" size={16} /></button>
      </div>
      {sel.model?.clips.length ? <p className="v2-abnote">Clips: {sel.model.clips.map((c) => `${c.name} (${c.length.toFixed(1)} s)`).join(", ")}</p> : null}
      {sel.model?.missingBones?.length ? <p className="v2-abnote">Almost a humanoid rig: missing {sel.model.missingBones.join(", ")} (give a bone map in the scene to make it act).</p> : null}
      <p className="v2-abnote" data-testid="model-usage">{usageText({ ...(users(sel.id) ?? { scenes: [], blocks: [] }), unknown: refs ? usage.unknown : [{ assetId: "", name: "" }] }, lib) || "Not used by any scene yet."}</p>
      <span className="v2-sed-row">
        {onNewScene && <button type="button" className="v2-btn primary" data-testid="model-new-scene" onClick={() => onNewScene([sel.id])}><Ic g="scene" size={16} /> New 3D scene with it</button>}
        {!confirm && <button type="button" className="v2-btn" data-testid="model-delete" onClick={() => del(sel, false)}><Ic g="🗑" size={16} /> Delete</button>}
      </span>
      <p className="v2-abnote">In a 3D scene: World › Asset library › This project — Add places it; characters act, and animations join the scene’s clips.</p>
      {confirm && <div className="v2-sed-form v2-model-confirm" role="alertdialog" aria-label={`Delete ${sel.title}?`} data-testid="model-delete-confirm">
        <p><b>Delete {sel.title}?</b> {usageText({ ...(users(sel.id) ?? { scenes: [], blocks: [] }), unknown: usage.unknown }, lib)} Those scenes will show it as a missing file until you undo or import it again.</p>
        <span className="v2-sed-row">
          <button type="button" className="v2-btn danger" data-testid="model-delete-anyway" onClick={() => del(sel, true)}>Delete anyway</button>
          <button type="button" className="v2-btn" onClick={() => setConfirm(false)}>Keep it</button>
        </span>
      </div>}
    </div>}
  </section>;
}
