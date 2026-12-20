"""
blender-gun-model-pass.py — the gun + holster model pass (tickets T29-T37, T42-T44), 2026-12-19.

Origin: Jared Simulator prototype asset work. Built in a live Blender 5.3 session over the
mcp-for-blender socket (127.0.0.1:9876), every geometry change verified with an offscreen
check render, exports verified by `ng build` copying them into dist/browser/models/.
Extends `blender-asset-builders.py` (the three original placeholders + cot) with the same
conventions and a check-render harness that file did not have.

Dependencies: Blender 5.x `bpy` only. Run headlessly:
    blender --background --python references/blender-gun-model-pass.py
or paste/`exec()` the body in a live session. `build_*()` each purge their own object
prefix, export one joined GLB, and return the object; the CHECKS block at the bottom
renders verification images. Comment out what you don't want rebuilt — the file is
idempotent but not cheap.

Conventions (same as blender-asset-builders.py, plus two):
  - Units = meters, +X = muzzle direction, one joined mesh per gun.
  - Origin at the grip/base point via cursor + ORIGIN_CURSOR — EXCEPT the holster, whose
    origin is the shell centre because the renderer anchors it at hip height in mid-air.
  - Materials are named Principled BSDFs, shared via the MAT dict (idempotent by name).
  - Rotation sign rule (this bit us): Ry(theta) maps (x,0,z) -> (x cos+z sin, 0, -x sin+z
    cos). On a box long along X, theta>0 drops the FRONT and raises the BUTT; on a box long
    along Z (a grip), theta>0 puts the top FORWARD. Grips want +theta. Stocks wanted the
    opposite and every butt floated upward until they became axis-aligned boxes positioned
    lower — which is also easier to reason about. Same trap for the FG 42's side magazine.
  - Keep black polymers off pure black (0.085-0.09, not 0.045): a 0.04 base color reads as
    a silhouette hole both in check renders and under the warehouse's dim lighting.

Gotchas (each one cost real time on 2026-12-19):
  - A check render MUST isolate its subject. `bpy.ops.render.render` shoots the WHOLE
    scene, so without hiding the other objects every gun built so far renders stacked at
    the origin and the screenshot shows a different gun's grip on this one. render_check()
    hides everything else and restores it.
  - Check renders must be ORTHOGRAPHIC. A perspective camera at 2.3 m with a 40 mm lens
    projects the top edge of a 1.2 m box as a sloped line, so an axis-aligned stock reads
    as if it were rotated upward — I "fixed" geometry that was never wrong.
  - A cylinder along X has the SAME rectangular side silhouette as a box, so a plain drum
    is invisible in profile. The Python's flutes only read once they sit proud of the drum
    surface (radius 0.0215 on a 0.021 drum); buried at 0.019 they showed nothing.
  - Screenshot/render over the socket can time out on the first attempt; retry.
  - Purge prefixes are per-builder, so assets accumulate in one scene — that is fine for a
    build session and is exactly why render_check has to isolate.
"""

"""
gun_lib.py — scratch build harness for the Jared Simulator gun-model pass (T29-T36).
Loaded into the live Blender session; verified builders get appended to
references/blender-asset-builders.py afterwards. Conventions copied from there:
meters, +X = muzzle, one joined mesh per gun, origin at grip/base via cursor.
"""
import bpy, math, os

# ⚠ EDIT BOTH TO YOUR CHECKOUT. Absolute on purpose — this file is re-run with
# `blender --background --python references/blender-gun-model-pass.py` from an arbitrary cwd,
# and writing the nine GLBs somewhere else is SILENT: they are tiny and `ng build` still passes.
ROOT = '/Users/michaelmay/Projects/jared-simulator'
OUT = os.path.join(ROOT, 'prototype/src/assets/models/guns')
PROPS_OUT = os.path.join(ROOT, 'prototype/src/assets/models/props')
for _d in (OUT, PROPS_OUT):
    assert os.path.isdir(_d), 'asset dir missing — edit ROOT above: %s' % _d
SHOTS = '/tmp/jared-gun-checks'   # scratch dir for check renders — not a repo path

# ---- materials (shared, idempotent) ----
def make_mat(name, color, metallic, roughness):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    # Workbench's MATERIAL shading reads the material's *viewport* color, not the
    # Principled base color — set both or every check render comes out flat grey.
    mat.diffuse_color = (*color, 1.0)
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    return mat

MAT = {
    'polymer':   make_mat('Gun_Polymer',   (0.085, 0.086, 0.092), 0.15, 0.60),
    'gunmetal':  make_mat('Gun_Metal',     (0.18, 0.19, 0.21),    0.90, 0.35),
    'blued':     make_mat('Gun_Blued',     (0.09, 0.10, 0.12),    0.95, 0.25),
    'stainless': make_mat('Gun_Stainless', (0.62, 0.64, 0.67),    1.00, 0.22),
    'grip':      make_mat('Gun_Grip',      (0.055, 0.055, 0.058), 0.00, 0.85),
    'brass':     make_mat('Gun_Brass',     (0.71, 0.51, 0.17),    1.00, 0.30),
    'wood':      make_mat('Gun_Wood',      (0.34, 0.17, 0.075),   0.00, 0.55),
    'darkwood':  make_mat('Gun_WoodDark',  (0.24, 0.11, 0.05),    0.00, 0.60),
    # Python grips are a warm reddish mahogany, clearly redder than the Mosin/FG walnut.
    # 'wood' rendered as a flat tan against the steel and the gun read as a toy.
    'mahogany':  make_mat('Gun_Mahogany',  (0.42, 0.15, 0.055),   0.00, 0.50),
    # Makarov grip panels are a maroon moulded plastic, not walnut.
    'gripred':   make_mat('Gun_GripRed',   (0.26, 0.085, 0.070),  0.00, 0.70),
    # P90/PS90 top magazine. The real one is translucent and shows its rounds; against 0.085
    # polymer a dark mag vanishes and the P90 loses the only feature that identifies it.
    'magbody':   make_mat('Gun_MagBody',   (0.58, 0.56, 0.49),    0.00, 0.40),
    # Flat Dark Earth. Every other polymer in the set is 0.085-0.098, so a whole gun in it
    # reads as one dark shape at 2 m; FDE is the one hue that separates at a glance. Values
    # are LINEAR — (0.28, 0.245, 0.155) is sRGB ~#8C876D, an olive-tan, not a brown. Going
    # warmer/satter (0.32, 0.20, 0.11) reads as chocolate, not FDE.
    'fde':       make_mat('Gun_FDE',       (0.28, 0.245, 0.155),  0.00, 0.62),
    'arbk':      make_mat('Gun_ARBlack',   (0.090, 0.090, 0.098), 0.35, 0.50),
    'odgreen':   make_mat('Gun_ODGreen',   (0.16, 0.19, 0.13),    0.25, 0.60),
    'optic':     make_mat('Gun_Optic',     (0.03, 0.03, 0.035),   0.40, 0.45),
    'leather':   make_mat('Prop_Leather',  (0.26, 0.14, 0.075),  0.00, 0.72),
    'webbing':   make_mat('Prop_Webbing',  (0.10, 0.11, 0.10),   0.00, 0.90),
    'lens':      make_mat('Gun_Lens',      (0.05, 0.12, 0.16),    0.60, 0.15),
}

def purge(prefixes):
    for obj in list(bpy.data.objects):
        if obj.type == 'MESH' and any(obj.name.startswith(p) for p in prefixes):
            bpy.data.objects.remove(obj, do_unlink=True)

# ---- primitives ----
def add_cube(name, loc, dims, mat, rot=(0, 0, 0), parts=None):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = (dims[0] / 2, dims[1] / 2, dims[2] / 2)
    o.rotation_euler = rot
    o.data.materials.append(mat)
    if parts is not None: parts.append(o)
    return o

def add_cyl(name, loc, radius, depth, mat, parts=None, rot=(0, math.radians(90), 0), segs=14):
    bpy.ops.mesh.primitive_cylinder_add(location=loc, radius=radius, depth=depth,
                                        rotation=rot, vertices=segs)
    o = bpy.context.active_object
    o.name = name
    o.data.materials.append(mat)
    if parts is not None: parts.append(o)
    return o

# (an `add_cone` frustum helper lived here for three passes of the holster. It is gone:
#  the last one asked for the holster "flatter and more squared", so every cone in the file
#  was replaced with boxes and the helper lost its only caller. Leaving it defined invited
#  the next person to reach for a frustum and put the roundness back.)

def add_torus(name, loc, major, minor=0.0035, mat=None, parts=None,
              rot=(math.radians(90), 0, 0), sq=0.75, squash_y=1.0):
    bpy.ops.mesh.primitive_torus_add(location=loc, major_radius=major, minor_radius=minor,
                                     rotation=rot, major_segments=18, minor_segments=6)
    o = bpy.context.active_object
    o.name = name
    o.scale = (1.0, squash_y, sq)
    if mat is not None: o.data.materials.append(mat)
    if parts is not None: parts.append(o)
    return o

def check_floating(obj, name):
    """Warn about parts that touch nothing — the 'detached buffer tube' bug class.

    Overlapping-but-unmerged primitives stay separate topological islands after a join, so
    island COUNT says nothing. What does say something: an island whose bounding box
    overlaps no other island's is floating in empty space, whatever its vertex count.
    Bbox overlap is deliberately generous, so this reports few false alarms and misses
    parts that merely nest inside a neighbour's box — a net, not a proof.
    """
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    mw = obj.matrix_world
    bm.verts.ensure_lookup_table()
    seen, islands = set(), []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, comp = [v], []
        seen.add(v.index)
        while stack:
            cur = stack.pop()
            comp.append(mw @ cur.co)
            for e in cur.link_edges:
                other = e.other_vert(cur)
                if other.index not in seen:
                    seen.add(other.index)
                    stack.append(other)
        islands.append(comp)
    bm.free()
    boxes = [([min(c[i] for c in g) for i in range(3)],
              [max(c[i] for c in g) for i in range(3)], len(g)) for g in islands]
    loose = []
    for i, (lo, hi, n) in enumerate(boxes):
        if not any(i != j and all(lo[k] <= hi2[k] and lo2[k] <= hi[k] for k in range(3))
                   for j, (lo2, hi2, _) in enumerate(boxes)):
            loose.append((n, lo, hi))
    if loose:
        print('  !! %s: %d of %d islands touch nothing:' % (name, len(loose), len(boxes)))
        for n, lo, hi in loose:
            print('     %d verts  from %s  to %s' % (
                n, tuple(round(c, 3) for c in lo), tuple(round(c, 3) for c in hi)))
    return loose


