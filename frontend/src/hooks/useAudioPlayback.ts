import { useRef, useCallback, useState, useEffect } from 'react';

export const useAudioPlayback = () => {
  const audioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const activeSourcesRef = useRef<number>(0);
  const generationRef = useRef<number>(0);

  // Cleanup AudioContext on unmount only
  useEffect(() => {
    return () => {
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
    };
  }, []);

  // Lazily create the AudioContext on first use.
  // This ensures it's always triggered by a user gesture chain
  // (user clicks mic → speaks → backend replies → playChunk called).
  const getAudioContext = useCallback(() => {
    if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
      audioContextRef.current = new AudioContext({ sampleRate: 24000 });
      nextStartTimeRef.current = 0;
    }
    return audioContextRef.current;
  }, []);

  const playChunk = useCallback(async (pcmData: ArrayBuffer) => {
    // Guard: skip empty or too-small buffers
    if (!pcmData || pcmData.byteLength < 2) return;

    const ctx = getAudioContext();

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch (e) {
        console.error('[Audio] Failed to resume AudioContext:', e);
        return;
      }
    }

    // Convert Int16 PCM → Float32 for Web Audio API
    const int16Array = new Int16Array(pcmData);
    if (int16Array.length === 0) return;
    
    const float32Array = new Float32Array(int16Array.length);
    for (let i = 0; i < int16Array.length; i++) {
      float32Array[i] = int16Array[i] / 32768.0;
    }

    const buffer = ctx.createBuffer(1, float32Array.length, 24000);
    buffer.getChannelData(0).set(float32Array);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const currentTime = ctx.currentTime;
    if (nextStartTimeRef.current < currentTime) {
      nextStartTimeRef.current = currentTime;
    }

    source.start(nextStartTimeRef.current);
    nextStartTimeRef.current += buffer.duration;

    // Track active sources with generation counter
    const gen = generationRef.current;
    if (activeSourcesRef.current === 0) {
      setIsPlaying(true);
    }
    activeSourcesRef.current += 1;
    
    source.onended = () => {
      // Ignore stale callbacks from a previous generation (after stop() was called)
      if (gen !== generationRef.current) return;
      activeSourcesRef.current -= 1;
      if (activeSourcesRef.current <= 0) {
        activeSourcesRef.current = 0;
        setIsPlaying(false);
      }
    };
  }, [getAudioContext]);

  const stop = useCallback(() => {
    // Increment generation so stale onended callbacks are ignored
    generationRef.current += 1;
    activeSourcesRef.current = 0;
    setIsPlaying(false);
    
    // Reset the playback timeline but DON'T close the AudioContext
    // Closing and recreating contexts can hit browser limits (~6 in Chrome)
    nextStartTimeRef.current = 0;
    
    // Suspend the context to stop all scheduled audio immediately
    if (audioContextRef.current && audioContextRef.current.state === 'running') {
      audioContextRef.current.suspend().then(() => {
        // Context is now suspended — will be resumed on next playChunk
      }).catch(() => {});
    }
  }, []);

  return { playChunk, stop, isPlaying };
};
