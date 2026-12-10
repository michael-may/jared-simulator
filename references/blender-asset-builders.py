"""
blender-asset-builders.py — low-poly placeholder gun GLB generators for Jared Simulator.

Origin: prototype-phase asset work (see ARCHITECTURE.md §5.1). Built and verified over the
mcp-for-blender socket (127.0.0.1:9876, `execute_code` handler) with viewport screenshots;
exports verified via `ng build` asset copy. Three assets: pistol, pump shotgun, AR-15 style.

Dependencies: Blender 5.x Python API (bpy) only — no external deps. Run either:
  blender --background --python references/blender-asset-builders.py
or paste the body into the blender-mcp `execute_code` handler from a live Blender session.

Conventions (keep these or the game breaks):
  - Units = meters. +X = muzzle direction. One joined mesh per gun.
  - Origin set at the grip/base point (FPS pickup point) via cursor + ORIGIN_CURSOR.
  - Materials are named Principled BSDFs and shared across builders (make_mat is idempotent).
  - `transform_apply(rotation=True, scale=True)` after join, before origin_set.

Gotchas:
  - OUT is an absolute repo path — adjust if the repo moves.
  - Builders purge only their own object-name prefixes, so assets accumulate in one scene.
  - Screenshot verification over the socket can time out on the first attempt; just retry.
  - Geometry flaws (floating trigger guard, detached grip) were caught via screenshots, not
    by reading code — always screenshot after changes.
"""
import bpy, math, os

OUT = '/Users/michaelmay/Projects/jared-simulator/prototype/src/assets/models/guns'

def make_mat(name, color, metallic, roughness):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    return mat

gunmetal = make_mat('Gunmetal', (0.18, 0.19, 0.21), 0.9, 0.35)
blued    = make_mat('BluedSteel', (0.10, 0.11, 0.14), 0.95, 0.25)
grip     = make_mat('GripRubber', (0.05, 0.05, 0.05), 0.0, 0.9)
brass    = make_mat('BrassAccent', (0.71, 0.51, 0.17), 1.0, 0.3)
wood     = make_mat('GunWood', (0.35, 0.18, 0.08), 0.0, 0.55)
arb      = make_mat('ARBlack', (0.04, 0.04, 0.045), 0.3, 0.6)

def purge(prefixes):
    for obj in list(bpy.data.objects):
        if obj.type == 'MESH' and any(obj.name.startswith(p) for p in prefixes):
            bpy.data.objects.remove(obj, do_unlink=True)

def add_cube(name, loc, dims, mat, rot_y=0.0, parts=None):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = (dims[0]/2, dims[1]/2, dims[2]/2)
    o.rotation_euler = (0, rot_y, 0)
    o.data.materials.append(mat)
    parts.append(o)
    return o

def add_cyl(name, loc, radius, depth, mat, parts=None, rot=(0, math.radians(90), 0)):
    bpy.ops.mesh.primitive_cylinder_add(location=loc, radius=radius, depth=depth, rotation=rot, vertices=16)
    o = bpy.context.active_object
    o.name = name
    o.data.materials.append(mat)
    parts.append(o)
    return o

def add_guard(name, loc, major, mat, parts=None):
    bpy.ops.mesh.primitive_torus_add(location=loc, major_radius=major, minor_radius=0.0035,
                                     rotation=(math.radians(90), 0, 0), major_segments=20, minor_segments=8)
    o = bpy.context.active_object
    o.name = name
    o.scale = (1.0, 1.0, 0.75)
    o.data.materials.append(mat)
    parts.append(o)
    return o

def join_export(prefix, name, cursor_loc):
    os.makedirs(OUT, exist_ok=True)
    parts = [o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith(prefix)]
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    bpy.context.scene.cursor.location = cursor_loc
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    path = os.path.join(OUT, name.lower() + '.glb')
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB')
    print('EXPORTED:', path, os.path.getsize(path), 'dims:', tuple(round(d, 3) for d in obj.dimensions))
    return obj

