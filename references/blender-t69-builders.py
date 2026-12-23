"""
blender-t69-builders.py — photo-station and cleaning-bench props for Jared Simulator (T69).

Origin: T69 clean bench + photo station minigames. Same conventions as blender-t68-builders.py
and blender-asset-builders.py, and the same failure modes they document.

Run headless from the repo root:
    /Applications/Blender.app/Contents/MacOS/Blender --background --python references/blender-t69-builders.py
or paste the body into the mcp-for-blender `execute_code` handler.

Conventions (inherited, keep them or the game breaks):
  - Units = meters. Origin at the BASE of the prop, so it drops onto its surface at y=0.
  - One joined mesh per prop, transform_apply(rotation, scale) after join, before origin_set.
  - Materials are named Principled BSDFs; make_mat is idempotent across builders.

⚠ BOXES ONLY, plus cylinders. Cones are banned project-wide. The camera has no tapered lens
  hood and the tripod has no conical feet — every part is a cube or a cylinder.

⚠ camera-tripod faces +X, the same rule the rat follows: the lens points down +X and the
  renderer spins the prop to taste. A builder that ships it facing -X reads as a camera pointed
  away from the backdrop, which a screenshot from behind does not always catch.

⚠ bench-kit is built to sit ON the bench top, not on the floor. Its origin is at the base of
  the tallest thing standing on the bench, so the renderer places it at the bench's top
  surface height and nothing sinks into the wood.
"""
import bpy, math, os
from mathutils import Quaternion, Vector

OUT_PROPS = '/Users/michaelmay/Projects/jared-simulator/prototype/src/assets/models/props'


def make_mat(name, color, metallic, roughness):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    return mat


# Gun-shop palette: worn steel, black oxide, and the two plastics that read as "solvent" and
# "paper towels" without a texture. Kept away from the olive wood so the props do not disappear
# into the paneling behind them.
steel = make_mat('PropSteel', (0.42, 0.44, 0.46), 0.75, 0.45)
dark_steel = make_mat('PropDarkSteel', (0.17, 0.18, 0.19), 0.70, 0.50)
black_oxide = make_mat('PropBlackOxide', (0.09, 0.09, 0.10), 0.55, 0.42)
chrome = make_mat('PropChrome', (0.68, 0.70, 0.72), 0.90, 0.22)
brass = make_mat('PropBrass', (0.62, 0.48, 0.20), 0.85, 0.35)
lens_glass = make_mat('PropLensGlass', (0.06, 0.09, 0.13), 0.30, 0.12)
plastic_white = make_mat('PropPlasticWhite', (0.74, 0.73, 0.70), 0.0, 0.55)
plastic_red = make_mat('PropPlasticRed', (0.52, 0.13, 0.11), 0.0, 0.50)
plastic_dark = make_mat('PropPlasticDark', (0.14, 0.15, 0.16), 0.0, 0.60)
cloth_grey = make_mat('PropClothGrey', (0.30, 0.29, 0.27), 0.0, 0.92)
cloth_white = make_mat('PropClothWhite', (0.80, 0.79, 0.75), 0.0, 0.95)


def plywood_like():
    """The brush handle uses the SAME olive wood as the T52 paneling, not a fresh orange: a
    prop that matches the room's wood reads as belonging to it."""
    return make_mat('Plywood', (0.41, 0.33, 0.16), 0.0, 0.75)


def purge(prefixes):
    for obj in list(bpy.data.objects):
        if obj.type == 'MESH' and any(obj.name.startswith(p) for p in prefixes):
            bpy.data.objects.remove(obj, do_unlink=True)


def add_cube(name, loc, dims, mat, parts, rot=None, quat=None):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = (dims[0] / 2, dims[1] / 2, dims[2] / 2)
    if quat is not None:
        o.rotation_mode = 'QUATERNION'
        o.rotation_quaternion = quat
    elif rot:
        o.rotation_euler = rot
    o.data.materials.append(mat)
    parts.append(o)
    return o


