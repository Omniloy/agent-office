// A floor's own props: things in the room made from its purpose and vibe (office-new-floor --props / --props-llm).
// A prop is a recipe, not a model: a short list of the primitives the room is already built from (rounded box, box,
// cylinder, cone, sphere, torus), each with a size (its bounding box), a centre, a rotation and a colour. So a prop
// keeps the room's chunky low-poly look, needs no files or loaders, and cannot be anything but a few coloured shapes.
//
// The recipe (the floor's look/props.json, served at /api/look/props):
//   {"version": 1, "palette": ["#rrggbb", ...up to 8],
//    "props": [{"name": "Lab bench", "about": "a steel bench with flasks", "hint": "floor|wall|desk|corner|ceiling",
//               "parts": [{"shape": "rbox|box|cyl|cone|sphere|torus", "size": [w, h, d], "pos": [x, y, z],
//                          "rot": [x, y, z] (degrees), "color": "#rrggbb" or a palette index, "glow": true (optional)}]}]}
// Units are the room's: a person is about 1.9 tall, a desk top is at 1.0. y is up; the prop's own origin is the
// centre of its base. A wall prop faces +z (its back on the wall); a ceiling prop hangs below its origin.
// cleanProps() is the one validator (bin/office-new-floor's clean_props() does exactly the same; a test compares
// them): at most 12 props, 40 parts each, 8 palette colours, so many of each hint as the room has places for, every
// number clamped. The room places each prop at the next free place for its hint (ROOM_SLOTS), scaled down to fit that
// place, so a prop never stands on a desk, a path or the board, whatever its recipe says.
// No imports: world.js and newfloor.js pass THREE in, and node can load this file in the tests.

export const PROP_LIMITS = { props: 12, parts: 40, palette: 8, name: 40, about: 80, size: [0.04, 3], pos: [-3, 3], rot: [-180, 180] };
export const PROP_SHAPES = ['rbox', 'box', 'cyl', 'cone', 'sphere', 'torus'];
export const PROP_HINTS = { floor: 6, wall: 3, desk: 3, corner: 3, ceiling: 3 }; // how many places the room has for each
const NEUTRAL = '#c8bfae';
const HEX = /^#[0-9a-fA-F]{6}$/;
const r3 = (x) => Math.floor(x * 1000 + 0.5) / 1000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const text = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').split(/\s+/).filter(Boolean).join(' ').slice(0, n) : '');

// The recipe as the room may use it, and what was changed on the way (notes for the preview).
export function cleanProps(r) {
  const L = PROP_LIMITS, notes = [];
  if (!r || typeof r !== 'object' || Array.isArray(r)) return { recipe: { version: 1, palette: [], props: [] }, notes: ['the props are not a JSON object'] };
  const palette = (Array.isArray(r.palette) ? r.palette : []).filter((c) => typeof c === 'string' && HEX.test(c)).map((c) => c.toLowerCase()).slice(0, L.palette);
  let clamped = 0;
  const num = (v, lo, hi, d) => { if (!isNum(v)) { clamped++; return d; } if (v < lo || v > hi) clamped++; return r3(Math.min(hi, Math.max(lo, v))); };
  const vec = (v, [lo, hi], d, given) => { if (!given) return [d, d, d]; if (!Array.isArray(v) || v.length !== 3) { clamped++; return [d, d, d]; } return v.map((x) => num(x, lo, hi, d)); };
  const props = [], count = {}, raw = Array.isArray(r.props) ? r.props : [];
  if (!Array.isArray(r.props)) notes.push('no list of props');
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    if (props.length >= L.props) { notes.push(`at most ${L.props} props: ${raw.length - i} left out`); break; }
    if (!p || typeof p !== 'object' || Array.isArray(p)) { notes.push(`prop ${i + 1} is not an object: left out`); continue; }
    const name = text(p.name, L.name) || `prop ${props.length + 1}`;
    let hint = p.hint;
    if (typeof hint !== 'string' || !Object.hasOwn(PROP_HINTS, hint)) { notes.push(`${name}: hint ${JSON.stringify(hint ?? null)} is not one of ${Object.keys(PROP_HINTS).join(', ')}: floor`); hint = 'floor'; }
    if ((count[hint] || 0) >= PROP_HINTS[hint]) { notes.push(`${name}: the room has ${PROP_HINTS[hint]} places for ${hint} props, all taken: left out`); continue; }
    const rawParts = Array.isArray(p.parts) ? p.parts : [], parts = [];
    if (rawParts.length > L.parts) notes.push(`${name}: at most ${L.parts} parts, ${rawParts.length - L.parts} left out`);
    for (const q of rawParts.slice(0, L.parts)) {
      if (!q || typeof q !== 'object' || !PROP_SHAPES.includes(q.shape)) { notes.push(`${name}: a part that is not one of ${PROP_SHAPES.join(', ')}: left out`); continue; }
      const c = q.color;
      const color = Number.isInteger(c) && c >= 0 && c < palette.length ? palette[c] : typeof c === 'string' && HEX.test(c) ? c.toLowerCase() : (palette[0] || NEUTRAL);
      const part = { shape: q.shape, size: vec(q.size, L.size, 0.3, true), pos: vec(q.pos, L.pos, 0, 'pos' in q), rot: vec(q.rot, L.rot, 0, 'rot' in q), color };
      if (q.glow === true) part.glow = true;
      parts.push(part);
    }
    if (!parts.length) { notes.push(`${name}: no usable parts: left out`); continue; }
    const out = { name, hint, parts }, about = text(p.about, L.about);
    if (about) out.about = about;
    count[hint] = (count[hint] || 0) + 1; props.push(out);
  }
  if (clamped) notes.push(`${clamped} number(s) out of range or missing: clamped`);
  return { recipe: { version: 1, palette, props }, notes };
}

