# Project Documentation: SpeakEase AI Voice Agent

SpeakEase is a real-time AI English coaching application. It records the user's voice, transcribes it in real-time, analyzes the grammar/fluency using an LLM, generates voice replies, and streams audio back to the user with instant correction feedback cards on the UI.

---

## 1. High-Level Architecture

The project is structured as a decoupled client-server architecture with a real-time event pipeline driven by **WebSockets**:

```
+-------------------------------------------------------------------------------+
|                               FRONTEND (React)                                |
|                                                                               |
|   +--------------+      +---------------------+      +--------------------+   |
|   |  React UI    | ---> |   useAudioStream    | ---> |   pcm-processor    |   |
|   |  (App.tsx)   |      |  (Capture 16kHz)    |      |  (AudioWorklet)    |   |
|   +--------------+      +---------------------+      +--------------------+   |
|          ^                                                     |              |
|          | (Feedback & Live Transcripts)                       | (Raw PCM)    |
|          v                                                     v              |
|   +---------------------+                            +--------------------+   |
|   |   useAudioPlayback  | <------------------------- |    useWebSocket    |   |
|   |   (Speaker Out)     |     (Binary Audio Chunks)  |   (WS Client)      |   |
|   +---------------------+                            +--------------------+   |
+-----------------------------------------------------------------+-------------+
                                                                  |     ^
                                             Binary Audio Streams |     | Binary Audio / Transcripts
                                                                  v     |
+-----------------------------------------------------------------+-------------+
|                               BACKEND (FastAPI)                               |
|                                                                               |
|                   +---------------------------------------+                   |
|                   |        handler.py (WS Handler)        |                   |
|                   +---------------------------------------+                   |
|                    /                  |                  \                    |
|                   /                   |                   \                   |
|                  v                    v                    v                  |
|          +--------------+     +--------------+     +--------------+           |
|          | STT Service  |     | LLM Service  |     | TTS Service  |           |
|          | (Deepgram)   |     |   (Gemini)   |     | (ElevenLabs) |           |
|          +--------------+     +--------------+     +--------------+           |
|                                       |                                       |
|                                       v                                       |
|                               +--------------+                                |
|                               |  SQLite DB   |                                |
|                               | (aiosqlite)  |                                |
|                               +------------------------+                      |
+-------------------------------------------------------------------------------+
```

---

## 2. Technology Stack & External API Dependencies

### Frontend (Client-side)
* **Vite + React (TypeScript)**: Core web application environment.
* **Web Audio API**:
  * **AudioWorklet**: Real-time high-efficiency audio sampling and format transformation. Runs on a separate browser rendering thread.
  * **AudioContext**: Dual-rate processing (16kHz input collection, 24kHz output scheduling).
* **Lucide React**: Icon systems for user experience markers.

### Backend (Server-side)
* **FastAPI + Uvicorn**: Async Python web framework and ASGI server.
* **websockets**: Async WebSocket client used to pipeline audio streaming to STT and TTS services.
* **aiosqlite**: Async SQLite wrapper for zero-blocking database interactions.
* **pydantic & pydantic-settings**: Configuration loading, environment parsing, and strict schema definitions.

### External APIs
1. **Deepgram (Speech-to-Text)**:
   * **Nova-3 Model**: Handles low-latency, real-time audio transcription over WebSockets (`wss://api.deepgram.com/v1/listen`).
   * Configured for **16kHz mono Linear16 PCM input**.
2. **Google Gemini (LLM)**:
   * **Gemini 2.5/2.0 Flash**: Acts as the cognitive agent. Calls are managed via the `google-genai` SDK.
   * Utilizes **Structured JSON Output** mode with a custom Pydantic schema to ensure responses return both conversation text and grammar metadata.
3. **ElevenLabs (Text-to-Speech)**:
   * **Eleven Flash v2.5 Model**: For low-latency streaming speech synthesis.
   * Connects via WebSockets (`wss://api.elevenlabs.io/v1/text-to-speech/{voice_id}/stream-input`) returning **24kHz PCM raw audio chunks**.

