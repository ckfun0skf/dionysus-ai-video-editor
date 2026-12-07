/**
 * Scene Phase 7 (#362): the scene editor's Template section (desktop form and phone sheet). Start the scene from a
 * template — built-in (village street at dusk, forest clearing, tavern interior, rooftop at night, beach at golden
 * hour, classroom) or one saved in this project — with the overrides the agent tool takes (time of day, a change of
 * light, palette, post, the characters filling its roles, blocking), and save the scene as a project template. Starting
 * replaces the scene (asked first when it has objects) and is one step of the editor's undo; saving a template is one
 * project undo step (its embedded models and images go to the project library once).
 */
import { useMemo, useState } from "react";
import {
  newId, projectAssetId, SCENE_PALETTES, SCENE_POST_PRESETS, sceneTemplateList, templateFromScene, TIMES_OF_DAY, sceneFromTemplate,
  type ProjectSceneAsset, type SceneDoc, type ScenePalette, type ScenePostPreset, type TemplateOverrides, type TimeOfDay,
} from "../domain";
import { cmd } from "../engine";
import { Ic } from "./Icon";
import { ConfirmDialog } from "./Timeline";
import type { SceneLibraryHost } from "./SceneAssetBrowser";

type Edit = (label: string, fn: (d: SceneDoc) => { doc: SceneDoc; note?: string } | SceneDoc) => Promise<void>;
const dataUrlBlob = (u: string) => { const mime = /^data:([^;,]*)/.exec(u)?.[1] || "application/octet-stream"; const bin = atob(u.slice(u.indexOf(",") + 1)); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return new Blob([b], { type: mime }); };
const LABEL: Record<string, string> = { "": "—" };

