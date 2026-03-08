"""Lambda Service - Complete Lambda management operations."""

import base64
import json
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class LambdaService(BaseService):
    """Lambda service wrapper for LocalStack."""

    service_name = "lambda"

    def list_functions(self) -> List[Dict[str, Any]]:
        """List all Lambda functions."""
        response = self.client.list_functions()
        functions = []

        for fn in response.get("Functions", []):
            functions.append({
                "name": fn.get("FunctionName", ""),
                "arn": fn.get("FunctionArn", ""),
                "runtime": fn.get("Runtime"),
                "handler": fn.get("Handler"),
                "code_size": fn.get("CodeSize", 0),
                "description": fn.get("Description", ""),
                "timeout": fn.get("Timeout", 3),
                "memory_size": fn.get("MemorySize", 128),
                "last_modified": fn.get("LastModified"),
                "role": fn.get("Role"),
                "version": fn.get("Version", "$LATEST"),
                "state": fn.get("State", "Active"),
                "layers": fn.get("Layers", []),
            })

        return sorted(functions, key=lambda x: x["name"])

    def get_function(self, name: str) -> Dict[str, Any]:
        """Get detailed function information."""
        response = self.client.get_function(FunctionName=name)

        configuration = response.get("Configuration", {})
        code = response.get("Code", {})
        concurrency = response.get("Concurrency", {})

        return {
            "name": configuration.get("FunctionName", ""),
            "arn": configuration.get("FunctionArn", ""),
            "runtime": configuration.get("Runtime"),
            "handler": configuration.get("Handler"),
            "code_size": configuration.get("CodeSize", 0),
            "description": configuration.get("Description", ""),
            "timeout": configuration.get("Timeout", 3),
            "memory_size": configuration.get("MemorySize", 128),
            "last_modified": configuration.get("LastModified"),
            "role": configuration.get("Role"),
            "version": configuration.get("Version", "$LATEST"),
            "state": configuration.get("State", "Active"),
            "environment": configuration.get("Environment", {}).get("Variables", {}),
            "layers": configuration.get("Layers", []),
            "vpc_config": configuration.get("VpcConfig", {}),
            "dead_letter_config": configuration.get("DeadLetterConfig", {}),
            "tracing_config": configuration.get("TracingConfig", {}),
            "code_location": code.get("Location", ""),
            "code_repository_type": code.get("RepositoryType", ""),
            "concurrency": concurrency.get("ReservedConcurrentExecutions"),
        }

    def create_function(
        self,
        name: str,
        runtime: str,
        handler: str,
        role: str,
        code_zip: Optional[bytes] = None,
        s3_bucket: Optional[str] = None,
        s3_key: Optional[str] = None,
        timeout: int = 3,
        memory_size: int = 128,
        environment: Optional[Dict[str, str]] = None,
        description: str = "",
        layers: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """Create a new Lambda function."""
        code = {}
        if code_zip:
            code["ZipFile"] = code_zip
        elif s3_bucket and s3_key:
            code["S3Bucket"] = s3_bucket
            code["S3Key"] = s3_key
        else:
            raise ValueError("Either code_zip or s3_bucket/s3_key must be provided")

        kwargs = {
            "FunctionName": name,
            "Runtime": runtime,
            "Handler": handler,
            "Role": role,
            "Code": code,
            "Timeout": timeout,
            "MemorySize": memory_size,
            "Description": description,
        }

        if environment:
            kwargs["Environment"] = {"Variables": environment}
        if layers:
            kwargs["Layers"] = layers

        response = self.client.create_function(**kwargs)
        return {
            "ok": True,
            "name": response.get("FunctionName", ""),
            "arn": response.get("FunctionArn", ""),
        }

    def delete_function(self, name: str) -> Dict[str, Any]:
        """Delete a Lambda function."""
        self.client.delete_function(FunctionName=name)
        return {"ok": True}

    def update_function_code(
        self,
        name: str,
        code_zip: Optional[bytes] = None,
        s3_bucket: Optional[str] = None,
        s3_key: Optional[str] = None
    ) -> Dict[str, Any]:
        """Update function code."""
        code = {}
        if code_zip:
            code["ZipFile"] = code_zip
        elif s3_bucket and s3_key:
            code["S3Bucket"] = s3_bucket
            code["S3Key"] = s3_key
        else:
            raise ValueError("Either code_zip or s3_bucket/s3_key must be provided")

        response = self.client.update_function_code(FunctionName=name, **code)
        return {"ok": True, "version": response.get("Version", "")}

    def update_function_configuration(
        self,
        name: str,
        handler: Optional[str] = None,
        runtime: Optional[str] = None,
        timeout: Optional[int] = None,
        memory_size: Optional[int] = None,
        environment: Optional[Dict[str, str]] = None,
        description: Optional[str] = None,
        role: Optional[str] = None,
        layers: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """Update function configuration."""
        kwargs = {"FunctionName": name}

        if handler:
            kwargs["Handler"] = handler
        if runtime:
            kwargs["Runtime"] = runtime
        if timeout is not None:
            kwargs["Timeout"] = timeout
        if memory_size is not None:
            kwargs["MemorySize"] = memory_size
        if environment is not None:
            kwargs["Environment"] = {"Variables": environment}
        if description is not None:
            kwargs["Description"] = description
        if role:
            kwargs["Role"] = role
        if layers is not None:
            kwargs["Layers"] = layers

        response = self.client.update_function_configuration(**kwargs)
        return {"ok": True, "version": response.get("Version", "")}

    def invoke(
        self,
        name: str,
        payload: Optional[Dict[str, Any]] = None,
        invocation_type: str = "RequestResponse",
        log_type: str = "Tail",
        qualifier: Optional[str] = None,
        client_context: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Invoke a Lambda function."""
        kwargs = {
            "FunctionName": name,
            "InvocationType": invocation_type,
            "LogType": log_type,
        }

        if payload:
            kwargs["Payload"] = json.dumps(payload)
        if qualifier:
            kwargs["Qualifier"] = qualifier
        if client_context:
            kwargs["ClientContext"] = base64.b64encode(json.dumps(client_context).encode()).decode()

        response = self.client.invoke(**kwargs)

        result = {
            "status_code": response.get("StatusCode", 200),
            "executed_version": response.get("ExecutedVersion", ""),
            "function_error": response.get("FunctionError"),
        }

        # Decode log result
        if "LogResult" in response:
            try:
                result["logs"] = base64.b64decode(response["LogResult"]).decode("utf-8")
            except Exception:
                result["logs"] = None

        # Parse response payload
        if "Payload" in response:
            payload_data = response["Payload"].read()
            try:
                result["payload"] = json.loads(payload_data)
            except (json.JSONDecodeError, TypeError):
                result["payload"] = payload_data.decode("utf-8") if isinstance(payload_data, bytes) else payload_data

        return result

    def get_function_configuration(self, name: str, qualifier: Optional[str] = None) -> Dict[str, Any]:
        """Get function configuration."""
        kwargs = {"FunctionName": name}
        if qualifier:
            kwargs["Qualifier"] = qualifier

        response = self.client.get_function_configuration(**kwargs)
        return {
            "name": response.get("FunctionName", ""),
            "runtime": response.get("Runtime"),
            "handler": response.get("Handler"),
            "timeout": response.get("Timeout", 3),
            "memory_size": response.get("MemorySize", 128),
            "environment": response.get("Environment", {}).get("Variables", {}),
            "role": response.get("Role"),
            "description": response.get("Description", ""),
            "layers": response.get("Layers", []),
            "last_modified": response.get("LastModified"),
            "version": response.get("Version", "$LATEST"),
        }

    def get_function_environment(self, name: str) -> Dict[str, str]:
        """Get function environment variables."""
        config = self.get_function_configuration(name)
        return config.get("environment", {})

    def update_function_environment(self, name: str, environment: Dict[str, str]) -> Dict[str, Any]:
        """Update function environment variables."""
        self.client.update_function_configuration(
            FunctionName=name,
            Environment={"Variables": environment}
        )
        return {"ok": True}

    def list_versions(self, name: str) -> List[Dict[str, Any]]:
        """List function versions."""
        response = self.client.list_versions_by_function(FunctionName=name)
        versions = []

        for v in response.get("Versions", []):
            versions.append({
                "version": v.get("Version", ""),
                "last_modified": v.get("LastModified"),
                "description": v.get("Description", ""),
                "runtime": v.get("Runtime"),
                "handler": v.get("Handler"),
            })

        return versions

    def list_aliases(self, name: str) -> List[Dict[str, Any]]:
        """List function aliases."""
        response = self.client.list_aliases(FunctionName=name)
        aliases = []

        for a in response.get("Aliases", []):
            aliases.append({
                "name": a.get("Name", ""),
                "function_version": a.get("FunctionVersion", ""),
                "description": a.get("Description", ""),
                "routing_config": a.get("RoutingConfig", {}),
            })

        return aliases

    def create_alias(self, name: str, alias_name: str, function_version: str, description: str = "") -> Dict[str, Any]:
        """Create a function alias."""
        response = self.client.create_alias(
            FunctionName=name,
            Name=alias_name,
            FunctionVersion=function_version,
            Description=description
        )
        return {"ok": True, "alias": response.get("Name", "")}

    def publish_version(self, name: str, description: str = "") -> Dict[str, Any]:
        """Publish a new version."""
        response = self.client.publish_version(FunctionName=name, Description=description)
        return {"ok": True, "version": response.get("Version", "")}

    def list_event_source_mappings(self, function_name: Optional[str] = None) -> List[Dict[str, Any]]:
        """List event source mappings."""
        kwargs = {}
        if function_name:
            kwargs["FunctionName"] = function_name

        response = self.client.list_event_source_mappings(**kwargs)
        mappings = []

        for m in response.get("EventSourceMappings", []):
            mappings.append({
                "uuid": m.get("UUID", ""),
                "batch_size": m.get("BatchSize", 0),
                "event_source_arn": m.get("EventSourceArn", ""),
                "function_arn": m.get("FunctionArn", ""),
                "state": m.get("State", ""),
                "last_modified": m.get("LastModified"),
            })

        return mappings

    def create_event_source_mapping(
        self,
        function_name: str,
        event_source_arn: str,
        batch_size: int = 10,
        enabled: bool = True,
        starting_position: str = "LATEST"
    ) -> Dict[str, Any]:
        """Create an event source mapping."""
        response = self.client.create_event_source_mapping(
            FunctionName=function_name,
            EventSourceArn=event_source_arn,
            BatchSize=batch_size,
            Enabled=enabled,
            StartingPosition=starting_position
        )
        return {"ok": True, "uuid": response.get("UUID", "")}
