import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  RectAreaLight,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
  type Texture,
  type TextureLoader,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import radioUrl from '../assets/radio.glb?url';
import clothDiff from '../assets/cloth_diff.webp';
import clothNor from '../assets/cloth_nor.webp';
import veneerDiff from '../assets/veneer_diff.webp';
import veneerNor from '../assets/veneer_nor.webp';
import veneerRough from '../assets/veneer_rough.webp';
import { kelvinToColor } from './color';
import { Eye, GLASS, TRAVEL, drawBadge, drawGlow, drawLegend } from './dial';
import type { BandId } from '../radio/bands';
import type { Power } from '../radio/power';

/**
 * The radio from the Forma model (scripts/model.js → src/assets/radio.glb), dressed: lacquered
 * rosewood veneer, gold-flecked grille cloth, brass, ivory bakelite, the printed dial glass and
 * the parts that move. Forma exports no texture coordinates, so they are projected here.
 */

export const KEY_NAMES = ['off', 'mw', 'sw', 'fm', 'vhf', 'digital', 'tone'] as const;
export type KeyName = (typeof KEY_NAMES)[number];
const LEGENDS: Record<KeyName, string> = {
  off: 'OFF',
  mw: 'MW',
  sw: 'SW',
  fm: 'FM',
  vhf: 'VHF',
  digital: 'DIGITAL',
  tone: 'TONE',
};
/** How far a latched key sinks, metres. */
const KEY_TRAVEL = 0.009;

export interface RadioState {
  pointer: number;
  /** Knob angles in radians. */
  volumeAngle: number;
  tuningAngle: number;
  band: BandId;
  power: Power;
  speech: boolean;
  digital: boolean;
  /** Carrier at the detector, 0–1 (the magic eye). */
  signal: number;
  /** Keys held down by a pointer or a finger right now. */
  pressed: ReadonlySet<KeyName>;
}

export class Radio {
  readonly root = new Group();
  readonly parts = new Map<string, Mesh>();
  readonly keys = new Map<KeyName, Mesh>();
  private readonly keyRest = new Map<KeyName, number>();
  private readonly keyPos = new Map<KeyName, number>();
  private glass!: Mesh;
  private ink!: Mesh;
  private pointer!: Mesh;
  private pointerRest = 0;
  private knobVolume!: Mesh;
  private knobTuning!: Mesh;
  private dialBack!: MeshStandardMaterial;
  private eyeMaterial!: MeshStandardMaterial;
  private heaters: MeshStandardMaterial[] = [];
  private lamps!: MeshStandardMaterial;
  private readonly eye = new Eye();
  /** Light that leaks out through the dial glass onto the knobs and the table. */
  // The lit glass as a light: an area the size of the dial, so the lacquered table reflects a
  // soft rectangle, not a point.
  readonly spill = new RectAreaLight(kelvinToColor(2600), 0, GLASS.w, GLASS.h);
  private readonly tungsten = kelvinToColor(2700);

  static async load(textures: TextureLoader, anisotropy: number): Promise<Radio> {
    const gltf = await new GLTFLoader().loadAsync(radioUrl);
    const radio = new Radio();
    await radio.dress(gltf.scene, textures, anisotropy);
    return radio;
  }

