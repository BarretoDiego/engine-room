"""SQS Service - Complete SQS management operations."""

import json
from typing import Any, Dict, List, Optional
from urllib.parse import quote, unquote

from . import BaseService, safe_call


class SQSService(BaseService):
    """SQS service wrapper for LocalStack."""

    service_name = "sqs"

    def list_queues(self) -> List[Dict[str, Any]]:
        """List all SQS queues with attributes."""
        queue_urls = sorted(self.client.list_queues().get("QueueUrls", []))
        queues = []
        for queue_url in queue_urls:
            attrs = self.client.get_queue_attributes(
                QueueUrl=queue_url,
                AttributeNames=[
                    "ApproximateNumberOfMessages",
                    "ApproximateNumberOfMessagesNotVisible",
                    "ApproximateNumberOfMessagesDelayed",
                    "CreatedTimestamp",
                    "LastModifiedTimestamp",
                    "VisibilityTimeout",
                    "MaximumMessageSize",
                    "MessageRetentionPeriod",
                    "QueueArn",
                    "DelaySeconds",
                    "RedrivePolicy",
                ],
            ).get("Attributes", {})

            name = queue_url.rstrip("/").split("/")[-1]
            queues.append({
                "name": name,
                "url": queue_url,
                "arn": attrs.get("QueueArn", ""),
                "messages": int(attrs.get("ApproximateNumberOfMessages", "0")),
                "inflight": int(attrs.get("ApproximateNumberOfMessagesNotVisible", "0")),
                "delayed": int(attrs.get("ApproximateNumberOfMessagesDelayed", "0")),
                "created": attrs.get("CreatedTimestamp"),
                "modified": attrs.get("LastModifiedTimestamp"),
                "visibility_timeout": int(attrs.get("VisibilityTimeout", "30")),
                "max_message_size": int(attrs.get("MaximumMessageSize", "262144")),
                "retention_period": int(attrs.get("MessageRetentionPeriod", "345600")),
                "delay_seconds": int(attrs.get("DelaySeconds", "0")),
                "redrive_policy": attrs.get("RedrivePolicy"),
            })
        return queues

    def create_queue(
        self,
        name: str,
        attributes: Optional[Dict[str, str]] = None,
        tags: Optional[Dict[str, str]] = None
    ) -> Dict[str, Any]:
        """Create a new SQS queue."""
        kwargs = {"QueueName": name}
        if attributes:
            kwargs["Attributes"] = attributes
        if tags:
            kwargs["tags"] = tags

        response = self.client.create_queue(**kwargs)
        return {"ok": True, "url": response.get("QueueUrl", "")}

    def delete_queue(self, queue_url: str) -> Dict[str, Any]:
        """Delete an SQS queue."""
        self.client.delete_queue(QueueUrl=queue_url)
        return {"ok": True}

    def get_queue_url(self, name: str) -> str:
        """Get queue URL by name."""
        response = self.client.get_queue_url(QueueName=name)
        return response.get("QueueUrl", "")

    def get_attributes(self, queue_url: str) -> Dict[str, Any]:
        """Get all queue attributes."""
        response = self.client.get_queue_attributes(
            QueueUrl=queue_url,
            AttributeNames=["All"]
        )
        return response.get("Attributes", {})

    def set_attributes(self, queue_url: str, attributes: Dict[str, str]) -> Dict[str, Any]:
        """Set queue attributes."""
        self.client.set_queue_attributes(QueueUrl=queue_url, Attributes=attributes)
        return {"ok": True}

    def send_message(
        self,
        queue_url: str,
        body: str,
        delay_seconds: int = 0,
        attributes: Optional[Dict[str, Any]] = None,
        message_deduplication_id: Optional[str] = None,
        message_group_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """Send a message to the queue."""
        kwargs = {
            "QueueUrl": queue_url,
            "MessageBody": body,
            "DelaySeconds": delay_seconds,
        }

        if attributes:
            kwargs["MessageAttributes"] = attributes
        if message_deduplication_id:
            kwargs["MessageDeduplicationId"] = message_deduplication_id
        if message_group_id:
            kwargs["MessageGroupId"] = message_group_id

        response = self.client.send_message(**kwargs)
        return {
            "ok": True,
            "message_id": response.get("MessageId", ""),
            "md5": response.get("MD5OfMessageBody", ""),
        }

    def send_message_batch(self, queue_url: str, messages: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Send multiple messages in a batch."""
        entries = []
        for i, msg in enumerate(messages):
            entry = {
                "Id": str(i),
                "MessageBody": msg.get("body", ""),
            }
            if msg.get("delay_seconds"):
                entry["DelaySeconds"] = msg["delay_seconds"]
            if msg.get("attributes"):
                entry["MessageAttributes"] = msg["attributes"]
            entries.append(entry)

        response = self.client.send_message_batch(QueueUrl=queue_url, Entries=entries)
        return {
            "ok": True,
            "successful": response.get("Successful", []),
            "failed": response.get("Failed", []),
        }

    def receive_messages(
        self,
        queue_url: str,
        max_messages: int = 10,
        visibility_timeout: int = 30,
        wait_time: int = 0,
        attribute_names: Optional[List[str]] = None
    ) -> List[Dict[str, Any]]:
        """Receive messages from the queue (without deleting)."""
        kwargs = {
            "QueueUrl": queue_url,
            "MaxNumberOfMessages": min(max_messages, 10),
            "VisibilityTimeout": visibility_timeout,
            "WaitTimeSeconds": wait_time,
            "AttributeNames": attribute_names or ["All"],
            "MessageAttributeNames": ["All"],
        }

        response = self.client.receive_message(**kwargs)
        messages = []

        for msg in response.get("Messages", []):
            # Try to parse body as JSON
            body = msg.get("Body", "")
            try:
                body_json = json.loads(body)
            except (json.JSONDecodeError, TypeError):
                body_json = None

            messages.append({
                "message_id": msg.get("MessageId", ""),
                "receipt_handle": msg.get("ReceiptHandle", ""),
                "body": body,
                "body_json": body_json,
                "md5": msg.get("MD5OfBody", ""),
                "attributes": msg.get("Attributes", {}),
                "message_attributes": msg.get("MessageAttributes", {}),
            })

        return messages

    def delete_message(self, queue_url: str, receipt_handle: str) -> Dict[str, Any]:
        """Delete a message from the queue."""
        self.client.delete_message(QueueUrl=queue_url, ReceiptHandle=receipt_handle)
        return {"ok": True}

    def purge_queue(self, queue_url: str) -> Dict[str, Any]:
        """Purge all messages from the queue."""
        self.client.purge_queue(QueueUrl=queue_url)
        return {"ok": True}

    def change_visibility(self, queue_url: str, receipt_handle: str, timeout: int) -> Dict[str, Any]:
        """Change message visibility timeout."""
        self.client.change_message_visibility(
            QueueUrl=queue_url,
            ReceiptHandle=receipt_handle,
            VisibilityTimeout=timeout
        )
        return {"ok": True}

    def list_queue_tags(self, queue_url: str) -> Dict[str, str]:
        """List queue tags."""
        try:
            response = self.client.list_queue_tags(QueueUrl=queue_url)
            return response.get("Tags", {})
        except Exception:
            return {}

    def tag_queue(self, queue_url: str, tags: Dict[str, str]) -> Dict[str, Any]:
        """Add tags to a queue."""
        self.client.tag_queue(QueueUrl=queue_url, Tags=tags)
        return {"ok": True}

    def untag_queue(self, queue_url: str, tag_keys: List[str]) -> Dict[str, Any]:
        """Remove tags from a queue."""
        self.client.untag_queue(QueueUrl=queue_url, TagKeys=tag_keys)
        return {"ok": True}
