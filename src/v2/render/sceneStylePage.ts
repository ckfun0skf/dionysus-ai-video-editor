/**
 * Scene Phase 10 (#365): the style and polish layer of the scene page (part of SCENE_BUILD_JS and SCENE_POST_JS,
 * render/scenePage.ts). The pure domain (domain/sceneStyle.ts `styledDoc`) has already turned a style preset into
 * ordinary fields; here they become shaders:
 *
 * - "cel" materials: one soft-edged light band with a tinted shadow colour that cast shadows share, and face shadow
 *   control (a face mesh shades by the head's facing, skinned or not, so it takes one clean shadow line);
 * - `grain`: painted texture (world-space noise in the colour and in the light's edge), `flat`: faceted shading;
 * - lamp halos: additive glow sprites around point lights, following their colour and intensity every frame;
 *   P108: hidden by what stands between the camera and the lamp — they read the scene depth (the pre-pass below)
 *   instead of the depth test, so a wall in front hides the glow softly and a wall the lamp touches no longer cuts
 *   the sprite with a hard edge (the lamp's own housing, within a quarter of the halo's size, never hides it);
 * - scatter: shadows (custom depth materials) and outline shells that sway with the copies (`fullSway`), and simpler
 *   meshes for far chunks (`lod.simplify`, vertex clustering on a grid);
 * - water `shore`: a depth pre-pass of the scene (no water, particles or halos) the water reads for foam where
 *   anything meets it and for colour by the real depth below the surface;
 * - post: god rays (radial light shafts from the sun's screen position through bright pixels), brush strokes (a
 *   Kuwahara filter), tilt-shift and paper texture. P107: the rays also march the sky's glow around the sun, worked
 *   out from the true direction to the sun and the scene depth (sky = nothing drawn), so with the sun off screen the
 *   shafts still stream in from that edge through whatever stands against the sky, and fade as the sun turns away.
 *
 * Nothing reads a clock or random numbers: every value comes from the frame's state, so a frame depends only on the
 * scene and t. The text is plain page JavaScript (no `${…}`), joined into the page as is.
 */