def join_export(prefix, name, cursor_loc, out_dir=OUT, fname=None):
    os.makedirs(out_dir, exist_ok=True)
    parts = [o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith(prefix)]
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = bpy.context.active_object
    obj.name = name; obj.data.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    bpy.context.scene.cursor.location = cursor_loc
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    path = os.path.join(out_dir, (fname or name.lower()) + '.glb')
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True); bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB')
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    print('EXPORTED %s  %d KB  dims %s  tris %d' % (
        path, os.path.getsize(path) // 1024,
        tuple(round(d, 3) for d in obj.dimensions), tris))
    check_floating(obj, name)
    return obj

# ---- verification render ----
# HANDEDNESS — with +X the muzzle and +Z up, the gun's RIGHT side is -Y and its LEFT is
# +Y. Derivation: right = forward x up, so X x Z = -Y. (Blender's front view sits the
# camera at -Y with +X on the screen-right, which is the same as standing south of a rifle
# whose muzzle points east: you are looking at its right side.)
#
# Two builders had this inverted, and the check renders could not catch it because the view
# LABELS were inverted with them — the Mosin's bolt went on the left and the shot labelled
# 'right' was the left side, so the image looked correct and the gun was a mirror image.
# Hence both sides by default below: a mirrored gun must never be able to hide.
def render_check(obj, name, views=None, w=560, h=360):
    if views is None:
        views = (('left', (0, 1, 0.08)),    # +Y: the gun's LEFT side
                 ('right', (0, -1, 0.08)),  # -Y: the gun's RIGHT side
                 ('three', (0.75, -0.75, 0.4)),
                 # Rear three-quarter. Buffer tubes, braces and stocks all live at the rear
                 # and neither side view nor the front 'three' shows whether one is ATTACHED.
                 ('rear', (-0.8, -0.55, 0.25)))
    import mathutils
    os.makedirs(SHOTS, exist_ok=True)
    bb = [obj.matrix_world @ mathutils.Vector(c) for c in obj.bound_box]
    center = sum(bb, mathutils.Vector()) / 8
    spans = [max(c[i] for c in bb) - min(c[i] for c in bb) for i in range(3)]
    # ORTHO scale covers the WIDER frame axis only, so a pistol (taller than the frame
    # ratio allows) was cropped at the muzzle and the mag floor and the review read the
    # crop as a modelling fault. Fit both axes against the render's own aspect.
    span = max(max(spans) * 1.15, spans[2] * 1.15 * w / h)
    scene = bpy.context.scene
    cam = bpy.data.objects.get('_checkcam')
    if cam is None:
        cd = bpy.data.cameras.new('_checkcam')
        cam = bpy.data.objects.new('_checkcam', cd)
        scene.collection.objects.link(cam)
    # ORTHO, not perspective: at 2.3 m with a 40 mm lens the top edge of a 1.2 m box
    # projects as a sloped line, and a long stock reads as if it were rotated upward.
    # Silhouette checks have to be honest or you "fix" geometry that was never wrong.
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = span * 1.15
    cam.data.lens = 40
    # Isolate: render_check frames the target, but bpy.ops.render.render shoots the WHOLE
    # scene — without this, every gun built so far renders stacked at the origin and the
    # check shot shows a different gun's grip on this one.
    hidden = []
    for o in scene.objects:
        if o is not obj and o is not cam and not o.hide_render:
            o.hide_render = True
            hidden.append(o)
    for tag, d in views:
        v = mathutils.Vector(d).normalized()
        cam.location = center + v * span * 2.2
        cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.camera = cam
        scene.render.engine = 'BLENDER_WORKBENCH'
        scene.display.shading.light = 'STUDIO'
        scene.display.shading.color_type = 'MATERIAL'
        scene.display.shading.show_specular_highlight = True
        scene.display.shading.background_type = 'VIEWPORT'
        scene.render.resolution_x, scene.render.resolution_y = w, h
        scene.render.filepath = os.path.join(SHOTS, '%s_%s.png' % (name, tag))
        bpy.ops.render.render(write_still=True)
    for o in hidden:
        o.hide_render = False
    return [os.path.join(SHOTS, '%s_%s.png' % (name, t)) for t, _ in views]

def clear_all():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()


# --- T29 FN Five-seven MRD ---------------------------------------
def build_five_seven():
    purge(['FS_'])
    p = []
    M = MAT
    rake = math.radians(10)
    # slab slide: the widest block, flat top, overhangs the frame at the muzzle
    # FDE over the whole gun: slide, frame, grip and guard. Only the working parts stay dark —
    # serrations, rail notches, mag floor, trigger, barrel, sights, optic — which is how a
    # Cerakote FDE pistol actually photographs and keeps the silhouette legible.
    add_cube('FS_Slide', (0.008, 0, 0.113), (0.196, 0.030, 0.030), M['fde'], parts=p)
    # rear slide serrations (3 shallow proud plates, lo-fi)
    for i in range(3):
        add_cube('FS_Serr%d' % i, (-0.070 + i * 0.010, 0, 0.113), (0.004, 0.032, 0.024), M['grip'], parts=p)
    # polymer frame + stub dust cover
    add_cube('FS_Frame', (0.010, 0, 0.086), (0.140, 0.028, 0.021), M['fde'], parts=p)
    # accessory rail notches under the dust cover
    for i in range(2):
        add_cube('FS_Rail%d' % i, (0.058 + i * 0.016, 0, 0.0735), (0.010, 0.024, 0.006), M['grip'], parts=p)
    # tall chunky grip, raked so the bottom sits behind the top
    add_cube('FS_Grip', (-0.052, 0, 0.052), (0.040, 0.029, 0.095), M['fde'], rot=(0, rake, 0), parts=p)
    add_cube('FS_MagBase', (-0.060, 0, 0.005), (0.050, 0.033, 0.010), M['grip'], rot=(0, rake, 0), parts=p)
    # trigger guard + trigger
    add_torus('FS_TriggerGuard', (-0.006, 0, 0.063), 0.015, 0.003, M['fde'], parts=p, sq=0.9)
    add_cube('FS_Trigger', (-0.008, 0, 0.068), (0.004, 0.005, 0.013), M['grip'], parts=p)
    # barrel just peeking out
    add_cyl('FS_Barrel', (0.108, 0, 0.113), 0.0065, 0.014, M['gunmetal'], parts=p)
    # front blade
    add_cube('FS_FrontSight', (0.096, 0, 0.132), (0.006, 0.006, 0.009), M['grip'], parts=p)
    # MRD: the micro red dot sitting low on the rear of the slide
    add_cube('FS_MRD', (-0.060, 0, 0.133), (0.026, 0.022, 0.015), M['optic'], parts=p)
    add_cube('FS_MRD_Lens', (-0.074, 0, 0.134), (0.003, 0.015, 0.010), M['lens'], parts=p)
    obj = join_export('FS_', 'Fn_Five_Seven', (-0.060, 0, 0.0), fname='fn_five_seven')
    return obj, render_check(obj, 'five_seven')

# --- T30 Colt Python ---------------------------------------------
def build_colt_python():
    purge(['CP_'])
    p = []
    M = MAT
    # Barrel shroud + full-length underlug: the Python's signature. Both are deliberately
    # THIN. The first pass made the shroud 3.0 cm tall, i.e. the same slab height as the
    # frame, and the whole front end read as one fat rectangle — a shotgun, not a revolver.
    # On the real gun the barrel-and-lug stack is about half the height of the drum.
    add_cube('CP_Shroud', (0.115, 0, 0.114), (0.190, 0.024, 0.018), M['stainless'], parts=p)
    add_cube('CP_Underlug', (0.100, 0, 0.099), (0.170, 0.020, 0.014), M['stainless'], parts=p)
    # vent rib along the top
    add_cube('CP_Rib', (0.115, 0, 0.127), (0.190, 0.011, 0.008), M['stainless'], parts=p)
    add_cube('CP_Bead', (0.196, 0, 0.135), (0.005, 0.005, 0.008), M['stainless'], parts=p)
    add_cyl('CP_Bore', (0.211, 0, 0.114), 0.0055, 0.006, M['gunmetal'], parts=p)
    # Fluted cylinder. r 0.0215 on a 0.021 drum keeps the flutes PROUD of the surface —
    # buried at 0.019 they showed nothing (a cylinder along X has the same rectangular
    # side silhouette as a box, so only relief reads). The drum's bottom now hangs ~1 cm
    # below the underlug line, which is the bulge that says "revolver" in profile.
    add_cyl('CP_Cylinder', (0.008, 0, 0.1045), 0.021, 0.044, M['stainless'], parts=p)
    # axial flutes: dark grooves around the drum (see note — a plain cylinder reads flat)
    for i in range(6):
        a = math.radians(i * 60)
        add_cube('CP_Flute%d' % i, (0.008, math.cos(a) * 0.0215, 0.1045 + math.sin(a) * 0.0215),
                 (0.040, 0.006, 0.006), M['gunmetal'], parts=p)
    # frame + top strap
    add_cube('CP_Frame', (0.000, 0, 0.096), (0.058, 0.029, 0.028), M['stainless'], parts=p)
    add_cube('CP_TopStrap', (0.000, 0, 0.126), (0.058, 0.019, 0.010), M['stainless'], parts=p)
    # hammer
    add_cube('CP_Hammer', (-0.032, 0, 0.126), (0.008, 0.008, 0.022), M['gunmetal'],
             rot=(0, math.radians(-30), 0), parts=p)
    # trigger guard + trigger
    add_torus('CP_TriggerGuard', (-0.006, 0, 0.066), 0.021, 0.004, M['stainless'], parts=p, sq=0.9)
    add_cube('CP_Trigger', (-0.008, 0, 0.072), (0.004, 0.006, 0.016), M['gunmetal'], parts=p)
    # Grip. NOT one slab. The first pass was a single 3.8 x 9.4 cm box raked 17 degrees,
    # and it read as a flat PLANK hanging off the frame — the one thing a Python is not.
    # The plow-handle grip is its most distinctive feature: it flares wide at the top under
    # the frame, waists in the middle, then flares again into the butt. Five segments with
    # a progressive rake give that curve for five boxes; thickness varies with it so the
    # waist is visibly narrower than the swell and the butt.
    # Rotation is about Y and POSITIVE, which per the sign rule puts the TOP of a Z-long
    # box forward — the grip rake we want.
    grip = [
        # (x, z, dx, dy, dz, rake deg)
        (-0.030, 0.081, 0.056, 0.033, 0.022, 0),   # top swell, square under the frame
        (-0.040, 0.061, 0.030, 0.029, 0.026, 16),  # upper grip
        (-0.049, 0.039, 0.027, 0.025, 0.026, 23),  # waist — the narrow part
        (-0.057, 0.019, 0.029, 0.027, 0.026, 27),  # lower grip
        (-0.070, 0.006, 0.046, 0.033, 0.020, 6),   # butt, flaring back and down
    ]
    for i, (gx, gz, dx, dy, dz, rake) in enumerate(grip):
        add_cube('CP_Grip%d' % i, (gx, 0, gz), (dx, dy, dz), M['mahogany'],
                 rot=(0, math.radians(rake), 0), parts=p)
    for side in (-1, 1):
        add_cyl('CP_Medallion%s' % side, (-0.030, side * 0.0175, 0.079), 0.007, 0.002,
                M['brass'], parts=p, rot=(math.radians(90), 0, 0))
    obj = join_export('CP_', 'Colt_Python', (-0.055, 0, 0.0), fname='colt_python')
    return obj, render_check(obj, 'colt_python')