def add_cyl(name, loc, radius, depth, mat, parts, rot=(0, 0, 0), vertices=12):
    bpy.ops.mesh.primitive_cylinder_add(
        location=loc, radius=radius, depth=depth, rotation=rot, vertices=vertices)
    o = bpy.context.active_object
    o.name = name
    o.data.materials.append(mat)
    parts.append(o)
    return o


def quat_tilt(axis_dir, angle):
    """Rotate about the horizontal axis perpendicular to `axis_dir`, by `angle` radians.

    Used for the tripod legs, which lean along their own bearing. Euler angles cannot express
    "tilt about an axis that is itself rotated", and guessing an XYZ order is how a splayed
    tripod comes out with two legs in the floor.

    ⚠ The SIGN IS NEGATIVE for a leg that should converge at the TOP. Right-hand rule about
      perp = (-sin θ, cos θ, 0) takes +Z toward +d, i.e. leaning the top FURTHER OUT — which
      builds an upside-down tripod: vertex on the floor, opening at the head. It renders as a
      plausible-looking A-frame either way, so it does not read as broken at a glance; it took
      a top-down view to see that the feet were the narrow end.
    """
    d = Vector((math.cos(axis_dir), math.sin(axis_dir), 0.0))
    perp = Vector((-d.y, d.x, 0.0))
    return Quaternion(perp, -angle)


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
    # Origin at the BASE centre: the prop lands on its surface with no fudge factor.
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


def build_camera_tripod():
    """A boxy field camera on a splayed tripod, lens pointing +X.

    The photo room was a table with a white card standing on it, which reads as "filing", not
    "photography". The camera is the one prop that says what the room is for, and it is also
    what the minigame's viewfinder is pretending to be.
    """
    purge(['ct_'])
    parts = []

    L = 1.15          # leg length
    TILT = math.radians(16)
    HEAD_Z = L * math.cos(TILT)

    # Every horizontal position on a leg is derived from its HEIGHT, from one formula. The leg
    # is a straight line from the floor (wide) to the head (narrow), so radius(z) falls linearly
    # to zero. Typing each end separately is how the feet and the braces drifted off the legs.
    def leg_radius(z):
        return (HEAD_Z - z) * math.tan(TILT)

    # Centre sits at half the leg's horizontal throw so the tops meet on the head and the feet
    # land on the floor.
    rc = leg_radius(HEAD_Z / 2)
    zc = HEAD_Z / 2

    for i in range(3):
        th = math.radians(90 + i * 120)
        add_cube(f'ct_leg{i}',
                 (rc * math.cos(th), rc * math.sin(th), zc),
                 (0.070, 0.070, L), dark_steel, parts,
                 quat=quat_tilt(th, TILT))
        # Rubber foot at the leg's actual bottom end, so the leg does not finish in a knife edge.
        fr = leg_radius(0.02)
        add_cube(f'ct_foot{i}',
                 (fr * math.cos(th), fr * math.sin(th), 0.02),
                 (0.075, 0.075, 0.04), plastic_dark, parts)
        # Spreader brace from the hub out to the leg, length derived from where the leg really is
        # at this height: a brace that stops short reads as a spike poking out of the middle.
        bz = 0.32
        leg_r = leg_radius(bz)
        add_cube(f'ct_brace{i}',
                 ((leg_r / 2) * math.cos(th), (leg_r / 2) * math.sin(th), bz),
                 (leg_r + 0.02, 0.028, 0.028), steel, parts, rot=(0, 0, th))

    # Hub the braces meet. NO central column: the legs already converge on the head, and a post
    # running down the middle of a splayed tripod reads as a fourth leg in every render.
    add_cube('ct_hub', (0, 0, 0.32), (0.11, 0.11, 0.08), steel, parts)
    head_z = HEAD_Z
    add_cube('ct_head', (0, 0, head_z + 0.045), (0.19, 0.19, 0.09), chrome, parts)

    # Pan handle, angled down and back. It is the part a player recognises from every camera
    # they have ever seen, and it is the only curved-ish gesture in an otherwise boxy prop.
    add_cube('ct_handle', (-0.23, 0.07, head_z - 0.03), (0.40, 0.032, 0.032), steel,
             parts, rot=(0, math.radians(-16), math.radians(20)))

    body_z = head_z + 0.09 + 0.10
    add_cube('ct_body', (0, 0, body_z), (0.22, 0.26, 0.20), black_oxide, parts)
    # Film back on the -X side: the lens is +X, so the back is where the photographer stands.
    add_cube('ct_back', (-0.135, 0, body_z), (0.05, 0.22, 0.18), dark_steel, parts)
    # Ground-glass frame, a lighter panel so the back does not read as one flat black mass.
    add_cube('ct_glass', (-0.165, 0, body_z), (0.012, 0.17, 0.13), plastic_white, parts)
    # Viewfinder hood on top, open toward the back.
    add_cube('ct_finder', (-0.03, 0, body_z + 0.13), (0.11, 0.13, 0.06), black_oxide, parts)

    # Lens: three cylinders of increasing radius, which is a hood without a cone.
    add_cyl('ct_lens1', (0.17, 0, body_z), 0.058, 0.14, dark_steel, parts,
            rot=(0, math.pi / 2, 0))
    add_cyl('ct_lens2', (0.255, 0, body_z), 0.070, 0.05, black_oxide, parts,
            rot=(0, math.pi / 2, 0))
    add_cyl('ct_lens3', (0.283, 0, body_z), 0.052, 0.008, lens_glass, parts,
            rot=(0, math.pi / 2, 0))
    # Focus knob and shutter release: the two controls a hand would actually be on.
    add_cyl('ct_knob', (0.10, 0.145, body_z), 0.028, 0.03, brass, parts,
            rot=(math.pi / 2, 0, 0), vertices=10)
    add_cyl('ct_shutter', (0.06, -0.09, body_z + 0.105), 0.018, 0.03, brass, parts,
            vertices=8)

    return join_export('ct_', 'CameraTripod', OUT_PROPS)


