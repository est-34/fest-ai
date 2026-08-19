import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str = os.getenv(
        "DATABASE_URL", "postgres://festival:festival@localhost:5432/festival"
    )
    environment: str = os.getenv("ENVIRONMENT", "development")


settings = Settings()
