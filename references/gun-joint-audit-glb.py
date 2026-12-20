# gun-joint-audit-glb.py — the joint audit, run on the EXPORTED GLBs instead of the source.
#
# WHAT: reads each gun GLB, splits it into connected islands of triangles (parts that share a
# vertex), takes each island's exact AABB, and reports islands that touch nothing. Same verdict
# as gun-joint-audit.py, but measured off the geometry that actually ships.
#
# WHY IT EXISTS (T49): gun-joint-audit.py parses the builder's `add_cube(...)` calls with a
# regex that only matches a bare quoted name and two flat numeric tuples. Every call that
# builds its name from a variable (`'HS_Col%d' % i`, `'SK_WireTop' + nm`) or computes a
# dimension (`top - 0.040`) therefore never matches AT ALL — it is not parsed-and-skipped, it
# is invisible. What gets lost is exactly the repeated structure: serrations, magazine
# segments, flutes, the holster's seven swoop columns, the Skorpion's wire-stock rails. Its
# four "isolated" verdicts are consequently unreliable, and the P90/PS90 are never audited.
#
# The GLB has none of those problems: the export is already resolved, so loop variables and
# rotations are baked in. It also cannot be fooled by a `rot=` the parser ignores.
#
# WHAT IT STILL CANNOT DO — read this before trusting a green result:
#   - ISLANDS ARE NOT PARTS. A part built from two cubes is two islands; a cube is one.
#     Island counts are therefore HIGHER than part counts and are not a bug. Union-find
#     re-joins anything that overlaps, so the component count is still meaningful.
#   - AABB OVERLAP IS NOT A SOUND JOINT. The Mossberg 500's barrel/mag-tube void was a hole
#     you could SEE with both parts' boxes overlapping somewhere else. This catches floating
#     parts only. It is necessary, not sufficient — see gun-joint-audit.py's header.
#   - ISLANDS HAVE NO NAMES. glTF keeps one mesh and one node per gun, so an island can only
#     be identified by its AABB and triangle count. Cross-reference the builder by size.
#   - Axis convention is glTF's: X = muzzle direction, Y = UP, Z = -blender.Y (so -Z is the
#     gun's LEFT flank). See glb-bounds.mjs.
#
# HOW TO USE: from the repo root, `python3 references/gun-joint-audit-glb.py [name ...]`
# Pure stdlib: struct + json + zlib. No numpy, no Blender, no node.

import json
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / 'prototype' / 'src' / 'assets' / 'models'
DIRS = [ROOT / 'guns', ROOT / 'props']
EPS = 0.0005      # 0.5 mm — touching counts as connected, sub-mm is a modelling seam
NEAR = 0.030      # 30 mm — a gap this small reads as a crack at 2 m
# Position quantisation for vertex welding, as a DIVISOR: 1e-5 m = 0.01 mm. Writing
# `COMP = 5` and then `round(x / COMP)` buckets every vertex in the model into a single
# 5-METRE cell, welds everything together, and the audit reports one island per material
# and "nothing is loose" — a completely green result from a tool that saw one blob.
COMP = 1e-5

# glTF chunk types, read as little-endian uint32 from the ASCII tag. The BIN tag is 'BIN\0'
# = 0x004E4942 — writing it as 0x004E4B4E (the bytes reversed twice) yields an empty buffer
# and a struct.error that looks like a corrupt file rather than a wrong constant.
JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942
TYPE_SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
NUM_TYPES = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def read_glb(path):
    """Return (json, bin) from a .glb file."""
    blob = path.read_bytes()
    magic, version, length = struct.unpack_from('<III', blob, 0)
    if magic != 0x46546C67:
        raise ValueError(f'{path.name}: not a GLB')
    off, chunks = 12, []
    while off < length:
        clen, ctype = struct.unpack_from('<II', blob, off)
        chunks.append((ctype, blob[off + 8:off + 8 + clen]))
        off += 8 + clen
    js = next(zlib.decompress(b) if c == 0x1F8B else b for c, b in chunks if c == JSON_CHUNK)
    bin_ = next((b for c, b in chunks if c == BIN_CHUNK), b'')
    return json.loads(js), bin_