---

## 3. The Real-time Pipeline "Recipe" (Step-by-Step Flow)

The real-time voice loop works through a highly synchronized, bidirectional flow:

### Step 3.1: Voice Capture & Formatting (Client)
1. When the user taps the microphone, `useAudioStream.ts` requests microphone access via `getUserMedia` at **16,000Hz**.
2. It registers a custom AudioWorklet module: [`audio-processor.js`](frontend/public/audio-processor.js).
3. The browser's audio threads pass Float32 arrays (-1.0 to 1.0) to the worklet.
4. The worklet downscales/converts the Float32 samples into **16-bit signed integers (Int16 PCM)**, and passes the binary buffer back to the main thread using a zero-copy transferable memory array.
5. The `useWebSocket.ts` hook receives the Int16 PCM array and sends it immediately as a binary frame over the WebSocket connection to the backend.

### Step 3.2: Real-time Transcription (Backend & Deepgram)
1. When the user connects, [`handler.py`](backend/app/ws/handler.py) starts an async handler. It initializes a persistent WebSocket connection to Deepgram STT.
2. Every binary block received from the client is forwarded directly to Deepgram via `STTService.send_audio(bytes)`.
3. Deepgram responds with streaming JSON packets. The backend parsing loop (`_listen()`) handles these packets:
   * **Interim Transcripts (`is_final = False`)**: Forwarded immediately to the client to show live text in the UI as the user speaks.
   * **Final Transcripts (`is_final = True`)**: Appended to a local buffer string `current_utterance`.
   * **End-of-Speech (`speech_final = True`)**: Deepgram detects the user has finished speaking (silence threshold reached). This triggers the backend to orchestrate the LLM turn.

### Step 3.3: Cognitive Processing (Backend & Gemini)
1. The backend triggers the async task `process_turn(user_text)`:
   * It logs the user's speech into the SQLite conversation history.
   * It reads the ongoing conversation history and formats it for Gemini.
   * It sends a request to Gemini using the `google-genai` SDK with **JSON mode** enabled.
2. The Gemini model evaluates the user's sentence against the system instructions and topic context, returning a structured JSON matching:
   ```json
   {
     "spoken_reply": "Natural conversational response to be spoken aloud.",
     "correction_feedback": [
       {
         "original_text": "I has a question",
         "corrected_text": "I have a question",
         "error_type": "grammar",
         "explanation": "Use 'have' with the first-person pronoun 'I'.",
         "severity": "minor"
       }
     ],
     "encouragement": "Good effort! Try to remember this rule."
   }
   ```
3. The backend:
   * Sends the feedback array to the client as a WebSocket message (`type: "feedback"`).
   * Parses the feedback list and records all identified mistakes into the `mistakes` database table.
   * Logs the assistant's spoken reply to the database history.

### Step 3.4: Audio Streaming & Playback (Backend, ElevenLabs, & Client)
1. The backend immediately routes the `spoken_reply` string to ElevenLabs TTS.
2. To avoid connection timeouts or stale web socket errors, `TTSService` opens a **fresh WebSocket connection** to ElevenLabs for this single utterance.
3. ElevenLabs receives the text stream, synthesizes it, and sends back base64 encoded audio frames of **24,000Hz PCM raw audio**.
4. The backend decodes these frames into raw binary bytes and writes them to the client's WebSocket connection.
5. On the client:
   * The browser's WebSocket (`useWebSocket.ts`) captures these binary chunks.
   * They are sent to `useAudioPlayback.ts`, which converts the raw Int16 PCM chunks into Float32 vectors.
   * The scheduler creates an AudioBuffer, writes the Float32 samples, and queues it on the `AudioContext` timeline (`nextStartTimeRef.current`) to guarantee smooth, gapless audio playback.

---

## 4. Agent Configuration & Prompts

The behavior of the coach is defined in [`backend/app/prompts.py`](backend/app/prompts.py):