export const SCENE_STYLE_JS = String.raw`// Scene Phase 10 (#365): cel / face shading, painted grain, lamp halos, scatter LOD and sway, water shoreline.
const CEL_NOISE = [
  "float celH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }",
  "float celN(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);",
  "  return mix(mix(mix(celH(i), celH(i + vec3(1.0, 0.0, 0.0)), f.x), mix(celH(i + vec3(0.0, 1.0, 0.0)), celH(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),",
  "    mix(mix(celH(i + vec3(0.0, 0.0, 1.0)), celH(i + vec3(1.0, 0.0, 1.0)), f.x), mix(celH(i + vec3(0.0, 1.0, 1.0)), celH(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z); }",
  "float celBrush(vec3 p) { return celN(p * vec3(2.2, 5.0, 2.2)) * 0.6 + celN(p * 9.0) * 0.4; }",
].join("\n");
// Cel shading and / or grain on a lit material (toon for cel; standard or toon for grain).
function addCel(m, spec) {
  const cel = spec.type === "cel" && m.isMeshToonMaterial;
  const grain = typeof spec.grain === "number" && spec.grain > 0 && !m.isMeshBasicMaterial ? spec.grain : 0;
  if (!cel && !grain) return;
  const face = cel && typeof spec.face === "number" ? Math.max(0, Math.min(1, spec.face)) : 0;
  const u = {
    celTh: { value: typeof spec.threshold === "number" ? spec.threshold : 0.5 },
    celSoft: { value: typeof spec.softness === "number" ? spec.softness : 0.03 },
    celShade: { value: new THREE.Color(spec.shadowColor || "#5a5470") },
    celFace: { value: face }, celGrain: { value: grain },
  };
  patchShader(m, "dionysus-cel:" + (cel ? 1 : 0) + (face > 0 ? "f" : "") + (grain > 0 ? "g" : ""), (sh) => {
    Object.assign(sh.uniforms, u);
    let vs = "varying vec3 vCelW; varying vec3 vCelFace;\n" + sh.vertexShader;
    vs = vs.replace("#include <defaultnormal_vertex>", [
      "#include <defaultnormal_vertex>",
      "vec3 celFd = vec3(0.0, 0.0, 1.0);",
      "#ifdef USE_SKINNING", "celFd = (skinMatrix * vec4(celFd, 0.0)).xyz;", "#endif",
      "#ifdef USE_INSTANCING", "celFd = mat3(instanceMatrix) * celFd;", "#endif",
      "vCelFace = normalize(normalMatrix * celFd);",
    ].join("\n"));
    vs = vs.replace("#include <project_vertex>", [
      "#include <project_vertex>",
      "vec4 celWp = vec4(transformed, 1.0);",
      "#ifdef USE_INSTANCING", "celWp = instanceMatrix * celWp;", "#endif",
      "vCelW = (modelMatrix * celWp).xyz;",
    ].join("\n"));
    sh.vertexShader = vs;
    let fs = "uniform float celTh; uniform float celSoft; uniform vec3 celShade; uniform float celFace; uniform float celGrain; varying vec3 vCelW; varying vec3 vCelFace;\n" + CEL_NOISE + "\n" + sh.fragmentShader;
    if (grain > 0) fs = fs.replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= 1.0 + (celBrush(vCelW) - 0.5) * celGrain * 0.55;");
    if (cel) {
      fs = fs.replace("#include <lights_toon_pars_fragment>", [
        "#include <lights_toon_pars_fragment>",
        "float celSh = 1.0;",
        "void RE_Direct_Cel( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {",
        "  vec3 N = normalize(mix(geometryNormal, vCelFace, celFace));",
        "  float d = dot(N, directLight.direction) * 0.5 + 0.5 + (celBrush(vCelW) - 0.5) * celGrain * 0.3;",
        "  float k = smoothstep(celTh - celSoft - 0.002, celTh + celSoft + 0.002, d) * mix(celSh, 1.0, celFace * 0.8);",
        "  celSh = 1.0;",
        "  reflectedLight.directDiffuse += mix(celShade, vec3(1.0), k) * directLight.color * BRDF_Lambert( material.diffuseColor );",
        "}",
        "#undef RE_Direct",
        "#define RE_Direct RE_Direct_Cel",
      ].join("\n"));
      // Cast shadows join the band (and take the shadow colour) instead of darkening the light.
      fs = fs.replace("#include <lights_fragment_begin>", THREE.ShaderChunk.lights_fragment_begin.split("directLight.color *= ( directLight.visible && receiveShadow ) ?").join("celSh = ( directLight.visible && receiveShadow ) ?"));
    }
    sh.fragmentShader = fs;
  });
}
// ---- lamp halos (light fog around point lights)
const haloTex = (() => {
  const N = 64, data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const r = Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) / (N / 2), i = (y * N + x) * 4;
    const a = r >= 1 ? 0 : Math.pow(1 - r, 2.2) * 0.65 + Math.exp(-r * r * 18) * 0.35;
    data[i] = data[i + 1] = data[i + 2] = 255; data[i + 3] = Math.round(Math.min(1, a) * 255);
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
})();
const halos = [];
lights.forEach((l, i) => {
  if (!l || l.type !== "point" || !l.halo) return;
  const h = isObj(l.halo) ? l.halo : {};
  const size = typeof h.size === "number" ? h.size : 1.2, strength = typeof h.strength === "number" ? h.strength : 0.8;
  // P108: occlusion from the scene depth (when the frame has one): uLightZ is the lamp's distance along the view,
  // uLightUv where the lamp is on screen and uTap how far around it to look (a wall hiding the lamp hides its glow).
  const u = { uDepth: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.1 }, uFar: { value: 100 }, uHasDepth: { value: 0 }, uLightZ: { value: 1 }, uSoft: { value: size * 0.25 },
    uLightUv: { value: new THREE.Vector2(0.5, 0.5) }, uTap: { value: new THREE.Vector2(0.01, 0.01) } };
  const sprite = (s) => {
    const m = new THREE.SpriteMaterial({ map: haloTex, color: 0x000000, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.fragmentShader = [
        "#include <packing>",
        "uniform sampler2D uDepth; uniform vec2 uRes, uLightUv, uTap; uniform float uNear, uFar, uHasDepth, uLightZ, uSoft;",
        // 1 where what is drawn at uv is behind the lamp, 0 where it is clearly in front (a soft band around the
        // lamp's depth instead of the sprite's hard depth test); off screen: seen.
        "float haloSeen(vec2 uv) {",
        "  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;",
        "  float z = -perspectiveDepthToViewZ(texture2D(uDepth, uv).x, uNear, uFar);",
        "  return smoothstep(uLightZ - uSoft, uLightZ + uSoft * 0.5, z);",
        "}",
        "",
      ].join("\n") + sh.fragmentShader.replace("#include <fog_fragment>", [
        "#include <fog_fragment>",
        "  if (uHasDepth > 0.5) {",
        // The scene in front of this pixel of the glow, and whether the lamp is seen: eight taps on a ring around it
        // (outside a lantern's own glass or a lamp's shade, so those don't hide it; a wall in front does).
        "    float here = haloSeen(gl_FragCoord.xy / uRes);",
        "    float lamp = 0.0;",
        "    for (int k = 0; k < 8; k++) { float a = float(k) * 0.7853982; lamp += haloSeen(uLightUv + uTap * vec2(cos(a), sin(a))); }",
        "    lamp /= 8.0;",
        "    gl_FragColor.rgb *= here * lamp;",
        "  }",
      ].join("\n"));
    };
    m.customProgramCacheKey = () => "dionysus-halo";
    const sp = new THREE.Sprite(m); sp.scale.setScalar(s); sp.renderOrder = 3; sp.raycast = () => {}; sp.userData.noDepth = true; scene.add(sp); return sp;
  };
  halos.push({ L: lightNodes[i], inner: sprite(size), outer: sprite(size * 3), strength, u });
});
function updateHalos() {
  for (const h of halos) {
    const k = Math.min(4, h.L.intensity / 10) * h.strength;
    h.inner.position.copy(h.L.position); h.outer.position.copy(h.L.position);
    h.inner.material.color.copy(h.L.color).multiplyScalar(k * 0.32);
    h.outer.material.color.copy(h.L.color).multiplyScalar(k * 0.07);
    h.inner.visible = h.outer.visible = h.L.visible && k > 0;
  }
}
updateHalos();
// ---- scatter: simpler meshes for far chunks (vertex clustering on a grid of "cells" across the model)
function simplifyGeometry(g, cells) {
  const pos = g.attributes.position; if (!pos) return null;
  const n = pos.count;
  g.computeBoundingBox();
  const bb = g.boundingBox, sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z;
  const cs = Math.max(sx, sy, sz, 1e-6) / cells;
  const ids = new Map(), rep = new Int32Array(n), first = [], sum = [];
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = (Math.floor((x - bb.min.x) / cs) * 64 + Math.floor((y - bb.min.y) / cs)) * 64 + Math.floor((z - bb.min.z) / cs);
    let c = ids.get(k);
    if (c === undefined) { c = first.length; ids.set(k, c); first.push(i); sum.push(0, 0, 0, 0); }
    rep[i] = c; sum[c * 4] += x; sum[c * 4 + 1] += y; sum[c * 4 + 2] += z; sum[c * 4 + 3] += 1;
  }
  const m = first.length, idx = g.index ? g.index.array : null, tc = idx ? idx.length : n, tri = [];
  for (let t = 0; t + 2 < tc; t += 3) {
    const a = rep[idx ? idx[t] : t], b = rep[idx ? idx[t + 1] : t + 1], c = rep[idx ? idx[t + 2] : t + 2];
    if (a !== b && b !== c && a !== c) tri.push(a, b, c);
  }
  if (!tri.length || m >= n) return null;
  const out = new THREE.BufferGeometry(), p = new Float32Array(m * 3);
  for (let c = 0; c < m; c++) { const w = sum[c * 4 + 3]; p[c * 3] = sum[c * 4] / w; p[c * 3 + 1] = sum[c * 4 + 1] / w; p[c * 3 + 2] = sum[c * 4 + 2] / w; }
  out.setAttribute("position", new THREE.BufferAttribute(p, 3));
  for (const [name, a] of Object.entries(g.attributes)) {
    if (name === "position" || name === "normal" || name === "outlineNormal") continue;
    const s = a.itemSize, arr = new Float32Array(m * s);
    for (let c = 0; c < m; c++) for (let j = 0; j < s; j++) arr[c * s + j] = a.getComponent(first[c], j);
    out.setAttribute(name, new THREE.BufferAttribute(arr, s, a.normalized));
  }
  out.setIndex(tri); out.computeVertexNormals(); out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}
// Shadows that sway with the copies: depth materials with the same sway patch (and the source's alpha cut-out).
function swayDepth(u, height) {
  const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const ds = new THREE.MeshDistanceMaterial();
  swayMaterial(dm, height, u); swayMaterial(ds, height, u);
  return { depth: dm, distance: ds };
}
// The extras of one chunk of a scatter: a far (simple) copy set and an outline shell sharing its instances.
function scatterExtras(node, im, src, d, u, height, outlineSpec) {
  const share = (x) => { x.instanceMatrix = im.instanceMatrix; if (im.instanceColor) x.instanceColor = im.instanceColor; x.boundingSphere = im.boundingSphere ? im.boundingSphere.clone() : null; return x; };
  if (src.simple) {
    const far = share(new THREE.InstancedMesh(src.simple, im.material, im.count));
    far.castShadow = im.castShadow; far.receiveShadow = im.receiveShadow;
    if (im.customDepthMaterial) { far.customDepthMaterial = im.customDepthMaterial; far.customDistanceMaterial = im.customDistanceMaterial; }
    far.visible = false; node.add(far); im.userData.far = far;
  }
  if (outlineSpec) {
    const om = outlineMaterial(outlineSpec);
    if (u) swayMaterial(om, height, u);
    const hull = share(new THREE.InstancedMesh(im.geometry, om, im.count));
    hull.castShadow = false; hull.receiveShadow = false; hull.userData.outline = true;
    node.add(hull); im.userData.hull = hull;
  }
}
// After the chunk's own visibility: near or far mesh by camera distance; the outline follows the near mesh.
function scatterLod(x, im, dist) {
  const far = im.userData.far, hull = im.userData.hull;
  if (far) { const useFar = im.visible && x.d.simplify > 0 && dist >= x.d.simplify; far.visible = useFar; if (useFar) im.visible = false; }
  if (hull) hull.visible = im.visible;
}
// ---- water shoreline: the scene's depth without water, particles, halos and outlines (half size)
// (P107 / P108: also read by the god rays (sky = nothing drawn) and the lamp halos (what is in front of the lamp).)
let shoreRT = null, depthFresh = false;
const haloView = new THREE.Vector3(), haloNdc = new THREE.Vector3();
const shoreWaters = [];
const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });
function renderShoreDepth(rw, rh) {
  const w = Math.max(1, rw >> 1), h = Math.max(1, rh >> 1);
  if (!shoreRT || shoreRT.width !== w || shoreRT.height !== h) {
    if (shoreRT) shoreRT.dispose();
    shoreRT = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
  }
  const hidden = [];
  scene.traverse((o) => { if (o.visible && (o.userData.noDepth || o.userData.outline || o.isPoints || o.isSprite || o === sky)) { o.visible = false; hidden.push(o); } });
  const bg = scene.background, au = renderer.shadowMap.autoUpdate, tm = renderer.toneMapping;
  scene.background = null; scene.overrideMaterial = depthOnly; renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(shoreRT); renderer.clear(); renderer.render(scene, camera); renderer.setRenderTarget(null);
  scene.overrideMaterial = null; scene.background = bg; renderer.shadowMap.autoUpdate = au; renderer.toneMapping = tm;
  for (const o of hidden) o.visible = true;
  for (const m of shoreWaters) {
    const u = m.uniforms;
    u.uDepth.value = shoreRT.depthTexture; u.uRes.value.set(rw, rh); u.uNear.value = camera.near; u.uFar.value = camera.far; u.uHasDepth.value = 1;
  }
  for (const h of halos) {
    const u = h.u;
    haloView.copy(h.L.position).applyMatrix4(camera.matrixWorldInverse);
    u.uDepth.value = shoreRT.depthTexture; u.uRes.value.set(rw, rh); u.uNear.value = camera.near; u.uFar.value = camera.far; u.uHasDepth.value = 1; u.uLightZ.value = -haloView.z;
    haloNdc.copy(h.L.position).project(camera);
    u.uLightUv.value.set(haloNdc.x * 0.5 + 0.5, haloNdc.y * 0.5 + 0.5);
    // The ring of taps: a quarter of the halo's size from the lamp, in screen fractions (at most 8 % of the frame).
    const ty = Math.min(0.08, u.uSoft.value / Math.max(1e-3, -haloView.z * Math.tan(camera.fov * Math.PI / 360) * 2));
    u.uTap.value.set(ty / Math.max(1e-3, camera.aspect), ty);
    h.inner.material.depthTest = h.outer.material.depthTest = false;
  }
  depthFresh = true;
}
`;

