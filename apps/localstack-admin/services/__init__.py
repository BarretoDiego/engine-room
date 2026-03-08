"""AWS Services Layer for LocalStack Admin"""

import os
from functools import wraps
from typing import Any, Callable, Dict, List, Optional

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError


# Configuration from environment
LOCALSTACK_ENDPOINT = os.getenv("LOCALSTACK_ENDPOINT", "http://localstack:4566").rstrip("/")
LOCALSTACK_PUBLIC_URL = os.getenv("LOCALSTACK_PUBLIC_URL", "https://localstack.homelab.example.com").rstrip("/")
LOCALSTACK_REGION = os.getenv("LOCALSTACK_REGION", "us-east-1")
LOCALSTACK_ACCESS_KEY = os.getenv("AWS_ACCESS_KEY_ID", "test")
LOCALSTACK_SECRET_KEY = os.getenv("AWS_SECRET_ACCESS_KEY", "test")


def get_client(service_name: str, **kwargs):
    """Create a boto3 client configured for LocalStack."""
    config = kwargs.pop("config", None)
    client_kwargs = {
        "endpoint_url": LOCALSTACK_ENDPOINT,
        "aws_access_key_id": LOCALSTACK_ACCESS_KEY,
        "aws_secret_access_key": LOCALSTACK_SECRET_KEY,
        "region_name": LOCALSTACK_REGION,
        **kwargs
    }

    if service_name == "s3":
        client_kwargs["config"] = config or Config(s3={"addressing_style": "path"})

    return boto3.client(service_name, **client_kwargs)


def format_aws_error(exc: Exception) -> str:
    """Format AWS exceptions into user-friendly messages."""
    if isinstance(exc, ClientError):
        error = exc.response.get("Error", {})
        code = error.get("Code", "ClientError")
        message = error.get("Message", "Unknown AWS error")
        return f"{code}: {message}"
    return str(exc)


def with_error_handling(func: Callable) -> Callable:
    """Decorator to handle AWS errors consistently."""
    @wraps(func)
    def wrapper(*args, **kwargs):
        try:
            return func(*args, **kwargs)
        except (BotoCoreError, ClientError) as exc:
            return {"error": format_aws_error(exc)}
    return wrapper


def safe_call(loader: Callable, *args, **kwargs) -> Dict[str, Any]:
    """Safely call a loader function and return items/error structure."""
    try:
        return {"items": loader(*args, **kwargs), "error": None}
    except (BotoCoreError, ClientError) as exc:
        return {"items": [], "error": format_aws_error(exc)}


class BaseService:
    """Base class for AWS service wrappers."""

    service_name: str = ""

    def __init__(self):
        self._client = None

    @property
    def client(self):
        if self._client is None:
            self._client = get_client(self.service_name)
        return self._client

    def reset_client(self):
        self._client = None
