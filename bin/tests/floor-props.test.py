#!/usr/bin/env python3
"""A floor's props (the 3D room's things made from its purpose and vibe), with a fake HOME and free ports (never the
office's 4317-4322 or 4340):
  recipe      clean_props (bin/office-new-floor) caps counts, clamps every number, drops what is not a prop; the page's
              cleanProps (public/js/props.js) gives exactly the same recipe for the same input
  generator   --props from the library (themes from the vibe and the purpose, another draw with --seed); --props-llm
              with a fake `claude`: a good answer is cleaned and used; no claude, a failure, a timeout, not JSON or too
              few usable props each give the library's props with the reason
  builder     the plan lists the props and covers them; --apply writes look/props.json and the registry's look.props;
              --set-props sets or removes an existing floor's props
  hub         /api/floors/props (library at once, Claude Code as a job), the plan's confirm token covers the props,
              /api/look/props serves the floor's own file
  page        world.js, main.js, newfloor.js and props.js parse in both apps; world.js draws the props through props.js
  room        (when three.js is at hand: offices/team-office/node_modules or OFFICE_THREE_DIR) every library prop, built
              where the room puts it, stays inside the room and off the desks, the aisle, the coffee bar and the sofa
Run: python3 bin/tests/floor-props.test.py"""
import json, math, os, random, shutil, subprocess, sys, tempfile, time, unittest, urllib.request, urllib.error
import importlib.machinery, importlib.util, warnings
warnings.simplefilter("ignore", ResourceWarning)
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TOOL, APP = f"{ROOT}/bin/office-new-floor", f"{ROOT}/offices/team-office"
PROPS_JS = f"{APP}/public/js/props.js"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
W = importlib.util.module_from_spec(s := importlib.util.spec_from_loader("nfw", importlib.machinery.SourceFileLoader("nfw", f"{ROOT}/bin/tests/new-floor-wizard.test.py")))
s.loader.exec_module(W)   # the wizard test's fake HOME, fake claude harness and hub harness
B = W.module("nf_props", TOOL)
rj, wj, wt, free_port = W.rj, W.wj, W.wt, W.free_port

def node_clean(inputs):
    """cleanProps from props.js on each input, through node."""
    with tempfile.TemporaryDirectory() as d:
        wj(f"{d}/in.json", inputs)
        js = f"import {{ cleanProps }} from {json.dumps(PROPS_JS)}; import fs from 'node:fs';\n" \
             f"const l = JSON.parse(fs.readFileSync({json.dumps(d + '/in.json')}, 'utf8')); console.log(JSON.stringify(l.map((x) => cleanProps(x).recipe)));"
        wt(f"{d}/run.mjs", js)
        r = subprocess.run(["node", f"{d}/run.mjs"], capture_output=True, text=True)
        assert r.returncode == 0, r.stderr
        return json.loads(r.stdout)

def messy(rnd):
    """A recipe with everything a model or a hand edit could get wrong."""
    def n(): return rnd.choice([rnd.uniform(-10, 10), rnd.randint(-5, 5), "1", None, True, 1e9, -0.0001, 0.12345678])
    def v(): return rnd.choice([[n(), n(), n()], [n(), n()], "x", None, [1, 2, 3, 4]])
    pal = [rnd.choice(["#A1B2C3", "#123456", "red", "#12345", 7, "#ffffff"]) for _ in range(rnd.randint(0, 11))]
    props = []
    for i in range(rnd.randint(0, 16)):
        parts = [rnd.choice([{"shape": rnd.choice(["rbox", "box", "cyl", "cone", "sphere", "torus", "mesh", None]), "size": v(), **({"pos": v()} if rnd.random() < .8 else {}),
                              **({"rot": v()} if rnd.random() < .5 else {}), "color": rnd.choice([0, 1, 2.0, 9, -1, "#ABCDEF", "blue", True, None]), "glow": rnd.choice([True, False, 1, "yes"])},
                             "part", [1, 2]]) for _ in range(rnd.randint(0, 45))]
        props.append(rnd.choice([{"name": rnd.choice(["Lab bench", "  a\tb\nc  ", "x" * 60, 5, None]), "about": rnd.choice(["short", "y" * 100, None]),
                                  "hint": rnd.choice(["floor", "wall", "desk", "corner", "ceiling", "roof", None, ["floor"]]), "parts": parts}, "prop", None]))
    return {"palette": pal, "props": props}