export function SceneTemplateSection({ doc, edit, host, all, sample = false }: { doc: SceneDoc; edit: Edit; host?: SceneLibraryHost; all: boolean; /** P104: the untouched sample scene: replaced without asking. */ sample?: boolean }) {
  const lib = host?.project.sceneLibrary;
  const list = useMemo(() => sceneTemplateList(lib), [lib]);
  const [tpl, setTpl] = useState(list[0].id);
  const [tod, setTod] = useState(""), [timeTo, setTimeTo] = useState(""), [palette, setPalette] = useState(""), [post, setPost] = useState("");
  const [cast, setCast] = useState(""), [blocking, setBlocking] = useState("");
  const [asking, setAsking] = useState(false);
  const [saveName, setSaveName] = useState<string>();
  const [note, setNote] = useState<string>();
  const t = list.find((x) => x.id === tpl) ?? list[0];

  const overrides = (): TemplateOverrides => {
    const names = cast.split(",").map((s) => s.trim()).filter(Boolean);
    return {
      ...(tod ? { timeOfDay: tod as TimeOfDay } : {}), ...(timeTo ? { timeTo: timeTo as TimeOfDay } : {}),
      ...(palette ? { palette: palette as ScenePalette } : {}), ...(post ? { post: post as ScenePostPreset } : {}),
      ...(names.length ? { characters: names } : {}), ...(blocking.trim() ? { blocking: blocking.trim() } : {}),
      ...(typeof doc.durationSec === "number" && doc.objects.length === 0 ? { durationSec: doc.durationSec } : {}),
    };
  };
  const start = () => {
    setAsking(false);
    let msg: string | undefined;
    void edit(`template: ${t.title}`, (d) => {
      const r = sceneFromTemplate(t.id, overrides(), lib);
      if ("error" in r) { msg = r.error; return d; }
      return { doc: r.doc, note: `Started from “${r.report.title}”: ${r.report.roles.map((x) => x.id).join(", ") || "no characters"}; shots ${r.report.shots}.` };
    }).then(() => setNote(msg));
  };
  const save = async () => {
    const name = saveName?.trim();
    if (!host || !name) return;
    const { engine, blobs } = host;
    const r = templateFromScene(doc, lib);
    const now = new Date().toISOString();
    for (const e of r.embedded) {
      const blob = dataUrlBlob(e.dataUrl), blobKey = `scene-library/${newId("ast")}`;
      await blobs.put(blobKey, blob);
      const kind = /\.hdr$/i.test(e.file) ? "hdri" : /\.(jpe?g|png|webp)$/i.test(e.file) ? "texture" : "model";
      engine.dispatch(cmd.setSceneLibraryAsset({ id: e.id, title: e.title ?? e.file, kind, license: e.license ?? "as in the scene it came from", ...(e.author ? { author: e.author } : {}), ...(e.source ? { source: e.source } : {}), file: { blobKey, name: e.file, mime: blob.type, bytes: blob.size }, createdAt: now }));
    }
    const same = Object.values(lib ?? {}).find((x) => x.kind === "template" && x.title.toLowerCase() === name.toLowerCase());
    const entry: ProjectSceneAsset = { id: same?.id ?? projectAssetId(lib, name), title: name, kind: "template", license: "project template (its files keep their own licences)", block: { scene: r.scene }, createdAt: now };
    const ok = engine.dispatch(cmd.setSceneLibraryAsset(entry));
    setNote(ok ? `Saved “${name}” as a template of this project: start any scene from it here, or with use_template.` : "Couldn't save the template.");
    if (ok) setSaveName(undefined);
  };

  return <div className="v2-sed-template" data-testid="scene-templates">
    {all && <h5><Ic g="scene" size={14} /> Template</h5>}
    <p className="v2-abnote">Start from a whole scene: set, light, world, characters and cameras already placed (built-in CC0 assets).</p>
    <label className="v2-sed-field"><span>Template</span>
      <select aria-label="Template" value={t.id} onChange={(e) => setTpl(e.target.value)} data-testid="scene-template-pick">
        {list.map((x) => <option key={x.id} value={x.id}>{x.title}{x.from === "project" ? " (this project)" : ""}</option>)}
      </select>
    </label>
    <p className="v2-abnote" data-testid="scene-template-about">{t.description} Roles: {t.roles.join(", ") || "none"}.</p>
    <div className="v2-sed-row v2-sed-wrap">
      <Pick label="Time of day" value={tod} options={["", ...TIMES_OF_DAY]} onChange={setTod} />
      <Pick label="Light changes to" value={timeTo} options={["", ...TIMES_OF_DAY]} onChange={setTimeTo} />
      <Pick label="Palette" value={palette} options={["", ...SCENE_PALETTES]} onChange={setPalette} />
      <Pick label="Post" value={post} options={["", ...SCENE_POST_PRESETS]} onChange={setPost} />
    </div>
    <label className="v2-sed-field"><span>Characters (names, in role order)</span>
      <input type="text" aria-label="Characters" placeholder={t.roles.join(", ")} value={cast} onChange={(e) => setCast(e.target.value)} />
    </label>
    <label className="v2-sed-field"><span>Blocking (optional)</span>
      <textarea aria-label="Template blocking" rows={2} placeholder="Hero walks to the lantern and waves." value={blocking} onChange={(e) => setBlocking(e.target.value)} />
    </label>
    <button type="button" className="v2-btn primary" data-testid="scene-template-start" onClick={() => (doc.objects.length && !sample ? setAsking(true) : start())}><Ic g="scene" size={16} /> Start from template</button>
    {host && (saveName === undefined
      ? <button type="button" className="v2-btn" data-testid="scene-template-save" onClick={() => setSaveName(doc.name ?? "")}><Ic g="⇪" size={16} /> Save as template…</button>
      : <span className="v2-sed-row">
        <input type="text" aria-label="Template name" placeholder="The inn" value={saveName} onChange={(e) => setSaveName(e.target.value)} />
        <button type="button" className="v2-btn" disabled={!saveName.trim()} onClick={() => void save()}>Save</button>
        <button type="button" className="v2-btn" onClick={() => setSaveName(undefined)}>Cancel</button>
      </span>)}
    {note && <p className="v2-abnote" role="status">{note}</p>}
    {asking && <ConfirmDialog title="Replace the scene?" message={`The scene becomes “${t.title}”. Its objects, events and cameras are replaced (Undo brings them back).`} confirm="Replace" onCancel={() => setAsking(false)} onConfirm={start} />}
  </div>;
}

function Pick({ label, value, options, onChange }: { label: string; value: string; options: readonly string[]; onChange: (v: string) => void }) {
  return <label className="v2-sed-field"><span>{label}</span>
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o} value={o}>{LABEL[o] ?? o}</option>)}</select>
  </label>;
}
