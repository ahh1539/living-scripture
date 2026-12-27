import * as THREE from 'three';
import { DEG2RAD, lerp, smoothstep, TAU } from '../core/math.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { ground, type SimulationState } from '../core/worldContract.ts';
import { mergeSculptedParts } from '../core/sculptUtils.ts';
import { applyOilMaterial, OIL_PRESETS } from '../world/oilMaterials.ts';
import { ActorBatches, beginRig, drape, link, oval, painted, portrait, pose, sweep, point as V, veil } from './procession.ts';
const world=new THREE.Matrix4();
const sides=[-1,1];

// Equal-length two-link solve. The pole controls the elbow plane; neither
// shoulder nor wrist is inferred from a free-running arm animation.
function elbow(a: THREE.Vector3, b: THREE.Vector3, side: number, length: number) {
  const axis = V().subVectors(b,a),
    d = axis.length();
  axis.normalize();
  const pole = V(0.85 * side, -0.75, 0.12);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  return V().copy(a)
    .lerp(b, 0.5)
    .addScaledVector(pole, Math.sqrt(Math.max(0, length * length - d * d * 0.25)));
}

function hoop() {
  // The 65 mm dimension is the depth of the bent stave. Outer radius 210 mm.
  const stave = new THREE.LatheGeometry(
    [
      [0.191, -0.0325],
      [0.207, -0.0325],
      [0.21, -0.029],
      [0.21, 0.029],
      [0.207, 0.0325],
      [0.191, 0.0325],
      [0.191, -0.0325],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    32
  ).rotateX(Math.PI / 2);
  const parts: [THREE.BufferGeometry, number][] = [
    [stave, 0x94522e],
    [new THREE.TorusGeometry(0.201, 0.004, 3, 32).translate(0, 0, 0.033), 0xd3954b],
  ];
  for (let i = 0; i < 3; i++) {
    const angle = (i * TAU) / 3 + 0.3;
    parts.push([new THREE.BoxGeometry(0.025, 0.015, 0.071).translate(0.201, 0, 0).rotateZ(angle), 0x573822]);
  }
  return painted(parts);
}

function hand(grasp: boolean) {
  const parts: THREE.BufferGeometry[] = [oval(0, 0, 0, 0.044, 0.053, 0.022)];
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.018;
    parts.push(
      grasp
        ? sweep(
            [
              [x, 0.012, 0],
              [x, 0.043, 0.038],
              [x, 0.075, 0.045],
              [x, 0.092, 0.021],
            ],
            [0.011, 0.01, 0.008]
          )
        : sweep(
            [
              [x, 0.024, 0],
              [x * 1.12, 0.065, -0.005],
              [x * 1.2, 0.105 - 0.009 * Math.abs(i - 1), -0.012],
            ],
            [0.011, 0.009, 0.007]
          )
    );
  }
  parts.push(
    sweep(
      [
        [-0.03, 0, 0],
        [-0.055, 0.025, -0.012],
        [-0.06, 0.062, -0.017],
      ],
      [0.016, 0.013, 0.008]
    )
  );
  return mergeSculptedParts(parts);
}

