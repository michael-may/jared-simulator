# gun-joint-audit.py — find gun parts that do not physically touch the rest.
#
# ⛔ SUPERSEDED — USE `gun-joint-audit-glb.py` INSTEAD. Kept only for its history and its
# one bespoke check (barrel-rear-meets-body-front, at the bottom), which the GLB tool does
# not generalise. Its "isolated" column produced four findings and ALL FOUR were wrong
# (verified against the exported GLBs, 2026-12-20): HS_Mouth, SK_WireFront/SK_WireRear and
# P90_RearSight are parsing artifacts, and AK_Selector is measured without its `rot`.
# The P90 and PS90 were never audited at all.
#
# And it missed the one real gap in the set — the Glock 19's slide floating 1 mm over its
# frame — for two independent reasons, both worth keeping:
#   1. It DID report glock19 as `2 comps`, and named nothing, because `iso` filters to
#      SINGLETON components. A detached group of two or more islands is silent.
#   2. Its near-miss test requires all three axes to come within 30 mm, so a SLAB gap —
#      1 mm along Z between two boxes that are 170 mm apart along X — fails the test and is
#      never listed. Measured: per-axis separation [0, 0, 1] mm, test result `False`.
# The GLB tool reports the maximum per-axis separation instead, which catches a crack on any
# single axis, and reports every component that is not the largest one.
# Read the rest of this header as a record of why source-scraping a builder is the wrong
# place to look for geometry faults.
#
# WHAT: parses the add_cube/add_cyl/add_torus calls in blender-gun-model-pass.py, builds an
# axis-aligned box per part, and reports the connected components per gun (union-find over
# overlapping boxes). Any gun with more than one component has a piece floating free.
#
# WHY IT EXISTS (T46, 2026-12): the Mossberg 500's barrel started at x 0.110 while the
# receiver ended at x 0.100 — a 10 mm void above the magazine tube, so the barrel read as
# detached from the body. Two reviewers and two automated passes missed it:
#
#   1. An X-interval sweep said "no gap", because the MAG TUBE spans 0.100..0.620 and so
#      bridges the interval even though the barrel above it does not.
#   2. This 3D AABB union-find ALSO said "1 component", because the FOREND (0.230..0.370)
#      overlaps both the barrel and the mag tube and ties them together.
#
# So: **this script is necessary but NOT sufficient.** It catches genuinely floating parts
# (it found MN_BoltKnob, SK_WireFront/Rear, AK_Selector and P90_RearSight), but a part can
# be connected somewhere and still have a visible hole where it meets the receiver. The
# check that actually catches the Mossberg is the specific one at the bottom: for every gun,
# ask whether the BARREL's rear face meets the BODY's front face.
#
# GOTCHAS:
#   - `add_cyl` defaults to rot=(0, 90°, 0), i.e. the axis lies along X, so `depth` spans X
#     and the radius spans Y and Z. A builder that passes a custom `rot` will be measured
#     wrong by this script.
#   - Boxes are the union of everything a primitive contains; a primitive is NOT one part.
#     Reading "these two bounding boxes overlap" as "these two solids touch" is how the
#     Mossberg slipped through twice.
#   - Run from the repo root: `python3 references/gun-joint-audit.py`.
#   - `build_p90`/`build_ps90` share one `_p90()` builder behind a flag, so neither is seen.
#
# ⚠ WHAT THE "ISOLATED" COLUMN ACTUALLY MEANS (measured 2026-12, T49): the parser SILENTLY
# DROPS any primitive whose name is a concatenation or whose position/size contains a
# variable or a nested paren — `add_cube('FS_Serr%d' % i, ...)`, `add_cube('HS_Col%d' % i,
# (cx, 0, (0.040 + top) / 2), ...)`, `add_cube('SK_WireTop' + nm, (0.000, side, 0.158), ...)`.
# The regex wants a bare quoted name and a flat tuple, so those calls never match at all.
# What gets lost is exactly the REPEATED STRUCTURE: serrations, magazine segments, flutes,
# rail slots, the holster's seven swoop columns, the Skorpion's wire-stock rails. Every
# builder loses some, so every "comps" count below is computed over an incomplete part list.
#
# That makes all four current "isolated" findings suspect, and two are known false:
#   - HS_Mouth: its body is `HS_Col%d`, which the parser cannot see. It is measured against
#     a holster with no shell at all.
#   - SK_WireFront / SK_WireRear: welded to `SK_WireTop`/`SK_WireLeg`, also invisible.
#   - AK_Selector: has `rot=(0, 0, -22°)`, and this script ignores `rot` entirely, so it
#     measures an axis-aligned box the gun does not contain. Unproven either way.
#   - P90_RearSight is NOT in build_makarov. `_p90()` is not a `def build_*():`, so its 94
#     lines fall inside the region attributed to the preceding builder. And because
#     build_p90/build_ps90 are 4-line wrappers with zero primitives, **the P90 and PS90 are
#     never audited at all.**
#
# Two more gaps found at the same time: `iso` only reports SINGLETON components, so a
# two-or-more-part floating subassembly is silent (build_hellion reports 2 comps and names
# nothing); and `build_mosin`'s MN_BoltArm/MN_BoltKnob are the one finding not explained by
# the above, but they sit next to an invisible `MN_Mag%d`, so check them by eye first.

