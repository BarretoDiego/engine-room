"""EventBridge Service - EventBridge management operations."""

import json
from datetime import datetime
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class EventBridgeService(BaseService):
    """EventBridge service wrapper for LocalStack."""

    service_name = "events"

    def list_event_buses(self) -> List[Dict[str, Any]]:
        """List all event buses."""
        response = self.client.list_event_buses()
        buses = []

        for bus in response.get("EventBuses", []):
            buses.append({
                "name": bus.get("Name", ""),
                "arn": bus.get("Arn", ""),
                "policy": bus.get("Policy"),
            })

        return sorted(buses, key=lambda x: x["name"])

    def create_event_bus(self, name: str, event_source_name: Optional[str] = None) -> Dict[str, Any]:
        """Create an event bus."""
        kwargs = {"Name": name}
        if event_source_name:
            kwargs["EventSourceName"] = event_source_name

        response = self.client.create_event_bus(**kwargs)
        return {"ok": True, "arn": response.get("EventBusArn", "")}

    def delete_event_bus(self, name: str) -> Dict[str, Any]:
        """Delete an event bus."""
        self.client.delete_event_bus(Name=name)
        return {"ok": True}

    def list_rules(self, event_bus_name: Optional[str] = None) -> List[Dict[str, Any]]:
        """List all rules."""
        kwargs = {}
        if event_bus_name:
            kwargs["EventBusName"] = event_bus_name

        response = self.client.list_rules(**kwargs)
        rules = []

        for rule in response.get("Rules", []):
            rules.append({
                "name": rule.get("Name", ""),
                "arn": rule.get("Arn", ""),
                "state": rule.get("State", "ENABLED"),
                "description": rule.get("Description", ""),
                "schedule_expression": rule.get("ScheduleExpression"),
                "event_pattern": rule.get("EventPattern"),
                "event_bus_name": rule.get("EventBusName", "default"),
                "managed_by": rule.get("ManagedBy"),
            })

        return sorted(rules, key=lambda x: x["name"])

    def get_rule(self, name: str, event_bus_name: Optional[str] = None) -> Dict[str, Any]:
        """Get rule details."""
        kwargs = {"Name": name}
        if event_bus_name:
            kwargs["EventBusName"] = event_bus_name

        response = self.client.describe_rule(**kwargs)
        return {
            "name": response.get("Name", ""),
            "arn": response.get("Arn", ""),
            "state": response.get("State", "ENABLED"),
            "description": response.get("Description", ""),
            "schedule_expression": response.get("ScheduleExpression"),
            "event_pattern": response.get("EventPattern"),
            "event_bus_name": response.get("EventBusName", "default"),
            "managed_by": response.get("ManagedBy"),
            "role_arn": response.get("RoleArn"),
            "created_by": response.get("CreatedBy"),
        }

    def put_rule(
        self,
        name: str,
        schedule_expression: Optional[str] = None,
        event_pattern: Optional[str] = None,
        state: str = "ENABLED",
        description: str = "",
        event_bus_name: Optional[str] = None,
        role_arn: Optional[str] = None
    ) -> Dict[str, Any]:
        """Create or update a rule."""
        kwargs = {
            "Name": name,
            "State": state,
            "Description": description,
        }

        if schedule_expression:
            kwargs["ScheduleExpression"] = schedule_expression
        if event_pattern:
            kwargs["EventPattern"] = event_pattern
        if event_bus_name:
            kwargs["EventBusName"] = event_bus_name
        if role_arn:
            kwargs["RoleArn"] = role_arn

        response = self.client.put_rule(**kwargs)
        return {
            "ok": True,
            "arn": response.get("RuleArn", ""),
        }

    def delete_rule(self, name: str, event_bus_name: Optional[str] = None) -> Dict[str, Any]:
        """Delete a rule."""
        kwargs = {"Name": name}
        if event_bus_name:
            kwargs["EventBusName"] = event_bus_name

        self.client.delete_rule(**kwargs)
        return {"ok": True}

    def enable_rule(self, name: str, event_bus_name: Optional[str] = None) -> Dict[str, Any]:
        """Enable a rule."""
        kwargs = {"Name": name}
        if event_bus_name:
            kwargs["EventBusName"] = event_bus_name

        self.client.enable_rule(**kwargs)
        return {"ok": True}

    def disable_rule(self, name: str, event_bus_name: Optional[str] = None) -> Dict[str, Any]:
        """Disable a rule."""
        kwargs = {"Name": name}
        if event_bus_name:
            kwargs["EventBusName"] = event_bus_name

        self.client.disable_rule(**kwargs)
        return {"ok": True}

    def list_targets_by_rule(self, rule: str, event_bus_name: Optional[str] = None) -> List[Dict[str, Any]]:
        """List targets for a rule."""
        kwargs = {"Rule": rule}
        if event_bus_name:
            kwargs["EventBusName"] = event_bus_name

        response = self.client.list_targets_by_rule(**kwargs)
        targets = []

        for target in response.get("Targets", []):
            targets.append({
                "id": target.get("Id", ""),
                "arn": target.get("Arn", ""),
                "role_arn": target.get("RoleArn"),
                "input": target.get("Input"),
                "input_path": target.get("InputPath"),
                "input_transformer": target.get("InputTransformer"),
                "sqs_parameters": target.get("SqsParameters"),
                "ecs_parameters": target.get("EcsParameters"),
            })

        return targets

    def put_targets(
        self,
        rule: str,
        targets: List[Dict[str, Any]],
        event_bus_name: Optional[str] = None
    ) -> Dict[str, Any]:
        """Add targets to a rule."""
        kwargs = {"Rule": rule, "Targets": targets}
        if event_bus_name:
            kwargs["EventBusName"] = event_bus_name

        response = self.client.put_targets(**kwargs)
        return {
            "ok": True,
            "failed_entries": response.get("FailedEntries", []),
            "failed_entry_count": response.get("FailedEntryCount", 0),
        }

    def remove_targets(
        self,
        rule: str,
        ids: List[str],
        event_bus_name: Optional[str] = None
    ) -> Dict[str, Any]:
        """Remove targets from a rule."""
        kwargs = {"Rule": rule, "Ids": ids}
        if event_bus_name:
            kwargs["EventBusName"] = event_bus_name

        response = self.client.remove_targets(**kwargs)
        return {
            "ok": True,
            "failed_entries": response.get("FailedEntries", []),
            "failed_entry_count": response.get("FailedEntryCount", 0),
        }

    def put_events(self, events: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Send custom events."""
        entries = []
        for event in events:
            entry = {
                "Source": event.get("source", ""),
                "DetailType": event.get("detail_type", ""),
                "Detail": json.dumps(event.get("detail", {})),
            }
            if event.get("event_bus_name"):
                entry["EventBusName"] = event["event_bus_name"]
            if event.get("resources"):
                entry["Resources"] = event["resources"]
            entries.append(entry)

        response = self.client.put_events(Entries=entries)
        return {
            "ok": True,
            "entries": response.get("Entries", []),
            "failed_entry_count": response.get("FailedEntryCount", 0),
        }

    def test_event_pattern(self, event_pattern: str, event: Dict[str, Any]) -> bool:
        """Test if an event matches a pattern."""
        response = self.client.test_event_pattern(
            EventPattern=event_pattern,
            Event=json.dumps(event)
        )
        return response.get("Result", False)

    def list_archives(self) -> List[Dict[str, Any]]:
        """List event archives."""
        try:
            response = self.client.list_archives()
            return response.get("Archives", [])
        except Exception:
            return []

    def list_replays(self) -> List[Dict[str, Any]]:
        """List event replays."""
        try:
            response = self.client.list_replays()
            return response.get("Replays", [])
        except Exception:
            return []
