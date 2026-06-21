# Lyra — AI English Coach 🎵

> A real-time AI voice agent that coaches your English through live conversation, instant grammar correction, and voice feedback.

[![Built with React](https://img.shields.io/badge/React-18-61DAFB?logo=react)](https://react.dev)
[![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688?logo=fastapi)](https://fastapi.tiangolo.com)
[![Powered by Gemini](https://img.shields.io/badge/Gemini-2.5_Flash-4285F4?logo=google)](https://ai.google.dev)

## What is Lyra?

Lyra is a **voice-first AI English coaching application**. You speak into your mic, and Lyra:

1. **Transcribes** your speech in real-time (via Deepgram)
2. **Analyzes** your grammar, vocabulary, and fluency (via Google Gemini)
3. **Responds** with natural voice (via ElevenLabs)
4. **Shows correction cards** with explanations for every mistake

The entire loop happens automatically — no typing, no buttons between turns.

## Features

- 🎙️ **Real-time voice conversation** — speak naturally, get voice responses
- ✍️ **Live transcription** — see your words as you speak
- 📝 **Instant corrections** — grammar, vocabulary, fluency, structure analysis
- 🎯 **4 practice modes** — Mock Interview, Group Discussion, Free Talk, Vocabulary Builder
- 🌊 **3D reactive visualizer** — PBR orb that morphs based on conversation state
- 🔒 **JWT authentication** — secure user sessions
- 💾 **Session persistence** — tracks mistakes and practice streaks

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 18, TypeScript, Vite, Three.js, Framer Motion |
| **Backend** | FastAPI, Python, WebSockets, aiosqlite |
| **STT** | Deepgram Nova-3 (real-time WebSocket streaming) |
| **LLM** | Google Gemini 2.5 Flash (structured JSON output) |
| **TTS** | ElevenLabs Flash v2.5 (streaming PCM audio) |

## Architecture

```
Browser (React) ←→ WebSocket ←→ FastAPI (Python)
                                    ├── Deepgram (STT)
                                    ├── Gemini (LLM)
                                    └── ElevenLabs (TTS)
```

The system uses a **state machine orchestrator** (`IDLE → LISTENING → THINKING → SPEAKING → IDLE`) with queue-based turn management and a split-LLM architecture (spoken reply first, corrections async) for low latency.

## Local Setup

### Prerequisites
- Node.js 18+
- Python 3.10+
- API keys for [Deepgram](https://deepgram.com), [Google AI Studio](https://aistudio.google.com), and [ElevenLabs](https://elevenlabs.io)

### Backend

```bash
cd backend
python -m venv venv
venv\Scripts\activate        # Windows
# source venv/bin/activate   # macOS/Linux
pip install -r requirements.txt

# Create .env from template
cp .env.example .env
# Edit .env with your API keys

uvicorn app.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` — tap the mic and start speaking!

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `DEEPGRAM_API_KEY` | ✅ | Deepgram API key for speech-to-text |
| `GEMINI_API_KEY` | ✅ | Google AI Studio API key |
| `ELEVENLABS_API_KEY` | ✅ | ElevenLabs API key for text-to-speech |
| `ELEVENLABS_VOICE_ID` | ✅ | ElevenLabs voice ID |
| `JWT_SECRET` | ⚠️ | Secret for JWT signing (auto-generated if not set) |
| `DATABASE_URL` | ❌ | SQLite path (default: `./lyra.db`) |
| `CORS_ORIGINS` | ❌ | Allowed origins JSON array |
| `GEMINI_MODEL` | ❌ | Model name (default: `gemini-2.5-flash`) |
| `VITE_API_URL` | ❌ | Backend URL for frontend (default: `http://localhost:8000`) |

## Deployment

### Backend → Render
1. Create a **Web Service** on [render.com](https://render.com)
2. Connect your GitHub repo
3. Root Directory: `backend`
4. Build Command: `pip install -r requirements.txt`
5. Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
6. Add your environment variables

### Frontend → Vercel
1. Import project on [vercel.com](https://vercel.com)
2. Root Directory: `frontend`
3. Framework Preset: Vite
4. Add env var: `VITE_API_URL=https://your-backend.onrender.com`

## License

MIT
