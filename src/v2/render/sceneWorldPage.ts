/**
 * Scene Phase 5 (#354): world pieces in the scene page (part of SCENE_BUILD_JS, render/scenePage.ts). The pure domain
 * (domain/sceneWorld.ts) has already placed everything — terrain heights and layer weights, scatter copies, water
 * centre lines, particle settings — and the editor embeds that as the "dionysus-world" JSON. Here it becomes meshes:
 *
 * - terrain: a grid mesh with up to four colour / texture layers blended by per-vertex weights (a shader patch of the
 *   object's material, so toon / standard and shadows still apply);
 * - scatter: one InstancedMesh per source mesh and chunk of the area (frustum culling per chunk, optional distance
 *   culling by `lod`), with per-copy shade; wind sway is a vertex patch driven by scene time and world.wind;
 * - water: a ribbon (stream) or plane (pond) with a stylized shader: toon light bands, fresnel sky tint, sun glints,
 *   edge foam and ripples, all from scene time;
 * - particles: points moved in the vertex shader from a seed and scene time (dust, fireflies, rain, snow, embers).
 *
 * Nothing reads a clock: every uniform is set from the frame's state (`worldFrame.s`), so a frame depends only on the
 * scene and t. The text is plain page JavaScript (no `${…}`), joined into the page as is.
 */
