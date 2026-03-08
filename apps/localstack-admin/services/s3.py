"""S3 Service - Complete S3 management operations."""

import base64
from datetime import datetime
from typing import Any, Dict, List, Optional
from urllib.parse import unquote

from . import BaseService, safe_call


class S3Service(BaseService):
    """S3 service wrapper for LocalStack."""

    service_name = "s3"

    def list_buckets(self) -> List[Dict[str, Any]]:
        """List all S3 buckets."""
        response = self.client.list_buckets()
        buckets = []
        for bucket in sorted(response.get("Buckets", []), key=lambda x: x["Name"]):
            created = bucket.get("CreationDate")
            buckets.append({
                "name": bucket["Name"],
                "created": created.isoformat() if created else None,
            })
        return buckets

    def create_bucket(self, name: str) -> Dict[str, Any]:
        """Create a new S3 bucket."""
        self.client.create_bucket(Bucket=name)
        return {"ok": True, "name": name}

    def delete_bucket(self, name: str) -> Dict[str, Any]:
        """Delete an S3 bucket."""
        self.client.delete_bucket(Bucket=name)
        return {"ok": True}

    def get_bucket_location(self, name: str) -> str:
        """Get bucket location/region."""
        try:
            response = self.client.get_bucket_location(Bucket=name)
            return response.get("LocationConstraint") or "us-east-1"
        except Exception:
            return "unknown"

    def list_objects(self, bucket: str, prefix: str = "", delimiter: str = "/") -> Dict[str, Any]:
        """List objects in a bucket with optional prefix."""
        kwargs = {"Bucket": bucket, "Prefix": prefix, "Delimiter": delimiter}

        response = self.client.list_objects_v2(**kwargs)

        # Parse folders (common prefixes)
        folders = []
        for cp in response.get("CommonPrefixes", []):
            folder_prefix = cp.get("Prefix", "")
            folder_name = folder_prefix.rstrip("/").split("/")[-1] if folder_prefix else ""
            folders.append({
                "key": folder_prefix,
                "name": folder_name,
                "type": "folder",
            })

        # Parse files
        files = []
        for obj in response.get("Contents", []):
            key = obj.get("Key", "")
            # Skip the prefix itself if it appears as an object
            if key == prefix:
                continue
            name = key.split("/")[-1] if key else ""
            files.append({
                "key": key,
                "name": name,
                "type": "file",
                "size": obj.get("Size", 0),
                "last_modified": obj.get("LastModified").isoformat() if obj.get("LastModified") else None,
                "etag": obj.get("ETag", "").strip('"'),
                "storage_class": obj.get("StorageClass", "STANDARD"),
            })

        return {
            "folders": sorted(folders, key=lambda x: x["name"]),
            "files": sorted(files, key=lambda x: x["name"]),
            "prefix": prefix,
            "is_truncated": response.get("IsTruncated", False),
        }

    def get_object(self, bucket: str, key: str) -> Dict[str, Any]:
        """Get object content and metadata."""
        response = self.client.get_object(Bucket=bucket, Key=key)
        content = response["Body"].read()

        # Determine content type for preview
        content_type = response.get("ContentType", "application/octet-stream")

        # Try to decode as text for text-based files
        body = None
        is_binary = False
        if content_type.startswith("text/") or content_type in [
            "application/json", "application/xml", "application/javascript"
        ]:
            try:
                body = content.decode("utf-8")
            except UnicodeDecodeError:
                is_binary = True
                body = base64.b64encode(content).decode("utf-8")
        else:
            # Check if it might be text anyway
            try:
                body = content.decode("utf-8")
                content_type = "text/plain"
            except UnicodeDecodeError:
                is_binary = True
                body = base64.b64encode(content).decode("utf-8")

        return {
            "key": key,
            "body": body,
            "is_binary": is_binary,
            "content_type": content_type,
            "size": response.get("ContentLength", len(content)),
            "last_modified": response.get("LastModified").isoformat() if response.get("LastModified") else None,
            "etag": response.get("ETag", "").strip('"'),
            "metadata": response.get("Metadata", {}),
        }

    def upload_object(self, bucket: str, key: str, content: bytes, content_type: str = None) -> Dict[str, Any]:
        """Upload an object to S3."""
        kwargs = {"Bucket": bucket, "Key": key, "Body": content}
        if content_type:
            kwargs["ContentType"] = content_type

        response = self.client.put_object(**kwargs)
        return {
            "ok": True,
            "key": key,
            "etag": response.get("ETag", "").strip('"'),
        }

    def delete_object(self, bucket: str, key: str) -> Dict[str, Any]:
        """Delete an object from S3."""
        self.client.delete_object(Bucket=bucket, Key=key)
        return {"ok": True}

    def delete_objects(self, bucket: str, keys: List[str]) -> Dict[str, Any]:
        """Delete multiple objects from S3."""
        objects = [{"Key": key} for key in keys]
        response = self.client.delete_objects(
            Bucket=bucket,
            Delete={"Objects": objects, "Quiet": True}
        )
        return {"ok": True, "deleted": len(response.get("Deleted", []))}

    def get_bucket_policy(self, bucket: str) -> Dict[str, Any]:
        """Get bucket policy."""
        try:
            response = self.client.get_bucket_policy(Bucket=bucket)
            return {"policy": response.get("Policy", "{}")}
        except Exception as e:
            if "NoSuchBucketPolicy" in str(e):
                return {"policy": None}
            raise

    def put_bucket_policy(self, bucket: str, policy: str) -> Dict[str, Any]:
        """Set bucket policy."""
        self.client.put_bucket_policy(Bucket=bucket, Policy=policy)
        return {"ok": True}

    def delete_bucket_policy(self, bucket: str) -> Dict[str, Any]:
        """Delete bucket policy."""
        self.client.delete_bucket_policy(Bucket=bucket)
        return {"ok": True}

    def get_cors(self, bucket: str) -> Dict[str, Any]:
        """Get bucket CORS configuration."""
        try:
            response = self.client.get_bucket_cors(Bucket=bucket)
            return {"cors": response.get("CORSRules", [])}
        except Exception as e:
            if "NoSuchCORSConfiguration" in str(e):
                return {"cors": []}
            raise

    def put_cors(self, bucket: str, cors_rules: List[Dict]) -> Dict[str, Any]:
        """Set bucket CORS configuration."""
        self.client.put_bucket_cors(Bucket=bucket, CORSConfiguration={"CORSRules": cors_rules})
        return {"ok": True}

    def delete_cors(self, bucket: str) -> Dict[str, Any]:
        """Delete bucket CORS configuration."""
        self.client.delete_bucket_cors(Bucket=bucket)
        return {"ok": True}

    def get_bucket_acl(self, bucket: str) -> Dict[str, Any]:
        """Get bucket ACL."""
        response = self.client.get_bucket_acl(Bucket=bucket)
        return {
            "owner": response.get("Owner", {}).get("DisplayName", ""),
            "grants": response.get("Grants", []),
        }

    def generate_presigned_url(self, bucket: str, key: str, expiration: int = 3600) -> str:
        """Generate a presigned URL for an object."""
        return self.client.generate_presigned_url(
            "get_object",
            Params={"Bucket": bucket, "Key": key},
            ExpiresIn=expiration
        )
