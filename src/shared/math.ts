export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CalibrationBasis {
  qZero: Quat;
  f0: Vec3;
  right0: Vec3;
  up0: Vec3;
  localAimAxis: Vec3;
}

export interface ProjectedPointer {
  /** Normalized screen X: 0 = left, 1 = right (may exceed [0,1] slightly before clamp) */
  x: number;
  /** Normalized screen Y: 0 = top, 1 = bottom */
  y: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const WORLD_UP: Vec3 = { x: 0, y: 0, z: 1 };

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len < 1e-8) return quatIdentity();
  const inv = 1 / len;
  return { x: q.x * inv, y: q.y * inv, z: q.z * inv, w: q.w * inv };
}

export function quatConjugate(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatFromAxisAngle(ax: number, ay: number, az: number, angleRad: number): Quat {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(half) };
}

/**
 * Converts W3C / iOS Safari DeviceOrientationEvent Euler angles (degrees)
 * into a unit quaternion representing R_world_from_device = Rz(alpha) * Rx(beta) * Ry(gamma) * Rz(-screenAngle).
 */
export function quatFromDeviceOrientation(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenAngleDeg = 0,
): Quat {
  const qz = quatFromAxisAngle(0, 0, 1, alphaDeg * DEG2RAD);
  const qx = quatFromAxisAngle(1, 0, 0, betaDeg * DEG2RAD);
  const qy = quatFromAxisAngle(0, 1, 0, gammaDeg * DEG2RAD);
  let q = quatMultiply(quatMultiply(qz, qx), qy);
  if (screenAngleDeg !== 0) {
    const qScreen = quatFromAxisAngle(0, 0, 1, -screenAngleDeg * DEG2RAD);
    q = quatMultiply(q, qScreen);
  }
  return quatNormalize(q);
}

export function rotateVecByQuat(q: Quat, v: Vec3): Vec3 {
  // v' = v + 2 * cross(q.xyz, cross(q.xyz, v) + q.w * v)
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

export function vecDot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vecCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vecNormalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-8) return { x: 0, y: 1, z: 0 };
  const inv = 1 / len;
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

/**
 * Builds a horizon-locked pointing frame at the exact moment the user taps "RICENTRA".
 * Works seamlessly whether the user holds the iPhone flat like a Wii remote, angled at 45°,
 * or nearly upright like a katana hilt, because it locks the horizontal laser ray straight
 * toward the monitor into the phone's local frame (`localAimAxis`).
 */
export function createCalibrationBasis(rawQZero: Quat): CalibrationBasis {
  const qZero = quatNormalize(rawQZero);
  const xWorld0 = rotateVecByQuat(qZero, { x: 1, y: 0, z: 0 });
  let f0Raw = vecCross(WORLD_UP, xWorld0);
  const f0Len = Math.hypot(f0Raw.x, f0Raw.y, f0Raw.z);

  if (f0Len < 0.2) {
    // Fallback if phone was calibrated sideways (landscape roll ~90°)
    const yWorld0 = rotateVecByQuat(qZero, { x: 0, y: 1, z: 0 });
    f0Raw = { x: yWorld0.x, y: yWorld0.y, z: 0 };
    if (Math.hypot(f0Raw.x, f0Raw.y) < 0.2) {
      const backWorld0 = rotateVecByQuat(qZero, { x: 0, y: 0, z: -1 });
      f0Raw = { x: backWorld0.x, y: backWorld0.y, z: 0 };
    }
  }

  const f0 = vecNormalize(f0Raw);
  const right0 = vecNormalize(vecCross(f0, WORLD_UP));
  const up0 = WORLD_UP;
  const localAimAxis = vecNormalize(rotateVecByQuat(quatConjugate(qZero), f0));

  return { qZero, f0, right0, up0, localAimAxis };
}

/**
 * Projects current device orientation quaternion onto normalized [0..1] screen coordinates
 * using the calibrated virtual laser ray.
 */
export function projectOrientationToScreen(
  rawQCurr: Quat,
  basis: CalibrationBasis,
  halfFovXDeg: number,
  halfFovYDeg: number,
): ProjectedPointer {
  const qCurr = quatNormalize(rawQCurr);
  const f = rotateVecByQuat(qCurr, basis.localAimAxis);

  const xCam = vecDot(f, basis.right0);
  const yCam = vecDot(f, basis.up0);
  const zCam = vecDot(f, basis.f0);

  // Use atan2 with positive z floor to avoid wrap jump if the user swings >80° behind themselves
  const yawRad = Math.atan2(xCam, Math.max(0.15, zCam));
  const pitchRad = Math.asin(clamp(yCam, -1, 1));

  // Compute roll (useful for future tilt/steering mini-games)
  const rightCurr = rotateVecByQuat(qCurr, { x: 1, y: 0, z: 0 });
  const rollRad = Math.atan2(vecDot(rightCurr, basis.up0), vecDot(rightCurr, basis.right0));

  const yawDeg = yawRad * RAD2DEG;
  const pitchDeg = pitchRad * RAD2DEG;
  const rollDeg = rollRad * RAD2DEG;

  const halfX = Math.max(8, halfFovXDeg);
  const halfY = Math.max(6, halfFovYDeg);

  // Screen origin: top-left (0,0), bottom-right (1,1)
  const x = 0.5 + yawDeg / (2 * halfX);
  const y = 0.5 - pitchDeg / (2 * halfY);

  return { x, y, yawDeg, pitchDeg, rollDeg };
}

export interface SegmentCircleHit {
  hit: boolean;
  t: number;
  hitX: number;
  hitY: number;
}

/**
 * Continuous (swept) line-segment vs circle intersection to eliminate tunneling during fast slashes.
 */
export function segmentCircleIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  r: number,
): SegmentCircleHit {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;

  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    const distSq = fx * fx + fy * fy;
    return { hit: distSq <= r * r, t: 0, hitX: ax, hitY: ay };
  }

  let t = -(fx * dx + fy * dy) / lenSq;
  t = clamp(t, 0, 1);

  const closestX = ax + t * dx;
  const closestY = ay + t * dy;
  const distSq = (closestX - cx) * (closestX - cx) + (closestY - cy) * (closestY - cy);

  return {
    hit: distSq <= r * r,
    t,
    hitX: closestX,
    hitY: closestY,
  };
}
