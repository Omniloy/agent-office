// The building: zoom all the way out and the offices show as the floors of one building, in 3D.
//   look      each floor is a small copy of its room (floor colour, walls, rug, desks, people); the one you are in
//             glows and carries a pin; a floor where something waits for you carries a pulsing beacon and a count
//   touch     tap a floor or its label to go there · drag to turn the building · pinch out (or scroll in) to go back
// The same file runs in both office apps. It draws on its own canvas and only while it shows.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';

if (!new URLSearchParams(location.search).has('embed')) start();

function start() {
  const office = () => window.office || {};
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const here = location.port;
  // ground floor first; the colours echo each room. The list is the floor registry, as the server put it in the page
  // (hub.mjs floorList: name, port, floor/wall/line colours, desks); a page from an older server shows its own floor.
  const FLOORS = Array.isArray(window.__FLOOR_LIST__) && window.__FLOOR_LIST__.length ? window.__FLOOR_LIST__.map((f) => ({ ...f, port: String(f.port) }))
    : [{ name: document.title || 'This floor', port: here, floor: 0xead7b4, wall: 0xf3efe6, line: 0x5b6ee1, desks: 4 }];
  const PEOPLE = [0xf87171, 0x60a5fa, 0x34d399, 0xfbbf24, 0xa78bfa, 0xf472b6];
  const GAP = 4.0, FW = 10, FD = 7, MID = ((FLOORS.length - 1) * GAP) / 2 + 0.5;
  const GOD = -2, GODH = 4.4; // the superadmin: a small figure in the top right corner of the screen (GODH: his height in scene units, clouds to halo)
  let deity = null; // { person, live, working } once the server says there is one

  const css = document.createElement('style');
  css.textContent = `
#floors { position: fixed; inset: 0; z-index: 11; display: none; background: radial-gradient(ellipse at 50% 42%, rgba(16, 21, 44, .80), rgba(5, 7, 14, .95)); -webkit-backdrop-filter: blur(7px); backdrop-filter: blur(7px); opacity: 0; transition: opacity .28s ease; touch-action: none; user-select: none; -webkit-user-select: none; overflow: hidden; }
#floors.on { display: block; }
#floors.in { opacity: 1; }
#floors canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
#floors .title { position: absolute; left: 0; right: 0; top: calc(var(--bar, 48px) + 16px); text-align: center; color: #c9cfe0; font: 600 12.5px var(--sans, system-ui, sans-serif); letter-spacing: .14em; text-transform: uppercase; pointer-events: none; }
#floors .hint { position: absolute; left: 0; right: 0; bottom: calc(var(--tab, 0px) + 18px); text-align: center; color: #8d97b0; font: 500 12.5px var(--sans, system-ui, sans-serif); pointer-events: none; }
#floors .fl { position: absolute; left: 0; top: 0; display: grid; grid-template-columns: auto auto; column-gap: 8px; align-items: center; padding: 8px 12px 8px 11px; min-height: 44px; border: 1px solid rgba(255, 255, 255, .10); border-left: 3px solid var(--c); border-radius: 12px; background: rgba(15, 19, 34, .72); color: #e8eaf2; font-family: var(--sans, system-ui, sans-serif); text-align: left; cursor: pointer; will-change: transform; transition: opacity .25s ease, background .15s ease, border-color .15s ease; -webkit-tap-highlight-color: transparent; }
#floors .fl b { font-size: 14.5px; font-weight: 600; white-space: nowrap; }
#floors .fl small { grid-column: 1 / -1; font-size: 11.5px; color: #9aa4bd; white-space: nowrap; }
#floors .fl small:empty { display: none; }
#floors .fl small.w::before { content: ''; display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 6px; background: #6b7280; vertical-align: 1px; }
#floors .fl small.w.busy::before { background: #34d399; box-shadow: 0 0 0 3px rgba(52, 211, 153, .2); }
#floors .fl em { font-style: normal; font-weight: 700; font-size: 11.5px; min-width: 20px; height: 20px; line-height: 20px; text-align: center; border-radius: 99px; background: #fbbf24; color: #201600; animation: fl-pulse 1.6s ease-in-out infinite; }
#floors .fl em:empty { display: none; }
#floors .fl .pw { grid-column: 3; grid-row: 1; justify-self: end; margin: -4px -6px -4px 4px; min-width: 30px; height: 30px; padding: 0 8px; display: inline-flex; align-items: center; justify-content: center; border-radius: 99px; font-style: normal; font-size: 13px; font-weight: 700; color: #8d97b0; background: rgba(255, 255, 255, .06); border: 1px solid rgba(255, 255, 255, .10); white-space: nowrap; }
#floors .fl .pw:hover { color: #e8eaf2; background: rgba(255, 255, 255, .14); }
#floors .fl .pw.ask { color: #fff; background: #dc2626; border-color: transparent; font-size: 11.5px; }
#floors .fl .pw.wait { opacity: .6; pointer-events: none; }
#floors .fl.off { border-left-color: #4b5263; background: rgba(15, 19, 34, .5); }
#floors .fl.off b { color: #7d869c; }
#floors .fl.away small:not(.w) { color: #fbbf24; }
#floors .fl.off .pw { color: #6ee7b7; background: rgba(52, 211, 153, .14); border-color: rgba(52, 211, 153, .3); }
#floors .fl.here { background: rgba(28, 35, 62, .9); border-color: rgba(255, 255, 255, .28); border-left-color: var(--c); }
#floors .fl.hot, #floors .fl:active { background: rgba(40, 49, 84, .95); border-color: rgba(255, 255, 255, .4); border-left-color: var(--c); }
#floors.going .fl:not(.pick), #floors.going .hint, #floors.going .title { opacity: 0; }
#floors .fl.god { min-height: 0; padding: 4px 9px 4px 8px; border-left-width: 2px; border-radius: 10px; background: rgba(15, 19, 34, .55); }
#floors .fl.god b { font-size: 12px; }
#floors .fl.god small { font-size: 10.5px; }
@keyframes fl-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(251, 191, 36, .55); } 50% { box-shadow: 0 0 0 7px rgba(251, 191, 36, 0); } }
#floors .cbar { position: absolute; left: 0; right: 0; top: calc(var(--bar, 48px) + 44px); display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; padding: 0 12px; pointer-events: none; transition: opacity .25s ease; }
#floors .cbar button { pointer-events: auto; min-height: 36px; padding: 0 14px; border-radius: 99px; border: 1px solid rgba(255, 255, 255, .18); background: rgba(15, 19, 34, .82); color: #e8eaf2; font: 600 13px var(--sans, system-ui, sans-serif); cursor: pointer; -webkit-tap-highlight-color: transparent; }
#floors.going .cbar { opacity: 0; }
#floors.flatmode > .fl { display: none !important; }
#floors .flat { position: absolute; inset: 0; overflow-y: auto; user-select: text; padding: calc(var(--bar, 48px) + 52px) 16px calc(var(--tab, 0px) + 24px); touch-action: pan-y; }
#floors .flat .grid { max-width: 640px; margin: 0 auto; display: flex; flex-direction: column; gap: 10px; }
#floors .flat .note { max-width: 640px; margin: 0 auto 14px; color: #8d97b0; font: 500 12.5px/1.5 var(--sans, system-ui, sans-serif); text-align: center; }
#floors .flat .close { margin-left: 8px; min-height: 30px; padding: 0 12px; border-radius: 99px; border: 1px solid rgba(255, 255, 255, .18); background: rgba(15, 19, 34, .82); color: #e8eaf2; font: 600 12.5px var(--sans, system-ui, sans-serif); cursor: pointer; }
#floors .flat .fl { position: relative; display: grid; grid-template-columns: 1fr auto auto; width: 100%; min-height: 56px; will-change: auto; }
#floors .flat .fl .pw { grid-column: 3; grid-row: 1 / span 2; align-self: center; margin: 0 0 0 8px; }
#floors .flat .fl .go { grid-column: 2; grid-row: 1 / span 2; align-self: center; color: #8d97b0; font-size: 18px; font-style: normal; }
#floors .flat .fl.off .go { visibility: hidden; }
#floors .flat .fl em { grid-column: 2; grid-row: 1; justify-self: end; margin-right: 8px; }
body.embed #floors { display: none !important; }`;
  document.head.append(css);

  const el = document.createElement('div');
  el.id = 'floors';
  el.innerHTML = '<canvas></canvas><div class="title">Omniloy HQ</div><div class="hint"></div><div class="cbar"></div>';
  document.body.append(el);
  const touch = document.documentElement.classList.contains('touch');
  const HINT = touch ? 'Tap a floor · drag to turn · pinch out to go back' : 'Click a floor · drag to turn · scroll in or Esc to go back';
  el.querySelector('.hint').textContent = HINT;

  // ---------------------------------------------------------------- the scene (built the first time it shows)
  let three = null;
  function build() {
    const renderer = new THREE.WebGLRenderer({ canvas: el.querySelector('canvas'), antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, 0.1, 900);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3550, 1.5));
    const sun = new THREE.DirectionalLight(0xfff2dc, 2.2); sun.position.set(-8, 18, 12); scene.add(sun);
    const rim = new THREE.DirectionalLight(0x7aa2ff, 0.9); rim.position.set(10, 4, -10); scene.add(rim);
    const tower = new THREE.Group(); scene.add(tower);
    const mat = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, transparent: true, ...extra });
    // the floors, ground floor first
    const floors = FLOORS.map((f, i) => {
      const g = new THREE.Group(), mats = [], add = (m) => { mats.push(m.material); g.add(m); return m; };
      const slab = add(new THREE.Mesh(new RoundedBoxGeometry(FW, 0.42, FD, 3, 0.12), mat(f.floor)));
      slab.position.y = -0.21;
      const edge = add(new THREE.Mesh(new RoundedBoxGeometry(FW + 0.22, 0.16, FD + 0.22, 2, 0.08), mat(f.line, { emissive: f.line, emissiveIntensity: f.dark ? 1.3 : 0.55 })));
      edge.position.y = -0.36;
      const back = add(new THREE.Mesh(new THREE.BoxGeometry(FW, 1.5, 0.16), mat(f.wall))); back.position.set(0, 0.75, -FD / 2 + 0.08);
      const side = add(new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.5, FD), mat(f.wall))); side.position.set(-FW / 2 + 0.08, 0.75, 0);
      for (let k = 0; k < 4; k++) { const w = add(new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.5, 0.05), mat(f.dark ? f.line : 0x9fd2ff, { emissive: f.dark ? f.line : 0x9fd2ff, emissiveIntensity: f.dark ? 1.1 : 0.35 }))); w.position.set(-3.3 + k * 2.2, 0.95, -FD / 2 + 0.19); }
      const rug = add(new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 0.04, 40), mat(f.dark ? 0x101a40 : f.line, f.dark ? { emissive: f.line, emissiveIntensity: 0.35 } : {}))); rug.position.set(-2.2, 0.03, 1.5);
      const ring = add(new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.045, 8, 48), mat(f.dark ? f.line : 0xffffff, f.dark ? { emissive: f.line, emissiveIntensity: 1.4 } : {}))); ring.rotation.x = Math.PI / 2; ring.position.set(-2.2, 0.07, 1.5);
      // the people: one desk each, as many as the room really has; those working are in colour and move, the rest sit grey
      const crowd = new THREE.Group(); g.add(crowd);
      const fl = { people: [], crowdMats: [], n: -1, w: -2 };
      const seat = (n, working) => {
        n = Math.max(0, Math.min(16, n | 0));
        if (n === fl.n && working === fl.w) return;
        fl.n = n; fl.w = working;
        for (const c of [...crowd.children]) { crowd.remove(c); c.geometry.dispose(); }
        for (const m of fl.crowdMats) m.dispose();
        fl.crowdMats.length = 0; fl.people.length = 0;
        const cadd = (m) => { fl.crowdMats.push(m.material); crowd.add(m); return m; };
        const rows = Math.max(1, Math.ceil(n / 4)), per = Math.ceil(n / rows) || 1;
        for (let k = 0; k < n; k++) {
          const busy = working == null || k < working, col = busy ? PEOPLE[k % PEOPLE.length] : 0x7c8499;
          const x = (k % per - (per - 1) / 2) * (per > 3 ? 1.9 : 2.2) + 1.0, z = -1.6 + Math.floor(k / per) * 1.45;
          const desk = cadd(new THREE.Mesh(new RoundedBoxGeometry(1.15, 0.42, 0.62, 2, 0.06), mat(f.dark ? 0xdfe6ff : 0xffffff))); desk.position.set(x, 0.21, z);
          const strip = cadd(new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.1, 0.03), mat(col, { emissive: col, emissiveIntensity: busy ? 0.6 : 0 }))); strip.position.set(x, 0.2, z + 0.32);
          const body = cadd(new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.2, 4, 10), mat(col, busy ? { emissive: col, emissiveIntensity: 0.25 } : {}))); body.position.set(x, 0.5, z - 0.5);
          const head = cadd(new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), mat(busy ? 0xf2c9a5 : 0xb9bfcc))); head.position.set(x, 0.88, z - 0.5);
          fl.people.push({ body, head, ph: k * 1.7, busy });
        }
      };
      seat(f.desks, null);
      const people = fl.people;
      for (const [px, pz] of [[-FW / 2 + 0.3, FD / 2 - 0.3], [FW / 2 - 0.3, FD / 2 - 0.3], [FW / 2 - 0.3, -FD / 2 + 0.3]]) if (i < FLOORS.length - 1) { const p = add(new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, GAP - 0.4, 8), mat(0x8d97b0, { opacity: 0.5 }))); p.position.set(px, (GAP - 0.4) / 2, pz); }
      // "you are here": a pin that bobs over the floor
      let pin = null;
      if (f.port === here) {
        pin = new THREE.Group();
        const cone = add(new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.62, 20), mat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.5 }))); cone.rotation.x = Math.PI; cone.position.y = 0.31;
        const ball = add(new THREE.Mesh(new THREE.SphereGeometry(0.34, 20, 14), mat(f.line, { emissive: f.line, emissiveIntensity: 0.9 }))); ball.position.y = 0.82;
        pin.add(cone, ball); pin.scale.setScalar(0.85); pin.position.set(0.3, 0.7, 2.85); g.add(pin); // at the front edge, where the floor above never hides it
      }
      // "waiting for you": an amber beacon with a ring that spreads out
      const beacon = new THREE.Group();
      const dot = add(new THREE.Mesh(new THREE.SphereGeometry(0.27, 18, 12), mat(0xfbbf24, { emissive: 0xfbbf24, emissiveIntensity: 1.2 })));
      const wave = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.04, 8, 40), new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true })); wave.rotation.x = Math.PI / 2;
      beacon.add(dot, wave); beacon.position.set(2.4, 1.0, 2.85); beacon.visible = false; g.add(beacon);
      const hit = new THREE.Mesh(new THREE.BoxGeometry(FW + 0.6, GAP, FD + 0.6), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = GAP / 2 - 0.5; hit.userData.i = i; g.add(hit);
      tower.add(g);
      return { ...f, i, g, mats, base: mats.map((m) => m.opacity), people, crowdMats: fl.crowdMats, seat, total: f.desks, working: null, pin, beacon, wave, hit, y: i * GAP, lift: 0, alpha: 0, count: 0, born: 0 };
    });
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(8.5, 48), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32 })); shadow.rotation.x = -Math.PI / 2; shadow.position.y = -0.9; tower.add(shadow);
    // The company mark stands on the roof: the logo itself, cut out in 3D, turning slowly over a ring of light.
    const sign = new THREE.Group(), signMats = [];
    sign.position.y = (FLOORS.length - 1) * GAP + 4.3; sign.visible = false; tower.add(sign);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.035, 8, 64), new THREE.MeshBasicMaterial({ color: 0x3b9dff, transparent: true })); halo.rotation.x = Math.PI / 2; halo.position.y = -1.75; sign.add(halo);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 0.25, 1.9, 32, 1, true), new THREE.MeshBasicMaterial({ color: 0x3b9dff, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false })); beam.position.y = -2.0; sign.add(beam);
    const spin = new THREE.Group(); sign.add(spin);
    new SVGLoader().load('/logo.svg', (data) => {
      const box = new THREE.Box3(), parts = [];
      for (const p of data.paths) {
        const fill = new THREE.Color(p.userData && p.userData.style && p.userData.style.fill ? p.userData.style.fill : p.color);
        const dark = fill.r + fill.g + fill.b < 0.6; // the navy half would vanish against the night: it becomes white
        const m = new THREE.MeshStandardMaterial({ color: dark ? 0xffffff : fill, emissive: dark ? 0xffffff : fill, emissiveIntensity: dark ? 0.35 : 0.75, roughness: 0.35, metalness: 0.25, transparent: true });
        const geo = new THREE.ExtrudeGeometry(SVGLoader.createShapes(p), { depth: 90, bevelEnabled: true, bevelThickness: 10, bevelSize: 8, bevelSegments: 3, curveSegments: 20 });
        const mesh = new THREE.Mesh(geo, m); parts.push(mesh); signMats.push(m); box.expandByObject(mesh);
      }
      const c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3()), k = 2.7 / Math.max(sz.x, sz.y);
      const inner = new THREE.Group(); for (const mesh of parts) { mesh.position.sub(c); inner.add(mesh); }
      inner.scale.set(k, -k, k); spin.add(inner); // SVG runs downwards
      sign.visible = true;
    });
    // In the top right corner, on a small cloud: the superadmin. Tap him to talk; he can change the whole place.
    // He is not part of the tower: frame() pins him to the corner of the screen at a fixed size in pixels.
    const god = new THREE.Group(), godMats = [], gm = (color, extra) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, transparent: true, ...extra }); godMats.push(m); return m; };
    const gadd = (geo, m, x, y, z, parent = god) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); parent.add(o); return o; };
    const cloudM = gm(0xffffff, { emissive: 0xbfd4ff, emissiveIntensity: 0.35, roughness: 1 });
    const puffs = [];
    const cloud = (x, y, z, k) => { const c = new THREE.Group(); for (const [px, py, pz, r] of [[0, 0, 0, 1], [0.95, -0.08, 0.1, 0.72], [-0.95, -0.1, -0.05, 0.78], [0.4, 0.38, -0.2, 0.66], [-0.45, 0.3, 0.25, 0.6], [1.6, -0.2, 0, 0.45], [-1.6, -0.22, 0.1, 0.5]]) gadd(new THREE.SphereGeometry(r, 16, 12), cloudM, px, py, pz, c); c.position.set(x, y, z); c.scale.set(k, k * 0.62, k); god.add(c); puffs.push({ c, x, y, ph: puffs.length * 2.1 }); return c; };
    cloud(0, -0.55, 0, 1.0); cloud(1.5, -1.05, 0.9, 0.42); cloud(-1.5, -1.15, 0.8, 0.38);
    const fig = new THREE.Group(); god.add(fig);
    const robeM = gm(0xfdfdff, { emissive: 0xffffff, emissiveIntensity: 0.3 }), skinM = gm(0xf2c9a5), hairM = gm(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.45, roughness: 1 }), goldM = gm(0xfbbf24, { emissive: 0xfbbf24, emissiveIntensity: 1.1, roughness: 0.3, metalness: 0.4 });
    gadd(new THREE.CylinderGeometry(0.42, 0.9, 1.7, 24), robeM, 0, 0.85, 0, fig);                      // robe
    gadd(new THREE.TorusGeometry(0.5, 0.07, 8, 24, Math.PI * 1.1), goldM, 0, 1.35, 0.05, fig).rotation.set(1.2, 0.5, 0.9); // sash
    gadd(new THREE.SphereGeometry(0.44, 20, 14), robeM, 0, 1.7, 0, fig).scale.set(1.25, 0.7, 1);        // shoulders
    gadd(new THREE.SphereGeometry(0.36, 22, 16), skinM, 0, 2.2, 0, fig);                               // head
    gadd(new THREE.SphereGeometry(0.39, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hairM, 0, 2.24, -0.04, fig); // hair
    gadd(new THREE.ConeGeometry(0.3, 0.75, 16), hairM, 0, 1.86, 0.2, fig).rotation.x = Math.PI + 0.25;   // beard
    for (const sx of [-0.13, 0.13]) gadd(new THREE.SphereGeometry(0.045, 8, 8), gm(0x1b2030), sx, 2.25, 0.33, fig);
    const armL = gadd(new THREE.CapsuleGeometry(0.11, 0.6, 4, 10), robeM, -0.62, 1.45, 0.1, fig); armL.rotation.z = -0.5;
    const armR = new THREE.Group(); armR.position.set(0.55, 1.72, 0); fig.add(armR);                    // the arm that holds the bolt
    gadd(new THREE.CapsuleGeometry(0.11, 0.6, 4, 10), robeM, 0.22, 0.34, 0, armR).rotation.z = -0.55;
    const zig = new THREE.Shape(); [[0.16, 0.9], [-0.2, 0.12], [0.04, 0.12], [-0.16, -0.9], [0.22, -0.02], [-0.02, -0.02]].forEach(([x, y], i) => (i ? zig.lineTo(x, y) : zig.moveTo(x, y)));
    const bolt = gadd(new THREE.ExtrudeGeometry(zig, { depth: 0.08, bevelEnabled: false }), goldM, 0.5, 0.85, -0.04, armR); bolt.rotation.z = -0.25;
    const aura = gadd(new THREE.TorusGeometry(0.5, 0.045, 8, 40), goldM, 0, 2.78, 0, fig); aura.rotation.x = Math.PI / 2;
    const glow = new THREE.Mesh(new THREE.SphereGeometry(2.2, 24, 16), new THREE.MeshBasicMaterial({ color: 0xfff1c2, transparent: true, opacity: 0.1, depthWrite: false })); glow.position.y = 1.4; god.add(glow);
    const godHit = new THREE.Mesh(new THREE.SphereGeometry(2.6, 12, 8), new THREE.MeshBasicMaterial({ visible: false })); godHit.position.y = 1.0; godHit.userData.i = GOD; god.add(godHit);
    god.visible = false; scene.add(god);
    three = { renderer, scene, camera, tower, floors, shadow, sign, spin, halo, beam, signMats, ray: new THREE.Raycaster(), god, godMats, fig, armR, bolt, aura, glow, puffs, godHit, goldM };
  }

  // labels: one per floor, kept beside its slab
  // A room that runs on another machine (docs/machines.md) says which, and when it cannot be reached (the reason is the label's title).
  const whereOf = (f, o) => (f.machine ? `on ${f.machine}${o && o.unreachable ? ' · cannot be reached' : ''}` : '');
  const labels = FLOORS.map((f) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = `fl ${f.port === here ? 'here' : ''}`; b.dataset.port = f.port;
    b.style.setProperty('--c', `#${f.line.toString(16).padStart(6, '0')}`);
    b.innerHTML = `<b>${esc(f.name)}</b><em></em><i class="pw" data-act="power" title="Turn this floor off or on">⏻</i><small></small><small class="w"></small>`;
    el.append(b); return b;
  });
  const gl = document.createElement('button'); gl.type = 'button'; gl.className = 'fl god'; gl.style.setProperty('--c', '#fbbf24'); gl.innerHTML = '<b></b><small></small>'; gl.hidden = true; el.append(gl);
  function paintLabels() {
    gl.hidden = !deity;
    if (deity) { gl.querySelector('b').textContent = `⚡ ${deity.person.name}`; gl.querySelector('small').textContent = !deity.live ? 'asleep' : deity.working ? 'working…' : 'tap to talk'; gl.classList.toggle('busy', !!deity.working); }
    FLOORS.forEach((f, i) => {
      const n = three ? three.floors[i].count : 0, b = labels[i];
      b.querySelector('em').textContent = n || '';
      const fl = three ? three.floors[i] : null, w = b.querySelector('small.w'), pw = b.querySelector('.pw'), off = !!(fl && fl.off), pend = power.pending[f.port];
      b.classList.toggle('off', off);
      pw.className = `pw${power.ask === f.port ? ' ask' : ''}${pend ? ' wait' : ''}`;
      pw.textContent = pend ? '…' : power.ask === f.port ? 'Turn off?' : '⏻';
      pw.title = off ? `Turn ${f.name} on: its people continue where they were` : `Turn ${f.name} off: everyone on it stops and its server shuts down (conversations are kept)`;
      b.querySelector('small').textContent = pend ? (pend === 'on' ? 'turning on…' : 'turning off…') : off ? 'turned off · ⏻ to turn on' : [f.port === here ? 'you are here' : '', whereOf(f, fl), n ? `${n} waiting for you` : ''].filter(Boolean).join(' · ');
      b.classList.toggle('away', !!(fl && fl.unreachable)); b.title = fl && fl.unreachable ? `${f.name} runs on ${f.machine} and cannot be reached: ${fl.unreachable}` : '';
      w.textContent = off || pend ? '' : fl && fl.working != null ? `${fl.working} of ${fl.total} working` : fl ? `${fl.total} people` : '';
      w.classList.toggle('busy', !!(fl && fl.working));
    });
  }
  async function counts() {
    const api = office().api; if (!api || !three) return;
    try { deity = await api('/api/chat/status'); } catch { deity = null; }
    let d; try { d = await api('/api/attention'); } catch { return; }
    for (const o of d.offices || []) {
      const f = three.floors.find((x) => x.port === String(o.port)); if (!f) continue;
      f.count = o.count || 0; f.off = !!o.off; f.unreachable = o.unreachable || '';
      const pend = power.pending[String(o.port)]; if (pend && (pend === 'on') === !o.off && Date.now() - power.at[String(o.port)] > 4000) delete power.pending[String(o.port)]; // it happened
      if (o.people != null) { f.total = o.people; f.working = o.working ?? null; f.seat(o.people, f.working); } // a hire or a temp shows up here by itself
    }
    paintLabels();
  }

  const hintEl = el.querySelector('.hint'), cbar = el.querySelector('.cbar');
  const say = (html) => { if (office().toast) office().toast(html); };
  // A new floor: the wizard (newfloor.js) asks the questions, shows the builder's preview, builds only on the owner's yes.
  cbar.innerHTML = '<button type="button" data-act="newfloor" title="Add a floor to this building: a few questions, a preview, then you confirm">+ New floor</button>';
  const newFloor = () => { const w = office().newFloor; if (w) w.open(); else say('The new-floor wizard is not available on this page.'); };
  cbar.addEventListener('click', (e) => { if (e.detail === 0 && e.target.closest('[data-act=newfloor]')) newFloor(); }); // the keyboard (pointer presses are handled below)
  // Turning a floor off or on (the ⏻ on its label). Off asks once more on the same button; the floor this page is on
  // can be turned off too: the page then moves to a floor that is still running.
  const power = { ask: '', askTimer: 0, pending: {}, at: {} };
  async function togglePower(port) {
    const i = FLOORS.findIndex((f) => f.port === port), fl = three && three.floors[i]; if (i < 0 || !fl || power.pending[port]) return;
    const turnOn = !!fl.off;
    if (!turnOn && power.ask !== port) { power.ask = port; clearTimeout(power.askTimer); power.askTimer = setTimeout(() => { power.ask = ''; paintLabels(); }, 4000); paintLabels(); return; }
    power.ask = ''; clearTimeout(power.askTimer);
    power.pending[port] = turnOn ? 'on' : 'off'; power.at[port] = Date.now(); paintLabels();
    try {
      const r = await office().api('/api/floors/power', { port: Number(port), on: turnOn });
      if (r && r.error) throw new Error(r.error);
      say(`${esc(FLOORS[i].name)} is turning ${turnOn ? 'on: its people continue where they were' : 'off: everyone on it stops'}.`);
      if (!turnOn && port === here) { // this page's own server is going away
        const next = three.floors.find((f, k) => !f.off && FLOORS[k].port !== port);
        if (next) setTimeout(() => { location.href = `${location.protocol}//${location.hostname}:${next.port}/`; }, 2500);
      }
      setTimeout(() => { if (power.pending[port]) { delete power.pending[port]; paintLabels(); } }, 90_000); // never stuck on "turning…"
    } catch (err) { delete power.pending[port]; paintLabels(); say(esc(err.message || 'Could not do that.')); }
  }

  // ---------------------------------------------------------------- showing, turning, choosing
  let on = false, armed = true, timer = 0, raf = 0, t0 = 0, last = 0;
  let yaw = -0.62, yawTo = -0.62, tilt = 0.5, hot = -1, pick = -1, pickAt = 0, dist = 30, W = 1, H = 1, shift = 0, godPx = 70, godTop = 44, tall = false;
  function size() {
    if (!three) return;
    W = el.clientWidth; H = el.clientHeight;
    three.renderer.setSize(W, H, false);
    tall = W / H < 0.85;
    godPx = Math.max(48, Math.min(64, H * 0.075)); godTop = tall ? 48 : 38; // the superadmin: small, under the status bar
    three.camera.aspect = W / H; three.camera.fov = tall ? 34 : 30;
    shift = tall ? Math.round(W * 0.2) : Math.round(W * 0.07); // leave the right side to the labels
    three.camera.setViewOffset(W, H, shift, 0, W, H);
    three.camera.updateProjectionMatrix();
    const v = THREE.MathUtils.degToRad(three.camera.fov) / 2, h = Math.atan(Math.tan(v) * three.camera.aspect);
    dist = Math.max(((MID + 6.2) / Math.tan(v)) * 1.42, 6.7 / Math.tan(h) / (tall ? 0.6 : 0.8)); // fit the height, and the width beside the labels
  }
  const ease = (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2); // settles with a small overshoot
  const v3 = new THREE.Vector3();
  const CORNERS = [[FW / 2, FD / 2], [FW / 2, -FD / 2], [-FW / 2, FD / 2], [-FW / 2, -FD / 2]];
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const t = (now - t0) / 1000, dt = Math.min(0.05, (now - last) / 1000); last = now;
    const k = (r) => 1 - Math.exp(-dt * r);
    const going = pick >= 0, gt = going ? Math.min(1, (now - pickAt) / 520) : 0, ge = gt * gt * (3 - 2 * gt);
    if (!drag && !going) yawTo += Math.sin(t * 0.35) * 0.0009; // a slow sway, so it never sits dead still
    yaw += (yawTo - yaw) * k(9);
    three.tower.rotation.y = yaw;
    // the floors: they drop in one by one, lift under the pointer, part when one is chosen
    for (const f of three.floors) {
      const a = Math.min(1, Math.max(0, (t - f.i * 0.075) / 0.55)), e = a <= 0 ? 0 : ease(a);
      const want = going ? (f.i === pick ? 0.9 : 0) : hot === f.i ? 0.5 : 0;
      f.lift += (want - f.lift) * k(12);
      const apart = going ? (f.i === pick ? (MID - 0.5 - f.y) * ge : Math.sign(f.i - pick) * 9 * ge) : 0;
      f.g.position.y = f.y + (1 - e) * (7 + f.i * 1.4) + f.lift * 0.5 + apart + Math.sin(t * 1.1 + f.i * 0.9) * 0.05;
      const sc = (0.82 + 0.18 * Math.min(1, e)) * (1 + f.lift * 0.06);
      f.g.scale.setScalar(sc);
      const alpha = Math.min(1, a * 1.6) * (going && f.i !== pick ? 1 - ge : 1) * (!going && hot >= 0 && hot !== f.i ? 0.55 : 1);
      f.alpha += (alpha - f.alpha) * k(14);
      f.mats.forEach((m, j) => { m.opacity = f.base[j] * f.alpha; });
      for (const m of f.crowdMats) m.opacity = f.alpha;
      for (const p of f.people) { const b = p.busy ? Math.abs(Math.sin(t * 2.2 + p.ph)) * 0.07 : 0; p.body.position.y = 0.5 + b; p.head.position.y = 0.88 + b; }
      if (f.pin) { f.pin.position.y = 0.7 + Math.abs(Math.sin(t * 2.6)) * 0.35; f.pin.rotation.y = t * 1.5; }
      f.beacon.visible = f.count > 0 && f.alpha > 0.2;
      if (f.beacon.visible) { const w = (t * 0.8) % 1; f.wave.scale.setScalar(1 + w * 2.6); f.wave.material.opacity = (1 - w) * 0.9 * f.alpha; f.beacon.position.y = 1.0 + Math.sin(t * 3) * 0.08; }
    }
    { // the mark arrives last: it drops in spinning, then turns slowly and breathes
      const a = Math.min(1, Math.max(0, (t - 0.55) / 0.8)), e = a <= 0 ? 0 : ease(a), fade = going ? 1 - ge : 1;
      three.sign.position.y = (FLOORS.length - 1) * GAP + 4.3 + (1 - e) * 5 + Math.sin(t * 1.3) * 0.12 + (going ? 9 * ge : 0);
      three.spin.rotation.y = t * 0.9 + (1 - Math.min(1, a)) * 7;
      three.spin.scale.setScalar(Math.max(0.001, e));
      for (const m of three.signMats) m.opacity = Math.min(1, a * 2) * fade;
      three.sign.visible = three.signMats.length > 0;
      const w = (t * 0.5) % 1;
      three.halo.scale.setScalar(0.7 + w * 0.6); three.halo.material.opacity = (1 - w) * 0.8 * Math.min(1, a * 2) * fade;
      three.beam.material.opacity = 0.13 * Math.min(1, a * 2) * fade;
    }
    const d = dist * (1 - 0.42 * ge) * (1.12 - 0.12 * Math.min(1, t / 0.6)), ty = MID - 0.5 + 4.0 * (1 - ge); // room for the mark on the roof
    three.camera.position.set(0, ty + Math.sin(tilt) * d, Math.cos(tilt) * d);
    three.camera.lookAt(0, ty, 0);
    three.camera.updateMatrixWorld();
    { // the superadmin: drifts into his corner after the mark; the bolt flares while he works
      const g = three.god, a = Math.min(1, Math.max(0, (t - 0.9) / 0.9)), e = a <= 0 ? 0 : ease(a), fade = (going ? 1 - ge : 1) * Math.min(1, a * 1.6), live = !!(deity && deity.live), work = !!(deity && deity.working);
      g.visible = !!deity && a > 0;
      if (g.visible) {
        const u = godPx / GODH, sx = W - godPx * 0.6 - 12, sy = godTop + 3.3 * u; // u: pixels per scene unit; (sx, sy): where his feet go on screen
        v3.set((sx / W) * 2 - 1, -(sy / H) * 2 + 1, 0.5).unproject(three.camera).sub(three.camera.position).normalize();
        const sc = (u * 2 * d * Math.tan(THREE.MathUtils.degToRad(three.camera.fov) / 2)) / H; // the scale that makes one unit u pixels at that distance
        g.position.copy(three.camera.position).addScaledVector(v3, d); g.position.y += ((1 - e) * 6 + (going ? 9 * ge : 0)) * sc; g.scale.setScalar(sc);
        g.rotation.y = Math.sin(t * 0.5) * 0.25 - 0.35; // faces you, turned a little towards the building
        three.fig.position.y = Math.sin(t * 1.4) * 0.14; three.fig.scale.setScalar((hot === GOD ? 1.12 : 1) * 1.15);
        three.armR.rotation.z = work ? 0.25 + Math.sin(t * 7) * 0.22 : Math.sin(t * 1.1) * 0.08;
        three.aura.rotation.z = t * 1.2; three.aura.position.y = 2.78 + Math.sin(t * 2) * 0.03;
        three.goldM.emissiveIntensity = work ? 1.2 + Math.abs(Math.sin(t * 9)) * 2.2 : live ? 1.1 : 0.15;
        three.glow.material.opacity = (work ? 0.14 + Math.abs(Math.sin(t * 9)) * 0.12 : live ? 0.1 : 0.03) * fade; three.glow.scale.setScalar(0.72 + Math.sin(t * 1.7) * 0.04);
        for (const p of three.puffs) { p.c.position.x = p.x + Math.sin(t * 0.3 + p.ph) * 0.35; p.c.position.y = p.y + Math.sin(t * 0.7 + p.ph) * 0.08; }
        for (const m of three.godMats) m.opacity = fade * (live ? 1 : 0.55);
      }
    }
    three.shadow.material.opacity = 0.32 * (going ? 1 - ge : Math.min(1, t * 2));
    three.renderer.render(three.scene, three.camera);
    // labels follow the right-hand corner of their floor
    let lastY = 0;
    three.floors.forEach((f, i) => {
      let x = -1e9, y = 0;
      for (const [cx2, cz] of CORNERS) {
        v3.set(cx2, 0, cz).applyMatrix4(f.g.matrixWorld).project(three.camera);
        const sx = (v3.x * 0.5 + 0.5) * W, sy = (-v3.y * 0.5 + 0.5) * H;
        if (sx > x) { x = sx; y = sy; }
      }
      const b = labels[i], bw = b.offsetWidth, bh = b.offsetHeight;
      const lx = Math.min(x + 12, W - bw - 8);
      let ly = Math.max(8, Math.min(H - bh - 8, y - bh / 2));
      if (i > 0 && !going) ly = Math.min(ly, lastY - bh - 6); // never one on top of another (floors run bottom to top)
      lastY = ly;
      b.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`;
      b.style.opacity = going ? '' : String(Math.min(1, f.alpha * 1.2));
      b.classList.toggle('hot', hot === i); b.classList.toggle('pick', pick === i);
    });
    if (deity && three.god.visible) {
      const bw = gl.offsetWidth, bh = gl.offsetHeight; // his label sits under him, against the right edge
      gl.style.transform = `translate(${(W - bw - 8).toFixed(1)}px, ${Math.max(8, Math.min(lastY - bh - 6, godTop + godPx + 8)).toFixed(1)}px)`;
      gl.style.opacity = going ? '0' : '1'; gl.classList.toggle('hot', hot === GOD);
    }
    if (going && gt >= 1) arrive();
  }
  // ---------------------------------------------------------------- without 3D: the building as a list
  // When the browser has no WebGL (Chrome turns it off after its graphics process crashes), the same floors, people
  // and ⏻ show as a plain list.
  let flatEl = null, flatTimer = 0, flatData = { offices: [] };
  function flatShow() {
    if (!flatEl) {
      el.querySelector('canvas').style.display = 'none'; hintEl.textContent = ''; cbar.style.display = 'none';
      flatEl = document.createElement('div'); flatEl.className = 'flat'; el.append(flatEl); el.classList.add('flatmode');
      flatEl.addEventListener('click', (e) => {
        if (e.target.closest('[data-close]')) return back();
        if (e.target.closest('[data-newfloor]')) return newFloor();
        const pw = e.target.closest('[data-act=power]'); if (pw) { e.stopPropagation(); return flatPower(pw.closest('.fl').dataset.port); }
        const row = e.target.closest('.fl'); if (!row) return;
        const f = FLOORS.find((x) => x.port === row.dataset.port), o = flatData.offices.find((x) => String(x.port) === row.dataset.port);
        if (o && o.off) return say(`${esc(f.name)} is turned off. Use ⏻ to turn it on.`);
        if (row.dataset.port === here) return back();
        location.href = `${location.protocol}//${location.hostname}:${row.dataset.port}/`;
      });
    }
    el.classList.add('on'); requestAnimationFrame(() => el.classList.add('in'));
    flatPaint(); flatPoll(); clearInterval(flatTimer); flatTimer = setInterval(flatPoll, 5000);
  }
  async function flatPoll() {
    const api = office().api; if (!api || !on) return;
    try { flatData.offices = (await api('/api/attention')).offices || []; } catch {}
    for (const [p, v] of Object.entries(power.pending)) { const o = flatData.offices.find((x) => String(x.port) === p); if (o && (v === 'on') === !o.off && Date.now() - power.at[p] > 4000) delete power.pending[p]; }
    flatPaint();
  }
  function flatPaint() {
    if (!flatEl) return;
    const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
    const rows = FLOORS.slice().reverse().map((f) => {
      const o = flatData.offices.find((x) => String(x.port) === f.port) || {}, pend = power.pending[f.port], off = !!o.off;
      const sub = pend ? (pend === 'on' ? 'turning on…' : 'turning off…') : off ? 'turned off · ⏻ to turn on'
        : [f.port === here ? 'you are here' : '', whereOf(f, o), o.working != null ? `${o.working} of ${o.people} working` : o.people != null ? `${o.people} people` : ''].filter(Boolean).join(' · ');
      const btn = power.ask === f.port ? '<i class="pw ask" data-act="power">Turn off?</i>' : `<i class="pw${pend ? ' wait' : ''}" data-act="power" title="${off ? 'Turn on' : 'Turn off'}">⏻</i>`;
      return `<button type="button" class="fl${off ? ' off' : ''}${f.port === here ? ' here' : ''}${o.unreachable ? ' away' : ''}" data-port="${f.port}" style="--c:${hex(f.line)}"${o.unreachable ? ` title="${esc(`${f.name} runs on ${f.machine} and cannot be reached: ${o.unreachable}`)}"` : ''}><b>${esc(f.name)}</b>${o.count && !off ? `<em>${o.count}</em>` : '<i class="go">›</i>'}${btn}<small class="w${o.working ? ' busy' : ''}">${esc(sub)}</small></button>`;
    }).join('');
    flatEl.innerHTML = `<div class="note">3D is turned off in this browser, so the building shows as a list. Restart the browser to get the 3D view back. <button type="button" class="close" data-close>Close</button> <button type="button" class="close" data-newfloor>+ New floor</button></div><div class="grid">${rows}</div>`;
  }
  async function flatPower(port) {
    const i = FLOORS.findIndex((f) => f.port === port), o = flatData.offices.find((x) => String(x.port) === port); if (i < 0 || power.pending[port]) return;
    const turnOn = !!(o && o.off);
    if (!turnOn && power.ask !== port) { power.ask = port; clearTimeout(power.askTimer); power.askTimer = setTimeout(() => { power.ask = ''; flatPaint(); }, 4000); flatPaint(); return; }
    power.ask = ''; clearTimeout(power.askTimer); power.pending[port] = turnOn ? 'on' : 'off'; power.at[port] = Date.now(); flatPaint();
    try {
      const r = await office().api('/api/floors/power', { port: Number(port), on: turnOn }); if (r && r.error) throw new Error(r.error);
      say(`${esc(FLOORS[i].name)} is turning ${turnOn ? 'on: its people continue where they were' : 'off: everyone on it stops'}.`);
      if (!turnOn && port === here) { const next = FLOORS.find((f) => f.port !== port && !(flatData.offices.find((x) => String(x.port) === f.port) || {}).off); if (next) setTimeout(() => { location.href = `${location.protocol}//${location.hostname}:${next.port}/`; }, 2500); }
      setTimeout(() => { if (power.pending[port]) { delete power.pending[port]; flatPaint(); } }, 90_000);
    } catch (err) { delete power.pending[port]; flatPaint(); say(esc(err.message || 'Could not do that.')); }
  }

  function show(v) {
    if (v === on) return; on = v;
    clearInterval(timer);
    const w = office().world;
    if (v) {
      if (flatEl || !three) { if (!flatEl) { try { build(); } catch (e) { console.warn('Floors without 3D:', e.message); } } if (!three) { flatShow(); return; } }
      pick = -1; hot = -1; yaw = yawTo = -0.62 - 0.5; yawTo = -0.62; for (const f of three.floors) { f.alpha = 0; f.lift = 0; }
      el.classList.remove('going'); el.classList.add('on'); size();
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
      t0 = last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
      counts(); timer = setInterval(counts, 5000);
      if (w && w.setPaused) w.setPaused(true); // the room is hidden behind this: stop drawing it
    } else {
      el.classList.remove('in'); clearInterval(flatTimer);
      if (w && w.setPaused) w.setPaused(false);
      setTimeout(() => { if (!on) { el.classList.remove('on', 'going'); cancelAnimationFrame(raf); } }, 300);
    }
  }
  function back() { armed = false; show(false); if (office().focus) office().focus(null); } // into this room again
  function choose(i) {
    if (i === GOD && pick < 0) { hot = -1; if (office().chat) office().chat.open(); return; }
    if (pick >= 0 || i < 0) return;
    if (three.floors[i] && three.floors[i].off) { say(`${esc(FLOORS[i].name)} is turned off. Use ⏻ on its label to turn it on.`); return; }
    pick = i; pickAt = performance.now(); el.classList.add('going');
  }
  function arrive() {
    const f = FLOORS[pick];
    if (f.port === here) return back();
    cancelAnimationFrame(raf);
    location.href = `${location.protocol}//${location.hostname}:${f.port}/`;
  }
  function floorAt(x, y) {
    if (!three) return -1;
    const r = el.getBoundingClientRect();
    three.ray.setFromCamera(new THREE.Vector2(((x - r.left) / W) * 2 - 1, -((y - r.top) / H) * 2 + 1), three.camera);
    const h = three.ray.intersectObjects([...(deity ? [three.godHit] : []), ...three.floors.map((f) => f.hit)], false)[0];
    return h ? h.object.userData.i : -1;
  }
  const ptrs = new Map(); let drag = false, down = null, pinch0 = 0, downIdx = -1, downAct = null;
  const labelOf = (e) => { const b = e.target.closest && e.target.closest('.fl'); return b === gl ? GOD : !b ? -1 : labels.indexOf(b); };
  el.addEventListener('pointerdown', (e) => {
    if (flatEl) return; // the list (no 3D) is plain buttons and scrolls
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 1) { down = [e.clientX, e.clientY, yawTo, tilt]; drag = false; downAct = e.target.closest ? e.target.closest('[data-act]') : null; const i = labelOf(e); hot = downIdx = downAct ? -1 : i >= 0 || i === GOD ? i : floorAt(e.clientX, e.clientY); }
    else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); drag = true; hot = -1; }
    try { el.setPointerCapture(e.pointerId); } catch { /* fine */ }
  });
  el.addEventListener('pointermove', (e) => {
    if (flatEl) return;
    if (!ptrs.has(e.pointerId)) { if (!touch && pick < 0) { const i = labelOf(e); hot = e.target.closest && e.target.closest('.cbar button') ? -1 : i >= 0 || i === GOD ? i : floorAt(e.clientX, e.clientY); el.style.cursor = hot >= 0 || hot === GOD ? 'pointer' : 'grab'; } return; }
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()], dp = Math.hypot(a[0] - b[0], a[1] - b[1]) - pinch0; if (pick < 0 && dp > 46) { ptrs.clear(); back(); } return; }
    if (!down || pick >= 0) return;
    const dx = e.clientX - down[0], dy = e.clientY - down[1];
    if (!drag && Math.hypot(dx, dy) > 9) { drag = true; hot = -1; }
    if (drag) { yawTo = down[2] + dx * 0.009; tilt = Math.max(0.18, Math.min(0.95, down[3] + dy * 0.004)); }
  });
  const up = (e) => {
    if (flatEl || !ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (e.type === 'pointerup' && !drag && down && ptrs.size === 0) {
      if (downAct) { const a = downAct.dataset.act; if (!downAct.disabled && downAct.isConnected) { if (a === 'power') { const lb = downAct.closest('.fl'); if (lb) togglePower(lb.dataset.port); } else if (a === 'newfloor') newFloor(); } }
      else choose(downIdx); // the floor (or label) the press started on
    }
    if (ptrs.size === 0) { down = null; drag = false; downAct = null; if (touch && pick < 0) hot = -1; }
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  let wheel = 0;
  el.addEventListener('wheel', (e) => {
    if (flatEl) return;
    e.preventDefault();
    wheel = e.deltaY < 0 ? wheel + 1 : 0; if (wheel >= 3 && pick < 0) { wheel = 0; back(); }
  }, { passive: false });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && on && pick < 0 && !(office().newFloor && office().newFloor.isOpen())) back(); });
  addEventListener('resize', () => { if (on) size(); });

  // The room says how far out the camera is; at the limit the building takes over.
  const busy = () => !!document.querySelector('#panel.open, #inbox.show, #cards.show, .psheet.on') || document.documentElement.classList.contains('reqs-open');
  setInterval(() => {
    const w = office().world; if (!w || !w.zoom || !office().ready) return;
    const z = w.zoom();
    if (z < 0.93) armed = true;
    if (!on && armed && z >= 0.985 && !busy()) show(true);
    else if (on && pick < 0 && busy()) { armed = false; show(false); }
  }, 180);
  // Asked for by hand (the Floors button): whatever is open over the room closes first, or the rule above would shut this again at once.
  const clear = () => { const o = office(), root = document.documentElement; if (document.querySelector('#panel.open') && o.select) o.select(null); const x = document.querySelector('#inbox.show [data-close]'); if (x) x.click(); if (document.querySelector('#cards.show') && o.closeCard) o.closeCard(); root.classList.remove('reqs-open'); document.querySelectorAll('.psheet.on').forEach((s) => s.classList.remove('on')); };
  // Sent here from a floor that is turned off (floor-off.mjs): open the building, say which floor is off.
  const offHash = /^#floors(?:-off=(\d+))?$/.exec(location.hash);
  if (offHash) {
    const go = (n = 0) => {
      const o = office(); if (!o.ready || !o.api) { if (n < 75) setTimeout(() => go(n + 1), 200); return; }
      history.replaceState(null, '', location.pathname + location.search);
      show(true);
      const f = FLOORS.find((x) => x.port === offHash[1]);
      if (f) setTimeout(() => say(`${esc(f.name)} is turned off. Join another floor, or turn it on with ⏻.`), 600);
    };
    go();
  }
  window.office && (window.office.floors = { show: () => { if (!on) clear(); show(true); }, hide: back }); // for the Floors button, the phone's tab and tests
}

// ---------------------------------------------------------------- the top bar on a computer
// Floors is one click away in the bar; Voice and the superadmin's chat live under More, as on the phone.
// (The other files add their own buttons to the bar; they are moved as they appear.)
(() => {
  if (document.documentElement.classList.contains('phone')) return;
  const tools = document.querySelector('.tools'), more = document.getElementById('more'), moreBtn = document.getElementById('btn-more');
  if (!tools || !more || !moreBtn) return;
  const b = document.createElement('button'); b.type = 'button'; b.id = 'btn-floors'; b.textContent = 'Floors'; b.title = 'The whole building: every floor and who is working';
  b.onclick = () => { const f = (window.office || {}).floors; if (f) f.show(); }; tools.insertBefore(b, moreBtn);
  const ORDER = ['btn-chat', 'btn-voice'];
  const move = () => { for (const id of [...ORDER].reverse()) { const b = document.getElementById(id); if (b && b.parentNode === tools) more.insertBefore(b, more.firstElementChild); } };
  move(); new MutationObserver(move).observe(tools, { childList: true });
})();