class Recipe(unittest.TestCase):
    def test_caps_and_clamps(self):
        part = {"shape": "rbox", "size": [99, -1, "big"], "pos": [0, 9, -9], "rot": [720, 0, 45.12345], "color": 1, "glow": True}
        r, notes = B.clean_props({"palette": ["#AABBCC", "#112233", "nope"] + ["#000000"] * 9,
                                  "props": [{"name": f"p{i}", "hint": "wall" if i < 5 else "floor", "parts": [part] * 50} for i in range(20)]})
        self.assertEqual(len(r["palette"]), 8); self.assertEqual(r["palette"][:2], ["#aabbcc", "#112233"])
        self.assertEqual([p["hint"] for p in r["props"]].count("wall"), 3)   # the room has three places on its walls
        self.assertEqual(len(r["props"]), 9)   # 3 wall + 6 floor: the rest has no place in the room
        p = r["props"][0]["parts"]; self.assertEqual(len(p), 40)
        self.assertEqual(p[0], {"shape": "rbox", "size": [3, 0.04, 0.3], "pos": [0, 3, -3], "rot": [180, 0, 45.123], "color": "#112233", "glow": True})
        for w in ("at most 40 parts", "places for wall props", "clamped"): self.assertTrue(any(w in n for n in notes), w)
    def test_drops_what_is_not_a_prop(self):
        r, notes = B.clean_props({"props": [{"name": "Bad", "parts": [{"shape": "mesh"}, "x"]}, "x", {"hint": "roof", "parts": [{"shape": "cone", "size": [1, 1, 1], "color": 7, "glow": "yes"}]},
                                            {"name": "A\x00b\n  c", "hint": "desk", "parts": [{"shape": "torus", "size": [1, 1, 1], "color": "#ABCDEF"}]}]})
        self.assertEqual([p["name"] for p in r["props"]], ["prop 1", "A b c"])
        self.assertEqual(r["props"][0]["hint"], "floor"); self.assertEqual(r["props"][0]["parts"][0]["color"], "#c8bfae"); self.assertNotIn("glow", r["props"][0]["parts"][0])
        self.assertEqual(r["props"][1]["parts"][0]["color"], "#abcdef")
        self.assertEqual(B.clean_props([1, 2])[0], {"version": 1, "palette": [], "props": []})
        self.assertEqual(B.clean_props({"props": [{"parts": [{"shape": "box", "size": [float("inf"), float("nan"), 1]}]}]})[0]["props"][0]["parts"][0]["size"], [0.3, 0.3, 1])
    def test_the_page_cleans_exactly_the_same(self):
        rnd = random.Random(7)
        inputs = [messy(rnd) for _ in range(60)] + [B.props_rules("Run experiments", "cozy garden workshop", "research", "#7c3aed", s) for s in range(3)] + [None, [], {"props": "x"}]
        theirs = node_clean(inputs)
        for i, (x, t) in enumerate(zip(inputs, theirs)): self.assertEqual(B.clean_props(x)[0], t, f"input {i}: {json.dumps(x)[:300]}")

