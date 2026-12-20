import {
  CanvasTexture,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MultiplyBlending,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
  type DataTexture,
  type Object3D,
} from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import roomUrl from '../assets/reading_1k.hdr?url';
import teakDiff from '../assets/teak_diff.webp';
import teakNor from '../assets/teak_nor.webp';
import { CameraRig, STOPS } from './camera';
import { Post } from './post';
import { Radio } from './radio';

/**
 * The scene: the radio on a teak sideboard in a reading room. The room is a real one (a CC0 HDRI from
 * Poly Haven), which lights the set and shows in every reflection of the lacquer and the brass;
 * a key light stands in for its window so the radio casts a shadow on the wood.
 */

export type Ambience = 'evening' | 'day';

/** Camera exposure and how bright the room and its window are, for each time of day. */
const AMBIENCE: Record<Ambience, { exposure: number; room: number; key: number }> = {
  evening: { exposure: 1.6, room: 0.16, key: 0.35 },
  day: { exposure: 1.0, room: 1, key: 2.2 },
};

export class World {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(30, 1, 0.02, 30);
  readonly rig: CameraRig;
  readonly post: Post;
  readonly key = new DirectionalLight(0xfff2e0, 1);
  radio!: Radio;
  environment!: DataTexture;
  ambience: Ambience = 'evening';
  private readonly raycaster = new Raycaster();
  private time = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    RectAreaLightUniformsLib.init();
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.post = new Post(this.renderer);
    this.rig = new CameraRig(this.camera);
  }

  async load(): Promise<void> {
    const textures = new TextureLoader();
    const [environment, radio, tDiff, tNor] = await Promise.all([
      new HDRLoader().loadAsync(roomUrl),
      Radio.load(textures, this.renderer.capabilities.getMaxAnisotropy()),
      textures.loadAsync(teakDiff),
      textures.loadAsync(teakNor),
    ]);
    environment.mapping = EquirectangularReflectionMapping;
    this.environment = environment;
    this.scene.environment = environment;
    this.scene.background = environment;
    this.scene.backgroundBlurriness = 0.2;

    this.radio = radio;
    this.scene.add(radio.root);

    for (const t of [tDiff, tNor]) {
      t.wrapS = t.wrapT = RepeatWrapping;
      t.repeat.set(3.2, 1.6);
      t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    }
    tDiff.colorSpace = SRGBColorSpace;
    const table = new Mesh(
      new PlaneGeometry(3.2, 1.6),
      new MeshPhysicalMaterial({
        map: tDiff,
        normalMap: tNor,
        normalScale: new Vector2(0.4, 0.4),
        color: new Color(0.6, 0.48, 0.4),
        roughness: 0.5,
        clearcoat: 0.45,
        clearcoatRoughness: 0.25,
      }),
    );
    table.rotation.x = -Math.PI / 2;
    table.position.z = 0.3;
    table.receiveShadow = true;
    this.scene.add(table);
    this.scene.add(contactShadow());

    this.key.position.set(-1.4, 2.2, 1.6);
    this.key.target.position.set(0, 0.15, 0);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 5;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.01;
    const s = this.key.shadow.camera;
    s.left = s.bottom = -0.6;
    s.right = s.top = 0.6;
    s.near = 0.5;
    s.far = 5;
    this.scene.add(this.key, this.key.target);
    this.setAmbience(this.ambience);
  }

  setAmbience(ambience: Ambience): void {
    this.ambience = ambience;
    const a = AMBIENCE[ambience];
    this.scene.environmentIntensity = a.room;
    this.scene.backgroundIntensity = a.room;
    this.key.intensity = a.key;
    this.renderer.toneMappingExposure = a.exposure;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.post.setSize(width * pixelRatio, height * pixelRatio);
  }

  render(dt: number): void {
    this.time += dt;
    this.rig.update(dt);
    this.post.render(
      this.scene,
      this.camera,
      {
        dofAperture: this.rig.dof ? 6 : 0,
        focusDistance: this.rig.focusDistance,
      },
      this.time,
    );
  }

  /** The first of `objects` under a point in normalised device coordinates. */
  pick(ndc: Vector2, objects: readonly Object3D[]): { object: Object3D; point: Vector3 } | null {
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects(objects as Object3D[], false)[0];
    return hit ? { object: hit.object, point: hit.point } : null;
  }

  /** Screen position (CSS pixels) of a point on a part, for the checks. */
  project(object: Object3D, width: number, height: number): [number, number] {
    const box = new Vector3();
    if ('geometry' in object) {
      const mesh = object as Mesh;
      mesh.geometry.computeBoundingBox();
      mesh.geometry.boundingBox!.getCenter(box);
      mesh.localToWorld(box);
    } else object.getWorldPosition(box);
    box.project(this.camera);
    return [((box.x + 1) / 2) * width, ((1 - box.y) / 2) * height];
  }

  goTo(stop: keyof typeof STOPS): void {
    this.rig.goTo(STOPS[stop]);
  }
}

/** Soft darkening right under the cabinet, where no light reaches: what a photo shows. */
function contactShadow(): Mesh {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 256, 128);
  ctx.filter = 'blur(10px)';
  ctx.fillStyle = '#3a3430';
  ctx.fillRect(40, 30, 176, 68);
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(
    new PlaneGeometry(0.75, 0.38),
    new MeshBasicMaterial({
      map: texture,
      blending: MultiplyBlending,
      premultipliedAlpha: true,
      transparent: true,
      depthWrite: false,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.0005;
  // Photo mode traces real contact shadows; this painted one would double them.
  mesh.userData.rasterOnly = true;
  return mesh;
}
