"""IAM Service - Complete IAM management operations."""

import json
from datetime import datetime
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class IAMService(BaseService):
    """IAM service wrapper for LocalStack."""

    service_name = "iam"

    def list_roles(self) -> List[Dict[str, Any]]:
        """List all IAM roles."""
        response = self.client.list_roles()
        roles = []

        for role in response.get("Roles", []):
            roles.append({
                "name": role.get("RoleName", ""),
                "arn": role.get("Arn", ""),
                "path": role.get("Path", "/"),
                "created": role.get("CreateDate").isoformat() if role.get("CreateDate") else None,
                "description": role.get("Description", ""),
            })

        return sorted(roles, key=lambda x: x["name"])

    def get_role(self, name: str) -> Dict[str, Any]:
        """Get role details."""
        response = self.client.get_role(RoleName=name)
        role = response.get("Role", {})

        return {
            "name": role.get("RoleName", ""),
            "arn": role.get("Arn", ""),
            "path": role.get("Path", "/"),
            "created": role.get("CreateDate").isoformat() if role.get("CreateDate") else None,
            "description": role.get("Description", ""),
            "max_session_duration": role.get("MaxSessionDuration", 3600),
            "assume_role_policy": role.get("AssumeRolePolicyDocument", "{}"),
            "permissions_boundary": role.get("PermissionsBoundary", ""),
            "tags": role.get("Tags", []),
        }

    def create_role(
        self,
        name: str,
        assume_role_policy: str,
        path: str = "/",
        description: str = "",
        max_session_duration: int = 3600,
        permissions_boundary: Optional[str] = None,
        tags: Optional[List[Dict[str, str]]] = None
    ) -> Dict[str, Any]:
        """Create a new IAM role."""
        kwargs = {
            "RoleName": name,
            "AssumeRolePolicyDocument": assume_role_policy,
            "Path": path,
            "Description": description,
            "MaxSessionDuration": max_session_duration,
        }

        if permissions_boundary:
            kwargs["PermissionsBoundary"] = permissions_boundary
        if tags:
            kwargs["Tags"] = tags

        response = self.client.create_role(**kwargs)
        return {
            "ok": True,
            "name": response.get("Role", {}).get("RoleName", ""),
            "arn": response.get("Role", {}).get("Arn", ""),
        }

    def delete_role(self, name: str) -> Dict[str, Any]:
        """Delete an IAM role."""
        self.client.delete_role(RoleName=name)
        return {"ok": True}

    def update_role(
        self,
        name: str,
        description: Optional[str] = None,
        max_session_duration: Optional[int] = None
    ) -> Dict[str, Any]:
        """Update role properties."""
        if description is not None:
            self.client.update_role_description(RoleName=name, Description=description)
        if max_session_duration is not None:
            self.client.update_role(RoleName=name, MaxSessionDuration=max_session_duration)
        return {"ok": True}

    def update_assume_role_policy(self, name: str, policy_document: str) -> Dict[str, Any]:
        """Update the assume role policy document."""
        self.client.update_assume_role_policy(RoleName=name, PolicyDocument=policy_document)
        return {"ok": True}

    def list_role_policies(self, name: str) -> List[str]:
        """List inline policy names for a role."""
        response = self.client.list_role_policies(RoleName=name)
        return response.get("PolicyNames", [])

    def get_role_policy(self, name: str, policy_name: str) -> Dict[str, Any]:
        """Get an inline policy document."""
        response = self.client.get_role_policy(RoleName=name, PolicyName=policy_name)
        return {
            "name": policy_name,
            "document": response.get("PolicyDocument", "{}"),
        }

    def put_role_policy(self, name: str, policy_name: str, policy_document: str) -> Dict[str, Any]:
        """Add or update an inline policy."""
        self.client.put_role_policy(
            RoleName=name,
            PolicyName=policy_name,
            PolicyDocument=policy_document
        )
        return {"ok": True}

    def delete_role_policy(self, name: str, policy_name: str) -> Dict[str, Any]:
        """Delete an inline policy."""
        self.client.delete_role_policy(RoleName=name, PolicyName=policy_name)
        return {"ok": True}

    def list_attached_role_policies(self, name: str) -> List[Dict[str, str]]:
        """List managed policies attached to a role."""
        response = self.client.list_attached_role_policies(RoleName=name)
        return response.get("AttachedPolicies", [])

    def attach_role_policy(self, name: str, policy_arn: str) -> Dict[str, Any]:
        """Attach a managed policy to a role."""
        self.client.attach_role_policy(RoleName=name, PolicyArn=policy_arn)
        return {"ok": True}

    def detach_role_policy(self, name: str, policy_arn: str) -> Dict[str, Any]:
        """Detach a managed policy from a role."""
        self.client.detach_role_policy(RoleName=name, PolicyArn=policy_arn)
        return {"ok": True}

    # Users
    def list_users(self) -> List[Dict[str, Any]]:
        """List all IAM users."""
        response = self.client.list_users()
        users = []

        for user in response.get("Users", []):
            users.append({
                "name": user.get("UserName", ""),
                "arn": user.get("Arn", ""),
                "path": user.get("Path", "/"),
                "created": user.get("CreateDate").isoformat() if user.get("CreateDate") else None,
                "password_last_used": user.get("PasswordLastUsed").isoformat() if user.get("PasswordLastUsed") else None,
            })

        return sorted(users, key=lambda x: x["name"])

    def get_user(self, name: str) -> Dict[str, Any]:
        """Get user details."""
        response = self.client.get_user(UserName=name)
        user = response.get("User", {})

        return {
            "name": user.get("UserName", ""),
            "arn": user.get("Arn", ""),
            "path": user.get("Path", "/"),
            "created": user.get("CreateDate").isoformat() if user.get("CreateDate") else None,
            "password_last_used": user.get("PasswordLastUsed").isoformat() if user.get("PasswordLastUsed") else None,
            "tags": user.get("Tags", []),
        }

    def create_user(
        self,
        name: str,
        path: str = "/",
        tags: Optional[List[Dict[str, str]]] = None
    ) -> Dict[str, Any]:
        """Create a new IAM user."""
        kwargs = {"UserName": name, "Path": path}
        if tags:
            kwargs["Tags"] = tags

        response = self.client.create_user(**kwargs)
        return {
            "ok": True,
            "name": response.get("User", {}).get("UserName", ""),
            "arn": response.get("User", {}).get("Arn", ""),
        }

    def delete_user(self, name: str) -> Dict[str, Any]:
        """Delete an IAM user."""
        self.client.delete_user(UserName=name)
        return {"ok": True}

    # Access Keys
    def list_access_keys(self, user_name: str) -> List[Dict[str, Any]]:
        """List access keys for a user."""
        response = self.client.list_access_keys(UserName=user_name)
        keys = []

        for key in response.get("AccessKeyMetadata", []):
            keys.append({
                "access_key_id": key.get("AccessKeyId", ""),
                "status": key.get("Status", ""),
                "created": key.get("CreateDate").isoformat() if key.get("CreateDate") else None,
                "user_name": key.get("UserName", ""),
            })

        return keys

    def create_access_key(self, user_name: str) -> Dict[str, Any]:
        """Create a new access key for a user."""
        response = self.client.create_access_key(UserName=user_name)
        key = response.get("AccessKey", {})
        return {
            "ok": True,
            "access_key_id": key.get("AccessKeyId", ""),
            "secret_access_key": key.get("SecretAccessKey", ""),
            "status": key.get("Status", "Active"),
        }

    def delete_access_key(self, user_name: str, access_key_id: str) -> Dict[str, Any]:
        """Delete an access key."""
        self.client.delete_access_key(UserName=user_name, AccessKeyId=access_key_id)
        return {"ok": True}

    def update_access_key(self, user_name: str, access_key_id: str, status: str) -> Dict[str, Any]:
        """Update access key status (Active/Inactive)."""
        self.client.update_access_key(UserName=user_name, AccessKeyId=access_key_id, Status=status)
        return {"ok": True}

    # Managed Policies
    def list_policies(self, scope: str = "Local") -> List[Dict[str, Any]]:
        """List managed policies."""
        response = self.client.list_policies(Scope=scope)
        policies = []

        for policy in response.get("Policies", []):
            policies.append({
                "name": policy.get("PolicyName", ""),
                "arn": policy.get("Arn", ""),
                "description": policy.get("Description", ""),
                "created": policy.get("CreateDate").isoformat() if policy.get("CreateDate") else None,
                "updated": policy.get("UpdateDate").isoformat() if policy.get("UpdateDate") else None,
                "attachment_count": policy.get("AttachmentCount", 0),
                "default_version": policy.get("DefaultVersionId", ""),
            })

        return sorted(policies, key=lambda x: x["name"])

    def get_policy(self, policy_arn: str) -> Dict[str, Any]:
        """Get policy details."""
        response = self.client.get_policy(PolicyArn=policy_arn)
        policy = response.get("Policy", {})

        return {
            "name": policy.get("PolicyName", ""),
            "arn": policy.get("Arn", ""),
            "description": policy.get("Description", ""),
            "created": policy.get("CreateDate").isoformat() if policy.get("CreateDate") else None,
            "updated": policy.get("UpdateDate").isoformat() if policy.get("UpdateDate") else None,
            "default_version": policy.get("DefaultVersionId", ""),
            "attachment_count": policy.get("AttachmentCount", 0),
        }

    def get_policy_version(self, policy_arn: str, version_id: str) -> Dict[str, Any]:
        """Get a specific policy version document."""
        response = self.client.get_policy_version(PolicyArn=policy_arn, VersionId=version_id)
        version = response.get("PolicyVersion", {})
        return {
            "version_id": version.get("VersionId", ""),
            "document": version.get("Document", {}),
            "is_default": version.get("IsDefaultVersion", False),
            "created": version.get("CreateDate").isoformat() if version.get("CreateDate") else None,
        }

    def create_policy(
        self,
        name: str,
        policy_document: str,
        description: str = "",
        path: str = "/"
    ) -> Dict[str, Any]:
        """Create a new managed policy."""
        response = self.client.create_policy(
            PolicyName=name,
            PolicyDocument=policy_document,
            Description=description,
            Path=path
        )
        return {
            "ok": True,
            "arn": response.get("Policy", {}).get("Arn", ""),
        }

    def delete_policy(self, policy_arn: str) -> Dict[str, Any]:
        """Delete a managed policy."""
        self.client.delete_policy(PolicyArn=policy_arn)
        return {"ok": True}

    # User policies
    def list_user_policies(self, user_name: str) -> List[str]:
        """List inline policy names for a user."""
        response = self.client.list_user_policies(UserName=user_name)
        return response.get("PolicyNames", [])

    def put_user_policy(self, user_name: str, policy_name: str, policy_document: str) -> Dict[str, Any]:
        """Add or update an inline policy for a user."""
        self.client.put_user_policy(
            UserName=user_name,
            PolicyName=policy_name,
            PolicyDocument=policy_document
        )
        return {"ok": True}

    def delete_user_policy(self, user_name: str, policy_name: str) -> Dict[str, Any]:
        """Delete an inline policy from a user."""
        self.client.delete_user_policy(UserName=user_name, PolicyName=policy_name)
        return {"ok": True}

    def list_attached_user_policies(self, user_name: str) -> List[Dict[str, str]]:
        """List managed policies attached to a user."""
        response = self.client.list_attached_user_policies(UserName=user_name)
        return response.get("AttachedPolicies", [])

    def attach_user_policy(self, user_name: str, policy_arn: str) -> Dict[str, Any]:
        """Attach a managed policy to a user."""
        self.client.attach_user_policy(UserName=user_name, PolicyArn=policy_arn)
        return {"ok": True}

    def detach_user_policy(self, user_name: str, policy_arn: str) -> Dict[str, Any]:
        """Detach a managed policy from a user."""
        self.client.detach_user_policy(UserName=user_name, PolicyArn=policy_arn)
        return {"ok": True}