def build_pistol():
    purge(['Pistol_'])
    p = []
    # barrel points +X, origin at grip base after join
    add_cube('Pistol_Slide',  (0.010, 0, 0.036), (0.190, 0.024, 0.026), blued, parts=p)
    add_cube('Pistol_Frame',  (0.000, 0, 0.016), (0.140, 0.022, 0.018), gunmetal, parts=p)
    add_cube('Pistol_Grip', (-0.052, 0, -0.022), (0.032, 0.023, 0.088), grip, rot_y=math.radians(-15), parts=p)
    add_cyl('Pistol_Barrel', (0.108, 0, 0.036), 0.0065, 0.028, gunmetal, parts=p)
    add_cyl('Pistol_MuzzleBrace', (0.120, 0, 0.036), 0.008, 0.006, brass, parts=p)
    add_guard('Pistol_TriggerGuard', (0.005, 0, 0.001), 0.016, gunmetal, parts=p)
    add_cube('Pistol_Trigger', (0.003, 0, 0.003), (0.004, 0.005, 0.018), brass, parts=p)
    add_cube('Pistol_FrontSight', (0.096, 0, 0.053), (0.005, 0.005, 0.008), gunmetal, parts=p)
    add_cube('Pistol_RearSight',  (-0.076, 0, 0.053), (0.008, 0.014, 0.007), gunmetal, parts=p)
    add_cube('Pistol_Hammer', (-0.088, 0, 0.048), (0.006, 0.006, 0.014), gunmetal, rot_y=math.radians(30), parts=p)
    return join_export('Pistol_', 'Pistol_Placeholder', (-0.052, 0, -0.068))

def build_shotgun():
    purge(['Shotgun_'])
    p = []
    add_cube('Shotgun_Receiver', (0.0, 0, 0.02), (0.22, 0.035, 0.05), blued, parts=p)
    add_cyl('Shotgun_Barrel', (0.385, 0, 0.038), 0.011, 0.55, blued, parts=p)
    add_cyl('Shotgun_MagTube', (0.35, 0, 0.005), 0.009, 0.50, gunmetal, parts=p)
    add_cube('Shotgun_Forend', (0.35, 0, 0.0), (0.16, 0.042, 0.046), wood, parts=p)
    add_cube('Shotgun_Stock', (-0.24, 0, -0.015), (0.26, 0.03, 0.06), wood, rot_y=math.radians(-10), parts=p)
    add_guard('Shotgun_TriggerGuard', (-0.03, 0, -0.012), 0.015, gunmetal, parts=p)
    add_cube('Shotgun_Trigger', (-0.03, 0, -0.005), (0.004, 0.005, 0.016), brass, parts=p)
    add_cube('Shotgun_Bead', (0.655, 0, 0.052), (0.004, 0.004, 0.008), brass, parts=p)
    return join_export('Shotgun_', 'Shotgun_Placeholder', (-0.03, 0, -0.05))

def build_ar15():
    purge(['AR_'])
    p = []
    add_cube('AR_Lower', (0.0, 0, 0.01), (0.16, 0.03, 0.045), arb, parts=p)
    add_cube('AR_Upper', (0.05, 0, 0.045), (0.24, 0.03, 0.035), arb, parts=p)
    add_cyl('AR_Barrel', (0.35, 0, 0.045), 0.008, 0.35, gunmetal, parts=p)
    add_cyl('AR_Muzzle', (0.53, 0, 0.045), 0.011, 0.045, gunmetal, parts=p)
    add_cube('AR_Handguard', (0.28, 0, 0.045), (0.22, 0.036, 0.042), arb, parts=p)
    add_cube('AR_FrontSight', (0.44, 0, 0.078), (0.008, 0.008, 0.032), arb, parts=p)
    add_cube('AR_RearSight', (-0.04, 0, 0.072), (0.02, 0.016, 0.012), arb, parts=p)
    add_cube('AR_Mag', (0.02, 0, -0.06), (0.05, 0.025, 0.09), arb, rot_y=math.radians(12), parts=p)
    add_cube('AR_Grip', (-0.06, 0, -0.05), (0.025, 0.022, 0.062), arb, rot_y=math.radians(-20), parts=p)
    add_guard('AR_TriggerGuard', (-0.02, 0, -0.015), 0.014, arb, parts=p)
    add_cube('AR_Trigger', (-0.02, 0, -0.008), (0.004, 0.005, 0.015), gunmetal, parts=p)
    add_cyl('AR_BufferTube', (-0.18, 0, 0.03), 0.012, 0.16, arb, parts=p)
    add_cube('AR_Stock', (-0.28, 0, 0.02), (0.12, 0.03, 0.05), arb, parts=p)
    return join_export('AR_', 'AR15_Placeholder', (-0.06, 0, -0.085))

build_pistol()
build_shotgun()
build_ar15()

