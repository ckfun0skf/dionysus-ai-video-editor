/**
 * P106 (scene gaps): framing guides — rule of thirds, title and action safe areas, the centre — and the viewfinder.
 *
 * `editor` in a dionysus.scene/1 document holds how the scene EDITOR shows it, never how it renders:
 *   "editor": { "guides": ["thirds", "title-safe"], "viewfinder": true }
 * - guides: drawn over the Shot (camera) view, over the Arrange view's viewfinder and on review_scene sheets when asked
 *   (guides: true); never in the clip's frames, preview or export (the render reads only the scene's state, and the
 *   page key ignores `editor`, so toggling them never rebuilds or changes a frame);
 * - viewfinder: the Arrange view shows a small picture through a camera in a corner: the camera selected in the editor
 *   (the default camera or another one from world.cameras), else the camera seen at the playhead.
 *
 * Safe areas follow SMPTE ST 2046-1: action safe 93 % and title safe 90 % of the frame (centred).
 * Pure data and geometry in frame fractions (0..1, y down); the editor draws it as SVG, the Arrange page and the
 * review sheet on a 2D canvas.
 */
import type { SceneDoc } from "./scene";

export const SCENE_GUIDES = ["thirds", "action-safe", "title-safe", "center"] as const;
export type SceneGuide = (typeof SCENE_GUIDES)[number];
export interface SceneEditorPrefs { guides?: SceneGuide[]; viewfinder?: boolean }

/** Words for each guide (menus, tooltips, the AI guide). */
export const SCENE_GUIDE_WORDS: Record<SceneGuide, [string, string]> = {
  thirds: ["Rule of thirds", "Two lines each way at a third: put eyes and horizons on them, subjects where they cross"],
  "action-safe": ["Action safe (93 %)", "Keep important action inside this box: TVs and phones may crop outside it"],
  "title-safe": ["Title safe (90 %)", "Keep titles and text inside this box"],
  center: ["Centre", "A small cross at the middle of the frame"],
};
/** The share of the frame each safe area keeps (width and height). */
export const SAFE_AREA: Record<"action-safe" | "title-safe", number> = { "action-safe": 0.93, "title-safe": 0.9 };

const isGuide = (x: unknown): x is SceneGuide => typeof x === "string" && (SCENE_GUIDES as readonly string[]).includes(x);

/** The guides a scene asks the editor to draw (in a fixed order, each once). */
export function sceneGuidesOf(doc: Pick<SceneDoc, "editor"> | undefined): SceneGuide[] {
  const g = doc?.editor && typeof doc.editor === "object" && Array.isArray(doc.editor.guides) ? doc.editor.guides : [];
  return SCENE_GUIDES.filter((x) => g.includes(x));
}
/** Whether the Arrange view shows the viewfinder (default on). */
export const sceneViewfinderOn = (doc: Pick<SceneDoc, "editor"> | undefined): boolean => !(doc?.editor && typeof doc.editor === "object" && doc.editor.viewfinder === false);

/** Set the guides and / or the viewfinder; an empty editor block goes away (the scene is as before). */
export function setSceneEditorPrefs<T extends SceneDoc>(doc: T, prefs: { guides?: SceneGuide[] | null; viewfinder?: boolean | null }): T {
  const cur: SceneEditorPrefs = doc.editor && typeof doc.editor === "object" ? { ...doc.editor } : {};
  if (prefs.guides !== undefined) { const g = SCENE_GUIDES.filter((x) => (prefs.guides ?? []).includes(x)); if (g.length) cur.guides = g; else delete cur.guides; }
  if (prefs.viewfinder !== undefined) { if (prefs.viewfinder === false) cur.viewfinder = false; else delete cur.viewfinder; }
  const { editor: _old, ...rest } = doc;
  void _old;
  return (Object.keys(cur).length ? { ...rest, editor: cur } : rest) as T;
}
/** Turn one guide on or off. */
export const toggleSceneGuide = <T extends SceneDoc>(doc: T, g: SceneGuide): T => {
  const cur = sceneGuidesOf(doc);
  return setSceneEditorPrefs(doc, { guides: cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g] });
};

