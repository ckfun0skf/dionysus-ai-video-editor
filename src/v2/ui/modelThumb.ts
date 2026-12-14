/**
 * P110: thumbnails of 3D models in the project media library. A model's thumbnail is rendered once at import (three.js,
 * a three-quarter view framed on its bounds, 256 px PNG) and stored with the project (`ProjectSceneAsset.thumbKey`);
 * models imported before P110 get one rendered on first show and kept for the page's life. Pages without WebGL (tests)
 * show the kind's icon instead.
 */
import { useEffect, useState } from "react";
import type { ProjectSceneAsset } from "../domain";
import type { BlobStore } from "../ports";
import { loadThree } from "./loadThree";

const SIZE = 256;

/** Render a PNG thumbnail of a GLB (undefined when WebGL or the file fails). */
export async function renderModelThumb(glb: Blob): Promise<Blob | undefined> {
  if (typeof document === "undefined") return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE; canvas.height = SIZE;
  // jsdom has no WebGL: skip before three.js tries.
  if (typeof WebGLRenderingContext === "undefined") return undefined;
  try { if (!canvas.getContext("webgl2") && !canvas.getContext("webgl")) return undefined; } catch { return undefined; }
  const fresh = document.createElement("canvas");
  fresh.width = SIZE; fresh.height = SIZE;
  let renderer: { dispose(): void; forceContextLoss?(): void } | undefined;
  try {
    const { THREE, GLTFLoader } = await loadThree();
    const gltf = await new GLTFLoader().parseAsync(await glb.arrayBuffer(), "");
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xf4f4ff, 0x30303a, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(2.5, 4, 3);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xbfd4ff, 0.5);
    fill.position.set(-3, 1.5, -2);
    scene.add(fill);
    scene.add(gltf.scene);
    gltf.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    if (box.isEmpty()) return undefined;
    const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 0.001);
    const camera = new THREE.PerspectiveCamera(32, 1, radius / 100, radius * 100);
    const dist = radius / Math.sin((32 / 2) * Math.PI / 180) * 1.05;
    const yaw = 0.62, pitch = 0.32;
    camera.position.set(centre.x + dist * Math.sin(yaw) * Math.cos(pitch), centre.y + dist * Math.sin(pitch), centre.z + dist * Math.cos(yaw) * Math.cos(pitch));
    camera.lookAt(centre);
    const gl = new THREE.WebGLRenderer({ canvas: fresh, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer = gl;
    gl.setPixelRatio(1);
    gl.setSize(SIZE, SIZE, false);
    gl.setClearColor(0x000000, 0);
    gl.render(scene, camera);
    const png = await new Promise<Blob | null>((ok) => fresh.toBlob(ok, "image/png"));
    scene.traverse((o: unknown) => {
      const m = o as { geometry?: { dispose(): void }; material?: { dispose(): void } | { dispose(): void }[] };
      m.geometry?.dispose();
      for (const x of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) x.dispose();
    });
    return png ?? undefined;
  } catch {
    return undefined;
  } finally {
    renderer?.forceContextLoss?.();
    renderer?.dispose();
  }
}

/** Object URLs of thumbnails, by blob key (stored thumbnails) or file blob key (rendered on first show). */
const urls = new Map<string, string>();
const pending = new Map<string, Promise<string | undefined>>();
let queue: Promise<unknown> = Promise.resolve();

async function thumbUrl(a: ProjectSceneAsset, blobs: Pick<BlobStore, "get">): Promise<string | undefined> {
  const key = a.thumbKey ?? (a.file && a.model?.meshes !== 0 ? `render:${a.file.blobKey}` : undefined);
  if (!key) return undefined;
  const hit = urls.get(key);
  if (hit) return hit;
  const p = pending.get(key) ?? (async () => {
    let blob: Blob | undefined;
    if (a.thumbKey) blob = await blobs.get(a.thumbKey).catch(() => undefined);
    else if (a.file) {
      // One render at a time (each makes a WebGL context).
      const run = queue.then(async () => { const f = await blobs.get(a.file!.blobKey).catch(() => undefined); return f ? renderModelThumb(f) : undefined; });
      queue = run.catch(() => undefined);
      blob = await run;
    }
    if (!blob) return undefined;
    const u = URL.createObjectURL(blob);
    urls.set(key, u);
    return u;
  })();
  pending.set(key, p);
  return p.finally(() => pending.delete(key));
}

/** Thumbnail URLs of library models (by asset id), filled in as they load. */
export function useModelThumbs(models: readonly ProjectSceneAsset[], blobs: Pick<BlobStore, "get"> | undefined): Record<string, string> {
  const [out, setOut] = useState<Record<string, string>>({});
  const sig = models.map((m) => `${m.id}:${m.thumbKey ?? m.file?.blobKey ?? ""}`).join("|");
  useEffect(() => {
    if (!blobs) return;
    let live = true;
    void (async () => {
      for (const m of models) {
        const u = await thumbUrl(m, blobs);
        if (!live) return;
        if (u) setOut((o) => (o[m.id] === u ? o : { ...o, [m.id]: u }));
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, blobs]);
  return out;
}