// Where the room has space, by hint: [x, y, z, turn] in the room's coordinates (world.js: back wall at z -9, left
// wall at x -13, desks along the back, lounge round (-1, 3.2), coffee bar at x 10.6, the board on the left wall), and
// the box each prop is scaled down to fit there [w, h, d]. Kept off desks, aisles, the board and the coffee route.
export const ROOM_SLOTS = {
  floor: [[-8.4, 0, 6.7, 0.5], [3.6, 0, 7.7, -0.25], [5.8, 0, 2.8, -0.5], [-5.6, 0, 7.8, 0.2], [12.1, 0, -5.2, -Math.PI / 2], [-1.2, 0, 8.05, 0]],
  wall: [[11.4, 4.6, -8.85, 0], [-9.7, 4.3, -8.85, 0], [-12.85, 3.2, 1.75, Math.PI / 2]],
  desk: [[-8, 0.54, 3.6, 0.4], [10.72, 1.13, -0.95, -Math.PI / 2], [-11.75, 3.43, -8.72, 0]],
  corner: [[11.9, 0, 5.9, -2.3], [10.7, 0, -8.2, 0], [-11.9, 0, 6.5, 1.2]],
  ceiling: [[-1, 5.7, 3.2, 0], [5.4, 5.5, 4.8, 0.6], [-7.6, 5.5, 5.4, -0.3]],
};
export const ROOM_FIT = { floor: [1.6, 2.4, 1.6], wall: [1.2, 1.2, 0.3], desk: [0.6, 0.6, 0.45], corner: [1.4, 2.6, 1.4], ceiling: [1.2, 1.1, 1.2] };
export const ROOM_TOP = 7.2; // the walls' height: a ceiling prop's cord goes up to it

// One prop's parts as geometries in its own frame, scaled to fit `fit` [w, h, d] and anchored for its hint: standing
// props on y = 0, wall props with their back at z = 0 and centred on y = 0, ceiling props hanging below y = 0.
// Returns [{ geo, color, glow }] and the size it ended up.
function partsOf(THREE, kit, prop, fit) {
  const out = [], box = new THREE.Box3(), deg = Math.PI / 180;
  for (const q of prop.parts) {
    const [w, h, d] = q.size;
    let geo;
    if (q.shape === 'rbox') geo = new kit.RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.2);
    else if (q.shape === 'box') geo = new THREE.BoxGeometry(w, h, d);
    else if (q.shape === 'cyl') geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 12).scale(w, h, d);
    else if (q.shape === 'cone') geo = new THREE.ConeGeometry(0.5, 1, 12).scale(w, h, d);
    else if (q.shape === 'sphere') geo = new THREE.SphereGeometry(0.5, 12, 8).scale(w, h, d);
    else geo = new THREE.TorusGeometry(0.375, 0.125, 8, 16).scale(w, h, d * 4); // a ring in the x-y plane, d thick
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...q.pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(q.rot[0] * deg, q.rot[1] * deg, q.rot[2] * deg)), new THREE.Vector3(1, 1, 1));
    geo.applyMatrix4(m); geo.computeBoundingBox(); box.union(geo.boundingBox);
    out.push({ geo, color: q.color, glow: !!q.glow });
  }
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const s = Math.min(1, fit[0] / Math.max(size.x, 1e-3), fit[1] / Math.max(size.y, 1e-3), fit[2] / Math.max(size.z, 1e-3));
  const y = prop.hint === 'wall' ? -c.y : prop.hint === 'ceiling' ? -box.max.y : -box.min.y, z = prop.hint === 'wall' ? -box.min.z : -c.z;
  const m = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-c.x, y, z));
  for (const p of out) p.geo.applyMatrix4(m);
  return { parts: out, size: size.multiplyScalar(s) };
}

const cord = (THREE, h) => new THREE.CylinderGeometry(0.018, 0.018, h, 6).translate(0, h / 2, 0);

