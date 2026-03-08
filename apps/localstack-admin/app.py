"""
LocalStack Admin Console - Main Flask Application
"""

import json
import os
import secrets
from functools import wraps
from urllib.error import URLError
from urllib.request import urlopen

from botocore.exceptions import BotoCoreError, ClientError
from flask import Blueprint, Flask, jsonify, redirect, render_template, request, session, url_for

# Import services
from services import get_client, format_aws_error, safe_call
from services.s3 import S3Service
from services.sqs import SQSService
from services.sns import SNSService
from services.dynamodb import DynamoDBService
from services.lambda_svc import LambdaService
from services.iam import IAMService
from services.apigateway import APIGatewayService
from services.cloudwatch import CloudWatchLogsService
from services.eventbridge import EventBridgeService
from services.kms import KMSService
from services.secretsmanager import SecretsManagerService
from services.ecs import ECSService
from services.ecr import ECRService
from services.cloudformation import CloudFormationService
from services.route53 import Route53Service


# Configuration
LOCALSTACK_ENDPOINT = os.getenv("LOCALSTACK_ENDPOINT", "http://localstack:4566").rstrip("/")
LOCALSTACK_PUBLIC_URL = os.getenv("LOCALSTACK_PUBLIC_URL", "https://localstack.homelab.example.com").rstrip("/")
LOCALSTACK_REGION = os.getenv("LOCALSTACK_REGION", "us-east-1")
ADMIN_USERNAME = os.getenv("LOCALSTACK_ADMIN_USER", "lsadmin")
ADMIN_PASSWORD = os.getenv("LOCALSTACK_ADMIN_PASSWORD", "change-me")
BASE_PATH = os.getenv("LOCALSTACK_ADMIN_BASE_PATH", "").rstrip("/")

# Flask app setup
app = Flask(__name__)
app.secret_key = os.getenv("LOCALSTACK_ADMIN_SECRET_KEY", "replace-me")
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_PATH"] = f"{BASE_PATH}/" if BASE_PATH else "/"

# Blueprint
admin = Blueprint(
    "admin",
    __name__,
    template_folder="templates",
    static_folder="static",
    url_prefix=BASE_PATH or "",
)


# ============================================
# Authentication
# ============================================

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


# ============================================
# Helpers
# ============================================

def service_health():
    try:
        with urlopen(f"{LOCALSTACK_ENDPOINT}/_localstack/health", timeout=4) as response:
            return json.loads(response.read().decode("utf-8"))
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        return {"error": str(exc), "services": {}}


def request_data():
    return request.get_json(silent=True) or request.form.to_dict()


def require_field(data, field_name):
    value = (data.get(field_name) or "").strip()
    if not value:
        return None, (jsonify({"error": f"missing field: {field_name}"}), 400)
    return value, None


def handle_service_error(exc):
    if isinstance(exc, (BotoCoreError, ClientError)):
        return jsonify({"error": format_aws_error(exc)}), 400
    return jsonify({"error": str(exc)}), 500


# ============================================
# Service instances
# ============================================

def get_s3_service():
    return S3Service()

def get_sqs_service():
    return SQSService()

def get_sns_service():
    return SNSService()

def get_dynamodb_service():
    return DynamoDBService()

def get_lambda_service():
    return LambdaService()

def get_iam_service():
    return IAMService()

def get_apigateway_service():
    return APIGatewayService()

def get_cloudwatch_service():
    return CloudWatchLogsService()

def get_eventbridge_service():
    return EventBridgeService()

def get_kms_service():
    return KMSService()

def get_secretsmanager_service():
    return SecretsManagerService()

def get_ecs_service():
    return ECSService()

def get_ecr_service():
    return ECRService()

def get_cloudformation_service():
    return CloudFormationService()

def get_route53_service():
    return Route53Service()


# ============================================
# Page Routes
# ============================================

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


# ============================================
# S3 Pages
# ============================================

@admin.get("/services/s3")
@login_required
def s3_list():
    return render_template(
        "services/s3/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="S3 Buckets",
    )


@admin.get("/services/s3/<bucket_name>")
@login_required
def s3_detail(bucket_name):
    return render_template(
        "services/s3/bucket.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title=f"S3: {bucket_name}",
        bucket_name=bucket_name,
    )


# ============================================
# SQS Pages
# ============================================

@admin.get("/services/sqs")
@login_required
def sqs_list():
    return render_template(
        "services/sqs/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="SQS Queues",
    )


@admin.get("/services/sqs/<path:queue_name>")
@login_required
def sqs_detail(queue_name):
    return render_template(
        "services/sqs/queue.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title=f"SQS: {queue_name}",
        queue_name=queue_name,
    )


# ============================================
# SNS Pages
# ============================================

@admin.get("/services/sns")
@login_required
def sns_list():
    return render_template(
        "services/sns/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="SNS Topics",
    )


