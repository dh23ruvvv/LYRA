from pydantic import BaseModel
from typing import Literal, List, Optional, Any, Dict

class CorrectionItem(BaseModel):
    original_text: str
    corrected_text: str
    error_type: Literal["grammar", "vocabulary", "fluency", "pronunciation", "structure", "none"]
    explanation: str
    severity: Literal["minor", "moderate", "critical", "none"]

class SpokenReplyResponse(BaseModel):
    spoken_reply: str

class CorrectionFeedbackResponse(BaseModel):
    correction_feedback: List[CorrectionItem]
    encouragement: Optional[str] = None

class LLMResponse(BaseModel):
    spoken_reply: str
    correction_feedback: List[CorrectionItem]
    encouragement: Optional[str] = None

class WSMessage(BaseModel):
    type: Literal["transcript", "final_transcript", "response", "feedback", "tts_start", "tts_end", "error", "session_stats", "ping", "pong"]
    data: Optional[Dict[str, Any]] = None
    text: Optional[str] = None
    is_final: Optional[bool] = None
    message: Optional[str] = None

class SessionStats(BaseModel):
    current_streak: int
    total_sessions: int
    common_mistakes: List[Dict[str, Any]]
    improvement_areas: List[str]
