import json
import os
import secrets
from functools import wraps
from urllib.error import URLError
from urllib.request import urlopen

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from flask import Blueprint, Flask, jsonify, redirect, render_template, request, session, url_for


LOCALSTACK_ENDPOINT = os.getenv("LOCALSTACK_ENDPOINT", "http://localstack:4566").rstrip("/")
LOCALSTACK_PUBLIC_URL = os.getenv("LOCALSTACK_PUBLIC_URL", "https://localstack.homelab.example.com").rstrip("/")
LOCALSTACK_REGION = os.getenv("LOCALSTACK_REGION", "us-east-1")
LOCALSTACK_ACCESS_KEY = os.getenv("AWS_ACCESS_KEY_ID", "test")
LOCALSTACK_SECRET_KEY = os.getenv("AWS_SECRET_ACCESS_KEY", "test")
ADMIN_USERNAME = os.getenv("LOCALSTACK_ADMIN_USER", "lsadmin")
ADMIN_PASSWORD = os.getenv("LOCALSTACK_ADMIN_PASSWORD", "change-me")
BASE_PATH = os.getenv("LOCALSTACK_ADMIN_BASE_PATH", "").rstrip("/")

app = Flask(__name__)
app.secret_key = os.getenv("LOCALSTACK_ADMIN_SECRET_KEY", "replace-me")
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_PATH"] = f"{BASE_PATH}/" if BASE_PATH else "/"

admin = Blueprint(
    "admin",
    __name__,
    template_folder="templates",
    static_folder="static",
    url_prefix=BASE_PATH or "",
)


def aws_client(service_name: str):
    kwargs = {
        "endpoint_url": LOCALSTACK_ENDPOINT,
        "aws_access_key_id": LOCALSTACK_ACCESS_KEY,
        "aws_secret_access_key": LOCALSTACK_SECRET_KEY,
        "region_name": LOCALSTACK_REGION,
    }

    if service_name == "s3":
        kwargs["config"] = Config(s3={"addressing_style": "path"})

    return boto3.client(service_name, **kwargs)


def format_aws_error(exc: Exception) -> str:
    if isinstance(exc, ClientError):
        error = exc.response.get("Error", {})
        code = error.get("Code", "ClientError")
        message = error.get("Message", "Unknown AWS error")
        return f"{code}: {message}"
    return str(exc)


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if session.get("localstack_admin_authenticated"):
            return view(*args, **kwargs)

        if request.path.endswith("/healthz"):
            return view(*args, **kwargs)

        if request.path.startswith(f"{BASE_PATH}/api") or (not BASE_PATH and request.path.startswith("/api")):
            return jsonify({"error": "authentication required"}), 401

        return redirect(url_for("admin.login"))

    return wrapped


def service_health():
    try:
        with urlopen(f"{LOCALSTACK_ENDPOINT}/_localstack/health", timeout=4) as response:
            return json.loads(response.read().decode("utf-8"))
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        return {"error": str(exc), "services": {}}


def list_s3_buckets():
    response = aws_client("s3").list_buckets()
    buckets = []
    for bucket in sorted(response.get("Buckets", []), key=lambda item: item["Name"]):
        created = bucket.get("CreationDate")
        buckets.append(
            {
                "name": bucket["Name"],
                "created": created.isoformat() if created else None,
            }
        )
    return buckets


def list_sqs_queues():
    client = aws_client("sqs")
    queue_urls = sorted(client.list_queues().get("QueueUrls", []))
    queues = []
    for queue_url in queue_urls:
        attrs = client.get_queue_attributes(
            QueueUrl=queue_url,
            AttributeNames=[
                "ApproximateNumberOfMessages",
                "ApproximateNumberOfMessagesNotVisible",
                "CreatedTimestamp",
            ],
        ).get("Attributes", {})
        queues.append(
            {
                "name": queue_url.rstrip("/").split("/")[-1],
                "url": queue_url,
                "messages": int(attrs.get("ApproximateNumberOfMessages", "0")),
                "inflight": int(attrs.get("ApproximateNumberOfMessagesNotVisible", "0")),
                "created": attrs.get("CreatedTimestamp"),
            }
        )
    return queues


def list_sns_topics():
    client = aws_client("sns")
    topics = client.list_topics().get("Topics", [])
    return sorted(
        [
            {
                "arn": topic["TopicArn"],
                "name": topic["TopicArn"].split(":")[-1],
            }
            for topic in topics
        ],
        key=lambda item: item["name"],
    )


