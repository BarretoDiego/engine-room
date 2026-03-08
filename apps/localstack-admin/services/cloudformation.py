"""CloudFormation Service - CloudFormation management operations."""

import json
from datetime import datetime
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class CloudFormationService(BaseService):
    """CloudFormation service wrapper for LocalStack."""

    service_name = "cloudformation"

    def list_stacks(
        self,
        stack_status_filter: Optional[List[str]] = None,
        max_items: int = 100
    ) -> List[Dict[str, Any]]:
        """List all stacks."""
        kwargs = {"MaxItems": max_items}
        if stack_status_filter:
            kwargs["StackStatusFilter"] = stack_status_filter

        response = self.client.list_stacks(**kwargs)
        stacks = []

        for stack in response.get("StackSummaries", []):
            stacks.append({
                "name": stack.get("StackName", ""),
                "id": stack.get("StackId", ""),
                "status": stack.get("StackStatus", ""),
                "status_reason": stack.get("StackStatusReason", ""),
                "created": stack.get("CreationTime").isoformat() if stack.get("CreationTime") else None,
                "updated": stack.get("LastUpdatedTime").isoformat() if stack.get("LastUpdatedTime") else None,
                "deleted": stack.get("DeletionTime").isoformat() if stack.get("DeletionTime") else None,
                "template_description": stack.get("TemplateDescription", ""),
            })

        return sorted(stacks, key=lambda x: x["name"])

    def describe_stack(self, stack_name: str) -> Dict[str, Any]:
        """Get stack details."""
        response = self.client.describe_stacks(StackName=stack_name)
        stacks = response.get("Stacks", [])

        if not stacks:
            return {}

        stack = stacks[0]
        return {
            "name": stack.get("StackName", ""),
            "id": stack.get("StackId", ""),
            "status": stack.get("StackStatus", ""),
            "status_reason": stack.get("StackStatusReason", ""),
            "created": stack.get("CreationTime").isoformat() if stack.get("CreationTime") else None,
            "updated": stack.get("LastUpdatedTime").isoformat() if stack.get("LastUpdatedTime") else None,
            "description": stack.get("Description", ""),
            "capabilities": stack.get("Capabilities", []),
            "parameters": stack.get("Parameters", []),
            "outputs": stack.get("Outputs", []),
            "tags": stack.get("Tags", []),
            "notification_arns": stack.get("NotificationARNs", []),
            "timeout_in_minutes": stack.get("TimeoutInMinutes"),
            "role_arn": stack.get("RoleARN"),
            "enable_termination_protection": stack.get("EnableTerminationProtection", False),
            "parent_id": stack.get("ParentId"),
            "root_id": stack.get("RootId"),
            "drift_information": stack.get("DriftInformation", {}),
        }

    def create_stack(
        self,
        stack_name: str,
        template_body: Optional[str] = None,
        template_url: Optional[str] = None,
        parameters: Optional[List[Dict[str, str]]] = None,
        capabilities: Optional[List[str]] = None,
        tags: Optional[List[Dict[str, str]]] = None,
        role_arn: Optional[str] = None,
        enable_termination_protection: bool = False,
        timeout_in_minutes: Optional[int] = None
    ) -> Dict[str, Any]:
        """Create a stack."""
        kwargs = {
            "StackName": stack_name,
            "EnableTerminationProtection": enable_termination_protection,
        }

        if template_body:
            kwargs["TemplateBody"] = template_body
        if template_url:
            kwargs["TemplateURL"] = template_url
        if parameters:
            kwargs["Parameters"] = parameters
        if capabilities:
            kwargs["Capabilities"] = capabilities
        if tags:
            kwargs["Tags"] = tags
        if role_arn:
            kwargs["RoleARN"] = role_arn
        if timeout_in_minutes:
            kwargs["TimeoutInMinutes"] = timeout_in_minutes

        response = self.client.create_stack(**kwargs)
        return {
            "ok": True,
            "stack_id": response.get("StackId", ""),
        }

    def update_stack(
        self,
        stack_name: str,
        template_body: Optional[str] = None,
        template_url: Optional[str] = None,
        use_previous_template: bool = False,
        parameters: Optional[List[Dict[str, str]]] = None,
        capabilities: Optional[List[str]] = None,
        tags: Optional[List[Dict[str, str]]] = None,
        role_arn: Optional[str] = None
    ) -> Dict[str, Any]:
        """Update a stack."""
        kwargs = {
            "StackName": stack_name,
            "UsePreviousTemplate": use_previous_template,
        }

        if template_body:
            kwargs["TemplateBody"] = template_body
        if template_url:
            kwargs["TemplateURL"] = template_url
        if parameters:
            kwargs["Parameters"] = parameters
        if capabilities:
            kwargs["Capabilities"] = capabilities
        if tags:
            kwargs["Tags"] = tags
        if role_arn:
            kwargs["RoleARN"] = role_arn

        response = self.client.update_stack(**kwargs)
        return {
            "ok": True,
            "stack_id": response.get("StackId", ""),
        }

    def delete_stack(self, stack_name: str, retain_resources: Optional[List[str]] = None, role_arn: Optional[str] = None) -> Dict[str, Any]:
        """Delete a stack."""
        kwargs = {"StackName": stack_name}

        if retain_resources:
            kwargs["RetainResources"] = retain_resources
        if role_arn:
            kwargs["RoleARN"] = role_arn

        self.client.delete_stack(**kwargs)
        return {"ok": True}

    def list_stack_resources(self, stack_name: str) -> List[Dict[str, Any]]:
        """List resources in a stack."""
        response = self.client.list_stack_resources(StackName=stack_name)
        resources = []

        for resource in response.get("StackResourceSummaries", []):
            resources.append({
                "logical_id": resource.get("LogicalResourceId", ""),
                "physical_id": resource.get("PhysicalResourceId", ""),
                "type": resource.get("ResourceType", ""),
                "status": resource.get("ResourceStatus", ""),
                "status_reason": resource.get("ResourceStatusReason", ""),
                "last_updated": resource.get("LastUpdatedTimestamp").isoformat() if resource.get("LastUpdatedTimestamp") else None,
                "drift_status": resource.get("DriftInformation", {}).get("StackResourceDriftStatus", "NOT_CHECKED"),
            })

        return resources

    def describe_stack_resource(self, stack_name: str, logical_resource_id: str) -> Dict[str, Any]:
        """Get resource details."""
        response = self.client.describe_stack_resource(
            StackName=stack_name,
            LogicalResourceId=logical_resource_id
        )
        resource = response.get("StackResourceDetail", {})

        return {
            "logical_id": resource.get("LogicalResourceId", ""),
            "physical_id": resource.get("PhysicalResourceId", ""),
            "type": resource.get("ResourceType", ""),
            "status": resource.get("ResourceStatus", ""),
            "status_reason": resource.get("ResourceStatusReason", ""),
            "description": resource.get("Description", ""),
            "properties": resource.get("Metadata", {}),
            "last_updated": resource.get("LastUpdatedTimestamp").isoformat() if resource.get("LastUpdatedTimestamp") else None,
        }

    def list_stack_events(self, stack_name: str, max_items: int = 50) -> List[Dict[str, Any]]:
        """List stack events."""
        response = self.client.describe_stack_events(StackName=stack_name)
        events = []

        for event in response.get("StackEvents", [])[:max_items]:
            events.append({
                "id": event.get("EventId", ""),
                "stack_name": event.get("StackName", ""),
                "stack_id": event.get("StackId", ""),
                "logical_id": event.get("LogicalResourceId", ""),
                "physical_id": event.get("PhysicalResourceId", ""),
                "type": event.get("ResourceType", ""),
                "status": event.get("ResourceStatus", ""),
                "status_reason": event.get("ResourceStatusReason", ""),
                "properties": event.get("ResourceProperties", ""),
                "timestamp": event.get("Timestamp").isoformat() if event.get("Timestamp") else None,
            })

        return events

    def get_template(self, stack_name: str, template_stage: str = "Original") -> Dict[str, Any]:
        """Get stack template."""
        response = self.client.get_template(
            StackName=stack_name,
            TemplateStage=template_stage
        )

        template_body = response.get("TemplateBody", "")
        if isinstance(template_body, dict):
            template_body = json.dumps(template_body, indent=2)

        return {
            "template": template_body,
            "description": response.get("Description", ""),
            "stage": response.get("Stage", ""),
        }

    def validate_template(self, template_body: Optional[str] = None, template_url: Optional[str] = None) -> Dict[str, Any]:
        """Validate a template."""
        kwargs = {}
        if template_body:
            kwargs["TemplateBody"] = template_body
        if template_url:
            kwargs["TemplateURL"] = template_url

        try:
            response = self.client.validate_template(**kwargs)
            return {
                "valid": True,
                "description": response.get("Description", ""),
                "parameters": response.get("Parameters", []),
                "capabilities": response.get("Capabilities", []),
            }
        except Exception as e:
            return {
                "valid": False,
                "error": str(e),
            }

    def list_exports(self) -> List[Dict[str, Any]]:
        """List all exports."""
        response = self.client.list_exports()
        exports = []

        for export in response.get("Exports", []):
            exports.append({
                "name": export.get("Name", ""),
                "value": export.get("Value", ""),
                "exporting_stack_id": export.get("ExportingStackId", ""),
            })

        return exports

    def list_imports(self, export_name: str) -> List[str]:
        """List stacks that import an export."""
        response = self.client.list_imports(ExportName=export_name)
        return response.get("Imports", [])

    def estimate_template_cost(
        self,
        template_body: Optional[str] = None,
        template_url: Optional[str] = None,
        parameters: Optional[List[Dict[str, str]]] = None
    ) -> Dict[str, Any]:
        """Estimate template cost."""
        kwargs = {}

        if template_body:
            kwargs["TemplateBody"] = template_body
        if template_url:
            kwargs["TemplateURL"] = template_url
        if parameters:
            kwargs["Parameters"] = parameters

        response = self.client.estimate_template_cost(**kwargs)
        return {
            "url": response.get("Url", ""),
        }

    def detect_stack_drift(self, stack_name: str) -> Dict[str, Any]:
        """Detect stack drift."""
        response = self.client.detect_stack_drift(StackName=stack_name)
        return {
            "ok": True,
            "drift_detection_id": response.get("StackDriftDetectionId", ""),
        }

    def describe_stack_drift_detection_status(self, stack_name: str, drift_detection_id: str) -> Dict[str, Any]:
        """Get drift detection status."""
        response = self.client.describe_stack_drift_detection_status(
            StackName=stack_name,
            StackDriftDetectionId=drift_detection_id
        )
        return {
            "detection_status": response.get("DetectionStatus", ""),
            "detection_status_reason": response.get("DetectionStatusReason", ""),
            "stack_drift_status": response.get("StackDriftStatus", ""),
            "drifted_stack_resource_count": response.get("DriftedStackResourceCount", 0),
            "timestamp": response.get("Timestamp").isoformat() if response.get("Timestamp") else None,
        }
