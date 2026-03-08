"""ECS Service - ECS management operations."""

from datetime import datetime
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class ECSService(BaseService):
    """ECS service wrapper for LocalStack."""

    service_name = "ecs"

    def list_clusters(self) -> List[Dict[str, Any]]:
        """List all ECS clusters."""
        response = self.client.list_clusters()
        cluster_arns = response.get("clusterArns", [])

        clusters = []
        for arn in cluster_arns:
            name = arn.split("/")[-1]
            clusters.append({
                "name": name,
                "arn": arn,
            })

        return sorted(clusters, key=lambda x: x["name"])

    def describe_clusters(self, clusters: Optional[List[str]] = None) -> List[Dict[str, Any]]:
        """Get cluster details."""
        kwargs = {}
        if clusters:
            kwargs["clusters"] = clusters

        response = self.client.describe_clusters(**kwargs)
        result = []

        for cluster in response.get("clusters", []):
            result.append({
                "name": cluster.get("clusterName", ""),
                "arn": cluster.get("clusterArn", ""),
                "status": cluster.get("status", ""),
                "registered_container_instances": cluster.get("registeredContainerInstancesCount", 0),
                "running_tasks": cluster.get("runningTasksCount", 0),
                "pending_tasks": cluster.get("pendingTasksCount", 0),
                "active_services": cluster.get("activeServicesCount", 0),
                "statistics": cluster.get("statistics", []),
                "settings": cluster.get("settings", []),
            })

        return result

    def create_cluster(self, name: str, settings: Optional[List[Dict[str, str]]] = None) -> Dict[str, Any]:
        """Create a cluster."""
        kwargs = {"clusterName": name}
        if settings:
            kwargs["settings"] = settings

        response = self.client.create_cluster(**kwargs)
        cluster = response.get("cluster", {})
        return {
            "ok": True,
            "name": cluster.get("clusterName", ""),
            "arn": cluster.get("clusterArn", ""),
        }

    def delete_cluster(self, cluster: str) -> Dict[str, Any]:
        """Delete a cluster."""
        response = self.client.delete_cluster(cluster=cluster)
        return {"ok": True}

    # Task Definitions
    def list_task_definitions(
        self,
        family_prefix: Optional[str] = None,
        status: str = "ACTIVE"
    ) -> List[Dict[str, Any]]:
        """List task definitions."""
        kwargs = {"status": status}
        if family_prefix:
            kwargs["familyPrefix"] = family_prefix

        response = self.client.list_task_definitions(**kwargs)
        definitions = []

        for arn in response.get("taskDefinitionArns", []):
            # Parse ARN: arn:aws:ecs:region:account:task-definition/family:revision
            parts = arn.split("/")[-1].split(":")
            family = parts[0] if parts else ""
            revision = parts[1] if len(parts) > 1 else ""
            definitions.append({
                "family": family,
                "revision": int(revision) if revision.isdigit() else 0,
                "arn": arn,
                "status": status,
            })

        return definitions

    def describe_task_definition(self, task_definition: str) -> Dict[str, Any]:
        """Get task definition details."""
        response = self.client.describe_task_definition(taskDefinition=task_definition)
        td = response.get("taskDefinition", {})

        containers = []
        for container in td.get("containerDefinitions", []):
            containers.append({
                "name": container.get("name", ""),
                "image": container.get("image", ""),
                "cpu": container.get("cpu", 0),
                "memory": container.get("memory", 0),
                "memory_reservation": container.get("memoryReservation", 0),
                "essential": container.get("essential", True),
                "port_mappings": container.get("portMappings", []),
                "environment": container.get("environment", []),
                "secrets": container.get("secrets", []),
                "command": container.get("command", []),
                "entry_point": container.get("entryPoint", []),
            })

        return {
            "family": td.get("family", ""),
            "revision": td.get("revision", 0),
            "arn": td.get("taskDefinitionArn", ""),
            "status": td.get("status", ""),
            "task_role_arn": td.get("taskRoleArn", ""),
            "execution_role_arn": td.get("executionRoleArn", ""),
            "network_mode": td.get("networkMode", ""),
            "requires_compatibilities": td.get("requiresCompatibilities", []),
            "cpu": td.get("cpu", ""),
            "memory": td.get("memory", ""),
            "container_definitions": containers,
            "volumes": td.get("volumes", []),
            "registered_at": td.get("registeredAt").isoformat() if td.get("registeredAt") else None,
            "registered_by": td.get("registeredBy", ""),
        }

    def register_task_definition(
        self,
        family: str,
        container_definitions: List[Dict[str, Any]],
        task_role_arn: Optional[str] = None,
        execution_role_arn: Optional[str] = None,
        network_mode: str = "bridge",
        cpu: str = "256",
        memory: str = "512",
        requires_compatibilities: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """Create a new task definition revision."""
        kwargs = {
            "family": family,
            "containerDefinitions": container_definitions,
            "networkMode": network_mode,
            "cpu": cpu,
            "memory": memory,
        }

        if task_role_arn:
            kwargs["taskRoleArn"] = task_role_arn
        if execution_role_arn:
            kwargs["executionRoleArn"] = execution_role_arn
        if requires_compatibilities:
            kwargs["requiresCompatibilities"] = requires_compatibilities

        response = self.client.register_task_definition(**kwargs)
        td = response.get("taskDefinition", {})
        return {
            "ok": True,
            "family": td.get("family", ""),
            "revision": td.get("revision", 0),
            "arn": td.get("taskDefinitionArn", ""),
        }

    def deregister_task_definition(self, task_definition: str) -> Dict[str, Any]:
        """Deregister a task definition."""
        self.client.deregister_task_definition(taskDefinition=task_definition)
        return {"ok": True}

    # Tasks
    def list_tasks(
        self,
        cluster: Optional[str] = None,
        family: Optional[str] = None,
        service_name: Optional[str] = None,
        desired_status: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """List tasks."""
        kwargs = {}
        if cluster:
            kwargs["cluster"] = cluster
        if family:
            kwargs["family"] = family
        if service_name:
            kwargs["serviceName"] = service_name
        if desired_status:
            kwargs["desiredStatus"] = desired_status

        response = self.client.list_tasks(**kwargs)
        return response.get("taskArns", [])

    def describe_tasks(self, cluster: str, tasks: List[str]) -> List[Dict[str, Any]]:
        """Get task details."""
        response = self.client.describe_tasks(cluster=cluster, tasks=tasks)
        result = []

        for task in response.get("tasks", []):
            result.append({
                "task_arn": task.get("taskArn", ""),
                "cluster_arn": task.get("clusterArn", ""),
                "task_definition_arn": task.get("taskDefinitionArn", ""),
                "last_status": task.get("lastStatus", ""),
                "desired_status": task.get("desiredStatus", ""),
                "health_status": task.get("healthStatus", ""),
                "cpu": task.get("cpu", ""),
                "memory": task.get("memory", ""),
                "containers": task.get("containers", []),
                "started_at": task.get("startedAt").isoformat() if task.get("startedAt") else None,
                "stopped_at": task.get("stoppedAt").isoformat() if task.get("stoppedAt") else None,
                "stopped_reason": task.get("stoppedReason", ""),
                "group": task.get("group", ""),
            })

        return result

    def run_task(
        self,
        cluster: str,
        task_definition: str,
        count: int = 1,
        launch_type: str = "EC2",
        overrides: Optional[Dict[str, Any]] = None,
        network_configuration: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Run a task."""
        kwargs = {
            "cluster": cluster,
            "taskDefinition": task_definition,
            "count": count,
            "launchType": launch_type,
        }

        if overrides:
            kwargs["overrides"] = overrides
        if network_configuration:
            kwargs["networkConfiguration"] = network_configuration

        response = self.client.run_task(**kwargs)
        tasks = []

        for task in response.get("tasks", []):
            tasks.append({
                "task_arn": task.get("taskArn", ""),
                "task_definition_arn": task.get("taskDefinitionArn", ""),
                "last_status": task.get("lastStatus", ""),
            })

        return {"ok": True, "tasks": tasks}

    def stop_task(self, cluster: str, task: str, reason: str = "") -> Dict[str, Any]:
        """Stop a task."""
        kwargs = {"cluster": cluster, "task": task}
        if reason:
            kwargs["reason"] = reason

        self.client.stop_task(**kwargs)
        return {"ok": True}

    # Services
    def list_services(self, cluster: str) -> List[str]:
        """List services in a cluster."""
        response = self.client.list_services(cluster=cluster)
        return response.get("serviceArns", [])

    def describe_services(self, cluster: str, services: List[str]) -> List[Dict[str, Any]]:
        """Get service details."""
        response = self.client.describe_services(cluster=cluster, services=services)
        result = []

        for service in response.get("services", []):
            result.append({
                "name": service.get("serviceName", ""),
                "arn": service.get("serviceArn", ""),
                "cluster_arn": service.get("clusterArn", ""),
                "status": service.get("status", ""),
                "desired_count": service.get("desiredCount", 0),
                "running_count": service.get("runningCount", 0),
                "pending_count": service.get("pendingCount", 0),
                "task_definition": service.get("taskDefinition", ""),
                "launch_type": service.get("launchType", ""),
                "load_balancers": service.get("loadBalancers", []),
                "network_configuration": service.get("networkConfiguration", {}),
                "deployment_configuration": service.get("deploymentConfiguration", {}),
                "deployments": service.get("deployments", []),
                "events": service.get("events", [])[:10],  # Last 10 events
                "created_at": service.get("createdAt").isoformat() if service.get("createdAt") else None,
            })

        return result

    def create_service(
        self,
        cluster: str,
        service_name: str,
        task_definition: str,
        desired_count: int = 1,
        launch_type: str = "EC2",
        load_balancers: Optional[List[Dict[str, Any]]] = None,
        network_configuration: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Create a service."""
        kwargs = {
            "cluster": cluster,
            "serviceName": service_name,
            "taskDefinition": task_definition,
            "desiredCount": desired_count,
            "launchType": launch_type,
        }

        if load_balancers:
            kwargs["loadBalancers"] = load_balancers
        if network_configuration:
            kwargs["networkConfiguration"] = network_configuration

        response = self.client.create_service(**kwargs)
        service = response.get("service", {})
        return {
            "ok": True,
            "name": service.get("serviceName", ""),
            "arn": service.get("serviceArn", ""),
        }

    def update_service(
        self,
        cluster: str,
        service: str,
        desired_count: Optional[int] = None,
        task_definition: Optional[str] = None,
        force_new_deployment: bool = False
    ) -> Dict[str, Any]:
        """Update a service."""
        kwargs = {"cluster": cluster, "service": service}

        if desired_count is not None:
            kwargs["desiredCount"] = desired_count
        if task_definition:
            kwargs["taskDefinition"] = task_definition
        if force_new_deployment:
            kwargs["forceNewDeployment"] = force_new_deployment

        response = self.client.update_service(**kwargs)
        return {"ok": True}

    def delete_service(self, cluster: str, service: str, force: bool = False) -> Dict[str, Any]:
        """Delete a service."""
        kwargs = {"cluster": cluster, "service": service, "force": force}
        self.client.delete_service(**kwargs)
        return {"ok": True}
