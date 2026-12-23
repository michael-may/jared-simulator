"""
blender-t68-builders.py — palette, gaylord and rat GLB generators for Jared Simulator (T68).

Origin: T68 warehouse-loop rework. Same conventions as blender-asset-builders.py (the gun
pass) and the same failure modes it documents.

Run headless from the repo root:
    /Applications/Blender.app/Contents/MacOS/Blender --background --python references/blender-t68-builders.py
or paste the body into the mcp-for-blender `execute_code` handler.

Conventions (inherited, keep them or the game breaks):
  - Units = meters. Origin at the BASE of the prop, so it drops onto the floor at y=0.
  - One joined mesh per prop, transform_apply(rotation, scale) after join, before origin_set.
  - Materials are named Principled BSDFs; make_mat is idempotent across builders.

⚠ BOXES ONLY. Cones are banned project-wide, and that applies here twice over: the rat has no
  snout cone and the gaylord has no tapered walls. Everything is a cube or a cylinder.

⚠ The rat is built facing +X. The renderer spins props to taste, but a builder that ships a rat
  facing -X will read as it running backwards, which screenshots do not always catch.
"""
import bpy, math, os

OUT_PROPS = '/Users/michaelmay/Projects/jared-simulator/prototype/src/assets/models/props'


def make_mat(name, color, metallic, roughness):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    return mat


# Olive-leaning wood, matching the paneling in T52 rather than a fresh orange.
plywood = make_mat('Plywood', (0.41, 0.33, 0.16), 0.0, 0.75)
plywood_dark = make_mat('PlywoodDark', (0.30, 0.24, 0.11), 0.0, 0.80)
corrugated = make_mat('Corrugated', (0.52, 0.41, 0.26), 0.0, 0.90)
corrugated_dark = make_mat('CorrugatedDark', (0.40, 0.31, 0.19), 0.0, 0.92)
rat_fur = make_mat('RatFur', (0.16, 0.14, 0.13), 0.0, 0.85)
rat_fur_light = make_mat('RatFurLight', (0.26, 0.23, 0.21), 0.0, 0.85)
rat_skin = make_mat('RatSkin', (0.44, 0.36, 0.34), 0.0, 0.70)


def purge(prefixes):
    for obj in list(bpy.data.objects):
        if obj.type == 'MESH' and any(obj.name.startswith(p) for p in prefixes):
            bpy.data.objects.remove(obj, do_unlink=True)


def add_cube(name, loc, dims, mat, parts, rot=None):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = (dims[0] / 2, dims[1] / 2, dims[2] / 2)
    if rot:
        o.rotation_euler = rot
    o.data.materials.append(mat)
    parts.append(o)
    return o


def add_cyl(name, loc, radius, depth, mat, parts, rot=(0, 0, 0), vertices=8):
    bpy.ops.mesh.primitive_cylinder_add(
        location=loc, radius=radius, depth=depth, rotation=rot, vertices=vertices)
    o = bpy.context.active_object
    o.name = name
    o.data.materials.append(mat)
    parts.append(o)
    return o


def join_export(prefix, name, out_dir):
    """Join the prefix's meshes, drop the origin to the world floor, export a GLB."""
    os.makedirs(out_dir, exist_ok=True)
    parts = [o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith(prefix)]
    if not parts:
        raise RuntimeError(f'no parts for {prefix}')
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    # Origin at the BASE centre: the prop lands on the floor with no fudge factor in the renderer.
    zs = [(obj.matrix_world @ v.co).z for v in obj.data.vertices]
    xs = [(obj.matrix_world @ v.co).x for v in obj.data.vertices]
    ys = [(obj.matrix_world @ v.co).y for v in obj.data.vertices]
    cx = (min(xs) + max(xs)) / 2
    cy = (min(ys) + max(ys)) / 2
    bpy.context.scene.cursor.location = (cx, cy, min(zs))
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    path = os.path.join(out_dir, name.lower() + '.glb')
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB')
    d = obj.dimensions
    print(f'EXPORTED {path} {os.path.getsize(path)}B dims=({d.x:.3f},{d.y:.3f},{d.z:.3f})')
    return obj


