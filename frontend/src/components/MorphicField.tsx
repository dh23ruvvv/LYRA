import React, { useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { AgentState } from './ThreeVisualizer';

// ─── Inline simplex noise (Ashima / Stefan Gustavson) ────────────────────────
// ~80 lines of battle-tested GLSL 3D simplex noise so we don't need glsl-noise.
const SIMPLEX_NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0))
  + i.y + vec4(0.0, i1.y, i2.y, 1.0))
  + i.x + vec4(0.0, i1.x, i2.x, 1.0));

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
`;

// ─── Vertex shader ───────────────────────────────────────────────────────────
const vertexShader = /* glsl */ `
${SIMPLEX_NOISE_GLSL}

uniform float uTime;
uniform float uAmplitude;
uniform float uFrequency;
uniform float uState;

varying float vHeight;

void main() {
  float noise = snoise(vec3(position.x * uFrequency, position.z * uFrequency, uTime));
  float displaced = noise * uAmplitude;

  // Speaking-state pulse: radial sine wave emanating from center
  if (uState > 2.5) {
    float dist = distance(position.xz, vec2(0.0));
    float pulse = sin(dist * 4.0 - uTime * 8.0) * 0.12;
    displaced += pulse;
  }

  vec3 newPos = vec3(position.x, displaced, position.z);
  vHeight = (displaced + uAmplitude) / (uAmplitude * 2.0);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(newPos, 1.0);
}
`;

// ─── Fragment shader ─────────────────────────────────────────────────────────
const fragmentShader = /* glsl */ `
uniform vec3 uColorA;
uniform vec3 uColorB;

varying float vHeight;

void main() {
  vec3 color = mix(uColorA, uColorB, vHeight);
  gl_FragColor = vec4(color, vHeight * 0.6 + 0.05);
}
`;

// ─── State configs ───────────────────────────────────────────────────────────
interface FieldState {
  amplitude: number;
  frequency: number;
  colorA: THREE.Color;
  colorB: THREE.Color;
  stateIndex: number;
}

const FIELD_STATES: Record<AgentState, FieldState> = {
  idle: {
    amplitude: 0.18,
    frequency: 0.4,
    colorA: new THREE.Color('#064E3B'),
    colorB: new THREE.Color('#10B981'),
    stateIndex: 0,
  },
  listening: {
    amplitude: 0.55,
    frequency: 1.8,
    colorA: new THREE.Color('#083344'),
    colorB: new THREE.Color('#22D3EE'),
    stateIndex: 1,
  },
  thinking: {
    amplitude: 0.35,
    frequency: 3.5,
    colorA: new THREE.Color('#2E1065'),
    colorB: new THREE.Color('#A78BFA'),
    stateIndex: 2,
  },
  speaking: {
    amplitude: 0.72,
    frequency: 1.2,
    colorA: new THREE.Color('#4C0519'),
    colorB: new THREE.Color('#FB7185'),
    stateIndex: 3,
  },
};

// ─── Component ───────────────────────────────────────────────────────────────
export const MorphicField: React.FC<{ agentState: AgentState }> = ({ agentState }) => {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  // Lerp scratch colors (allocated once, never inside the hot loop)
  const scratch = useMemo(
    () => ({ colorA: new THREE.Color(), colorB: new THREE.Color() }),
    [],
  );

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uState: { value: 0 },
      uAmplitude: { value: FIELD_STATES.idle.amplitude },
      uFrequency: { value: FIELD_STATES.idle.frequency },
      uColorA: { value: FIELD_STATES.idle.colorA.clone() },
      uColorB: { value: FIELD_STATES.idle.colorB.clone() },
    }),
    [],
  );

  useFrame((state, delta) => {
    if (!matRef.current) return;
    const u = matRef.current.uniforms;
    const cfg = FIELD_STATES[agentState];
    const lerpSpeed = Math.min(delta * 2, 1);

    u.uTime.value = state.clock.elapsedTime * 0.35;
    u.uState.value = THREE.MathUtils.lerp(u.uState.value, cfg.stateIndex, lerpSpeed);
    u.uAmplitude.value = THREE.MathUtils.lerp(u.uAmplitude.value, cfg.amplitude, lerpSpeed);
    u.uFrequency.value = THREE.MathUtils.lerp(u.uFrequency.value, cfg.frequency, lerpSpeed);

    // Lerp colors without allocating
    scratch.colorA.copy(u.uColorA.value as THREE.Color).lerp(cfg.colorA, lerpSpeed);
    scratch.colorB.copy(u.uColorB.value as THREE.Color).lerp(cfg.colorB, lerpSpeed);
    (u.uColorA.value as THREE.Color).copy(scratch.colorA);
    (u.uColorB.value as THREE.Color).copy(scratch.colorB);
  });

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -2.2, 0]}>
      <planeGeometry args={[28, 28, 128, 128]} />
      <shaderMaterial
        ref={matRef}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
};
