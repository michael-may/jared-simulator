import * as THREE from 'three';
import { GameState, Gun, Holster } from '../engine/types';

export interface NearbyTarget {
  kind: 'gun' | 'holster';
  id: string;
  label: string;
}

export const ROOM = { width: 30, depth: 20, height: 5 };
const PLAYER_HEIGHT = 1.7;
const MOVE_SPEED = 5; // units/sec
const INTERACT_RANGE = 2.5;

/**
 * Presentation-only Three.js layer for the warehouse.
 * Authoritative state lives in the engine; this renderer syncs meshes to it
 * and moves the first-person camera. No game rules here.
 */
export class WarehouseRenderer {
  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera!: THREE.PerspectiveCamera;

  private yaw = 0;
  private pitch = 0;
  private pos = new THREE.Vector3(0, PLAYER_HEIGHT, 8);
  private keys = new Set<string>();
  private gunMeshes = new Map<string, THREE.Group>();
  private holsterMeshes = new Map<string, THREE.Mesh>();

  private rafId = 0;
  private last = 0;
  locked = false;

  onLockChange: ((locked: boolean) => void) | null = null;

  constructor(private canvas: HTMLCanvasElement) {}

  init(): void {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene.background = new THREE.Color(0x1a1d24);
    this.scene.fog = new THREE.Fog(0x1a1d24, 10, 45);

    this.camera = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
    this.camera.rotation.order = 'YXZ';

    // lights — kept simple but shadow-capable so unlockable lighting later is a config change
    const hemi = new THREE.HemisphereLight(0x8899bb, 0x332211, 0.5);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffeecc, 1.2);
    sun.position.set(8, 12, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -20;
    sun.shadow.camera.right = 20;
    sun.shadow.camera.top = 20;
    sun.shadow.camera.bottom = -20;
    this.scene.add(sun);

    this.buildRoom();
    this.resize();
    window.addEventListener('resize', this.resize);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  start(): void {
    this.last = performance.now();
    const loop = (t: number): void => {
      const dt = Math.min((t - this.last) / 1000, 0.1);
      this.last = t;
      if (this.locked) this.movePlayer(dt);
      this.camera.position.copy(this.pos);
      this.camera.rotation.set(this.pitch, this.yaw, 0);
      this.renderer.render(this.scene, this.camera);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.resize);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.scene.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach(m => m.dispose());
      else mat?.dispose();
    });
    this.renderer.dispose();
  }

  requestLock(): void {
    this.canvas.requestPointerLock();
  }

  /** Sync meshes to authoritative engine state. */
  sync(state: GameState): void {
    for (const gun of state.guns) {
      let group = this.gunMeshes.get(gun.id);
      if (!group) {
        group = this.makeGunProp(gun);
        this.gunMeshes.set(gun.id, group);
        this.scene.add(group);
      }
      group.visible = !gun.pickedUp;
      // tint by rust: steel -> brown
      const body = group.getObjectByName('body') as THREE.Mesh | undefined;
      if (body) {
        const mat = body.material as THREE.MeshStandardMaterial;
        mat.color.setHex(0x9aa4ae).lerp(new THREE.Color(0x6b4a2b), gun.rust);
      }
    }
    for (const holster of state.holsters) {
      let mesh = this.holsterMeshes.get(holster.id);
      if (!mesh) {
        mesh = this.makeHolsterProp(holster);
        this.holsterMeshes.set(holster.id, mesh);
        this.scene.add(mesh);
      }
      mesh.visible = !holster.collected;
    }
  }

  /** Nearest interactable within range, or null. */
  nearby(state: GameState): NearbyTarget | null {
    let best: NearbyTarget | null = null;
    let bestDist = INTERACT_RANGE;
    for (const gun of state.guns) {
      if (gun.pickedUp) continue;
      const d = this.distXZ(gun.x, gun.z);
      if (d < bestDist) {
        bestDist = d;
        best = { kind: 'gun', id: gun.id, label: gun.name };
      }
    }
    for (const holster of state.holsters) {
      if (holster.collected) continue;
      const d = this.distXZ(holster.x, holster.z);
      if (d < bestDist) {
        bestDist = d;
        best = { kind: 'holster', id: holster.id, label: 'Holster' };
      }
    }
    return best;
  }

  // ---- internals ----

  private buildRoom(): void {
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.95 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.width, ROOM.depth), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(ROOM.width, ROOM.width, 0x555c66, 0x444a52);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.3;
    grid.position.y = 0.01;
    this.scene.add(grid);

    const wallMat = new THREE.MeshStandardMaterial({ color: 0x4a5160, roughness: 0.9 });
    const mkWall = (w: number, x: number, z: number, rotY: number): void => {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(w, ROOM.height), wallMat);
      wall.position.set(x, ROOM.height / 2, z);
      wall.rotation.y = rotY;
      this.scene.add(wall);
    };
    mkWall(ROOM.width, 0, -ROOM.depth / 2, 0);
    mkWall(ROOM.width, 0, ROOM.depth / 2, Math.PI);
    mkWall(ROOM.depth, -ROOM.width / 2, 0, Math.PI / 2);
    mkWall(ROOM.depth, ROOM.width / 2, 0, -Math.PI / 2);

    const ceil = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM.width, ROOM.depth),
      new THREE.MeshStandardMaterial({ color: 0x2a2e36 })
    );
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = ROOM.height;
    this.scene.add(ceil);

    // a few pillars for atmosphere
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x565e6b });
    for (const [x, z] of [[-8, 0], [8, 0], [0, -4]] as [number, number][]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.8, ROOM.height, 0.8), pillarMat);
      pillar.position.set(x, ROOM.height / 2, z);
      pillar.castShadow = true;
      this.scene.add(pillar);
    }
  }

  private makeGunProp(gun: Gun): THREE.Group {
    const group = new THREE.Group();
    // crate
    const crate = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 0.8, 1.2),
      new THREE.MeshStandardMaterial({ color: 0x7a5c3a, roughness: 0.9 })
    );
    crate.position.y = 0.4;
    crate.castShadow = true;
    crate.receiveShadow = true;
    group.add(crate);
    // gun on top
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.12, 0.18),
      new THREE.MeshStandardMaterial({ color: 0x9aa4ae, metalness: 0.7, roughness: 0.35 })
    );
    body.name = 'body';
    body.position.y = 0.87;
    body.castShadow = true;
    group.add(body);
    group.position.set(gun.x, 0, gun.z);
    return group;
  }

  private makeHolsterProp(holster: Holster): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.35, 0.5, 0.15),
      new THREE.MeshStandardMaterial({
        color: 0x8a4b25,
        emissive: 0x33160a,
        roughness: 0.8,
      })
    );
    mesh.position.set(holster.x, 0.9, holster.z);
    mesh.castShadow = true;
    return mesh;
  }

  private distXZ(x: number, z: number): number {
    return Math.hypot(this.pos.x - x, this.pos.z - z);
  }

  private movePlayer(dt: number): void {
    const forward = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const strafe = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    if (!forward && !strafe) return;

    const speed = MOVE_SPEED * dt;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // forward is -Z in camera space
    const dx = (-sin * forward + cos * strafe) * speed;
    const dz = (-cos * forward - sin * strafe) * speed;

    const hw = ROOM.width / 2 - 0.6;
    const hd = ROOM.depth / 2 - 0.6;
    this.pos.x = THREE.MathUtils.clamp(this.pos.x + dx, -hw, hw);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z + dz, -hd, hd);
  }

  private resize = (): void => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  private onPointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.canvas;
    this.onLockChange?.(this.locked);
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.locked) return;
    this.yaw -= e.movementX * 0.0022;
    this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.0022, -1.4, 1.4);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    this.keys.add(e.code);
  };
  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };
}