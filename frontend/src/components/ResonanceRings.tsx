import React, { useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { AgentState } from './ThreeVisualizer';

const POOL_SIZE = 12;

// ─── State color palettes ────────────────────────────────────────────────────
const STATE_COLORS: Record<AgentState, THREE.Color> = {
  idle: new THREE.Color('#10B981'),
  listening: new THREE.Color('#22D3EE'),
  thinking: new THREE.Color('#A78BFA'),
  speaking: new THREE.Color('#FB7185'),
};

// Speaking-state color cycle
const SPEAK_COLORS = [
  new THREE.Color('#10B981'), // teal
  new THREE.Color('#A78BFA'), // violet
  new THREE.Color('#FB7185'), // pink
];

// ─── Ring data ───────────────────────────────────────────────────────────────
interface RingData {
  active: boolean;
  life: number;
  maxLife: number;
  direction: 'out' | 'in';
  startRadius: number;
  endRadius: number;
  axis: THREE.Vector3;
  rotSpeed: number;
  color: THREE.Color;
}

// ─── Component ───────────────────────────────────────────────────────────────
export const ResonanceRings: React.FC<{ agentState: AgentState }> = ({ agentState }) => {
  const groupRef = useRef<THREE.Group>(null);

  // Pool of mesh refs
  const meshRefs = useRef<(THREE.Mesh | null)[]>(new Array(POOL_SIZE).fill(null));
  const matRefs = useRef<(THREE.MeshBasicMaterial | null)[]>(new Array(POOL_SIZE).fill(null));

  // Ring data array (never re-allocated)
  const ringData = useRef<RingData[]>(
    Array.from({ length: POOL_SIZE }, () => ({
      active: false,
      life: 0,
      maxLife: 1.8,
      direction: 'out' as const,
      startRadius: 0.8,
      endRadius: 3.5,
      axis: new THREE.Vector3(0, 1, 0),
      rotSpeed: 0.5 + Math.random() * 1.5,
      color: new THREE.Color('#10B981'),
    })),
  );

  // Emission timer
  const emitState = useRef({
    timer: 0,
    speakColorIndex: 0,
    prevState: 'idle' as AgentState,
    thinkingInitialized: false,
  });

  // Shared geometry (created once)
  const torusGeo = useMemo(() => new THREE.TorusGeometry(1, 0.008, 8, 80), []);

  const emit = (direction: 'out' | 'in', color: THREE.Color) => {
    const data = ringData.current;
    // Find first inactive ring
    const idx = data.findIndex((r) => !r.active);
    if (idx === -1) return; // pool exhausted

    const ring = data[idx];
    ring.active = true;
    ring.life = 0;
    ring.direction = direction;
    ring.startRadius = direction === 'out' ? 0.8 : 3.5;
    ring.endRadius = direction === 'out' ? 3.5 : 0.8;
    ring.maxLife = direction === 'out' ? 1.8 : 1.5;
    ring.color.copy(color);
    ring.rotSpeed = 0.5 + Math.random() * 1.5;

    // Random axis tilt
    ring.axis.set(
      (Math.random() - 0.5) * 2,
      1,
      (Math.random() - 0.5) * 2,
    ).normalize();

    // Set initial mesh state
    const mesh = meshRefs.current[idx];
    const mat = matRefs.current[idx];
    if (mesh) {
      mesh.visible = true;
      mesh.scale.setScalar(ring.startRadius);
      mesh.rotation.set(
        ring.axis.x * Math.PI * 0.5,
        ring.axis.y * Math.PI * 0.5,
        ring.axis.z * Math.PI * 0.5,
      );
    }
    if (mat) {
      mat.color.copy(color);
      mat.opacity = 0;
    }
  };

  useFrame((_, delta) => {
    const data = ringData.current;
    const es = emitState.current;
    const clampedDelta = Math.min(delta, 0.05);

    // ─── Handle state transitions ──────────────────────────────────────
    if (agentState !== es.prevState) {
      // Deactivate all rings on state change
      data.forEach((r) => {
        r.active = false;
      });
      meshRefs.current.forEach((m) => {
        if (m) m.visible = false;
      });
      es.timer = 0;
      es.thinkingInitialized = false;
      es.prevState = agentState;
    }

    // ─── Thinking: 3 permanent precessing rings ────────────────────────
    if (agentState === 'thinking') {
      if (!es.thinkingInitialized) {
        const axes = [
          new THREE.Vector3(1, 0, 0), // XY plane
          new THREE.Vector3(0, 0, 1), // XZ plane (tilted)
          new THREE.Vector3(0.5, 0.5, 0.5).normalize(), // YZ-ish
        ];
        const rotations = [0, 1.0, 0.5];

        for (let i = 0; i < 3 && i < POOL_SIZE; i++) {
          data[i].active = true;
          data[i].life = 0;
          data[i].maxLife = Infinity; // permanent
          data[i].direction = 'out';
          data[i].startRadius = 2.2;
          data[i].endRadius = 2.2;
          data[i].color.copy(STATE_COLORS.thinking);
          data[i].axis.copy(axes[i]);
          data[i].rotSpeed = 0.3 + i * 0.18;

          const mesh = meshRefs.current[i];
          const mat = matRefs.current[i];
          if (mesh) {
            mesh.visible = true;
            mesh.scale.setScalar(2.2);
            mesh.rotation.set(rotations[i], 0, i * 0.7);
          }
          if (mat) {
            mat.color.copy(STATE_COLORS.thinking);
            mat.opacity = 0.45;
          }
        }
        es.thinkingInitialized = true;
      }

      // Precess the 3 rings slowly
      for (let i = 0; i < 3; i++) {
        const mesh = meshRefs.current[i];
        if (mesh && data[i].active) {
          mesh.rotation.x += clampedDelta * (0.15 + i * 0.1);
          mesh.rotation.y += clampedDelta * (0.1 + i * 0.08);
        }
      }
      return; // no emission logic for thinking
    }

    // ─── Emission timing ───────────────────────────────────────────────
    const emissionInterval =
      agentState === 'idle' ? 6.0 :
      agentState === 'listening' ? 0.65 :
      agentState === 'speaking' ? 0.38 :
      Infinity;

    es.timer += clampedDelta;
    if (es.timer >= emissionInterval) {
      es.timer = 0;

      if (agentState === 'idle') {
        emit('out', STATE_COLORS.idle);
      } else if (agentState === 'listening') {
        emit('in', STATE_COLORS.listening);
      } else if (agentState === 'speaking') {
        const color = SPEAK_COLORS[es.speakColorIndex % SPEAK_COLORS.length];
        es.speakColorIndex++;
        emit('out', color);
      }
    }

    // ─── Update active rings ───────────────────────────────────────────
    for (let i = 0; i < POOL_SIZE; i++) {
      const ring = data[i];
      if (!ring.active) continue;

      ring.life += clampedDelta;

      // Check expiry (not for thinking, handled above)
      if (ring.life >= ring.maxLife) {
        ring.active = false;
        const mesh = meshRefs.current[i];
        if (mesh) mesh.visible = false;
        continue;
      }

      const t = ring.life / ring.maxLife;
      const currentRadius = THREE.MathUtils.lerp(ring.startRadius, ring.endRadius, t);
      const opacity = Math.sin(t * Math.PI) * 0.7;

      const mesh = meshRefs.current[i];
      const mat = matRefs.current[i];

      if (mesh) {
        mesh.scale.setScalar(currentRadius);
        mesh.rotation.x += clampedDelta * ring.rotSpeed;
        mesh.rotation.z += clampedDelta * ring.rotSpeed * 0.3;
      }
      if (mat) {
        mat.opacity = opacity;
      }
    }
  });

  return (
    <group ref={groupRef}>
      {Array.from({ length: POOL_SIZE }, (_, i) => (
        <mesh
          key={i}
          ref={(el) => { meshRefs.current[i] = el; }}
          visible={false}
          geometry={torusGeo}
        >
          <meshBasicMaterial
            ref={(el) => { matRefs.current[i] = el; }}
            color="#10B981"
            transparent
            opacity={0}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
    </group>
  );
};
