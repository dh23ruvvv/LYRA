import jwt
from datetime import datetime, timedelta, timezone
from fastapi import HTTPException, Header, Depends
from .config import settings

def create_access_token(user_id: int):
    expire = datetime.now(timezone.utc) + timedelta(hours=24)
    to_encode = {"sub": str(user_id), "exp": expire}
    return jwt.encode(to_encode, settings.jwt_secret, algorithm="HS256")

def verify_token(token: str, expected_user_id: int):
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
        if payload.get("sub") != str(expected_user_id):
            raise ValueError("Token subject does not match")
        return True
    except Exception:
        return False

async def verify_auth_header(user_id: int, authorization: str = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=403, detail="Not authenticated")
    token = authorization.split(" ")[1]
    if not verify_token(token, user_id):
        raise HTTPException(status_code=403, detail="Invalid or mismatched token")
    return True

def verify_token_ws(token: str, expected_user_id: int) -> bool:
    return verify_token(token, expected_user_id)