def list_dynamodb_tables():
    client = aws_client("dynamodb")
    tables = []
    for table_name in sorted(client.list_tables().get("TableNames", [])):
        description = client.describe_table(TableName=table_name)["Table"]
        tables.append(
            {
                "name": table_name,
                "status": description.get("TableStatus"),
                "item_count": description.get("ItemCount", 0),
                "size_bytes": description.get("TableSizeBytes", 0),
                "keys": [
                    {
                        "name": key["AttributeName"],
                        "type": next(
                            (
                                definition["AttributeType"]
                                for definition in description.get("AttributeDefinitions", [])
                                if definition["AttributeName"] == key["AttributeName"]
                            ),
                            "?",
                        ),
                        "kind": key["KeyType"],
                    }
                    for key in description.get("KeySchema", [])
                ],
            }
        )
    return tables


def list_lambda_functions():
    functions = aws_client("lambda").list_functions().get("Functions", [])
    return sorted(
        [
            {
                "name": fn["FunctionName"],
                "runtime": fn.get("Runtime"),
                "handler": fn.get("Handler"),
                "last_modified": fn.get("LastModified"),
            }
            for fn in functions
        ],
        key=lambda item: item["name"],
    )


def list_iam_roles():
    roles = aws_client("iam").list_roles().get("Roles", [])
    return sorted(
        [
            {
                "name": role["RoleName"],
                "arn": role["Arn"],
            }
            for role in roles
        ],
        key=lambda item: item["name"],
    )


def list_iam_users():
    users = aws_client("iam").list_users().get("Users", [])
    return sorted(
        [
            {
                "name": user["UserName"],
                "arn": user["Arn"],
            }
            for user in users
        ],
        key=lambda item: item["name"],
    )


def list_rest_apis():
    items = aws_client("apigateway").get_rest_apis().get("items", [])
    return sorted(
        [
            {
                "id": item["id"],
                "name": item.get("name") or item["id"],
                "created": item.get("createdDate").isoformat() if item.get("createdDate") else None,
            }
            for item in items
        ],
        key=lambda item: item["name"],
    )


def caller_identity():
    identity = aws_client("sts").get_caller_identity()
    return {
        "account": identity.get("Account"),
        "arn": identity.get("Arn"),
        "user_id": identity.get("UserId"),
    }


def with_section(loader):
    try:
        return {"items": loader(), "error": None}
    except (BotoCoreError, ClientError) as exc:
        return {"items": [], "error": format_aws_error(exc)}


def dashboard_payload():
    health = service_health()
    services = sorted(
        [
            {"name": name, "status": status}
            for name, status in health.get("services", {}).items()
            if status != "disabled"
        ],
        key=lambda item: item["name"],
    )

    payload = {
        "meta": {
            "endpoint": LOCALSTACK_PUBLIC_URL,
            "internal_endpoint": LOCALSTACK_ENDPOINT,
            "region": LOCALSTACK_REGION,
            "edition": health.get("edition"),
            "version": health.get("version"),
            "enabled_services": services,
            "health_error": health.get("error"),
            "swagger_url": f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
            "api_url": LOCALSTACK_PUBLIC_URL,
        },
        "identity": {"items": [], "error": None},
        "s3": with_section(list_s3_buckets),
        "sqs": with_section(list_sqs_queues),
        "sns": with_section(list_sns_topics),
        "dynamodb": with_section(list_dynamodb_tables),
        "lambda": with_section(list_lambda_functions),
        "iam_roles": with_section(list_iam_roles),
        "iam_users": with_section(list_iam_users),
        "apigateway": with_section(list_rest_apis),
    }

    return payload


def request_data():
    return request.get_json(silent=True) or request.form.to_dict()


def require_field(data, field_name):
    value = (data.get(field_name) or "").strip()
    if not value:
        return None, (jsonify({"error": f"missing field: {field_name}"}), 400)
    return value, None


@app.get("/")
def root():
    if BASE_PATH:
        return redirect(f"{BASE_PATH}/")
    return redirect(url_for("admin.index"))


@admin.get("/healthz")
def healthz():
    health = service_health()
    status = 200 if "error" not in health else 503
    return jsonify({"ok": status == 200, "version": health.get("version"), "error": health.get("error")}), status


