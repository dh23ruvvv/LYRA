import { useEffect, useRef, useCallback, useState } from 'react';
import { WSMessage } from '../types';

export const useWebSocket = (url: string, onMessage: (msg: WSMessage) => void, onAudio: (data: ArrayBuffer) => void) => {
  const wsRef = useRef<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const attemptRef = useRef(0);
  const closingRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const heartbeatRef = useRef<ReturnType<typeof setInterval>>();

  // Store callbacks in refs so the WebSocket handlers always call the latest version
  // without needing to re-create the connect function (which would tear down the connection).
  const onMessageRef = useRef(onMessage);
  const onAudioRef = useRef(onAudio);
  useEffect(() => { onMessageRef.current = onMessage; }, [onMessage]);
  useEffect(() => { onAudioRef.current = onAudio; }, [onAudio]);

  const stopHeartbeat = useCallback(() => {
    if (heartbeatRef.current) {
      clearInterval(heartbeatRef.current);
      heartbeatRef.current = undefined;
    }
  }, []);

  const startHeartbeat = useCallback(() => {
    stopHeartbeat();
    heartbeatRef.current = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: 'ping' }));
        } catch (e) {
          // Connection might be closing
        }
      }
    }, 25000); // 25 second heartbeat
  }, [stopHeartbeat]);

  const connect = useCallback(() => {
    // Don't connect with empty URL (before auth completes)
    if (!url) return;
    if (wsRef.current?.readyState === WebSocket.OPEN || wsRef.current?.readyState === WebSocket.CONNECTING) return;

    closingRef.current = false;
    console.log("[WS] Connecting to:", url);
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => {
      console.log("[WS] Connected");
      setIsConnected(true);
      attemptRef.current = 0; // Reset on successful connection
      startHeartbeat();
    };

    ws.onclose = () => {
      console.log("[WS] Closed");
      setIsConnected(false);
      wsRef.current = null;
      stopHeartbeat();

      // Only reconnect if this wasn't an intentional close
      if (!closingRef.current) {
        attemptRef.current += 1;
        // Exponential backoff: 1s, 2s, 4s, 8s, 16s, max 30s — never gives up
        const delay = Math.min(1000 * Math.pow(2, attemptRef.current - 1), 30000);
        console.log(`[WS] Reconnecting in ${delay}ms (attempt ${attemptRef.current})`);
        
        // Notify UI about disconnection
        onMessageRef.current({ type: 'error', message: `Connection lost. Reconnecting... (attempt ${attemptRef.current})` });
        
        reconnectTimerRef.current = setTimeout(() => connect(), delay);
      }
    };

    ws.onerror = (err) => {
      console.error("[WS] Error", err);
      // Don't call ws.close() here — the browser will fire onclose automatically after onerror.
    };

    ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        onAudioRef.current(event.data);
      } else {
        try {
          const msg = JSON.parse(event.data);
          // Ignore pong messages (server heartbeat response)
          if (msg.type === 'pong') return;
          onMessageRef.current(msg);
        } catch (e) {
          console.error("[WS] Failed to parse message", e);
        }
      }
    };

    wsRef.current = ws;
  }, [url, startHeartbeat, stopHeartbeat]); // Only depend on URL and heartbeat fns

  useEffect(() => {
    connect();
    return () => {
      closingRef.current = true; // Signal that this close is intentional
      stopHeartbeat();
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect, stopHeartbeat]);

  const sendAudio = useCallback((data: ArrayBuffer) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(data);
    }
  }, []);

  const sendJson = useCallback((data: any) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(data));
    }
  }, []);

  return { isConnected, sendAudio, sendJson };
};
