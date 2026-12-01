import { describe, expect, it } from "vitest";
import { transformSync } from "esbuild";
import { addWorldPiece, emptyScene, readManifest, type SceneDoc } from "../domain";
import { scenePage, scenePageKey } from "./scenePage";
import { sceneEditPage } from "./sceneEditPage";

const moduleOf = (html: string) => html.split('<script type="module">')[1].split("</script>")[0];
const compiles = (html: string) => transformSync(moduleOf(html), { format: "esm", loader: "js", target: "es2022" });

function world(): SceneDoc {
  let d = emptyScene(8);
  for (const k of ["terrain", "forest", "grass", "stream", "fireflies"]) { const r = addWorldPiece(d, k); if ("error" in r) throw new Error(r.error); d = r.doc; }
  d = { ...d, objects: [...d.objects, { id: "pebbles", shape: "sphere", size: 0.1, scatter: { count: 20 } }] };
  return d;
}

describe("Scene Phase 5 (#354): world pieces in the scene pages", () => {
  it("the page embeds the world data and its code compiles (clip page and Edit view)", () => {
    const d = world();
    const html = scenePage(d);
    expect(html).toContain('id="dionysus-world"');
    expect(() => compiles(html)).not.toThrow();
    expect(() => compiles(sceneEditPage(d))).not.toThrow();
    const js = moduleOf(html);
    expect(js).not.toMatch(/Math\.random|Date\.now|performance\.now/);
    // The scattered models load with GLTFLoader and their files.
    const m = readManifest(html);
    expect(m.libs).toContain("three-gltf");
    expect(Object.keys(m.files ?? {})).toEqual(expect.arrayContaining(["pine.glb", "grass.glb"]));
    // Old scenes get no world data.
    expect(scenePage(emptyScene(3))).not.toContain('id="dionysus-world"');
  });

  it("terrain textures are served as files; the page is rebuilt when placement changes", () => {
    const d = world();
    const t = { ...d, files: { ...d.files, "dirt.png": "data:image/png;base64,AA==" }, objects: d.objects.map((o) => (o.terrain ? { ...o, terrain: { ...o.terrain, layers: [{ color: "#ffffff", texture: "dirt.png" }] } } : o)) };
    expect(Object.keys(readManifest(scenePage({ ...t, objects: t.objects.filter((o) => o.terrain) })).files ?? {})).toContain("dirt.png");
    const k = scenePageKey(d);
    expect(scenePageKey(structuredClone(d))).toBe(k);
    const moved = { ...d, objects: [...d.objects, { id: "house", shape: "box" as const, size: [3, 2, 3], position: [6, 1, 6] as [number, number, number] }] };
    expect(scenePageKey(moved)).not.toBe(k);
  });
});
