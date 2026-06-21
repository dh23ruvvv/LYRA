import pytest
import jwt
from fastapi import HTTPException
from fastapi.testclient import TestClient
from datetime import datetime, timedelta, timezone

from app.main import app
from app.auth import create_access_token, verify_token_ws, verify_auth_header
from app.config import settings

def test_create_access_token():
    token = create_access_token(123)
    decoded = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
    assert decoded["sub"] == "123"
    assert "exp" in decoded

def test_verify_token_ws_success():
    token = create_access_token(123)
    assert verify_token_ws(token, 123) is True

def test_verify_token_ws_mismatch():
    token = create_access_token(123)
    assert verify_token_ws(token, 456) is False

@pytest.mark.asyncio
async def test_verify_auth_header_success():
    token = create_access_token(123)
    res = await verify_auth_header(123, f"Bearer {token}")
    assert res is True

@pytest.mark.asyncio
async def test_verify_auth_header_mismatch():
    token = create_access_token(123)
    with pytest.raises(HTTPException) as exc:
        await verify_auth_header(456, f"Bearer {token}")
    assert exc.value.status_code == 403

def test_api_user_endpoint():
    client = TestClient(app)
    # The endpoint creates a user and returns a token
    response = client.post("/api/user?display_name=TestUser")
    assert response.status_code == 200
    data = response.json()
    assert "user_id" in data
    assert "token" in data
    
    # Verify the generated token
    token = data["token"]
    user_id = data["user_id"]
    assert verify_token_ws(token, user_id) is True
