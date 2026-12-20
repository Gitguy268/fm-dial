import { MeshPhysicalMaterial, type Material, type Mesh, type Object3D } from 'three';
import type { World } from './world';

/**
 * Photo mode: the same scene, path traced. Light bounces off the table into the cabinet, the
 * lamps light the glass from behind, the window's shadow is soft as it should be. It runs on
 * WebGPU (three-gpu-pathtracer), in its own canvas laid over the live view, and is loaded only
 * when asked for. Any touch of the radio ends it.
 */

export const photoSupported = (): boolean => 'gpu' in navigator;

export interface Photo {
  /** Advances the image by one sample batch. */
  frame(): void;
  stop(): void;
  samples(): number;
}

export async function startPhoto(world: World, onProgress: (text: string) => void): Promise<Photo> {
  onProgress('Loading the path tracer…');
  const [{ WebGPURenderer, AgXToneMapping }, { WebGPUPathTracer }] = await Promise.all([
    import('three/webgpu'),
    import('three-gpu-pathtracer/webgpu'),
  ]);
  const canvas = document.createElement('canvas');
  canvas.id = 'photo';
  canvas.setAttribute('aria-hidden', 'true');
  // Over the live view, under the controls.
  world.canvas.after(canvas);
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  await renderer.init();
  renderer.setPixelRatio(world.renderer.getPixelRatio());
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.toneMapping = AgXToneMapping;
  renderer.toneMappingExposure = world.renderer.toneMappingExposure;

  // What the rasteriser fakes, the path tracer does for real: glass becomes glass, and the
  // painted-on contact shadow goes (real ones appear on their own).
  const swapped: [Mesh, Material | Material[]][] = [];
  const hidden: Object3D[] = [];
  const glass = new MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.02,
    transmission: 1,
    thickness: 0.002,
    ior: 1.52,
  });
  world.scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const m = mesh.material as Material & { blending?: number; name?: string };
    if (m.name === 'glass') {
      swapped.push([mesh, mesh.material]);
      mesh.material = glass;
    } else if (o.userData.rasterOnly) {
      hidden.push(o);
      o.visible = false;
    }
  });

  const tracer = new WebGPUPathTracer(renderer);
  tracer.renderScale = Math.min(1, 1600 / (innerWidth * world.renderer.getPixelRatio()));
  tracer.maxSamples = 600;
  // Its frame budget needs GPU timestamps, which most browsers keep to themselves.
  tracer.adaptiveFrameBudget = false;
  tracer.addEventListener(
    'progress',
    (e: { stage?: string; progress?: number | null; samples?: { avg?: number } }) => {
      if (e.stage === 'building' || e.stage === 'compiling')
        onProgress(e.stage === 'building' ? 'Building the scene…' : 'Compiling the light paths…');
      else if (e.stage === 'rendering' && e.samples?.avg !== undefined)
        onProgress(`Developing · ${Math.round(e.samples.avg)} samples`);
    },
  );
  onProgress('Building the scene…');
  await tracer.setScene(world.scene, world.camera);
  canvas.classList.add('shown');
  let count = 0;

  return {
    frame() {
      tracer.renderSample();
      count++;
    },
    samples: () => count,
    stop() {
      canvas.classList.remove('shown');
      for (const [mesh, material] of swapped) mesh.material = material;
      for (const o of hidden) o.visible = true;
      glass.dispose();
      setTimeout(() => {
        tracer.dispose?.();
        renderer.dispose();
        canvas.remove();
      }, 400);
    },
  };
}