# --- T31 CMMG Banshee (short) ------------------------------------
def build_banshee():
    purge(['BS_'])
    p = []
    M = MAT
    # short AR-pattern lower + upper, flat top
    add_cube('BS_Lower', (0.000, 0, 0.100), (0.115, 0.045, 0.050), M['arbk'], parts=p)
    add_cube('BS_Upper', (0.060, 0, 0.133), (0.170, 0.040, 0.038), M['arbk'], parts=p)
    add_cube('BS_Rail', (0.060, 0, 0.156), (0.170, 0.030, 0.008), M['arbk'], parts=p)
    # compact red dot on the rail
    add_cube('BS_Dot', (-0.010, 0, 0.172), (0.034, 0.028, 0.028), M['optic'], parts=p)
    add_cube('BS_Dot_Lens', (0.008, 0, 0.172), (0.003, 0.018, 0.016), M['lens'], parts=p)
    # SHORT handguard with M-LOK slots
    add_cube('BS_Handguard', (0.200, 0, 0.133), (0.120, 0.042, 0.042), M['arbk'], parts=p)
    for i in range(2):
        for side in (-1, 1):
            add_cube('BS_Slot%d_%d' % (i, side), (0.175 + i * 0.050, side * 0.021, 0.133),
                     (0.030, 0.003, 0.010), M['grip'], parts=p)
    # barrel + muzzle device
    add_cyl('BS_Barrel', (0.295, 0, 0.133), 0.010, 0.090, M['gunmetal'], parts=p)
    add_cyl('BS_Muzzle', (0.355, 0, 0.133), 0.015, 0.036, M['gunmetal'], parts=p)
    # straight 9mm magazine hanging below, ahead of the grip
    add_cube('BS_Mag', (0.030, 0, 0.048), (0.038, 0.032, 0.100), M['arbk'],
             rot=(0, math.radians(-6), 0), parts=p)
    # pistol grip, no stock: brace stub at the rear
    add_cube('BS_Grip', (-0.040, 0, 0.055), (0.030, 0.026, 0.078), M['arbk'],
             rot=(0, math.radians(16), 0), parts=p)
    add_torus('BS_TriggerGuard', (-0.008, 0, 0.078), 0.014, 0.003, M['arbk'], parts=p, sq=0.9)
    add_cube('BS_Trigger', (-0.010, 0, 0.082), (0.004, 0.006, 0.014), M['grip'], parts=p)
    # Buffer tube. It threads INTO the lower's rear face, so its front end has to be inside
    # the receiver. First pass centred it at -0.125 with depth 0.110, spanning -0.180..-0.070
    # against a lower whose rear face is -0.0575: a 1.25 cm gap, i.e. a tube floating behind
    # the gun with daylight between them.
    # The tube has to BURY into the lower, not clip its corner. At x -0.150..-0.050 it met
    # the lower's rear face (-0.0575) over 7.5 mm, and at z 0.128 it sat almost entirely
    # ABOVE the lower's top edge (0.125) — a crescent of contact, with open air above the
    # lower between the receiver and the brace. That notch read as a hole in the back.
    # Now: 47 mm of x overlap with the lower, 19 mm of z, and it reaches under the upper.
    add_cyl('BS_Tube', (-0.080, 0, 0.120), 0.014, 0.140, M['arbk'], parts=p)   # -0.150..-0.010
    add_cube('BS_Brace', (-0.152, 0, 0.120), (0.048, 0.030, 0.040), M['arbk'], parts=p)
    # charging handle at the rear
    add_cube('BS_Charging', (-0.040, 0, 0.158), (0.030, 0.044, 0.010), M['arbk'], parts=p)
    obj = join_export('BS_', 'CMMG_Banshee', (-0.045, 0, 0.0), fname='cmmg_banshee')
    return obj, render_check(obj, 'banshee')

# --- T32 Mossberg 500 --------------------------------------------
def build_mossberg500():
    purge(['MB_'])
    p = []
    M = MAT
    # rectangular receiver with the loading port underneath
    add_cube('MB_Receiver', (0.000, 0, 0.100), (0.200, 0.040, 0.055), M['blued'], parts=p)
    add_cube('MB_Port', (0.030, 0, 0.078), (0.070, 0.030, 0.014), M['grip'], parts=p)
    # barrel + perforated heat shield
    # ⚠ The barrel used to span 0.110..0.670 while the receiver ends at 0.100 — a 10 mm
    # void with nothing in it above the mag tube, so the barrel read as detached from the
    # body. An X-interval sweep did NOT catch this (the mag tube bridges 0.100..0.620), and
    # neither did a 3D AABB union-find (the forend bridges further forward). The check that
    # works is asking whether the barrel's REAR FACE meets the receiver's FRONT FACE.
    # Now buried 40 mm into the receiver.
    add_cyl('MB_Barrel', (0.365, 0, 0.118), 0.011, 0.610, M['blued'], parts=p)
    # Ventilated heat shield. Was 26 mm tall at z 0.138 — a slab sitting mostly ABOVE the
    # barrel (top 0.129) with the vent plates perched on top of it at 0.152, so it read as
    # a thick comb-like rail rather than a shroud. The real part is a thin strip hugging
    # the barrel with slots cut along it. Now 13 mm, buried 3.5 mm into the barrel and
    # rising ~9 mm, with the slots proud by only 1 mm so they read as vents in the strip.
    add_cube('MB_Shield', (0.390, 0, 0.132), (0.520, 0.030, 0.013), M['blued'], parts=p)
    for i in range(11):  # denser than the old 7: the reference is a continuous slot row
        add_cube('MB_Hole%d' % i, (0.170 + i * 0.045, 0, 0.138), (0.026, 0.019, 0.003),
                 M['grip'], parts=p)
    # magazine tube + cap + bead — also buried into the receiver, same reason
    add_cyl('MB_MagTube', (0.340, 0, 0.092), 0.009, 0.560, M['gunmetal'], parts=p)
    add_cyl('MB_Cap', (0.628, 0, 0.092), 0.013, 0.030, M['blued'], parts=p)
    # Was at x 0.660 / z 0.152 — 10 mm PAST the heat shield's front edge (0.650), so the
    # bead floated in empty air off the muzzle. Now it sits on the barrel, which spans
    # 0.110..0.670 with its top at 0.129; the bead buries 4 mm into it.
    add_cube('MB_Bead', (0.656, 0, 0.130), (0.006, 0.006, 0.010), M['brass'], parts=p)
    # ribbed pump forend — WOOD furniture (T46 playtest: the synthetic stock and polymer
    # forend made it read as a modern tactical gun, not the field 500 it is meant to be)
    add_cube('MB_Forend', (0.300, 0, 0.086), (0.140, 0.040, 0.048), M['wood'], parts=p)
    for i in range(4):
        add_cube('MB_Ridge%d' % i, (0.250 + i * 0.033, 0, 0.086), (0.010, 0.043, 0.052),
                 M['darkwood'], parts=p)
    # trigger group
    add_torus('MB_TriggerGuard', (-0.060, 0, 0.074), 0.016, 0.0035, M['blued'], parts=p, sq=0.9)
    add_cube('MB_Trigger', (-0.062, 0, 0.080), (0.004, 0.006, 0.014), M['gunmetal'], parts=p)
    # straight-comb WOOD stock, butt dropping away. Runs 30 mm into the receiver: it used
    # to stop exactly at x -0.100 where the receiver begins, so the joint was a touching
    # face rather than an overlap (AGENTS.md: a corner clip is not a joint).
    add_cube('MB_Stock', (-0.225, 0, 0.062), (0.310, 0.036, 0.088), M['wood'], parts=p)
    add_cube('MB_ButtPlate', (-0.388, 0, 0.058), (0.020, 0.038, 0.092), M['grip'], parts=p)
    obj = join_export('MB_', 'Mossberg_500', (-0.060, 0, 0.0), fname='mossberg_500')
    return obj, render_check(obj, 'mossberg500', views=(('left', (0, 1, 0.05)), ('rear', (-0.8, -0.55, 0.2))))