def build_palette():
    """A wooden pallet: three bearer boards under, blocks between, deck boards over.

    Sized to the GMA #4 — 48 x 40 in = 1.219 x 1.016 m, the pallet every American warehouse is
    built around. `PALLET_DIMS` in GameEngine.ts MUST match all three numbers; the renderer takes
    the stacked height off it, so a mismatch is guns floating over a pallet.

    WHY NOT THE EUR/EPAL PALLET (1.20 x 0.80), which is what this was changed to first: it is barely
    longer than a GMA but 22 cm NARROWER, so it is a long narrow slab where a GMA is chunky and
    nearly 5:4. The eye reads that as wrong instantly, and this is an American warehouse. It also
    broke the load — at 0.80 m deep the gaylord (0.955 m over its flange) hung off both edges by
    7.75 cm, which no real load does. On a GMA the gaylord sits fully on the deck.

    Height is a real block-pallet stack: 19 mm bottom deck + 102 mm block + 19 mm top deck =
    0.140 m, 5.5 in, dead on spec. The two cross battens this used to carry on top are GONE — they
    were an invention for guns to sit on, they are hidden under the gaylord anyway, and their 30 mm
    is what had been inflating the height to 0.177.
    """
    purge(['PAL_'])
    W, D = 1.219, 1.016
    board_h, block_h, deck_h = 0.019, 0.102, 0.019
    # --- bottom bearer boards, running along X ---
    for i, y in enumerate((-D / 2 + 0.06, 0.0, D / 2 - 0.06)):
        add_cube(f'PAL_b{i}', (0, y, board_h / 2), (W, 0.10, board_h), plywood_dark, [])
    # --- blocks: three along X at each bearer line ---
    zb = board_h + block_h / 2
    for i, x in enumerate((-W / 2 + 0.08, 0.0, W / 2 - 0.08)):
        for j, y in enumerate((-D / 2 + 0.06, 0.0, D / 2 - 0.06)):
            add_cube(f'PAL_blk{i}{j}', (x, y, zb), (0.12, 0.10, block_h), plywood, [])
    # --- deck boards, running along Y, with gaps so it reads as a pallet not a slab ---
    zd = board_h + block_h + deck_h / 2
    n = 5
    for i in range(n):
        x = -W / 2 + 0.09 + i * ((W - 0.18) / (n - 1))
        add_cube(f'PAL_deck{i}', (x, 0, zd), (0.11, D, deck_h), plywood, [])
    # No battens on top. A GMA pallet has none, and anything added here raises the deck the gaylord
    # and the staged guns stand on -- which is exactly how this grew to 0.177 m.
    return join_export('PAL_', 'Palette', OUT_PROPS)


def build_gaylord():
    """An open corrugated gaylord: floor, four walls, no lid.

    Sits ON the palette, so its origin is its own base and the renderer stacks it at the
    palette's top height rather than this file having to know the palette's height.
    """
    purge(['GAY_'])
    # H is the height the user settled on (2026-12-23) — it was briefly shortened to 0.46 so the
    # contents were visible, and that was wrong: the guns now stand VERTICAL and lean up out of the
    # box, which is the readable answer to "can I tell it's loaded". `GAYLORD_DIMS.h` in
    # GameEngine.ts MUST match this number.
    W, D, H, t = 1.00, 0.82, 0.90, 0.025
    # floor
    add_cube('GAY_floor', (0, 0, t / 2), (W, D, t), corrugated_dark, [])
    # four walls; the two long ones get a printed band so the box is not a flat brown blob
    add_cube('GAY_w0', (0, -D / 2 + t / 2, H / 2), (W, t, H), corrugated, [])
    add_cube('GAY_w1', (0, D / 2 - t / 2, H / 2), (W, t, H), corrugated, [])
    add_cube('GAY_w2', (-W / 2 + t / 2, 0, H / 2), (t, D - 2 * t, H), corrugated, [])
    add_cube('GAY_w3', (W / 2 - t / 2, 0, H / 2), (t, D - 2 * t, H), corrugated, [])
    # folded-over top lips — the tell that the box is OPEN rather than capped
    zl = H + 0.012
    add_cube('GAY_lip0', (0, -D / 2 - 0.03, zl), (W, 0.075, 0.014), corrugated_dark, [])
    add_cube('GAY_lip1', (0, D / 2 + 0.03, zl), (W, 0.075, 0.014), corrugated_dark, [])
    add_cube('GAY_lip2', (-W / 2 - 0.03, 0, zl), (0.075, D, 0.014), corrugated_dark, [])
    add_cube('GAY_lip3', (W / 2 + 0.03, 0, zl), (0.075, D, 0.014), corrugated_dark, [])
    # two banding strips, darker, across the long walls
    for i, z in enumerate((H * 0.32, H * 0.68)):
        add_cube(f'GAY_band{i}a', (0, -D / 2 - 0.004, z), (W * 0.92, 0.006, 0.055), corrugated_dark, [])
        add_cube(f'GAY_band{i}b', (0, D / 2 + 0.004, z), (W * 0.92, 0.006, 0.055), corrugated_dark, [])
    return join_export('GAY_', 'Gaylord', OUT_PROPS)