  private async dress(scene: Object3D, textures: TextureLoader, anisotropy: number): Promise<void> {
    const load = async (url: string, srgb = false): Promise<Texture> => {
      const t = await textures.loadAsync(url);
      t.wrapS = t.wrapT = RepeatWrapping;
      t.anisotropy = anisotropy;
      if (srgb) t.colorSpace = SRGBColorSpace;
      return t;
    };
    const [vDiff, vNor, vRough, cDiff, cNor] = await Promise.all([
      load(veneerDiff, true),
      load(veneerNor),
      load(veneerRough),
      load(clothDiff, true),
      load(clothNor),
    ]);
    const veneer = new MeshPhysicalMaterial({
      name: 'veneer',
      map: vDiff,
      normalMap: vNor,
      normalScale: new Vector2(0.35, 0.35),
      roughnessMap: vRough,
      // Rosewood, darkened under several coats of nitro lacquer.
      color: new Color(0.62, 0.46, 0.4),
      roughness: 0.62,
      clearcoat: 1,
      clearcoatRoughness: 0.075,
    });
    const cloth = new MeshPhysicalMaterial({
      name: 'grille_cloth',
      map: cDiff,
      normalMap: cNor,
      normalScale: new Vector2(0.9, 0.9),
      color: new Color(0.86, 0.78, 0.64),
      roughness: 0.9,
      // Lurex thread woven in: a soft golden sheen at grazing angles.
      sheen: 0.4,
      sheenColor: new Color(1, 0.82, 0.5),
      sheenRoughness: 0.35,
    });
    const brass = new MeshPhysicalMaterial({
      name: 'brass',
      color: new Color(0.94, 0.76, 0.47),
      metalness: 1,
      roughness: 0.22,
      clearcoat: 0.6,
      clearcoatRoughness: 0.1,
    });
    const ivory = new MeshPhysicalMaterial({
      name: 'ivory',
      // Aged cream bakelite (sRGB hex), not paper white.
      color: new Color(0xd6c7a6),
      roughness: 0.38,
      clearcoat: 0.7,
      clearcoatRoughness: 0.18,
    });
    const keyIvory = ivory.clone();
    keyIvory.color.set(0xe2d6bb);
    // Glass as a film of reflection only: what lies behind it shows through untouched.
    const glass = new MeshPhysicalMaterial({
      name: 'glass',
      color: 0x000000,
      roughness: 0.04,
      metalness: 0,
      specularIntensity: 1,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const chrome = new MeshStandardMaterial({
      name: 'chrome',
      color: 0xe8e8ec,
      metalness: 1,
      roughness: 0.1,
    });
    this.dialBack = new MeshStandardMaterial({
      name: 'dial_back',
      color: new Color(0.9, 0.84, 0.7),
      roughness: 0.85,
      emissive: this.tungsten,
      emissiveMap: drawGlow(),
      emissiveIntensity: 0,
    });
    this.eyeMaterial = new MeshStandardMaterial({
      name: 'eye_screen',
      color: 0x050805,
      roughness: 0.6,
      emissive: 0xffffff,
      emissiveMap: this.eye.texture,
      emissiveIntensity: 0,
    });
    this.lamps = new MeshStandardMaterial({
      name: 'lamp',
      color: 0xfff1d6,
      emissive: this.tungsten,
      emissiveIntensity: 0,
    });

    const materials: Record<string, Material> = {
      cabinet: veneer,
      grille_cloth: cloth,
      grille_frame: brass,
      dial_frame: brass,
      badge: brass,
      knob_volume_ring: brass,
      knob_tuning_ring: brass,
      knob_volume: ivory,
      knob_tuning: ivory,
      dial_glass: glass,
      eye_glass: glass,
      eye_bezel: chrome,
      eye_screen: this.eyeMaterial,
      dial_back: this.dialBack,
      lamp_l: this.lamps,
      lamp_r: this.lamps,
      pointer: new MeshStandardMaterial({
        name: 'pointer',
        color: new Color(0.62, 0.06, 0.03),
        roughness: 0.45,
      }),
      pointer_cord: new MeshStandardMaterial({ name: 'cord', color: 0xb9ad90, roughness: 0.9 }),
      chassis: new MeshStandardMaterial({
        name: 'chassis',
        color: 0x9c9c98,
        metalness: 0.9,
        roughness: 0.45,
      }),
      back_panel: new MeshStandardMaterial({
        name: 'hardboard',
        color: new Color(0.3, 0.21, 0.14),
        roughness: 0.9,
      }),
      feet: new MeshStandardMaterial({ name: 'felt', color: 0x1d1814, roughness: 1 }),
      mains_cord: new MeshStandardMaterial({
        name: 'cord_fabric',
        map: cDiff,
        color: new Color(0.62, 0.5, 0.36),
        roughness: 0.95,
      }),
    };
    for (const k of KEY_NAMES) materials[`key_${k}`] = keyIvory;

    scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.updateWorldMatrix(true, false);
      o.geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
      o.position.set(0, 0, 0);
      o.rotation.set(0, 0, 0);
      o.scale.set(1, 1, 1);
      this.parts.set(o.name, o);
    });
    for (const [name, mesh] of this.parts) {
      this.root.add(mesh);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (name.startsWith('tube_') && name.endsWith('_glass')) mesh.material = glass;
      else if (name.startsWith('tube_') && name.endsWith('_plate'))
        mesh.material = new MeshStandardMaterial({
          color: 0x3a3a3c,
          metalness: 0.8,
          roughness: 0.5,
        });
      else if (name.startsWith('tube_') && name.endsWith('_heater')) {
        const m = new MeshStandardMaterial({
          color: 0x220a02,
          emissive: 0xff5a14,
          emissiveIntensity: 0,
        });
        this.heaters.push(m);
        mesh.material = m;
      } else if (materials[name]) mesh.material = materials[name]!;
      if (name === 'cabinet') boxUv(mesh.geometry, 0.62);
      if (name === 'grille_cloth') planarUv(mesh.geometry, 0.11);
      if (name === 'mains_cord') planarUv(mesh.geometry, 0.05);
      if (name === 'eye_screen' || name === 'dial_back') fitUv(mesh.geometry);
      if (mesh.material === glass) mesh.castShadow = false;
    }
    // The radio stands on its felt feet on the table at y = 0.
    this.root.position.y = 0.007;

    this.pointer = this.part('pointer');
    this.pointerRest = 0;
    this.knobVolume = pivot(this.part('knob_volume'));
    this.knobTuning = pivot(this.part('knob_tuning'));
    for (const k of KEY_NAMES) {
      const key = this.part(`key_${k}`);
      this.keys.set(k, key);
      this.keyRest.set(k, key.position.z);
      this.keyPos.set(k, 0);
      key.add(legend(key, LEGENDS[k]));
    }
    this.glass = this.part('dial_glass');
    this.ink = new Mesh(
      new PlaneGeometry(GLASS.w, GLASS.h),
      new MeshStandardMaterial({
        transparent: true,
        roughness: 0.5,
        depthWrite: false,
        side: DoubleSide,
      }),
    );
    const g = new Vector3();
    this.glass.geometry.computeBoundingBox();
    this.glass.geometry.boundingBox!.getCenter(g);
    // Printed on the back face of the glass.
    this.ink.position.set(g.x, g.y, this.glass.geometry.boundingBox!.min.z - 0.0002);
    this.ink.renderOrder = -1;
    this.root.add(this.ink);
    this.part('badge').add(badgeDecal(this.part('badge')));

    this.spill.position.set(g.x, g.y, this.glass.geometry.boundingBox!.max.z + 0.002);
    this.spill.lookAt(g.x, g.y, 1);
    this.root.add(this.spill);
  }