def build_bench_kit():
    """Solvent can, spray bottle, towel roll, rag and a parts tray, laid out for the bench top.

    The clean bench was a grey box with nothing on it while the game told the player which
    SUPPLIES they had. Naming three tiers ("PAPER TOWELS + WATER", "BRAKE CLEANER + RAGS",
    "SOLVENTS + PATCHES") and then showing an empty table is the gap this closes — the props
    are the pictures of the words on the prompt.
    """
    purge(['bk_'])
    parts = []

    # Parts tray, left end: a floor and four walls, so it reads as a container and not a slab.
    tx = -0.24
    add_cube('bk_tray', (tx, 0, 0.010), (0.30, 0.22, 0.020), plastic_dark, parts)
    for dx, dy, w, d in ((-0.14, 0, 0.02, 0.22), (0.14, 0, 0.02, 0.22),
                         (0, -0.10, 0.30, 0.02), (0, 0.10, 0.30, 0.02)):
        add_cube(f'bk_trayw{dx}{dy}', (tx + dx, dy, 0.035), (w, d, 0.050), plastic_dark, parts)
    # Patches: three small discs sitting in the tray.
    for i, (px, py) in enumerate(((-0.06, -0.03), (0.02, 0.04), (0.07, -0.05))):
        add_cyl(f'bk_patch{i}', (tx + px, py, 0.026), 0.022, 0.008, cloth_grey, parts,
                vertices=10)

    # Solvent can, centre: a cylinder with a band and a spout. The red band is the only colour
    # in the kit and it is what makes the can read as a chemical rather than a cup.
    add_cyl('bk_can', (0.05, 0.06, 0.10), 0.065, 0.20, steel, parts, vertices=14)
    add_cyl('bk_canband', (0.05, 0.06, 0.10), 0.067, 0.055, plastic_red, parts, vertices=14)
    add_cyl('bk_caps', (0.05, 0.06, 0.215), 0.028, 0.035, plastic_red, parts, vertices=10)
    add_cyl('bk_spout', (0.05, 0.06, 0.245), 0.010, 0.035, chrome, parts, vertices=8)
    # Carry handle: a bar over the top, not a loop (a loop needs a torus).
    add_cube('bk_canhandle', (0.05, 0.06, 0.235), (0.018, 0.09, 0.014), dark_steel, parts)

    # Spray bottle, right: body, neck, trigger and nozzle.
    sx, sy = 0.26, -0.06
    add_cube('bk_spray', (sx, sy, 0.085), (0.062, 0.062, 0.170), plastic_white, parts)
    add_cube('bk_spraylbl', (sx, sy, 0.085), (0.064, 0.030, 0.070), plastic_red, parts)
    add_cyl('bk_neck', (sx, sy, 0.190), 0.018, 0.045, plastic_dark, parts, vertices=10)
    add_cube('bk_trigger', (sx + 0.030, sy, 0.198), (0.050, 0.018, 0.022), plastic_dark, parts)
    add_cyl('bk_nozzle', (sx + 0.048, sy, 0.205), 0.007, 0.028, plastic_dark, parts,
            rot=(0, math.pi / 2, 0), vertices=8)

    # Towel roll, lying on its side: axis rotated onto Y so it rests rather than stands.
    add_cyl('bk_roll', (-0.02, -0.09, 0.055), 0.055, 0.13, cloth_white, parts,
            rot=(math.pi / 2, 0, 0), vertices=14)
    add_cyl('bk_rollcore', (-0.02, -0.09, 0.055), 0.017, 0.135, cloth_grey, parts,
            rot=(math.pi / 2, 0, 0), vertices=8)

    # Rag, thrown rather than folded: a flat block given a small yaw so it is not axis-aligned
    # with the bench edge. Placed CLEAR of the can — at x 0.13 it sat inside the can's footprint
    # and read as a base plate under it rather than a rag beside it.
    add_cube('bk_rag', (0.20, 0.11, 0.012), (0.17, 0.12, 0.022), cloth_grey, parts,
             rot=(0, 0, math.radians(24)))

    return join_export('bk_', 'BenchKit', OUT_PROPS)