class Generator(W.Base):
    def test_library_props_by_theme_and_seed(self):
        a = B.props_rules("Answer customer emails", "a calm garden with lots of plants", "business", "#ea580c", 0)
        self.assertEqual(a["_themes"][:2], ["garden", "cozy"]); self.assertIn("biz", a["_themes"]); self.assertEqual(a["palette"][0], "#ea580c")
        self.assertTrue(4 <= len(a["props"]) <= 8); self.assertEqual(B.clean_props(a)[0]["props"], a["props"])   # the library is clean as it is
        self.assertEqual(B.props_rules("Answer customer emails", "a calm garden with lots of plants", "business", "#ea580c", 0)["props"], a["props"])
        self.assertNotEqual([p["name"] for p in B.props_rules("Answer customer emails", "a calm garden", "business", "#ea580c", 2)["props"]], [p["name"] for p in a["props"]])
        for name, lib in B.PROP_LIBRARY.items():   # every library prop is valid and within the limits
            for (n, hint, about, parts) in lib:
                r, notes = B.clean_props({"props": [{"name": n, "hint": hint, "about": about, "parts": parts}]})
                self.assertEqual(len(r["props"]), 1, (name, n)); self.assertFalse(notes, (name, n, notes)); self.assertLessEqual(len(parts), 40)
        rc, out, err = self.tool("--props", "Handle incidents", "--kind", "engineering", "--text"); self.assertEqual(rc, 0, err)
        self.assertIn("(the built-in library)", out); self.assertIn("Map table (floor", out)
        rc, out, err = self.tool("--props", "x", "--seed", "abc"); self.assertEqual(rc, 2)
    def test_claude_props_used_cleaned_or_the_library_with_the_reason(self):
        good = {"palette": ["#7C3AED", "#c8a27a", "#2d3246"], "props": [
            {"name": "Fern", "about": "a fern", "hint": "floor", "parts": [{"shape": "cyl", "size": [0.5, 0.5, 0.5], "pos": [0, 0.25, 0], "color": 1}, {"shape": "sphere", "size": [0.9, 1.2, 0.9], "pos": [0, 1.0, 0], "color": 0}]},
            {"name": "Lamp", "about": "a lamp", "hint": "ceiling", "parts": [{"shape": "cone", "size": [0.6, 0.4, 0.6], "pos": [0, -0.2, 0], "color": 2}, {"shape": "sphere", "size": [0.3, 0.3, 0.3], "pos": [0, -0.4, 0], "color": 0, "glow": True}]},
            {"name": "Huge", "about": "too big", "hint": "wall", "parts": [{"shape": "box", "size": [40, 1, 1], "pos": [0, 0, 0], "color": 5}]}]}
        self.env["FAKE_GOOD"] = json.dumps(good)   # the wizard test's fake claude answers FAKE_GOOD as its structured output
        rc, out, err = self.tool("--props-llm", "Run speech experiments", "--vibe", "greenhouse", "--kind", "research", "--color", "#7c3aed"); r = json.loads(out)
        self.assertEqual(r["_source"], "llm", r.get("_why")); self.assertEqual([p["name"] for p in r["props"]], ["Fern", "Lamp", "Huge"])
        self.assertEqual(r["props"][2]["parts"][0]["size"], [3, 1, 1]); self.assertEqual(r["props"][2]["parts"][0]["color"], "#7c3aed")   # clamped; index 5 is not in the palette
        self.assertTrue(any("clamped" in n for n in r["_notes"]))
        args = json.loads(W.rt(f"{self.H}/claude-args"))
        self.assertEqual(args[0], "-p"); self.assertIn("--json-schema", args); self.assertEqual(args[args.index("--tools") + 1], ""); self.assertIn("greenhouse", args[1])
        for m, why in (("garbage", "not a props object"), ("fail", "failed (exit 1)"), ("slow", "did not answer within 2 s")):
            self.mode(m); rc, out, err = self.tool("--props-llm", "Run speech experiments", "--vibe", "greenhouse", env={"OFFICE_PROPS_TIMEOUT": "2"}); r = json.loads(out)
            self.assertEqual(r["_source"], "rules", m); self.assertIn(why, r["_why"], m); self.assertGreaterEqual(len(r["props"]), 4, m)
        self.env["FAKE_GOOD"] = json.dumps({"palette": ["#ffffff"], "props": [{"name": "x", "hint": "floor", "parts": [{"shape": "mesh"}]}]}); self.mode("good")
        rc, out, err = self.tool("--props-llm", "Run speech experiments"); self.assertIn("did not pass the validation", json.loads(out)["_why"])
        rc, out, err = self.tool("--props-llm", "Plan things", "--text", env={"OFFICE_CLAUDE": ""})
        self.assertIn("Claude Code's were not used: Claude Code (claude) is not installed here", out)

