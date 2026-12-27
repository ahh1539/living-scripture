import * as THREE from 'three';
import { DEG2RAD, lerp, smoothstep, TAU } from '../core/math.ts';
import type { PaintTextures, WorldSubsystem } from '../core/types.ts';
import { chariotPose, createChariotPoseScratch, createInitialSimulationState, PURSUIT, floodAt, ground, type SimulationState } from '../core/worldContract.ts';
import { buildOrganicLoft, mergeSculptedParts } from '../core/sculptUtils.ts';
import {
  ActorBatches,
  drape,
  link,
  painted,
  beginRig, point, matrix,
  pose,
  sample,
  sweep,
  V,
} from './procession.ts';

const wings = [-28,-20,-12.5,12.5,20,28], sides=[-1,1], R = 0.56;
const world=new THREE.Matrix4();
const bronze = 0xa5713f,
  hide = 0x94613a,
  cedar = 0x58321e,
  ink = 0x20191f;
type Part = [THREE.BufferGeometry, number];
const rod = (r: number, length: number) => new THREE.CylinderGeometry(r, r, length, 4,1,true);

function wheel() {
  const parts: Part[] = [
    [new THREE.TorusGeometry(R - 0.036, 0.036, 4, 16).rotateY(Math.PI / 2), bronze],
    [rod(0.089, 0.237).rotateZ(Math.PI / 2), bronze],
  ];
  for (let k = 0; k < 6; k++)
    parts.push([
      new THREE.CylinderGeometry(.018,.032,.47,3,1,true)
        .translate(0, 0.288, 0)
        .rotateX((k * TAU) / 6),
      0xbf854e,
    ]);
  return painted(parts);
}

function carriage() {
  const parts: Part[] = [
    [new THREE.BoxGeometry(1.5, 0.085, 0.99).translate(0, 0.612, 0), cedar],
    [new THREE.BoxGeometry(1.46, 0.022, 0.965).translate(0, 0.664, 0), hide],
    [rod(0.021, 2.72).translate(-0.65, 1.99, 0.26), cedar],
    [rod(0.022, 2.86).translate(0.56, 2.08, -0.21), cedar],
    [
      sweep(
        [
          [0.56, 3.47, -0.21],
          [0.56, 3.56, -0.21],
          [0.56, 3.83, -0.21],
        ],
        [0.019, 0.062, 0.031, 0.003],
        [0.012, 0.026, 0.01, 0.002]
      ),
      bronze,
    ],
  ];
  const rail = new THREE.CatmullRomCurve3([
    V(-0.737, 1.16, 0.38),
    V(-0.737, 1.49, -0.16),
    V(-0.43, 1.54, -0.48),
    V(0.43, 1.54, -0.48),
    V(0.737, 1.49, -0.16),
    V(0.737, 1.16, 0.38),
  ]);
  const panel = new THREE.PlaneGeometry(1, 1, 10, 2),
    p = panel.attributes.position;
  for (let j = 0; j <= 2; j++)
    for (let i = 0; i <= 10; i++) {
      const a = rail.getPoint(i / 10),
        f = j / 2;
      p.setXYZ(j * 11 + i, a.x * (1 - 0.08 * f), lerp(a.y, 0.65, f), a.z + 0.017 * Math.sin(f * Math.PI));
    }
  panel.computeVertexNormals();
  parts.push([panel, hide], [new THREE.TubeGeometry(rail, 10, 0.035, 3), 0xe0b070]);
  return painted(parts);
}

