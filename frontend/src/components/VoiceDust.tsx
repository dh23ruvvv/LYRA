import React, { useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { AgentState } from './ThreeVisualizer';

const PARTICLE_COUNT = 3000;

// ─── Precompute Fibonacci sphere positions ───────────────────────────────────
const fibonacciSphere = (count: number, radius: number): Float32Array => {
  const positions = new Float32Array(count * 3);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2; // -1 to 1
    const radiusAtY = Math.sqrt(1 - y * y);
    const theta = goldenAngle * i;
    positions[i * 3] = Math.cos(theta) * radiusAtY * radius;
    positions[i * 3 + 1] = y * radius;
    positions[i * 3 + 2] = Math.sin(theta) * radiusAtY * radius;
  }
  return positions;
};

// ─── Simple 3D value noise (JS side, for idle drift) ─────────────────────────
const hash = (n: number) => {
  const s = Math.sin(n) * 43758.5453123;
  return s - Math.floor(s);
};

const noise3D = (x: number, y: number, z: number): number => {
  const n = x * 157.0 + y * 113.0 + z * 271.0;
  return hash(n) * 2 - 1;
};

// ─── Vertex / Fragment shaders ───────────────────────────────────────────────
const vertexShader = /* glsl */ `
attribute float aRandom;
uniform float uSize;
varying float vRandom;

void main() {
  vRandom = aRandom;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize * (1.0 / -mvPosition.z);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const fragmentShader = /* glsl */ `
uniform float uOpacity;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying float vRandom;