if __name__ == '__main__' or not bpy.app.background:
    pass

def build_peg_wrench():
    """An open-end spanner, hanging. Origin at the base, per convention.

    The pegboards were three boards with 180 holes and nothing on them, which reads as
    "storage planned" rather than "somebody works here".
    """
    purge(['pw_'])
    parts = []
    add_cube('pw_handle', (0, 0, 0.12), (0.032, 0.018, 0.20), steel, parts)
    # Jaw base, then two prongs with a gap: an open-end wrench is a C, and a C built from
    # boxes is three cubes, not a torus.
    add_cube('pw_jawbase', (0, 0, 0.205), (0.086, 0.018, 0.030), steel, parts)
    for sx in (-0.030, 0.030):
        add_cube(f'pw_prong{sx}', (sx, 0, 0.245), (0.026, 0.018, 0.055), steel, parts)
    # Box end at the other tip: a short cylinder lying on its side.
    add_cyl('pw_box', (0, 0, 0.030), 0.032, 0.018, dark_steel, parts,
            rot=(math.pi / 2, 0, 0), vertices=10)
    return join_export('pw_', 'PegWrench', OUT_PROPS)


def build_peg_brush():
    """A solvent brush: wood handle, ferrule, dark bristles."""
    purge(['pb_'])
    parts = []
    add_cube('pb_handle', (0, 0, 0.10), (0.026, 0.022, 0.17), plywood_like(), parts)
    add_cube('pb_ferrule', (0, 0, 0.196), (0.040, 0.026, 0.022), chrome, parts)
    add_cube('pb_bristle', (0, 0, 0.234), (0.046, 0.030, 0.055), cloth_grey, parts)
    return join_export('pb_', 'PegBrush', OUT_PROPS)