# ============================================
# DynamoDB Pages
# ============================================

@admin.get("/services/dynamodb")
@login_required
def dynamodb_list():
    return render_template(
        "services/dynamodb/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="DynamoDB Tables",
    )


@admin.get("/services/dynamodb/<table_name>")
@login_required
def dynamodb_detail(table_name):
    return render_template(
        "services/dynamodb/table.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title=f"DynamoDB: {table_name}",
        table_name=table_name,
    )


# ============================================
# Lambda Pages
# ============================================

@admin.get("/services/lambda")
@login_required
def lambda_list():
    return render_template(
        "services/lambda/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="Lambda Functions",
    )


@admin.get("/services/lambda/<function_name>")
@login_required
def lambda_detail(function_name):
    return render_template(
        "services/lambda/function.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title=f"Lambda: {function_name}",
        function_name=function_name,
    )


# ============================================
# IAM Pages
# ============================================

@admin.get("/services/iam")
@login_required
def iam_list():
    return render_template(
        "services/iam/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="IAM",
    )


# ============================================
# API Gateway Pages
# ============================================

@admin.get("/services/apigateway")
@login_required
def apigateway_list():
    return render_template(
        "services/apigateway/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="API Gateway",
    )


# ============================================
# CloudWatch Pages
# ============================================

@admin.get("/services/cloudwatch")
@login_required
def cloudwatch_list():
    return render_template(
        "services/cloudwatch/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="CloudWatch Logs",
    )


# ============================================
# EventBridge Pages
# ============================================

@admin.get("/services/eventbridge")
@login_required
def eventbridge_list():
    return render_template(
        "services/eventbridge/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="EventBridge",
    )


# ============================================
# Secrets Manager Pages
# ============================================

@admin.get("/services/secretsmanager")
@login_required
def secretsmanager_list():
    return render_template(
        "services/secretsmanager/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="Secrets Manager",
    )


# ============================================
# KMS Pages
# ============================================

@admin.get("/services/kms")
@login_required
def kms_list():
    return render_template(
        "services/kms/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="KMS",
    )


# ============================================
# ECS Pages
# ============================================

@admin.get("/services/ecs")
@login_required
def ecs_list():
    return render_template(
        "services/ecs/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="ECS Clusters",
    )


# ============================================
# ECR Pages
# ============================================

@admin.get("/services/ecr")
@login_required
def ecr_list():
    return render_template(
        "services/ecr/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="ECR Repositories",
    )


# ============================================
# CloudFormation Pages
# ============================================

@admin.get("/services/cloudformation")
@login_required
def cloudformation_list():
    return render_template(
        "services/cloudformation/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="CloudFormation Stacks",
    )


# ============================================
# Route 53 Pages
# ============================================

@admin.get("/services/route53")
@login_required
def route53_list():
    return render_template(
        "services/route53/index.html",
        base_path=BASE_PATH,
        localstack_public_url=LOCALSTACK_PUBLIC_URL,
        swagger_url=f"{LOCALSTACK_PUBLIC_URL}/_localstack/swagger",
        page_title="Route 53",
    )


# ============================================
# Dashboard API
# ============================================

@admin.get("/api/dashboard")
@login_required
def api_dashboard():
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
        },
        "s3": safe_call(lambda: get_s3_service().list_buckets()),
        "sqs": safe_call(lambda: get_sqs_service().list_queues()),
        "sns": safe_call(lambda: get_sns_service().list_topics()),
        "dynamodb": safe_call(lambda: get_dynamodb_service().list_tables()),
        "lambda": safe_call(lambda: get_lambda_service().list_functions()),
        "iam_roles": safe_call(lambda: get_iam_service().list_roles()),
        "iam_users": safe_call(lambda: get_iam_service().list_users()),
        "apigateway": safe_call(lambda: get_apigateway_service().list_rest_apis()),
    }

    # Add caller identity
    try:
        identity = get_client("sts").get_caller_identity()
        payload["identity"] = {
            "items": [{
                "account": identity.get("Account"),
                "arn": identity.get("Arn"),
                "user_id": identity.get("UserId"),
            }],
            "error": None
        }
    except (BotoCoreError, ClientError) as exc:
        payload["identity"] = {"items": [], "error": format_aws_error(exc)}

    return jsonify(payload)


# ============================================
# S3 API
# ============================================