### The System Prompt
The model is constrained to behave as a strict but encouraging communication tutor:
```text
You are an elite communication coach named SpeakEase. 
Do not ignore mistakes. If the user makes no sense, gently stop them, point out the structural error, and ask them to try the sentence again. 
Act as a mock interviewer or conversation partner depending on the user's chosen topic. 
Be strict but encouraging. Track patterns in their mistakes and remind them of recurring issues.

Your response MUST be a valid JSON object matching the requested schema.
- `spoken_reply`: Your natural, conversational response that will be spoken aloud to the user via TTS. Keep it concise (1-3 sentences).
- `correction_feedback`: An array of mistakes the user made in their last turn. If there were no mistakes, provide an array with a single item where error_type is "none".
- `encouragement`: A brief motivational comment.
```

### Topic Prompt Variations
The user can select different modes. These are appended to the system instructions to steer the Gemini context:
1. **Mock Interview**: *"We are conducting a mock job interview. Ask typical behavioral and technical questions. Probe for details using the STAR method."*
2. **Group Discussion**: *"We are in a group discussion scenario. Introduce a topic, and challenge my viewpoints respectfully to test my persuasive speaking."*
3. **Free Conversation**: *"We are having a casual conversation to build fluency. Keep it engaging and natural."*
4. **Vocabulary Builder**: *"Focus heavily on my vocabulary. Suggest more advanced or precise words for common terms I use."*

---

## 5. Database Schema & Tables

All local data persistence uses SQLite, written with `aiosqlite` in [`backend/app/database.py`](backend/app/database.py). 

```
   +------------------+          +------------------+
   |      users       |          |     sessions     |
   +------------------+          +------------------+
   | id (PK)          | <-----+  | id (PK)          |
   | display_name     |       |  | user_id (FK)     |
   | created_at       |       |  | session_date     |
   +------------------+       |  | duration_seconds |
                              |  | total_utterances |
   +------------------+       |  | total_corrections|
   |     mistakes     |       |  | topic            |
   +------------------+       |  | created_at       |
   | id (PK)          |       |  +------------------+
   | user_id (FK) ----+-------+           ^
   | session_id (FK) -+-------------------+
   | original_text    |
   | corrected_text   |
   | error_type       |          +----------------------+
   | explanation      |          | conversation_history |
   | severity         |          +----------------------+
   | created_at       |          | id (PK)              |
   +------------------+          | session_id (FK) -----+
                                 | role                 |
                                 | content              |
                                 | created_at           |
                                 +----------------------+
```

### Table Definitions
1. **`users`**: Stores client identity profiles.
   * `id` (INTEGER PRIMARY KEY AUTOINCREMENT)
   * `display_name` (TEXT)
   * `created_at` (TIMESTAMP)
2. **`sessions`**: Created when a new voice socket is established. Tracks basic metadata.
   * `id` (INTEGER PRIMARY KEY AUTOINCREMENT)
   * `user_id` (INTEGER FK -> users.id)
   * `session_date` (DATE)
   * `duration_seconds` (INTEGER)
   * `total_utterances` (INTEGER)
   * `total_corrections` (INTEGER)
   * `topic` (TEXT)
   * `created_at` (TIMESTAMP)
3. **`mistakes`**: Stores individual feedback items analyzed by Gemini.
   * `id` (INTEGER PRIMARY KEY AUTOINCREMENT)
   * `user_id` (INTEGER FK -> users.id)
   * `session_id` (INTEGER FK -> sessions.id)
   * `original_text` (TEXT)
   * `corrected_text` (TEXT)
   * `error_type` (TEXT) - grammar, vocabulary, fluency, pronunciation, structure, none.
   * `explanation` (TEXT)
   * `severity` (TEXT) - minor, moderate, critical, none.
   * `created_at` (TIMESTAMP)
4. **`conversation_history`**: Backs up message histories to feed context windows for subsequent API transactions.
   * `id` (INTEGER PRIMARY KEY AUTOINCREMENT)
   * `session_id` (INTEGER FK -> sessions.id)
   * `role` (TEXT) - `user` or `assistant`.
   * `content` (TEXT)
   * `created_at` (TIMESTAMP)

---

## 6. Codebase File Directory & Responsibilities