def build_peg_rule():
    """A steel straightedge. The tallest and highest-contrast thing on the list, and at
    warehouse distance the only one of the three that reads at all — so it goes on every
    board and the other two are the seasoning."""
    purge(['pr_'])
    parts = []
    # 0.36, not 0.52: the boards are 1.0 m and a tool that overhangs them reads as a mistake
    # rather than as a long tool. A gun-smith's straightedge is a short one anyway.
    add_cube('pr_bar', (0, 0, 0.18), (0.040, 0.008, 0.36), chrome, parts)
    # End tabs, so it is not a bare stick and does not read as a pipe.
    for sz in (0.012, 0.348):
        add_cube(f'pr_tab{sz}', (0, 0, sz), (0.052, 0.010, 0.024), steel, parts)
    return join_export('pr_', 'PegRule', OUT_PROPS)


def build_camera_body():
    """A cheap boxy instant camera — the LEVEL 1 camera, and deliberately the least capable
    thing in the room.

    Why this is a separate prop from `build_camera_tripod` and not a variant of it: the tripod
    prop has a full field camera joined onto its head, so shipping it as the room's only camera
    meant LEVEL 1 opened on a large-format field camera on a 1.5 m tripod. The player's first
    photo station was supposed to be a polaroid with three sheets of film and no autofocus, and
    the room was advertising the opposite. The tripod prop is now gated to tier 3 (where the
    card says TRIPOD) and this is what sits on the shelf below it.

    ⚠ It is intentionally crude: one lens cylinder, a flash bar, a viewfinder block, a shutter
      button. Seven parts against the tripod camera's fourteen. "Very basic" is the brief, and
      the difference has to be visible from across the room or the tier-3 upgrade has nothing to
      upgrade FROM.

    Faces +X (the lens), origin at the base, same rule as every other prop here.
    """
    purge(['cb_'])
    parts = []

    BW, BD, BH = 0.20, 0.105, 0.15          # width (Y), depth (X), height (Z)
    zc = BH / 2                              # body sits ON z=0, so its centre is half its height
    add_cube('cb_body', (0, 0, zc), (BD, BW, BH), plastic_white, parts)
    # A dark front plate rather than one flat white mass — the two-tone is most of what makes it
    # read as a camera and not as a white brick.
    add_cube('cb_face', (BD / 2 + 0.004, 0, zc), (0.012, BW * 0.86, BH * 0.80), plastic_dark, parts)

    # Lens: barrel + glass, cylinders only. Sits low on the face, under the flash.
    add_cyl('cb_lens', (BD / 2 + 0.030, 0, zc - 0.012), 0.040, 0.048, plastic_dark, parts,
            rot=(0, math.pi / 2, 0), vertices=12)
    add_cyl('cb_glass', (BD / 2 + 0.056, 0, zc - 0.012), 0.028, 0.006, lens_glass, parts,
            rot=(0, math.pi / 2, 0), vertices=12)

    # Flash bar across the top of the face. The widest single shape on the prop, and the one a
    # player recognises from an instant camera.
    add_cube('cb_flash', (BD / 2 + 0.008, 0, zc + BH * 0.36), (0.020, BW * 0.70, 0.030),
             plastic_white, parts)
    # Viewfinder block on top, offset toward the back (-X) so it is not centred over the lens.
    add_cube('cb_finder', (-BD * 0.18, 0, zc + BH / 2 + 0.014), (0.046, 0.052, 0.028),
             plastic_dark, parts)
    # Shutter release, next to the finder, on the side a thumb reaches.
    add_cyl('cb_shutter', (BD * 0.10, BW * 0.30, zc + BH / 2 + 0.008), 0.013, 0.016,
            plastic_red, parts, vertices=8)
    # Film eject slot on the face, below the lens: a polaroid has nowhere else for the print.
    add_cube('cb_slot', (BD / 2 + 0.006, 0, zc - BH * 0.34), (0.010, BW * 0.52, 0.014),
             plastic_dark, parts)

    return join_export('cb_', 'CameraBody', OUT_PROPS)


build_camera_tripod()
build_camera_body()
build_bench_kit()
build_peg_wrench()
build_peg_brush()
build_peg_rule()
print('T69 props done')