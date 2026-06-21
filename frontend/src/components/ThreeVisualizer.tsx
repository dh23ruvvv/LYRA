import React, { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { MeshDistortMaterial, Sphere, Sparkles, Environment, Lightformer } from '@react-three/drei';
import * as THREE from 'three';


export type AgentState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface ThreeVisualizerProps {
  agentState: AgentState;
  focusX?: number;
}

// ─── State configuration ────────────────────────────────────────────────────
// The orb's whole "personality" lives in this one table. MeshDistortMaterial
// (built on MeshPhysicalMaterial) handles the noisy surface + real PBR shading
// for us, so there's no hand-rolled shader to maintain — just lerp every knob
// toward whichever row is active.
interface OrbState {
  color: string;
  emissive: string;
  emissiveIntensity: number;
  distort: number;
  speed: number;
  scale: number;
}

const ORB_STATES: Record<AgentState, OrbState> = {
  idle: {
    color: '#064E3B', emissive: '#10B981', emissiveIntensity: 0.5,
    distort: 0.18, speed: 1.2, scale: 1,
  },
  listening: {
    color: '#083344', emissive: '#22D3EE', emissiveIntensity: 0.85,
    distort: 0.3, speed: 3, scale: 1.06,
  },
  thinking: {
    color: '#2E1065', emissive: '#A78BFA', emissiveIntensity: 1.05,
    distort: 0.14, speed: 5.5, scale: 0.92,
  },
  speaking: {
    color: '#4C0519', emissive: '#FB7185', emissiveIntensity: 1.25,
    distort: 0.42, speed: 2.2, scale: 1.1,
  },
};

// Built once at module load — never allocate a THREE.Color inside useFrame.
const STATE_COLORS = (Object.keys(ORB_STATES) as AgentState[]).reduce((acc, key) => {
  const s = ORB_STATES[key];
  acc[key] = { color: new THREE.Color(s.color), emissive: new THREE.Color(s.emissive) };
  return acc;
}, {} as Record<AgentState, { color: THREE.Color; emissive: THREE.Color }>);

/** Organic burst of extra motion while speaking, so the orb reads as "talking". */
const speechBurst = (t: number) => Math.max(0, Math.sin(t * 3.3)) * Math.max(0, Math.sin(t * 1.05 + 0.5));

// ─── Thinking-state halo rings ──────────────────────────────────────────────

const RING_RADII = [1.5, 1.66, 1.82] as const;

const OrbitRings: React.FC<{ active: boolean }> = ({ active }) => {
  const groups = useRef<(THREE.Group | null)[]>([null, null, null]);
  const mats = useRef<(THREE.MeshBasicMaterial | null)[]>([null, null, null]);
  const visibility = useRef(0);

  useFrame((_, delta) => {
    visibility.current = THREE.MathUtils.lerp(visibility.current, active ? 1 : 0, delta * 2.5);
    groups.current.forEach((g, i) => {
      if (!g) return;
      g.rotation.z += delta * (0.4 + i * 0.18) * (i % 2 === 0 ? 1 : -1);
      g.scale.setScalar(THREE.MathUtils.lerp(0.85, 1, visibility.current));
    });
    mats.current.forEach((m, i) => {
      if (m) m.opacity = visibility.current * (0.45 - i * 0.1);
    });
  });

  return (
    <>
      {RING_RADII.map((r, i) => (
        <group
          key={i}
          ref={(el) => { groups.current[i] = el; }}
          rotation={[Math.PI / 2.3 + i * 0.4, i * 0.7, 0.25]}
        >
          <mesh>
            <torusGeometry args={[r, 0.012, 8, 96]} />
            <meshBasicMaterial
              ref={(el) => { mats.current[i] = el; }}
              color="#A78BFA"
              transparent
              opacity={0}
              depthWrite={false}
            />
          </mesh>
        </group>
      ))}
    </>
  );
};

// ─── Orb ─────────────────────────────────────────────────────────────────────

const Orb: React.FC<{ agentState: AgentState; focusX: number }> = ({ agentState, focusX }) => {
  const groupRef = useRef<THREE.Group>(null);
  const meshRef = useRef<THREE.Mesh>(null);
  const materialRef = useRef<any>(null);
  const cfg = ORB_STATES[agentState];

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const lerpSpeed = Math.min(delta * 3, 1);
    const burst = agentState === 'speaking' ? speechBurst(t) : 0;

    // Surface: lerp every PBR knob toward the active mood's row.
    if (materialRef.current) {
      const mat = materialRef.current;
      mat.distort = THREE.MathUtils.lerp(mat.distort, cfg.distort + burst * 0.16, lerpSpeed);
      mat.speed = THREE.MathUtils.lerp(mat.speed, cfg.speed, lerpSpeed);
      mat.emissiveIntensity = THREE.MathUtils.lerp(mat.emissiveIntensity, cfg.emissiveIntensity + burst * 0.5, lerpSpeed);
      mat.color.lerp(STATE_COLORS[agentState].color, lerpSpeed);
      mat.emissive.lerp(STATE_COLORS[agentState].emissive, lerpSpeed);
    }

    // Group: settle toward the centre of the left panel; Y has subtle wander
    // and pointer parallax so the orb feels alive. X is locked to the
    // focusX column so it stays on the same vertical line as the mic button.
    if (groupRef.current) {
      const wanderY = Math.cos(t * 0.09) * 0.1;
      const baseX = focusX * (state.viewport.width / 2);
      groupRef.current.position.x = THREE.MathUtils.lerp(
        groupRef.current.position.x, baseX, delta * 1.1
      );
      groupRef.current.position.y = THREE.MathUtils.lerp(
        groupRef.current.position.y, wanderY + state.pointer.y * 0.1, delta * 1.1
      );
    }

    // Mesh: idle breathing + pointer tilt, or a steady spin while thinking.
    if (meshRef.current) {
      if (agentState === 'thinking') {
        meshRef.current.rotation.y += delta * 1.5;
        meshRef.current.rotation.x += delta * 0.6;
      } else {
        meshRef.current.rotation.y = THREE.MathUtils.lerp(meshRef.current.rotation.y, state.pointer.x * 0.25, delta * 1.5);
        meshRef.current.rotation.x = THREE.MathUtils.lerp(meshRef.current.rotation.x, -state.pointer.y * 0.18, delta * 1.5);
      }
      meshRef.current.position.y = Math.sin(t * 0.55) * 0.1;

      const breathe = agentState === 'idle' ? Math.sin(t * 1.1) * 0.04 : 0;
      const viewportScale = THREE.MathUtils.clamp(state.viewport.width / 9, 0.55, 1.15);
      const targetScale = (cfg.scale + breathe + burst * 0.08) * viewportScale;
      meshRef.current.scale.setScalar(THREE.MathUtils.lerp(meshRef.current.scale.x, targetScale, delta * 3));
    }
  });

  return (
    <group ref={groupRef}>
      {/* A small light glued to the orb's own color gives nearby Sparkles a
          believable colored glow without a second render pass. */}
      <pointLight position={[0.6, 0.6, 2.4]} intensity={1.4} distance={9} color={cfg.emissive} />
      <Sphere ref={meshRef} args={[1, 64, 64]}>
        <MeshDistortMaterial
          ref={materialRef}
          color={ORB_STATES.idle.color}
          emissive={ORB_STATES.idle.emissive}
          emissiveIntensity={ORB_STATES.idle.emissiveIntensity}
          distort={ORB_STATES.idle.distort}
          speed={ORB_STATES.idle.speed}
          metalness={0.55}
          roughness={0.18}
          clearcoat={1}
          clearcoatRoughness={0.06}
          sheen={1}
          sheenColor="#ffffff"
          sheenRoughness={0.35}
          iridescence={0.3}
          iridescenceIOR={1.3}
          envMapIntensity={1.5}
        />
      </Sphere>
      <OrbitRings active={agentState === 'thinking'} />
    </group>
  );
};