### 6.1 Backend (`backend/`)
* **[requirements.txt](backend/requirements.txt)**: Defines server library dependencies (`fastapi`, `uvicorn`, `google-genai`, `deepgram-sdk`, `aiosqlite`, `python-dotenv`, etc.).
* **[app/main.py](backend/app/main.py)**: The FastAPI entry point. Bootstraps the app, connects middlewares (CORS), creates db connection pool via application lifespan, and declares REST endpoints & the WS endpoint `/ws/conversation/{user_id}`.
* **[app/config.py](backend/app/config.py)**: Loads variables from `.env` (Deepgram API keys, Gemini model overrides, ElevenLabs settings, DB path) into a structured settings object.
* **[app/database.py](backend/app/database.py)**: Connects to SQLite and handles table creation, session spawning, insertion of mistakes, conversation history retrieval, and user practice streak calculations.
* **[app/models.py](backend/app/models.py)**: Pydantic schemas validating API JSON payloads:
  * `CorrectionItem` & `LLMResponse`: Constrains Gemini output configurations.
  * `WSMessage`: Formats outbound server messages.
* **[app/prompts.py](backend/app/prompts.py)**: Defines core AI instructional profiles and sub-topic descriptions.
* **[app/services/stt_service.py](backend/app/services/stt_service.py)**: Integrates Deepgram's streaming STT socket. Runs keepalives and triggers websocket callbacks when text segments compile.
* **[app/services/llm_service.py](backend/app/services/llm_service.py)**: Executes content requests using the `google-genai` client, implementing model fallbacks (Primary model -> `gemini-2.5-flash` -> `gemini-2.0-flash`) in case of resource depletion (429/503 rates).
* **[app/services/tts_service.py](backend/app/services/tts_service.py)**: Generates synthetic voice streaming via ElevenLabs. Employs a per-utterance lifecycle for connections to prevent websocket timeout and resource leakages.
* **[app/ws/handler.py](backend/app/ws/handler.py)**: The central server orchestrator. Connects client connections to STT and TTS services, implements the central input event listener, handles async turn invocation, parses LLM output objects, logs data to tables, and coordinates audio playback streaming back to the client.
* **[app/services/turn_orchestrator.py](backend/app/services/turn_orchestrator.py)**: Replaced handler logic. Orchestrates STT, TTS, and LLM via Queue-based turn management, supporting concurrency natively.
* **[app/repositories/session_repository.py](backend/app/repositories/session_repository.py)**: Manages session lifecycles for reconnection.
* **[app/repositories/conversation_repository.py](backend/app/repositories/conversation_repository.py)**: Persists user history to maintain token window contexts.

### 6.2 Frontend (`frontend/`)
* **[package.json](frontend/package.json)**: Declares packages (React 18, Vite 5, Lucide icons, Typescript compiler scripts).
* **[src/App.tsx](frontend/src/App.tsx)**: Main application logic and UI shell. Handles layout, switches tabs (Conversation vs. Transcription), toggles state for active sessions, renders correction cards, and feeds binary chunks to hook subsystems.
* **[src/hooks/useWebSocket.ts](frontend/src/hooks/useWebSocket.ts)**: Handles the client connection to the backend. Features an exponential backoff automatic reconnect mechanism (up to 5 attempts) to recover from server resets or network drops.
* **[src/hooks/useAudioStream.ts](frontend/src/hooks/useAudioStream.ts)**: Requests audio hardware input permissions, registers the AudioWorklet node, sets up the sampling context at 16,000Hz, and forwards processed buffers.
* **[src/hooks/useAudioPlayback.ts](frontend/src/hooks/useAudioPlayback.ts)**: Schedules output audio. Converts incoming Int16 PCM chunks into Float32 vectors, builds a timeline of Web Audio buffers, and queues them sequentially to play the voice reply with zero pops or lags.
* **[public/audio-processor.js](frontend/public/audio-processor.js)**: Runs on the browser's audio-rendering thread. Downsamples audio float elements to signed 16-bit integers (Int16) for transmission.
