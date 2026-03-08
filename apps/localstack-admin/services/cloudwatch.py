"""CloudWatch Logs Service - CloudWatch Logs management operations."""

from datetime import datetime
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class CloudWatchLogsService(BaseService):
    """CloudWatch Logs service wrapper for LocalStack."""

    service_name = "logs"

    def list_log_groups(self, limit: int = 50, prefix: Optional[str] = None) -> List[Dict[str, Any]]:
        """List all log groups."""
        kwargs = {"limit": limit}
        if prefix:
            kwargs["logGroupNamePrefix"] = prefix

        response = self.client.describe_log_groups(**kwargs)
        groups = []

        for group in response.get("logGroups", []):
            groups.append({
                "name": group.get("logGroupName", ""),
                "arn": group.get("arn", ""),
                "created": group.get("creationTime"),
                "retention_days": group.get("retentionInDays"),
                "stored_bytes": group.get("storedBytes", 0),
                "metric_filter_count": group.get("metricFilterCount", 0),
            })

        return sorted(groups, key=lambda x: x["name"])

    def create_log_group(self, name: str, tags: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
        """Create a log group."""
        kwargs = {"logGroupName": name}
        if tags:
            kwargs["tags"] = tags

        self.client.create_log_group(**kwargs)
        return {"ok": True}

    def delete_log_group(self, name: str) -> Dict[str, Any]:
        """Delete a log group."""
        self.client.delete_log_group(logGroupName=name)
        return {"ok": True}

    def set_retention(self, name: str, retention_days: int) -> Dict[str, Any]:
        """Set retention policy."""
        self.client.put_retention_policy(logGroupName=name, retentionInDays=retention_days)
        return {"ok": True}

    def list_log_streams(
        self,
        group_name: str,
        limit: int = 50,
        order_by: str = "LastEventTime",
        descending: bool = True
    ) -> List[Dict[str, Any]]:
        """List log streams in a group."""
        response = self.client.describe_log_streams(
            logGroupName=group_name,
            limit=limit,
            orderBy=order_by,
            descending=descending
        )
        streams = []

        for stream in response.get("logStreams", []):
            streams.append({
                "name": stream.get("logStreamName", ""),
                "arn": stream.get("arn", ""),
                "created": stream.get("creationTime"),
                "first_event": stream.get("firstEventTimestamp"),
                "last_event": stream.get("lastEventTimestamp"),
                "last_ingestion": stream.get("lastIngestionTime"),
                "upload_sequence": stream.get("uploadSequenceToken", ""),
                "stored_bytes": stream.get("storedBytes", 0),
            })

        return streams

    def get_log_events(
        self,
        group_name: str,
        stream_name: str,
        start_time: Optional[int] = None,
        end_time: Optional[int] = None,
        limit: int = 100,
        start_from_head: bool = False
    ) -> List[Dict[str, Any]]:
        """Get log events from a stream."""
        kwargs = {
            "logGroupName": group_name,
            "logStreamName": stream_name,
            "limit": limit,
            "startFromHead": start_from_head,
        }

        if start_time:
            kwargs["startTime"] = start_time
        if end_time:
            kwargs["endTime"] = end_time

        response = self.client.get_log_events(**kwargs)
        events = []

        for event in response.get("events", []):
            events.append({
                "timestamp": event.get("timestamp"),
                "message": event.get("message", ""),
                "ingestion_time": event.get("ingestionTime"),
            })

        return events

    def filter_log_events(
        self,
        group_name: str,
        filter_pattern: Optional[str] = None,
        start_time: Optional[int] = None,
        end_time: Optional[int] = None,
        limit: int = 100,
        stream_names: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """Filter log events across streams."""
        kwargs = {
            "logGroupName": group_name,
            "limit": limit,
        }

        if filter_pattern:
            kwargs["filterPattern"] = filter_pattern
        if start_time:
            kwargs["startTime"] = start_time
        if end_time:
            kwargs["endTime"] = end_time
        if stream_names:
            kwargs["logStreamNames"] = stream_names

        response = self.client.filter_log_events(**kwargs)
        events = []

        for event in response.get("events", []):
            events.append({
                "timestamp": event.get("timestamp"),
                "message": event.get("message", ""),
                "ingestion_time": event.get("ingestionTime"),
                "stream_name": event.get("logStreamName", ""),
            })

        return {
            "events": events,
            "searched_streams": response.get("searchedLogStreams", []),
            "next_token": response.get("nextToken"),
        }

    def put_log_events(
        self,
        group_name: str,
        stream_name: str,
        events: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        """Put log events to a stream."""
        log_events = [
            {
                "timestamp": event["timestamp"],
                "message": event["message"]
            }
            for event in events
        ]

        response = self.client.put_log_events(
            logGroupName=group_name,
            logStreamName=stream_name,
            logEvents=log_events
        )
        return {
            "ok": True,
            "next_sequence_token": response.get("nextSequenceToken", ""),
        }

    def create_log_stream(self, group_name: str, stream_name: str) -> Dict[str, Any]:
        """Create a log stream."""
        self.client.create_log_stream(
            logGroupName=group_name,
            logStreamName=stream_name
        )
        return {"ok": True}

    def delete_log_stream(self, group_name: str, stream_name: str) -> Dict[str, Any]:
        """Delete a log stream."""
        self.client.delete_log_stream(
            logGroupName=group_name,
            logStreamName=stream_name
        )
        return {"ok": True}

    def tag_log_group(self, group_name: str, tags: Dict[str, str]) -> Dict[str, Any]:
        """Tag a log group."""
        self.client.tag_log_group(logGroupName=group_name, tags=tags)
        return {"ok": True}

    def untag_log_group(self, group_name: str, tag_keys: List[str]) -> Dict[str, Any]:
        """Remove tags from a log group."""
        self.client.untag_log_group(logGroupName=group_name, tags=tag_keys)
        return {"ok": True}

    def list_tags(self, group_name: str) -> Dict[str, str]:
        """List tags for a log group."""
        response = self.client.list_tags_log_group(logGroupName=group_name)
        return response.get("tags", {})
