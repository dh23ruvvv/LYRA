import { useState, useCallback, useRef, useEffect } from 'react';
import { useWebSocket } from './hooks/useWebSocket';
import { useAudioStream } from './hooks/useAudioStream';
import { useAudioPlayback } from './hooks/useAudioPlayback';
import { CorrectionItem, WSMessage } from './types';
import { Mic, Square, History as HistoryIcon, X, User, Sparkles, Lightbulb, BookOpen, Clock, Activity, AlertCircle, ArrowRight } from 'lucide-react';
import { ThreeVisualizer, AgentState } from './components/ThreeVisualizer';
import { motion, AnimatePresence } from 'framer-motion';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

interface Interaction {
  id: string;
  userText: string;
  assistantText: string;
  corrections: CorrectionItem[];
  timestamp: string;
}

function App() {
  const [userId, setUserId] = useState<number | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [interactions, setInteractions] = useState<Interaction[]>([]);
  const [currentTranscript, setCurrentTranscript] = useState('');
  const [activeTab, setActiveTab] = useState<'conversation' | 'transcription'>('conversation');
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [agentState, setAgentState] = useState<AgentState>('idle');
  const scrollRef = useRef<HTMLDivElement>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const currentInteractionId = useRef<string | null>(null);

  const { playChunk, stop: stopPlayback, isPlaying } = useAudioPlayback();

  useEffect(() => {
    const initAuth = async (attempt = 0): Promise<void> => {
      try {
        const res = await fetch(`${API_BASE}/api/user?display_name=Demo`, { method: 'POST' });
        if (!res.ok) throw new Error(`Auth failed: ${res.status}`);
        const data = await res.json();
        if (!data.user_id || !data.token) throw new Error('Invalid auth response');
        setUserId(data.user_id);
        setToken(data.token);
      } catch (err) {
        if (attempt < 3) {
          const delay = Math.pow(2, attempt) * 1000;
          console.log(`[Auth] Retrying in ${delay}ms (attempt ${attempt + 1})`);
          await new Promise(r => setTimeout(r, delay));
          return initAuth(attempt + 1);
        }
        setErrorMessage("Failed to connect to server. Please refresh.");
      }
    };
    initAuth();
  }, []);

  const handleWSMessage = useCallback((msg: WSMessage) => {
    switch (msg.type) {
      case 'transcript':
        setCurrentTranscript(msg.text || '');
        break;
      case 'final_transcript':
        setCurrentTranscript('');
        if (msg.text?.trim()) {
          const newId = Date.now().toString();
          currentInteractionId.current = newId;
          const timeString = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });

          setInteractions(prev => {
            const updated = [
              ...prev,
              { id: newId, userText: msg.text || '', assistantText: '', corrections: [], timestamp: timeString }
            ];
            return updated.length > 200 ? updated.slice(-200) : updated;
          });
        }
        break;
      case 'response':
        if (msg.text) {
          setInteractions(prev => {
            const updated = [...prev];
            const idx = updated.findIndex(i => i.id === currentInteractionId.current);
            if (idx >= 0) {
              updated[idx] = { ...updated[idx], assistantText: msg.text || '' };
            } else if (updated.length > 0) {
              updated[updated.length - 1] = { ...updated[updated.length - 1], assistantText: msg.text || '' };
            }
            return updated;
          });
        }
        break;
      case 'feedback':
        if (msg.data) {
          const { correction_feedback } = msg.data;
          setInteractions(prev => {
            const updated = [...prev];
            const idx = updated.findIndex(i => i.id === currentInteractionId.current);
            if (idx >= 0) {
              updated[idx] = { ...updated[idx], corrections: correction_feedback || [] };
            } else if (updated.length > 0) {
              updated[updated.length - 1] = { ...updated[updated.length - 1], corrections: correction_feedback || [] };
            }
            return updated;
          });
        }
        break;
      case 'tts_start':
        break;
      case 'error':
        console.error("Backend Error:", msg.message);
        setErrorMessage(msg.message || "An unknown error occurred.");
        if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
        errorTimerRef.current = setTimeout(() => setErrorMessage(null), 5000);
        break;
    }
  }, []);

  const handleAudioChunk = useCallback((data: ArrayBuffer) => {
    playChunk(data);
  }, [playChunk]);

  const wsUrl = userId && token ? `${API_BASE.replace(/^http/, 'ws')}/ws/conversation/${userId}?token=${token}` : '';
  const { sendAudio, sendJson } = useWebSocket(wsUrl, handleWSMessage, handleAudioChunk);

  const handleMicData = useCallback((data: ArrayBuffer) => {
    sendAudio(data);
  }, [sendAudio]);

  const { isRecording, startRecording, stopRecording } = useAudioStream(handleMicData);

  const toggleRecording = () => {
    if (!wsUrl) return;
    if (isRecording) {
      stopRecording();
      sendJson({ type: 'user_stopped_speaking' });
      setAgentState('thinking');
    } else {
      stopPlayback();
      startRecording();
      setAgentState('listening');
    }
  };

  useEffect(() => {
    if (isRecording) {
      setAgentState('listening');
    } else if (isPlaying) {
      setAgentState('speaking');
    } else {
      const hasPendingAssistantResponse = interactions.length > 0 && !interactions[interactions.length - 1].assistantText;
      if (hasPendingAssistantResponse && currentInteractionId.current) {
        setAgentState('thinking');
      } else {
        setAgentState('idle');
      }
    }
  }, [isRecording, isPlaying, interactions]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [interactions, currentTranscript, activeTab]);

  return (
    <div className="app-container">
      {errorMessage && (
        <motion.div
          initial={{ opacity: 0, y: -50 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -50 }}
          className="error-banner"
        >
          <AlertCircle size={18} /> {errorMessage}
        </motion.div>
      )}

      <ThreeVisualizer agentState={agentState} focusX={-0.5} />

      <div className="app-layout">
        {/* Left Panel */}
        <div className="left-panel">
          <header className="header">
            <div className="logo-area">
              <div className="logo-icon">
                <Mic size={18} />
              </div>
              <div className="logo-text-group">
                <h1 className="logo-text outfit">Lyra</h1>
                <span className="logo-subtitle">AI English Coach</span>
              </div>
            </div>
            <button className="history-btn" onClick={() => setIsHistoryOpen(true)}>
              <HistoryIcon size={14} />
              <span>History</span>
            </button>
          </header>

          <div className="left-panel-content">
            <div className="hero-section">
              <h2 className="hero-title">
                Speak.<br />
                <span className="accent-learn">Learn.</span><br />
                Improve.
              </h2>
              <p className="hero-subtitle">
                Speak naturally. Get instant AI corrections.<br />
                Improve with every session.
              </p>
            </div>

            <div className="action-area">
              <div className="mic-status">
                {isRecording ? (
                  <span className="status-recording"><span className="red-dot" /> RECORDING</span>
                ) : agentState === 'thinking' ? (
                  <span className="status-thinking"><span className="pulse-dot" /> THINKING...</span>
                ) : agentState === 'speaking' ? (
                  <span className="status-speaking"><span className="pulse-dot" /> SPEAKING...</span>
                ) : (
                  <span>TAP MIC TO SPEAK</span>
                )}
              </div>

              <div className={`mic-wrapper ${agentState}`}>
                <button
                  className={`mic-button ${isRecording ? 'recording' : ''} ${isPlaying ? 'playing' : ''}`}
                  onClick={toggleRecording}
                  disabled={!userId || !token}
                >
                  {isRecording ? <Square size={20} fill="currentColor" /> : <Mic size={24} />}
                </button>
                {isRecording && <div className="recording-rings" />}
              </div>
            </div>
          </div>
        </div>

        {/* Right Panel - Conversation */}
        <div className={`right-panel agent-${agentState}`}>
          <div className="panel-header">
            <div className="tabs-container">
              <button
                className={`tab-btn ${activeTab === 'conversation' ? 'active' : ''}`}
                onClick={() => setActiveTab('conversation')}
              >
                Conversation
              </button>
              <button
                className={`tab-btn ${activeTab === 'transcription' ? 'active' : ''}`}
                onClick={() => setActiveTab('transcription')}
              >
                Transcription
              </button>
            </div>


          </div>

          <div className="tab-content" ref={scrollRef}>
            <AnimatePresence>
              {activeTab === 'conversation' ? (
                <motion.div
                  className="conversation-view"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <div className="intro-bubble-wrapper">
                    <div className="bot-avatar">
                      <Sparkles size={16} />
                    </div>
                    <div className="bubble-content assistant-bubble">
                      <p>Hey! I'm Lyra, your AI English coach. Hit the mic, speak your mind, and I'll catch every grammar slip in real time — with clear explanations to help you level up fast.</p>
                      <span className="timestamp">09:15 AM</span>
                    </div>
                  </div>

                  {interactions.map((interaction) => (
                    <motion.div
                      key={interaction.id}
                      className="interaction-group"
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ type: "spring", stiffness: 200, damping: 20 }}
                    >
                      <div className="user-bubble-wrapper">
                        <div className="bubble-content user-bubble">
                          <p>{interaction.userText}</p>
                          <span className="timestamp">{interaction.timestamp}</span>
                        </div>
                        <div className="user-avatar">
                          <User size={16} />
                        </div>
                      </div>

                      {interaction.assistantText && (
                        <div className="assistant-bubble-wrapper">
                          <div className="bot-avatar">
                            <Sparkles size={16} />
                          </div>
                          <div className="bubble-content assistant-bubble">
                            <p>{interaction.assistantText}</p>
                            <span className="timestamp">{interaction.timestamp}</span>
                          </div>
                        </div>
                      )}

                      {interaction.corrections && interaction.corrections.filter(c => c.error_type !== 'none').length > 0 && (
                        <motion.div
                          className="correction-card-container"
                          initial={{ opacity: 0, scale: 0.95 }}
                          animate={{ opacity: 1, scale: 1 }}
                          transition={{ delay: 0.2 }}
                        >
                          {interaction.corrections.filter(c => c.error_type !== 'none').map((corr, idx) => (
                            <div key={idx} className="correction-card">
                              <div className="correction-header">
                                <div className="correction-title">
                                  <div className="icon-wrapper"><Lightbulb size={14} /></div>
                                  <span>CORRECTION</span>
                                </div>
                                <span className="correction-tag">{corr.error_type || 'Grammar'}</span>
                              </div>

                              <div className="correction-pills">
                                <div className="pill wrong-pill">
                                  {corr.original_text}
                                </div>
                                <div className="arrow-divider">
                                  <ArrowRight size={16} />
                                </div>
                                <div className="pill right-pill">
                                  {corr.corrected_text}
                                </div>
                              </div>

                              <p className="correction-explanation">{corr.explanation}</p>
                            </div>
                          ))}
                        </motion.div>
                      )}
                    </motion.div>
                  ))}

                  {isRecording && currentTranscript && (
                    <motion.div
                      className="live-transcript-box"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                    >
                      <div className="live-transcript-header">
                        <span className="red-dot" /> LIVE TRANSCRIPT
                      </div>
                      <p className="live-transcript-text">{currentTranscript}</p>
                    </motion.div>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  className="transcription-view"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <div className="transcription-list">
                    {interactions.map((interaction, index) => (
                      <div key={interaction.id} className="transcription-item">
                        <div className="transcription-index">{index + 1}</div>
                        <div className="transcription-content">
                          <p className="transcription-text">{interaction.userText}</p>
                          <div className="transcription-meta">
                            <Clock size={12} /> {interaction.timestamp}
                          </div>
                        </div>
                      </div>
                    ))}
                    {interactions.length === 0 && (
                      <div className="empty-state">No transcriptions yet. Start speaking!</div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="bottom-status-bar">
            <div className="status-text">
              <Mic size={14} /> AI coaching is active · Press the mic to begin speaking
            </div>
            <div className="status-badge">
              <span className="green-dot"></span> AI READY
            </div>
          </div>
        </div>
      </div>

      {/* Session History Sidebar */}
      <div className={`history-sidebar ${isHistoryOpen ? 'open' : ''}`}>
        <div className="history-header">
          <div>
            <h3 className="outfit">Session History</h3>
            <p>Your practice journey</p>
          </div>
          <button className="close-btn" onClick={() => setIsHistoryOpen(false)}>
            <X size={20} />
          </button>
        </div>

        <div className="history-stats">
          <div className="stat-box">
            <span className="stat-val">{interactions.length}</span>
            <span className="stat-label">Exchanges</span>
          </div>
          <div className="stat-box">
            <span className="stat-val text-blue">
              {interactions.reduce((sum, i) => sum + i.corrections.filter(c => c.error_type !== 'none').length, 0)}
            </span>
            <span className="stat-label">Corrections</span>
          </div>
        </div>

        <div className="recent-sessions-header">
          <Activity size={14} className="text-green" /> THIS SESSION
        </div>

        <div className="session-list">
          {interactions.length === 0 ? (
            <div className="empty-state">No exchanges yet. Start speaking!</div>
          ) : (
            [...interactions].reverse().map((interaction) => {
              const fixes = interaction.corrections.filter(c => c.error_type !== 'none').length;
              return (
                <div key={interaction.id} className="session-card">
                  <div className="session-card-header">
                    <div className="session-title">
                      <BookOpen size={14} />
                      {interaction.userText.length > 42
                        ? interaction.userText.slice(0, 42) + '…'
                        : interaction.userText}
                    </div>
                    {fixes > 0 && (
                      <span className="score bg-yellow">
                        {fixes} fix{fixes !== 1 ? 'es' : ''}
                      </span>
                    )}
                    {fixes === 0 && interaction.assistantText && (
                      <span className="score bg-green">✓</span>
                    )}
                  </div>
                  <div className="session-meta">
                    <Clock size={12} /> {interaction.timestamp}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {isHistoryOpen && <div className="sidebar-overlay" onClick={() => setIsHistoryOpen(false)} />}
    </div>
  );
}

export default App;