@admin.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        username = (request.form.get("username") or "").strip()
        password = request.form.get("password") or ""
        if secrets.compare_digest(username, ADMIN_USERNAME) and secrets.compare_digest(password, ADMIN_PASSWORD):
            session["localstack_admin_authenticated"] = True
            return redirect(url_for("admin.index"))
        return render_template("login.html", base_path=BASE_PATH, error="Credenciais invalidas.")

    if session.get("localstack_admin_authenticated"):
        return redirect(url_for("admin.index"))

    return render_template("login.html", base_path=BASE_PATH, error=None)


@admin.post("/logout")
def logout():
    session.clear()
    return redirect(url_for("admin.login"))


@admin.get("/")
@login_required
def index():
    return render_template(
        "index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
    )


@admin.get("/api/dashboard")
@login_required
def api_dashboard():
    payload = dashboard_payload()
    try:
        payload["identity"] = {"items": [caller_identity()], "error": None}
    except (BotoCoreError, ClientError) as exc:
        payload["identity"] = {"items": [], "error": format_aws_error(exc)}
    return jsonify(payload)


@admin.post("/api/s3/buckets")
@login_required
def api_create_bucket():
    data = request_data()
    bucket_name, error = require_field(data, "name")
    if error:
        return error

    try:
        aws_client("s3").create_bucket(Bucket=bucket_name)
        return jsonify({"ok": True})
    except (BotoCoreError, ClientError) as exc:
        return jsonify({"error": format_aws_error(exc)}), 400


@admin.delete("/api/s3/buckets/<bucket_name>")
@login_required
def api_delete_bucket(bucket_name):
    try:
        aws_client("s3").delete_bucket(Bucket=bucket_name)
        return jsonify({"ok": True})
    except (BotoCoreError, ClientError) as exc:
        return jsonify({"error": format_aws_error(exc)}), 400


@admin.post("/api/sqs/queues")
@login_required
def api_create_queue():
    data = request_data()
    queue_name, error = require_field(data, "name")
    if error:
        return error

    try:
        aws_client("sqs").create_queue(QueueName=queue_name)
        return jsonify({"ok": True})
    except (BotoCoreError, ClientError) as exc:
        return jsonify({"error": format_aws_error(exc)}), 400


@admin.delete("/api/sqs/queues")
@login_required
def api_delete_queue():
    data = request_data()
    queue_url, error = require_field(data, "url")
    if error:
        return error

    try:
        aws_client("sqs").delete_queue(QueueUrl=queue_url)
        return jsonify({"ok": True})
    except (BotoCoreError, ClientError) as exc:
        return jsonify({"error": format_aws_error(exc)}), 400


@admin.post("/api/sns/topics")
@login_required
def api_create_topic():
    data = request_data()
    topic_name, error = require_field(data, "name")
    if error:
        return error

    try:
        aws_client("sns").create_topic(Name=topic_name)
        return jsonify({"ok": True})
    except (BotoCoreError, ClientError) as exc:
        return jsonify({"error": format_aws_error(exc)}), 400


@admin.delete("/api/sns/topics")
@login_required
def api_delete_topic():
    data = request_data()
    topic_arn, error = require_field(data, "arn")
    if error:
        return error

    try:
        aws_client("sns").delete_topic(TopicArn=topic_arn)
        return jsonify({"ok": True})
    except (BotoCoreError, ClientError) as exc:
        return jsonify({"error": format_aws_error(exc)}), 400


@admin.post("/api/dynamodb/tables")
@login_required
def api_create_table():
    data = request_data()
    table_name, error = require_field(data, "name")
    if error:
        return error

    key_name = (data.get("partition_key") or "id").strip() or "id"
    key_type = (data.get("partition_type") or "S").strip().upper() or "S"

    if key_type not in {"S", "N", "B"}:
        return jsonify({"error": "partition_type must be one of S, N or B"}), 400

    try:
        aws_client("dynamodb").create_table(
            TableName=table_name,
            BillingMode="PAY_PER_REQUEST",
            KeySchema=[{"AttributeName": key_name, "KeyType": "HASH"}],
            AttributeDefinitions=[{"AttributeName": key_name, "AttributeType": key_type}],
        )
        return jsonify({"ok": True})
    except (BotoCoreError, ClientError) as exc:
        return jsonify({"error": format_aws_error(exc)}), 400


@admin.delete("/api/dynamodb/tables/<table_name>")
@login_required
def api_delete_table(table_name):
    try:
        aws_client("dynamodb").delete_table(TableName=table_name)
        return jsonify({"ok": True})
    except (BotoCoreError, ClientError) as exc:
        return jsonify({"error": format_aws_error(exc)}), 400


app.register_blueprint(admin)
