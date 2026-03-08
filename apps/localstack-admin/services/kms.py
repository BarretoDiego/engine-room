"""KMS Service - KMS management operations."""

import base64
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class KMSService(BaseService):
    """KMS service wrapper for LocalStack."""

    service_name = "kms"

    def list_keys(self, limit: int = 100) -> List[Dict[str, Any]]:
        """List all KMS keys."""
        response = self.client.list_keys(Limit=limit)
        keys = []

        for key in response.get("Keys", []):
            keys.append({
                "id": key.get("KeyId", ""),
                "arn": key.get("KeyArn", ""),
            })

        return keys

    def describe_key(self, key_id: str) -> Dict[str, Any]:
        """Get key details."""
        response = self.client.describe_key(KeyId=key_id)
        metadata = response.get("KeyMetadata", {})

        return {
            "id": metadata.get("KeyId", ""),
            "arn": metadata.get("Arn", ""),
            "state": metadata.get("KeyState", ""),
            "enabled": metadata.get("Enabled", False),
            "description": metadata.get("Description", ""),
            "key_usage": metadata.get("KeyUsage", ""),
            "key_spec": metadata.get("KeySpec", ""),
            "origin": metadata.get("Origin", ""),
            "key_manager": metadata.get("KeyManager", ""),
            "creation_date": metadata.get("CreationDate").isoformat() if metadata.get("CreationDate") else None,
            "deletion_date": metadata.get("DeletionDate").isoformat() if metadata.get("DeletionDate") else None,
            "valid_to": metadata.get("ValidTo").isoformat() if metadata.get("ValidTo") else None,
            "aws_account_id": metadata.get("AWSAccountId", ""),
            "customer_master_key_arn": metadata.get("Arn", ""),
            "encryption_algorithms": metadata.get("EncryptionAlgorithms", []),
            "signing_algorithms": metadata.get("SigningAlgorithms", []),
            "multi_region": metadata.get("MultiRegion", False),
            "multi_region_configuration": metadata.get("MultiRegionConfiguration", {}),
        }

    def create_key(
        self,
        description: str = "",
        key_usage: str = "ENCRYPT_DECRYPT",
        key_spec: str = "SYMMETRIC_DEFAULT",
        origin: str = "AWS_KMS",
        enabled: bool = True,
        policy: Optional[str] = None,
        tags: Optional[List[Dict[str, str]]] = None
    ) -> Dict[str, Any]:
        """Create a new KMS key."""
        kwargs = {
            "Description": description,
            "KeyUsage": key_usage,
            "KeySpec": key_spec,
            "Origin": origin,
            "Enabled": enabled,
        }

        if policy:
            kwargs["Policy"] = policy
        if tags:
            kwargs["Tags"] = tags

        response = self.client.create_key(**kwargs)
        metadata = response.get("KeyMetadata", {})
        return {
            "ok": True,
            "id": metadata.get("KeyId", ""),
            "arn": metadata.get("Arn", ""),
        }

    def schedule_key_deletion(self, key_id: int, pending_window_in_days: int = 30) -> Dict[str, Any]:
        """Schedule key deletion."""
        response = self.client.schedule_key_deletion(
            KeyId=key_id,
            PendingWindowInDays=pending_window_in_days
        )
        return {
            "ok": True,
            "deletion_date": response.get("DeletionDate").isoformat() if response.get("DeletionDate") else None,
        }

    def cancel_key_deletion(self, key_id: str) -> Dict[str, Any]:
        """Cancel key deletion."""
        self.client.cancel_key_deletion(KeyId=key_id)
        return {"ok": True}

    def enable_key(self, key_id: str) -> Dict[str, Any]:
        """Enable a key."""
        self.client.enable_key(KeyId=key_id)
        return {"ok": True}

    def disable_key(self, key_id: str) -> Dict[str, Any]:
        """Disable a key."""
        self.client.disable_key(KeyId=key_id)
        return {"ok": True}

    def get_key_policy(self, key_id: str, policy_name: str = "default") -> str:
        """Get key policy."""
        response = self.client.get_key_policy(KeyId=key_id, PolicyName=policy_name)
        return response.get("Policy", "{}")

    def put_key_policy(self, key_id: str, policy: str, policy_name: str = "default") -> Dict[str, Any]:
        """Set key policy."""
        self.client.put_key_policy(KeyId=key_id, PolicyName=policy_name, Policy=policy)
        return {"ok": True}

    def list_key_policies(self, key_id: str) -> List[str]:
        """List key policy names."""
        response = self.client.list_key_policies(KeyId=key_id)
        return response.get("PolicyNames", [])

    def list_aliases(self, key_id: Optional[str] = None) -> List[Dict[str, Any]]:
        """List aliases."""
        kwargs = {"Limit": 100}
        if key_id:
            kwargs["KeyId"] = key_id

        response = self.client.list_aliases(**kwargs)
        aliases = []

        for alias in response.get("Aliases", []):
            aliases.append({
                "name": alias.get("AliasName", ""),
                "arn": alias.get("AliasArn", ""),
                "target_key_id": alias.get("TargetKeyId", ""),
                "created": alias.get("CreationDate").isoformat() if alias.get("CreationDate") else None,
                "last_updated": alias.get("LastUpdatedDate").isoformat() if alias.get("LastUpdatedDate") else None,
            })

        return aliases

    def create_alias(self, alias_name: str, target_key_id: str) -> Dict[str, Any]:
        """Create an alias."""
        self.client.create_alias(AliasName=alias_name, TargetKeyId=target_key_id)
        return {"ok": True}

    def delete_alias(self, alias_name: str) -> Dict[str, Any]:
        """Delete an alias."""
        self.client.delete_alias(AliasName=alias_name)
        return {"ok": True}

    def update_alias(self, alias_name: str, target_key_id: str) -> Dict[str, Any]:
        """Update an alias."""
        self.client.update_alias(AliasName=alias_name, TargetKeyId=target_key_id)
        return {"ok": True}

    def encrypt(
        self,
        key_id: str,
        plaintext: bytes,
        encryption_context: Optional[Dict[str, str]] = None
    ) -> Dict[str, Any]:
        """Encrypt data."""
        kwargs = {"KeyId": key_id, "Plaintext": plaintext}
        if encryption_context:
            kwargs["EncryptionContext"] = encryption_context

        response = self.client.encrypt(**kwargs)
        return {
            "ciphertext_blob": base64.b64encode(response.get("CiphertextBlob", b"")).decode("utf-8"),
            "key_id": response.get("KeyId", ""),
            "encryption_algorithm": response.get("EncryptionAlgorithm", "SYMMETRIC_DEFAULT"),
        }

    def decrypt(
        self,
        ciphertext_blob: bytes,
        encryption_context: Optional[Dict[str, str]] = None,
        key_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """Decrypt data."""
        kwargs = {"CiphertextBlob": ciphertext_blob}
        if encryption_context:
            kwargs["EncryptionContext"] = encryption_context
        if key_id:
            kwargs["KeyId"] = key_id

        response = self.client.decrypt(**kwargs)
        return {
            "plaintext": response.get("Plaintext", b"").decode("utf-8"),
            "key_id": response.get("KeyId", ""),
            "encryption_algorithm": response.get("EncryptionAlgorithm", "SYMMETRIC_DEFAULT"),
        }

    def re_encrypt(
        self,
        ciphertext_blob: bytes,
        destination_key_id: str,
        source_encryption_context: Optional[Dict[str, str]] = None,
        destination_encryption_context: Optional[Dict[str, str]] = None
    ) -> Dict[str, Any]:
        """Re-encrypt data with a different key."""
        kwargs = {
            "CiphertextBlob": ciphertext_blob,
            "DestinationKeyId": destination_key_id,
        }
        if source_encryption_context:
            kwargs["SourceEncryptionContext"] = source_encryption_context
        if destination_encryption_context:
            kwargs["DestinationEncryptionContext"] = destination_encryption_context

        response = self.client.re_encrypt(**kwargs)
        return {
            "ciphertext_blob": base64.b64encode(response.get("CiphertextBlob", b"")).decode("utf-8"),
            "source_key_id": response.get("SourceKeyId", ""),
            "key_id": response.get("KeyId", ""),
            "source_encryption_algorithm": response.get("SourceEncryptionAlgorithm", ""),
            "destination_encryption_algorithm": response.get("DestinationEncryptionAlgorithm", ""),
        }

    def generate_data_key(
        self,
        key_id: str,
        key_spec: str = "AES_256",
        encryption_context: Optional[Dict[str, str]] = None
    ) -> Dict[str, Any]:
        """Generate a data key."""
        kwargs = {"KeyId": key_id, "KeySpec": key_spec}
        if encryption_context:
            kwargs["EncryptionContext"] = encryption_context

        response = self.client.generate_data_key(**kwargs)
        return {
            "plaintext": base64.b64encode(response.get("Plaintext", b"")).decode("utf-8"),
            "ciphertext_blob": base64.b64encode(response.get("CiphertextBlob", b"")).decode("utf-8"),
            "key_id": response.get("KeyId", ""),
        }

    def list_resource_tags(self, key_id: str) -> List[Dict[str, str]]:
        """List tags for a key."""
        response = self.client.list_resource_tags(KeyId=key_id)
        return response.get("Tags", [])

    def tag_resource(self, key_id: str, tags: List[Dict[str, str]]) -> Dict[str, Any]:
        """Add tags to a key."""
        self.client.tag_resource(KeyId=key_id, Tags=tags)
        return {"ok": True}

    def untag_resource(self, key_id: str, tag_keys: List[str]) -> Dict[str, Any]:
        """Remove tags from a key."""
        self.client.untag_resource(KeyId=key_id, TagKeys=tag_keys)
        return {"ok": True}