# ---------------------------------------------------------------------------
# Cot (office placeholder) — built 2026-02 via live MCP session, verified with
# a temp-camera Workbench render. NOTE: this one deliberately uses raw bmesh +
# mathutils.Matrix instead of bpy.ops.primitive_* — setting ob.rotation_quaternion
# after creation and transform_apply(rot=True) per part scrambled geometry twice;
# the gun builders above avoid this by baking rotation at creation time instead.
# Convention: origin at base center, units = meters, length along X.
# ---------------------------------------------------------------------------

OFFICE_OUT = '/Users/michaelmay/Projects/jared-simulator/prototype/src/assets/models/office'

def build_cot():
    import bmesh
    from mathutils import Matrix, Vector
    purge(['Cot'])
    m_frame = make_mat('Cot_MetalFrame', (0.15, 0.15, 0.17), 0.8, 0.4)
    m_fabric = make_mat('Cot_Fabric', (0.20, 0.28, 0.18), 0.0, 0.95)

    L, W, H = 1.9, 0.65, 0.4   # length, width, sleep-surface height
    rail_t, leg_r = 0.03, 0.012
    bm = bmesh.new()

    def add_box(size, loc):
        mat = Matrix.Translation(loc) @ Matrix.Diagonal(Vector((size[0]/2, size[1]/2, size[2]/2, 1.0)))
        bmesh.ops.create_cube(bm, size=2.0, matrix=mat)

    def add_cyl_bmesh(p1, p2, r, segs=12):
        p1, p2 = Vector(p1), Vector(p2)
        d = p2 - p1
        rot = d.to_track_quat('Z', 'Y').to_matrix().to_4x4()
        mat = Matrix.Translation((p1 + p2) / 2) @ rot
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs,
                              radius1=r, radius2=r, depth=d.length, matrix=mat)

    # Top frame: 2 long side rails + 2 end rails
    for y in (-W/2, W/2):
        add_box((L, rail_t, rail_t), (0, y, H))
    for x in (-L/2, L/2):
        add_box((rail_t, W + rail_t, rail_t), (x, 0, H))

    # Scissor X-legs at two support positions + pivot bolt
    for lx in (-L/2 + 0.25, L/2 - 0.25):
        add_cyl_bmesh((lx - 0.03, -W/2 + 0.03, H - rail_t), (lx + 0.03, W/2 - 0.15, 0.0), leg_r)
        add_cyl_bmesh((lx - 0.03,  W/2 - 0.03, H - rail_t), (lx + 0.03, -W/2 + 0.15, 0.0), leg_r)
        add_cyl_bmesh((lx, -W/2, H*0.52), (lx, W/2, H*0.52), 0.016)

    # Spine bar connecting the two leg frames
    add_cyl_bmesh((-L/2 + 0.25, 0, H*0.52), (L/2 - 0.25, 0, H*0.52), 0.014)

    # Fabric top: sagging grid, solidified
    fb = bmesh.new()
    nx, ny = 16, 8
    rows = []
    for i in range(nx + 1):
        x = -L/2 + 0.01 + (L - 0.02) * i / nx
        row = []
        for j in range(ny + 1):
            y = -(W/2 - 0.01) + (W - 0.02) * j / ny
            fx, fy = 1 - (abs(x)/(L/2))**2, 1 - (abs(y)/(W/2))**2
            row.append(fb.verts.new((x, y, H + 0.012 - 0.025 * fx * fy)))
        rows.append(row)
    for i in range(nx):
        for j in range(ny):
            fb.faces.new((rows[i][j], rows[i+1][j], rows[i+1][j+1], rows[i][j+1]))
    fb.normal_update()
    bmesh.ops.solidify(fb, geom=fb.faces[:] + fb.edges[:] + fb.verts[:], thickness=0.006)
    tmp = bpy.data.meshes.new('tmp')
    fb.to_mesh(tmp); fb.free()
    bm.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)

    mesh = bpy.data.meshes.new('Cot')
    bm.to_mesh(mesh); bm.free()
    ob = bpy.data.objects.new('Cot', mesh)
    bpy.context.scene.collection.objects.link(ob)

    mesh.materials.append(m_frame)
    mesh.materials.append(m_fabric)
    # fabric = faces entirely above the rail line
    mesh.polygons.foreach_set('material_index', [
        1 if all(mesh.vertices[v].co.z > H - 0.005 for v in p.vertices) else 0
        for p in mesh.polygons])

    os.makedirs(OFFICE_OUT, exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.export_scene.gltf(filepath=os.path.join(OFFICE_OUT, 'cot_placeholder.glb'),
                              use_selection=True, export_format='GLB')
    return ob

build_cot()
