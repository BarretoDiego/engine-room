"""Route 53 Service - Route 53 management operations."""

from datetime import datetime
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class Route53Service(BaseService):
    """Route 53 service wrapper for LocalStack."""

    service_name = "route53"

    def list_hosted_zones(self, max_items: int = 100) -> List[Dict[str, Any]]:
        """List all hosted zones."""
        response = self.client.list_hosted_zones(MaxItems=str(max_items))
        zones = []

        for zone in response.get("HostedZones", []):
            # Extract zone ID from the full ID (includes /hostedzone/)
            zone_id = zone.get("Id", "").split("/")[-1]
            zones.append({
                "id": zone_id,
                "name": zone.get("Name", ""),
                "caller_reference": zone.get("CallerReference", ""),
                "config": zone.get("Config", {}),
                "resource_record_set_count": zone.get("ResourceRecordSetCount", 0),
                "private_zone": zone.get("Config", {}).get("PrivateZone", False),
            })

        return sorted(zones, key=lambda x: x["name"])

    def get_hosted_zone(self, zone_id: str) -> Dict[str, Any]:
        """Get hosted zone details."""
        response = self.client.get_hosted_zone(Id=zone_id)
        zone = response.get("HostedZone", {})

        return {
            "id": zone.get("Id", "").split("/")[-1],
            "name": zone.get("Name", ""),
            "caller_reference": zone.get("CallerReference", ""),
            "config": zone.get("Config", {}),
            "resource_record_set_count": zone.get("ResourceRecordSetCount", 0),
            "delegation_set": response.get("DelegationSet", {}),
            "vpcs": response.get("VPCs", []),
        }

    def create_hosted_zone(
        self,
        name: str,
        caller_reference: Optional[str] = None,
        comment: str = "",
        private_zone: bool = False,
        vpc: Optional[Dict[str, str]] = None
    ) -> Dict[str, Any]:
        """Create a hosted zone."""
        import uuid
        if not caller_reference:
            caller_reference = str(uuid.uuid4())

        kwargs = {
            "Name": name,
            "CallerReference": caller_reference,
            "HostedZoneConfig": {
                "Comment": comment,
                "PrivateZone": private_zone,
            },
        }

        if vpc:
            kwargs["VPC"] = vpc

        response = self.client.create_hosted_zone(**kwargs)
        zone = response.get("HostedZone", {})
        return {
            "ok": True,
            "id": zone.get("Id", "").split("/")[-1],
            "name": zone.get("Name", ""),
        }

    def delete_hosted_zone(self, zone_id: str) -> Dict[str, Any]:
        """Delete a hosted zone."""
        self.client.delete_hosted_zone(Id=zone_id)
        return {"ok": True}

    def update_hosted_zone_comment(self, zone_id: str, comment: str) -> Dict[str, Any]:
        """Update hosted zone comment."""
        self.client.update_hosted_zone_comment(Id=zone_id, Comment=comment)
        return {"ok": True}

    # Resource Record Sets
    def list_resource_record_sets(self, zone_id: str, max_items: int = 100) -> List[Dict[str, Any]]:
        """List record sets in a zone."""
        response = self.client.list_resource_record_sets(
            HostedZoneId=zone_id,
            MaxItems=str(max_items)
        )
        records = []

        for record in response.get("ResourceRecordSets", []):
            records.append({
                "name": record.get("Name", ""),
                "type": record.get("Type", ""),
                "ttl": record.get("TTL"),
                "records": [r.get("Value", "") for r in record.get("ResourceRecords", [])] if record.get("ResourceRecords") else [],
                "alias_target": record.get("AliasTarget"),
                "set_identifier": record.get("SetIdentifier"),
                "weight": record.get("Weight"),
                "region": record.get("Region"),
                "failover": record.get("Failover"),
                "health_check_id": record.get("HealthCheckId"),
                "traffic_policy_instance_id": record.get("TrafficPolicyInstanceId"),
            })

        return records

    def change_resource_record_sets(
        self,
        zone_id: str,
        changes: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        """Create, update, or delete record sets."""
        formatted_changes = []
        for change in changes:
            formatted_changes.append({
                "Action": change.get("action", "CREATE"),
                "ResourceRecordSet": {
                    "Name": change.get("name", ""),
                    "Type": change.get("type", "A"),
                    "TTL": change.get("ttl", 300),
                    "ResourceRecords": [{"Value": v} for v in change.get("records", [])] if change.get("records") else [],
                }
            })

            # Handle alias records
            if change.get("alias_target"):
                formatted_changes[-1]["ResourceRecordSet"]["AliasTarget"] = change["alias_target"]
                del formatted_changes[-1]["ResourceRecordSet"]["TTL"]
                del formatted_changes[-1]["ResourceRecordSet"]["ResourceRecords"]

        response = self.client.change_resource_record_sets(
            HostedZoneId=zone_id,
            ChangeBatch={"Changes": formatted_changes}
        )
        change_info = response.get("ChangeInfo", {})
        return {
            "ok": True,
            "id": change_info.get("Id", "").split("/")[-1],
            "status": change_info.get("Status", ""),
            "submitted_at": change_info.get("SubmittedAt").isoformat() if change_info.get("SubmittedAt") else None,
        }

    def create_record(
        self,
        zone_id: str,
        name: str,
        record_type: str,
        records: List[str],
        ttl: int = 300
    ) -> Dict[str, Any]:
        """Create a record."""
        return self.change_resource_record_sets(zone_id, [{
            "action": "CREATE",
            "name": name,
            "type": record_type,
            "records": records,
            "ttl": ttl,
        }])

    def update_record(
        self,
        zone_id: str,
        name: str,
        record_type: str,
        records: List[str],
        ttl: int = 300
    ) -> Dict[str, Any]:
        """Update a record (UPSERT)."""
        return self.change_resource_record_sets(zone_id, [{
            "action": "UPSERT",
            "name": name,
            "type": record_type,
            "records": records,
            "ttl": ttl,
        }])

    def delete_record(
        self,
        zone_id: str,
        name: str,
        record_type: str,
        records: Optional[List[str]] = None,
        ttl: int = 300
    ) -> Dict[str, Any]:
        """Delete a record."""
        change = {
            "action": "DELETE",
            "name": name,
            "type": record_type,
            "ttl": ttl,
        }
        if records:
            change["records"] = records
        return self.change_resource_record_sets(zone_id, [change])

    # Health Checks
    def list_health_checks(self, max_items: int = 100) -> List[Dict[str, Any]]:
        """List health checks."""
        response = self.client.list_health_checks(MaxItems=str(max_items))
        checks = []

        for check in response.get("HealthChecks", []):
            config = check.get("HealthCheckConfig", {})
            checks.append({
                "id": check.get("Id", ""),
                "caller_reference": check.get("CallerReference", ""),
                "type": config.get("Type", ""),
                "fqdn": config.get("FullyQualifiedDomainName"),
                "ip_address": config.get("IPAddress"),
                "port": config.get("Port"),
                "resource_path": config.get("ResourcePath"),
                "failure_threshold": config.get("FailureThreshold"),
                "request_interval": config.get("RequestInterval"),
                "measure_latency": config.get("MeasureLatency", False),
                "health_threshold": config.get("HealthThreshold"),
                "inverted": config.get("Inverted", False),
                "disabled": config.get("Disabled", False),
            })

        return checks

    def create_health_check(
        self,
        caller_reference: str,
        health_check_type: str,
        ip_address: Optional[str] = None,
        port: Optional[int] = None,
        fqdn: Optional[str] = None,
        resource_path: Optional[str] = None,
        failure_threshold: int = 3,
        request_interval: int = 30,
        measure_latency: bool = False
    ) -> Dict[str, Any]:
        """Create a health check."""
        config = {
            "Type": health_check_type,
            "FailureThreshold": failure_threshold,
            "RequestInterval": request_interval,
            "MeasureLatency": measure_latency,
        }

        if ip_address:
            config["IPAddress"] = ip_address
        if port:
            config["Port"] = port
        if fqdn:
            config["FullyQualifiedDomainName"] = fqdn
        if resource_path:
            config["ResourcePath"] = resource_path

        response = self.client.create_health_check(
            CallerReference=caller_reference,
            HealthCheckConfig=config
        )
        return {
            "ok": True,
            "id": response.get("HealthCheck", {}).get("Id", ""),
        }

    def delete_health_check(self, health_check_id: str) -> Dict[str, Any]:
        """Delete a health check."""
        self.client.delete_health_check(HealthCheckId=health_check_id)
        return {"ok": True}

    def get_health_check_status(self, health_check_id: str) -> Dict[str, Any]:
        """Get health check status."""
        response = self.client.get_health_check_status(HealthCheckId=health_check_id)
        status = response.get("HealthCheckObservations", [])

        observations = []
        for obs in status:
            observations.append({
                "region": obs.get("Region", ""),
                "ip_address": obs.get("IPAddress", ""),
                "status": obs.get("StatusReport", {}).get("Status", ""),
                "checked_time": obs.get("StatusReport", {}).get("CheckedTime").isoformat() if obs.get("StatusReport", {}).get("CheckedTime") else None,
            })

        return {"observations": observations}

    # Tags
    def list_tags_for_resource(self, resource_type: str, resource_id: str) -> List[Dict[str, str]]:
        """List tags for a resource."""
        response = self.client.list_tags_for_resource(
            ResourceType=resource_type,
            ResourceId=resource_id
        )
        return response.get("ResourceTagSet", {}).get("Tags", [])

    def change_tags_for_resource(
        self,
        resource_type: str,
        resource_id: str,
        add_tags: Optional[List[Dict[str, str]]] = None,
        remove_tag_keys: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """Add or remove tags."""
        kwargs = {"ResourceType": resource_type, "ResourceId": resource_id}

        if add_tags:
            kwargs["AddTags"] = add_tags
        if remove_tag_keys:
            kwargs["RemoveTagKeys"] = remove_tag_keys

        self.client.change_tags_for_resource(**kwargs)
        return {"ok": True}

    # Traffic Policies
    def list_traffic_policies(self, max_items: int = 100) -> List[Dict[str, Any]]:
        """List traffic policies."""
        try:
            response = self.client.list_traffic_policies(MaxItems=str(max_items))
            policies = []

            for policy in response.get("TrafficPolicySummaries", []):
                policies.append({
                    "id": policy.get("Id", ""),
                    "name": policy.get("Name", ""),
                    "type": policy.get("Type", ""),
                    "latest_version": policy.get("LatestVersion", 0),
                    "traffic_policy_count": policy.get("TrafficPolicyCount", 0),
                })

            return policies
        except Exception:
            return []

    def list_traffic_policy_instances(self, max_items: int = 100) -> List[Dict[str, Any]]:
        """List traffic policy instances."""
        try:
            response = self.client.list_traffic_policy_instances(MaxItems=str(max_items))
            instances = []

            for instance in response.get("TrafficPolicyInstances", []):
                instances.append({
                    "id": instance.get("Id", ""),
                    "hosted_zone_id": instance.get("HostedZoneId", ""),
                    "name": instance.get("Name", ""),
                    "traffic_policy_id": instance.get("TrafficPolicyId", ""),
                    "traffic_policy_version": instance.get("TrafficPolicyVersion", 0),
                    "state": instance.get("State", ""),
                })

            return instances
        except Exception:
            return []
