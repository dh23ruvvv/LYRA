import { useRef, useCallback, useState, useEffect } from 'react';

export const useAudioStream = (onAudioReady: (data: ArrayBuffer) => void) => {
  const audioContextRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [isRecording, setIsRecording] = useState(false);

  // Store the callback in a ref so the AudioWorklet port handler
  // always calls the latest version, even if sendAudio changes
  // due to a WebSocket reconnection.
  const onAudioReadyRef = useRef(onAudioReady);
  onAudioReadyRef.current = onAudioReady;

  const stopRecording = useCallback(() => {
    if (workletNodeRef.current) {
      workletNodeRef.current.port.onmessage = null;
      workletNodeRef.current.disconnect();
      workletNodeRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    setIsRecording(false);
    console.log("[Mic] Recording stopped");
  }, []);

  // Cleanup on unmount — release microphone and AudioContext
  useEffect(() => {
    return () => {
      stopRecording();
    };
  }, [stopRecording]);

  const startRecording = useCallback(async () => {
    // Double-start guard — prevent duplicate recordings
    if (audioContextRef.current) {
      console.log("[Mic] Already recording — ignoring duplicate start");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 16000
        } 
      });
      streamRef.current = stream;

      const audioContext = new AudioContext({ sampleRate: 16000 });
      audioContextRef.current = audioContext;

      await audioContext.audioWorklet.addModule('/audio-processor.js');
      
      const source = audioContext.createMediaStreamSource(stream);
      const workletNode = new AudioWorkletNode(audioContext, 'pcm-processor');
      workletNodeRef.current = workletNode;

      workletNode.port.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          // Always call the latest callback via ref — never stale
          onAudioReadyRef.current(event.data);
        }
      };

      source.connect(workletNode);
      // We do NOT connect workletNode to destination to prevent feedback
      
      setIsRecording(true);
      console.log("[Mic] Recording started — capturing PCM 16kHz");
    } catch (err) {
      console.error("[Mic] Microphone access failed", err);
      // Clean up any partially created resources
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
      if (audioContextRef.current) {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
      alert("Could not access microphone. Please check permissions.");
    }
  }, []); // No deps — callback accessed via ref

  return { isRecording, startRecording, stopRecording };
};