// ─── Scene ───────────────────────────────────────────────────────────────────

export const ThreeVisualizer: React.FC<ThreeVisualizerProps> = ({ agentState, focusX = -0.5 }) => {
  const cfg = ORB_STATES[agentState];
  const particleColor = agentState === 'idle' ? '#34D399' : cfg.emissive;

  // Memoized so the studio environment only re-bakes when the mood actually
  // changes (4 possible colors total) — not on every unrelated app re-render.
  const studioLights = useMemo(
    () => (
      <>
        <Lightformer form="ring" color="#ffffff" intensity={3} position={[3, 3, 2]} scale={4} />
        <Lightformer form="rect" color={cfg.emissive} intensity={1.6} position={[-4, -2, -2]} scale={[6, 3, 1]} />
        <Lightformer form="circle" color="#10B981" intensity={0.6} position={[0, -4, 3]} scale={3} />
      </>
    ),
    [cfg.emissive]
  );

  return (
    <div className="three-visualizer-container">
      <Canvas
        camera={{ position: [0, 0, 5.5], fov: 45 }}
        gl={{ antialias: true, alpha: true }}
        dpr={[1, 2]}
        style={{ background: 'transparent' }}
      >
        <ambientLight intensity={0.25} />
        <directionalLight position={[4, 6, 5]} intensity={1} color="#ffffff" />

        {/* Procedural studio rig — gives the material real reflections
            instead of a flat painted highlight, with no HDR file to load. */}
        <Environment resolution={256} frames={1}>
          {studioLights}
        </Environment>

        <Orb agentState={agentState} focusX={focusX} />


        <Sparkles
          count={280}
          scale={[22, 14, 10]}
          size={agentState === 'speaking' ? 2.2 : 1.1}
          speed={agentState === 'listening' ? 1.3 : 0.3}
          opacity={agentState === 'idle' ? 0.22 : 0.4}
          color={particleColor}
        />
      </Canvas>
    </div>
  );
};