  part(name: string): Mesh {
    const mesh = this.parts.get(name);
    if (!mesh) throw new Error(`the model has no part "${name}"`);
    return mesh;
  }

  /** The printed glass, redrawn when the stations change. */
  setGlass(texture: Texture): void {
    const m = this.ink.material as MeshStandardMaterial;
    m.map?.dispose();
    m.map = texture;
    m.needsUpdate = true;
  }

  update(s: RadioState, dt: number): void {
    this.pointer.position.x = this.pointerRest + (s.pointer - 0.5) * TRAVEL;
    this.knobVolume.rotation.z = -s.volumeAngle;
    this.knobTuning.rotation.z = -s.tuningAngle;

    // Keys: the band key and the digital and tone keys latch down; OFF pops everything up.
    for (const k of KEY_NAMES) {
      const latched =
        k === 'tone' ? s.speech : k === 'digital' ? s.digital : s.power.on && k === s.band;
      const target = s.pressed.has(k) ? 1.1 : latched ? 1 : 0;
      const now = this.keyPos.get(k)!;
      // Down is quick (a push), up is quicker still (a spring).
      const next = now + (target - now) * (1 - Math.exp(-dt / (target > now ? 0.03 : 0.018)));
      this.keyPos.set(k, next);
      this.keys.get(k)!.position.z = this.keyRest.get(k)! - next * KEY_TRAVEL;
    }

    const lamp = s.power.lamp;
    // Incandescent: brightness rises steeply with filament temperature, and colour warms as it dims.
    const glow = lamp ** 2.2;
    kelvinToColor(1800 + 900 * lamp, this.dialBack.emissive);
    this.dialBack.emissiveIntensity = 2.4 * glow;
    this.lamps.emissiveIntensity = 30 * glow;
    this.spill.intensity = 1.6 * glow;
    this.spill.color.copy(this.dialBack.emissive);

    this.eye.draw(s.signal);
    this.eyeMaterial.emissiveIntensity = 3.2 * s.power.eye;
    for (const h of this.heaters) {
      kelvinToColor(900 + 700 * s.power.heater, h.emissive);
      h.emissiveIntensity = 6 * s.power.heater ** 3;
    }
  }

