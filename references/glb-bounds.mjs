// glb-bounds.mjs — print a GLB's bounding box straight off its JSON chunk.
//
// WHAT: reads the .glb container's JSON chunk and prints the POSITION accessor min/max for
// every mesh, which is the model's true bounding box in **glTF axis space**. No three.js, no
// DOM, no dependencies — a GLB is an 8-byte header, then a JSON chunk, then a binary chunk, and
// the accessors already carry min/max, so this is ~15 lines of buffer reading.
//
// WHY IT EXISTS (T41, 2026-12-19): Blender is Z-up and glTF is Y-up, and the export remap is
// NOT the obvious one — it is `glTF.z = -blender.y` with `glTF.y = blender.z`. That sign cost two
// review rounds: the FG 42's left-side magazine was reported as "still on the wrong side" twice
// while sitting exactly where it belongs, because the debug turntable's camera sits at glTF +Z
// and therefore always shows the gun's RIGHT flank. Reasoning about which side a part is on from
// a rendered image is how that happens — the image cannot tell you its own handedness.
//
// HOW TO USE: `node references/glb-bounds.mjs path/to/model.glb [...]`
// Read the answer like this, for a gun built with +X = muzzle and +Z = up in Blender:
//   glTF X  == Blender X   -> the muzzle direction (muzzle positive, stock negative)
//   glTF Y  == Blender Z   -> UP (the model's height)
//   glTF Z  == -Blender Y  -> so glTF Z NEGATIVE is the gun's LEFT flank, positive is RIGHT.
// A part on the gun's left therefore shows up as a min asymmetry toward -Z. If Z spans, say
// -0.083..+0.028, the mass is on the LEFT and a camera at +Z is looking at the other side.
//
// GOTCHAS
// - Only POSITION accessors are read. That is the mesh's real extent; it excludes anything
//   moved at runtime by a parent transform.
// - Assumes little-endian (always true for GLB) and that mesh primitives carry POSITION, which
//   the glTF spec requires. Points/lines without POSITION are skipped, not crashed on.
// - min/max are optional in the spec; every exporter we use (Blender's) writes them. If one
//   does not, the accessor's `count` is all you get and the numbers will look like garbage.
import fs from 'fs';

for (const f of process.argv.slice(2)) {
  if (!fs.existsSync(f)) {
    console.log(`${f}: no such file`);
    continue;
  }
  const b = fs.readFileSync(f);
  const magic = b.readUInt32LE(0);
  if (magic !== 0x46546c67) {
    console.log(`${f}: not a GLB (magic ${magic.toString(16)})`);
    continue;
  }
  const jlen = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + jlen).toString('utf8'));
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let seen = 0;
  for (const m of j.meshes ?? []) {
    for (const p of m.primitives) {
      const a = j.accessors?.[p.attributes.POSITION];
      if (!a?.min) continue;
      seen++;
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], a.min[i]);
        hi[i] = Math.max(hi[i], a.max[i]);
      }
    }
  }
  const name = f.split('/').pop();
  if (!seen) {
    console.log(`${name}: no POSITION accessors with min/max found`);
    continue;
  }
  console.log(name);
  console.log(`  X ${lo[0].toFixed(3)} .. ${hi[0].toFixed(3)}   muzzle (+) / stock (-)`);
  console.log(`  Y ${lo[1].toFixed(3)} .. ${hi[1].toFixed(3)}   up`);
  console.log(`  Z ${lo[2].toFixed(3)} .. ${hi[2].toFixed(3)}   LEFT (-) / right (+)  <- glTF`);
}