/** Scene Phase 10 (#365): the new post passes (built only when declared) and the god rays' sun position. */
export const SCENE_STYLE_POST_JS = String.raw`// Scene Phase 10 (#365): god rays, brush strokes, tilt-shift and paper.
const PASS_VS = "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
const GODRAYS = {
  uniforms: { tDiffuse: { value: null }, sunPos: { value: new THREE.Vector2(0.5, 0.5) }, strength: { value: 0 }, decay: { value: 0.96 }, density: { value: 0.8 }, threshold: { value: 0.6 }, color: { value: new THREE.Color(1, 1, 1) },
    // P107: the scene depth (sky = nothing drawn), the frame's shape and the sky's glow around the sun.
    uDepth: { value: null }, uHasDepth: { value: 0 }, aspect: { value: 16 / 9 }, tanHalf: { value: 0.36 }, glow: { value: 0 } },
  vertexShader: PASS_VS,
  fragmentShader: [
    "uniform sampler2D tDiffuse, uDepth; uniform vec2 sunPos; uniform float strength, decay, density, threshold, uHasDepth, aspect, tanHalf, glow; uniform vec3 color; varying vec2 vUv;",
    "void main() {",
    "  vec4 base = texture2D(tDiffuse, vUv);",
    "  if (strength <= 0.0) { gl_FragColor = base; return; }",
    "  vec2 delta = (vUv - sunPos) * density / 56.0; vec2 uv = vUv; float illum = 1.0; vec3 acc = vec3(0.0);",
    // The sun may be far off screen: march at most 1.2 frame widths towards it.
    "  float reach = length(delta * 56.0 * vec2(aspect, 1.0)) / aspect;",
    "  if (uHasDepth > 0.5 && reach > 1.2 && (sunPos.x < 0.0 || sunPos.x > 1.0 || sunPos.y < 0.0 || sunPos.y > 1.0)) delta *= 1.2 / reach;",
    "  for (int i = 0; i < 56; i++) {",
    "    uv -= delta;",
    "    vec2 cuv = clamp(uv, 0.0, 1.0);",
    "    vec3 s = texture2D(tDiffuse, cuv).rgb;",
    // Bright pixels on screen (as before) ...
    "    float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);",
    "    float l = max(dot(s, vec3(0.2126, 0.7152, 0.0722)) - threshold, 0.0) * (uHasDepth > 0.5 ? inside : 1.0);",
    // ... and the sky's glow around the true sun direction, through the sky at the nearest edge beyond the screen.
    "    vec2 dd = (uv - sunPos) * vec2(aspect, 1.0) * 2.0 * tanHalf;",
    "    float sky = uHasDepth > 0.5 ? step(0.9999, texture2D(uDepth, cuv).x) : 0.0;",
    "    float g = glow * sky * exp(-dot(dd, dd) * 5.0);",
    "    acc += (s * min(l, 4.0) + vec3(g)) * illum; illum *= decay;",
    "  }",
    "  gl_FragColor = vec4(base.rgb + acc / 56.0 * strength * color, base.a);",
    "}",
  ].join("\n"),
};
const KUWAHARA = {
  uniforms: { tDiffuse: { value: null }, texel: { value: new THREE.Vector2(1, 1) }, amount: { value: 0 } },
  vertexShader: PASS_VS,
  fragmentShader: [
    "uniform sampler2D tDiffuse; uniform vec2 texel; uniform float amount; varying vec2 vUv;",
    "void main() {",
    "  vec4 o = texture2D(tDiffuse, vUv);",
    "  int R = int(1.0 + floor(amount * 4.0 + 0.5));",
    "  if (amount <= 0.0) { gl_FragColor = o; return; }",
    "  vec3 m0 = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), m3 = vec3(0.0), s0 = vec3(0.0), s1 = vec3(0.0), s2 = vec3(0.0), s3 = vec3(0.0);",
    "  for (int j = -5; j <= 5; j++) for (int i = -5; i <= 5; i++) {",
    "    if (i < -R || i > R || j < -R || j > R) continue;",
    "    vec3 c = texture2D(tDiffuse, vUv + vec2(float(i), float(j)) * texel).rgb, c2 = c * c;",
    "    if (i <= 0 && j <= 0) { m0 += c; s0 += c2; }",
    "    if (i >= 0 && j <= 0) { m1 += c; s1 += c2; }",
    "    if (i <= 0 && j >= 0) { m2 += c; s2 += c2; }",
    "    if (i >= 0 && j >= 0) { m3 += c; s3 += c2; }",
    "  }",
    "  float n = float((R + 1) * (R + 1));",
    "  m0 /= n; m1 /= n; m2 /= n; m3 /= n;",
    "  vec3 v0 = abs(s0 / n - m0 * m0), v1 = abs(s1 / n - m1 * m1), v2 = abs(s2 / n - m2 * m2), v3 = abs(s3 / n - m3 * m3);",
    "  float a0 = v0.r + v0.g + v0.b, a1 = v1.r + v1.g + v1.b, a2 = v2.r + v2.g + v2.b, a3 = v3.r + v3.g + v3.b;",
    "  vec3 best = m0; float bv = a0;",
    "  if (a1 < bv) { bv = a1; best = m1; } if (a2 < bv) { bv = a2; best = m2; } if (a3 < bv) { bv = a3; best = m3; }",
    "  gl_FragColor = vec4(mix(o.rgb, best, clamp(amount * 2.0, 0.0, 1.0)), o.a);",
    "}",
  ].join("\n"),
};
const TILTSHIFT = {
  uniforms: { tDiffuse: { value: null }, texel: { value: new THREE.Vector2(1, 1) }, amount: { value: 0 } },
  vertexShader: PASS_VS,
  fragmentShader: [
    "uniform sampler2D tDiffuse; uniform vec2 texel; uniform float amount; varying vec2 vUv;",
    "void main() {",
    "  float b = amount * smoothstep(0.1, 0.5, abs(vUv.y - 0.52)) * 12.0;",
    "  if (b < 0.25) { gl_FragColor = texture2D(tDiffuse, vUv); return; }",
    "  vec4 acc = vec4(0.0);",
    "  for (int i = 0; i < 24; i++) { float a = float(i) * 2.39996; float r = sqrt((float(i) + 0.5) / 24.0); acc += texture2D(tDiffuse, vUv + vec2(cos(a), sin(a)) * r * b * texel); }",
    "  gl_FragColor = acc / 24.0;",
    "}",
  ].join("\n"),
};
const PAPER = {
  uniforms: { tDiffuse: { value: null }, amount: { value: 0 }, res: { value: new THREE.Vector2(1, 1) } },
  vertexShader: PASS_VS,
  fragmentShader: [
    "uniform sampler2D tDiffuse; uniform float amount; uniform vec2 res; varying vec2 vUv;",
    "float ph(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }",
    "float pn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(ph(i), ph(i + vec2(1.0, 0.0)), f.x), mix(ph(i + vec2(0.0, 1.0)), ph(i + vec2(1.0, 1.0)), f.x), f.y); }",
    "void main() {",
    "  vec4 c = texture2D(tDiffuse, vUv);",
    "  vec2 p = vUv * res;",
    "  float fib = pn(p * vec2(0.9, 0.3)) * 0.45 + pn(p * 0.12) * 0.35 + pn(p * 1.8) * 0.2;",
    "  float blot = pn(vUv * vec2(7.0, 4.0)) - 0.5;",
    "  vec3 paper = vec3(0.985, 0.955, 0.89) * (0.86 + 0.14 * fib);",
    "  vec3 col = c.rgb * mix(vec3(1.0), paper, amount);",
    "  col *= 1.0 - amount * 0.1 * blot;",
    "  gl_FragColor = vec4(col, c.a);",
    "}",
  ].join("\n"),
};
const raysDir = new THREE.Vector3(), raysTmp = new THREE.Vector3(), raysFwd = new THREE.Vector3();
// The sun's place on screen (uv) and how much of the rays show: from the sky's sun, else the first aimed directional light.
function raysSun(s, u) {
  let elev = 90;
  if (s.sky) { raysDir.setFromSphericalCoords(1, (90 - s.sky.elevation) * D, s.sky.azimuth * D); elev = s.sky.elevation; }
  else {
    const sun = (s.lights || []).find((l) => l && l.type === "directional" && Array.isArray(l.position));
    if (!sun) return 0;
    const t0 = sun.target || [0, 0, 0];
    raysDir.set(sun.position[0] - t0[0], sun.position[1] - t0[1], sun.position[2] - t0[2]).normalize();
  }
  const sunLight = (s.lights || []).find((l) => l && l.type === "directional");
  if (sunLight) u.color.value.set(sunLight.color); else u.color.value.setRGB(1, 0.95, 0.85);
  camera.getWorldDirection(raysFwd);
  const facing = raysDir.dot(raysFwd);
  if (facing <= 0) return 0;
  raysTmp.copy(camera.position).addScaledVector(raysDir, 300).project(camera);
  u.sunPos.value.set(raysTmp.x * 0.5 + 0.5, raysTmp.y * 0.5 + 0.5);
  const low = Math.max(0, Math.min(1, (elev + 3) / 6));
  // P107: with the scene depth the sky's glow carries the shafts in from off screen and fades them as the sun turns
  // away (the glow falls off with the angle); without it, the old screen-space fade.
  u.aspect.value = camera.aspect; u.tanHalf.value = Math.tan(camera.fov * D / 2);
  const deep = depthFresh && shoreRT;
  const off = Math.max(0, Math.max(Math.abs(raysTmp.x), Math.abs(raysTmp.y)) - 1);
  // The glow only takes over once the sun has left the frame: with the sun in view the rays are exactly as before.
  u.uDepth.value = deep ? shoreRT.depthTexture : null; u.uHasDepth.value = deep ? 1 : 0; u.glow.value = deep ? 0.8 * Math.min(1, off * 4) : 0;
  return (deep ? 1 : Math.max(0, 1 - off * 0.8)) * Math.min(1, facing * 3) * low;
}
`;