# --- T33 BCM Recce 16 --------------------------------------------
def build_recce16():
    purge(['RC_'])
    p = []
    M = MAT
    # AR lower + flat-top upper, no carry handle
    add_cube('RC_Lower', (0.000, 0, 0.100), (0.160, 0.032, 0.050), M['arbk'], parts=p)
    add_cube('RC_Upper', (0.060, 0, 0.135), (0.240, 0.032, 0.038), M['arbk'], parts=p)
    add_cube('RC_Rail', (0.090, 0, 0.158), (0.300, 0.028, 0.008), M['arbk'], parts=p)
    add_cube('RC_RearSight', (-0.045, 0, 0.170), (0.020, 0.020, 0.018), M['arbk'], parts=p)
    # Slim rail handguard with slot notches. The rear face was at 0.190 and the upper's
    # front face at 0.180 — a 10 mm hole through the middle of the gun, which the top rail
    # (running to 0.240) covered only ABOVE, so it read as a lit slot under the rail line.
    # Rear face now 0.170, burying 10 mm into the upper. Five slots re-spaced to cover the
    # extra length instead of leaving a blank stretch behind the first one.
    add_cube('RC_Handguard', (0.310, 0, 0.135), (0.280, 0.036, 0.040), M['arbk'], parts=p)
    for i in range(5):
        for side in (-1, 1):
            add_cube('RC_Slot%d_%d' % (i, side), (0.200 + i * 0.055, side * 0.018, 0.135),
                     (0.034, 0.003, 0.012), M['grip'], parts=p)
    # 16" barrel, low-profile gas block, muzzle device
    add_cyl('RC_Barrel', (0.480, 0, 0.135), 0.009, 0.130, M['gunmetal'], parts=p)
    add_cube('RC_GasBlock', (0.415, 0, 0.155), (0.030, 0.020, 0.024), M['arbk'], parts=p)
    add_cyl('RC_Muzzle', (0.560, 0, 0.135), 0.012, 0.050, M['gunmetal'], parts=p)
    # curved 5.56 mag + grip + guard
    add_cube('RC_Mag', (0.020, 0, 0.045), (0.050, 0.026, 0.100), M['arbk'],
             rot=(0, math.radians(-10), 0), parts=p)
    add_cube('RC_Grip', (-0.060, 0, 0.050), (0.028, 0.024, 0.072), M['arbk'],
             rot=(0, math.radians(18), 0), parts=p)
    add_torus('RC_TriggerGuard', (-0.020, 0, 0.074), 0.014, 0.003, M['arbk'], parts=p, sq=0.9)
    add_cube('RC_Trigger', (-0.022, 0, 0.078), (0.004, 0.006, 0.014), M['grip'], parts=p)
    # Carbine buffer tube + stock. Same bug as the Banshee and a bigger one: the tube was
    # centred at -0.185 with depth 0.140, spanning -0.255..-0.115, while the lower's rear
    # face is -0.080 — a 3.5 cm gap, so the tube hung detached behind the receiver. The
    # stock overlapped the tube's REAR, which is what made it look attached at a glance.
    # Longened to a real carbine tube (~19 cm) so both ends are buried.
    # Same bug as the Banshee, worse: at x -0.265..-0.075 the tube met the lower's rear face
    # (-0.080) over 5 mm and, at z 0.128 vs the lower's 0.125 top, missed it in z as well.
    # Now 65 mm of x overlap and it reaches under the upper (which starts at -0.060).
    add_cyl('RC_Tube', (-0.140, 0, 0.122), 0.013, 0.250, M['arbk'], parts=p)   # -0.265..-0.015
    # The stock was ONE box 110 x 32 x 56 mm sitting on the tube, which is a brick on a
    # stick: every edge parallel, top and bottom level, no feature that says "shoulder".
    # The two things that make a box read as a carbine stock are a BUTT PAD TALLER THAN
    # THE BODY at the rear and a HEEL that drops below the body line. Three boxes, no
    # rotation needed. The tube stays buried 26 mm inside the body and shows 109 mm of
    # itself between the stock and the lower receiver, which is the collapsible-carbine
    # silhouette that was already right.
    # Sized up again after a second playtest pass called it "still a bit small": the
    # body is now 130 x 56 mm against the receiver's 50 mm lower, so the stock is the
    # tallest thing behind the grip the way a real collapsible is, and the pad is 104 mm.
    # The pad's top (0.156) stays under the rear sight (0.179) so it still does not set
    # the overall height, and its bottom (0.052) stays above the magazine (-0.005).
    add_cube('RC_Stock', (-0.226, 0, 0.114), (0.130, 0.032, 0.056), M['arbk'], parts=p)
    add_cube('RC_StockHeel', (-0.258, 0, 0.090), (0.070, 0.030, 0.040), M['arbk'], parts=p)
    # The pad has to reach the BODY, not just the heel. At -0.306..-0.286 it cleared the
    # body's rear face (-0.279) by 7 mm and was held on only by the heel below, so above
    # the heel line an open slot ran between pad and body — a lit gap through the stock.
    add_cube('RC_ButtPad', (-0.288, 0, 0.104), (0.028, 0.036, 0.104), M['grip'], parts=p)
    obj = join_export('RC_', 'BCM_Recce16', (-0.060, 0, 0.0), fname='bcm_recce16')
    return obj, render_check(obj, 'recce16')

# --- T34 Springfield Hellion -------------------------------------
def build_hellion():
    purge(['HL_'])
    p = []
    M = MAT
    # one boxy slab: no stock, no separate handguard — everything protrudes from the box
    add_cube('HL_Body', (0.010, 0, 0.115), (0.560, 0.062, 0.090), M['polymer'], parts=p)
    # full-length top rail + optic over the rear half
    add_cube('HL_Rail', (0.010, 0, 0.164), (0.560, 0.040, 0.010), M['arbk'], parts=p)
    for i in range(6):
        add_cube('HL_RailSlot%d' % i, (-0.200 + i * 0.070, 0, 0.170), (0.030, 0.030, 0.004),
                 M['grip'], parts=p)
    add_cube('HL_Optic', (-0.030, 0, 0.192), (0.130, 0.046, 0.044), M['optic'], parts=p)
    add_cube('HL_Optic_Lens', (0.036, 0, 0.192), (0.003, 0.030, 0.026), M['lens'], parts=p)
    # BULLPUP: grip forward of the magazine — the magazine is the rear block
    add_cube('HL_Grip', (0.100, 0, 0.055), (0.032, 0.032, 0.080), M['polymer'],
             rot=(0, math.radians(14), 0), parts=p)
    add_torus('HL_TriggerGuard', (0.048, 0, 0.078), 0.014, 0.003, M['polymer'], parts=p, sq=0.9)
    add_cube('HL_Trigger', (0.046, 0, 0.082), (0.004, 0.006, 0.014), M['grip'], parts=p)
    add_cube('HL_Mag', (-0.080, 0, 0.050), (0.070, 0.036, 0.100), M['polymer'],
             rot=(0, math.radians(-6), 0), parts=p)
    # front: forend lip, barrel, fat muzzle device
    add_cube('HL_Forend', (0.230, 0, 0.078), (0.140, 0.048, 0.030), M['polymer'], parts=p)
    add_cyl('HL_Barrel', (0.330, 0, 0.128), 0.010, 0.100, M['gunmetal'], parts=p)
    add_cyl('HL_Muzzle', (0.400, 0, 0.128), 0.019, 0.060, M['gunmetal'], parts=p)
    # ejection/charging hint on the right side of the box
    add_cube('HL_Port', (0.060, -0.032, 0.120), (0.100, 0.004, 0.030), M['grip'], parts=p)
    obj = join_export('HL_', 'Springfield_Hellion', (0.100, 0, 0.0), fname='springfield_hellion')
    return obj, render_check(obj, 'hellion')

# --- T35 Mosin-Nagant --------------------------------------------
def build_mosin():
    purge(['MN_'])
    p = []
    M = MAT
    # wood: butt section (dropping), wrist/mid, and the long forend
    # two stacked boxes, not one slab: a stock is deep at the butt and tapers forward,
    # and a single 0.1 m-tall box reads as a plank bolted to the barrel.
    add_cube('MN_Butt', (-0.400, 0, 0.086), (0.400, 0.046, 0.056), M['wood'], parts=p)
    add_cube('MN_Toe', (-0.440, 0, 0.034), (0.320, 0.046, 0.056), M['wood'], parts=p)
    add_cube('MN_ButtPlate', (-0.607, 0, 0.060), (0.018, 0.046, 0.116), M['darkwood'], parts=p)
    add_cube('MN_Wrist', (-0.140, 0, 0.086), (0.180, 0.042, 0.058), M['wood'], parts=p)
    add_cube('MN_Forend', (0.200, 0, 0.078), (0.460, 0.042, 0.046), M['wood'], parts=p)
    # barrel: from the receiver out past the forend, exposed at the muzzle
    add_cyl('MN_Barrel', (0.330, 0, 0.100), 0.011, 0.580, M['gunmetal'], parts=p)
    # receiver + rear tangent sight
    add_cube('MN_Receiver', (0.040, 0, 0.098), (0.180, 0.036, 0.046), M['gunmetal'], parts=p)
    add_cube('MN_SightBase', (-0.020, 0, 0.124), (0.050, 0.024, 0.010), M['gunmetal'], parts=p)
    add_cube('MN_SightLeaf', (-0.030, 0, 0.134), (0.030, 0.014, 0.014), M['gunmetal'], parts=p)
    # Bolt handle: up and out on the gun's RIGHT, the Mosin's most recognisable part.
    # Right is -Y (see the handedness note above render_check); the first pass put it at
    # +Y, so the whole gun was a mirror image of the real thing. The bolt arm is a cylinder
    # about X here — rot=(90deg,0,0) lays its axis along Y — so a negative Y pushes it out
    # of the receiver's right flank.
    add_cyl('MN_BoltArm', (0.060, -0.030, 0.108), 0.005, 0.050, M['gunmetal'], parts=p,
            rot=(math.radians(90), 0, 0))
    add_cyl('MN_BoltKnob', (0.060, -0.058, 0.108), 0.009, 0.016, M['gunmetal'], parts=p,
            rot=(math.radians(90), 0, 0))
    # Bolt sleeve / cocking piece. ⚠ This used rot=(90°,0,0), which lays the axis along Y —
    # ACROSS the gun — so it was an 18 mm cylinder poking 41 mm out of the receiver's right
    # flank (receiver is only ±0.018 in Y) to y=-0.059, nearly as far as the bolt knob at
    # -0.066. The flank read as TWO bolt handles. A bolt body runs fore-and-aft, so it wants
    # the DEFAULT rot (axis along X) and y=0, sitting inside the receiver; it now protrudes
    # 8 mm past the receiver's rear face as the cocking piece and nothing else sticks out
    # on the right but the single arm-and-knob handle.
    add_cyl('MN_BoltSleeve', (-0.004, 0, 0.104), 0.008, 0.108, M['gunmetal'], parts=p)
    # barrel band ~3/4 of the way forward + floorplate belly + bayonet lug
    add_cube('MN_Band', (0.400, 0, 0.088), (0.020, 0.050, 0.052), M['gunmetal'], parts=p)
    add_cube('MN_Floorplate', (-0.030, 0, 0.056), (0.110, 0.034, 0.020), M['gunmetal'], parts=p)
    # Was z 0.071..0.085, which is 4 mm BELOW the barrel's underside (0.089) — the lug hung
    # in space under the muzzle. Now it overlaps the barrel by 8 mm.
    add_cube('MN_Lug', (0.580, 0, 0.090), (0.030, 0.014, 0.014), M['gunmetal'], parts=p)
    # Front sight, which the first pass never built: the gun had a rear sight
    # (MN_SightBase/Leaf) and nothing at the muzzle end, so the barrel's top line ran unbroken
    # to the brake. The barrel is r 0.011 at z 0.100, so its top is 0.111 — the base buries
    # 2 mm into it and the blade buries 2 mm into the base.
    add_cube('MN_FrontSightBase', (0.556, 0, 0.113), (0.028, 0.022, 0.012), M['gunmetal'], parts=p)
    add_cube('MN_FrontSightBlade', (0.556, 0, 0.125), (0.006, 0.006, 0.016), M['gunmetal'], parts=p)
    # trigger group
    add_torus('MN_TriggerGuard', (-0.110, 0, 0.056), 0.016, 0.0035, M['gunmetal'], parts=p, sq=0.9)
    add_cube('MN_Trigger', (-0.112, 0, 0.062), (0.004, 0.006, 0.014), M['gunmetal'], parts=p)
    # 'right' is the business end of the check: the bolt handle is on the right (-Y), so a
    # left view hides the one part that identifies the gun. Both are rendered by default.
    obj = join_export('MN_', 'Mosin_Nagant', (-0.110, 0, 0.0), fname='mosin_nagant')
    return obj, render_check(obj, 'mosin', views=(('right', (0, -1, 0.06)), ('three', (0.7, -0.7, 0.3))))