def build_rat():
    """A low-poly rat, facing +X, origin at the base between its feet.

    Boxes only — the snout is a cube, not a cone. Roughly a 25 cm roof rat including the tail,
    which is what makes it readable at first-person distance without it looking a toy.
    """
    purge(['RAT_'])
    # ⚠ EVERY NUMBER BELOW IS AN OVERLAP, NOT A TOUCH. The first pass of this rat had ears that
    #   floated clear of the head and a nose a hairline off the snout, and the render caught both —
    #   a gap you can reason your way past in code is a gap you can SEE at first-person distance.
    #   Each part is placed so it overlaps its neighbour by at least ~1 cm.
    #
    # body: x -0.075..0.075, y +-0.036, z 0.020..0.090
    add_cube('RAT_body', (0, 0, 0.055), (0.150, 0.072, 0.070), rat_fur, [])
    # Shoulder: FLUSH with the body in y (it used to be wider, which read as a cube glued to the
    # flank rather than a shoulder), and only just taller, so it is a rise and not a box.
    add_cube('RAT_shoulder', (0.045, 0, 0.058), (0.060, 0.072, 0.074), rat_fur, [])
    # head: x 0.067..0.129 — overlaps the body by 8 mm
    add_cube('RAT_head', (0.098, 0, 0.055), (0.062, 0.058, 0.056), rat_fur, [])
    # snout: x 0.110..0.154 — 19 mm inside the head, not butted against it
    add_cube('RAT_snout', (0.132, 0, 0.048), (0.044, 0.034, 0.032), rat_fur_light, [])
    # nose: x 0.150..0.162 — 4 mm into the snout
    add_cube('RAT_nose', (0.156, 0, 0.048), (0.012, 0.016, 0.014), rat_skin, [])
    # ears: ON TOP of the head (y inside the head's +-0.029, z overlapping its crown at 0.083),
    # tilted out only slightly. The old y=0.032 put them outside the head entirely.
    # seated 20 mm into the crown, tilt kept small: at 0.088/0.18 rad the render still read the
    # ears as hovering, because rotating a box about its own centre walks its bottom corner out
    # from under it even when the un-rotated numbers overlap.
    for s, tag in ((-1, 'l'), (1, 'r')):
        add_cube(f'RAT_ear{tag}', (0.090, s * 0.022, 0.078), (0.028, 0.010, 0.032),
                 rat_skin, [], rot=(s * 0.10, 0, 0))
    # legs: four short boxes, each reaching 6 mm up into the body's underside
    for i, (x, s) in enumerate(((0.048, -1), (0.048, 1), (-0.052, -1), (-0.052, 1))):
        add_cube(f'RAT_leg{i}', (x, s * 0.028, 0.013), (0.024, 0.018, 0.026), rat_fur_light, [])
    # tail: a chain of small boxes trailing off -X, tapering. Boxes, not a curve.
    for i in range(6):
        x = -0.080 - i * 0.026
        z = 0.040 - i * 0.004
        w = 0.012 - i * 0.0014
        add_cube(f'RAT_tail{i}', (x, 0.004 * i, z), (0.030, w, w), rat_skin, [])
    # AUDIT BEFORE THE JOIN. join_export collapses every RAT_ part into one mesh named 'Rat', so
    # an audit that runs afterwards has nothing to check and would pass by finding no parts.
    audit_rat()
    return join_export('RAT_', 'Rat', OUT_PROPS)


def audit_rat():
    """Assert every rat part OVERLAPS the one it is attached to.

    This exists because the eyeball pass was not good enough: two renders in a row showed ears
    that looked attached in the numbers and floating in the image. A bounding-box overlap check
    runs on every build, so a future edit cannot quietly detach a part again.
    """
    objs = {o.name: o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith('RAT_')}

    def box(o):
        vs = [o.matrix_world @ v.co for v in o.data.vertices]
        return [(min(v[i] for v in vs), max(v[i] for v in vs)) for i in range(3)]

    def overlap(a, b):
        return all(min(a[i][1], b[i][1]) - max(a[i][0], b[i][0]) > 0.001 for i in range(3))

    bx = {k: box(o) for k, o in objs.items()}
    # (part, must-overlap-with) — the attachment graph, not a guess
    links = [
        ('RAT_head', 'RAT_body'), ('RAT_shoulder', 'RAT_body'),
        ('RAT_snout', 'RAT_head'), ('RAT_nose', 'RAT_snout'),
        ('RAT_earl', 'RAT_head'), ('RAT_earr', 'RAT_head'),
        ('RAT_leg0', 'RAT_body'), ('RAT_leg1', 'RAT_body'),
        ('RAT_leg2', 'RAT_body'), ('RAT_leg3', 'RAT_body'),
    ]
    bad = [f'{a}!~{b}' for a, b in links if a in bx and b in bx and not overlap(bx[a], bx[b])]
    # the tail chain must be contiguous, link to link
    tail = sorted((k for k in bx if k.startswith('RAT_tail')),
                  key=lambda k: -bx[k][0][0])
    for a, b in zip(tail, tail[1:]):
        if not overlap(bx[a], bx[b]):
            bad.append(f'{a}!~{b}')
    if tail and not overlap(bx[tail[0]], bx['RAT_body']):
        bad.append(f'{tail[0]}!~RAT_body')
    if bad:
        raise RuntimeError('rat parts detached: ' + ', '.join(bad))
    print('rat audit: every part overlaps its neighbour')


build_palette()
build_gaylord()
build_rat()
print('T68 builders done')