class Builder(W.Base):
    def spec(self, **kw):
        s = {"name": "Garden Lab", "id": "garden", "purpose": "Experiments", "vibe": "a greenhouse", "kind": "research", "mstack": False, "color": "#16a34a",
             "cards": {"localBoard": {"prefix": "GRD"}}, "port": free_port(),
             "people": [{"name": "Alma Reyes", "role": "Research lead", "slug": "alma-garden", "runtime": "claude"}]}
        s.update(kw); return s
    def test_plan_lists_and_apply_writes_the_props(self):
        props = B.props_rules("Experiments", "a greenhouse", "research", "#16a34a", 0)
        messy_one = {**props, "props": props["props"] + [{"name": "Nothing", "hint": "floor", "parts": [{"shape": "mesh"}]}]}
        rc, out, err = self.tool("-", "--json", stdin=json.dumps(self.spec(props=messy_one))); p = json.loads(out)
        self.assertTrue(p["ok"], p["errors"]); self.assertIn(f"props:   {len(props['props'])} (built from shapes", p["preview"]); self.assertIn("Planter box (floor", p["preview"])
        self.assertIn("NOTE: props: Nothing: a part that is not one of", p["preview"]); self.assertTrue(any(c.endswith(f"look/props.json ({len(props['props'])} props for the 3D room)") for c in p["create"]))
        rc, out, err = self.tool("-", "--json", stdin=json.dumps(self.spec(props="lots"))); self.assertIn("props: a props recipe", " ".join(json.loads(out)["errors"]))
        rc, out, err = self.tool("-", "--json", stdin=json.dumps(self.spec())); self.assertIn("props:   none", json.loads(out)["preview"])
        f = f"{self.H}/spec.json"; wj(f, self.spec(props=messy_one))
        rc, out, err = self.tool(f, "--apply"); self.assertEqual(rc, 0, out + err)
        self.assertEqual(rj(f"{self.H}/.omniloy-garden/look/props.json"), B.clean_props(messy_one)[0])
        e = rj(f"{self.H}/.omniloy-team/floors.json")[-1]; self.assertEqual(e["look"]["props"], "look/props.json"); self.assertEqual(e["look"]["line"], "#16a34a")
        rc, out, err = self.tool("--set-props", "garden", "none"); self.assertEqual(rc, 0, err)
        self.assertFalse(os.path.exists(f"{self.H}/.omniloy-garden/look/props.json")); self.assertNotIn("props", rj(f"{self.H}/.omniloy-team/floors.json")[-1]["look"])
        rc, out, err = self.tool("--props", "--floor", "garden", "--out", f"{self.H}/p.json"); self.assertEqual(rc, 0, err); self.assertIn("props (the built-in library", out)
        self.assertEqual(rj(f"{self.H}/p.json")["palette"][0], "#16a34a")   # the floor's own colour, from the registry
        rc, out, err = self.tool("--set-props", "garden", f"{self.H}/p.json"); self.assertEqual(rc, 0, err); self.assertIn("Reload Garden Lab's page", out)
        self.assertEqual(rj(f"{self.H}/.omniloy-garden/look/props.json"), B.clean_props(rj(f"{self.H}/p.json"))[0])
        self.assertEqual(rj(f"{self.H}/.omniloy-team/floors.json")[-1]["look"]["props"], "look/props.json")
        self.assertEqual(self.tool("--set-props", "nofloor", f"{self.H}/p.json")[0], 1)

