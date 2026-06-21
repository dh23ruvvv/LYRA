class PCMProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0) {
      const channelData = input[0]; // Mono
      
      // Removed silence gating to allow Deepgram to receive silence and trigger endpointing correctly
      
      // Convert Float32 (-1 to 1) -> Int16 (-32768 to 32767)
      const pcmData = new Int16Array(channelData.length);
      for (let i = 0; i < channelData.length; i++) {
        const s = Math.max(-1, Math.min(1, channelData[i]));
        pcmData[i] = s < 0 ? s * 32768 : s * 32767;
      }
      // Use Transferable Objects for zero-copy
      this.port.postMessage(pcmData.buffer, [pcmData.buffer]);
    }
    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
