"""ECR Service - ECR management operations."""

import base64
from datetime import datetime
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class ECRService(BaseService):
    """ECR service wrapper for LocalStack."""

    service_name = "ecr"

    def list_repositories(self, max_results: int = 100) -> List[Dict[str, Any]]:
        """List all repositories."""
        response = self.client.describe_repositories(maxResults=max_results)
        repos = []

        for repo in response.get("repositories", []):
            repos.append({
                "name": repo.get("repositoryName", ""),
                "arn": repo.get("repositoryArn", ""),
                "registry_id": repo.get("registryId", ""),
                "uri": repo.get("repositoryUri", ""),
                "created": repo.get("createdAt").isoformat() if repo.get("createdAt") else None,
                "image_tag_mutability": repo.get("imageTagMutability", "MUTABLE"),
                "scan_on_push": repo.get("imageScanningConfiguration", {}).get("scanOnPush", False),
            })

        return sorted(repos, key=lambda x: x["name"])

    def describe_repository(self, repository_name: str) -> Dict[str, Any]:
        """Get repository details."""
        response = self.client.describe_repositories(repositoryNames=[repository_name])
        repos = response.get("repositories", [])

        if not repos:
            return {}

        repo = repos[0]
        return {
            "name": repo.get("repositoryName", ""),
            "arn": repo.get("repositoryArn", ""),
            "registry_id": repo.get("registryId", ""),
            "uri": repo.get("repositoryUri", ""),
            "created": repo.get("createdAt").isoformat() if repo.get("createdAt") else None,
            "image_tag_mutability": repo.get("imageTagMutability", "MUTABLE"),
            "scan_on_push": repo.get("imageScanningConfiguration", {}).get("scanOnPush", False),
            "encryption_configuration": repo.get("encryptionConfiguration", {}),
        }

    def create_repository(
        self,
        repository_name: str,
        image_tag_mutability: str = "MUTABLE",
        scan_on_push: bool = False,
        encryption_type: Optional[str] = None,
        kms_key: Optional[str] = None,
        tags: Optional[List[Dict[str, str]]] = None
    ) -> Dict[str, Any]:
        """Create a repository."""
        kwargs = {
            "repositoryName": repository_name,
            "imageTagMutability": image_tag_mutability,
            "imageScanningConfiguration": {"scanOnPush": scan_on_push},
        }

        if encryption_type:
            enc_config = {"encryptionType": encryption_type}
            if kms_key:
                enc_config["kmsKey"] = kms_key
            kwargs["encryptionConfiguration"] = enc_config
        if tags:
            kwargs["tags"] = tags

        response = self.client.create_repository(**kwargs)
        repo = response.get("repository", {})
        return {
            "ok": True,
            "name": repo.get("repositoryName", ""),
            "arn": repo.get("repositoryArn", ""),
            "uri": repo.get("repositoryUri", ""),
        }

    def delete_repository(self, repository_name: str, force: bool = False) -> Dict[str, Any]:
        """Delete a repository."""
        kwargs = {"repositoryName": repository_name, "force": force}
        self.client.delete_repository(**kwargs)
        return {"ok": True}

    def list_images(self, repository_name: str, max_results: int = 100) -> List[Dict[str, Any]]:
        """List images in a repository."""
        response = self.client.list_images(
            repositoryName=repository_name,
            maxResults=max_results
        )
        images = []

        for image in response.get("imageIds", []):
            images.append({
                "digest": image.get("imageDigest", ""),
                "tag": image.get("imageTag"),
            })

        return images

    def describe_images(self, repository_name: str, image_ids: Optional[List[Dict[str, str]]] = None) -> List[Dict[str, Any]]:
        """Get image details."""
        kwargs = {"repositoryName": repository_name}
        if image_ids:
            kwargs["imageIds"] = image_ids

        response = self.client.describe_images(**kwargs)
        images = []

        for image in response.get("imageDetails", []):
            images.append({
                "digest": image.get("imageDigest", ""),
                "tags": image.get("imageTags", []),
                "size": image.get("imageSizeInBytes", 0),
                "pushed_at": image.get("imagePushedAt").isoformat() if image.get("imagePushedAt") else None,
                "scan_status": image.get("imageScanStatus", {}).get("status") if image.get("imageScanStatus") else None,
                "scan_findings": image.get("imageScanFindings", {}),
                "artifact_media_type": image.get("artifactMediaType", ""),
                "manifest_media_type": image.get("imageManifestMediaType", ""),
            })

        return images

    def batch_get_image(
        self,
        repository_name: str,
        image_ids: List[Dict[str, str]],
        media_types: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """Get image manifests."""
        kwargs = {
            "repositoryName": repository_name,
            "imageIds": image_ids,
        }
        if media_types:
            kwargs["acceptedMediaTypes"] = media_types

        response = self.client.batch_get_image(**kwargs)
        return {
            "images": response.get("images", []),
            "failures": response.get("failures", []),
        }

    def batch_delete_image(
        self,
        repository_name: str,
        image_ids: List[Dict[str, str]]
    ) -> Dict[str, Any]:
        """Delete images."""
        response = self.client.batch_delete_image(
            repositoryName=repository_name,
            imageIds=image_ids
        )
        return {
            "ok": True,
            "deleted": response.get("imageIds", []),
            "failures": response.get("failures", []),
        }

    def put_image(
        self,
        repository_name: str,
        image_manifest: str,
        image_tag: Optional[str] = None,
        image_digest: Optional[str] = None,
        manifest_media_type: Optional[str] = None
    ) -> Dict[str, Any]:
        """Put an image."""
        kwargs = {
            "repositoryName": repository_name,
            "imageManifest": image_manifest,
        }

        if image_tag:
            kwargs["imageTag"] = image_tag
        if image_digest:
            kwargs["imageDigest"] = image_digest
        if manifest_media_type:
            kwargs["imageManifestMediaType"] = manifest_media_type

        response = self.client.put_image(**kwargs)
        image = response.get("image", {})
        return {
            "ok": True,
            "digest": image.get("imageDigest", ""),
            "tag": image.get("imageTag"),
        }

    def get_authorization_token(self, registry_ids: Optional[List[str]] = None) -> Dict[str, Any]:
        """Get authorization token for docker login."""
        kwargs = {}
        if registry_ids:
            kwargs["registryIds"] = registry_ids

        response = self.client.get_authorization_token(**kwargs)
        auth_data = response.get("authorizationData", [])

        result = []
        for auth in auth_data:
            # Decode authorization token (base64 encoded username:password)
            token = auth.get("authorizationToken", "")
            try:
                decoded = base64.b64decode(token).decode("utf-8")
                username, password = decoded.split(":", 1)
            except Exception:
                username, password = "", ""

            result.append({
                "endpoint": auth.get("proxyEndpoint", ""),
                "token": token,
                "username": username,
                "password": password,
                "expires_at": auth.get("expiresAt").isoformat() if auth.get("expiresAt") else None,
            })

        return {"auth_data": result}

    def set_repository_policy(
        self,
        repository_name: str,
        policy_text: str,
        force: bool = False
    ) -> Dict[str, Any]:
        """Set repository policy."""
        kwargs = {
            "repositoryName": repository_name,
            "policyText": policy_text,
            "force": force,
        }

        response = self.client.set_repository_policy(**kwargs)
        return {
            "ok": True,
            "registry_id": response.get("registryId", ""),
            "repository_name": response.get("repositoryName", ""),
        }

    def get_repository_policy(self, repository_name: str) -> Dict[str, Any]:
        """Get repository policy."""
        try:
            response = self.client.get_repository_policy(repositoryName=repository_name)
            return {
                "policy": response.get("policyText", ""),
                "registry_id": response.get("registryId", ""),
            }
        except Exception as e:
            if "RepositoryPolicyNotFoundException" in str(e):
                return {"policy": None}
            raise

    def delete_repository_policy(self, repository_name: str) -> Dict[str, Any]:
        """Delete repository policy."""
        self.client.delete_repository_policy(repositoryName=repository_name)
        return {"ok": True}

    def start_image_scan(self, repository_name: str, image_digest: Optional[str] = None, image_tag: Optional[str] = None) -> Dict[str, Any]:
        """Start an image scan."""
        kwargs = {"repositoryName": repository_name}

        if image_digest:
            kwargs["imageId"] = {"imageDigest": image_digest}
        elif image_tag:
            kwargs["imageId"] = {"imageTag": image_tag}

        response = self.client.start_image_scan(**kwargs)
        return {
            "ok": True,
            "status": response.get("imageScanStatus", {}).get("status", ""),
        }

    def describe_image_scan_findings(
        self,
        repository_name: str,
        image_digest: Optional[str] = None,
        image_tag: Optional[str] = None
    ) -> Dict[str, Any]:
        """Get image scan findings."""
        kwargs = {"repositoryName": repository_name}

        if image_digest:
            kwargs["imageId"] = {"imageDigest": image_digest}
        elif image_tag:
            kwargs["imageId"] = {"imageTag": image_tag}

        response = self.client.describe_image_scan_findings(**kwargs)
        return {
            "status": response.get("imageScanStatus", {}).get("status", ""),
            "findings": response.get("imageScanFindings", {}).get("findings", []),
            "finding_counts": response.get("imageScanFindings", {}).get("findingSeverityCounts", {}),
        }

    def get_lifecycle_policy(self, repository_name: str) -> Dict[str, Any]:
        """Get lifecycle policy."""
        try:
            response = self.client.get_lifecycle_policy(repositoryName=repository_name)
            return {
                "policy": response.get("lifecyclePolicyText", ""),
                "registry_id": response.get("registryId", ""),
                "last_evaluated": response.get("lastEvaluatedAt").isoformat() if response.get("lastEvaluatedAt") else None,
            }
        except Exception as e:
            if "LifecyclePolicyNotFoundException" in str(e):
                return {"policy": None}
            raise

    def put_lifecycle_policy(self, repository_name: str, policy_text: str) -> Dict[str, Any]:
        """Set lifecycle policy."""
        response = self.client.put_lifecycle_policy(
            repositoryName=repository_name,
            lifecyclePolicyText=policy_text
        )
        return {
            "ok": True,
            "registry_id": response.get("registryId", ""),
        }

    def delete_lifecycle_policy(self, repository_name: str) -> Dict[str, Any]:
        """Delete lifecycle policy."""
        self.client.delete_lifecycle_policy(repositoryName=repository_name)
        return {"ok": True}

    def tag_resource(self, resource_arn: str, tags: List[Dict[str, str]]) -> Dict[str, Any]:
        """Tag a repository."""
        self.client.tag_resource(resourceArn=resource_arn, tags=tags)
        return {"ok": True}

    def untag_resource(self, resource_arn: str, tag_keys: List[str]) -> Dict[str, Any]:
        """Untag a repository."""
        self.client.untag_resource(resourceArn=resource_arn, tagKeys=tag_keys)
        return {"ok": True}

    def list_tags_for_resource(self, resource_arn: str) -> List[Dict[str, str]]:
        """List tags for a repository."""
        response = self.client.list_tags_for_resource(resourceArn=resource_arn)
        return response.get("tags", [])
