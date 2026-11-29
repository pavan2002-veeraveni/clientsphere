from fastapi import FastAPI

from app.api.routes import router as v1_router
from app.core.config import get_settings

settings = get_settings()

app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description="Stateless Python FastAPI Intelligence microservice for CSV processing, duplicate detection, explainable lead scoring, sales analytics, and forecasting.",
)

app.include_router(v1_router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "clientsphere-intelligence"}


@app.get("/ready")
def ready() -> dict[str, str]:
    return {"status": "ready", "service": "clientsphere-intelligence"}
