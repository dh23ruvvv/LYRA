import pytest
import asyncio
from unittest.mock import AsyncMock, patch
import json

from app.services.turn_orchestrator import TurnOrchestrator, TurnState

@pytest.fixture
def mock_dependencies(mocker):
    # Mock repositories and services
    mocker.patch('app.services.turn_orchestrator.SessionRepository')
    mocker.patch('app.services.turn_orchestrator.ConversationRepository')
    mocker.patch('app.services.turn_orchestrator.LLMService')
    mocker.patch('app.services.turn_orchestrator.STTService')
    mocker.patch('app.services.turn_orchestrator.TTSService')
    
    mock_ws = AsyncMock()
    mock_ws.client_state.name = 'CONNECTED'
    return mock_ws

@pytest.mark.asyncio
async def test_turn_orchestrator_initial_state(mock_dependencies):
    mock_ws = mock_dependencies
    orchestrator = TurnOrchestrator(mock_ws, user_id=1, session_id=1)
    
    assert orchestrator.state == TurnState.IDLE
    assert orchestrator.current_utterance == ""

@pytest.mark.asyncio
async def test_stt_callback_is_final_sync(mock_dependencies):
    mock_ws = mock_dependencies
    orchestrator = TurnOrchestrator(mock_ws, user_id=1, session_id=1)
    
    # Simulate an interim transcript
    await orchestrator.stt_callback({"text": "Hello"})
    mock_ws.send_json.assert_called_with({"text": "Hello"})
    
    # Simulate a final transcript piece
    await orchestrator.stt_callback({"text": "Hello world", "is_final": True})
    assert orchestrator.current_utterance == " Hello world"
    mock_ws.send_json.assert_called_with({"type": "final_transcript", "text": "Hello world"})

@pytest.mark.asyncio
async def test_stt_callback_speech_final_enqueues(mock_dependencies):
    mock_ws = mock_dependencies
    orchestrator = TurnOrchestrator(mock_ws, user_id=1, session_id=1)
    
    # Send a final piece
    orchestrator.current_utterance = "This is a complete sentence."
    
    # Trigger speech final
    await orchestrator.stt_callback({"speech_final": True})
    
    # Assert current utterance reset
    assert orchestrator.current_utterance == ""
    
    # Assert queued
    assert orchestrator.turn_queue.qsize() == 1
    text = await orchestrator.turn_queue.get()
    assert text == "This is a complete sentence."

@pytest.mark.asyncio
async def test_stt_callback_input_guard(mock_dependencies):
    mock_ws = mock_dependencies
    orchestrator = TurnOrchestrator(mock_ws, user_id=1, session_id=1)
    
    orchestrator.current_utterance = "a" # Less than 2 chars
    await orchestrator.stt_callback({"speech_final": True})
    assert orchestrator.turn_queue.empty() is True