/** Read guides from words or a list ("thirds", "title safe", "all", "none" …); an error names what is wrong. */
export function parseSceneGuides(v: unknown): SceneGuide[] | { error: string } {
  if (v === null || v === false || v === "none") return [];
  if (v === true || v === "all") return [...SCENE_GUIDES];
  const list = typeof v === "string" ? v.split(/[,+]|\band\b/) : Array.isArray(v) ? v : undefined;
  if (!list) return { error: `"guides" must be a list of ${SCENE_GUIDES.join(", ")} (or true / "all", or none).` };
  const out: SceneGuide[] = [];
  for (const x of list) {
    if (typeof x !== "string") return { error: `"guides" lists names: ${SCENE_GUIDES.join(", ")}.` };
    const w = x.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/^rule-of-/, "").replace(/^centre$/, "center").replace(/^(title|action)$/, "$1-safe");
    if (!w) continue;
    if (!isGuide(w)) return { error: `"${x.trim()}" is not a guide. Guides: ${SCENE_GUIDES.join(", ")}.` };
    if (!out.includes(w)) out.push(w);
  }
  return SCENE_GUIDES.filter((g) => out.includes(g));
}

/** Checks for `editor` (validateScene). */
export function validateEditorPrefs(raw: unknown, err: (path: string, message: string) => void, warn: (path: string, message: string) => void) {
  if (raw === undefined) return;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) { err("editor", "\"editor\" must be an object { guides?, viewfinder? }."); return; }
  const e = raw as Record<string, unknown>;
  if (e.guides !== undefined) {
    if (!Array.isArray(e.guides)) err("editor.guides", `must be a list of ${SCENE_GUIDES.join(", ")}.`);
    else e.guides.forEach((g, i) => { if (!isGuide(g)) warn(`editor.guides[${i}]`, `"${String(g)}" is not a guide (${SCENE_GUIDES.join(", ")}); it is ignored.`); });
  }
  if (e.viewfinder !== undefined && typeof e.viewfinder !== "boolean") err("editor.viewfinder", "must be true or false.");
  for (const k of Object.keys(e)) if (k !== "guides" && k !== "viewfinder") warn(`editor.${k}`, "is not an editor field (guides, viewfinder); it is ignored.");
}

/** What to draw, in frame fractions (0..1, y down): lines [x1, y1, x2, y2] and labelled boxes. */
export interface GuideShapes { lines: [number, number, number, number][]; boxes: { x: number; y: number; w: number; h: number; label: string; dashed: boolean }[] }
export function guideShapes(guides: readonly SceneGuide[]): GuideShapes {
  const out: GuideShapes = { lines: [], boxes: [] };
  for (const g of guides) {
    if (g === "thirds") for (const k of [1 / 3, 2 / 3]) out.lines.push([k, 0, k, 1], [0, k, 1, k]);
    else if (g === "center") { const a = 0.025; out.lines.push([0.5 - a, 0.5, 0.5 + a, 0.5], [0.5, 0.5 - a * 16 / 9, 0.5, 0.5 + a * 16 / 9]); }
    else { const k = SAFE_AREA[g], m = (1 - k) / 2; out.boxes.push({ x: m, y: m, w: k, h: k, label: g === "title-safe" ? "title safe" : "action safe", dashed: g === "title-safe" }); }
  }
  return out;
}

/** A 2D canvas-like target (the review sheet and the Arrange page draw through this; no DOM types here). */
export interface GuidePen {
  save(): void; restore(): void; beginPath(): void; moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; stroke(): void;
  strokeRect(x: number, y: number, w: number, h: number): void; setLineDash(d: number[]): void; fillText(t: string, x: number, y: number): void;
  lineWidth: number; strokeStyle: unknown; fillStyle: unknown; font: string;
}
/** Draw guides over the frame rectangle (x, y, w, h) in pixels: a dark under-stroke and a light line, so they read on any picture. */
export function drawGuides(g: GuidePen, guides: readonly SceneGuide[], x: number, y: number, w: number, h: number) {
  const s = guideShapes(guides);
  if (!s.lines.length && !s.boxes.length) return;
  const px = Math.max(1, Math.round(Math.min(w, h) / 360));
  g.save();
  for (const [color, width] of [["rgba(0,0,0,0.45)", px * 2.5], ["rgba(255,255,255,0.8)", px]] as const) {
    g.strokeStyle = color; g.lineWidth = width;
    g.setLineDash([]);
    g.beginPath();
    for (const [a, b, c, d] of s.lines) { g.moveTo(x + a * w, y + b * h); g.lineTo(x + c * w, y + d * h); }
    g.stroke();
    for (const b of s.boxes) { g.setLineDash(b.dashed ? [px * 6, px * 4] : []); g.strokeRect(x + b.x * w, y + b.y * h, b.w * w, b.h * h); }
  }
  g.fillStyle = "rgba(255,255,255,0.85)"; g.font = `${Math.max(9, px * 10)}px sans-serif`;
  for (const b of s.boxes) g.fillText(b.label, x + b.x * w + px * 4, y + (b.label === "title safe" ? b.y * h + b.h * h - px * 4 : b.y * h + px * 12));
  g.restore();
}
