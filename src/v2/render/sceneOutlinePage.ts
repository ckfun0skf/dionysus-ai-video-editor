/**
 * Scene outlines (part of SCENE_BUILD_JS, render/scenePage.ts): an inverted hull, a back-face shell of the same
 * geometry (and skeleton, morph targets or instances) pushed outwards.
 *
 * - The push direction is a separate `outlineNormal` attribute, not `normal`: hard edges split `normal`, so a hull
 *   pushed along it breaks into detached slabs at every corner. `outlineNormal` averages the faces that meet at a
 *   position (also across the sibling meshes a multi-material model is split into). Its length is the miter: each face
 *   moves out by the full width, so a box's outline is as wide at its corners as along its sides. Where the surface is
 *   smooth (skin, round shapes) it is the authored normal.
 * - Faces that can't share a direction keep their own. A thin sheet modelled as two coincident layers facing opposite
 *   ways (the tent's cloth) would average to nothing, or push one layer through the other and paint that side black;
 *   there the layers are told apart by how their triangles wind around the shared edges. The rule kept for every
 *   vertex: its direction never points into a face it belongs to.
 * - The push happens in view space, after morphs, skinning and instancing, so `width` is in scene units at any model
 *   scale, and is at most OUTLINE_MAX_SCREEN of the frame's height (the same picture at any export size).
 *
 * Plain page JavaScript (no `${…}`), joined into the page as is. No clock, no random numbers.
 */