export const SCENE_WORLD_JS = String.raw`// Scene Phase 5 (#354): world pieces (terrain, scatter, water, particles).
const WORLD = JSON.parse((document.getElementById("dionysus-world") || {}).textContent || "{}");
const b64bytes = (s) => { const b = atob(s || ""), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
const b64f32 = (s) => { const u = b64bytes(s); return new Float32Array(u.buffer, 0, u.byteLength >> 2); };
// The frame being drawn: its state, and the camera distance culling uses (none in the Edit view).
let worldFrame = { s: null, cam: null };
const WIND0 = { strength: 1, speed: 1, direction: 0 };
const windNow = () => (worldFrame.s && worldFrame.s.wind) || WIND0;
function worldRandom(seed, id) {
  let a = (scriptHash(String(id)) ^ Math.imul(Math.floor(seed * 9973) | 0, 0x9e3779b1)) >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// Add a shader patch to a material, after any it has (a rim light), with a combined program cache key.
function patchShader(m, key, fn) {
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey ? m.customProgramCacheKey() : "";
  m.onBeforeCompile = (sh, r) => { if (prev) prev.call(m, sh, r); fn(sh); };
  m.customProgramCacheKey = () => prevKey + "|" + key;
}
// The material a world piece is drawn with: the object's material style (default standard), like a shape's.
function worldMaterial(o, base) {
  const spec = matSpec(o);
  const m = spec ? styleMaterial(base, { ...spec, type: spec.type === "keep" ? "standard" : spec.type || "standard" }) : base;
  if (m !== base) base.dispose();
  return m;
}
// ---- terrain
function buildTerrain(o, d) {
  const n = d.n, N = n + 1, w = d.size[0], dep = d.size[1];
  const g = new THREE.PlaneGeometry(w, dep, n, n); g.rotateX(-Math.PI / 2);
  const h = b64f32(d.heights), pos = g.attributes.position, uv = new Float32Array(N * N * 2);
  for (let k = 0; k < N * N; k++) { pos.setY(k, h[k] || 0); uv[k * 2] = pos.getX(k); uv[k * 2 + 1] = pos.getZ(k); }
  g.setAttribute("lw", new THREE.BufferAttribute(b64bytes(d.weights), 4, true));
  g.setAttribute("wuv", new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals(); g.computeBoundingSphere();
  const m = worldMaterial(o, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 }));
  m.color.set(0xffffff);
  const L = d.layers || [];
  const u = {
    uLC: { value: [0, 1, 2, 3].map((i) => new THREE.Color(L[i] ? L[i].color : "#000000")) },
    uLT: { value: new THREE.Vector4(...[0, 1, 2, 3].map((i) => (L[i] ? L[i].tile : 4))) },
    uLH: { value: new THREE.Vector4(0, 0, 0, 0) },
    uM0: { value: null }, uM1: { value: null }, uM2: { value: null }, uM3: { value: null },
  };
  patchShader(m, "dionysus-terrain", (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = "attribute vec4 lw; attribute vec2 wuv; varying vec4 vLw; varying vec2 vWuv;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvLw = lw; vWuv = wuv;");
    sh.fragmentShader = "uniform vec3 uLC[4]; uniform vec4 uLT; uniform vec4 uLH; uniform sampler2D uM0; uniform sampler2D uM1; uniform sampler2D uM2; uniform sampler2D uM3; varying vec4 vLw; varying vec2 vWuv;\n"
      + sh.fragmentShader.replace("#include <map_fragment>", [
        "vec3 lay = vec3(0.0);",
        "lay += vLw.x * uLC[0] * (uLH.x > 0.5 ? texture2D(uM0, vWuv / uLT.x).rgb : vec3(1.0));",
        "lay += vLw.y * uLC[1] * (uLH.y > 0.5 ? texture2D(uM1, vWuv / uLT.y).rgb : vec3(1.0));",
        "lay += vLw.z * uLC[2] * (uLH.z > 0.5 ? texture2D(uM2, vWuv / uLT.z).rgb : vec3(1.0));",
        "lay += vLw.w * uLC[3] * (uLH.w > 0.5 ? texture2D(uM3, vWuv / uLT.w).rgb : vec3(1.0));",
        "diffuseColor.rgb *= lay;",
      ].join("\n"));
  });
  const mesh = new THREE.Mesh(g, m);
  if (shadows) mesh.receiveShadow = true;
  const node = new THREE.Group(); node.rotation.order = "XYZ"; node.add(mesh);
  return { node, tint: false, mats: [{ m, opacity: 1, transparent: false }], terrain: { u, layers: L } };
}
// Terrain layer textures (files of the scene), loaded before the first frame.
async function loadWorld(ctx) {
  for (const [id, n] of nodes) {
    if (!n.terrain) continue;
    const L = n.terrain.layers;
    for (let i = 0; i < L.length && i < 4; i++) {
      if (!L[i].texture) continue;
      const url = ctx.asset(L[i].texture); if (!url) continue;
      try {
        const tex = await new THREE.TextureLoader().loadAsync(url);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
        n.terrain.u["uM" + i].value = tex; n.terrain.u.uLH.value.setComponent(i, 1);
      } catch (err) { console.error(id, err); }
    }
  }
}
// ---- scatter
// Wind sway: a vertex patch after the instance matrix (so the sway is along the world wind), growing with height.
// Scene Phase 10 (#365): "shared" reuses another material's sway uniforms (its shadow and outline move with it).
function swayMaterial(m, height, shared) {
  const u = shared || { uWT: { value: 0 }, uWS: { value: 0 }, uWD: { value: new THREE.Vector2(1, 0) }, uWH: { value: Math.max(0.05, height) } };
  patchShader(m, "dionysus-sway", (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = "uniform float uWT; uniform float uWS; uniform vec2 uWD; uniform float uWH;\n" + sh.vertexShader.replace("#include <project_vertex>", [
      "vec4 mvPosition = vec4( transformed, 1.0 );",
      "#ifdef USE_INSTANCING",
      "float wh = clamp(transformed.y / uWH, 0.0, 1.5);",
      "mvPosition = instanceMatrix * mvPosition;",
      "vec2 wip = instanceMatrix[3].xz;",
      "float wph = dot(wip, vec2(0.37, 0.23));",
      "float wsw = sin(uWT + wph) * 0.7 + sin(uWT * 2.13 + wph * 1.7) * 0.3;",
      "mvPosition.xz += uWD * (wsw * 0.6 + 0.4) * uWS * wh * wh;",
      "#endif",
      "mvPosition = modelViewMatrix * mvPosition;",
      "gl_Position = projectionMatrix * mvPosition;",
    ].join("\n"));
  });
  return u;
}
const mtmp = new THREE.Matrix4(), qtmp = new THREE.Quaternion(), qtilt = new THREE.Quaternion(), ptmp = new THREE.Vector3(), stmp = new THREE.Vector3(), axis = new THREE.Vector3(), yUp = new THREE.Vector3(0, 1, 0);
// sources: [{ geometry, material }] in the object's local units (a shape, or the meshes of a GLB baked to its root).
function buildScatter(o, d, sources) {
  const inst = b64f32(d.instances), S = d.stride || 8, count = Math.floor(inst.length / S);
  const node = new THREE.Group(); node.rotation.order = "XYZ";
  // Chunks of the area (4 × 4), each its own InstancedMesh with a bounding sphere, so off-screen ones are skipped.
  const C = 4, cw = Math.max(1e-3, d.area[0] / C), cd = Math.max(1e-3, d.area[1] / C);
  const cells = new Map();
  for (let i = 0; i < count; i++) {
    const cx = Math.max(0, Math.min(C - 1, Math.floor(inst[i * S] / cw + C / 2))), cz = Math.max(0, Math.min(C - 1, Math.floor(inst[i * S + 2] / cd + C / 2)));
    const k = cx * C + cz; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(i);
  }
  let height = 0;
  for (const s of sources) { s.geometry.computeBoundingBox(); height = Math.max(height, s.geometry.boundingBox.max.y); }
  const mats = [], sway = [], chunks = [];
  const col = new THREE.Color();
  // Scene Phase 10 (#365): outlines and swaying shadows with fullSway; simple far meshes with lod.simplify.
  const spec = matSpec(o), outlineSpec = d.fullSway && spec && spec.outline ? spec.outline : null;
  if (outlineSpec) outlineNormals(sources.map((s) => s.geometry));
  for (const s of sources) {
    const m = s.material;
    const su = d.wind > 0 ? swayMaterial(m, height) : null;
    if (su) sway.push(su);
    const depthMats = su && d.fullSway && shadows ? swayDepth(su, height) : null;
    if (d.simplify > 0 && s.simple === undefined) { try { s.simple = simplifyGeometry(s.geometry, d.detail || 6); } catch (err) { console.error(o.id, err); s.simple = null; } }
    mats.push({ m, opacity: m.opacity, transparent: m.transparent });
    for (const list of cells.values()) {
      const im = new THREE.InstancedMesh(s.geometry, m, list.length);
      list.forEach((i, j) => {
        const b = i * S;
        ptmp.set(inst[b], inst[b + 1], inst[b + 2]);
        qtmp.setFromAxisAngle(yUp, inst[b + 3]);
        if (inst[b + 4]) { axis.set(Math.cos(inst[b + 5]), 0, Math.sin(inst[b + 5])); qtilt.setFromAxisAngle(axis, inst[b + 4]); qtmp.premultiply(qtilt); }
        stmp.setScalar(inst[b + 6]);
        im.setMatrixAt(j, mtmp.compose(ptmp, qtmp, stmp));
        im.setColorAt(j, col.setScalar(inst[b + 7]));
      });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      // The sway moves vertices outside the static bounds a little: grow the sphere so culling never clips a copy.
      if (im.boundingSphere) im.boundingSphere.radius += height * 0.5 * (d.wind || 0);
      if (shadows) { im.castShadow = true; im.receiveShadow = true; }
      if (depthMats) { im.customDepthMaterial = depthMats.depth; im.customDistanceMaterial = depthMats.distance; }
      node.add(im); chunks.push(im);
      if (s.simple || outlineSpec) scatterExtras(node, im, s, d, su, height, outlineSpec);
    }
  }
  return { node, tint: false, mats, scatter: { d, sway, chunks } };
}
// A GLB's meshes baked into the root's space (fitted like a model with a number size), with the object's style.
function scatterSourcesOf(o, root) {
  const fit = new THREE.Group(); fit.add(root);
  if (typeof o.size === "number" && o.size > 0) {
    const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const k = o.size / Math.max(size.x, size.y, size.z, 1e-6);
    root.scale.multiplyScalar(k); root.position.set(-c.x * k, -box.min.y * k, -c.z * k);
  }
  fit.updateMatrixWorld(true);
  const out = [], spec = matSpec(o);
  root.traverse((n) => {
    if (!n.isMesh || n.isSkinnedMesh) return;
    const g = n.geometry.clone(); g.applyMatrix4(n.matrixWorld);
    const list = Array.isArray(n.material) ? n.material : [n.material];
    // One source per material group (a multi-material mesh is split by its groups).
    if (list.length > 1 && g.groups.length) {
      for (const grp of g.groups) {
        const sub = g.clone(); sub.clearGroups();
        const idx = sub.index;
        if (idx) sub.setIndex(Array.from(idx.array.slice(grp.start, grp.start + grp.count))); else sub.setDrawRange(grp.start, grp.count);
        const m = list[grp.materialIndex].clone();
        out.push({ geometry: sub, material: spec ? styleMaterial(m, spec) : m });
      }
    } else {
      const m = list[0].clone();
      out.push({ geometry: g, material: spec ? styleMaterial(m, spec) : m });
    }
  });
  return out;
}
function updateScatter(n) {
  const x = n.scatter, wind = windNow();
  if (x.sway.length) {
    const a = (wind.direction || 0) * D, t = worldFrame.s ? worldFrame.s.t : 0;
    for (const u of x.sway) {
      u.uWT.value = t * 2.2 * wind.speed; u.uWS.value = x.d.wind * wind.strength * 0.1 * u.uWH.value; u.uWD.value.set(Math.cos(a), Math.sin(a));
    }
  }
  // Distance culling: only in the clip's own view (the Edit view shows everything).
  const cam = worldFrame.cam;
  for (const im of x.chunks) {
    if (!(x.d.lod > 0 || x.d.simplify > 0) || !cam || !im.boundingSphere) { im.visible = true; scatterLod(x, im, 0); continue; }
    ptmp.copy(im.boundingSphere.center).applyMatrix4(im.matrixWorld);
    const dist = ptmp.distanceTo(cam.position) - im.boundingSphere.radius;
    im.visible = !(x.d.lod > 0) || dist < x.d.lod;
    scatterLod(x, im, dist);
  }
}
// ---- water
const WATER_VS = [
  "#include <common>", "#include <fog_pars_vertex>",
  "attribute vec2 wuv; uniform float uT; uniform float uWaves; varying vec2 vUv; varying vec3 vWorld; varying vec3 vLocal;",
  "void main() {",
  "  vUv = wuv; vLocal = position; vec3 p = position;",
  "  p.y += (sin(position.x * 1.3 + uT * 1.7) + sin(position.z * 1.1 - uT * 1.3)) * 0.012 * uWaves;",
  "  vec4 wp = modelMatrix * vec4(p, 1.0); vWorld = wp.xyz;",
  "  vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;",
  "  #include <fog_vertex>",
  "}",
].join("\n");
const WATER_FS = [
  "#include <common>", "#include <fog_pars_fragment>",
  "uniform vec3 uColor; uniform vec3 uDeep; uniform vec3 uFoam; uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uSky;",
  "uniform float uLight; uniform float uT; uniform float uWaves; uniform float uSpeed; uniform float uFoamW; uniform float uOpacity; uniform float uKind; uniform float uWidth; uniform float uRound; uniform vec2 uSize;",
  "varying vec2 vUv; varying vec3 vWorld; varying vec3 vLocal;",
  "float wh(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }",
  "float wn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(wh(i), wh(i + vec2(1.0, 0.0)), f.x), mix(wh(i + vec2(0.0, 1.0)), wh(i + vec2(1.0, 1.0)), f.x), f.y); }",
  "float ripple(vec2 f) { return wn(f * 1.6) + 0.5 * wn(f * 2.7 + vec2(3.1, -uT * uSpeed * 0.5)); }",
  "void main() {",
  "  float edge; vec2 flow; float deepAt;",
  "  if (uKind < 0.5) { edge = (0.5 - abs(vUv.x - 0.5)) * uWidth; flow = vec2((vUv.x - 0.5) * uWidth, vUv.y - uT * uSpeed); deepAt = uWidth * 0.4; }",
  "  else { vec2 hs = uSize * 0.5; edge = uRound > 0.5 ? (1.0 - length(vLocal.xz / hs)) * min(hs.x, hs.y) : min(hs.x - abs(vLocal.x), hs.y - abs(vLocal.z)); flow = vLocal.xz + vec2(uT * uSpeed * 0.3, uT * uSpeed * 0.2); deepAt = min(min(hs.x, hs.y), 3.0); }",
  "  float e = 0.06, n0 = ripple(flow);",
  "  vec3 N = normalize(vec3(-(ripple(flow + vec2(e, 0.0)) - n0) / e * 0.18 * uWaves, 1.0, -(ripple(flow + vec2(0.0, e)) - n0) / e * 0.18 * uWaves));",
  "  vec3 V = normalize(cameraPosition - vWorld), L = normalize(uSun);",
  "  vec3 col = mix(uColor, uDeep, smoothstep(0.0, max(0.2, deepAt), edge));",
  "  float diff = dot(N, L) * 0.5 + 0.5; col *= mix(0.78, 1.08, floor(diff * 3.0) / 2.0);",
  "  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0); col = mix(col, uSky, fres * 0.55);",
  "  float spec = step(0.55, pow(max(dot(reflect(-L, N), V), 0.0), 60.0)); col += uSunColor * spec * 0.7;",
  "  float fn = wn(flow * 3.5 + vec2(0.0, uT * 0.6));",
  "  float foam = 1.0 - smoothstep(uFoamW * 0.4, uFoamW * (1.0 + fn * 0.9), edge);",
  "  float streak = step(0.8, wn(vec2(flow.x * 2.5, flow.y * 0.7))) * 0.55 * uWaves * smoothstep(0.0, 0.4, edge);",
  "  foam = clamp(max(foam, streak), 0.0, 1.0);",
  "  col = mix(col, uFoam, foam * 0.9) * uLight;",
  "  gl_FragColor = vec4(col, uOpacity * mix(1.0, 1.0 / max(uOpacity, 0.01), foam * 0.6));",
  "  #include <tonemapping_fragment>", "  #include <colorspace_fragment>", "  #include <fog_fragment>",
  "}",
].join("\n");
const WATER_VS_SHORE = WATER_VS.replace("attribute vec2 wuv;", "attribute vec2 wuv; varying float vViewZ;").replace("gl_Position = projectionMatrix * mvPosition;", "gl_Position = projectionMatrix * mvPosition; vViewZ = mvPosition.z;");
const WATER_FS_SHORE = WATER_FS.replace("#include <fog_pars_fragment>", "#include <fog_pars_fragment>\n#include <packing>\nuniform sampler2D uDepth; uniform float uShore; uniform vec2 uRes; uniform float uNear; uniform float uFar; uniform float uHasDepth; varying float vViewZ;")
  .replace("  col = mix(col, uFoam, foam * 0.9) * uLight;", [
    "  if (uHasDepth > 0.5) {",
    "    float sceneZ = -perspectiveDepthToViewZ(texture2D(uDepth, gl_FragCoord.xy / uRes).x, uNear, uFar);",
    "    float th = max(sceneZ - (-vViewZ), 0.0) * max(0.25, abs(V.y));",
    "    col = mix(mix(uColor, vec3(1.0), 0.18), col, smoothstep(0.0, uShore * 3.0, th));",
    "    float sf = 1.0 - smoothstep(uShore * 0.25, uShore * (0.7 + fn * 0.8), th);",
    "    float lace = step(0.45, wn(flow * 6.0 + vec2(uT * 0.4, 0.0) + th * 3.0));",
    "    foam = clamp(max(foam, sf * mix(1.0, lace, smoothstep(uShore * 0.3, uShore * 0.9, th))), 0.0, 1.0);",
    "  }",
    "  col = mix(col, uFoam, foam * 0.9) * uLight;",
  ].join("\n"));
function buildWater(o, d) {
  const sh = d.shape;
  let g;
  if (sh.kind === "stream") {
    const P = sh.points, W = sh.width, across = 5, pos = [], uv = [], idx = [];
    let along = 0;
    for (let i = 0; i < P.length; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
      let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      if (i > 0) along += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
      for (let k = 0; k < across; k++) {
        const s = k / (across - 1) - 0.5; // -0.5 .. 0.5 across (left to right of the flow)
        pos.push(P[i][0] - tz * s * W, 0, P[i][1] + tx * s * W); uv.push(s + 0.5, along);
      }
    }
    for (let i = 0; i < P.length - 1; i++) for (let k = 0; k < across - 1; k++) {
      const a = i * across + k, b = a + 1, c = a + across, e = c + 1;
      idx.push(a, b, c, b, e, c); // counter-clockwise from above (the face points up)
    }
    g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("wuv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  } else {
    g = new THREE.PlaneGeometry(sh.size[0], sh.size[1], 48, 48); g.rotateX(-Math.PI / 2);
    if (sh.round) { // drop the corners outside the ellipse
      const p = g.attributes.position, keep = [], ix = g.index.array, hx = sh.size[0] / 2, hz = sh.size[1] / 2;
      const inside = (i) => Math.hypot(p.getX(i) / hx, p.getZ(i) / hz) <= 1.04;
      for (let i = 0; i < ix.length; i += 3) if (inside(ix[i]) || inside(ix[i + 1]) || inside(ix[i + 2])) keep.push(ix[i], ix[i + 1], ix[i + 2]);
      g.setIndex(keep);
    }
    g.setAttribute("wuv", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  }
  g.computeBoundingSphere();
  const u = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uColor: { value: new THREE.Color(d.color) }, uDeep: { value: new THREE.Color(d.deep) }, uFoam: { value: new THREE.Color(d.foam) },
    uSun: { value: new THREE.Vector3(0.3, 1, 0.2) }, uSunColor: { value: new THREE.Color(1, 1, 1) }, uSky: { value: new THREE.Color(0.6, 0.7, 0.8) },
    uT: { value: 0 }, uLight: { value: 1 }, uWaves: { value: d.waves }, uSpeed: { value: d.speed }, uFoamW: { value: d.foamWidth }, uOpacity: { value: d.opacity },
    uKind: { value: sh.kind === "stream" ? 0 : 1 }, uWidth: { value: sh.width || 1 }, uRound: { value: sh.round ? 1 : 0 }, uSize: { value: new THREE.Vector2(...(sh.size || [1, 1])) },
  }]);
  // Scene Phase 10 (#365): a shoreline reads the scene's depth (its own shader, so water without one is unchanged).
  if (d.shore > 0) Object.assign(u, { uDepth: { value: null }, uShore: { value: d.shore }, uRes: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.05 }, uFar: { value: 500 }, uHasDepth: { value: 0 } });
  const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: d.shore > 0 ? WATER_VS_SHORE : WATER_VS, fragmentShader: d.shore > 0 ? WATER_FS_SHORE : WATER_FS, transparent: true, depthWrite: false, fog: true });
  m.opacity = d.opacity;
  if (d.shore > 0) shoreWaters.push(m);
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 1; mesh.userData.noDepth = true;
  if (shadows) mesh.receiveShadow = false;
  const node = new THREE.Group(); node.rotation.order = "XYZ"; node.add(mesh);
  return { node, tint: false, mats: [{ m, opacity: d.opacity, transparent: true }], water: { m } };
}
const sunTmp = new THREE.Vector3(), sunTmp2 = new THREE.Color();
function updateWater(n) {
  const s = worldFrame.s; if (!s) return;
  const u = n.water.m.uniforms;
  u.uT.value = s.t; u.uOpacity.value = n.water.m.opacity;
  const sun = (s.lights || []).find((l) => l && l.type === "directional" && l.position);
  if (sun) { const t0 = sun.target || [0, 0, 0]; u.uSun.value.set(sun.position[0] - t0[0], sun.position[1] - t0[1], sun.position[2] - t0[2]).normalize(); u.uSunColor.value.set(sun.color).multiplyScalar(Math.min(1.5, sun.intensity)); }
  else { u.uSun.value.set(0.3, 1, 0.2).normalize(); u.uSunColor.value.setRGB(0.6, 0.6, 0.6); }
  // The water is not lit by three.js: its brightness follows the scene's light (sun plus sky / ambient), so it darkens at dusk.
  let light = 0;
  for (const l of s.lights || []) if (l && (l.type === "directional" || l.type === "hemisphere" || l.type === "ambient")) { const c = sunTmp2.set(l.color); light += l.intensity * (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) * (l.type === "directional" ? 0.5 : 0.6); }
  u.uLight.value = Math.max(0.2, Math.min(1, light));
  u.uSky.value.set(s.fog ? s.fog.color : s.background);
}
// ---- particles
const PRESET_ID = { dust: 0, fireflies: 1, rain: 2, snow: 3, embers: 4 };
const PARTICLE_VS = [
  "#include <common>", "#include <fog_pars_vertex>",
  "attribute vec4 rnd; uniform float uT; uniform float uSpeed; uniform float uSize; uniform float uScale; uniform vec3 uArea; uniform vec2 uWind; uniform int uPreset; varying float vA;",
  "float wrapc(float v, float s) { return mod(v + s * 0.5, s) - s * 0.5; }",
  "void main() {",
  "  vec3 b = (position - vec3(0.5, 0.0, 0.5)) * uArea; float t = uT; vec3 q = b; float a = 1.0; float sz = uSize;",
  "  if (uPreset == 0) {", // dust: slow wander and drift, twinkle
  "    q += vec3(sin(t * 0.7 * uSpeed * 4.0 + rnd.x * 6.28) * 0.3, sin(t * 0.5 * uSpeed * 4.0 + rnd.y * 6.28) * 0.2, cos(t * 0.6 * uSpeed * 4.0 + rnd.z * 6.28) * 0.3);",
  "    q.xz += uWind * t * 0.25; q.y = mod(q.y + t * uSpeed * 0.2, uArea.y);",
  "    a = 0.45 + 0.35 * sin(t * 1.7 + rnd.w * 6.28);",
  "  } else if (uPreset == 1) {", // fireflies: lazy loops, slow blink
  "    float s = uSpeed * (0.6 + rnd.x * 0.8);",
  "    q += vec3(sin(t * 0.9 * s + rnd.y * 6.28) * 0.8 + sin(t * 0.37 * s + rnd.z * 9.0) * 0.5, sin(t * 1.1 * s + rnd.x * 6.0) * 0.3, cos(t * 0.8 * s + rnd.w * 6.28) * 0.8 + cos(t * 0.29 * s + rnd.y * 7.0) * 0.5);",
  "    q.y = clamp(q.y, 0.1, uArea.y);",
  "    a = 0.12 + 0.88 * pow(0.5 + 0.5 * sin(t * (1.2 + rnd.w * 1.6) + rnd.x * 40.0), 5.0);",
  "  } else if (uPreset == 2) {", // rain: falls fast, slanted by the wind
  "    float fall = mod(t * uSpeed * (0.85 + 0.3 * rnd.x) + rnd.y * uArea.y, uArea.y); q.y = uArea.y - fall;",
  "    q.xz += uWind * fall * 0.08; a = 0.55; sz = uSize * 1.0;",
  "  } else if (uPreset == 3) {", // snow: drifts down with a sway
  "    float fall = mod(t * uSpeed * (0.6 + 0.4 * rnd.x) + rnd.y * uArea.y, uArea.y); q.y = uArea.y - fall;",
  "    q.x += sin(t * 0.8 + rnd.z * 6.28) * 0.35; q.z += cos(t * 0.6 + rnd.w * 6.28) * 0.3; q.xz += uWind * t * 0.3; a = 0.9;",
  "  } else {", // embers: rise, spread and fade
  "    float life = fract(t * uSpeed * 0.25 * (0.6 + 0.4 * rnd.x) + rnd.y);",
  "    q = vec3(b.x * (0.3 + life * 0.9), life * uArea.y, b.z * (0.3 + life * 0.9));",
  "    q.x += sin(t * 2.0 + rnd.z * 6.28) * 0.2 * life; q.xz += uWind * life * 0.6;",
  "    a = (1.0 - life) * smoothstep(0.0, 0.08, life); sz = uSize * (1.0 - life * 0.5);",
  "  }",
  "  q.x = wrapc(q.x, uArea.x); q.z = wrapc(q.z, uArea.z);",
  "  vA = a;",
  "  vec4 mvPosition = modelViewMatrix * vec4(q, 1.0);",
  "  gl_Position = projectionMatrix * mvPosition;",
  "  gl_PointSize = max(1.0, sz * uScale / max(0.05, -mvPosition.z));",
  "  #include <fog_vertex>",
  "}",
].join("\n");
const PARTICLE_FS = [
  "#include <common>", "#include <fog_pars_fragment>",
  "uniform vec3 uColor; uniform float uGlow; uniform float uOpacity; uniform int uPreset; varying float vA;",
  "void main() {",
  "  vec2 pc = gl_PointCoord - 0.5;",
  "  float k;",
  "  if (uPreset == 2) { if (abs(pc.x) > 0.06) discard; k = 1.0 - smoothstep(0.3, 0.5, abs(pc.y)); }",
  "  else { float d = length(pc); if (d > 0.5) discard; k = uGlow > 0.0 ? pow(1.0 - d * 2.0, 1.6) : 1.0 - smoothstep(0.3, 0.5, d); }",
  "  gl_FragColor = vec4(uColor * (1.0 + uGlow), k * vA * uOpacity);",
  "  #include <tonemapping_fragment>", "  #include <colorspace_fragment>", "  #include <fog_fragment>",
  "}",
].join("\n");
const v2tmp = new THREE.Vector2();
function buildParticles(o, d) {
  const n = d.count, rand = worldRandom(d.seed, o.id), pos = new Float32Array(n * 3), rnd = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { pos[i * 3] = rand(); pos[i * 3 + 1] = rand() * d.area[1]; pos[i * 3 + 2] = rand(); for (let k = 0; k < 4; k++) rnd[i * 4 + k] = rand(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("rnd", new THREE.BufferAttribute(rnd, 4));
  const u = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uT: { value: 0 }, uSpeed: { value: d.speed }, uSize: { value: d.size }, uScale: { value: 500 }, uArea: { value: new THREE.Vector3(...d.area) },
    uWind: { value: new THREE.Vector2() }, uPreset: { value: PRESET_ID[d.preset] || 0 }, uColor: { value: new THREE.Color(d.color) }, uGlow: { value: d.glow }, uOpacity: { value: 1 },
  }]);
  const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: PARTICLE_VS, fragmentShader: PARTICLE_FS, transparent: true, depthWrite: false, fog: true, blending: d.glow > 0 ? THREE.AdditiveBlending : THREE.NormalBlending });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 2;
  // Point size in world units: the drawing buffer's height over the view's height at distance 1.
  pts.onBeforeRender = (r, _s, cam) => { r.getDrawingBufferSize(v2tmp); u.uScale.value = v2tmp.y / (2 * Math.tan(((cam.fov || 40) * D) / 2)); };
  const node = new THREE.Group(); node.rotation.order = "XYZ"; node.add(pts);
  return { node, tint: false, mats: [{ m, opacity: 1, transparent: true }], particles: { m } };
}
function updateParticles(n) {
  const s = worldFrame.s; if (!s) return;
  const u = n.particles.m.uniforms, w = windNow(), a = (w.direction || 0) * D;
  u.uT.value = s.t; u.uOpacity.value = n.particles.m.opacity; u.uWind.value.set(Math.cos(a) * w.strength * w.speed, Math.sin(a) * w.strength * w.speed);
}
// A world piece's node (scatter of a shape; a scatter of a GLB is built when the model loads).
function buildWorldPiece(o) {
  const d = WORLD[o.id]; if (!d) return null;
  try {
    if (d.kind === "terrain") return buildTerrain(o, d);
    if (d.kind === "water") return buildWater(o, d);
    if (d.kind === "particles") return buildParticles(o, d);
    if (d.kind === "scatter") {
      const side = o.shape === "plane" ? THREE.DoubleSide : THREE.FrontSide;
      const m = worldMaterial(o, new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.55, metalness: 0.1, side }));
      const g = geometry(o);
      // A shape's copies stand on the ground: lift the geometry by half its height.
      g.computeBoundingBox(); g.translate(0, -g.boundingBox.min.y, 0);
      const n = buildScatter(o, d, [{ geometry: g, material: m }]);
      n.tint = true; n.mats = [n.mats[0]];
      return n;
    }
  } catch (err) { console.error(o.id, err); }
  return null;
}
function updateWorldPiece(n) {
  if (n.scatter) updateScatter(n);
  else if (n.water) updateWater(n);
  else if (n.particles) updateParticles(n);
}
`;
