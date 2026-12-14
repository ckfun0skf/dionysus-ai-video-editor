/**
 * Scene Phase 8 (#363): the scene editor's Shot section (desktop form and phone sheet). Film a whole shot from a few
 * words — the set (a template, or this scene as it is), the characters, the action, a camera plan ("wide → slow orbit →
 * close-up with focus pull") and the mood — reviewed and fixed in words (`filmShot`), with what it made, fixed and
 * couldn't fix shown underneath. Filming replaces the scene (asked first when it has objects) and is one step of the
 * editor's undo. A sequence (one line per shot) is filmed on the same set and cast with continuity and added after this
 * clip on the timeline (one project undo step).
 */
import { useMemo, useState } from "react";
import {
  filmSequence, filmShot, findPlacement, newId, ops, parseShotLine, SCENE_MIME, sceneMediaRef, sceneTemplateList, secondsToTicks,
  sceneShotGroup, sceneShotLabel, sceneShotRanges, splitSceneClipIntoShots,
  type AssetVersion, type FilmShotReport, type Placement, type Project, type SceneDoc,
} from "../domain";
import { cmd } from "../engine";
import { Ic } from "./Icon";
import { ConfirmDialog } from "./Timeline";
import type { SceneLibraryHost } from "./SceneAssetBrowser";

type Edit = (label: string, fn: (d: SceneDoc) => { doc: SceneDoc; note?: string } | SceneDoc) => Promise<void>;
const THIS_SCENE = "";

/** One line for the editor: made, fixed, open. */
export function shotSummary(r: FilmShotReport): string {
  return [`Filmed: ${r.made} Shots: ${r.shots}.`, r.fixed.length ? `Fixed: ${r.fixed.join(" ")}` : "", r.open.length ? `Still open: ${r.open.join(" ")}` : "The review found nothing to fix.", r.skipped?.length ? `Skipped: ${r.skipped.join(" ")}` : ""].filter(Boolean).join(" ");
}

