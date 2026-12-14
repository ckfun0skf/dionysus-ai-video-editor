import { useLayoutEffect, useRef, useState } from "react";
import { guideShapes, type SceneGuide } from "../domain";

/**
 * P106: framing guides (rule of thirds, action / title safe, centre) over the scene editor's Shot view. An SVG laid over
 * the program preview's canvas, fitted to the picture inside it (the canvas's own width : height, contained in its
 * box), so the lines sit on the frame the clip renders. It is editor UI only: nothing here reaches the player, a clip
 * frame or an export. pointer-events: none, so taps still reach the preview.
 */
export function SceneGuideOverlay({ guides }: { guides: readonly SceneGuide[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<{ l: number; t: number; w: number; h: number }>();
  useLayoutEffect(() => {
    const svg = ref.current, stage = svg?.parentElement;
    if (!svg || !stage) return;
    const measure = () => {
      const c = [...stage.querySelectorAll("canvas")].find((x) => x.getBoundingClientRect().width > 0);
      if (!c || !c.width || !c.height) { setBox(undefined); return; }
      const s = stage.getBoundingClientRect(), r = c.getBoundingClientRect();
      // The picture contained in the canvas box (the box may be wider or taller than the frame).
      const a = c.width / c.height, w = Math.min(r.width, r.height * a), h = w / a;
      const next = { l: r.left - s.left + (r.width - w) / 2, t: r.top - s.top + (r.height - h) / 2, w, h };
      setBox((b) => (b && Math.abs(b.l - next.l) < 0.5 && Math.abs(b.t - next.t) < 0.5 && Math.abs(b.w - next.w) < 0.5 && Math.abs(b.h - next.h) < 0.5 ? b : next));
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : undefined;
    ro?.observe(stage);
    for (const c of stage.querySelectorAll("canvas")) ro?.observe(c);
    addEventListener("resize", measure);
    // The preview may swap or resize its canvas without a resize of the stage (a new frame size): look again now and then.
    const t = setInterval(measure, 1000);
    return () => { ro?.disconnect(); removeEventListener("resize", measure); clearInterval(t); };
  }, []);
  const s = guideShapes(guides);
  const w = box?.w ?? 0, h = box?.h ?? 0;
  return <svg ref={ref} className="v2-sed-guides" aria-hidden data-testid="scene-guides" data-guides={guides.join(" ")}
    style={box ? { left: box.l, top: box.t, width: w, height: h } : { display: "none" }} width={w} height={h}>
    {[["v2-sed-guide-under", 3], ["v2-sed-guide-line", 1]].map(([cls, sw]) => <g key={cls} className={cls as string} strokeWidth={sw as number} fill="none">
      {s.lines.map(([a, b, c, d], i) => <line key={i} x1={a * w} y1={b * h} x2={c * w} y2={d * h} />)}
      {s.boxes.map((b) => <rect key={b.label} x={b.x * w} y={b.y * h} width={b.w * w} height={b.h * h} strokeDasharray={b.dashed ? "6 4" : undefined} />)}
    </g>)}
    {s.boxes.map((b) => <text key={b.label} x={b.x * w + 4} y={b.label === "title safe" ? (b.y + b.h) * h - 4 : b.y * h + 12}>{b.label}</text>)}
  </svg>;
}
