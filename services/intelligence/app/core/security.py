from fastapi import Header, HTTPException, status

from app.core.config import get_settings


def verify_internal_token(x_internal_service_token: str | None = Header(default=None)) -> None:
    settings = get_settings()
    if not settings.require_internal_token:
        return
    if not x_internal_service_token or x_internal_service_token != settings.intelligence_internal_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal service token",
        )