export function SceneShotSection({ doc, edit, host, all, sample = false }: { doc: SceneDoc; edit: Edit; host?: SceneLibraryHost & { placement?: Placement; dirty?: boolean }; all: boolean; /** P104: the untouched sample scene: a place is picked by default and it is replaced without asking. */ sample?: boolean }) {
  const lib = host?.project.sceneLibrary;
  const templates = useMemo(() => sceneTemplateList(lib), [lib]);
  const [tpl, setTpl] = useState(doc.objects.length && !sample ? THIS_SCENE : templates[0].id);
  const [cast, setCast] = useState(""), [action, setAction] = useState(""), [camera, setCamera] = useState("wide → slow orbit → close-up with focus pull");
  const [mood, setMood] = useState(""), [dur, setDur] = useState("");
  const [lines, setLines] = useState("");
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string>();
  const t = templates.find((x) => x.id === tpl);

  const input = () => {
    const names = cast.split(",").map((s) => s.trim()).filter(Boolean);
    const sec = Number(dur);
    return {
      ...(tpl ? { template: tpl } : {}), ...(names.length ? { characters: names } : {}), ...(action.trim() ? { action: action.trim() } : {}),
      ...(camera.trim() ? { camera: camera.trim() } : {}), ...(mood.trim() ? { mood: mood.trim() } : {}), ...(dur && sec > 0 ? { durationSec: sec } : {}),
    };
  };
  const film = () => {
    setAsking(false);
    let msg: string | undefined;
    const aspect = host ? host.project.settings.width / host.project.settings.height : 16 / 9;
    void edit("film shot", (d) => {
      const r = filmShot(input(), { base: d, lib, aspect });
      if ("error" in r) { msg = r.error; return d; }
      msg = shotSummary(r.report);
      return { doc: r.doc, note: msg };
    }).then(() => setNote(msg));
  };
  const sequence = async () => {
    if (!host?.placement || !tpl) return;
    const { engine, blobs, project } = host;
    const shots = lines.split("\n").map((s) => s.trim()).filter(Boolean);
    const names = cast.split(",").map((s) => s.trim()).filter(Boolean);
    const r = filmSequence({ template: tpl, ...(names.length ? { characters: names } : {}), ...(mood.trim() ? { mood: mood.trim() } : {}), shots: shots.map(parseShotLine), name: doc.name ?? "Shot" }, { lib, aspect: project.settings.width / project.settings.height });
    if ("error" in r) { setNote(r.error); return; }
    // The shots go after this clip on its track, back to back.
    const made: { assetId: string; version: AssetVersion; durSec: number; name: string }[] = [];
    for (const [i, s] of r.shots.entries()) {
      const assetId = newId("ast"), id = newId("ver"), blobKey = `${assetId}/${id}`;
      await blobs.put(blobKey, new Blob([JSON.stringify(s.doc, null, 2)], { type: SCENE_MIME }));
      made.push({ assetId, version: { id, createdAt: new Date().toISOString(), media: sceneMediaRef(blobKey), provenance: { source: "import", inputs: [] } }, durSec: s.doc.durationSec ?? 5, name: s.line.name ?? `${doc.name ?? "Shot"} ${i + 1}` });
    }
    const pl = host.placement;
    const ok = engine.dispatch({ label: `Film ${made.length} shots`, apply: (p: Project) => {
      const root = p.compositions[p.rootCompositionId];
      const found = findPlacement(root, pl.id);
      const trackId = found?.track.id ?? ops.mainTrack(root)?.id;
      if (!trackId) return p;
      let at = pl.startTicks + pl.durationTicks;
      let q: Project = { ...p, assets: { ...p.assets } };
      for (const m of made) {
        q.assets[m.assetId] = { id: m.assetId, kind: "scene", name: m.name, selectedVersionId: m.version.id, versions: [m.version] };
        const next: Placement = { id: newId("plc"), startTicks: at, durationTicks: Math.max(1, secondsToTicks(m.durSec)), sourceInTicks: 0, source: { kind: "assetVersion", assetId: m.assetId, versionId: m.version.id }, clipType: "scene" };
        at += next.durationTicks;
        q = { ...q, compositions: { ...q.compositions, [q.rootCompositionId]: ops.insertPlacement(q.compositions[q.rootCompositionId], trackId, next) } };
      }
      return q;
    } });
    const open = r.shots.reduce((n, s) => n + s.report.open.length, 0);
    setNote(ok ? `Filmed ${made.length} shots after this clip (one set and cast, each starting where the last ended): ${r.shots.map((s, i) => `${i + 1}. ${s.report.shots}`).join("; ")}.${open ? ` ${open} problem${open === 1 ? "" : "s"} still open.` : " The review found nothing to fix."}` : "Couldn't add the shots.");
  };

  // P105: one timeline clip per shot (the same scene asset; saving updates every piece).
  const ranges = useMemo(() => sceneShotRanges(doc), [doc]);
  const here = host?.placement && findPlacement(host.project.compositions[host.project.rootCompositionId], host.placement.id)?.placement;
  const group = here?.sceneShot ? sceneShotGroup(host!.project, here.sceneShot.group) : [];
  const splitShots = () => {
    if (!host || !here) return;
    const r = splitSceneClipIntoShots(host.project, here.id, ranges);
    if (!r.ok) { setNote(r.error); return; }
    const ok = host.engine.dispatch(cmd.splitSceneShots(here.id, ranges, r.clips.slice(1)));
    setNote(ok ? `Split into ${r.clips.length} shot clips on the timeline. Each plays its shot of this scene; saving the scene updates all of them.${r.note ? ` ${r.note}` : ""}` : "Couldn't split the clip.");
  };
  const shotClips = here && ranges.length > 1 && <div className="v2-sed-shotclips" data-testid="scene-shot-clips">
    <h5><Ic g="✂" size={14} /> Shot clips on the timeline</h5>
    {group.length > 1
      ? <p className="v2-abnote">This clip plays {sceneShotLabel(here.sceneShot!, group.findIndex((x) => x.id === here.id) + 1)}, one of {group.length} shot clips of this scene. Saving the scene updates all of them, and cuts them again when a shot moves.</p>
      : <p className="v2-abnote">{ranges.length} shots: {ranges.map((r, i) => sceneShotLabel(r, i + 1)).join(" / ")}. Split the clip so each shot is its own clip on the timeline (trim, reorder or add a transition per shot); saving the scene still updates all of them.</p>}
    {group.length <= 1 && <button type="button" className="v2-btn" data-testid="scene-split-shots" disabled={!!host?.dirty} title={host?.dirty ? "Save the scene first: the shot clips play the saved scene" : "Cut this clip at every shot start"} onClick={splitShots}>
      <Ic g="✂" size={16} /> Split into shot clips</button>}
  </div>;

  return <div className="v2-sed-template" data-testid="scene-shot">
    {shotClips}
    {all && <h5><Ic g="camera" size={14} /> Film a shot</h5>}
    <p className="v2-abnote">Describe the shot in words: it is staged, lit, blocked, filmed and reviewed in one step.</p>
    <label className="v2-sed-field"><span>Set</span>
      <select aria-label="Shot set" value={tpl} onChange={(e) => setTpl(e.target.value)} data-testid="scene-shot-set">
        <option value={THIS_SCENE}>This scene as it is</option>
        {templates.map((x) => <option key={x.id} value={x.id}>{x.title}{x.from === "project" ? " (this project)" : ""}</option>)}
      </select>
    </label>
    {t && <label className="v2-sed-field"><span>Characters (names, in role order)</span>
      <input type="text" aria-label="Shot characters" placeholder={t.roles.join(", ")} value={cast} onChange={(e) => setCast(e.target.value)} />
    </label>}
    <label className="v2-sed-field"><span>Action</span>
      <textarea aria-label="Shot action" rows={2} placeholder="Hero walks to the lantern, turns to camera and waves." value={action} onChange={(e) => setAction(e.target.value)} />
    </label>
    <label className="v2-sed-field"><span>Camera</span>
      <input type="text" aria-label="Shot camera" placeholder="wide → slow orbit → close-up with focus pull" value={camera} onChange={(e) => setCamera(e.target.value)} />
    </label>
    <div className="v2-sed-row v2-sed-wrap">
      <label className="v2-sed-field"><span>Mood</span><input type="text" aria-label="Shot mood" placeholder="dusk fading to night" value={mood} onChange={(e) => setMood(e.target.value)} /></label>
      <label className="v2-sed-field"><span>Seconds</span><input type="number" min={1} max={600} aria-label="Shot seconds" placeholder="auto" value={dur} onChange={(e) => setDur(e.target.value)} /></label>
    </div>
    <button type="button" className="v2-btn primary" data-testid="scene-shot-film" onClick={() => (doc.objects.length && tpl && !sample ? setAsking(true) : film())}><Ic g="camera" size={16} /> Film shot</button>
    {t && host?.placement && <>
      <label className="v2-sed-field"><span>Sequence (one line per shot: action | camera | seconds)</span>
        <textarea aria-label="Shot sequence" rows={3} placeholder={"Ana walks to the lantern | wide → full\nAna turns to Ben and waves | medium → close-up"} value={lines} onChange={(e) => setLines(e.target.value)} />
      </label>
      <button type="button" className="v2-btn" data-testid="scene-shot-sequence" disabled={!lines.trim()} onClick={() => void sequence()}><Ic g="scene" size={16} /> Film the sequence after this clip</button>
    </>}
    {note && <p className="v2-abnote" role="status" data-testid="scene-shot-note">{note}</p>}
    {asking && <ConfirmDialog title="Replace the scene?" message={`The scene becomes a new shot on “${t?.title}”. Its objects, events and cameras are replaced (Undo brings them back).`} confirm="Replace" onCancel={() => setAsking(false)} onConfirm={film} />}
  </div>;
}
