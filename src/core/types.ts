import * as THREE from 'three';
import type { SimulationState } from './worldContract.ts';

export interface PaintTextures {
  /** 512x512 seamless RGBA: R=periodic value noise, G/B=dNoise remapped [0,1], A=bristle breaks (§3.1) */
  curlData: THREE.DataTexture;
  /** 1024x1024 seamless brush relief: R=height, G=streaks, B=ridge, A=mask (§3.1) */
  brushRelief: THREE.CanvasTexture;
  /** 512x512 periodic Voronoi cell-edge distance for underwater caustics (§4.2) */
  causticsEdges: THREE.DataTexture;
  /** 1024x1024 painterly sand/yabbashah albedo, normal, roughness (§4.1) */
  sandAlbedo: THREE.CanvasTexture;
  sandNormal: THREE.DataTexture;
  sandRoughness: THREE.DataTexture;
  /** 1024x1024 painterly stone/sandstone albedo, normal, roughness (§4.1) */
  stoneAlbedo: THREE.CanvasTexture;
  stoneNormal: THREE.DataTexture;
  stoneRoughness: THREE.DataTexture;
  /** 512x512 soft radial glow / mist particle sprite */
  softParticle: THREE.CanvasTexture;
  /** 512x512 painted brush-stroke particle / foam sprite */
  brushParticle: THREE.CanvasTexture;
  dispose(): void;
}

export interface WorldSubsystem {
  group: THREE.Group;
  update(state: SimulationState, camera: THREE.PerspectiveCamera): void;
  dispose(): void;
}
