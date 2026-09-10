import os

from dotenv import load_dotenv

load_dotenv()

FMP_API_KEY = os.environ.get("FMP_API_KEY", "")
FMP_BASE_URL = "https://financialmodelingprep.com/api/v3"


def require_api_key() -> str:
    if not FMP_API_KEY:
        raise RuntimeError(
            "FMP_API_KEY is not set. Copy .env.example to .env and add your "
            "Financial Modeling Prep API key."
        )
    return FMP_API_KEY
