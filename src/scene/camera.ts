import { Vector3, type PerspectiveCamera } from 'three';

/**
 * A slow orbit around the radio, after the cassette deck's camera rig: drag turns, the wheel
 * dollies, stops are glides. It stays above the table and in front of the wall behind the set.
 */

export interface Stop {
  /** Focal length on 36 mm film. */
  focal: number;
  position: readonly [number, number, number];
  target: readonly [number, number, number];
  /** Depth of field (macro stops). */
  dof?: boolean;
}

export const STOPS = {
  hero: { focal: 50, position: [0.5, 0.36, 1.5], target: [0, 0.135, 0] },
  dial: { focal: 85, position: [0.1, 0.19, 0.78], target: [0, 0.13, 0.1], dof: true },
  front: { focal: 60, position: [0, 0.2, 1.05], target: [0, 0.18, 0] },
  back: { focal: 50, position: [-0.62, 0.42, -1.2], target: [0, 0.15, 0] },
  // Portrait: a wider lens, aimed low so the set sits above the controls.
  phone: { focal: 32, position: [0.12, 0.36, 1.45], target: [0, 0.07, 0] },
} as const satisfies Record<string, Stop>;

interface Pose {
  target: Vector3;
  radius: number;
  azimuth: number;
  polar: number;
  focal: number;
}

const DEG = Math.PI / 180;
const LIMITS = { minRadius: 0.38, maxRadius: 2.4, minPolar: 40 * DEG, maxPolar: 88 * DEG };
const smooth = (u: number): number => u * u * (3 - 2 * u);

function poseOf(stop: Stop): Pose {
  const target = new Vector3(...stop.target);
  const offset = new Vector3(...stop.position).sub(target);
  const radius = offset.length();
  return {
    target,
    radius,
    azimuth: Math.atan2(offset.x, offset.z),
    polar: Math.acos(offset.y / radius),
    focal: stop.focal,
  };
}

export class CameraRig {
  private readonly current: Pose;
  private readonly goal: Pose;
  private move: { from: Pose; to: Pose; t: number; duration: number } | null = null;
  dof = false;
  /** prefers-reduced-motion: moves snap. */
  calm = false;
  /** The camera moved this frame (the path tracer restarts). */
  moved = true;

  constructor(
    private readonly camera: PerspectiveCamera,
    public home: Stop = STOPS.hero,
  ) {
    camera.filmGauge = 36;
    this.current = poseOf(home);
    this.goal = poseOf(home);
    this.apply();
  }

  goTo(stop: Stop, seconds = 1.4): void {
    this.dof = !!stop.dof;
    const to = poseOf(stop);
    // Take the short way round.
    const from = this.copy(this.current);
    while (to.azimuth - from.azimuth > Math.PI) to.azimuth -= 2 * Math.PI;
    while (to.azimuth - from.azimuth < -Math.PI) to.azimuth += 2 * Math.PI;
    if (this.calm || seconds <= 0) {
      Object.assign(this.current, this.copy(to));
      Object.assign(this.goal, this.copy(to));
      this.move = null;
      this.apply();
      return;
    }
    this.move = { from, to, t: 0, duration: seconds };
  }

  orbit(dx: number, dy: number): void {
    this.settle();
    this.goal.azimuth -= dx * 0.005;
    this.goal.polar -= dy * 0.004;
    this.clamp(this.goal);
  }

  dolly(factor: number): void {
    this.settle();
    this.goal.radius *= factor;
    this.clamp(this.goal);
  }

  private settle(): void {
    if (!this.move) return;
    Object.assign(this.goal, this.copy(this.current));
    this.move = null;
  }

  private clamp(p: Pose): void {
    p.radius = Math.min(LIMITS.maxRadius, Math.max(LIMITS.minRadius, p.radius));
    p.polar = Math.min(LIMITS.maxPolar, Math.max(LIMITS.minPolar, p.polar));
  }

  update(dt: number): void {
    const before = this.camera.position.clone();
    if (this.move) {
      const m = this.move;
      m.t += dt;
      const u = smooth(Math.min(1, m.t / m.duration));
      const c = this.current;
      c.target.lerpVectors(m.from.target, m.to.target, u);
      for (const k of ['radius', 'azimuth', 'polar', 'focal'] as const)
        c[k] = m.from[k] + (m.to[k] - m.from[k]) * u;
      if (m.t >= m.duration) {
        Object.assign(this.goal, this.copy(this.current));
        this.move = null;
      }
    } else {
      const k = this.calm ? 1 : 1 - Math.exp(-dt / 0.12);
      const c = this.current;
      const g = this.goal;
      c.target.lerp(g.target, k);
      for (const key of ['radius', 'azimuth', 'polar', 'focal'] as const)
        c[key] += (g[key] - c[key]) * k;
    }
    this.apply();
    this.moved = before.distanceToSquared(this.camera.position) > 1e-12 || !!this.move;
  }

  private copy(p: Pose): Pose {
    return { ...p, target: p.target.clone() };
  }

  private apply(): void {
    const c = this.current;
    const s = Math.sin(c.polar);
    this.camera.position.set(
      c.target.x + c.radius * s * Math.sin(c.azimuth),
      c.target.y + c.radius * Math.cos(c.polar),
      c.target.z + c.radius * s * Math.cos(c.azimuth),
    );
    this.camera.setFocalLength(c.focal);
    this.camera.lookAt(c.target);
    this.camera.updateMatrixWorld();
  }

  get focusDistance(): number {
    return this.current.radius;
  }
}