# --- T36 FG 42 ---------------------------------------------------
def build_fg42():
    purge(['FG_'])
    p = []
    M = MAT
    # receiver
    add_cube('FG_Receiver', (0.000, 0, 0.130), (0.400, 0.056, 0.078), M['gunmetal'], parts=p)
    add_cube('FG_ReceiverRib', (-0.100, 0, 0.150), (0.160, 0.050, 0.026), M['grip'], parts=p)
    # SIDE MAGAZINE on the gun's LEFT (+Y — see the handedness note: right = forward x up,
    # so X x Z = -Y and LEFT is +Y).
    #
    # Third attempt. The first two were genuinely on the wrong flank, but by the time this
    # was moved to +Y it was STILL reported wrong, and the geometry says why: the mag was
    # 0.175 TALL and only 0.050 deep, canted 32 deg, so 9 cm of it hung below the receiver
    # and the 39 mm side offset was a footnote. It read as "a magazine hanging underneath",
    # in the same visual language as the grip — which is also an angled box hanging down.
    # The FG 42's defining feature is that the mag sticks OUT OF THE SIDE. So the box is
    # turned on its side: long along X, modest in Z, protruding hard in +Y.
    #   mag spans y 0.019..0.097 -> 69 mm proud of the receiver's 0.028 flank;
    #   housing spans y 0.007..0.053 -> 21 mm inside the receiver, bridging the two.
    # The protrusion went 53 -> 69 mm on a second look at the reference: at 53 the magazine
    # read as a bulge on the receiver rather than a magazine hanging off it, and the whole
    # point of the FG 42's silhouette is that the magazine is the first thing you notice.
    # Mag assembly, sixth pass. The fifth got the HEIGHT wrong going the same direction as the
    # protrusion: pushing the mag outboard for legibility also grew it to 72 mm tall, and the
    # housing to 80 mm — TALLER than the mag it houses, so the two read as stacked boxes and the
    # whole assembly came out 84 mm against a receiver only 78 mm. "It looks double tall."
    #
    # The fix is to stop scaling the two together. Protrusion stays at 86 mm (that was the ask,
    # and it is what makes the mag legible at 2 m); the CROSS-SECTION comes down, so it is a slab
    # bolted to the flank rather than a box the size of the receiver. The housing is 54 mm and the
    # mag 48 mm, so the mag sits INSIDE the housing's z span and the housing frames it rather than
    # stacking on it — that inversion is what killed the doubled read. Assembly z 0.093..0.159,
    # inside the receiver's 0.091..0.169 and in its upper half, so nothing hangs below the belly.
    add_cube('FG_MagHousing', (0.010, 0.034, 0.132), (0.140, 0.052, 0.054), M['gunmetal'], parts=p)
    add_cube('FG_Mag', (0.010, 0.066, 0.130), (0.150, 0.086, 0.048), M['gunmetal'], parts=p)
    # floor plate on the outboard end, so the magazine has a visible bottom rather than a cut
    add_cube('FG_MagBase', (0.010, 0.068, 0.100), (0.156, 0.092, 0.014), M['grip'], parts=p)
    # wooden handguard with ridges, forward of the receiver
    add_cube('FG_Handguard', (0.300, 0, 0.128), (0.220, 0.052, 0.058), M['wood'], parts=p)
    for i in range(3):
        add_cube('FG_Hr%d' % i, (0.240 + i * 0.060, 0, 0.128), (0.012, 0.056, 0.062),
                 M['darkwood'], parts=p)
    # barrel + big cylindrical muzzle brake
    add_cyl('FG_Barrel', (0.510, 0, 0.132), 0.011, 0.250, M['gunmetal'], parts=p)
    add_cyl('FG_Brake', (0.660, 0, 0.132), 0.021, 0.085, M['gunmetal'], parts=p)
    # top-mounted scope on the receiver
    add_cyl('FG_Scope', (0.020, 0, 0.205), 0.016, 0.170, M['optic'], parts=p)
    add_cube('FG_ScopeMount1', (-0.030, 0, 0.178), (0.016, 0.020, 0.030), M['gunmetal'], parts=p)
    add_cube('FG_ScopeMount2', (0.070, 0, 0.178), (0.016, 0.020, 0.030), M['gunmetal'], parts=p)
    add_cyl('FG_ScopeLens', (0.106, 0, 0.205), 0.013, 0.004, M['lens'], parts=p)
    # grip + guard
    add_cube('FG_Grip', (-0.100, 0, 0.078), (0.032, 0.028, 0.080), M['grip'],
             rot=(0, math.radians(18), 0), parts=p)
    add_torus('FG_TriggerGuard', (-0.055, 0, 0.098), 0.015, 0.003, M['gunmetal'], parts=p, sq=0.9)
    add_cube('FG_Trigger', (-0.057, 0, 0.102), (0.004, 0.006, 0.014), M['gunmetal'], parts=p)
    # curved buttstock + rubber plate
    add_cube('FG_Stock', (-0.320, 0, 0.098), (0.260, 0.046, 0.090), M['darkwood'], parts=p)
    add_cube('FG_ButtPlate', (-0.458, 0, 0.095), (0.018, 0.048, 0.100), M['grip'], parts=p)
    # close in: the side magazine is the whole silhouette and must be legible
    obj = join_export('FG_', 'FG42', (-0.100, 0, 0.0), fname='fg42')
    # The magazine's whole point is its Y offset, which NO single view shows well: a flank
    # view looks straight down the barrel of the mag (foreshortened to nothing), and the
    # default 'three' sits at -Y so the mag is hidden behind the receiver entirely. Hence
    # 'top' (plan shows the offset) and 'leftthree' (front-left, mag toward the camera).
    return obj, render_check(obj, 'fg42', views=(('left', (0, 1, 0.06)),
                                                 ('leftthree', (0.55, 1.0, 0.35)),
                                                 ('top', (0, 0.001, 1.0))), w=760, h=420)

# --- T37 holster prop --------------------------------------------
def build_holster():
    purge(['HS_'])
    p = []
    M = MAT
    # Fourth pass, against a supplied reference photo of a leather pistol holster.
    # "Looks a bit like a pouch now — it should be flatter and more squared."
    #
    # Both words are literal, and they are different fixes:
    #   FLATTER — the previous build's Y width was 0.078, and that was almost entirely the
    #     BACK PADDLE: it was 0.078 deep against a shell only 0.048 deep, so the widest part
    #     of the object was a plate on the back. The shell is 0.040 and the paddle 0.036 now,
    #     so the shell sets the width and the whole prop is ~0.048 thick — 3:1 against its
    #     0.15 length, which is what a holster pressed against a body actually is.
    #   SQUARED — every cone is gone. Straight-sided box body, straight sides top to bottom
    #     (the leaf/ spindle taper went too: it was the last round thing left), a stepped toe
    #     for the rounded bottom, and two straps like the reference rather than one.
    #
    # Still no pistol in the mouth, by request. The mouth is the dark inset box at the top:
    # inset 7 mm in X and 4 mm in Y from the body, poking 5 mm above it, so from outside you
    # see a near-black opening rather than a leather lid.
    # Fifth pass, against the reference photo: "add the characteristic swoop on the
    # top — it still looks a little flat from the profile on top."
    #
    # "Profile on top" is the SIDE view of the top edge, and it was one horizontal line.
    # Two failed attempts first, both worth recording:
    #   - five full-width slabs stacked in Z read as a pile of crates: a staircase built
    #     by stacking in Z puts its steps on the side, the one face already fine;
    #   - six full-height COLUMNS with varying DEPTH fixed the plan view and ruined the
    #     side: the depth steps ran the whole length as vertical grooves, so the shell
    #     read as corrugated sheet rather than moulded leather.
    # What works is columns that differ in their TOP EDGE ONLY, all one depth — the side
    # profile becomes a curve and the flanks stay flat, because coplanar side faces show
    # no seam. Seven columns, 6 mm X overlap, ease-in then ease-out so the rise reads as
    # a sweep rather than a ramp (steps of 4/6/8/10/10/7 mm, not a constant 7).
    for i, (cx, top) in enumerate([
            (0.048, 0.234), (0.030, 0.240), (0.012, 0.248), (-0.006, 0.258),
            (-0.024, 0.271), (-0.042, 0.285), (-0.060, 0.297),
    ]):
        add_cube('HS_Col%d' % i, (cx, 0, (0.040 + top) / 2), (0.024, 0.040, top - 0.040),
                 M['leather'], parts=p)

    # stepped toe — two inward steps read as a rounded bottom without a cone
    add_cube('HS_Toe1', (0.000, 0, 0.030), (0.110, 0.036, 0.030), M['leather'], parts=p)
    add_cube('HS_Toe2', (0.000, 0, 0.014), (0.078, 0.030, 0.022), M['leather'], parts=p)

    # The mouth: near-black, inset 8 mm in Y, and deliberately BELOW the rear columns so
    # they read as the wing the grip bears against and are the highest points. The first
    # 63 mm of the rise is only 6-10 mm per step and the last 63 mm is 12-14 mm, so the top
    # edge accelerates into the wing rather than ramping. Recessed, not a proud rim — T41.
    add_cube('HS_Mouth', (-0.010, 0, 0.255), (0.062, 0.026, 0.026), M['grip'], parts=p)

    # Two retention straps, upper and lower, each with a brass snap on the front face — the
    # reference has both, and two bands break the body's long straight side better than one.
    # Each has to stand PROUD of the shell or it renders as nothing (the previous single strap
    # was buried at r 0.062 inside a 0.066 shell).
    add_cube('HS_StrapUpper', (-0.005, 0, 0.206), (0.136, 0.050, 0.026), M['webbing'], parts=p)
    add_cube('HS_StrapLower', (-0.005, 0, 0.122), (0.132, 0.048, 0.024), M['webbing'], parts=p)
    add_cyl('HS_SnapUpper', (0.064, 0, 0.206), 0.009, 0.010, M['brass'], parts=p)
    add_cyl('HS_SnapLower', (0.062, 0, 0.122), 0.008, 0.010, M['brass'], parts=p)

    # Back paddle: one flat plate, narrower than the shell so it never becomes the widest
    # part, overlapping the shell's rear face by 2 mm.
    add_cube('HS_Paddle', (-0.078, 0, 0.190), (0.012, 0.036, 0.130), M['webbing'], parts=p)

    # Origin at the shell centre, as before: the renderer anchors props at HOLSTER_Y.
    obj = join_export('HS_', 'Holster', (0.0, 0, 0.175), out_dir=PROPS_OUT, fname='holster')
    return obj, render_check(obj, 'holster',
                            views=(('three', (0.8, -0.8, 0.35)), ('front', (1, -0.15, 0.1)),
                                   ('top', (0.1, -0.2, 1.0))), w=420, h=520)


# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# T43 pass — four submachine guns and three more 9mm pistols
# ---------------------------------------------------------------------------


def build_mp5():
    """HK MP5. Three things the first attempt got wrong and the reference photo
    settled: the forend runs almost to the muzzle (only a stub of barrel shows),
    the magazine is NEARLY STRAIGHT rather than a hook, and the butt is a
    vertical pad on a stock tube, 0.09 m behind the receiver."""
    purge(['MP_'])
    p = []
    M = MAT

    # Tube receiver, forend, and the frame that carries the grip.
    add_cyl('MP_Receiver', (0.026, 0, 0.132), 0.021, 0.450, M['arbk'], parts=p)
    add_cube('MP_Forend', (0.152, 0, 0.104), (0.300, 0.044, 0.062), M['arbk'], parts=p)
    add_cube('MP_Frame', (-0.088, 0, 0.098), (0.190, 0.032, 0.032), M['arbk'], parts=p)
    add_cube('MP_MagWell', (0.055, 0, 0.086), (0.052, 0.036, 0.030), M['arbk'], parts=p)
    # Pressed-steel body over the tube behind the forend.
    add_cube('MP_RearBody', (-0.080, 0, 0.124), (0.180, 0.038, 0.058), M['arbk'], parts=p)

    # Barrel stub, front-sight collar and post, flash hider.
    add_cyl('MP_Barrel', (0.315, 0, 0.132), 0.009, 0.070, M['gunmetal'], parts=p)
    add_cyl('MP_SightCollar', (0.315, 0, 0.132), 0.018, 0.040, M['gunmetal'], parts=p,
            rot=(0, math.radians(90), 0))
    add_cube('MP_SightPost', (0.315, 0, 0.158), (0.014, 0.018, 0.030), M['gunmetal'], parts=p)
    add_cyl('MP_Muzzle', (0.365, 0, 0.132), 0.013, 0.045, M['gunmetal'], parts=p)

    # Rear sight drum (along Y) and the cocking handle on the left.
    add_cyl('MP_SightDrum', (-0.110, 0, 0.162), 0.016, 0.022, M['gunmetal'], parts=p,
            rot=(math.radians(90), 0, 0))
    add_cube('MP_Charge', (0.020, 0.024, 0.140), (0.034, 0.014, 0.010), M['gunmetal'], parts=p)

    # Retractable stock: a tube and a vertical butt pad.
    add_cube('MP_Stock', (-0.240, 0, 0.132), (0.160, 0.026, 0.026), M['arbk'], parts=p)
    add_cube('MP_Butt', (-0.324, 0, 0.108), (0.018, 0.030, 0.090), M['polymer'], parts=p)

    add_torus('MP_Guard', (-0.080, 0, 0.084), 0.020, sq=0.9, parts=p)
    add_cube('MP_Trigger', (-0.082, 0, 0.086), (0.004, 0.006, 0.014), M['gunmetal'], parts=p)
    add_cube('MP_Grip', (-0.150, 0, 0.048), (0.040, 0.034, 0.105), M['polymer'],
             rot=(0, math.radians(18), 0), parts=p)

    # Magazine: a gentle arc of radius 0.50, so it reads straight from the side but
    # still clears the well. The tip lands ~0.10 m below the grip's floor, as in the photo.
    magR, magX, magZ = 0.50, 0.055, 0.075
    for i, a_deg in enumerate([3.5, 10.5, 17.5]):
        a = math.radians(a_deg)
        add_cube('MP_Mag%d' % (i + 1),
                 (magX + magR * (1 - math.cos(a)), 0, magZ - magR * math.sin(a)),
                 (0.036, 0.030, 0.070), M['gunmetal'], rot=(0, -a, 0), parts=p)
    a = math.radians(21)
    add_cube('MP_MagBase', (magX + magR * (1 - math.cos(a)) + 0.004, 0,
                            magZ - magR * math.sin(a) - 0.014),
             (0.040, 0.034, 0.014), M['polymer'], rot=(0, -a, 0), parts=p)

    obj = join_export('MP_', 'MP5', (-0.150, 0, 0.0), OUT, fname='mp5')
    return obj, render_check(obj, name='MP5')


def build_uzi():
    """Uzi. The first attempt made the receiver 0.080 m TALL and the grip a post;
    the real thing is a shallow box (0.052 m) with the grip as its continuation and
    only ~0.07 m of barrel showing. Overall 0.335 m with the stock folded."""
    purge(['UZ_'])
    p = []
    M = MAT

    add_cube('UZ_Receiver', (0.020, 0, 0.110), (0.250, 0.036, 0.052), M['gunmetal'], parts=p)

    # Ribbed foregrip hanging off the receiver's underside, ahead of the guard.
    add_cyl('UZ_Foregrip', (0.080, 0, 0.070), 0.018, 0.090, M['polymer'], parts=p,
            rot=(0, math.radians(90), 0))
    for i in range(5):
        add_cyl('UZ_Rib%d' % i, (0.042 + i * 0.019, 0, 0.070), 0.021, 0.005, M['gunmetal'],
                parts=p, rot=(0, math.radians(90), 0), segs=8)

    add_cyl('UZ_Barrel', (0.170, 0, 0.110), 0.009, 0.070, M['gunmetal'], parts=p)
    add_cyl('UZ_Muzzle', (0.208, 0, 0.110), 0.012, 0.022, M['gunmetal'], parts=p)
    # Receiver top 0.136.
    add_cube('UZ_FrontSight', (0.130, 0, 0.144), (0.014, 0.016, 0.026), M['gunmetal'], parts=p)
    add_cube('UZ_RearSight', (-0.085, 0, 0.144), (0.018, 0.022, 0.020), M['gunmetal'], parts=p)
    add_cube('UZ_Charge', (-0.040, 0.022, 0.118), (0.022, 0.012, 0.014), M['gunmetal'], parts=p)

    # Stock folded along the top-rear: a plate, two legs, and a foot.
    add_cube('UZ_Stock', (-0.050, 0, 0.142), (0.130, 0.030, 0.016), M['gunmetal'], parts=p)
    add_cube('UZ_StockFoot', (-0.108, 0, 0.118), (0.014, 0.030, 0.052), M['gunmetal'], parts=p)

    # Grip, and the magazine that drops out of its floor.
    add_cube('UZ_Grip', (-0.030, 0, 0.055), (0.042, 0.034, 0.110), M['polymer'],
             rot=(0, math.radians(4), 0), parts=p)
    add_cube('UZ_Mag', (-0.032, 0, -0.030), (0.030, 0.028, 0.075), M['gunmetal'], parts=p)
    add_cube('UZ_MagBase', (-0.032, 0, -0.072), (0.036, 0.032, 0.012), M['polymer'], parts=p)

    add_torus('UZ_Guard', (0.018, 0, 0.072), 0.020, sq=0.9, parts=p)
    add_cube('UZ_Trigger', (0.018, 0, 0.074), (0.004, 0.006, 0.014), M['gunmetal'], parts=p)

    obj = join_export('UZ_', 'Uzi', (-0.030, 0, 0.0), OUT, fname='uzi')
    return obj, render_check(obj, name='Uzi')


def build_skorpion():
    """Skorpion vz. 61. The receiver is LONG and LOW (0.220 x 0.052), the wooden
    grip is the tallest thing on the gun, and the stock is a wire loop folded over
    the top rather than a stick sticking out the back."""
    purge(['SK_'])
    p = []
    M = MAT

    add_cube('SK_Receiver', (0.010, 0, 0.120), (0.220, 0.034, 0.052), M['gunmetal'], parts=p)
    # Round barrel shroud at the receiver's front, then a short barrel.
    add_cyl('SK_Shroud', (0.130, 0, 0.120), 0.020, 0.050, M['gunmetal'], parts=p,
            rot=(0, math.radians(90), 0))
    add_cyl('SK_Barrel', (0.175, 0, 0.120), 0.007, 0.060, M['gunmetal'], parts=p)
    # Receiver top 0.146, barrel top 0.127.
    add_cube('SK_FrontSight', (0.190, 0, 0.138), (0.012, 0.014, 0.028), M['gunmetal'], parts=p)
    add_cube('SK_RearSight', (-0.080, 0, 0.152), (0.014, 0.020, 0.018), M['gunmetal'], parts=p)

    # Wooden grip: two boxes so it is not a slab, raked 14 degrees.
    add_cube('SK_Grip', (-0.090, 0, 0.055), (0.046, 0.036, 0.140), M['mahogany'],
             rot=(0, math.radians(16), 0), parts=p)
    add_cube('SK_GripCap', (-0.086, 0, -0.020), (0.044, 0.038, 0.024), M['darkwood'],
             rot=(0, math.radians(16), 0), parts=p)

    # Long magazine just forward of the guard, radius 0.49 so it reads straight.
    magR, magX, magZ = 0.49, 0.030, 0.096
    for i, a_deg in enumerate([3.5, 10.5]):
        a = math.radians(a_deg)
        add_cube('SK_Mag%d' % (i + 1),
                 (magX + magR * (1 - math.cos(a)), 0, magZ - magR * math.sin(a)),
                 (0.030, 0.026, 0.068), M['gunmetal'], rot=(0, -a, 0), parts=p)
    a = math.radians(14)
    add_cube('SK_MagBase', (magX + magR * (1 - math.cos(a)) + 0.004, 0,
                            magZ - magR * math.sin(a) - 0.012),
             (0.034, 0.030, 0.012), M['polymer'], rot=(0, -a, 0), parts=p)

    add_torus('SK_Guard', (-0.010, 0, 0.075), 0.022, sq=1.0, parts=p)
    add_cube('SK_Trigger', (-0.012, 0, 0.080), (0.005, 0.006, 0.016), M['gunmetal'], parts=p)

    # Wire stock folded over the top: a closed rectangle, joined to the receiver by
    # two legs at the front so it is not a floating frame.
    for side, nm in ((0.020, 'L'), (-0.020, 'R')):
        add_cube('SK_WireTop' + nm, (0.000, side, 0.158), (0.240, 0.006, 0.006),
                 M['gunmetal'], parts=p)
        add_cube('SK_WireLeg' + nm, (0.108, side, 0.152), (0.006, 0.006, 0.018),
                 M['gunmetal'], parts=p)
    add_cube('SK_WireFront', (0.117, 0, 0.158), (0.006, 0.046, 0.006), M['gunmetal'], parts=p)
    add_cube('SK_WireRear', (-0.120, 0, 0.158), (0.006, 0.046, 0.006), M['gunmetal'], parts=p)

    obj = join_export('SK_', 'Skorpion vz.61', (-0.090, 0, 0.0), OUT, fname='skorpion')
    return obj, render_check(obj, name='Skorpion vz.61')