// Shapes of one colour become one mesh: a floor full of props is a handful of draw calls.
function meshes(THREE, kit, items) {
  const by = new Map();
  for (const it of items) { const k = `${it.color}${it.glow ? '+' : ''}`; if (!by.has(k)) by.set(k, []); by.get(k).push(it); }
  const g = new THREE.Group();
  for (const [, list] of by) {
    const { color, glow } = list[0];
    const m = glow ? new THREE.MeshBasicMaterial({ color, toneMapped: false }) : new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0 });
    const merged = kit.mergeGeometries && list.length > 1 ? kit.mergeGeometries(list.map((x) => (x.geo.index ? x.geo.toNonIndexed() : x.geo)), false) : null; // a rounded box has no index, the others do
    for (const geo of merged ? [merged] : list.map((x) => x.geo)) {
      const mesh = new THREE.Mesh(geo, m);
      mesh.castShadow = !glow; mesh.receiveShadow = true;
      g.add(mesh);
    }
    if (merged) list.forEach((x) => x.geo.dispose());
  }
  return g;
}

// The floor's props in the room: each at the next free place for its hint. kit = { RoundedBoxGeometry, mergeGeometries }.
export function buildProps(THREE, kit, recipe, { slots = ROOM_SLOTS, fit = ROOM_FIT, top = ROOM_TOP } = {}) {
  const { recipe: r } = cleanProps(recipe), used = {}, items = [], placed = [];
  for (const prop of r.props) {
    const i = used[prop.hint] || 0, at = (slots[prop.hint] || [])[i];
    if (!at) continue;
    used[prop.hint] = i + 1;
    const [x, y, z, turn] = at, { parts, size } = partsOf(THREE, kit, prop, fit[prop.hint]);
    if (prop.hint === 'ceiling' && top > y) parts.push({ geo: cord(THREE, top - y), color: '#2d3246', glow: false });
    const m = new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationY(turn));
    for (const p of parts) { p.geo.applyMatrix4(m); items.push(p); }
    placed.push({ name: prop.name, hint: prop.hint, at: [x, y, z], size: size.toArray().map(r3) });
  }
  const group = meshes(THREE, kit, items);
  group.name = 'floor-props'; group.userData.placed = placed;
  return group;
}

// The same props on a small stage, for the new-floor wizard's preview (newfloor.js): one row, or two when there are more
// than four (wall, corner and ceiling props at the back, so the front row hides nothing). Wall props get a bit of wall behind them, ceiling props a cord, desk props a
// table. Returns the group and the stage's width.
export function buildPreview(THREE, kit, recipe) {
  const { recipe: r } = cleanProps(recipe), items = [], gap = 0.5, n = r.props.length;
  const order = ['wall', 'corner', 'ceiling', 'floor', 'desk'], all = [...r.props].sort((a, b) => order.indexOf(a.hint) - order.indexOf(b.hint)); // tall things at the back
  const rows = n > 4 ? [all.slice(0, Math.ceil(n / 2)), all.slice(Math.ceil(n / 2))] : [all];
  const widthOf = (row) => row.reduce((a, p) => a + ROOM_FIT[p.hint][0] + gap, -gap);
  rows.forEach((row, k) => {
    let x = -widthOf(row) / 2;
    const z = rows.length > 1 ? (k === 0 ? -1.3 : 1.1) : 0;
    for (const prop of row) {
      const w = ROOM_FIT[prop.hint][0], { parts } = partsOf(THREE, kit, prop, ROOM_FIT[prop.hint]);
      if (prop.hint === 'wall') parts.push({ geo: new THREE.BoxGeometry(w + 0.2, 1.6, 0.06).translate(0, 0, -0.03), color: '#e9e3d8', glow: false });
      if (prop.hint === 'ceiling') parts.push({ geo: cord(THREE, 0.7), color: '#2d3246', glow: false });
      if (prop.hint === 'desk') parts.push({ geo: new THREE.BoxGeometry(w + 0.2, 0.9, 0.8).translate(0, -0.45, 0), color: '#d8b88a', glow: false });
      const y = prop.hint === 'wall' ? 1.3 : prop.hint === 'ceiling' ? 2.3 : prop.hint === 'desk' ? 0.9 : 0;
      const m = new THREE.Matrix4().makeTranslation(x + w / 2, y, z + (prop.hint === 'wall' ? -0.5 : 0));
      for (const p of parts) { p.geo.applyMatrix4(m); items.push(p); }
      x += w + gap;
    }
  });
  return { group: meshes(THREE, kit, items), width: Math.max(2, ...rows.map(widthOf)) };
}

// One line per prop, for lists (the wizard without 3D, the phone): "Lab bench (floor, 12 parts): a steel bench".
export const propLines = (recipe) => cleanProps(recipe).recipe.props.map((p) => `${p.name} (${p.hint}, ${p.parts.length} part${p.parts.length === 1 ? '' : 's'})${p.about ? `: ${p.about}` : ''}`);