void main() {
  // Circular clipping
  vec2 center = gl_PointCoord - 0.5;
  if (length(center) > 0.5) discard;

  vec3 color = mix(uColorA, uColorB, vRandom);
  float alpha = uOpacity * (1.0 - length(center) * 1.6); // soft falloff
  gl_FragColor = vec4(color, alpha);
}
`;

// ─── State configs ───────────────────────────────────────────────────────────
interface DustState {
  size: number;
  opacity: number;
  colorA: THREE.Color;
  colorB: THREE.Color;
}

const DUST_STATES: Record<AgentState, DustState> = {
  idle: {
    size: 1.2,
    opacity: 0.15,
    colorA: new THREE.Color('#064E3B'),
    colorB: new THREE.Color('#10B981'),
  },
  listening: {
    size: 1.8,
    opacity: 0.85,
    colorA: new THREE.Color('#083344'),
    colorB: new THREE.Color('#22D3EE'),
  },
  thinking: {
    size: 1.4,
    opacity: 0.55,
    colorA: new THREE.Color('#2E1065'),
    colorB: new THREE.Color('#A78BFA'),
  },
  speaking: {
    size: 2.2,
    opacity: 1.0,
    colorA: new THREE.Color('#4C0519'),
    colorB: new THREE.Color('#FB7185'),
  },
};

// ─── Component ───────────────────────────────────────────────────────────────
export const VoiceDust: React.FC<{ agentState: AgentState }> = ({ agentState }) => {
  const pointsRef = useRef<THREE.Points>(null);
  const matRef = useRef<THREE.ShaderMaterial>(null);

  // Persistent per-frame state (never GC'd)
  const frameState = useRef({
    velocities: new Float32Array(PARTICLE_COUNT * 3),
    shockRadius: 0,
    shockTimer: 0,
    prevState: 'idle' as AgentState,
  });

  const { positions, homePositions, randoms, fibPositions } = useMemo(() => {
    const pos = new Float32Array(PARTICLE_COUNT * 3);
    const home = new Float32Array(PARTICLE_COUNT * 3);
    const rnd = new Float32Array(PARTICLE_COUNT);
    const R = 3.5; // major radius
    const r = 1.2; // minor radius

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 2;
      const x = (R + r * Math.cos(phi)) * Math.cos(theta);
      const y = (R + r * Math.cos(phi)) * Math.sin(phi) * 0.3; // flatten
      const z = (R + r * Math.cos(phi)) * Math.sin(theta);

      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;

      home[i * 3] = x;
      home[i * 3 + 1] = y;
      home[i * 3 + 2] = z;

      rnd[i] = Math.random();
    }

    return {
      positions: pos,
      homePositions: home,
      randoms: rnd,
      fibPositions: fibonacciSphere(PARTICLE_COUNT, 3.8),
    };
  }, []);

  const scratch = useMemo(
    () => ({ colorA: new THREE.Color(), colorB: new THREE.Color() }),
    [],
  );

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uSize: { value: DUST_STATES.idle.size },
      uOpacity: { value: DUST_STATES.idle.opacity },
      uColorA: { value: DUST_STATES.idle.colorA.clone() },
      uColorB: { value: DUST_STATES.idle.colorB.clone() },
    }),
    [],
  );

  useFrame((state, delta) => {
    if (!pointsRef.current || !matRef.current) return;

    const t = state.clock.elapsedTime;
    const cfg = DUST_STATES[agentState];
    const lerpSpeed = Math.min(delta * 2, 1);
    const u = matRef.current.uniforms;
    const fs = frameState.current;
    const geo = pointsRef.current.geometry;
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const posArray = posAttr.array as Float32Array;
    const vel = fs.velocities;

    // Lerp uniforms
    u.uTime.value = t;
    u.uSize.value = THREE.MathUtils.lerp(u.uSize.value, cfg.size, lerpSpeed);
    u.uOpacity.value = THREE.MathUtils.lerp(u.uOpacity.value, cfg.opacity, lerpSpeed);
    scratch.colorA.copy(u.uColorA.value as THREE.Color).lerp(cfg.colorA, lerpSpeed);
    scratch.colorB.copy(u.uColorB.value as THREE.Color).lerp(cfg.colorB, lerpSpeed);
    (u.uColorA.value as THREE.Color).copy(scratch.colorA);
    (u.uColorB.value as THREE.Color).copy(scratch.colorB);

    // Reset velocities on state change
    if (agentState !== fs.prevState) {
      fs.velocities.fill(0);
      fs.shockRadius = 0;
      fs.shockTimer = 0;
      fs.prevState = agentState;
    }

    // ─── Per-particle physics ──────────────────────────────────────────
    const clampedDelta = Math.min(delta, 0.05); // guard against large dt

    if (agentState === 'idle') {
      // Slow Perlin noise drift from home
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const i3 = i * 3;
        const nx = noise3D(homePositions[i3] * 0.3 + t * 0.15, homePositions[i3 + 1] * 0.3, homePositions[i3 + 2] * 0.3) * 0.3;
        const ny = noise3D(homePositions[i3] * 0.3, homePositions[i3 + 1] * 0.3 + t * 0.15, homePositions[i3 + 2] * 0.3) * 0.3;
        const nz = noise3D(homePositions[i3] * 0.3, homePositions[i3 + 1] * 0.3, homePositions[i3 + 2] * 0.3 + t * 0.15) * 0.3;
        posArray[i3] = THREE.MathUtils.lerp(posArray[i3], homePositions[i3] + nx, clampedDelta * 2);
        posArray[i3 + 1] = THREE.MathUtils.lerp(posArray[i3 + 1], homePositions[i3 + 1] + ny, clampedDelta * 2);
        posArray[i3 + 2] = THREE.MathUtils.lerp(posArray[i3 + 2], homePositions[i3 + 2] + nz, clampedDelta * 2);
      }
    } else if (agentState === 'listening') {
      // Attract toward center
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const i3 = i * 3;
        const dx = -posArray[i3];
        const dy = -posArray[i3 + 1];
        const dz = -posArray[i3 + 2];
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;

        vel[i3] += nx * 0.008;
        vel[i3 + 1] += ny * 0.008;
        vel[i3 + 2] += nz * 0.008;
        vel[i3] *= 0.96;
        vel[i3 + 1] *= 0.96;
        vel[i3 + 2] *= 0.96;

        posArray[i3] += vel[i3];
        posArray[i3 + 1] += vel[i3 + 1];
        posArray[i3 + 2] += vel[i3 + 2];
      }
    } else if (agentState === 'thinking') {
      // Lerp toward Fibonacci sphere
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const i3 = i * 3;
        const ls = clampedDelta * 1.2;
        posArray[i3] = THREE.MathUtils.lerp(posArray[i3], fibPositions[i3], ls);
        posArray[i3 + 1] = THREE.MathUtils.lerp(posArray[i3 + 1], fibPositions[i3 + 1], ls);
        posArray[i3 + 2] = THREE.MathUtils.lerp(posArray[i3 + 2], fibPositions[i3 + 2], ls);
      }
    } else if (agentState === 'speaking') {
      // Shockwave emission
      fs.shockTimer += clampedDelta;
      if (fs.shockTimer >= 0.35) {
        fs.shockTimer = 0;
        fs.shockRadius = 0;
      }
      fs.shockRadius += clampedDelta * (5 / 0.35); // grows from 0 to 5 over 0.35s

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const i3 = i * 3;
        const dx = posArray[i3];
        const dy = posArray[i3 + 1];
        const dz = posArray[i3 + 2];
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;

        // Shockwave push
        if (dist < fs.shockRadius && dist > fs.shockRadius - 1.5) {
          const nx = dx / dist;
          const ny = dy / dist;
          const nz = dz / dist;
          vel[i3] += nx * 1.4 * clampedDelta;
          vel[i3 + 1] += ny * 1.4 * clampedDelta;
          vel[i3 + 2] += nz * 1.4 * clampedDelta;
        }

        // Spring back toward home
        vel[i3] += (homePositions[i3] - posArray[i3]) * 0.04;
        vel[i3 + 1] += (homePositions[i3 + 1] - posArray[i3 + 1]) * 0.04;
        vel[i3 + 2] += (homePositions[i3 + 2] - posArray[i3 + 2]) * 0.04;
        vel[i3] *= 0.88;
        vel[i3 + 1] *= 0.88;
        vel[i3 + 2] *= 0.88;

        posArray[i3] += vel[i3];
        posArray[i3 + 1] += vel[i3 + 1];
        posArray[i3 + 2] += vel[i3 + 2];
      }
    }

    posAttr.needsUpdate = true;
  });

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute
          attach="attributes-position"
          count={PARTICLE_COUNT}
          array={positions}
          itemSize={3}
        />
        <bufferAttribute
          attach="attributes-aRandom"
          count={PARTICLE_COUNT}
          array={randoms}
          itemSize={1}
        />
      </bufferGeometry>
      <shaderMaterial
        ref={matRef}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
};