def build_ak47():
    """AK-47. The magazine is the whole silhouette, and the first pass gave it a
    hook: a 50-degree arc put the floor 0.12 m below the grip. The reference shows
    a 28-degree sweep ending just under the grip floor, on a LONGER receiver with
    a SHORTER barrel than the first pass had."""
    purge(['AK_'])
    p = []
    M = MAT

    add_cube('AK_Receiver', (0.030, 0, 0.115), (0.340, 0.034, 0.058), M['gunmetal'], parts=p)
    # Rounded dust cover: a cylinder along X over the receiver's top.
    add_cyl('AK_DustCover', (0.030, 0, 0.148), 0.017, 0.330, M['gunmetal'], parts=p,
            rot=(0, math.radians(90), 0))
    add_cube('AK_SightBlock', (-0.110, 0, 0.150), (0.030, 0.024, 0.020), M['gunmetal'], parts=p)

    add_cyl('AK_Barrel', (0.310, 0, 0.125), 0.009, 0.240, M['gunmetal'], parts=p)
    add_cube('AK_GasBlock', (0.375, 0, 0.140), (0.030, 0.022, 0.026), M['gunmetal'], parts=p)
    # Barrel top 0.134.
    add_cube('AK_FrontSight', (0.410, 0, 0.150), (0.016, 0.020, 0.034), M['gunmetal'], parts=p)
    add_cyl('AK_Muzzle', (0.445, 0, 0.125), 0.012, 0.030, M['gunmetal'], parts=p)
    # Wooden forend straddling the barrel, overlapping the receiver by 20 mm.
    add_cube('AK_Forend', (0.270, 0, 0.112), (0.180, 0.038, 0.048), M['wood'], parts=p)

    # Selector lever on the right flank (glTF -Y is the gun's RIGHT... see render_check:
    # right = forward x up = X x Z = -Y, so -Y here is correct for the safe lever).
    add_cube('AK_Selector', (-0.020, -0.021, 0.118), (0.150, 0.005, 0.010), M['gunmetal'],
             rot=(0, 0, math.radians(-22)), parts=p)

    magR, magX, magZ = 0.30, 0.075, 0.090
    for i, a_deg in enumerate([4.7, 14.0, 23.3]):
        a = math.radians(a_deg)
        add_cube('AK_Mag%d' % (i + 1),
                 (magX + magR * (1 - math.cos(a)), 0, magZ - magR * math.sin(a)),
                 (0.048, 0.030, 0.058), M['gunmetal'], rot=(0, -a, 0), parts=p)
    a = math.radians(28)
    add_cube('AK_MagBase', (magX + magR * (1 - math.cos(a)) - 0.004, 0,
                            magZ - magR * math.sin(a) - 0.012),
             (0.052, 0.034, 0.014), M['darkwood'], rot=(0, -a, 0), parts=p)

    add_cube('AK_Grip', (-0.055, 0, 0.050), (0.034, 0.030, 0.090), M['wood'],
             rot=(0, math.radians(16), 0), parts=p)
    add_torus('AK_Guard', (-0.015, 0, 0.078), 0.016, sq=0.9, parts=p)
    add_cube('AK_Trigger', (-0.018, 0, 0.082), (0.004, 0.006, 0.014), M['gunmetal'], parts=p)

    # Buttstock: axis-aligned and positioned lower, per the Mosin lesson.
    add_cube('AK_Stock', (-0.250, 0, 0.098), (0.230, 0.036, 0.062), M['wood'], parts=p)
    add_cube('AK_ButtPlate', (-0.370, 0, 0.098), (0.016, 0.040, 0.070), M['polymer'], parts=p)

    obj = join_export('AK_', 'AK-47', (-0.055, 0, 0.0), OUT, fname='ak47')
    return obj, render_check(obj, name='AK-47')

def build_glock19():
    """Glock 19 — slab slide, and NO rail, NO external hammer, NO optic, all
    four of which the Five-seven HAS, so the two must not read alike. The
    trigger safety lever is the one detail that says 'Glock'."""
    purge(['GL_'])
    p = []
    M = MAT

    add_cube('GL_Slide', (0.005, 0, 0.118), (0.188, 0.026, 0.030), M['polymer'], parts=p)
    # Grown 2 mm upward so its top (0.104) buries 1 mm INSIDE the slide (bottom 0.103).
    # At 0.020 the two touched at best and in practice left a 1 mm air gap under the
    # slide — found by references/gun-joint-audit-glb.py, which reports a component that
    # is not the largest one. The source audit could not: its regex cannot read
    # `GL_Serr%d`, and its 30 mm near-miss list is truncated to the first three alphabetically.
    add_cube('GL_Frame', (0.008, 0, 0.093), (0.150, 0.026, 0.022), M['polymer'], parts=p)
    add_cube('GL_DustCover', (0.060, 0, 0.080), (0.050, 0.022, 0.010), M['polymer'], parts=p)
    # Slide serrations at the rear.
    for i in range(4):
        add_cube('GL_Serr%d' % i, (-0.070 + i * 0.012, 0, 0.118), (0.005, 0.027, 0.028),
                 M['gunmetal'], parts=p)
    # Striker checker plate on the rear of the slide.
    add_cube('GL_Striker', (-0.088, 0, 0.122), (0.006, 0.016, 0.016), M['gunmetal'], parts=p)

    add_cube('GL_Grip', (-0.048, 0, 0.048), (0.038, 0.028, 0.090), M['grip'],
             rot=(0, math.radians(8), 0), parts=p)
    add_cube('GL_MagBase', (-0.050, 0, 0.002), (0.046, 0.032, 0.010), M['polymer'],
             rot=(0, math.radians(8), 0), parts=p)

    add_torus('GL_Guard', (-0.004, 0, 0.070), 0.017, sq=0.9, parts=p)
    add_cube('GL_Trigger', (-0.006, 0, 0.074), (0.004, 0.005, 0.012), M['gunmetal'], parts=p)
    # Trigger safety: a small lever passing through the trigger's face.
    add_cube('GL_TriggerSafety', (-0.006, 0, 0.074), (0.008, 0.004, 0.006), M['gunmetal'], parts=p)

    # Slide top 0.133.
    add_cube('GL_FrontSight', (0.088, 0, 0.136), (0.006, 0.006, 0.008), M['gunmetal'], parts=p)
    add_cube('GL_RearSight', (-0.078, 0, 0.136), (0.014, 0.018, 0.008), M['gunmetal'], parts=p)

    obj = join_export('GL_', 'Glock 19', (-0.048, 0, 0.0), OUT, fname='glock19')
    return obj, render_check(obj, name='Glock 19')


def build_p365():
    """SIG P365 — micro-compact: 0.152 m over the whole gun, so most of it is
    slide and grip. Aggressive serrations at BOTH ends of the slide."""
    purge(['P3_'])
    p = []
    M = MAT

    add_cube('P3_Slide', (0.000, 0, 0.100), (0.152, 0.025, 0.026), M['gunmetal'], parts=p)
    add_cube('P3_Frame', (0.004, 0, 0.078), (0.110, 0.024, 0.018), M['polymer'], parts=p)
    for i in range(4):
        add_cube('P3_SerrRear%d' % i, (-0.062 + i * 0.010, 0, 0.100), (0.004, 0.026, 0.024),
                 M['polymer'], parts=p)
        add_cube('P3_SerrFront%d' % i, (0.046 + i * 0.010, 0, 0.100), (0.004, 0.026, 0.024),
                 M['polymer'], parts=p)

    add_cube('P3_Grip', (-0.040, 0, 0.040), (0.036, 0.028, 0.082), M['polymer'],
             rot=(0, math.radians(12), 0), parts=p)
    add_cube('P3_MagBase', (-0.047, 0, -0.002), (0.042, 0.032, 0.010), M['polymer'],
             rot=(0, math.radians(12), 0), parts=p)

    add_torus('P3_Guard', (-0.002, 0, 0.062), 0.016, sq=0.9, parts=p)
    add_cube('P3_Trigger', (-0.004, 0, 0.066), (0.004, 0.005, 0.011), M['gunmetal'], parts=p)
    add_cube('P3_TriggerSafety', (-0.004, 0, 0.066), (0.008, 0.004, 0.006), M['gunmetal'], parts=p)

    # Slide top 0.113.
    add_cube('P3_FrontSight', (0.068, 0, 0.116), (0.006, 0.006, 0.008), M['gunmetal'], parts=p)
    add_cube('P3_RearSight', (-0.066, 0, 0.116), (0.014, 0.017, 0.008), M['gunmetal'], parts=p)

    obj = join_export('P3_', 'SIG P365', (-0.040, 0, 0.0), OUT, fname='p365')
    return obj, render_check(obj, name='SIG P365')