function riders(armour: boolean) {
  const parts: Part[] = [];
  for (const d of [-1, 1]) {
    const x = 0.31 * d;
    if (armour) {
      parts.push(
        [
          sweep(
            [
              [x, 1.49, 0.03],
              [x, 1.83, -0.018],
              [x, 2.066, -0.047],
            ],
            [0.16, 0.157, 0.19, 0.22, 0.223, 0.103],
            [0.127, 0.119, 0.14, 0.144, 0.124, 0.086],
            5,
            3
          ),
          d === 1 ? bronze : 0xc39a57,
        ],
        [new THREE.CylinderGeometry(.085,.127,.16,6).translate(x,2.27,-.03), d === 1 ? bronze : ink]
      );
    } else {
      for (const side of [-1, 1]) {
        const hand =
          d === 1
            ? V(side === 1 ? 0.56 : 0.15, side === 1 ? 2.15 : 1.56, side === 1 ? -0.21 : -0.46)
            : V(x + side * 0.142, 1.667, -0.518);
        parts.push(
          [
            sweep(
              [
                [x + 0.084 * side, 1.42, 0.04],
                [x + 0.11 * side, 1.052, -0.055],
                [x + 0.135 * side, 0.718, 0.048 * side],
              ],
              [0.092, 0.084, 0.062, 0.07, 0.042],undefined,3,2
            ),
            0x98593e,
          ],
          [
            sweep(
              [
                [x + 0.173 * side, 1.955, -0.02],
                [x + 0.246 * side, 1.72, -0.147],
                [hand.x, hand.y, hand.z],
              ],
              [0.081, 0.077, 0.056, 0.062, 0.036],undefined,4,2
            ),
            0xa66542,
          ],
        );
      }
      parts.push(
        [
          sweep(
            [
              [x, 2.035, -0.05],
              [x, 2.162, -0.06],
              [x, 2.291, -0.034],
            ],
            [0.056, 0.095, 0.1, 0.072],
            [0.075, 0.114, 0.113, 0.065]
          ),
          0xa76342,
        ],
      );
    }
  }
  return painted(parts);
}

function stallion() {
  // Transport the rib ellipses from breastbone to dock. Narrow waist, high
  // withers and paired gluteal masses give distinct front and rear outlines.
  const trunk = buildOrganicLoft(
    [
      V(0, -0.028, -0.84),
      V(0, 0.057, -0.55),
      V(0, 0, -0.13),
      V(0, 0.031, 0.33),
      V(0, 0.066, 0.64),
      V(0, 0.04, 0.86),
    ],
    (t) => ({
      a: sample([0.104, 0.282, 0.321, 0.342, 0.32, 0.283, 0.3, 0.287, 0.088], t),
      b: sample([0.172, 0.407, 0.428, 0.402, 0.381, 0.33, 0.382, 0.346, 0.095], t),
      keel: -0.047,
      square: 0.027,
    }),
    { sides: 8, rows: 8 }
  );
  return trunk;
}

function headAndNeck() {
  const parts = [
    sweep(
      [
        [0, 0.015, 0],
        [0, 0.3, -0.088],
        [0, 0.611, -0.242],
        [0, 0.726, -0.467],
      ],
      [0.244, 0.241, 0.207, 0.17, 0.133, 0.115],
      [0.331, 0.326, 0.274, 0.208, 0.151, 0.11],
      6,
      5
    ),
    sweep(
      [
        [0, 0.754, -0.384],
        [0, 0.693, -0.555],
        [0, 0.516, -0.737],
        [0, 0.374, -0.923],
        [0, 0.318, -0.987],
      ],
      [0.092, 0.146, 0.137, 0.107, 0.084, 0.097, 0.076],
      [0.089, 0.18, 0.176, 0.119, 0.097, 0.113, 0.066],
      6,
      5
    ),
  ];
  for (const d of [-1, 1])
    parts.push(
      sweep(
        [
          [d * 0.071, 0.806, -0.438],
          [d * 0.094, 0.914, -0.44],
          [d * 0.117, 1.002, -0.466],
        ],
        [0.026, 0.046, 0.032, 0.003],
        [0.053, 0.055, 0.035, 0.004],3,2
      )
    );
  return mergeSculptedParts(parts);
}
function bridle() {
  const parts: Part[] = [];
  for (const d of [-1, 1]) {
    parts.push(
      [
        sweep(
          [
            [0.086 * d, 0.837, -0.411],
            [0.148 * d, 0.579, -0.55],
            [0.105 * d, 0.386, -0.894],
          ],
          [0.016, 0.019, 0.013],undefined,3,2
        ),
        hide,
      ],
    );
  }
  parts.push([rod(.106,.031).rotateX(1).translate(0,.405,-.878),hide]);
  return painted(parts);
}
function locks(tail: boolean) {
  const parts = [];
  for (let i = 0; i < 2; i++) {
    const d = i % 2 ? 1 : -1,
      u = i;
    const y = 0.763 - 0.54 * u,
      z = -0.36 + 0.86 * u - 0.27 * u * u;
    parts.push(
      tail
        ? sweep(
            [
              [0, 0, 0],
              [d * 0.046, -0.119, 0.235],
              [d * 0.072, -0.413, 0.38],
              [d * 0.155 * u, -0.73 + 0.21 * u, 0.514 + 0.17 * u],
            ],
            [0.045, 0.058, 0.047, 0.023, 0.003],
            undefined,
            3,2
          )
        : sweep(
            [
              [0, y, z],
              [0.036 * d, y + 0.062, z + 0.065],
              [0.093 * d, y - 0.015, z + 0.17],
              [0.124 * d, y - 0.209, z + 0.242],
            ],
            [0.044, 0.052, 0.044, 0.022, 0.003],
            undefined,
            3,2
          )
    );
  }
  return mergeSculptedParts(parts);
}