def accessor(g, blob, idx):
    """Materialise an accessor as a flat list of floats."""
    a = g['accessors'][idx]
    bv = g['bufferViews'][a['bufferView']]
    n = NUM_TYPES[a['type']]
    # `raw` is already sliced to the bufferView, so the accessor offset is RELATIVE to it —
    # adding the bufferView offset twice reads past the end with a struct.error.
    base = a.get('byteOffset', 0)
    stride = bv.get('byteStride', n * TYPE_SIZE[a['componentType']])
    raw = blob[bv['byteOffset']:bv['byteOffset'] + bv['byteLength']]
    if a['componentType'] == 5126:
        return list(struct.unpack_from('<%df' % (a['count'] * n), raw, base)) \
            if stride == n * 4 else [struct.unpack_from('<f', raw, base + i * stride)[0]
                                     for i in range(a['count'] * n)]
    # integer index accessors
    fmt = {5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I'}[a['componentType']]
    out = []
    for i in range(a['count']):
        out.append(struct.unpack_from('<' + fmt, raw, base + i * stride)[0])
    return out


def islands(g, blob, prim):
    """Split a primitive into connected components; return [(ntris, aabb), ...]."""
    attrs = prim['attributes']
    if 'POSITION' not in attrs:
        return []
    pos = accessor(g, blob, attrs['POSITION'])
    # `indices` is a SIBLING of `attributes`, not a member of it. Testing `'indices' in
    # attrs` is always false, so the fallback walks the VERTEX list as if it were an index
    # list: 468 "triangles" for a part that has 264, and every island count silently short.
    # The output still looked plausible, which is what made this worth a comment.
    idx = accessor(g, blob, prim['indices']) if 'indices' in prim \
        else list(range(len(pos) // 3))
    # weld: two triangles sharing a vertex position are one island
    key = {}
    tri_verts = []
    for t in range(len(idx) // 3):
        vs = []
        for k in range(3):
            v = idx[t * 3 + k]
            p = (round(pos[v * 3] / COMP), round(pos[v * 3 + 1] / COMP), round(pos[v * 3 + 2] / COMP))
            vs.append(key.setdefault(p, len(key)))
        tri_verts.append(vs)
    parent = list(range(len(tri_verts)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    seen = {}
    for t, vs in enumerate(tri_verts):
        for v in vs:
            if v in seen:
                ra, rb = find(seen[v]), find(t)
                if ra != rb:
                    parent[ra] = rb
            seen[v] = t
    groups = {}
    for t in range(len(tri_verts)):
        groups.setdefault(find(t), []).append(t)
    out = []
    for tris in groups.values():
        lo = [1e9] * 3
        hi = [-1e9] * 3
        for t in tris:
            for k in range(3):
                v = idx[t * 3 + k]
                for ax in range(3):
                    c = pos[v * 3 + ax]
                    lo[ax] = min(lo[ax], c)
                    hi[ax] = max(hi[ax], c)
        out.append((len(tris), lo, hi))
    return out


def gap(a, b):
    """Per-axis AABB separation. 0 on every axis means they overlap."""
    return max(a[2][ax] + EPS < b[1][ax] or b[2][ax] + EPS < a[1][ax] for ax in range(3)), \
        max(max(0.0, a[1][ax] - b[2][ax], b[1][ax] - a[2][ax]) for ax in range(3))


def audit(path):
    g, blob = read_glb(path)
    isl = []
    for m in g['meshes']:
        for prim in m['primitives']:
            isl += islands(g, blob, prim)
    if not isl:
        return None
    n = len(isl)
    parent = list(range(n))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for i in range(n):
        for j in range(i + 1, n):
            touching, _ = gap(isl[i], isl[j])
            if not touching:
                ra, rb = find(i), find(j)
                if ra != rb:
                    parent[ra] = rb
    comps = {}
    for i in range(n):
        comps.setdefault(find(i), []).append(i)

    # A component that is not the largest one is detached, whether it is one island or five.
    # Filtering to singletons — which gun-joint-audit.py does — is how build_hellion could
    # report "2 comps" and name nothing: a two-part floating subassembly is invisible.
    if len(comps) < 2:
        loose = []
    else:
        big = max(comps.values(), key=len)
        loose = []
        for members in comps.values():
            if members is big:
                continue
            # nearest neighbour of the whole component, and its combined box
            lo = [min(isl[i][1][k] for i in members) for k in range(3)]
            hi = [max(isl[i][2][k] for i in members) for k in range(3)]
            best = min((gap((0, lo, hi), isl[j])[1]
                        for j in range(n) if j not in members), default=None)
            loose.append((sum(isl[i][0] for i in members), best, lo, hi))

    # Near-misses: two islands that do NOT overlap but come within NEAR on every axis. These
    # are the ones that read as a crack at 2 m even though union-find calls the gun
    # connected — the same signal the source audit reports.
    near = []
    for i in range(n):
        for j in range(i + 1, n):
            touching, sep = gap(isl[i], isl[j])
            # `sep` must clear EPS or it is the sub-half-millimetre modelling seam between
            # two boxes that `touching` already forgave; without this floor every model
            # reports dozens of "0.0mm" near-misses and the signal is gone.
            if not touching and EPS <= sep < NEAR:
                near.append((sep, i, j))
    near.sort()
    return n, len(comps), loose, near


def fmt(v):
    return f'{v * 1000:+7.1f}'


print(f"{'model':<22}{'islands':>8}{'comps':>7}  findings (positions in mm, glTF axes)")
bad = 0
paths = sorted([p for d in DIRS if d.exists() for p in d.glob('*.glb')])
want = set(sys.argv[1:])
for path in paths:
    if want and not any(w in path.stem for w in want):
        continue
    r = audit(path)
    if r is None:
        continue
    n, comps, loose, near = r
    flag = ''
    if loose:
        flag += '  LOOSE ' + ', '.join(
            f'{t}t {("overlaps" if g == 0 else f"{g*1000:.1f}mm away")} '
            f'@ x{fmt(lo[0])} y{fmt(lo[1])} z{fmt(lo[2])}'
            for t, g, lo, _ in sorted(loose, key=lambda x: (x[1] if x[1] is not None else 9e9))
        )
    if near:
        flag += '  NEAR ' + ', '.join(
            f'{sep*1000:.1f}mm #{i}/#{j}' for sep, i, j in near[:4]
        ) + (f' (+{len(near)-4} more)' if len(near) > 4 else '')
    if loose:
        bad += 1
    print(f'{path.stem:<22}{n:>8}{comps:>7}{flag}')

print(f'\n{bad} model(s) with parts touching nothing. '
      'A clean result does NOT prove the joints are sound — see the header.')
sys.exit(0)