def build_makarov():
    """Makarov PM — blunt slide front, EXPOSED hammer, a notably round trigger
    guard, and maroon plastic grip panels."""
    purge(['MK_'])
    p = []
    M = MAT

    add_cube('MK_Slide', (0.000, 0, 0.100), (0.140, 0.026, 0.028), M['blued'], parts=p)
    add_cube('MK_Frame', (-0.004, 0, 0.080), (0.126, 0.025, 0.016), M['blued'], parts=p)
    for i in range(4):
        add_cube('MK_Serr%d' % i, (-0.056 + i * 0.010, 0, 0.100), (0.004, 0.027, 0.026),
                 M['gunmetal'], parts=p)

    # Exposed hammer: a post and a spur, behind the slide.
    add_cyl('MK_HammerPost', (-0.060, 0, 0.104), 0.007, 0.016, M['gunmetal'], parts=p,
            rot=(math.radians(90), 0, 0))
    add_cube('MK_HammerSpur', (-0.072, 0, 0.114), (0.014, 0.008, 0.020), M['gunmetal'], parts=p)
    # Safety lever on the slide's left flank.
    add_cube('MK_Safety', (-0.050, 0.015, 0.100), (0.026, 0.006, 0.010), M['gunmetal'], parts=p)

    add_cube('MK_Grip', (-0.044, 0, 0.046), (0.032, 0.029, 0.086), M['gripred'],
             rot=(0, math.radians(18), 0), parts=p)
    # Palm swell at the bottom of the backstrap: the Makarov grip is not a slab.
    add_cube('MK_GripSwell', (-0.060, 0, 0.020), (0.016, 0.031, 0.044), M['gripred'],
             rot=(0, math.radians(18), 0), parts=p)
    add_cube('MK_MagBase', (-0.052, 0, 0.000), (0.042, 0.033, 0.010), M['blued'],
             rot=(0, math.radians(18), 0), parts=p)

    # Round guard, r 0.016, square section.
    add_torus('MK_Guard', (-0.008, 0, 0.070), 0.020, sq=1.0, parts=p)
    add_cube('MK_Trigger', (-0.010, 0, 0.074), (0.004, 0.005, 0.011), M['gunmetal'], parts=p)

    # Slide top 0.114.
    add_cube('MK_FrontSight', (0.058, 0, 0.117), (0.006, 0.006, 0.008), M['gunmetal'], parts=p)
    add_cube('MK_RearSight', (-0.055, 0, 0.117), (0.012, 0.014, 0.008), M['gunmetal'], parts=p)

    obj = join_export('MK_', 'Makarov PM', (-0.042, 0, 0.0), OUT, fname='makarov')
    return obj, render_check(obj, name='Makarov PM')
def _p90(ps90=False):
    """FN P90 / FN PS90 — one body, two barrel lengths (ticket T44).

    Built off `references/jared-gun-refs` photos (Commons: *FN P90 Standard Submachine Gun
    Right Side*, plus the official no-bg render). Those settle the orientation, which is worth
    stating because the P90 is the one gun in the set whose grip is NOT a protruding pistol
    grip: the body is a slab with two holes through it and the grip is a shallow hook barely
    10 mm below the belly. Measured off the right-side photo at 910 px = 509 mm, the real
    gun is 509 long x 204 tall x 62 wide, and the "grip" reaches 5-11 mm past the belly.

    Two holes are modelled as REAL openings, because they are the read: the body is split into
    an upper rail, a lower rail and two posts, so the gaps are empty rather than painted.
    Every joint overlaps by >= 3 mm in both axes — a shared face is a kiss, not a joint (T41).

    Deviation, deliberate: the photo puts the grip hook FORWARD of the trigger-guard hole.
    Built here conventionally (grip behind, trigger in front) because a grip in front of the
    trigger reads as a modelling fault to every viewer, and the photo is ambiguous enough that
    I cannot defend the other reading. Recorded rather than silently diverged.
    """
    purge(['P90_'])
    p = []
    M = MAT
    W = 0.031          # half-width: 62 mm overall
    tip = 0.325 if ps90 else 0.175   # muzzle tip; the PS90's 16" barrel is ~147 mm longer

    # ---- body: upper rail, lower rail, two posts (the two holes are the gaps) ----
    # Positions below are the reference photo's own fractions of the 509 mm length, converted
    # at 1 px = 0.56 mm: tail s 0..0.33, magazine s 0.33..0.84, tower s 0.58..0.90, oval hole
    # 68 mm long, round guard 46 mm. The first build had the mag at 30% of the length and it
    # read as a pale patch rather than the strip that identifies the gun.
    add_cube('P90_RailTop', (-0.024, 0, 0.097), (0.294, 2 * W, 0.038), M['polymer'], parts=p)
    add_cube('P90_RailBot', (-0.024, 0, 0.0225), (0.294, 2 * W, 0.031), M['polymer'], parts=p)
    # post between the oval and the round hole; post in front of the round hole
    add_cube('P90_PostMid', (-0.044, 0, 0.058), (0.112, 2 * W, 0.048), M['polymer'], parts=p)
    add_cube('P90_PostFront', (0.0905, 0, 0.058), (0.065, 2 * W, 0.048), M['polymer'], parts=p)

    # ---- tail: the rear third is a taller solid box, its top flush with the magazine ----
    # 1.5 mm proud of the body on each flank, so the rear reads as its own volume instead of
    # one featureless 0.085 slab (the whole gun is the same polymer, and at that value a big
    # flat flank has no internal edge at all).
    add_cube('P90_Tail', (-0.2515, 0, 0.0795), (0.167, 2 * W + 0.003, 0.123), M['polymer'],
             parts=p)
    add_cube('P90_ButtPad', (-0.340, 0, 0.080), (0.012, 2 * W, 0.112), M['grip'], parts=p)

    # ---- the magazine: the signature. A pale slab along the top, feeding forward ----
    # Pale on purpose. Against 0.085 polymer a dark mag disappears and the P90 loses the one
    # feature that identifies it; the real one is translucent anyway. Its front third runs
    # inside the tower and disappears there, as in the photo.
    add_cube('P90_Mag', (-0.0395, 0, 0.1265), (0.269, 0.056, 0.029), M['magbody'], parts=p)
    add_cube('P90_MagBase', (-0.163, 0, 0.1265), (0.014, 0.060, 0.033), M['gunmetal'], parts=p)

    # ---- feed/sight tower on the front top, with the ribbed charging pad on both flanks ----
    add_cube('P90_Tower', (0.0415, 0, 0.1555), (0.163, 0.058, 0.087), M['polymer'], parts=p)
    for side, sy in (('L', 1), ('R', -1)):
        add_cube('P90_ChargePad' + side, (0.0565, sy * 0.0295, 0.1675), (0.079, 0.005, 0.026),
                 M['gunmetal'], parts=p)
        for i in range(3):
            add_cube('P90_ChargeRib%s%d' % (side, i), (0.032 + i * 0.024, sy * 0.0315, 0.1675),
                     (0.006, 0.005, 0.024), M['gunmetal'], parts=p)

    # ---- grip: a shallow hook under and BEHIND the guard (see the deviation note) ----
    add_cube('P90_Grip', (0.026, 0, 0.021), (0.072, 0.056, 0.042), M['grip'], parts=p)
    add_cube('P90_GripToe', (0.000, 0, 0.010), (0.020, 0.052, 0.020), M['grip'], parts=p)
    add_cube('P90_Trigger', (0.035, 0, 0.065), (0.008, 0.010, 0.034), M['gunmetal'], parts=p)

    # ---- barrel: shrouded to the body face, then exposed. PS90 = +147 mm of it ----
    front = 0.123
    # depth includes 30 mm of overlap into the body, so the barrel is centred on
    # tip - depth/2, NOT on (front+tip)/2 — centring it overshoots the muzzle by half the
    # overlap and the gun comes out 536 mm long against a 509 mm spec.
    bdepth = (tip - front) + 0.030
    add_cyl('P90_Barrel', (tip - bdepth / 2, 0, 0.101), 0.0085, bdepth, M['blued'], parts=p)
    add_cyl('P90_Muzzle', (tip - 0.015, 0, 0.101), 0.0125, 0.030, M['gunmetal'], parts=p)
    if ps90:
        # the PS90's exposed barrel needs something around its root or it reads as a stick.
        # Both PS90-only parts start INSIDE their neighbour: a handguard beginning exactly at
        # the body's front face is a kiss, not a joint (T41), and check_floating stayed silent
        # on it only because the barrel passes through.
        add_cube('P90_Handguard', (front + 0.038, 0, 0.101), (0.096, 0.046, 0.048),
                 M['polymer'], parts=p)
        add_cube('P90_Rail', (0.0415, 0, 0.200), (0.150, 0.021, 0.012), M['gunmetal'], parts=p)
    else:
        add_cube('P90_FrontSight', (0.106, 0, 0.203), (0.012, 0.010, 0.014), M['gunmetal'],
                 parts=p)
    add_cube('P90_RearSight', (-0.320, 0, 0.147), (0.020, 0.016, 0.012), M['gunmetal'], parts=p)

    fname = 'ps90' if ps90 else 'p90'
    obj = join_export('P90_', 'FN PS90' if ps90 else 'FN P90', (0.026, 0, 0.0), OUT, fname=fname)
    return obj, render_check(obj, name='FN PS90' if ps90 else 'FN P90',
                             views=(('left', (0, 1, 0.08)), ('three', (0.75, -0.75, 0.4)),
                                    ('top', (0.05, -0.15, 1.0)),
                                    ('rear', (-0.8, -0.55, 0.25))), w=620, h=340)


def build_p90():
    """FN P90 — 10.2 in barrel, PDW."""
    return _p90(ps90=False)


def build_ps90():
    """FN PS90 — same receiver, 16 in barrel, handguard and a scope rail on the tower."""
    return _p90(ps90=True)

# Run-everything entry point: `blender --background --python <this file>` clears the
# scene, builds and exports all eighteen guns plus the holster, and writes the ortho check renders to SHOTS.
# Each build_*() already renders its own images (that is what it returns), so this block
# only calls them — calling render_check() here as well would render everything twice.
# Look at the PNGs: floating/detached parts are the bug class code review misses.
# ---------------------------------------------------------------------------
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()
build_five_seven()
build_colt_python()
build_banshee()
build_mossberg500()
build_recce16()
build_hellion()
build_mosin()
build_fg42()
build_holster()
build_mp5()
build_uzi()
build_skorpion()
build_ak47()
build_glock19()
build_p365()
build_makarov()
build_p90()
build_ps90()
