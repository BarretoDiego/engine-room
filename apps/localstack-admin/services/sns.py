"""SNS Service - Complete SNS management operations."""

import json
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class SNSService(BaseService):
    """SNS service wrapper for LocalStack."""

    service_name = "sns"

    def list_topics(self) -> List[Dict[str, Any]]:
        """List all SNS topics."""
        topics = self.client.list_topics().get("Topics", [])
        return sorted(
            [
                {
                    "arn": topic["TopicArn"],
                    "name": topic["TopicArn"].split(":")[-1],
                }
                for topic in topics
            ],
            key=lambda x: x["name"],
        )

    def create_topic(
        self,
        name: str,
        attributes: Optional[Dict[str, str]] = None,
        tags: Optional[List[Dict[str, str]]] = None
    ) -> Dict[str, Any]:
        """Create a new SNS topic."""
        kwargs = {"Name": name}
        if attributes:
            kwargs["Attributes"] = attributes
        if tags:
            kwargs["Tags"] = tags

        response = self.client.create_topic(**kwargs)
        return {"ok": True, "arn": response.get("TopicArn", "")}

    def delete_topic(self, topic_arn: str) -> Dict[str, Any]:
        """Delete an SNS topic."""
        self.client.delete_topic(TopicArn=topic_arn)
        return {"ok": True}

    def get_topic_attributes(self, topic_arn: str) -> Dict[str, Any]:
        """Get topic attributes."""
        response = self.client.get_topic_attributes(TopicArn=topic_arn)
        return response.get("Attributes", {})

    def set_topic_attributes(self, topic_arn: str, attribute_name: str, attribute_value: str) -> Dict[str, Any]:
        """Set topic attribute."""
        self.client.set_topic_attributes(
            TopicArn=topic_arn,
            AttributeName=attribute_name,
            AttributeValue=attribute_value
        )
        return {"ok": True}

    def list_subscriptions(self, topic_arn: Optional[str] = None) -> List[Dict[str, Any]]:
        """List subscriptions, optionally filtered by topic."""
        if topic_arn:
            response = self.client.list_subscriptions_by_topic(TopicArn=topic_arn)
        else:
            response = self.client.list_subscriptions()

        subscriptions = []
        for sub in response.get("Subscriptions", []):
            subscriptions.append({
                "arn": sub.get("SubscriptionArn", ""),
                "topic_arn": sub.get("TopicArn", ""),
                "protocol": sub.get("Protocol", ""),
                "endpoint": sub.get("Endpoint", ""),
                "owner": sub.get("Owner", ""),
            })

        return subscriptions

    def subscribe(
        self,
        topic_arn: str,
        protocol: str,
        endpoint: str,
        attributes: Optional[Dict[str, str]] = None,
        return_subscription_arn: bool = True
    ) -> Dict[str, Any]:
        """Create a subscription to a topic."""
        kwargs = {
            "TopicArn": topic_arn,
            "Protocol": protocol,
            "Endpoint": endpoint,
            "ReturnSubscriptionArn": return_subscription_arn,
        }
        if attributes:
            kwargs["Attributes"] = attributes

        response = self.client.subscribe(**kwargs)
        return {"ok": True, "subscription_arn": response.get("SubscriptionArn", "")}

    def unsubscribe(self, subscription_arn: str) -> Dict[str, Any]:
        """Delete a subscription."""
        self.client.unsubscribe(SubscriptionArn=subscription_arn)
        return {"ok": True}

    def get_subscription_attributes(self, subscription_arn: str) -> Dict[str, Any]:
        """Get subscription attributes."""
        response = self.client.get_subscription_attributes(SubscriptionArn=subscription_arn)
        return response.get("Attributes", {})

    def set_subscription_attributes(
        self,
        subscription_arn: str,
        attribute_name: str,
        attribute_value: str
    ) -> Dict[str, Any]:
        """Set subscription attribute."""
        self.client.set_subscription_attributes(
            SubscriptionArn=subscription_arn,
            AttributeName=attribute_name,
            AttributeValue=attribute_value
        )
        return {"ok": True}

    def publish(
        self,
        topic_arn: str,
        message: str,
        subject: Optional[str] = None,
        message_attributes: Optional[Dict[str, Any]] = None,
        message_structure: Optional[str] = None
    ) -> Dict[str, Any]:
        """Publish a message to a topic."""
        kwargs = {
            "TopicArn": topic_arn,
            "Message": message,
        }
        if subject:
            kwargs["Subject"] = subject
        if message_attributes:
            kwargs["MessageAttributes"] = message_attributes
        if message_structure:
            kwargs["MessageStructure"] = message_structure

        response = self.client.publish(**kwargs)
        return {
            "ok": True,
            "message_id": response.get("MessageId", ""),
        }

    def publish_batch(
        self,
        topic_arn: str,
        messages: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        """Publish multiple messages to a topic."""
        entries = []
        for i, msg in enumerate(messages):
            entry = {
                "Id": str(i),
                "Message": msg.get("message", ""),
            }
            if msg.get("subject"):
                entry["Subject"] = msg["subject"]
            if msg.get("attributes"):
                entry["MessageAttributes"] = msg["attributes"]
            entries.append(entry)

        response = self.client.publish_batch(TopicArn=topic_arn, PublishBatchRequestEntries=entries)
        return {
            "ok": True,
            "successful": response.get("Successful", []),
            "failed": response.get("Failed", []),
        }

    def list_tags_for_resource(self, resource_arn: str) -> List[Dict[str, str]]:
        """List tags for a topic."""
        try:
            response = self.client.list_tags_for_resource(ResourceArn=resource_arn)
            return response.get("Tags", [])
        except Exception:
            return []

    def tag_resource(self, resource_arn: str, tags: List[Dict[str, str]]) -> Dict[str, Any]:
        """Add tags to a topic."""
        self.client.tag_resource(ResourceArn=resource_arn, Tags=tags)
        return {"ok": True}

    def untag_resource(self, resource_arn: str, tag_keys: List[str]) -> Dict[str, Any]:
        """Remove tags from a topic."""
        self.client.untag_resource(ResourceArn=resource_arn, TagKeys=tag_keys)
        return {"ok": True}
