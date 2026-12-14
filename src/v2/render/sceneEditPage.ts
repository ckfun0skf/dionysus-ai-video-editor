import type { SceneDoc } from "../domain/scene";
import { writeManifest } from "../domain/htmlClipPackage";
import { styledDoc } from "../domain/sceneStyle";
import { characterDataTag, SCENE_BUILD_JS, sceneFileUse, scenePageKey, worldDataTag } from "./scenePage";

/**
 * P81a: the scene editor's Edit view page. A second instance of the scene clip's page (render/scenePage.ts: the same
 * world, objects and models, in the same sandboxed HTML clip host with its CSP and pinned three.js), in editor mode:
 * a free orbit camera, a ground grid, TransformControls on the selected object, tap / click to pick. It is visible and
 * interactive, so it renders on demand (on a state, a camera move or a gizmo move), not per timeline frame, and it is
 * never used for export.
 *
 * P81b: the scene camera is drawn as a small camera with its frustum (to the look-at distance) and a yellow look-at
 * point, and each directional / point light as a handle with its three.js helper; all of them are picked and moved
 * like objects (ids `camera`, `camera:target`, `light:<index>`). Light values (colour, intensity, position) arrive with
 * the state, so moving a light does not rebuild the page.
 *
 * Messages (both ways checked by the window they come from; the editor also checks every value):
 *   page → editor  {type:"scene-edit:ready"}                                 (models loaded, listening)
 *   editor → page  {type:"scene-edit:state", state?, sel?, opts?, lights?}   (stateAt for the shown time; selected id or null;
 *                                                                              opts {mode, axis "x"|"y"|"z"|"free", snap, touch,
 *                                                                              aspect}; lights as drawn)
 *   editor → page  {type:"scene-edit:home"}                                  (back to the scene camera's view)
 *   editor → page  {type:"scene-edit:cancel"}                                (Esc in the editor: cancel the drag)
 *   page → editor  {type:"scene-edit:pick", id}                              (tapped id, or null for empty space)
 *   page → editor  {type:"scene-edit:script-issues", issues}                 (P82: [{id, message}] so far: Script objects that
 *                                                                              failed, were stopped or are slow)
 *   page → editor  {type:"scene-edit:drag", phase, id, value}                (phase start | move | end | cancel; value
 *                                                                              {position, rotation (deg, XYZ), scale})
 *
 * P106: every camera of world.cameras is drawn too (a blue body with its frustum; tapping one picks `cam:<id>`), the
 * default camera's body shows the default camera (not the one seen at the playhead), and `opts.viewfinder`
 * { camera, label, shapes } shows a picture through that camera (null: the one seen at the playhead) in a corner,
 * with the framing guides' shapes (domain/sceneGuides.ts guideShapes) drawn over it. The viewfinder is rendered with
 * the editor's helpers hidden; like the rest of this page it never reaches a clip frame or an export.
 */
