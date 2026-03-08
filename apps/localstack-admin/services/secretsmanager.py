"""Secrets Manager Service - Secrets Manager management operations."""

import base64
import json
from datetime import datetime
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class SecretsManagerService(BaseService):
    """Secrets Manager service wrapper for LocalStack."""

    service_name = "secretsmanager"

    def list_secrets(
        self,
        max_results: int = 100,
        filters: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        """List all secrets."""
        kwargs = {"MaxResults": max_results}
        if filters:
            kwargs["Filters"] = filters

        response = self.client.list_secrets(**kwargs)
        secrets = []

        for secret in response.get("SecretList", []):
            secrets.append({
                "name": secret.get("Name", ""),
                "arn": secret.get("ARN", ""),
                "description": secret.get("Description", ""),
                "kms_key_id": secret.get("KmsKeyId"),
                "created": secret.get("CreatedDate").isoformat() if secret.get("CreatedDate") else None,
                "last_updated": secret.get("LastChangedDate").isoformat() if secret.get("LastChangedDate") else None,
                "last_accessed": secret.get("LastAccessedDate").isoformat() if secret.get("LastAccessedDate") else None,
                "version_ids": secret.get("SecretVersionsToStages", {}),
                "rotation_enabled": secret.get("RotationEnabled", False),
                "rotation_lambda_arn": secret.get("RotationLambdaARN"),
                "rotation_rules": secret.get("RotationRules", {}),
                "tags": secret.get("Tags", []),
            })

        return sorted(secrets, key=lambda x: x["name"])

    def describe_secret(self, secret_id: str) -> Dict[str, Any]:
        """Get secret details."""
        response = self.client.describe_secret(SecretId=secret_id)
        return {
            "name": response.get("Name", ""),
            "arn": response.get("ARN", ""),
            "description": response.get("Description", ""),
            "kms_key_id": response.get("KmsKeyId"),
            "created": response.get("CreatedDate").isoformat() if response.get("CreatedDate") else None,
            "last_updated": response.get("LastChangedDate").isoformat() if response.get("LastChangedDate") else None,
            "last_accessed": response.get("LastAccessedDate").isoformat() if response.get("LastAccessedDate") else None,
            "version_ids": response.get("SecretVersionsToStages", {}),
            "rotation_enabled": response.get("RotationEnabled", False),
            "rotation_lambda_arn": response.get("RotationLambdaARN"),
            "rotation_rules": response.get("RotationRules", {}),
            "tags": response.get("Tags", []),
            "replication_status": response.get("ReplicationStatus", []),
            "deleted_date": response.get("DeletedDate").isoformat() if response.get("DeletedDate") else None,
        }

    def create_secret(
        self,
        name: str,
        secret_string: Optional[str] = None,
        secret_binary: Optional[bytes] = None,
        description: str = "",
        kms_key_id: Optional[str] = None,
        tags: Optional[List[Dict[str, str]]] = None,
        force_overwrite: bool = False
    ) -> Dict[str, Any]:
        """Create a new secret."""
        kwargs = {
            "Name": name,
            "Description": description,
            "ForceOverwriteReplicaSecret": force_overwrite,
        }

        if secret_string:
            kwargs["SecretString"] = secret_string
        if secret_binary:
            kwargs["SecretBinary"] = secret_binary
        if kms_key_id:
            kwargs["KmsKeyId"] = kms_key_id
        if tags:
            kwargs["Tags"] = tags

        response = self.client.create_secret(**kwargs)
        return {
            "ok": True,
            "name": response.get("Name", ""),
            "arn": response.get("ARN", ""),
            "version_id": response.get("VersionId", ""),
        }

    def get_secret_value(
        self,
        secret_id: str,
        version_id: Optional[str] = None,
        version_stage: Optional[str] = None
    ) -> Dict[str, Any]:
        """Get secret value."""
        kwargs = {"SecretId": secret_id}
        if version_id:
            kwargs["VersionId"] = version_id
        if version_stage:
            kwargs["VersionStage"] = version_stage

        response = self.client.get_secret_value(**kwargs)
        result = {
            "name": response.get("Name", ""),
            "arn": response.get("ARN", ""),
            "version_id": response.get("VersionId", ""),
            "version_stages": response.get("VersionStages", []),
            "created": response.get("CreatedDate").isoformat() if response.get("CreatedDate") else None,
        }

        if "SecretString" in response:
            result["secret_string"] = response["SecretString"]
            # Try to parse as JSON
            try:
                result["secret_json"] = json.loads(response["SecretString"])
            except (json.JSONDecodeError, TypeError):
                result["secret_json"] = None

        if "SecretBinary" in response:
            result["secret_binary"] = base64.b64encode(response["SecretBinary"]).decode("utf-8")

        return result

    def put_secret_value(
        self,
        secret_id: str,
        secret_string: Optional[str] = None,
        secret_binary: Optional[bytes] = None,
        client_request_token: Optional[str] = None,
        version_stages: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """Update secret value."""
        kwargs = {"SecretId": secret_id}

        if secret_string:
            kwargs["SecretString"] = secret_string
        if secret_binary:
            kwargs["SecretBinary"] = secret_binary
        if client_request_token:
            kwargs["ClientRequestToken"] = client_request_token
        if version_stages:
            kwargs["VersionStages"] = version_stages

        response = self.client.put_secret_value(**kwargs)
        return {
            "ok": True,
            "name": response.get("Name", ""),
            "arn": response.get("ARN", ""),
            "version_id": response.get("VersionId", ""),
            "version_stages": response.get("VersionStages", []),
        }

    def update_secret(
        self,
        secret_id: str,
        description: Optional[str] = None,
        kms_key_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """Update secret metadata."""
        kwargs = {"SecretId": secret_id}

        if description is not None:
            kwargs["Description"] = description
        if kms_key_id is not None:
            kwargs["KmsKeyId"] = kms_key_id

        response = self.client.update_secret(**kwargs)
        return {
            "ok": True,
            "name": response.get("Name", ""),
            "arn": response.get("ARN", ""),
        }

    def delete_secret(
        self,
        secret_id: str,
        recovery_window_in_days: Optional[int] = None,
        force_delete_without_recovery: bool = False
    ) -> Dict[str, Any]:
        """Delete a secret."""
        kwargs = {
            "SecretId": secret_id,
            "ForceDeleteWithoutRecovery": force_delete_without_recovery,
        }

        if recovery_window_in_days and not force_delete_without_recovery:
            kwargs["RecoveryWindowInDays"] = recovery_window_in_days

        response = self.client.delete_secret(**kwargs)
        return {
            "ok": True,
            "name": response.get("Name", ""),
            "arn": response.get("ARN", ""),
            "deletion_date": response.get("DeletionDate").isoformat() if response.get("DeletionDate") else None,
        }

    def restore_secret(self, secret_id: str) -> Dict[str, Any]:
        """Restore a deleted secret."""
        response = self.client.restore_secret(SecretId=secret_id)
        return {
            "ok": True,
            "name": response.get("Name", ""),
            "arn": response.get("ARN", ""),
        }

    def rotate_secret(
        self,
        secret_id: str,
        rotation_lambda_arn: Optional[str] = None,
        rotation_rules: Optional[Dict[str, Any]] = None,
        rotate_immediately: bool = True
    ) -> Dict[str, Any]:
        """Configure secret rotation."""
        kwargs = {
            "SecretId": secret_id,
            "RotateImmediately": rotate_immediately,
        }

        if rotation_lambda_arn:
            kwargs["RotationLambdaARN"] = rotation_lambda_arn
        if rotation_rules:
            kwargs["RotationRules"] = rotation_rules

        response = self.client.rotate_secret(**kwargs)
        return {
            "ok": True,
            "name": response.get("Name", ""),
            "arn": response.get("ARN", ""),
            "version_id": response.get("VersionId", ""),
        }

    def cancel_rotate_secret(self, secret_id: str) -> Dict[str, Any]:
        """Cancel secret rotation."""
        response = self.client.cancel_rotate_secret(SecretId=secret_id)
        return {
            "ok": True,
            "name": response.get("Name", ""),
            "arn": response.get("ARN", ""),
        }

    def get_random_password(
        self,
        password_length: int = 32,
        exclude_characters: Optional[str] = None,
        exclude_numbers: bool = False,
        exclude_punctuation: bool = False,
        exclude_uppercase: bool = False,
        exclude_lowercase: bool = False,
        include_space: bool = False,
        require_each_included_type: bool = True
    ) -> Dict[str, Any]:
        """Generate a random password."""
        kwargs = {
            "PasswordLength": password_length,
            "ExcludeNumbers": exclude_numbers,
            "ExcludePunctuation": exclude_punctuation,
            "ExcludeUppercase": exclude_uppercase,
            "ExcludeLowercase": exclude_lowercase,
            "IncludeSpace": include_space,
            "RequireEachIncludedType": require_each_included_type,
        }

        if exclude_characters:
            kwargs["ExcludeCharacters"] = exclude_characters

        response = self.client.get_random_password(**kwargs)
        return {
            "password": response.get("RandomPassword", ""),
        }

    def tag_resource(self, secret_id: str, tags: List[Dict[str, str]]) -> Dict[str, Any]:
        """Add tags to a secret."""
        self.client.tag_resource(SecretId=secret_id, Tags=tags)
        return {"ok": True}

    def untag_resource(self, secret_id: str, tag_keys: List[str]) -> Dict[str, Any]:
        """Remove tags from a secret."""
        self.client.untag_resource(SecretId=secret_id, TagKeys=tag_keys)
        return {"ok": True}

    def list_secret_version_ids(self, secret_id: str) -> List[Dict[str, Any]]:
        """List all versions of a secret."""
        response = self.client.list_secret_version_ids(SecretId=secret_id)
        versions = []

        for version in response.get("Versions", []):
            versions.append({
                "version_id": version.get("VersionId", ""),
                "version_stages": version.get("VersionStages", []),
                "created": version.get("CreatedDate").isoformat() if version.get("CreatedDate") else None,
                "last_accessed": version.get("LastAccessedDate").isoformat() if version.get("LastAccessedDate") else None,
            })

        return versions