@admin.get("/api/s3/buckets")
@login_required
def api_list_buckets():
    try:
        return jsonify(get_s3_service().list_buckets())
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/s3/buckets")
@login_required
def api_create_bucket():
    data = request_data()
    bucket_name, error = require_field(data, "name")
    if error:
        return error

    try:
        return jsonify(get_s3_service().create_bucket(bucket_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/s3/buckets/<bucket_name>")
@login_required
def api_delete_bucket(bucket_name):
    try:
        return jsonify(get_s3_service().delete_bucket(bucket_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/s3/buckets/<bucket_name>/objects")
@login_required
def api_list_objects(bucket_name):
    prefix = request.args.get("prefix", "")
    try:
        return jsonify(get_s3_service().list_objects(bucket_name, prefix))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/s3/buckets/<bucket_name>/objects/<path:key>")
@login_required
def api_get_object(bucket_name, key):
    try:
        return jsonify(get_s3_service().get_object(bucket_name, key))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/s3/buckets/<bucket_name>/objects")
@login_required
def api_upload_object(bucket_name):
    data = request_data()
    key, error = require_field(data, "key")
    if error:
        return error

    content = data.get("content", "").encode("utf-8")
    content_type = data.get("content_type")

    try:
        return jsonify(get_s3_service().upload_object(bucket_name, key, content, content_type))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/s3/buckets/<bucket_name>/objects/<path:key>")
@login_required
def api_delete_object(bucket_name, key):
    try:
        return jsonify(get_s3_service().delete_object(bucket_name, key))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/s3/buckets/<bucket_name>/policy")
@login_required
def api_get_bucket_policy(bucket_name):
    try:
        return jsonify(get_s3_service().get_bucket_policy(bucket_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.put("/api/s3/buckets/<bucket_name>/policy")
@login_required
def api_put_bucket_policy(bucket_name):
    data = request_data()
    policy, error = require_field(data, "policy")
    if error:
        return error

    try:
        return jsonify(get_s3_service().put_bucket_policy(bucket_name, policy))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# SQS API
# ============================================

@admin.get("/api/sqs/queues")
@login_required
def api_list_queues():
    try:
        return jsonify(get_sqs_service().list_queues())
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/sqs/queues")
@login_required
def api_create_queue():
    data = request_data()
    queue_name, error = require_field(data, "name")
    if error:
        return error

    try:
        attributes = data.get("attributes")
        return jsonify(get_sqs_service().create_queue(queue_name, attributes))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/sqs/queues")
@login_required
def api_delete_queue():
    data = request_data()
    queue_url, error = require_field(data, "url")
    if error:
        return error

    try:
        return jsonify(get_sqs_service().delete_queue(queue_url))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/sqs/queues/<path:queue_name>/messages")
@login_required
def api_receive_messages(queue_name):
    try:
        service = get_sqs_service()
        queue_url = service.get_queue_url(queue_name)
        max_messages = int(request.args.get("max_messages", 10))
        return jsonify(service.receive_messages(queue_url, max_messages))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/sqs/queues/<path:queue_name>/messages")
@login_required
def api_send_message(queue_name):
    data = request_data()
    body, error = require_field(data, "body")
    if error:
        return error

    try:
        service = get_sqs_service()
        queue_url = service.get_queue_url(queue_name)
        delay_seconds = int(data.get("delay_seconds", 0))
        attributes = data.get("attributes")
        return jsonify(service.send_message(queue_url, body, delay_seconds, attributes))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/sqs/queues/<path:queue_name>/purge")
@login_required
def api_purge_queue(queue_name):
    try:
        service = get_sqs_service()
        queue_url = service.get_queue_url(queue_name)
        return jsonify(service.purge_queue(queue_url))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/sqs/queues/<path:queue_name>/attributes")
@login_required
def api_get_queue_attributes(queue_name):
    try:
        service = get_sqs_service()
        queue_url = service.get_queue_url(queue_name)
        return jsonify(service.get_attributes(queue_url))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# SNS API
# ============================================

@admin.get("/api/sns/topics")
@login_required
def api_list_topics():
    try:
        return jsonify(get_sns_service().list_topics())
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/sns/topics")
@login_required
def api_create_topic():
    data = request_data()
    topic_name, error = require_field(data, "name")
    if error:
        return error

    try:
        return jsonify(get_sns_service().create_topic(topic_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/sns/topics")
@login_required
def api_delete_topic():
    data = request_data()
    topic_arn, error = require_field(data, "arn")
    if error:
        return error

    try:
        return jsonify(get_sns_service().delete_topic(topic_arn))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/sns/topics/<path:topic_arn>/subscriptions")
@login_required
def api_list_subscriptions(topic_arn):
    try:
        return jsonify(get_sns_service().list_subscriptions_by_topic(topic_arn))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/sns/topics/<path:topic_arn>/subscriptions")
@login_required
def api_create_subscription(topic_arn):
    data = request_data()
    protocol, error = require_field(data, "protocol")
    if error:
        return error
    endpoint, error = require_field(data, "endpoint")
    if error:
        return error

    try:
        return jsonify(get_sns_service().subscribe(topic_arn, protocol, endpoint))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/sns/topics/<path:topic_arn>/publish")
@login_required
def api_publish_message(topic_arn):
    data = request_data()
    message, error = require_field(data, "message")
    if error:
        return error

    try:
        subject = data.get("subject")
        return jsonify(get_sns_service().publish(topic_arn, message, subject))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# DynamoDB API
# ============================================

@admin.get("/api/dynamodb/tables")
@login_required
def api_list_tables():
    try:
        return jsonify(get_dynamodb_service().list_tables())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/dynamodb/tables/<table_name>")
@login_required
def api_describe_table(table_name):
    try:
        return jsonify(get_dynamodb_service().describe_table(table_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/dynamodb/tables")
@login_required
def api_create_table():
    data = request_data()
    table_name, error = require_field(data, "name")
    if error:
        return error

    partition_key = (data.get("partition_key") or "id").strip() or "id"
    partition_type = (data.get("partition_type") or "S").strip().upper() or "S"

    if partition_type not in {"S", "N", "B"}:
        return jsonify({"error": "partition_type must be one of S, N or B"}), 400

    try:
        return jsonify(get_dynamodb_service().create_table(table_name, partition_key, partition_type))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/dynamodb/tables/<table_name>")
@login_required
def api_delete_table(table_name):
    try:
        return jsonify(get_dynamodb_service().delete_table(table_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/dynamodb/tables/<table_name>/items")
@login_required
def api_scan_table(table_name):
    try:
        limit = int(request.args.get("limit", 50))
        exclusive_start_key = request.args.get("exclusive_start_key")
        return jsonify(get_dynamodb_service().scan(table_name, limit, exclusive_start_key))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/dynamodb/tables/<table_name>/items")
@login_required
def api_put_item(table_name):
    data = request_data()
    try:
        return jsonify(get_dynamodb_service().put_item(table_name, data))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/dynamodb/tables/<table_name>/items")
@login_required
def api_delete_item(table_name):
    data = request_data()
    try:
        return jsonify(get_dynamodb_service().delete_item(table_name, data))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# Lambda API
# ============================================

@admin.get("/api/lambda/functions")
@login_required
def api_list_functions():
    try:
        return jsonify(get_lambda_service().list_functions())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/lambda/functions/<function_name>")
@login_required
def api_get_function(function_name):
    try:
        return jsonify(get_lambda_service().get_function(function_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/lambda/functions/<function_name>/invoke")
@login_required
def api_invoke_function(function_name):
    data = request_data()
    try:
        payload = data.get("payload")
        invocation_type = data.get("invocation_type", "RequestResponse")
        return jsonify(get_lambda_service().invoke(function_name, payload, invocation_type))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/lambda/functions/<function_name>/env")
@login_required
def api_get_function_env(function_name):
    try:
        return jsonify(get_lambda_service().get_function_environment(function_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.put("/api/lambda/functions/<function_name>/env")
@login_required
def api_update_function_env(function_name):
    data = request_data()
    try:
        return jsonify(get_lambda_service().update_function_environment(function_name, data))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# IAM API
# ============================================

@admin.get("/api/iam/roles")
@login_required
def api_list_roles():
    try:
        return jsonify(get_iam_service().list_roles())
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/iam/roles")
@login_required
def api_create_role():
    data = request_data()
    name, error = require_field(data, "name")
    if error:
        return error
    assume_role_policy, error = require_field(data, "assume_role_policy")
    if error:
        return error

    try:
        return jsonify(get_iam_service().create_role(name, assume_role_policy))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/iam/users")
@login_required
def api_list_users():
    try:
        return jsonify(get_iam_service().list_users())
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/iam/users")
@login_required
def api_create_user():
    data = request_data()
    name, error = require_field(data, "name")
    if error:
        return error

    try:
        return jsonify(get_iam_service().create_user(name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/iam/policies")
@login_required
def api_list_policies():
    try:
        return jsonify(get_iam_service().list_policies())
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# API Gateway API
# ============================================

@admin.get("/api/apigateway/apis")
@login_required
def api_list_apis():
    try:
        return jsonify(get_apigateway_service().list_rest_apis())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/apigateway/apis/<api_id>/resources")
@login_required
def api_list_resources(api_id):
    try:
        return jsonify(get_apigateway_service().get_resources(api_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/apigateway/apis/<api_id>/stages")
@login_required
def api_list_stages(api_id):
    try:
        return jsonify(get_apigateway_service().get_stages(api_id))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# CloudWatch Logs API
# ============================================

@admin.get("/api/cloudwatch/logs/groups")
@login_required
def api_list_log_groups():
    try:
        prefix = request.args.get("prefix")
        return jsonify(get_cloudwatch_service().list_log_groups(prefix=prefix))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/cloudwatch/logs/groups/<path:group_name>/streams")
@login_required
def api_list_log_streams(group_name):
    try:
        return jsonify(get_cloudwatch_service().list_log_streams(group_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/cloudwatch/logs/groups/<path:group_name>/events")
@login_required
def api_get_log_events(group_name):
    try:
        stream_name = request.args.get("stream")
        if stream_name:
            return jsonify(get_cloudwatch_service().get_log_events(group_name, stream_name))
        else:
            filter_pattern = request.args.get("filter")
            return jsonify(get_cloudwatch_service().filter_log_events(group_name, filter_pattern))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# EventBridge API
# ============================================

@admin.get("/api/eventbridge/buses")
@login_required
def api_list_event_buses():
    try:
        return jsonify(get_eventbridge_service().list_event_buses())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/eventbridge/rules")
@login_required
def api_list_rules():
    try:
        event_bus_name = request.args.get("bus")
        return jsonify(get_eventbridge_service().list_rules(event_bus_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/eventbridge/events")
@login_required
def api_put_events():
    data = request_data()
    events = data.get("events", [])
    try:
        return jsonify(get_eventbridge_service().put_events(events))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# Secrets Manager API
# ============================================

@admin.get("/api/secretsmanager/secrets")
@login_required
def api_list_secrets():
    try:
        return jsonify(get_secretsmanager_service().list_secrets())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/secretsmanager/secrets/<secret_id>")
@login_required
def api_get_secret(secret_id):
    try:
        return jsonify(get_secretsmanager_service().describe_secret(secret_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/secretsmanager/secrets/<secret_id>/value")
@login_required
def api_get_secret_value(secret_id):
    try:
        return jsonify(get_secretsmanager_service().get_secret_value(secret_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/secretsmanager/secrets")
@login_required
def api_create_secret():
    data = request_data()
    name, error = require_field(data, "name")
    if error:
        return error

    try:
        secret_string = data.get("secret_string")
        secret_binary = data.get("secret_binary")
        description = data.get("description", "")
        return jsonify(get_secretsmanager_service().create_secret(name, secret_string, secret_binary, description))
    except Exception as exc:
        return handle_service_error(exc)


@admin.put("/api/secretsmanager/secrets/<secret_id>/value")
@login_required
def api_put_secret_value(secret_id):
    data = request_data()
    try:
        secret_string = data.get("secret_string")
        secret_binary = data.get("secret_binary")
        return jsonify(get_secretsmanager_service().put_secret_value(secret_id, secret_string, secret_binary))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/secretsmanager/secrets/<secret_id>")
@login_required
def api_delete_secret(secret_id):
    try:
        force = request.args.get("force", "false").lower() == "true"
        return jsonify(get_secretsmanager_service().delete_secret(secret_id, force_delete_without_recovery=force))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# KMS API
# ============================================

@admin.get("/api/kms/keys")
@login_required
def api_list_keys():
    try:
        return jsonify(get_kms_service().list_keys())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/kms/keys/<key_id>")
@login_required
def api_describe_key(key_id):
    try:
        return jsonify(get_kms_service().describe_key(key_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/kms/keys")
@login_required
def api_create_key():
    data = request_data()
    try:
        description = data.get("description", "")
        return jsonify(get_kms_service().create_key(description))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/kms/encrypt")
@login_required
def api_encrypt():
    data = request_data()
    key_id, error = require_field(data, "key_id")
    if error:
        return error
    plaintext, error = require_field(data, "plaintext")
    if error:
        return error

    try:
        plaintext_bytes = plaintext.encode() if plaintext else b""
        return jsonify(get_kms_service().encrypt(key_id, plaintext_bytes))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/kms/decrypt")
@login_required
def api_decrypt():
    data = request_data()
    ciphertext, error = require_field(data, "ciphertext")
    if error:
        return error

    try:
        import base64
        ciphertext_blob = base64.b64decode(ciphertext)
        return jsonify(get_kms_service().decrypt(ciphertext_blob))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# ECS API
# ============================================

@admin.get("/api/ecs/clusters")
@login_required
def api_list_clusters():
    try:
        return jsonify(get_ecs_service().list_clusters())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/ecs/clusters/<cluster_name>")
@login_required
def api_describe_cluster(cluster_name):
    try:
        clusters = get_ecs_service().describe_clusters([cluster_name])
        return jsonify(clusters[0] if clusters else {})
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/ecs/task-definitions")
@login_required
def api_list_task_definitions():
    try:
        return jsonify(get_ecs_service().list_task_definitions())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/ecs/clusters/<cluster_name>/services")
@login_required
def api_list_services(cluster_name):
    try:
        service_arns = get_ecs_service().list_services(cluster_name)
        if service_arns:
            return jsonify(get_ecs_service().describe_services(cluster_name, service_arns))
        return jsonify([])
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/ecs/clusters/<cluster_name>/tasks")
@login_required
def api_list_tasks(cluster_name):
    try:
        task_arns = get_ecs_service().list_tasks(cluster_name)
        if task_arns:
            return jsonify(get_ecs_service().describe_tasks(cluster_name, task_arns))
        return jsonify([])
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# ECR API
# ============================================

@admin.get("/api/ecr/repositories")
@login_required
def api_list_repositories():
    try:
        return jsonify(get_ecr_service().list_repositories())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/ecr/repositories/<repository_name>")
@login_required
def api_describe_repository(repository_name):
    try:
        return jsonify(get_ecr_service().describe_repository(repository_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/ecr/repositories/<repository_name>/images")
@login_required
def api_list_images(repository_name):
    try:
        return jsonify(get_ecr_service().describe_images(repository_name))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# CloudFormation API
# ============================================

@admin.get("/api/cloudformation/stacks")
@login_required
def api_list_stacks():
    try:
        return jsonify(get_cloudformation_service().list_stacks())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/cloudformation/stacks/<stack_name>")
@login_required
def api_describe_stack(stack_name):
    try:
        return jsonify(get_cloudformation_service().describe_stack(stack_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/cloudformation/stacks/<stack_name>/resources")
@login_required
def api_list_stack_resources(stack_name):
    try:
        return jsonify(get_cloudformation_service().list_stack_resources(stack_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/cloudformation/stacks/<stack_name>/events")
@login_required
def api_list_stack_events(stack_name):
    try:
        return jsonify(get_cloudformation_service().list_stack_events(stack_name))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# Route 53 API
# ============================================

@admin.get("/api/route53/zones")
@login_required
def api_list_zones():
    try:
        return jsonify(get_route53_service().list_hosted_zones())
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/route53/zones/<zone_id>")
@login_required
def api_get_zone(zone_id):
    try:
        return jsonify(get_route53_service().get_hosted_zone(zone_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/route53/zones")
@login_required
def api_create_zone():
    try:
        data = request.get_json() or {}
        return jsonify(get_route53_service().create_hosted_zone(
            name=data.get("name"),
            comment=data.get("comment", ""),
            private_zone=data.get("private_zone", False)
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/route53/zones/<zone_id>")
@login_required
def api_delete_zone(zone_id):
    try:
        return jsonify(get_route53_service().delete_hosted_zone(zone_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/route53/zones/<zone_id>/records")
@login_required
def api_list_records(zone_id):
    try:
        return jsonify(get_route53_service().list_resource_record_sets(zone_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/route53/zones/<zone_id>/records")
@login_required
def api_create_record(zone_id):
    try:
        data = request.get_json() or {}
        return jsonify(get_route53_service().create_record(
            zone_id=zone_id,
            name=data.get("name"),
            record_type=data.get("type"),
            records=data.get("records", []),
            ttl=data.get("ttl", 300)
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/route53/zones/<zone_id>/records")
@login_required
def api_delete_record(zone_id):
    try:
        data = request.get_json() or {}
        return jsonify(get_route53_service().delete_record(
            zone_id=zone_id,
            name=data.get("name"),
            record_type=data.get("type"),
            records=data.get("records"),
            ttl=data.get("ttl", 300)
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/route53/health-checks")
@login_required
def api_list_health_checks():
    try:
        return jsonify(get_route53_service().list_health_checks())
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/route53/health-checks")
@login_required
def api_create_health_check():
    try:
        data = request.get_json() or {}
        return jsonify(get_route53_service().create_health_check(
            caller_reference=data.get("caller_reference"),
            health_check_type=data.get("health_check_type"),
            ip_address=data.get("ip_address"),
            port=data.get("port"),
            fqdn=data.get("fqdn"),
            resource_path=data.get("resource_path")
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/route53/health-checks/<check_id>")
@login_required
def api_delete_health_check(check_id):
    try:
        return jsonify(get_route53_service().delete_health_check(check_id))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# EventBridge API - Extended
# ============================================

@admin.post("/api/eventbridge/buses")
@login_required
def api_create_event_bus():
    try:
        data = request.get_json() or {}
        return jsonify(get_eventbridge_service().create_event_bus(
            name=data.get("name"),
            event_source_name=data.get("event_source_name")
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/eventbridge/buses/<name>")
@login_required
def api_delete_event_bus(name):
    try:
        return jsonify(get_eventbridge_service().delete_event_bus(name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/eventbridge/rules")
@login_required
def api_create_rule():
    try:
        data = request.get_json() or {}
        return jsonify(get_eventbridge_service().put_rule(
            name=data.get("name"),
            schedule_expression=data.get("schedule_expression"),
            event_pattern=data.get("event_pattern"),
            state=data.get("state", "ENABLED"),
            description=data.get("description", ""),
            event_bus_name=data.get("event_bus_name")
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/eventbridge/rules/<name>")
@login_required
def api_get_rule(name):
    try:
        bus = request.args.get("bus")
        return jsonify(get_eventbridge_service().get_rule(name, bus))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/eventbridge/rules/<name>")
@login_required
def api_delete_rule(name):
    try:
        bus = request.args.get("bus")
        return jsonify(get_eventbridge_service().delete_rule(name, bus))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/eventbridge/rules/<name>/enable")
@login_required
def api_enable_rule(name):
    try:
        bus = request.args.get("bus")
        return jsonify(get_eventbridge_service().enable_rule(name, bus))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/eventbridge/rules/<name>/disable")
@login_required
def api_disable_rule(name):
    try:
        bus = request.args.get("bus")
        return jsonify(get_eventbridge_service().disable_rule(name, bus))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/eventbridge/rules/<name>/targets")
@login_required
def api_list_targets(name):
    try:
        bus = request.args.get("bus")
        return jsonify(get_eventbridge_service().list_targets_by_rule(name, bus))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/eventbridge/rules/<name>/targets")
@login_required
def api_put_targets(name):
    try:
        bus = request.args.get("bus")
        data = request.get_json() or {}
        targets = data.get("targets", [])
        return jsonify(get_eventbridge_service().put_targets(name, targets, bus))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/eventbridge/rules/<name>/targets")
@login_required
def api_remove_targets(name):
    try:
        bus = request.args.get("bus")
        data = request.get_json() or {}
        ids = data.get("ids", [])
        return jsonify(get_eventbridge_service().remove_targets(name, ids, bus))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# Secrets Manager API - Extended
# ============================================

@admin.get("/api/secretsmanager/secrets/<secret_id>/value")
@login_required
def api_get_secret_value(secret_id):
    try:
        svc = get_secretsmanager_service()
        version_id = request.args.get("version_id")
        return jsonify(svc.get_secret_value(secret_id, version_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.put("/api/secretsmanager/secrets/<secret_id>/value")
@login_required
def api_put_secret_value(secret_id):
    try:
        data = request.get_json() or {}
        return jsonify(get_secretsmanager_service().put_secret_value(
            secret_id=secret_id,
            secret_string=data.get("secret_string"),
            secret_binary=data.get("secret_binary")
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/secretsmanager/password")
@login_required
def api_generate_password():
    try:
        data = request.get_json() or {}
        return jsonify(get_secretsmanager_service().get_random_password(
            password_length=data.get("password_length", 32),
            exclude_characters=data.get("exclude_characters"),
            exclude_numbers=data.get("exclude_numbers", False),
            exclude_punctuation=data.get("exclude_punctuation", False),
            exclude_uppercase=data.get("exclude_uppercase", False),
            exclude_lowercase=data.get("exclude_lowercase", False)
        ))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# KMS API - Extended
# ============================================

@admin.post("/api/kms/keys/<key_id>/enable")
@login_required
def api_enable_key(key_id):
    try:
        return jsonify(get_kms_service().enable_key(key_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/kms/keys/<key_id>/disable")
@login_required
def api_disable_key(key_id):
    try:
        return jsonify(get_kms_service().disable_key(key_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/kms/keys/<key_id>/deletion")
@login_required
def api_schedule_key_deletion(key_id):
    try:
        data = request.get_json() or {}
        return jsonify(get_kms_service().schedule_key_deletion(
            key_id=key_id,
            pending_window_in_days=data.get("pending_window_in_days", 30)
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/kms/keys/<key_id>/deletion")
@login_required
def api_cancel_key_deletion(key_id):
    try:
        return jsonify(get_kms_service().cancel_key_deletion(key_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/kms/keys/<key_id>/aliases")
@login_required
def api_list_key_aliases(key_id):
    try:
        return jsonify(get_kms_service().list_aliases(key_id))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/kms/aliases")
@login_required
def api_create_alias():
    try:
        data = request.get_json() or {}
        return jsonify(get_kms_service().create_alias(
            alias_name=data.get("alias_name"),
            target_key_id=data.get("target_key_id")
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/kms/aliases/<alias_name>")
@login_required
def api_delete_alias(alias_name):
    try:
        return jsonify(get_kms_service().delete_alias(alias_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/kms/keys/<key_id>/encrypt")
@login_required
def api_encrypt_data(key_id):
    try:
        data = request.get_json() or {}
        plaintext = data.get("plaintext", "")
        plaintext_bytes = plaintext.encode() if plaintext else b""
        return jsonify(get_kms_service().encrypt(key_id, plaintext_bytes))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/kms/keys/<key_id>/decrypt")
@login_required
def api_decrypt_data(key_id):
    try:
        data = request.get_json() or {}
        import base64
        ciphertext = data.get("ciphertext_blob", "")
        ciphertext_bytes = base64.b64decode(ciphertext) if ciphertext else b""
        return jsonify(get_kms_service().decrypt(ciphertext_bytes, key_id=key_id))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# ECS API - Extended
# ============================================

@admin.post("/api/ecs/clusters")
@login_required
def api_create_cluster():
    try:
        data = request.get_json() or {}
        return jsonify(get_ecs_service().create_cluster(name=data.get("name")))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/ecs/clusters/<cluster_name>")
@login_required
def api_delete_cluster(cluster_name):
    try:
        return jsonify(get_ecs_service().delete_cluster(cluster_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/ecs/task-definitions")
@login_required
def api_list_task_definitions():
    try:
        prefix = request.args.get("prefix")
        return jsonify(get_ecs_service().list_task_definitions(family_prefix=prefix))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/ecs/task-definitions")
@login_required
def api_register_task_definition():
    try:
        data = request.get_json() or {}
        return jsonify(get_ecs_service().register_task_definition(
            family=data.get("family"),
            container_definitions=data.get("container_definitions", []),
            task_role_arn=data.get("task_role_arn"),
            execution_role_arn=data.get("execution_role_arn"),
            network_mode=data.get("network_mode", "bridge"),
            cpu=data.get("cpu", "256"),
            memory=data.get("memory", "512"),
            requires_compatibilities=data.get("requires_compatibilities")
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/ecs/task-definitions/<path:task_def>")
@login_required
def api_describe_task_definition(task_def):
    try:
        return jsonify(get_ecs_service().describe_task_definition(task_def))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/ecs/clusters/<cluster_name>/tasks")
@login_required
def api_run_task(cluster_name):
    try:
        data = request.get_json() or {}
        return jsonify(get_ecs_service().run_task(
            cluster=cluster_name,
            task_definition=data.get("task_definition"),
            count=data.get("count", 1),
            launch_type=data.get("launch_type", "EC2"),
            overrides=data.get("overrides"),
            network_configuration=data.get("network_configuration")
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/ecs/clusters/<cluster_name>/tasks/<task_id>")
@login_required
def api_stop_task(cluster_name, task_id):
    try:
        return jsonify(get_ecs_service().stop_task(cluster_name, task_id))
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# ECR API - Extended
# ============================================

@admin.post("/api/ecr/repositories")
@login_required
def api_create_repository():
    try:
        data = request.get_json() or {}
        return jsonify(get_ecr_service().create_repository(
            repository_name=data.get("name"),
            image_tag_mutability=data.get("image_tag_mutability", "MUTABLE"),
            scan_on_push=data.get("scan_on_push", False)
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/ecr/repositories/<repository_name>")
@login_required
def api_delete_repository(repository_name):
    try:
        data = request.get_json() or {}
        return jsonify(get_ecr_service().delete_repository(
            repository_name=repository_name,
            force=data.get("force", False)
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/ecr/repositories/<repository_name>/images")
@login_required
def api_delete_images(repository_name):
    try:
        data = request.get_json() or {}
        return jsonify(get_ecr_service().batch_delete_image(
            repository_name=repository_name,
            image_ids=data.get("image_ids", [])
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/ecr/auth")
@login_required
def api_get_auth_token():
    try:
        return jsonify(get_ecr_service().get_authorization_token())
    except Exception as exc:
        return handle_service_error(exc)


# ============================================
# CloudFormation API - Extended
# ============================================

@admin.post("/api/cloudformation/stacks")
@login_required
def api_create_stack():
    try:
        data = request.get_json() or {}
        return jsonify(get_cloudformation_service().create_stack(
            stack_name=data.get("name"),
            template_body=data.get("template_body"),
            template_url=data.get("template_url"),
            parameters=data.get("parameters"),
            capabilities=data.get("capabilities"),
            tags=data.get("tags")
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.delete("/api/cloudformation/stacks/<stack_name>")
@login_required
def api_delete_stack(stack_name):
    try:
        return jsonify(get_cloudformation_service().delete_stack(stack_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/cloudformation/stacks/<stack_name>/template")
@login_required
def api_get_template(stack_name):
    try:
        return jsonify(get_cloudformation_service().get_template(stack_name))
    except Exception as exc:
        return handle_service_error(exc)


@admin.post("/api/cloudformation/validate")
@login_required
def api_validate_template():
    try:
        data = request.get_json() or {}
        return jsonify(get_cloudformation_service().validate_template(
            template_body=data.get("template_body"),
            template_url=data.get("template_url")
        ))
    except Exception as exc:
        return handle_service_error(exc)


@admin.get("/api/cloudformation/exports")
@login_required
def api_list_exports():
    try:
        return jsonify(get_cloudformation_service().list_exports())
    except Exception as exc:
        return handle_service_error(exc)


# Register blueprint
app.register_blueprint(admin)