import re
import sys

SRC = 'references/blender-gun-model-pass.py'
EPS = 0.0005  # 0.5 mm — touching counts as connected; sub-mm is a modelling seam

lines = open(SRC).read().split('\n')
funcs = [(m.group(1), i) for i, l in enumerate(lines) if (m := re.match(r'def (build_\w+)\(\):', l))]
funcs.append(('__END__', len(lines)))

cube = re.compile(r"add_cube\(\s*'([^']+)',\s*\(([^)]*)\),\s*\(([^)]*)\)")
cyl = re.compile(r"add_cyl\(\s*'([^']+)',\s*\(([^)]*)\),\s*([\d.]+),\s*([\d.]+)")
tor = re.compile(r"add_torus\(\s*'([^']+)',\s*\(([^)]*)\),\s*([\d.]+)")


def nums(s):
    out = []
    for x in s.split(','):
        x = x.strip()
        try:
            out.append(float(x))
        except ValueError:
            out.append(None)
    return out


def boxes_of(body):
    boxes = []
    for m in cube.finditer(body):
        loc, dim = nums(m.group(2)), nums(m.group(3))
        if len(loc) < 3 or len(dim) < 3 or any(v is None for v in loc + dim):
            continue
        boxes.append((m.group(1),
                      [loc[i] - dim[i] / 2 for i in range(3)],
                      [loc[i] + dim[i] / 2 for i in range(3)]))
    for m in cyl.finditer(body):
        loc = nums(m.group(2))
        if len(loc) < 3 or any(v is None for v in loc):
            continue
        r, d = float(m.group(3)), float(m.group(4))
        boxes.append((m.group(1),
                      [loc[0] - d / 2, loc[1] - r, loc[2] - r],
                      [loc[0] + d / 2, loc[1] + r, loc[2] + r]))
    for m in tor.finditer(body):
        loc = nums(m.group(2))
        if len(loc) < 3 or any(v is None for v in loc):
            continue
        R = float(m.group(3)) + 0.004
        boxes.append((m.group(1),
                      [loc[0] - R, loc[1] - R, loc[2] - R * 0.75],
                      [loc[0] + R, loc[1] + R, loc[2] + R * 0.75]))
    return boxes


def overlaps(a, b, eps=EPS):
    return all(a[1][ax] - eps <= b[2][ax] and b[1][ax] - eps <= a[2][ax] for ax in range(3))


print(f"{'gun':<24} {'parts':>5} {'comps':>5}  isolated / near-misses")
problems = 0
for k in range(len(funcs) - 1):
    name, start = funcs[k]
    end = funcs[k + 1][1]
    boxes = boxes_of('\n'.join(lines[start:end]))
    n = len(boxes)
    if n == 0:
        continue
    parent = list(range(n))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for i in range(n):
        for j in range(i + 1, n):
            if overlaps(boxes[i], boxes[j]):
                ra, rb = find(i), find(j)
                if ra != rb:
                    parent[ra] = rb
    comps = {}
    for i in range(n):
        comps.setdefault(find(i), []).append(boxes[i][0])

    # near-misses: parts that do NOT touch but come within 30 mm on every axis. These are
    # the ones that read as a gap at 2 m even though union-find calls the gun "connected".
    near = []
    for i in range(n):
        for j in range(n):
            if i == j or overlaps(boxes[i], boxes[j]):
                continue
            if all(abs(boxes[i][1][ax] - boxes[j][2][ax]) < 0.030
                   or abs(boxes[j][1][ax] - boxes[i][2][ax]) < 0.030 for ax in range(3)):
                near.append(f"{boxes[i][0]}~{boxes[j][0]}")
    iso = [c[0] for c in comps.values() if len(c) == 1]
    if iso or near:
        problems += 1
    print(f"{name:<24} {n:>5} {len(comps):>5}  "
          + ('; '.join(iso[:3]) if iso else '')
          + (' | near: ' + ', '.join(sorted(set(near))[:3]) if near else ''))

print(f"\n{problems} gun(s) with isolated or near-miss parts.")
print("NOTE: a '1 comp' result does NOT prove the joints are sound — see the header.")
sys.exit(0)