  /** The meshes a pointer can grab: knobs, keys and the dial (for dragging the pointer). */
  get handles(): Mesh[] {
    return [this.knobVolume, this.knobTuning, ...this.keys.values(), this.glass];
  }
}

/** Moves a part's origin to the middle of its bounding box, so it turns on its own axis. */
function pivot(mesh: Mesh): Mesh {
  mesh.geometry.computeBoundingBox();
  const c = new Vector3();
  mesh.geometry.boundingBox!.getCenter(c);
  mesh.geometry.translate(-c.x, -c.y, -c.z);
  mesh.position.add(c);
  return mesh;
}

/** A key legend: a decal on the front face of the key, moving with it. */
function legend(key: Mesh, text: string): Mesh {
  key.geometry.computeBoundingBox();
  const b = key.geometry.boundingBox!;
  const w = b.max.x - b.min.x;
  const h = b.max.y - b.min.y;
  const decal = new Mesh(
    new PlaneGeometry(w * 0.86, h * 0.72),
    new MeshStandardMaterial({
      map: drawLegend(text),
      transparent: true,
      roughness: 0.4,
      depthWrite: false,
    }),
  );
  decal.position.set((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.max.z + 0.0002);
  return decal;
}

function badgeDecal(badge: Mesh): Mesh {
  badge.geometry.computeBoundingBox();
  const b = badge.geometry.boundingBox!;
  const decal = new Mesh(
    new PlaneGeometry((b.max.x - b.min.x) * 0.9, (b.max.y - b.min.y) * 0.85),
    new MeshStandardMaterial({
      map: drawBadge(),
      transparent: true,
      roughness: 0.3,
      depthWrite: false,
    }),
  );
  decal.position.set((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.max.z + 0.0002);
  return decal;
}

/** Texture coordinates from the front, stretched to the part's outline: 0–1 across it. */
function fitUv(geometry: BufferGeometry): void {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const p = geometry.attributes.position!;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = (p.getX(i) - min.x) / (max.x - min.x);
    uv[i * 2 + 1] = (p.getY(i) - min.y) / (max.y - min.y);
  }
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
}

/** Texture coordinates from the front: one repeat every `size` metres. */
function planarUv(geometry: BufferGeometry, size: number): void {
  const p = geometry.attributes.position!;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = p.getX(i) / size;
    uv[i * 2 + 1] = p.getY(i) / size;
  }
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
}

/**
 * Veneer coordinates: the grain runs across the set on front, top and back, and front to back on
 * the sides. Each face is projected along its own axis; triangles on the rounded edges take the
 * axis they lean toward most.
 */
function boxUv(geometry: BufferGeometry, size: number): void {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const p = g.attributes.position!;
  const uv = new Float32Array(p.count * 2);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const n = new Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    n.subVectors(c, b).cross(a.sub(b)).normalize();
    a.fromBufferAttribute(p, i);
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const v = new Vector3().fromBufferAttribute(p, i + k);
      let u: number;
      let w: number;
      if (ax > ay && ax > az) [u, w] = [v.z, v.y];
      else if (ay > az) [u, w] = [v.x, v.z + 0.37];
      else [u, w] = [v.x, v.y];
      uv[(i + k) * 2] = u / size + 0.5;
      uv[(i + k) * 2 + 1] = w / size;
    }
  }
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  if (g !== geometry) {
    geometry.copy(g);
  }
}