export const SCENE_EDIT_JS = `import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
const view = new THREE.PerspectiveCamera(45, 1, 0.05, 500);
const orbit = new OrbitControls(view, canvas);
orbit.enableDamping = false; orbit.screenSpacePanning = true;
orbit.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
const grid = new THREE.GridHelper(20, 20, 0x9a9aa6, 0x44444e);
grid.material.transparent = true; grid.material.opacity = 0.55; grid.material.depthWrite = false;
grid.position.y = 0.003; // just above a floor at y = 0 (no z-fighting)
scene.add(grid);
const tc = new TransformControls(view, canvas);
scene.add(tc);
const outline = new THREE.BoxHelper(undefined, 0x5ad1c8); outline.visible = false; scene.add(outline);
// P81b: the scene camera as a small body (+Z towards its look-at point), its frustum and look-at point; light handles.
const shot = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 1);
const shotHelper = new THREE.CameraHelper(shot); scene.add(shotHelper);
const rigMat = new THREE.MeshBasicMaterial({ color: 0xdcdce4 });
const rig = new THREE.Group();
rig.add(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.18, 0.22), rigMat));
const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.12, 20), rigMat); lens.rotation.x = Math.PI / 2; lens.position.z = 0.16; rig.add(lens);
rig.userData.sceneId = "camera"; scene.add(rig);
const aim = new THREE.Mesh(new THREE.SphereGeometry(0.08, 20, 12), new THREE.MeshBasicMaterial({ color: 0xffd166 }));
aim.userData.sceneId = "camera:target"; scene.add(aim);
const aimLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]), new THREE.LineDashedMaterial({ color: 0xffd166, dashSize: 0.12, gapSize: 0.08 }));
scene.add(aimLine);
function syncRig() {
  shot.position.copy(rig.position); shot.lookAt(aim.position);
  const d = Math.max(0.3, rig.position.distanceTo(aim.position));
  shot.near = Math.min(0.1, d / 10); shot.far = d; shot.updateProjectionMatrix(); shot.updateMatrixWorld(); shotHelper.update();
  rig.lookAt(aim.position);
  aimLine.geometry.setFromPoints([rig.position, aim.position]); aimLine.computeLineDistances();
}
const handles = lightNodes.map((L, i) => {
  if (!(L.isDirectionalLight || L.isPointLight)) return null;
  const h = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  h.userData.sceneId = "light:" + i; h.position.copy(L.position); scene.add(h);
  const helper = L.isPointLight ? new THREE.PointLightHelper(L, 0.3) : new THREE.DirectionalLightHelper(L, 0.5);
  scene.add(helper);
  return { L, h, helper };
});
function syncLight(x) { x.L.position.copy(x.h.position); x.L.updateMatrixWorld(); x.helper.update(); }
// P106: the other cameras (world.cameras), and the viewfinder: a picture through one camera in a corner.
const camRigs = new Map();
const camMat = new THREE.MeshBasicMaterial({ color: 0x8fb8ff });
function camRig(id) {
  let r = camRigs.get(id); if (r) return r;
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.15, 0.18), camMat));
  const l = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.065, 0.1, 16), camMat); l.rotation.x = Math.PI / 2; l.position.z = 0.13; g.add(l);
  g.userData.sceneId = "cam:" + id;
  const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 1), helper = new THREE.CameraHelper(cam);
  scene.add(g); scene.add(helper);
  r = { g, cam, helper }; camRigs.set(id, r); return r;
}
function applyCams(s) {
  const seen = new Set();
  for (const c of Array.isArray(s.cameras) ? s.cameras : []) {
    if (!c || c.id === "camera") continue;
    const r = camRig(c.id); seen.add(c.id);
    const p = new THREE.Vector3().fromArray(c.position), t = new THREE.Vector3().fromArray(c.target);
    r.g.position.copy(p); r.g.lookAt(t);
    r.cam.position.copy(p); r.cam.lookAt(t); r.cam.fov = c.fov; r.cam.aspect = opts.aspect || 16 / 9;
    const d = Math.max(0.3, p.distanceTo(t)); r.cam.near = Math.min(0.1, d / 10); r.cam.far = d;
    r.cam.updateProjectionMatrix(); r.cam.updateMatrixWorld(); r.helper.update();
  }
  for (const [id, r] of camRigs) r.g.visible = r.helper.visible = seen.has(id);
}
const vfCam = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 500);
const vfBox = document.createElement("div");
vfBox.style.cssText = "position:fixed;display:none;pointer-events:none;box-sizing:border-box;border:1px solid rgba(255,255,255,0.85);box-shadow:0 0 0 1px rgba(0,0,0,0.5),0 4px 16px rgba(0,0,0,0.45);border-radius:3px";
const vfLines = document.createElement("canvas"); vfLines.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
const vfLabel = document.createElement("div"); vfLabel.style.cssText = "position:absolute;left:0;top:-18px;font:11px/16px sans-serif;color:#fff;text-shadow:0 1px 2px #000;white-space:nowrap";
vfBox.append(vfLines, vfLabel); document.body.append(vfBox);
const vfRect = () => {
  const W = innerWidth || 1, H = innerHeight || 1, a = opts.aspect || 16 / 9;
  let w = Math.min(W * (opts.touch ? 0.42 : 0.3), 360), h = w / a;
  if (h > H * 0.38) { h = H * 0.38; w = h * a; }
  return { x: Math.round(W - w - 10), y: Math.round(H - h - 10), w: Math.round(w), h: Math.round(h) };
};
function editHelpers() {
  const out = [grid, tc, outline, shotHelper, rig, aim, aimLine];
  for (const x of handles) if (x) out.push(x.h, x.helper);
  for (const r of camRigs.values()) out.push(r.g, r.helper);
  return out;
}
function drawViewfinder() {
  const v = opts.viewfinder;
  if (!v || !st) { vfBox.style.display = "none"; return; }
  const c = (v.camera && Array.isArray(st.cameras) && st.cameras.find((x) => x && x.id === v.camera)) || st.camera;
  const r = vfRect(), H = innerHeight || 1;
  vfCam.fov = c.fov; vfCam.aspect = r.w / r.h;
  vfCam.position.fromArray(c.position); vfCam.lookAt(c.target[0], c.target[1], c.target[2]); vfCam.updateProjectionMatrix();
  const hidden = editHelpers().filter((o) => o.visible);
  for (const o of hidden) o.visible = false;
  renderer.setScissorTest(true);
  renderer.setViewport(r.x, H - r.y - r.h, r.w, r.h); renderer.setScissor(r.x, H - r.y - r.h, r.w, r.h);
  renderer.render(scene, vfCam);
  renderer.setScissorTest(false); renderer.setViewport(0, 0, innerWidth || 1, H);
  for (const o of hidden) o.visible = true;
  vfBox.style.display = "block"; vfBox.style.left = r.x + "px"; vfBox.style.top = r.y + "px"; vfBox.style.width = r.w + "px"; vfBox.style.height = r.h + "px";
  vfLabel.textContent = typeof v.label === "string" ? v.label : "";
  const dpr = Math.min(2, window.devicePixelRatio || 1), cw = Math.round(r.w * dpr), ch = Math.round(r.h * dpr);
  if (vfLines.width !== cw || vfLines.height !== ch) { vfLines.width = cw; vfLines.height = ch; }
  const g = vfLines.getContext("2d"); g.clearRect(0, 0, cw, ch);
  const sh = v.shapes || { lines: [], boxes: [] };
  for (const [color, width] of [["rgba(0,0,0,0.45)", 2.5 * dpr], ["rgba(255,255,255,0.8)", dpr]]) {
    g.strokeStyle = color; g.lineWidth = width; g.setLineDash([]); g.beginPath();
    for (const l of sh.lines || []) { g.moveTo(l[0] * cw, l[1] * ch); g.lineTo(l[2] * cw, l[3] * ch); }
    g.stroke();
    for (const b of sh.boxes || []) { g.setLineDash(b.dashed ? [5 * dpr, 4 * dpr] : []); g.strokeRect(b.x * cw, b.y * ch, b.w * cw, b.h * ch); }
  }
}
function applyEditLights(list) {
  lightNodes.forEach((L, i) => {
    const l = list[i]; if (!l) return;
    const k = typeof l.intensity === "number" ? l.intensity : 1;
    L.color.set(l.color || "#ffffff"); L.intensity = L.isPointLight ? k * 10 : k;
    if (L.isHemisphereLight) L.groundColor.set(l.groundColor || 0x303040);
    if (L.isDirectionalLight) { L.target.position.fromArray(Array.isArray(l.lookAt) ? l.lookAt : [0, 0, 0]); L.target.updateMatrixWorld(); }
    const x = handles[i]; if (!x) return;
    if (Array.isArray(l.position) && !(dragging && tc.object === x.h)) x.h.position.fromArray(l.position);
    x.h.material.color.copy(L.color); syncLight(x);
  });
}
const extra = (id) => (id === "camera" ? rig : id === "camera:target" ? aim : (handles.find((x) => x && x.h.userData.sceneId === id) || {}).h);
let st = null, sel = null, homed = false, dragging = false, cancelled = false, gestureDragged = false;
const opts = { mode: "translate", axis: "free", snap: false, touch: false, aspect: 16 / 9 };
const post = (m) => parent.postMessage(m, "*");
const r3 = (x) => Math.round(x * 1000) / 1000;
const valueOf = (n) => ({ position: n.position.toArray().map(r3), rotation: [n.rotation.x / D, n.rotation.y / D, n.rotation.z / D].map(r3), scale: n.scale.toArray().map(r3) });
function size() { const w = innerWidth || 1, h = innerHeight || 1; renderer.setSize(w, h, false); view.aspect = w / h; view.updateProjectionMatrix(); }
function draw() { if (outline.visible) outline.update(); renderer.render(scene, view); drawViewfinder(); }
function home() {
  if (!st) return;
  const p = new THREE.Vector3().fromArray(st.camera.position), t = new THREE.Vector3().fromArray(st.camera.target);
  // P81b: above and to one side of the scene camera, aimed between it and its look-at point, so the camera (with its
  // frustum) and what it looks at are both in view.
  const dir = p.clone().sub(t), len = dir.length() || 1;
  const c = t.clone().add(dir.clone().multiplyScalar(0.5));
  view.position.copy(c).add(dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), 30 * D).multiplyScalar(1.7)).add(new THREE.Vector3(0, len * 0.55, 0));
  orbit.target.copy(c); view.updateProjectionMatrix(); orbit.update();
}
function apply(s) {
  applyLook(s, false); // Scene Phase 1 (#350): background, sky and fog (the lights come from the editor)
  // P106: the default camera's body shows the default camera, also while a shot shows another one.
  const dc = (Array.isArray(s.cameras) && s.cameras.find((c) => c && c.id === "camera")) || s.camera;
  if (!(dragging && tc.object === rig)) rig.position.fromArray(dc.position);
  if (!(dragging && tc.object === aim)) aim.position.fromArray(dc.target);
  shot.fov = dc.fov; shot.aspect = opts.aspect || 16 / 9; syncRig();
  applyCams(s);
  worldFrame = { s, cam: null }; // Scene Phase 5 (#354): world pieces animate; no distance culling in the Edit view
  for (const o of s.objects) {
    const n = nodes.get(o.id); if (!n) continue;
    if (dragging && n.node === tc.object) continue;
    applyObject(n, o, s.t);
  }
  applyHolds(s.objects.filter((o) => !(dragging && nodes.get(o.id) && nodes.get(o.id).node === tc.object)));
}
function setOpts() {
  tc.setMode(opts.mode);
  tc.setSpace(opts.mode === "translate" ? "world" : "local");
  tc.setSize(opts.touch ? 1.6 : 1);
  const a = opts.axis;
  tc.showX = a === "free" || a === "x"; tc.showY = a === "free" || a === "y"; tc.showZ = a === "free" || a === "z";
  tc.setTranslationSnap(opts.snap ? 0.25 : null); tc.setRotationSnap(opts.snap ? 15 * D : null); tc.setScaleSnap(opts.snap ? 0.1 : null);
}
function setSel(id) {
  if (dragging) return;
  const n = typeof id === "string" ? (nodes.get(id) || {}).node || extra(id) : undefined;
  sel = n ? id : null;
  if (n) { tc.attach(n); outline.setFromObject(n); outline.visible = true; } else { tc.detach(); outline.visible = false; }
}
function cancel() { if (!dragging) return; cancelled = true; tc.reset(); tc.pointerUp({ button: 0 }); }
orbit.addEventListener("change", draw);
tc.addEventListener("change", draw);
tc.addEventListener("dragging-changed", (e) => {
  orbit.enabled = !e.value;
  const n = tc.object; if (!n || !sel) return;
  if (e.value) { dragging = true; cancelled = false; gestureDragged = true; post({ type: "scene-edit:drag", phase: "start", id: sel, value: valueOf(n) }); }
  else { dragging = false; post({ type: "scene-edit:drag", phase: cancelled ? "cancel" : "end", id: sel, value: valueOf(n) }); cancelled = false; if (st) { apply(st); draw(); } }
});
tc.addEventListener("objectChange", () => {
  const n = tc.object; if (!n) return;
  if (n === rig || n === aim) syncRig();
  const x = handles.find((x) => x && x.h === n); if (x) syncLight(x);
  if (dragging && !cancelled && sel) post({ type: "scene-edit:drag", phase: "move", id: sel, value: valueOf(n) });
});
addEventListener("keydown", (e) => { if (e.key === "Escape" && dragging) { e.preventDefault(); cancel(); } });
// Tap / click to pick: one pointer, under 6 px of movement, and no gizmo drag during the gesture.
const ray = new THREE.Raycaster(), active = new Set();
let tap = null;
canvas.addEventListener("pointerdown", (e) => { active.add(e.pointerId); if (active.size === 1) { tap = { x: e.clientX, y: e.clientY }; gestureDragged = false; } else tap = null; }, true);
const up = (e) => {
  if (!active.delete(e.pointerId)) return;
  const t = tap; tap = null;
  if (!t || gestureDragged || e.type === "pointercancel" || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 6) return;
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), view);
  const roots = [...[...nodes.values()].map((n) => n.node).filter((m) => m.visible), rig, aim, ...handles.filter(Boolean).map((x) => x.h), ...[...camRigs.values()].filter((r) => r.g.visible).map((r) => r.g)];
  const hit = ray.intersectObjects(roots, true)[0];
  let id = null;
  for (let o = hit && hit.object; o; o = o.parent) if (o.userData.sceneId) { id = o.userData.sceneId; break; }
  post({ type: "scene-edit:pick", id });
};
addEventListener("pointerup", up, true); addEventListener("pointercancel", up, true);
addEventListener("resize", () => { size(); draw(); });
addEventListener("message", (e) => {
  const d = e.data; if (!d || e.source !== parent) return;
  if (d.type === "scene-edit:state") {
    if (d.opts) { Object.assign(opts, d.opts); setOpts(); }
    if (Array.isArray(d.lights)) applyEditLights(d.lights);
    if (d.state) { st = d.state; apply(st); if (!homed) { home(); homed = true; } }
    if ("sel" in d) setSel(d.sel);
    draw();
  } else if (d.type === "scene-edit:home") { home(); draw(); }
  else if (d.type === "scene-edit:cancel") cancel();
});
// P82: script problems go to the editor (shown with the object's Problems).
reportScript = () => post({ type: "scene-edit:script-issues", issues: scriptIssues.slice() });
try { await loadModels(dionysus.ctx); } catch (err) { console.error(err); }
try { await loadWorld(dionysus.ctx); } catch (err) { console.error(err); }
try { await loadScripts(dionysus.ctx); } catch (err) { console.error(err); }
try { await loadAnimations(dionysus.ctx); } catch (err) { console.error(err); }
try { await loadLook(dionysus.ctx); } catch (err) { console.error(err); }
for (const [id, n] of nodes) n.node.userData.sceneId = id;
setOpts(); size();
post({ type: "scene-edit:ready" });
`;

