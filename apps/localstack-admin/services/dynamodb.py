"""DynamoDB Service - Complete DynamoDB management operations."""

import base64
import json
from typing import Any, Dict, List, Optional

from . import BaseService, safe_call


class DynamoDBService(BaseService):
    """DynamoDB service wrapper for LocalStack."""

    service_name = "dynamodb"

    def list_tables(self) -> List[str]:
        """List all DynamoDB tables."""
        response = self.client.list_tables()
        return sorted(response.get("TableNames", []))

    def describe_table(self, table_name: str) -> Dict[str, Any]:
        """Get detailed table information."""
        description = self.client.describe_table(TableName=table_name)["Table"]

        # Parse key schema with attribute types
        keys = []
        for key in description.get("KeySchema", []):
            attr_name = key["AttributeName"]
            attr_def = next(
                (d for d in description.get("AttributeDefinitions", []) if d["AttributeName"] == attr_name),
                None
            )
            keys.append({
                "name": attr_name,
                "type": attr_def.get("AttributeType", "?") if attr_def else "?",
                "kind": key["KeyType"],
            })

        # Parse GSIs
        gsis = []
        for gsi in description.get("GlobalSecondaryIndexes", []):
            gsi_keys = []
            for key in gsi.get("KeySchema", []):
                attr_name = key["AttributeName"]
                attr_def = next(
                    (d for d in description.get("AttributeDefinitions", []) if d["AttributeName"] == attr_name),
                    None
                )
                gsi_keys.append({
                    "name": attr_name,
                    "type": attr_def.get("AttributeType", "?") if attr_def else "?",
                    "kind": key["KeyType"],
                })
            gsis.append({
                "name": gsi.get("IndexName", ""),
                "keys": gsi_keys,
                "projection": gsi.get("Projection", {}).get("ProjectionType", "ALL"),
                "item_count": gsi.get("ItemCount", 0),
            })

        # Parse LSIs
        lsis = []
        for lsi in description.get("LocalSecondaryIndexes", []):
            lsi_keys = []
            for key in lsi.get("KeySchema", []):
                attr_name = key["AttributeName"]
                attr_def = next(
                    (d for d in description.get("AttributeDefinitions", []) if d["AttributeName"] == attr_name),
                    None
                )
                lsi_keys.append({
                    "name": attr_name,
                    "type": attr_def.get("AttributeType", "?") if attr_def else "?",
                    "kind": key["KeyType"],
                })
            lsis.append({
                "name": lsi.get("IndexName", ""),
                "keys": lsi_keys,
                "projection": lsi.get("Projection", {}).get("ProjectionType", "ALL"),
                "item_count": lsi.get("ItemCount", 0),
            })

        return {
            "name": table_name,
            "arn": description.get("TableArn", ""),
            "status": description.get("TableStatus"),
            "created": description.get("CreationDateTime").isoformat() if description.get("CreationDateTime") else None,
            "item_count": description.get("ItemCount", 0),
            "size_bytes": description.get("TableSizeBytes", 0),
            "keys": keys,
            "gsi": gsis,
            "lsi": lsis,
            "billing_mode": description.get("BillingModeSummary", {}).get("BillingMode", "PROVISIONED"),
            "stream_specification": description.get("StreamSpecification", {}),
            "sse_description": description.get("SSEDescription", {}),
            "ttl": self._get_ttl(table_name),
        }

    def _get_ttl(self, table_name: str) -> Optional[Dict[str, Any]]:
        """Get TTL specification."""
        try:
            response = self.client.describe_time_to_live(TableName=table_name)
            return response.get("TimeToLiveDescription", {})
        except Exception:
            return None

    def create_table(
        self,
        name: str,
        partition_key: str = "id",
        partition_type: str = "S",
        sort_key: Optional[str] = None,
        sort_key_type: Optional[str] = None,
        billing_mode: str = "PAY_PER_REQUEST",
        gsi: Optional[List[Dict]] = None
    ) -> Dict[str, Any]:
        """Create a new DynamoDB table."""
        key_schema = [{"AttributeName": partition_key, "KeyType": "HASH"}]
        attr_defs = [{"AttributeName": partition_key, "AttributeType": partition_type}]

        if sort_key and sort_key_type:
            key_schema.append({"AttributeName": sort_key, "KeyType": "RANGE"})
            attr_defs.append({"AttributeName": sort_key, "AttributeType": sort_key_type})

        kwargs = {
            "TableName": name,
            "KeySchema": key_schema,
            "AttributeDefinitions": attr_defs,
            "BillingMode": billing_mode,
        }

        if billing_mode == "PROVISIONED":
            kwargs["ProvisionedThroughput"] = {
                "ReadCapacityUnits": 5,
                "WriteCapacityUnits": 5,
            }

        if gsi:
            kwargs["GlobalSecondaryIndexes"] = gsi

        self.client.create_table(**kwargs)
        return {"ok": True}

    def delete_table(self, name: str) -> Dict[str, Any]:
        """Delete a DynamoDB table."""
        self.client.delete_table(TableName=name)
        return {"ok": True}

    def scan(
        self,
        table_name: str,
        limit: int = 50,
        exclusive_start_key: Optional[Dict] = None,
        filter_expression: Optional[str] = None,
        projection_expression: Optional[str] = None
    ) -> Dict[str, Any]:
        """Scan items from a table."""
        kwargs = {"TableName": table_name, "Limit": limit}

        if exclusive_start_key:
            kwargs["ExclusiveStartKey"] = exclusive_start_key
        if filter_expression:
            kwargs["FilterExpression"] = filter_expression
        if projection_expression:
            kwargs["ProjectionExpression"] = projection_expression

        response = self.client.scan(**kwargs)
        items = [self._deserialize_item(item) for item in response.get("Items", [])]

        return {
            "items": items,
            "count": response.get("Count", 0),
            "scanned_count": response.get("ScannedCount", 0),
            "last_evaluated_key": response.get("LastEvaluatedKey"),
        }

    def query(
        self,
        table_name: str,
        key_condition: str,
        expression_values: Dict[str, Any],
        limit: int = 50,
        exclusive_start_key: Optional[Dict] = None,
        filter_expression: Optional[str] = None,
        index_name: Optional[str] = None,
        scan_forward: bool = True
    ) -> Dict[str, Any]:
        """Query items from a table."""
        kwargs = {
            "TableName": table_name,
            "KeyConditionExpression": key_condition,
            "ExpressionAttributeValues": self._serialize_item(expression_values),
            "Limit": limit,
            "ScanIndexForward": scan_forward,
        }

        if exclusive_start_key:
            kwargs["ExclusiveStartKey"] = exclusive_start_key
        if filter_expression:
            kwargs["FilterExpression"] = filter_expression
        if index_name:
            kwargs["IndexName"] = index_name

        response = self.client.query(**kwargs)
        items = [self._deserialize_item(item) for item in response.get("Items", [])]

        return {
            "items": items,
            "count": response.get("Count", 0),
            "scanned_count": response.get("ScannedCount", 0),
            "last_evaluated_key": response.get("LastEvaluatedKey"),
        }

    def get_item(
        self,
        table_name: str,
        key: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        """Get a single item by key."""
        response = self.client.get_item(
            TableName=table_name,
            Key=self._serialize_item(key)
        )
        if "Item" in response:
            return self._deserialize_item(response["Item"])
        return None

    def put_item(
        self,
        table_name: str,
        item: Dict[str, Any],
        condition_expression: Optional[str] = None
    ) -> Dict[str, Any]:
        """Put an item into the table."""
        kwargs = {
            "TableName": table_name,
            "Item": self._serialize_item(item),
        }
        if condition_expression:
            kwargs["ConditionExpression"] = condition_expression

        self.client.put_item(**kwargs)
        return {"ok": True}

    def update_item(
        self,
        table_name: str,
        key: Dict[str, Any],
        update_expression: str,
        expression_values: Optional[Dict[str, Any]] = None,
        expression_names: Optional[Dict[str, str]] = None,
        condition_expression: Optional[str] = None
    ) -> Dict[str, Any]:
        """Update an item in the table."""
        kwargs = {
            "TableName": table_name,
            "Key": self._serialize_item(key),
            "UpdateExpression": update_expression,
        }

        if expression_values:
            kwargs["ExpressionAttributeValues"] = self._serialize_item(expression_values)
        if expression_names:
            kwargs["ExpressionAttributeNames"] = expression_names
        if condition_expression:
            kwargs["ConditionExpression"] = condition_expression

        self.client.update_item(**kwargs)
        return {"ok": True}

    def delete_item(
        self,
        table_name: str,
        key: Dict[str, Any],
        condition_expression: Optional[str] = None
    ) -> Dict[str, Any]:
        """Delete an item from the table."""
        kwargs = {
            "TableName": table_name,
            "Key": self._serialize_item(key),
        }
        if condition_expression:
            kwargs["ConditionExpression"] = condition_expression

        self.client.delete_item(**kwargs)
        return {"ok": True}

    def batch_write(
        self,
        table_name: str,
        items: List[Dict[str, Any]],
        delete_keys: Optional[List[Dict[str, Any]]] = None
    ) -> Dict[str, Any]:
        """Batch write or delete items."""
        request_items = {table_name: []}

        for item in items:
            request_items[table_name].append({
                "PutRequest": {"Item": self._serialize_item(item)}
            })

        for key in (delete_keys or []):
            request_items[table_name].append({
                "DeleteRequest": {"Key": self._serialize_item(key)}
            })

        response = self.client.batch_write_item(RequestItems=request_items)
        return {
            "ok": True,
            "unprocessed": response.get("UnprocessedItems", {}),
        }

    def create_gsi(
        self,
        table_name: str,
        index_name: str,
        partition_key: str,
        partition_type: str,
        sort_key: Optional[str] = None,
        sort_key_type: Optional[str] = None,
        projection_type: str = "ALL"
    ) -> Dict[str, Any]:
        """Add a Global Secondary Index to a table."""
        key_schema = [{"AttributeName": partition_key, "KeyType": "HASH"}]
        attr_defs = [{"AttributeName": partition_key, "AttributeType": partition_type}]

        if sort_key and sort_key_type:
            key_schema.append({"AttributeName": sort_key, "KeyType": "RANGE"})
            attr_defs.append({"AttributeName": sort_key, "AttributeType": sort_key_type})

        # Get existing attribute definitions
        table_desc = self.client.describe_table(TableName=table_name)["Table"]
        existing_attrs = [a["AttributeName"] for a in table_desc.get("AttributeDefinitions", [])]

        # Only add new attributes
        new_attr_defs = [a for a in attr_defs if a["AttributeName"] not in existing_attrs]
        all_attr_defs = table_desc.get("AttributeDefinitions", []) + new_attr_defs

        self.client.update_table(
            TableName=table_name,
            AttributeDefinitions=all_attr_defs,
            GlobalSecondaryIndexUpdates=[{
                "Create": {
                    "IndexName": index_name,
                    "KeySchema": key_schema,
                    "Projection": {"ProjectionType": projection_type},
                    "ProvisionedThroughput": {
                        "ReadCapacityUnits": 5,
                        "WriteCapacityUnits": 5,
                    }
                }
            }]
        )
        return {"ok": True}

    def update_ttl(
        self,
        table_name: str,
        attribute_name: Optional[str] = None,
        enabled: bool = False
    ) -> Dict[str, Any]:
        """Update TTL configuration."""
        self.client.update_time_to_live(
            TableName=table_name,
            TimeToLiveSpecification={
                "AttributeName": attribute_name or "ttl",
                "Enabled": enabled,
            }
        )
        return {"ok": True}

    def _serialize_item(self, item: Dict[str, Any]) -> Dict[str, Dict]:
        """Convert a Python dict to DynamoDB format."""
        result = {}
        for key, value in item.items():
            result[key] = self._serialize_value(value)
        return result

    def _serialize_value(self, value: Any) -> Dict[str, Any]:
        """Serialize a Python value to DynamoDB format."""
        if value is None:
            return {"NULL": True}
        if isinstance(value, bool):
            return {"BOOL": value}
        if isinstance(value, int):
            return {"N": str(value)}
        if isinstance(value, float):
            return {"N": str(value)}
        if isinstance(value, str):
            return {"S": value}
        if isinstance(value, bytes):
            return {"B": base64.b64encode(value).decode("utf-8")}
        if isinstance(value, list):
            return {"L": [self._serialize_value(v) for v in value]}
        if isinstance(value, dict):
            return {"M": self._serialize_item(value)}
        if isinstance(value, set):
            if all(isinstance(v, str) for v in value):
                return {"SS": list(value)}
            if all(isinstance(v, (int, float)) for v in value):
                return {"NS": [str(v) for v in value]}
            if all(isinstance(v, bytes) for v in value):
                return {"BS": [base64.b64encode(v).decode("utf-8") for v in value]}
        return {"S": str(value)}

    def _deserialize_item(self, item: Dict[str, Dict]) -> Dict[str, Any]:
        """Convert DynamoDB format to Python dict."""
        result = {}
        for key, value in item.items():
            result[key] = self._deserialize_value(value)
        return result

    def _deserialize_value(self, value: Dict[str, Any]) -> Any:
        """Deserialize a DynamoDB value to Python."""
        if "NULL" in value:
            return None
        if "BOOL" in value:
            return value["BOOL"]
        if "N" in value:
            num = value["N"]
            return int(num) if "." not in num else float(num)
        if "S" in value:
            return value["S"]
        if "B" in value:
            return base64.b64decode(value["B"])
        if "L" in value:
            return [self._deserialize_value(v) for v in value["L"]]
        if "M" in value:
            return self._deserialize_item(value["M"])
        if "SS" in value:
            return set(value["SS"])
        if "NS" in value:
            return {int(v) if "." not in v else float(v) for v in value["NS"]}
        if "BS" in value:
            return {base64.b64decode(v) for v in value["BS"]}
        return None
