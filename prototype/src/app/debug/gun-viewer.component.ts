import {
  AfterViewInit,
  Component,
  OnDestroy,
  ViewChild,
  ElementRef,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import * as THREE from 'three';
import { preloadGlb } from '../../render/glb-cache';
import { GUN_ARCHETYPES, PLACEHOLDER_MODELS } from '../../render/gun-catalog';
import { GUN_CONTENT } from '../../engine/gun-content';
import { EngineService } from '../engine.service';

/** One row the viewer can put on the turntable: a catalog entry or a placeholder. */
interface ViewerItem {
  id: string;
  label: string;
  url: string;
  /** The silhouette note, or null for a placeholder. */
  tell: string | null;
  /**
   * The `guns.json` entry this model can be dropped AS, or null if it has none.
   *
   * The two catalogs do not have the same keys: content ids are `fn_p90`/`fn_ps90` while
   * archetype ids are `p90`/`ps90`, and the archetypes also carry three placeholders
   * (`pistol`/`shotgun`/`ar15`) and the holster that content never issues. The warehouse
   * resolves a prop through `GUN_CONTENT` (`catalogStem()`), so a drop can only be
   * honoured for ids content actually knows — matching by name or stem would silently
   * produce the wrong gun.
   */
  contentId: string | null;
}

/**
 * Turntable inspector for the GLB assets (T39).
 *
 * WHY: the eight real gun models from T29–T36 are built, exported and fetching with a
 * 200 — and have never been seen. Nothing in the game spawns them (T38 owns that), so
 * the only way to answer "does the Mosin read as a Mosin" was to open Blender. This puts
 * all nine of them, plus the three placeholders, on a spinny pedestal in the debug panel.
 *
 * It reads GLBs through `preloadGlb` and CLONES the result. `takeGlb` would be the wrong
 * call even though it is the cache's other front door: it is consume-once, so a viewer
 * click would empty the entry the boot preloaded and make the warehouse fetch and parse
 * the asset a second time on arrival.
 */
@Component({
  selector: 'app-gun-viewer',
  imports: [CommonModule],
  templateUrl: './gun-viewer.component.html',
  styleUrl: './gun-viewer.component.scss',
})
export class GunViewerComponent implements AfterViewInit, OnDestroy {
  readonly items: ViewerItem[] = [
    ...GUN_ARCHETYPES.map((a) => ({
      id: a.id,
      label: a.label,
      url: a.url,
      tell: a.tell,
      contentId: GUN_CONTENT.some((c) => c.id === a.id) ? a.id : null,
    })),
    ...PLACEHOLDER_MODELS.map((p) => ({
      id: p.id,
      label: p.label,
      url: p.url,
      tell: null,
      contentId: null,
    })),
  ];

  readonly selectedId = signal<string>(GUN_ARCHETYPES[0].id);
  /** Auto-rotate. Held while dragging, and switchable off to hold a pose. */
  // HELD by default, not auto-spinning. The turntable's job here is answering "is this part
  // on the left or the right?", and a live spin makes that unanswerable twice over: the pose
  // is never still long enough to look at, and any label naming a flank is stale within a
  // second. Spin is one click away for anyone who wants the full circuit.
  readonly spinning = signal(false);
  /** Which flank the camera is on, in GLB axis terms. See `flip()` for why this exists. */
  readonly facing = signal<'right' | 'left'>('right');
  readonly status = signal<string>('loading…');
  /**
   * Fouling for a dropped model. `debugDropGun` takes any value, and the stages are what
   * the rust nodules and the stink motes hang off, so being able to drop one straight at
   * stage 2 is the fastest way to look at the T47 dressing in the room it will be seen in.
   */
  readonly FOUL_PRESETS = [
    { label: 'clean', v: 0 },
    { label: 'stage 1', v: 0.3 },
    { label: 'stage 2', v: 0.85 },
  ];
  readonly foulIdx = signal(0);

  @ViewChild('stage', { static: true }) stage!: ElementRef<HTMLCanvasElement>;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 2, 0.01, 100);
  private pivot = new THREE.Group();
  private shown: THREE.Object3D | null = null;
  private frame = 0;
  private drag: { x: number; y: number } | null = null;
  /** Everything above the flank line in the readout; see `writeStatus`. */
  constructor(private readonly engine: EngineService) {}

  private baseStatus = '';
  private disposed = false;
  private ro: ResizeObserver | null = null;

  get selected(): ViewerItem {
    return this.items.find((i) => i.id === this.selectedId()) ?? this.items[0];
  }

  select(id: string): void {
    if (this.selectedId() === id) return;
    this.selectedId.set(id);
    void this.show(id);
  }

  /** Cycle the fouling preset a drop will use. */
  cycleFoul(): void {
    this.foulIdx.update((i) => (i + 1) % this.FOUL_PRESETS.length);
  }

  /**
   * Put the selected model on the floor at the player's feet, for real — not on the
   * turntable. This is the route for looking at a gun in the room it will actually be
   * seen in, under the warehouse's own light, at the scale `GUN_SCALE` gives it, with
   * fouling dressing attached.
   *
   * The engine command refuses rather than guessing a position: `GameState.playerX` is
   * only set once the warehouse is entered, and dropping "somewhere" would be worse than
   * saying why it could not.
   */
  drop(): void {
    const item = this.selected;
    if (item.contentId === null) {
      this.status.set(
        `${item.label} has no guns.json entry (the archetype ids and the content ids are not ` +
          `the same keys), so it cannot be dropped — only displayed.`,
      );
      return;
    }
    const foul = this.FOUL_PRESETS[this.foulIdx()].v;
    const r = this.engine.dispatch({ type: 'debugDropGun', contentId: item.contentId, fouling: foul });
    this.status.set(r.ok ? `${item.label} dropped at your feet, fouling ${foul}.` : `${r.message}`);
  }

  ngAfterViewInit(): void {
    const canvas = this.stage.nativeElement;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setClearColor(0x000000, 0); // transparent: the panel shows through

    // Flat two-light setup. One directional light leaves the underside of a side-profile
    // silhouette as a black shape, which is exactly the read this viewer checks for — so
    // the fill comes from below as well as above.
    this.scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x40382c, 1.5));
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(0.6, 1.2, 1.6);
    const fill = new THREE.DirectionalLight(0xffffff, 0.7);
    fill.position.set(-0.8, -0.5, 0.9);
    this.scene.add(key, fill, this.pivot);

    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('pointerleave', this.onUp);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    this.loop();
    void this.show(this.selectedId());
  }

  private readonly onDown = (e: PointerEvent): void => {
    this.drag = { x: e.clientX, y: e.clientY };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.drag) return;
    this.pivot.rotation.y += (e.clientX - this.drag.x) * 0.012;
    this.pivot.rotation.x += (e.clientY - this.drag.y) * 0.012;
    // Clamp the tilt so the model can never be turned upside-down under itself.
    this.pivot.rotation.x = Math.max(-1.2, Math.min(1.2, this.pivot.rotation.x));
    this.drag = { x: e.clientX, y: e.clientY };
  };

  private readonly onUp = (): void => {
    this.drag = null;
  };

  toggleSpin(): void {
    this.spinning.set(!this.spinning());
    this.writeStatus();
  }

  /**
   * Turn the model to show the OTHER flank at three-quarter.
   *
   * This is not a convenience, it is the answer to a bug that cost two review rounds. The
   * export remaps Blender's Z-up to glTF's Y-up, and that remap is `glTF.z = -blender.y`
   * (verified off the FG 42's accessor min/max: Blender y -0.028..+0.081 comes out as glTF
   * z -0.083..+0.028 — mirrored). The camera here sits at +Z looking down -Z, so the
   * DEFAULT pose is looking at the gun's RIGHT flank, always. Every left-flank feature is
   * therefore hidden behind the receiver on first load — which is how the FG 42's left-side
   * magazine got reported as "still wrong" twice while sitting exactly where it belongs.
   *
   * Dragging also reaches the far side, but only by fighting a live auto-spin, and a part
   * that reads as absent for three seconds reads as missing.
   */
  flip(): void {
    this.spinning.set(false);
    const toLeft = this.facing() === 'right';
    this.facing.set(toLeft ? 'left' : 'right');
    // ABSOLUTE poses, and THREE-QUARTER rather than dead-on. A side-mounted part is nearly
    // invisible in a flank view: you see its face, foreshortened to a rectangle, which is
    // exactly how the FG 42's magazine kept reading as "a block under the receiver". A ¾
    // shows the protrusion. These two are mirror images: θ=0.55 puts the right flank toward
    // the camera, θ=π-0.55 the left. The small X tilt adds a little top-down so depth reads.
    this.pivot.rotation.set(0.18, toLeft ? Math.PI - 0.55 : 0.55, 0);
    this.pivot.updateMatrixWorld(true);
    this.writeStatus();
  }

  /**
   * The readout is composed, not stored whole: the flank line has to track `facing`, and a
   * status written once in `show()` goes stale the moment the model is turned. (It did — the
   * first version of this button left the label reading "right" while showing the left.)
   */
  private writeStatus(): void {
    // Naming the flank out loud: "is this part on the left?" is otherwise unanswerable from
    // the image, because the default pose is the right flank and nothing says so.
    this.status.set(
      this.baseStatus +
        (this.spinning()
          ? 'auto-spinning — stop it to hold a side, or flip'
          : `showing the gun's ${this.facing()} flank at ¾ — drag to rotate, or flip`),
    );
  }

  private readonly loop = (): void => {
    this.frame = requestAnimationFrame(this.loop);
    if (this.spinning() && !this.drag) this.pivot.rotation.y += 0.008;
    this.renderer?.render(this.scene, this.camera);
  };

  /** Put one asset on the turntable, framed to its own bounding box. */
  private async show(id: string): Promise<void> {
    const item = this.items.find((i) => i.id === id);
    if (!item) return;
    this.status.set('loading…');
    const gltf = await preloadGlb(item.url);
    if (this.disposed) return; // the panel closed while we were fetching
    if (!gltf) {
      this.status.set(`LOAD FAILED — ${item.url} did not fetch or parse.`);
      return;
    }

    this.clearShown();
    // Reset the spin BEFORE measuring. `Box3.setFromObject` returns a WORLD-space box, so
    // measuring a model that has already been turned by the auto-spin returns the size of
    // its rotated envelope — the Mosin measured 33 cm long and 122 cm deep because the
    // pivot was mid-turn. Centering off that box put the model off-centre as well, which
    // is why the first asset looked right and every one after it did not.
    this.pivot.rotation.set(0, 0, 0);
    // Clone: the cached scene is the one the warehouse is handed, so a transform applied
    // here would be applied there too.
    const model = gltf.clone(true);
    this.pivot.add(model);
    this.shown = model;

    // And force the matrices. Writing `rotation` only marks it dirty — `matrixWorld` still
    // holds the old spin until something walks the scene graph, which in the render loop
    // happens LATER. Without this the reset above is a no-op as far as the box is concerned
    // and every model still measured rotated (Mosin: X 29.6 / Z 122.9, swapped).
    this.pivot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    // Centre on the bounding box, NOT on the origin: a gun's origin sits at the grip
    // base, so spinning about the origin swings a Mosin's muzzle through a wide arc
    // instead of turning it in place.
    model.position.sub(box.getCenter(new THREE.Vector3()));

    // Fit the SCREEN extents, not the longest 3D dimension. Every gun is long along +X
    // and the camera looks down −Z, so the length is screen-WIDTH and fitting the max
    // dimension pushed the camera so far back that a Mosin filled a fifth of the frame.
    // Vertical and horizontal are fitted separately because the panel is ~2:1.
    const halfV = Math.tan((this.camera.fov * Math.PI) / 360);
    const needV = (size.y * 0.5) / halfV;
    const needH = (size.x * 0.5) / (halfV * Math.max(0.2, this.camera.aspect));
    const dist = Math.max(needV, needH) * 1.25;
    const reach = size.length() * 0.5;
    this.camera.position.set(0, 0, dist);
    this.camera.near = Math.max(0.001, dist - reach * 1.5);
    this.camera.far = dist + reach * 1.5;
    this.camera.updateProjectionMatrix();

    // Display pose, applied AFTER measuring. The reset at the top of this method has to
    // survive until `Box3.setFromObject` runs — measuring a ¾-rotated model returns its
    // rotated envelope, which is the T39 bug. Now that the box is taken, turn it to the
    // same three-quarter `flip()` uses, so the readout's "¾" is true on first load too.
    this.facing.set('right');
    this.pivot.rotation.set(0.18, 0.55, 0);
    this.pivot.updateMatrixWorld(true);

    this.baseStatus = `${this.measure(size)}\n` + (item.tell ? `${item.tell}\n` : '');
    this.writeStatus();
  }

  /**
   * Dims in cm + triangle count, read off the loaded GLB rather than typed into the
   * catalog: a number in a comment goes stale the moment someone edits a mesh, and
   * comparing the eight models is the whole point of having them side by side.
   */
  private measure(size: THREE.Vector3): string {
    let tris = 0;
    let meshes = 0;
    this.shown?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshes++;
      const g = m.geometry;
      // Bracket access: `attributes` is an index signature and TS4111 refuses dot access
      // (the same gotcha as the index-signature window props in AGENTS.md).
      tris += g.index ? g.index.count / 3 : g.attributes['position'].count / 3;
    });
    // Axis letters, not L/H/W: the catalog's convention is +X = muzzle, and the holster
    // is the one asset that is long on Y, so "length" would name the wrong axis for it.
    const cm = (v: number) => (v * 100).toFixed(1);
    return (
      `X ${cm(size.x)} · Y ${cm(size.y)} · Z ${cm(size.z)} cm\n` +
      `${Math.round(tris).toLocaleString()} tris · ${meshes} mesh${meshes === 1 ? '' : 'es'}`
    );
  }

  /**
   * Remove the current model WITHOUT disposing its geometry or materials. `clone()`
   * shares both with the cached scene, so a `dispose()` here would blank every other
   * viewer of that asset — including the warehouse's, which may already have drawn it.
   * This is the one cleanup that must not happen.
   */
  private clearShown(): void {
    if (!this.shown) return;
    this.pivot.remove(this.shown);
    this.shown = null;
  }

  private resize(): void {
    const canvas = this.stage?.nativeElement;
    if (!canvas || !this.renderer) return;
    const w = canvas.clientWidth || 236;
    const h = canvas.clientHeight || 140;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  ngOnDestroy(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.ro?.disconnect();
    const c = this.stage?.nativeElement;
    if (c) {
      c.removeEventListener('pointerdown', this.onDown);
      c.removeEventListener('pointermove', this.onMove);
      c.removeEventListener('pointerup', this.onUp);
      c.removeEventListener('pointercancel', this.onUp);
      c.removeEventListener('pointerleave', this.onUp);
    }
    this.clearShown();
    this.renderer?.dispose();
    this.renderer = null;
  }
}