export class MiriamSongSystem implements WorldSubsystem {
  readonly group = new THREE.Group();
  private readonly batches: ActorBatches;
  private readonly draw: (state: SimulationState) => void;
  constructor(textures: PaintTextures) {
    this.group.name = 'MiriamSongSystem';
    const b = (this.batches = new ActorBatches(this.group, textures));
    const dress = b.batch('Bone linen', drape(false, true), 9, 'robe',true);
    const mantle = b.batch('Folded mantles', drape(true, true), 9, 'robe');
    const head = b.batch('Singers', portrait(), 9, 'skin',true);
    const wrap = b.batch('Crown wraps', veil(true), 9, 'robe');
    const silver = b.batch(
      'Miriam temple strand',
      sweep(
        [
          [0.054, 0.109, 0.068],
          [0.089, 0.064, 0.056],
          [0.091, -0.013, 0.05],
          [0.107, -0.109, 0.032],
          [0.098, -0.18, 0.015],
        ],
        [0.009, 0.014, 0.009, 0.005]
      ),
      1,
      'robe'
    );
    const sleeve = b.batch(
      'Gathered sleeves',
      mergeSculptedParts([
        oval(0, -0.023, 0, 0.096, 0.281, 0.091),
        sweep(
          [
            [0, 0, 0],
            [0, 0.45, 0.009],
            [0, 1, 0],
          ],
          [0.082, 0.095, 0.084, 0.076, 0.065, 0.078, 0.062],
          undefined,
          7,
          5
        ),
      ]),
      18,
      'robe',true
    );
    const arm = b.batch(
      'Forearms',
      sweep(
        [
          [0, -0.08, 0],
          [0, 0.4, 0.006],
          [0, 1, 0],
        ],
        [0.049, 0.054, 0.046, 0.034, 0.029],
        undefined,
        6
      ),
      18,
      'skin',true
    );
    const strikingHand = hand(false);
    strikingHand.computeBoundingBox();
    // Use the actual sculpt's pad depth so the innermost vertex lands on
    // the hide plane even if the hand tessellation changes.
    const hidePlane = 0.029;
    const contactZ = hidePlane - strikingHand.boundingBox!.min.z;
    const palm = b.batch('Striking hands', strikingHand, 9, 'skin');
    const grip = b.batch('Rim grips', hand(true), 9, 'skin');
    const feet = b.batch('Dancing feet', oval(0, 0.046, 0.025, 0.068, 0.046, 0.134), 18, 'wood');
    const rim = b.batch('Bent wooden toph', hoop(), 9, 'wood');
    const hideMat = new THREE.MeshStandardMaterial({
      color: 0xf4d3a0,
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide,
      roughness: 0.79,
      emissive: 0xffaf51,
      depthWrite: false,
    });
    applyOilMaterial(hideMat, textures.brushRelief, OIL_PRESETS.skin);
    const hide = b.batch(
      'Stretched hide',
      new THREE.CircleGeometry(0.194, 48).translate(0, 0, hidePlane),
      9,
      hideMat,true
    );
    const robes = [0xe8d5ac, 0x995642, 0x34546d, 0x737753, 0x654050, 0xd0b68a, 0x6b4733, 0xb06647, 0x36536f];
    const shawls = [0x652e4a, 0xd0b68a, 0xc98c36, 0x654050, 0xe3cba6, 0x737753, 0xd0b68a, 0xc98c36, 0x654050];
    const skins = [0xb27651, 0x995739, 0xba7853, 0x895338, 0xb67b57, 0x995f40, 0x824e33, 0xaa6845, 0x995d41];
    this.draw = (state) => {
      hideMat.emissiveIntensity = 0.04 + 0.31 * state.dawn;
      for (let j = 0; j < 9; j++) {
        beginRig();
        const lead = j === 0,
          i = j - 1;
        const x = lead ? -5.6 : -8 + 1.55 * i,
          s = lead ? 222 : 224 + 1.6 * Math.sin((Math.PI * i) / 7);
        const start = 18 + (lead ? 0 : i % 2 === 0 ? 1.4 : 2.8);
        const lift = state.closeActive ? smoothstep(start, start + (lead ? 2 : 1.8), state.closeTime) : 0;
        const cycle = (TAU * state.t) / 3.2 + j * 0.87,
          move = lift * (state.reducedMotion ? 0.2 : 1);
        const sway = Math.sin(cycle) * move,
          beat = cycle * 2 + 0.5;
        const tap = Math.max(0, Math.cos(beat)) ** 5;
        const rebound = 4 * DEG2RAD * Math.max(0, Math.cos(beat - 0.29)) ** 7 * move;
        const h = lead ? 1.025 : 0.99 + 0.008 * ((j * 5) % 8),
          w = lead ? 1.04 : 0.9 + 0.026 * ((j * 3) % 8);
        const root = pose(null, x, ground(x, s), -s, 0, Math.atan2(-x, s - 210));
        for (const side of sides) {
          const heel = 0.052 * Math.max(0, side * Math.sin(2 * cycle)) * move;
          feet(
            pose(
              root,
              side * (lead ? 0.155 : 0.108),
              heel,
              side * (lead ? 0.112 : 0.062),
              heel * 7,
              side * 0.17
            ),
            0x683e26
          );
        }
        const bob = 0.018 * move * Math.abs(Math.sin(2 * cycle)) + 0.004 * Math.sin(state.t * 1.7 + j);
        const body = pose(root, 0.029 * sway, bob, 0, 0, 0.12 * sway, -0.032 * sway, w, h, 1);
        dress(body, robes[j]);
        mantle(body, shawls[j]);
        const face = pose(
          body,
          0,
          1.57,
          0.012,
          -0.13 * lift,
          lead ? -0.1 * sway : 0.21 * Math.sin(j + cycle * 0.5),
          0.04 * sway
        );
        head(face, skins[j]);
        wrap(face, shawls[j]);
        if (lead) silver(face, 0xe1dbcd);

        // Drum and hands share an unscaled frame. Lift stays in metres above
        // ground even while the dancer breathes, turns and shifts her weight.
        const drum = pose(
          root,
          lerp(0.21, 0.124, lift) + 0.066 * sway,
          lerp(1.045, 2.14, lift),
          0.27 + 0.115 * Math.sin(Math.PI * lift) - 0.09 * lift,
          -14 * DEG2RAD * lift + rebound,
          0.09 * sway,
          0.055 * sway
        );
        rim(drum);
        hide(drum);
        const left = pose(drum, 0, -0.258, 0);
        const recoil = (1 - tap) * move;
        const right = pose(
          drum,
          -0.094 - 0.11 * recoil,
          -0.137 - 0.063 * recoil,
          contactZ + 0.076 * recoil,
          0,
          0,
          -0.44
        );
        grip(left, skins[j]);
        palm(right, skins[j]);
        for (const side of sides) {
          const shoulder = V(side * 0.175, 1.354 + 0.063 * lift, 0.025).applyMatrix4(body);
          const wrist = V(0, -0.018, 0).applyMatrix4(side === 1 ? left : right);
          const joint = elbow(shoulder, wrist, side, 0.354 * h);
          sleeve(link(world, shoulder, joint), shawls[j]);
          arm(link(world, joint, wrist), skins[j]);
        }
      }
    };
  }
  update(state: SimulationState, camera: THREE.PerspectiveCamera) {
    this.group.visible = state.phase !== 'hub' && Math.hypot(camera.position.x+5.6,camera.position.z+222)<=120;
    if (!this.group.visible) return;
    this.batches.reset();
    this.draw(state);
    this.batches.flush();
  }
  dispose() {
    this.batches.dispose();
  }
}