/**
 * P81b: what the Edit view page is built from: like `scenePageKey`, but only the lights' types count (their colour,
 * intensity and position arrive with the state), so dragging a light never rebuilds the page.
 */
const editKeys = new WeakMap<SceneDoc, string>();
export function sceneEditPageKey(doc: SceneDoc | undefined): string {
  if (!doc) return "none";
  const hit = editKeys.get(doc);
  if (hit !== undefined) return hit;
  const w = doc.world && typeof doc.world === "object" ? doc.world : {};
  const lights = Array.isArray(w.lights) ? w.lights.map((l) => (l && typeof l === "object" ? { type: l.type, shadow: l.shadow ?? null, ...(l.halo !== undefined ? { halo: l.halo } : {}) } : l)) : w.lights;
  const key = scenePageKey({ ...doc, world: { ...w, lights } as typeof w });
  editKeys.set(doc, key);
  return key;
}

/** The Edit view page for one scene (the HTML clip host adds the CSP, import map and runtime). */
export function sceneEditPage(source: SceneDoc | undefined): string {
  // Scene Phase 10 (#365): the Edit view shows the style preset too.
  const doc = source && styledDoc(source);
  const { files, ...rest } = doc ?? { format: "dionysus.scene/1" as const, objects: [] };
  const json = JSON.stringify(rest).replace(/</g, "\\u003c");
  const page = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}canvas{display:block;width:100%;height:100%;touch-action:none;outline:none}</style></head>
<body><canvas id="c" tabindex="0"></canvas>
<script type="application/json" id="dionysus-scene">${json}</script>
${characterDataTag(doc)}${worldDataTag(doc)}<script type="module">
${SCENE_BUILD_JS}${SCENE_EDIT_JS}</script></body></html>
`;
  const { models, scripts, look, environment, animations, vrm, textures } = sceneFileUse(rest);
  const used = files && typeof files === "object" ? Object.fromEntries(Object.entries(files).filter(([, d]) => typeof d === "string")) : {};
  return writeManifest(page, { libs: ["three", "three-orbit", "three-transform", ...(models || animations ? ["three-gltf"] : []), ...(vrm ? ["three-vrm"] : []), ...(look ? ["three-look"] : [])], files: models || scripts || environment || animations || textures ? used : {} });
}
