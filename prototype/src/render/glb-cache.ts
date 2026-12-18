import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Module-level cache of PARSED GLB scenes, keyed by URL.
 *
 * The DOS boot's loading screen preloads the warehouse's WebGL assets (the office
 * cot and the three guns) into this while the player is still at the prompt;
 * WarehouseRenderer then hands them over with takeGlb() instead of fetching and
 * parsing them on the spot. That is what makes the boot's loading screen real: it
 * does the network + parse work up front, and the dots track actual progress.
 *
 * Lives in render/ (not app/) so WarehouseRenderer can import it without breaking
 * the "render/ stays free of app/ imports" rule; the boot imports from here, which
 * is the allowed direction.
 *
 * Fail-soft: a failed load resolves to null and leaves the cache empty for that URL,
 * so the renderer falls back to loading it itself (and its grey-box fallback).
 */
const cache = new Map<string, THREE.Group>();
const pending = new Map<string, Promise<THREE.Group | null>>();
const loader = new GLTFLoader();

/**
 * Fetch + parse one GLB into the cache. Resolves to the scene, or null on failure
 * (never rejects — a missing asset must not hang the boot). Concurrent calls for the
 * same URL share a single load.
 */
export function preloadGlb(url: string): Promise<THREE.Group | null> {
  const hit = cache.get(url);
  if (hit) return Promise.resolve(hit);
  const inflight = pending.get(url);
  if (inflight) return inflight;
  const p = new Promise<THREE.Group | null>((resolve) => {
    loader.load(
      url,
      (gltf) => {
        cache.set(url, gltf.scene);
        pending.delete(url);
        resolve(gltf.scene);
      },
      undefined,
      () => {
        pending.delete(url);
        resolve(null);
      },
    );
  });
  pending.set(url, p);
  return p;
}

/**
 * Consume a preloaded scene: returns it and removes it from the cache, so each scene
 * is handed over exactly once (the renderer clones the guns per prop but adds the cot
 * directly, and consume-once keeps reuse unambiguous). Returns undefined when the boot
 * never preloaded this URL — the renderer then loads it itself, as before.
 */
export function takeGlb(url: string): THREE.Group | undefined {
  const hit = cache.get(url);
  if (hit !== undefined) cache.delete(url);
  return hit;
}

/** Debug/diagnostic: how many scenes are sitting in the cache right now. */
export function glbCacheSize(): number {
  return cache.size;
}