export class EgyptChariotsSystem implements WorldSubsystem {
  readonly group = new THREE.Group();
  private readonly batches: ActorBatches;
  private readonly animate: (state: SimulationState, camera: THREE.PerspectiveCamera) => void;
  constructor(textures: PaintTextures) {
    this.group.name = 'EgyptChariotsSystem';
    const b = (this.batches = new ActorBatches(this.group, textures, true));
    const bearer = b.batch(
      'Ridge host',
      painted([
        [drape(false,false,3,5),0x352738],
        [new THREE.SphereGeometry(1,4,3).scale(.12,.158,.115).translate(0,1.55,0),0x975a40],
        [new THREE.CylinderGeometry(.1,.148,.147,5,1,true).translate(0,1.64,0),0xb07a48],
        [rod(.066,.34).rotateZ(.92).translate(.209,1.21,-.084),0x71433a],
      ]),
      116,
      'robe',
      false
    );
    // Merge all 5 identical unit-cylinder wood batches (pole, brand, trace, shaft, girth) into 1 draw.
    const woodRods = b.batch('Wooden poles and traces', rod(1, 1).translate(0, 0.5, 0), 254, 'wood', false);
    const pole = (m: THREE.Matrix4, color?: number) => woodRods(m.scale(point(0.021, 1, 0.021)), color);
    const flame = b.batch(
      'Ember torches',
      sweep(
        [
          [0, 0, 0],
          [0.023, 0.151, 0],
          [-0.047, 0.365, 0.076],
        ],
        [0.057, 0.097, 0.07, 0.003],undefined,3,2
      ),
      48,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff5729).multiplyScalar(4), toneMapped: false }),
      false
    );
    const dust = b.batch(
      'Ridge and hoof dust',
      new THREE.PlaneGeometry(),
      42,
      new THREE.MeshBasicMaterial({
        map: textures.softParticle,
        transparent: true,
        opacity: 0.31,
        depthWrite: false,
      }),
      false
    );
    const grit = b.batch(
      'EgyptWheelMudSpray',
      new THREE.PlaneGeometry(),
      432,
      new THREE.MeshBasicMaterial({
        color: 0x422e25,
        map: textures.brushParticle,
        transparent: true,
        opacity: 0.91,
        depthWrite: false,
      }),
      false
    );
    const wheels = b.batch('Six spoke bronze tyres', wheel(), 36, 'bronze');
    const deck = b.batch('Curved hide rails and spears', carriage(), 18, 'wood');
    const axle = b.batch('Axle', rod(0.046, 1.93).rotateZ(Math.PI / 2), 18, 'bronze');
    const crew = b.batch('Drivers and spearmen', riders(false), 18, 'skin');
    const armour = b.batch('Bound cuirasses', riders(true), 18, 'bronze');
    const kilts = b.batch('Kilt pleats', drape(false,false,4,10).scale(1, 0.34, 1).translate(0, 1.111, 0), 36, 'robe');
    const pennant = new THREE.PlaneGeometry(1, 1, 5, 1),
      p = pennant.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) + 0.5;
      p.setXYZ(i, 0.071 * Math.sin(8 * u), p.getY(i) * (0.335 - 0.289 * u) - 0.087 * u, 0.93 * u);
    }
    pennant.computeVertexNormals();
    const flag = b.batch('Vermilion pennants', pennant, 18, 'robe');
    const brand = (m: THREE.Matrix4, color?: number) => woodRods(m.scale(point(0.026, 0.98, 0.026)), color);
    const body = b.batch('Paired stallions', stallion(), 36, 'horse');
    const neck = b.batch('Arched necks', headAndNeck(), 36, 'horse');
    const bits = b.batch('Bits and cheek straps', bridle(), 36, 'bronze');
    const mane = b.batch('Crest locks', locks(false), 36, 'horse');
    const tail = b.batch('Tail locks', locks(true), 36, 'horse');
    const thigh = b.batch(
      'Scapula and thigh',
      sweep(
        [
          [0, 0, 0],
          [0, 0.48, 0.035],
          [0, 1, 0],
        ],
        [0.115, 0.131, 0.099, 0.067, 0.056],
        [0.162, 0.149, 0.107, 0.079, 0.066],
        4,2
      ),
      144,
      'horse'
    );
    const shin = b.batch(
      'Knees and hocks',
      sweep(
        [
          [0, -0.118, 0],
          [0, 0.36, 0],
          [0, 1.086, 0],
        ],
        [0.057, 0.073, 0.054, 0.038, 0.044],undefined,3,1
      ),
      144,
      'horse'
    );
    const cannon = b.batch(
      'Fetlocks',
      sweep(
        [
          [0, -0.084, 0],
          [0, 0.72, 0],
          [0, 1, 0.008],
        ],
        [0.046, 0.033, 0.032, 0.046, 0.039],undefined,3,1
      ),
      144,
      'horse'
    );
    const hoof = b.batch(
      'Bevelled hooves',
      new THREE.CylinderGeometry(.055,.078,.104,4,1,true).scale(1,1,1.35).translate(0,.052,-.012),
      144,
      'horse'
    );
    const trace = (m: THREE.Matrix4, color?: number) => woodRods(m.scale(point(0.011, 1, 0.011)), color);
    const shaft = (m: THREE.Matrix4, color?: number) => woodRods(m.scale(point(0.043, 1, 0.043)), color);
    const yoke = b.batch(
      'Bent yokes',
      sweep(
        [
          [-1, 0, 0],
          [-0.62, 0.115, 0],
          [0, 0, 0],
          [0.62, 0.115, 0],
          [1, 0, 0],
        ],
        [0.041, 0.052, 0.046],
        undefined,
        4,
        4
      ),
      18,
      'bronze'
    );
    const chariotScratch = createChariotPoseScratch();
    const V=point;
    // The shared pose narrows its echelon at t=0. Ease into that exact
    // configuration during the final metres of staging under the cloud.
    const launchState=createInitialSimulationState();
    launchState.pursuitActive=true;
    launchState.leadAxleS=PURSUIT.STAGE_START_S;
    const launches=Array.from({length:12},(_,i)=>chariotPose(launchState,i));
    const billboard = (camera:THREE.PerspectiveCamera,x:number,y:number,z:number,size:number) =>
      matrix().compose(V(x,y,z),camera.quaternion,V(size,size*.74,1));
    this.animate = (state, camera) => {
      const t = state.t,
        pt = state.closeActive ? PURSUIT.CLOSING : state.pursuitTime;
      const motion = state.reducedMotion ? 0.2 : 1;
      for (let i = 0; i < 116; i++) {
        beginRig();
        const arc = Math.floor((i - 36) / 16),
          u = ((i - 36) % 16) / 15 - 0.5,
          ridge = i < 36;
        const x = ridge ? -35 + i * 2 + .79*Math.sin(i*4.31) : u * (48 + 13 * arc) + 0.64 * Math.sin(i * 37);
        const s = ridge ? -80+3.1*Math.sin(i*1.52)+1.24*Math.cos(i*4.9) : -86 - 8.5 * arc - 3.5 * Math.cos(u * Math.PI)+2*Math.sin(i*7);
        const base = pose(null, x, ground(x, s), -s,0,.36*Math.sin(i*4.7),0,1,1+.11*Math.sin(i*3.71),1);
        bearer(base);
        pole(pose(base, 0.29, ridge ? 0.714 : 0, -0.18, 0, 0, 0, 1, ridge ? 1.65 : 3.15, 1), cedar);
        if (ridge)
          flame(pose(base, 0.29, 2.364, -0.18, 0, i, 0, 1, 1 + 0.27 * Math.sin(i * 7 + t * 11) * motion, 1));
        if (i < 18)
          dust(
            billboard(camera,-38 + i * 4.47, 23 + (i % 5) + Math.sin(t * 0.31 + i), 81 + (i % 3) * 5, 13 + (i % 7)),
            0x2e2334
          );
      }
      // Six flanking ridge silhouettes reuse the same rig and batches.
      for (let i = 0; i < 18; i++) {
        beginRig();
        const wing=i>=12, team=wing?null:chariotPose(state,i,chariotScratch);
        const launch=launches[i], remaining=PURSUIT.STAGE_START_S-state.leadAxleS;
        const align=team && !state.pursuitActive && !state.closeActive ? 1-smoothstep(0,12,remaining) : 0;
        const x=team?lerp(team.x,launch.x,align):wings[i-12]+1.21*Math.sin(i*1.7);
        const s=team?lerp(team.s,launch.s-remaining,align):-80+3.45*Math.cos(i*2.17);
        const flood = floodAt(s, state.closeTime, state.closeActive);
        if (flood > 0.35) continue;
        const age = team?.failureAge ?? 0,
          f = smoothstep(0, 1.4, age);
        const settle=1-smoothstep(PURSUIT.HALT-.64,PURSUIT.HALT,pt);
        const roll=(team?.roll??0)*settle*motion;
        const yaw=team ? -lerp(team.heading,launch.heading,align) : .24*Math.sin(i*2.3);
        const slope=team?.pitch ?? Math.atan((ground(x,s+1)-ground(x,s-1))*.5);
        const base=pose(null,x,(team&&!align?team.y:ground(x,s))-flood*3.4,-s,slope,yaw,roll*.45);
        const hub=pose(base,0,R,0,0,0,roll*.55);
        axle(hub, bronze);
        deck(base);
        crew(base);
        armour(base);
        flag(
          pose(
            base,
            -0.65,
            3.17,
            0.26,
            0,
            Math.sin(t * (4.8 + 7 * f) + i) * (0.17 + state.wind * 0.24 + 0.25 * f) * motion
          ),
          0xd33820
        );
        if (!wing) {
          const drop = i === 2 ? smoothstep(0.38, 1.05, age) : 0;
          const torch = pose(
            base,
            0.68 + 0.76 * drop,
            1.16 - 0.79 * drop,
            -0.39,
            -drop * 1.52,
            0,
            -drop * 0.42
          );
          brand(torch, cedar);
          flame(pose(torch, 0, 0.98, 0, 1.52 * drop, 0, 0, 1, 1 + 0.14 * Math.sin(t * 12 + i), 1));
        }
        const travel=team ? s-launch.s : 0;
        const rear=team && travel>0 && travel<4 ? Math.sin(Math.PI*travel/4)*motion : 0;
        const staging=smoothstep(-76,-70,state.leadAxleS)*(1-smoothstep(-26,PURSUIT.STAGE_START_S,state.leadAxleS));
        const gallop=wing?0:Math.max(.74*staging,smoothstep(0,3,travel))*(1-f)*settle;
        const barY = 1.432 + 0.49 * rear + 0.05 * gallop;
        yoke(pose(base, 0, barY, -2.655), bronze);
        shaft(link(base, V(0, 0.64, -0.15), V(0, barY, -2.655)), cedar);
        for (const d of sides) {
          kilts(pose(base, d * 0.31, 0, 0.03), 0xdbc398);
          const slip=(d<0?-5.6:1.9)*smoothstep(0,1.6,age);
          const contact=team && !align ? (d<0?team.leftWheel:team.rightWheel) : null;
          const wx=contact?.[0]??x+d*.88*Math.cos(yaw), wz=contact?.[2]??-s-d*.88*Math.sin(yaw);
          const tilt=roll-d*26*DEG2RAD*f;
          const wheel=pose(null,wx,(contact?.[1]??ground(wx,-wz))+R*Math.cos(tilt)-flood*3.4,wz,0,yaw,tilt);
          wheels(pose(wheel, 0, 0, 0, -(travel + slip) / R));
          const center = V().applyMatrix4(wheel);
          if (age > 0 && pt < PURSUIT.HALT && flood < 0.2 && !state.reducedMotion) {
            for (let k = 0; k < 18; k++) {
              const a = (age + (0.6 * k) / 18) % 0.6,
                theta = (TAU * k) / 18 + i;
              if (a > age || age - a > 3) continue;
              const y = a * (1.8 + 0.27 * (k % 6) - 4.9 * a);
              if (y > 0)
                grit(
                  billboard(camera,
                    center.x + d * a * (1 + Math.sin(theta)),
                    ground(center.x, -center.z) + y,
                    center.z + a * (1.25 + Math.cos(theta)),
                    0.165 - 0.17 * a
                  )
                );
            }
          }
          const phase = TAU * travel / 5.04 + i * 2.31 + (d * Math.PI) / 4;
          const coat = (i + d + 1) % 3 ? 0x633728 : 0x392326;
          const lift = 0.095 * gallop * Math.max(0, Math.sin(phase));
          const horse = pose(
            base,
            d * 0.62,
            1.046 + 0.26 * rear + lift,
            -2.18,
            0.47 * rear + 0.041 * gallop * Math.cos(phase)
          );
          const crest = pose(
            horse,
            0,
            0.12,
            -0.56,
            0.116 * gallop * Math.sin(phase - 0.6) + 0.13 * rear + 0.16 * f
          );
          body(horse, coat);
          neck(crest, coat);
          bits(crest);
          mane(pose(crest, 0, 0, 0, 0, 0.084 * Math.sin(phase) * gallop), ink);
          tail(pose(horse, 0, 0.219, 0.789, -0.41 * gallop, 0.18 * Math.sin(t * 3 + i)), ink);
          woodRods(
            pose(horse, 0, 0.054, -0.465 - 0.027, Math.PI / 2, 0, 0, 0.378 * 0.89, 0.054, 0.378 * 1.12),
            hide
          );
          trace(
            link(
              world,
              V(-0.31 + 0.142 * d, 1.667, -0.518).applyMatrix4(base),
              V(0.108 * d, 0.376, -0.893).applyMatrix4(crest)
            ),
            0x452718
          );
          trace(
            link(
              world,
              V(d * 0.62, barY + 0.112, -2.655).applyMatrix4(base),
              V(d * 0.308, 0.09, -0.465).applyMatrix4(horse)
            ),
            hide
          );
          if (gallop > 0.04)
            dust(billboard(camera,x + d * 0.68, ground(x, s) + 0.32, -s + 0.57, gallop * 1.86), 0xba8657);
          for (let k = 0; k < 4; k++) {
            const front = k < 2,
              side = k % 2 ? 1 : -1;
            const ph = phase + (front ? 0 : Math.PI + 0.21) + (k % 2) * 0.52;
            const step = Math.max(0, Math.cos(ph)) * gallop,
              reach = 0.57 * Math.sin(ph) * gallop;
            const hip = V(0.195 * side, -0.113, front ? -0.51 : 0.534).applyMatrix4(horse);
            const foot = V(
              d * 0.62 + 0.195 * side,
              0,
              -2.18 + (front ? -0.54 : 0.57) - reach - (front ? 0.29 * rear : 0)
            ).applyMatrix4(base);
            foot.y = ground(foot.x, -foot.z) + 0.354 * step + (front ? 0.777 * rear : 0) - flood * 3.4;
            const knee = V().lerpVectors(hip,foot, 0.394);
            knee.z += front ? 0.087 - 0.31 * step : -0.206;
            const hock = V().lerpVectors(hip,foot, 0.69);
            hock.z += front ? -0.041 + 0.24 * step : 0.134 + 0.115 * step;
            const ankle = V(0, 0.104, 0.01).add(foot);
            thigh(link(world, hip, knee), coat);
            shin(link(world, knee, hock), coat);
            cannon(link(world, hock, ankle), 0x422926);
            hoof(pose(null, foot.x, foot.y, foot.z,0,yaw), ink);
          }
        }
      }
    };
  }
  update(state: SimulationState, camera: THREE.PerspectiveCamera) {
    this.group.visible = state.phase !== 'hub';
    if (!this.group.visible) return;
    this.batches.reset();
    this.animate(state, camera);
    this.batches.flush();
  }
  dispose() {
    this.batches.dispose();
  }
}