export const SCENE_OUTLINE_JS = String.raw`// Outlines: inverted hulls along position-averaged normals.
const OUTLINE_MAX_SCREEN = 0.004, OUTLINE_MIN_DOT = 0.15;
// The common direction of some face corners ([nx, ny, nz, angle, nextPos, prevPos, geometry]): x, y, z, the miter length, and
// whether it points out of every one of the faces.
function outlineDirection(corners) {
  let x = 0, y = 0, z = 0;
  for (const c of corners) { x += c[0] * c[3]; y += c[1] * c[3]; z += c[2] * c[3]; }
  const l = Math.hypot(x, y, z);
  if (!(l > 1e-6)) return { x: 0, y: 0, z: 0, len: 0, ok: false };
  x /= l; y /= l; z /= l;
  let min = 1;
  for (const c of corners) min = Math.min(min, c[0] * x + c[1] * y + c[2] * z);
  // The miter: 1 on a flat face, up to 1.73 at a box's corner; sharper tips go back towards 1 instead of growing spikes.
  return { x, y, z, len: Math.max(1, Math.min(1 / Math.max(min, 1e-6), 3 * min)), ok: min > OUTLINE_MIN_DOT };
}
// The authored normal where the surface is smooth (every vertex at the position has the same one, out of all its
// faces): skin, cloth and round shapes keep it, at plain width. Null at a hard edge.
function outlineSmooth(group) {
  let n = null;
  for (const x of group) {
    const a = x.g.attributes.normal; if (!a) return null;
    const nx = a.getX(x.i), ny = a.getY(x.i), nz = a.getZ(x.i), l = Math.hypot(nx, ny, nz);
    if (!(l > 1e-6)) return null;
    if (!n) n = { x: nx / l, y: ny / l, z: nz / l, len: 1 };
    else if ((nx * n.x + ny * n.y + nz * n.z) / l < 0.98) return null;
    for (const c of x.corners) if (c[0] * n.x + c[1] * n.y + c[2] * n.z <= 0) return null;
  }
  return n;
}
// Write the "outlineNormal" attribute of geometries that share one space (the parts of one model).
function outlineNormals(list) {
  const geoms = [...new Set(list)].filter((g) => g && g.attributes && g.attributes.position);
  let size = 0;
  for (const g of geoms) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) size = Math.max(size, Math.abs(p.getX(i)), Math.abs(p.getY(i)), Math.abs(p.getZ(i)));
  }
  const cell = Math.max(size, 1e-9) * 1e-5, ids = new Map(), at = []; // at[position id] = its vertices
  for (const g of geoms) {
    const p = g.attributes.position, n = p.count, pid = new Int32Array(n), verts = new Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.round(p.getX(i) / cell) + "," + Math.round(p.getY(i) / cell) + "," + Math.round(p.getZ(i) / cell);
      let id = ids.get(k);
      if (id === undefined) { id = at.length; ids.set(k, id); at.push([]); }
      pid[i] = id; verts[i] = { g, i, corners: [] }; at[id].push(verts[i]);
    }
    const idx = g.index, total = idx ? idx.count : n, from = g.drawRange.start, to = Math.min(total, from + g.drawRange.count);
    const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], u = new THREE.Vector3(), v = new THREE.Vector3(), f = new THREE.Vector3();
    for (let t = from; t + 2 < to; t += 3) {
      const tri = [0, 1, 2].map((c) => (idx ? idx.getX(t + c) : t + c));
      for (let c = 0; c < 3; c++) P[c].fromBufferAttribute(p, tri[c]);
      f.crossVectors(u.subVectors(P[1], P[0]), v.subVectors(P[2], P[0]));
      const l = f.length(); if (!(l > 0)) continue;
      f.divideScalar(l);
      for (let c = 0; c < 3; c++) {
        const a = (c + 1) % 3, b = (c + 2) % 3;
        const angle = u.subVectors(P[a], P[c]).angleTo(v.subVectors(P[b], P[c]));
        verts[tri[c]].corners.push([f.x, f.y, f.z, angle, pid[tri[a]], pid[tri[b]], g]);
      }
    }
    if (!g.attributes.outlineNormal || g.attributes.outlineNormal.count !== n) g.setAttribute("outlineNormal", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.attributes.outlineNormal.needsUpdate = true;
  }
  const put = (group, d) => { for (const x of group) x.g.attributes.outlineNormal.setXYZ(x.i, d.x * d.len, d.y * d.len, d.z * d.len); };
  // Two vertices of one surface: some edge at this position is walked in opposite directions by their triangles.
  // The same mesh counts more: another part may only touch here (the tent's poles against both layers of its cloth).
  const joined = (a, b) => {
    let k = 0;
    for (const p of a) for (const q of b) if (p[4] === q[5] || p[5] === q[4]) k = Math.max(k, p[6] === q[6] ? 8 : 4);
    return k;
  };
  for (const all of at) {
    const used = all.filter((x) => x.corners.length);
    if (!used.length) continue; // no triangle uses it: stays 0
    const smooth = outlineSmooth(used);
    if (smooth) { put(used, smooth); continue; }
    const whole = outlineDirection(used.flatMap((x) => x.corners));
    if (whole.ok) { put(used, whole); continue; }
    // Opposite faces meet here: grow groups that share a direction, neighbours on the same surface first.
    const rest = used.slice(), many = used.length > 128;
    while (rest.length) {
      const group = [rest.shift()];
      let corners = group[0].corners, d = outlineDirection(corners);
      while (!many && d.ok && rest.length) {
        let best = -1, bestScore = -Infinity, bestDir = null;
        for (let j = 0; j < rest.length; j++) {
          const next = outlineDirection(corners.concat(rest[j].corners));
          if (!next.ok) continue;
          const own = outlineDirection(rest[j].corners);
          const score = own.x * d.x + own.y * d.y + own.z * d.z + joined(corners, rest[j].corners);
          if (score > bestScore) { best = j; bestScore = score; bestDir = next; }
        }
        if (best < 0) break;
        const x = rest.splice(best, 1)[0];
        group.push(x); corners = corners.concat(x.corners); d = bestDir;
      }
      // One vertex shared by opposite faces: its own normal, as authored.
      if (!d.ok) {
        const x = group[0], nn = x.g.attributes.normal;
        d = nn ? { x: nn.getX(x.i), y: nn.getY(x.i), z: nn.getZ(x.i), len: 1 } : { ...d, len: Math.min(1, d.len) };
      }
      put(group, d);
    }
  }
}
function outlineMaterial(spec) {
  const o = isObj(spec) ? spec : {};
  const color = o.color || "#101014", width = typeof o.width === "number" ? o.width : 0.02, key = color + "|" + width;
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    // After the projection chunk, so a scatter's sway (which replaces that chunk) moves the hull too.
    sh.vertexShader = "attribute vec3 outlineNormal;\n" + sh.vertexShader.replace("#include <project_vertex>", [
      "#include <project_vertex>",
      "{",
      "  float olLen = length(outlineNormal);",
      "  vec3 olDir = outlineNormal;",
      "  #ifdef USE_SKINNING",
      "    olDir = mat3(skinMatrix) * olDir;",
      "  #endif",
      "  mat3 olM = mat3(modelViewMatrix);",
      "  #ifdef USE_INSTANCING",
      "    olM = olM * mat3(instanceMatrix);",
      "  #endif",
      // The rotation only (each axis at unit length): a stretched box keeps an even outline on every side.
      "  olDir = olM[0] / max(length(olM[0]), 1e-9) * olDir.x + olM[1] / max(length(olM[1]), 1e-9) * olDir.y + olM[2] / max(length(olM[2]), 1e-9) * olDir.z;",
      "  float olD = length(olDir);",
      "  if (olD > 1e-9) {",
      "    float olMax = " + OUTLINE_MAX_SCREEN.toFixed(5) + " * 2.0 * max(-mvPosition.z, 1e-3) / projectionMatrix[1][1];",
      "    mvPosition.xyz += olDir / olD * olLen * min(" + width.toFixed(5) + ", olMax);",
      "    gl_Position = projectionMatrix * mvPosition;",
      "  }",
      "}",
    ].join("\n"));
  };
  m.customProgramCacheKey = () => "outline" + key;
  return m;
}
// Add an outline shell to a mesh (a child with the same geometry, skeleton, morphs and instances); returns its material.
function addOutline(mesh, spec) {
  const mat = outlineMaterial(spec);
  if (!mesh.geometry.attributes.outlineNormal) outlineNormals([mesh.geometry]);
  const hull = mesh.isSkinnedMesh ? new THREE.SkinnedMesh(mesh.geometry, mat) : mesh.isInstancedMesh ? new THREE.InstancedMesh(mesh.geometry, mat, 0) : new THREE.Mesh(mesh.geometry, mat);
  if (mesh.isSkinnedMesh) hull.bind(mesh.skeleton, mesh.bindMatrix);
  if (mesh.isInstancedMesh) { hull.instanceMatrix = mesh.instanceMatrix; Object.defineProperty(hull, "count", { get: () => mesh.count }); }
  if (mesh.morphTargetInfluences) { hull.morphTargetInfluences = mesh.morphTargetInfluences; hull.morphTargetDictionary = mesh.morphTargetDictionary; }
  hull.castShadow = false; hull.receiveShadow = false; hull.frustumCulled = false; hull.userData.outline = true;
  mesh.add(hull); mesh.userData.outlineHull = hull;
  return mat;
}
// The meshes of a tree that share a parent and a transform: one model part, split by material. Their outlines join.
function outlineParts(meshes) {
  const parts = new Map();
  for (const n of meshes) {
    const k = (n.parent ? n.parent.uuid : n.uuid) + [...n.position.toArray(), ...n.quaternion.toArray(), ...n.scale.toArray()].join();
    if (!parts.has(k)) parts.set(k, []); parts.get(k).push(n);
  }
  const out = [...parts.values()];
  for (const p of out) outlineNormals(p.map((n) => n.geometry));
  return out;
}
// A script may reshape or replace its geometry in update(): work the directions out again for the parts that changed.
const outlineSig = (part) => part.map((n) => n.geometry.uuid + ":" + (n.geometry.attributes.position ? n.geometry.attributes.position.version : 0)).join();
function syncOutlines(parts) {
  for (const p of parts) {
    const sig = outlineSig(p.meshes);
    if (sig === p.sig) continue;
    p.sig = sig; outlineNormals(p.meshes.map((n) => n.geometry));
    for (const n of p.meshes) if (n.userData.outlineHull) n.userData.outlineHull.geometry = n.geometry;
  }
}
`;
