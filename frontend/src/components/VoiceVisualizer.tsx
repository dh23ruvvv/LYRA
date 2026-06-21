import React, { useEffect, useRef } from 'react';

export type AgentState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface VoiceVisualizerProps {
  agentState: AgentState;
}

export const VoiceVisualizer: React.FC<VoiceVisualizerProps> = ({ agentState }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animationRef = useRef<number | null>(null);
  const phaseRef = useRef<number>(0);
  const rotationRef = useRef<number>(0);
  const pulseRef = useRef<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * window.devicePixelRatio;
      canvas.height = rect.height * window.devicePixelRatio;
      ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    // Render loop
    const render = () => {
      const width = canvas.width / window.devicePixelRatio;
      const height = canvas.height / window.devicePixelRatio;

      // Clean canvas with transparent trail for motion blur
      ctx.fillStyle = 'rgba(8, 10, 16, 0.15)'; // matches var(--bg-main)
      ctx.fillRect(0, 0, width, height);

      // Increment animation clocks
      phaseRef.current += 0.04;
      rotationRef.current += 0.015;
      pulseRef.current += 0.05;

      const drawWave = (
        amplitude: number,
        frequency: number,
        opacity: number,
        color: string,
        phaseOffset: number,
        lineWidth: number = 2
      ) => {
        ctx.strokeStyle = color;
        ctx.globalAlpha = opacity;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.shadowBlur = agentState !== 'idle' ? 12 : 0;
        ctx.shadowColor = color;

        ctx.beginPath();
        for (let x = 0; x < width; x++) {
          const taper = Math.sin((x / width) * Math.PI); // Tapers edges to zero
          const y =
            Math.sin(x * frequency + phaseRef.current + phaseOffset) *
              amplitude *
              taper +
            height / 2;

          if (x === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
        ctx.shadowBlur = 0; // reset
        ctx.globalAlpha = 1.0;
      };

      if (agentState === 'idle') {
        // IDLE: Calm, breathing waves
        const amp = 8 + Math.sin(pulseRef.current) * 3;
        drawWave(amp, 0.01, 0.4, '#06B6D4', 0, 1.5);
        drawWave(amp * 0.7, 0.015, 0.3, '#8B5CF6', Math.PI / 3, 1.5);
      } 
      else if (agentState === 'listening') {
        // LISTENING: Jittery, active waves
        const noise = Math.random() * 8;
        const amp = 28 + noise;
        drawWave(amp, 0.02, 0.85, '#06B6D4', 0, 2.5);
        drawWave(amp * 0.7, 0.035, 0.55, '#3B82F6', Math.PI / 4, 2);
        drawWave(amp * 0.4, 0.05, 0.35, '#8B5CF6', Math.PI / 2, 1.5);
      } 
      else if (agentState === 'thinking') {
        // THINKING: Rotating, pulsing particle orb in center
        const centerX = width / 2;
        const centerY = height / 2;
        const baseRadius = 25 + Math.sin(pulseRef.current * 2) * 5;

        // Glow effect
        const gradient = ctx.createRadialGradient(
          centerX, centerY, 0,
          centerX, centerY, baseRadius * 1.5
        );
        gradient.addColorStop(0, 'rgba(139, 92, 246, 0.3)'); // accent-purple
        gradient.addColorStop(0.5, 'rgba(6, 182, 212, 0.15)'); // accent-cyan
        gradient.addColorStop(1, 'rgba(8, 10, 16, 0)');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(centerX, centerY, baseRadius * 1.8, 0, Math.PI * 2);
        ctx.fill();

        // Draw 3 orbiting rings
        for (let i = 0; i < 3; i++) {
          const rotationAngle = rotationRef.current * (i % 2 === 0 ? 1 : -1) + (i * Math.PI) / 3;
          ctx.strokeStyle = i === 0 ? '#06B6D4' : i === 1 ? '#8B5CF6' : '#3B82F6';
          ctx.lineWidth = 2 - i * 0.3;
          ctx.globalAlpha = 0.8 - i * 0.15;
          ctx.shadowBlur = 10;
          ctx.shadowColor = ctx.strokeStyle;

          ctx.beginPath();
          // Draw ellipse to give 3D tilt look
          ctx.save();
          ctx.translate(centerX, centerY);
          ctx.rotate(rotationAngle);
          ctx.scale(1, 0.35 + i * 0.1);
          ctx.arc(0, 0, baseRadius + i * 6, 0, Math.PI * 2);
          ctx.restore();
          ctx.stroke();
        }
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1.0;
      } 
      else if (agentState === 'speaking') {
        // SPEAKING: Flowing waves with higher amplitude
        const voiceEnvelope = Math.sin(pulseRef.current * 1.5) * 12;
        const amp = 32 + Math.max(0, voiceEnvelope);
        drawWave(amp, 0.012, 0.9, '#8B5CF6', 0, 3);
        drawWave(amp * 0.75, 0.022, 0.6, '#06B6D4', Math.PI / 3, 2);
        drawWave(amp * 0.5, 0.032, 0.4, '#3B82F6', Math.PI / 1.5, 1.5);
      }

      animationRef.current = requestAnimationFrame(render);
    };

    render();

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
      window.removeEventListener('resize', resizeCanvas);
    };
  }, [agentState]);

  return (
    <div className="visualizer-container">
      <canvas ref={canvasRef} />
    </div>
  );
};