class Hub(W.Hub):
    test_questions_and_suggestions = test_plan_and_create_need_the_matching_confirm_token = None   # the wizard test runs those
    def test_props_route_and_the_token_covers_them(self):
        c, d = self.call("/api/floors/props", {"purpose": "Run model benchmarks", "vibe": "a cozy library", "color": "#7c3aed", "seed": 1}); self.assertEqual(c, 200, d)
        self.assertEqual(d["props"]["_source"], "rules"); self.assertEqual(d["props"]["_seed"], 1); self.assertEqual(d["props"]["palette"][0], "#7c3aed")
        self.assertEqual(self.call("/api/floors/props", {"purpose": "x"})[0], 400)
        self.mode("fail")
        c, d = self.call("/api/floors/props", {"purpose": "Run model benchmarks", "llm": True}); j = self.job(d["job"])
        self.assertEqual((j["state"], j["kind"]), ("done", "props")); self.assertEqual(j["result"]["_source"], "rules"); self.assertIn("failed", j["result"]["_why"])
        s = self.spec(); s["props"] = {k: v for k, v in B.props_rules("Run model benchmarks", "", "research", "#7c3aed", 0).items() if not k.startswith("_")}
        c, p = self.call("/api/floors/plan", {"spec": s}); self.assertTrue(p["ok"], p["plan"]["errors"]); self.assertIn("look/props.json", p["preview"])
        other = json.loads(json.dumps(s)); other["props"]["props"][0]["parts"][0]["color"] = "#000000"   # one colour changed after the preview
        c, d = self.call("/api/floors/create", {"spec": other, "confirm": p["confirm"]}); self.assertEqual(c, 403, d)
        c, d = self.call("/api/floors/create", {"spec": {k: v for k, v in s.items() if k != "props"}, "confirm": p["confirm"]}); self.assertEqual(c, 403, d)
        os.remove(f"{self.H}/.local/bin/office-new-floor")
        wt(f"{self.H}/.local/bin/office-new-floor", '#!/bin/sh\ncp "$1" "$HOME/builder-spec"; exit 0\n'); os.chmod(f"{self.H}/.local/bin/office-new-floor", 0o755)
        c, d = self.call("/api/floors/create", {"spec": s, "confirm": p["confirm"]}); self.assertEqual(c, 200, d); self.job(d["job"])
        self.assertEqual(rj(f"{self.H}/builder-spec")["props"], s["props"])
    def test_look_props_serves_the_floors_own_file(self):
        # the harness's hub has no teamDir and its port is not a floor: no folder, no props
        c, d = self.call("/api/look/props"); self.assertEqual((c, d), (200, {"props": None}))
        self.assertEqual(self.call("/api/look/props", {})[0], 405)
        team = f"{self.H}/.omniloy-lab"; os.makedirs(f"{team}/look"); rec = B.props_rules("Experiments", "", "research", "#7c3aed", 0)
        wj(f"{team}/look/props.json", rec)
        port = free_port()
        srv = subprocess.Popen(["node", f"{self.H}/harness.mjs", APP, str(port)], env={**self.env, "TEAM_DIR": team}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        try:
            self.assertEqual(srv.stdout.readline().strip(), "ready")
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/look/props", timeout=20) as r: self.assertEqual(json.loads(r.read())["props"], rec)
        finally: srv.kill(); srv.wait(); srv.stdout.close()

class Page(unittest.TestCase):
    def test_scripts_parse_and_the_room_uses_props_js(self):
        for a in ("team-office", "biz-office"):
            for f in ("world.js", "main.js", "newfloor.js", "props.js"):
                r = subprocess.run(["node", "--check", f"{ROOT}/offices/{a}/public/js/{f}"], capture_output=True, text=True); self.assertEqual(r.returncode, 0, (a, f, r.stderr))
            w, m = W.rt(f"{ROOT}/offices/{a}/public/js/world.js"), W.rt(f"{ROOT}/offices/{a}/public/js/main.js")
            self.assertIn("import { buildProps } from './props.js';", w); self.assertIn("setProps(recipe)", w); self.assertIn("/api/look/props", m)
            self.assertIn("teamDir: TEAM_DIR", W.rt(f"{ROOT}/offices/{a}/server.mjs"))
        self.assertEqual(W.rt(PROPS_JS), W.rt(f"{ROOT}/offices/biz-office/public/js/props.js"))
        js = W.rt(PROPS_JS)
        for k in ("props", "parts", "palette"): self.assertIn(f"{k}: {B.PROP_LIMITS[k]}", js)
        self.assertIn("export const PROP_HINTS = { " + ", ".join(f"{k}: {v}" for k, v in B.PROP_HINTS.items()) + " };", js)
        for k, n in B.PROP_HINTS.items(): self.assertEqual(js.split("export const ROOM_SLOTS")[1].split(f"\n  {k}: [")[1].split("\n")[0].count("[") , n, k)

THREE_DIR = os.environ.get("OFFICE_THREE_DIR") or f"{APP}/node_modules/three"

@unittest.skipUnless(os.path.exists(f"{THREE_DIR}/build/three.module.js"), "three.js is not installed next to the app (set OFFICE_THREE_DIR to run this)")
class Room(unittest.TestCase):
    """Every library prop at every place the room has for its hint: inside the room, and off what people use."""
    KEEP_OFF = [("desks, seats and the first aisle", (-11.6, 11.4), (-7.0, -2.7)), ("the coffee bar", (9.8, 11.4), (-1.3, 2.5)),
                ("the sofa and its table", (-11.3, -7.1), (1.8, 5.4)), ("the board and where people stand at it", (-13, -10.6), (-7.5, 1.0)),
                ("the lounge rug", (-3.9, 1.9), (0.6, 5.8))]
    def test_inside_the_room_and_off_the_paths(self):
        props = [{"name": n, "hint": h, "about": a, "parts": parts} for lib in B.PROP_LIBRARY.values() for (n, h, a, parts) in lib]
        js = r'''import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import fs from 'node:fs';
const { buildProps, buildPreview, ROOM_SLOTS } = await import(process.argv[2]);
const props = JSON.parse(fs.readFileSync(process.argv[3], 'utf8')), kit = { RoundedBoxGeometry, mergeGeometries }, out = [];
for (const p of props) for (const [i, at] of ROOM_SLOTS[p.hint].entries()) {
  const g = buildProps(THREE, kit, { palette: [], props: [p] }, { slots: { [p.hint]: [at] } }), b = new THREE.Box3();
  g.traverse((o) => { if (o.isMesh && !(p.hint === 'ceiling' && o.material.color.getHexString() === '2d3246')) { o.geometry.computeBoundingBox(); b.union(o.geometry.boundingBox); } }); // not the cord
  out.push({ name: p.name, hint: p.hint, slot: i, min: b.min.toArray(), max: b.max.toArray() });
}
const all = buildProps(THREE, kit, { palette: [], props: props.slice(0, 12) }), n = []; all.traverse((o) => { if (o.isMesh) n.push(o); });
const pv = buildPreview(THREE, kit, { palette: [], props: props.slice(0, 9) });
console.log(JSON.stringify({ boxes: out, meshes: n.length, placed: all.userData.placed.length, preview: pv.width }));
'''
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(f"{d}/node_modules"); os.symlink(os.path.realpath(THREE_DIR), f"{d}/node_modules/three")
            wt(f"{d}/room.mjs", js); wj(f"{d}/props.json", props)
            r = subprocess.run(["node", f"{d}/room.mjs", PROPS_JS, f"{d}/props.json"], capture_output=True, text=True, cwd=d)
            self.assertEqual(r.returncode, 0, r.stderr); res = json.loads(r.stdout)
        self.assertEqual(len(res["boxes"]), sum(B.PROP_HINTS[p["hint"]] for p in props))
        for b in res["boxes"]:
            (x0, y0, z0), (x1, y1, z1), who = b["min"], b["max"], f"{b['name']} at {b['hint']} place {b['slot'] + 1}"
            self.assertTrue(-13 <= x0 and x1 <= 13 and -9 <= z0 and z1 <= 9 and -0.001 <= y0 and y1 <= 7.21, (who, b))
            if b["hint"] in ("wall", "ceiling") or y0 > 2.5: continue   # up on a wall or above people's heads
            for what, (ax, bx), (az, bz) in self.KEEP_OFF:
                if b["hint"] == "desk" and what in ("the coffee bar", "the sofa and its table"): continue   # a desk prop stands on the bar or the table
                self.assertFalse(x0 < bx and x1 > ax and z0 < bz and z1 > az, f"{who} is on {what}: x {x0:.2f}..{x1:.2f}, z {z0:.2f}..{z1:.2f}")
        self.assertLessEqual(res["meshes"], 24); self.assertEqual(res["placed"], len(B.clean_props({"props": props[:12]})[0]["props"])); self.assertGreater(res["preview"], 2)   # one mesh per colour, not per part

if __name__ == "__main__": unittest.main()
