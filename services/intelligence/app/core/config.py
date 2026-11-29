from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file="../../.env", extra="ignore")

    app_name: str = "ClientSphere Intelligence Service"
    log_level: str = "INFO"
    intelligence_internal_token: str = "dev-internal-service-token"
    require_internal_token: bool = False


@lru_cache
def get_settings() -> Settings:
    return Settings()
