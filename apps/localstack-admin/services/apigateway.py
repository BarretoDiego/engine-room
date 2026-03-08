"""API Gateway Service - Complete API Gateway management operations."""

from datetime import datetime
from typing import Any, Dict, List, Optional
from urllib.parse import quote

from . import BaseService, safe_call


class APIGatewayService(BaseService):
    """API Gateway service wrapper for LocalStack."""

    service_name = "apigateway"

    def list_rest_apis(self) -> List[Dict[str, Any]]:
        """List all REST APIs."""
        response = self.client.get_rest_apis()
        apis = []

        for api in response.get("items", []):
            apis.append({
                "id": api.get("id", ""),
                "name": api.get("name") or api.get("id"),
                "description": api.get("description", ""),
                "created": api.get("createdDate").isoformat() if api.get("createdDate") else None,
                "version": api.get("version", ""),
                "api_key_source": api.get("apiKeySource", "HEADER"),
                "endpoint_type": api.get("endpointConfiguration", {}).get("types", ["REGIONAL"])[0] if api.get("endpointConfiguration") else "REGIONAL",
            })

        return sorted(apis, key=lambda x: x["name"])

    def get_rest_api(self, api_id: str) -> Dict[str, Any]:
        """Get REST API details."""
        response = self.client.get_rest_api(restApiId=api_id)
        return {
            "id": response.get("id", ""),
            "name": response.get("name", ""),
            "description": response.get("description", ""),
            "created": response.get("createdDate").isoformat() if response.get("createdDate") else None,
            "version": response.get("version", ""),
            "api_key_source": response.get("apiKeySource", "HEADER"),
            "endpoint_type": response.get("endpointConfiguration", {}).get("types", ["REGIONAL"])[0] if response.get("endpointConfiguration") else "REGIONAL",
        }

    def create_rest_api(
        self,
        name: str,
        description: str = "",
        version: str = "",
        api_key_source: str = "HEADER",
        endpoint_type: str = "REGIONAL"
    ) -> Dict[str, Any]:
        """Create a new REST API."""
        kwargs = {
            "name": name,
            "description": description,
            "version": version,
            "apiKeySource": api_key_source,
            "endpointConfiguration": {"types": [endpoint_type]},
        }

        response = self.client.create_rest_api(**kwargs)
        return {
            "ok": True,
            "id": response.get("id", ""),
            "name": response.get("name", ""),
        }

    def delete_rest_api(self, api_id: str) -> Dict[str, Any]:
        """Delete a REST API."""
        self.client.delete_rest_api(restApiId=api_id)
        return {"ok": True}

    # Resources
    def get_resources(self, api_id: str) -> List[Dict[str, Any]]:
        """Get all resources for an API."""
        response = self.client.get_resources(restApiId=api_id)
        resources = []

        for resource in response.get("items", []):
            methods = list(resource.get("resourceMethods", {}).keys()) if resource.get("resourceMethods") else []
            resources.append({
                "id": resource.get("id", ""),
                "parent_id": resource.get("parentId"),
                "path": resource.get("path", "/"),
                "path_part": resource.get("pathPart", ""),
                "methods": methods,
            })

        return sorted(resources, key=lambda x: x["path"])

    def get_resource(self, api_id: str, resource_id: str) -> Dict[str, Any]:
        """Get a specific resource."""
        response = self.client.get_resource(restApiId=api_id, resourceId=resource_id)
        methods = response.get("resourceMethods", {}) if response.get("resourceMethods") else {}

        return {
            "id": response.get("id", ""),
            "parent_id": response.get("parentId"),
            "path": response.get("path", "/"),
            "path_part": response.get("pathPart", ""),
            "methods": [
                {
                    "method": method,
                    **method_data
                }
                for method, method_data in methods.items()
            ],
        }

    def create_resource(self, api_id: str, parent_id: str, path_part: str) -> Dict[str, Any]:
        """Create a new resource."""
        response = self.client.create_resource(
            restApiId=api_id,
            parentId=parent_id,
            pathPart=path_part
        )
        return {
            "ok": True,
            "id": response.get("id", ""),
            "path": response.get("path", ""),
        }

    def delete_resource(self, api_id: str, resource_id: str) -> Dict[str, Any]:
        """Delete a resource."""
        self.client.delete_resource(restApiId=api_id, resourceId=resource_id)
        return {"ok": True}

    # Methods
    def get_method(self, api_id: str, resource_id: str, http_method: str) -> Dict[str, Any]:
        """Get method details."""
        response = self.client.get_method(
            restApiId=api_id,
            resourceId=resource_id,
            httpMethod=http_method
        )

        integration = response.get("methodIntegration", {})

        return {
            "http_method": response.get("httpMethod", ""),
            "authorization_type": response.get("authorizationType", "NONE"),
            "api_key_required": response.get("apiKeyRequired", False),
            "request_parameters": response.get("requestParameters", {}),
            "request_models": response.get("requestModels", {}),
            "integration": {
                "type": integration.get("type", ""),
                "uri": integration.get("uri", ""),
                "http_method": integration.get("httpMethod", ""),
                "request_parameters": integration.get("requestParameters", {}),
                "request_templates": integration.get("requestTemplates", {}),
                "passthrough_behavior": integration.get("passthroughBehavior", ""),
            } if integration else None,
        }

    def put_method(
        self,
        api_id: str,
        resource_id: str,
        http_method: str,
        authorization_type: str = "NONE",
        api_key_required: bool = False,
        request_parameters: Optional[Dict[str, bool]] = None,
        authorizer_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """Create or update a method."""
        kwargs = {
            "restApiId": api_id,
            "resourceId": resource_id,
            "httpMethod": http_method,
            "authorizationType": authorization_type,
            "apiKeyRequired": api_key_required,
        }

        if request_parameters:
            kwargs["requestParameters"] = request_parameters
        if authorizer_id:
            kwargs["authorizerId"] = authorizer_id

        self.client.put_method(**kwargs)
        return {"ok": True}

    def delete_method(self, api_id: str, resource_id: str, http_method: str) -> Dict[str, Any]:
        """Delete a method."""
        self.client.delete_method(
            restApiId=api_id,
            resourceId=resource_id,
            httpMethod=http_method
        )
        return {"ok": True}

    # Integrations
    def put_integration(
        self,
        api_id: str,
        resource_id: str,
        http_method: str,
        integration_type: str,
        uri: Optional[str] = None,
        integration_http_method: Optional[str] = None,
        request_parameters: Optional[Dict[str, str]] = None,
        request_templates: Optional[Dict[str, str]] = None,
        passthrough_behavior: str = "WHEN_NO_MATCH"
    ) -> Dict[str, Any]:
        """Create or update an integration."""
        kwargs = {
            "restApiId": api_id,
            "resourceId": resource_id,
            "httpMethod": http_method,
            "type": integration_type,
            "passthroughBehavior": passthrough_behavior,
        }

        if uri:
            kwargs["uri"] = uri
        if integration_http_method:
            kwargs["integrationHttpMethod"] = integration_http_method
        if request_parameters:
            kwargs["requestParameters"] = request_parameters
        if request_templates:
            kwargs["requestTemplates"] = request_templates

        self.client.put_integration(**kwargs)
        return {"ok": True}

    def get_integration(self, api_id: str, resource_id: str, http_method: str) -> Dict[str, Any]:
        """Get integration details."""
        response = self.client.get_integration(
            restApiId=api_id,
            resourceId=resource_id,
            httpMethod=http_method
        )
        return {
            "type": response.get("type", ""),
            "uri": response.get("uri", ""),
            "http_method": response.get("httpMethod", ""),
            "request_parameters": response.get("requestParameters", {}),
            "request_templates": response.get("requestTemplates", {}),
            "passthrough_behavior": response.get("passthroughBehavior", ""),
        }

    def delete_integration(self, api_id: str, resource_id: str, http_method: str) -> Dict[str, Any]:
        """Delete an integration."""
        self.client.delete_integration(
            restApiId=api_id,
            resourceId=resource_id,
            httpMethod=http_method
        )
        return {"ok": True}

    # Deployments
    def create_deployment(
        self,
        api_id: str,
        description: str = "",
        stage_name: Optional[str] = None
    ) -> Dict[str, Any]:
        """Create a deployment."""
        kwargs = {"restApiId": api_id, "description": description}
        if stage_name:
            kwargs["stageName"] = stage_name

        response = self.client.create_deployment(**kwargs)
        return {
            "ok": True,
            "id": response.get("id", ""),
        }

    def get_deployments(self, api_id: str) -> List[Dict[str, Any]]:
        """List deployments."""
        response = self.client.get_deployments(restApiId=api_id)
        deployments = []

        for dep in response.get("items", []):
            deployments.append({
                "id": dep.get("id", ""),
                "description": dep.get("description", ""),
                "created": dep.get("createdDate").isoformat() if dep.get("createdDate") else None,
            })

        return deployments

    # Stages
    def get_stages(self, api_id: str) -> List[Dict[str, Any]]:
        """List stages."""
        response = self.client.get_stages(restApiId=api_id)
        stages = []

        for stage in response.get("item", []):
            stages.append({
                "name": stage.get("stageName", ""),
                "description": stage.get("description", ""),
                "deployment_id": stage.get("deploymentId", ""),
                "created": stage.get("createdDate").isoformat() if stage.get("createdDate") else None,
                "last_updated": stage.get("lastUpdatedDate").isoformat() if stage.get("lastUpdatedDate") else None,
                "cache_enabled": stage.get("cacheClusterEnabled", False),
                "variables": stage.get("variables", {}),
            })

        return stages

    def create_stage(
        self,
        api_id: str,
        stage_name: str,
        deployment_id: str,
        description: str = "",
        variables: Optional[Dict[str, str]] = None
    ) -> Dict[str, Any]:
        """Create a stage."""
        kwargs = {
            "restApiId": api_id,
            "stageName": stage_name,
            "deploymentId": deployment_id,
            "description": description,
        }
        if variables:
            kwargs["variables"] = variables

        self.client.create_stage(**kwargs)
        return {"ok": True}

    def delete_stage(self, api_id: str, stage_name: str) -> Dict[str, Any]:
        """Delete a stage."""
        self.client.delete_stage(restApiId=api_id, stageName=stage_name)
        return {"ok": True}

    # Export
    def get_export(self, api_id: str, stage_name: str, export_type: str = "swagger") -> Dict[str, Any]:
        """Export API definition."""
        response = self.client.get_export(
            restApiId=api_id,
            stageName=stage_name,
            exportType=export_type,
            parameters={"extensions": "integrations"}
        )
        return {
            "body": response.get("body", b"").decode("utf-8") if isinstance(response.get("body"), bytes) else response.get("body", ""),
            "content_type": response.get("contentType", "application/json"),
        }

    # Authorizers
    def get_authorizers(self, api_id: str) -> List[Dict[str, Any]]:
        """List authorizers."""
        response = self.client.get_authorizers(restApiId=api_id)
        authorizers = []

        for auth in response.get("items", []):
            authorizers.append({
                "id": auth.get("id", ""),
                "name": auth.get("name", ""),
                "type": auth.get("type", ""),
                "provider_arns": auth.get("providerARNs", []),
                "auth_type": auth.get("authType", ""),
                "authorizer_uri": auth.get("authorizerUri", ""),
                "authorizer_credentials": auth.get("authorizerCredentials", ""),
                "ttl": auth.get("authorizerResultTtlInSeconds", 300),
            })

        return authorizers

    def create_authorizer(
        self,
        api_id: str,
        name: str,
        authorizer_type: str,
        authorizer_uri: Optional[str] = None,
        identity_source: str = "method.request.header.Authorization"
    ) -> Dict[str, Any]:
        """Create an authorizer."""
        kwargs = {
            "restApiId": api_id,
            "name": name,
            "type": authorizer_type,
            "identitySource": identity_source,
        }
        if authorizer_uri:
            kwargs["authorizerUri"] = authorizer_uri

        response = self.client.create_authorizer(**kwargs)
        return {"ok": True, "id": response.get("id", "")}

    def delete_authorizer(self, api_id: str, authorizer_id: str) -> Dict[str, Any]:
        """Delete an authorizer."""
        self.client.delete_authorizer(restApiId=api_id, authorizerId=authorizer_id)
        return {"ok": True}
