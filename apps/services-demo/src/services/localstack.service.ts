import axios from 'axios';
import {
  APIGatewayClient,
  GetResourcesCommand,
  GetRestApisCommand,
  GetStagesCommand,
} from '@aws-sdk/client-api-gateway';
import {
  CloudWatchLogsClient,
  DescribeLogGroupsCommand,
  DescribeLogStreamsCommand,
  FilterLogEventsCommand,
  GetLogEventsCommand,
} from '@aws-sdk/client-cloudwatch-logs';
import {
  CreateTableCommand,
  DeleteItemCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  ListTablesCommand,
  PutItemCommand,
  ScanCommand,
} from '@aws-sdk/client-dynamodb';
import { CreateUserCommand, IAMClient, ListPoliciesCommand, ListRolesCommand, ListUsersCommand, CreateRoleCommand } from '@aws-sdk/client-iam';
import {
  GetFunctionCommand,
  GetFunctionConfigurationCommand,
  InvokeCommand,
  LambdaClient,
  ListFunctionsCommand,
  UpdateFunctionConfigurationCommand,
} from '@aws-sdk/client-lambda';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  GetBucketPolicyCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  CreateTopicCommand,
  DeleteTopicCommand,
  ListSubscriptionsByTopicCommand,
  ListTopicsCommand,
  PublishCommand,
  SNSClient,
  SubscribeCommand,
} from '@aws-sdk/client-sns';
import {
  CreateQueueCommand,
  DeleteQueueCommand,
  GetQueueAttributesCommand,
  ListQueuesCommand,
  PurgeQueueCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { z } from 'zod';
import { BaseService, ServiceInvocationError } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { jsonSchema, numberish } from '../utils/schema.js';

export class LocalstackService extends BaseService {
  id = 'localstack';
  name = 'LocalStack';
  description = 'Toolkit AWS local cobrindo S3, SQS, SNS, DynamoDB, Lambda, IAM, API Gateway e CloudWatch.';
  category = 'aws' as const;
  private endpoint: string;
  private region: string;

  constructor() {
    super();
    this.endpoint = process.env.LOCALSTACK_ENDPOINT || 'http://localstack:4566';
    this.region = process.env.LOCALSTACK_REGION || 'us-east-1';

    this.setOperations([
      {
        id: 'health',
        capability: 'diagnostics',
        title: 'Health',
        description: 'Retorna a saude interna do LocalStack.',
        handler: async () => (await axios.get(`${this.endpoint}/_localstack/health`, { timeout: 5000 })).data,
      },
      {
        id: 's3.listBuckets',
        capability: 'aws',
        title: 'S3 List Buckets',
        description: 'Lista buckets S3 do LocalStack.',
        handler: async () => {
          const result = await this.s3().send(new ListBucketsCommand({}));
          return { buckets: result.Buckets || [] };
        },
      },
      {
        id: 's3.createBucket',
        capability: 'aws',
        title: 'S3 Create Bucket',
        description: 'Cria um bucket S3.',
        dangerous: true,
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({ bucket: z.string().min(3), confirm: z.boolean() }),
        handler: async ({ body }) => {
          await this.s3().send(new CreateBucketCommand({ Bucket: body.bucket as string }));
          return { ok: true, bucket: body.bucket };
        },
      },
      {
        id: 's3.deleteBucket',
        capability: 'aws',
        title: 'S3 Delete Bucket',
        description: 'Remove um bucket vazio.',
        dangerous: true,
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({ bucket: z.string().min(3), confirm: z.boolean() }),
        handler: async ({ body }) => {
          await this.s3().send(new DeleteBucketCommand({ Bucket: body.bucket as string }));
          return { ok: true, bucket: body.bucket };
        },
      },
      {
        id: 's3.listObjects',
        capability: 'aws',
        title: 'S3 List Objects',
        description: 'Lista objetos de um bucket S3.',
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'prefix', label: 'Prefix', type: 'text' },
          ],
        },
        schema: z.object({ bucket: z.string().min(3), prefix: z.string().optional() }),
        handler: async ({ body }) => {
          const result = await this.s3().send(
            new ListObjectsV2Command({
              Bucket: body.bucket as string,
              Prefix: body.prefix as string | undefined,
            })
          );
          return { bucket: body.bucket, objects: result.Contents || [] };
        },
      },
      {
        id: 's3.uploadObject',
        capability: 'aws',
        title: 'S3 Upload Object',
        description: 'Faz upload de um objeto para um bucket S3.',
        dangerous: true,
        input: {
          contentType: 'multipart',
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'key', label: 'Object Key', type: 'text', required: true },
            { name: 'file', label: 'File', type: 'file', required: true },
            { name: 'contentType', label: 'Content Type', type: 'text' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          key: z.string().min(1),
          contentType: z.string().optional(),
          confirm: z.boolean(),
        }),
        handler: async ({ body, files }) => {
          const file = files.file?.[0];
          if (!file) {
            throw new ServiceInvocationError('validation_error', 'Missing multipart file field "file"', 400);
          }
          await this.s3().send(
            new PutObjectCommand({
              Bucket: body.bucket as string,
              Key: body.key as string,
              Body: file.buffer,
              ContentType: (body.contentType as string) || file.mimetype,
            })
          );
          return { ok: true, bucket: body.bucket, key: body.key, size: file.size };
        },
      },
      {
        id: 's3.deleteObject',
        capability: 'aws',
        title: 'S3 Delete Object',
        description: 'Remove um objeto S3.',
        dangerous: true,
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'key', label: 'Object Key', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({ bucket: z.string().min(3), key: z.string().min(1), confirm: z.boolean() }),
        handler: async ({ body }) => {
          await this.s3().send(new DeleteObjectCommand({ Bucket: body.bucket as string, Key: body.key as string }));
          return { ok: true, bucket: body.bucket, key: body.key };
        },
      },
      {
        id: 's3.getBucketPolicy',
        capability: 'aws',
        title: 'S3 Get Bucket Policy',
        description: 'Le a policy de um bucket S3.',
        input: {
          fields: [{ name: 'bucket', label: 'Bucket', type: 'text', required: true }],
        },
        schema: z.object({ bucket: z.string().min(3) }),
        handler: async ({ body }) => {
          const result = await this.s3().send(new GetBucketPolicyCommand({ Bucket: body.bucket as string }));
          return { bucket: body.bucket, policy: result.Policy ? JSON.parse(result.Policy) : null };
        },
      },
      {
        id: 's3.setBucketPolicy',
        capability: 'aws',
        title: 'S3 Set Bucket Policy',
        description: 'Atualiza a policy de um bucket S3.',
        dangerous: true,
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'policy', label: 'Policy JSON', type: 'json', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          policy: jsonSchema(z.record(z.string(), z.unknown())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.s3().send(
            new PutBucketPolicyCommand({
              Bucket: body.bucket as string,
              Policy: JSON.stringify(body.policy),
            })
          );
          return { ok: true, bucket: body.bucket };
        },
      },
      {
        id: 'sqs.listQueues',
        capability: 'aws',
        title: 'SQS List Queues',
        description: 'Lista filas SQS.',
        handler: async () => this.sqs().send(new ListQueuesCommand({})),
      },
      {
        id: 'sqs.createQueue',
        capability: 'aws',
        title: 'SQS Create Queue',
        description: 'Cria uma fila SQS.',
        dangerous: true,
        input: {
          fields: [
            { name: 'queue', label: 'Queue Name', type: 'text', required: true },
            { name: 'attributes', label: 'Attributes JSON', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          queue: z.string().min(1),
          attributes: jsonSchema(z.record(z.string(), z.string())).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.sqs().send(
            new CreateQueueCommand({
              QueueName: body.queue as string,
              Attributes: body.attributes as Record<string, string>,
            })
          ),
      },
      {
        id: 'sqs.deleteQueue',
        capability: 'aws',
        title: 'SQS Delete Queue',
        description: 'Remove uma fila SQS usando QueueUrl.',
        dangerous: true,
        input: {
          fields: [
            { name: 'queueUrl', label: 'Queue URL', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({ queueUrl: z.string().url(), confirm: z.boolean() }),
        handler: async ({ body }) =>
          this.sqs().send(new DeleteQueueCommand({ QueueUrl: body.queueUrl as string })),
      },
      {
        id: 'sqs.getQueueAttributes',
        capability: 'aws',
        title: 'SQS Get Queue Attributes',
        description: 'Retorna atributos de uma fila SQS.',
        input: {
          fields: [{ name: 'queueUrl', label: 'Queue URL', type: 'text', required: true }],
        },
        schema: z.object({ queueUrl: z.string().url() }),
        handler: async ({ body }) =>
          this.sqs().send(
            new GetQueueAttributesCommand({
              QueueUrl: body.queueUrl as string,
              AttributeNames: ['All'],
            })
          ),
      },
      {
        id: 'sqs.sendMessage',
        capability: 'aws',
        title: 'SQS Send Message',
        description: 'Publica uma mensagem em uma fila.',
        dangerous: true,
        input: {
          fields: [
            { name: 'queueUrl', label: 'Queue URL', type: 'text', required: true },
            { name: 'body', label: 'Message Body', type: 'textarea', required: true },
            { name: 'delaySeconds', label: 'Delay Seconds', type: 'number', defaultValue: 0 },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          queueUrl: z.string().url(),
          body: z.string().min(1),
          delaySeconds: numberish(0).optional().default(0),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.sqs().send(
            new SendMessageCommand({
              QueueUrl: body.queueUrl as string,
              MessageBody: body.body as string,
              DelaySeconds: body.delaySeconds as number,
            })
          ),
      },
      {
        id: 'sqs.receiveMessages',
        capability: 'aws',
        title: 'SQS Receive Messages',
        description: 'Le mensagens sem exclui-las.',
        input: {
          fields: [
            { name: 'queueUrl', label: 'Queue URL', type: 'text', required: true },
            { name: 'maxMessages', label: 'Max Messages', type: 'number', defaultValue: 10 },
          ],
        },
        schema: z.object({
          queueUrl: z.string().url(),
          maxMessages: numberish(1, 10).optional().default(10),
        }),
        handler: async ({ body }) =>
          this.sqs().send(
            new ReceiveMessageCommand({
              QueueUrl: body.queueUrl as string,
              MaxNumberOfMessages: body.maxMessages as number,
              AttributeNames: ['All'],
              MessageAttributeNames: ['All'],
            })
          ),
      },
      {
        id: 'sqs.purgeQueue',
        capability: 'aws',
        title: 'SQS Purge Queue',
        description: 'Limpa todas as mensagens da fila.',
        dangerous: true,
        input: {
          fields: [
            { name: 'queueUrl', label: 'Queue URL', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({ queueUrl: z.string().url(), confirm: z.boolean() }),
        handler: async ({ body }) =>
          this.sqs().send(new PurgeQueueCommand({ QueueUrl: body.queueUrl as string })),
      },
      {
        id: 'sns.listTopics',
        capability: 'aws',
        title: 'SNS List Topics',
        description: 'Lista topicos SNS.',
        handler: async () => this.sns().send(new ListTopicsCommand({})),
      },
      {
        id: 'sns.createTopic',
        capability: 'aws',
        title: 'SNS Create Topic',
        description: 'Cria um topico SNS.',
        dangerous: true,
        input: {
          fields: [
            { name: 'name', label: 'Topic Name', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({ name: z.string().min(1), confirm: z.boolean() }),
        handler: async ({ body }) => this.sns().send(new CreateTopicCommand({ Name: body.name as string })),
      },
      {
        id: 'sns.deleteTopic',
        capability: 'aws',
        title: 'SNS Delete Topic',
        description: 'Remove um topico SNS.',
        dangerous: true,
        input: {
          fields: [
            { name: 'topicArn', label: 'Topic ARN', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({ topicArn: z.string().min(1), confirm: z.boolean() }),
        handler: async ({ body }) => this.sns().send(new DeleteTopicCommand({ TopicArn: body.topicArn as string })),
      },
      {
        id: 'sns.listSubscriptions',
        capability: 'aws',
        title: 'SNS List Subscriptions',
        description: 'Lista subscriptions de um topico.',
        input: {
          fields: [{ name: 'topicArn', label: 'Topic ARN', type: 'text', required: true }],
        },
        schema: z.object({ topicArn: z.string().min(1) }),
        handler: async ({ body }) =>
          this.sns().send(new ListSubscriptionsByTopicCommand({ TopicArn: body.topicArn as string })),
      },
      {
        id: 'sns.subscribe',
        capability: 'aws',
        title: 'SNS Subscribe',
        description: 'Cria uma subscription em um topico SNS.',
        dangerous: true,
        input: {
          fields: [
            { name: 'topicArn', label: 'Topic ARN', type: 'text', required: true },
            { name: 'protocol', label: 'Protocol', type: 'select', required: true, defaultValue: 'sqs', options: [{ label: 'sqs', value: 'sqs' }, { label: 'email', value: 'email' }, { label: 'http', value: 'http' }, { label: 'https', value: 'https' }, { label: 'lambda', value: 'lambda' }, { label: 'email-json', value: 'email-json' }] },
            { name: 'endpoint', label: 'Endpoint', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          topicArn: z.string().min(1),
          protocol: z.string().min(1),
          endpoint: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.sns().send(
            new SubscribeCommand({
              TopicArn: body.topicArn as string,
              Protocol: body.protocol as string,
              Endpoint: body.endpoint as string,
              ReturnSubscriptionArn: true,
            })
          ),
      },
      {
        id: 'sns.publish',
        capability: 'aws',
        title: 'SNS Publish',
        description: 'Publica mensagem em um topico SNS.',
        dangerous: true,
        input: {
          fields: [
            { name: 'topicArn', label: 'Topic ARN', type: 'text', required: true },
            { name: 'message', label: 'Message', type: 'textarea', required: true },
            { name: 'subject', label: 'Subject', type: 'text' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          topicArn: z.string().min(1),
          message: z.string().min(1),
          subject: z.string().optional(),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.sns().send(
            new PublishCommand({
              TopicArn: body.topicArn as string,
              Message: body.message as string,
              Subject: body.subject as string | undefined,
            })
          ),
      },
      {
        id: 'dynamodb.listTables',
        capability: 'aws',
        title: 'DynamoDB List Tables',
        description: 'Lista tabelas DynamoDB.',
        handler: async () => this.dynamo().send(new ListTablesCommand({})),
      },
      {
        id: 'dynamodb.describeTable',
        capability: 'aws',
        title: 'DynamoDB Describe Table',
        description: 'Retorna detalhes de uma tabela.',
        input: {
          fields: [{ name: 'tableName', label: 'Table Name', type: 'text', required: true }],
        },
        schema: z.object({ tableName: z.string().min(1) }),
        handler: async ({ body }) =>
          this.dynamo().send(new DescribeTableCommand({ TableName: body.tableName as string })),
      },
      {
        id: 'dynamodb.createTable',
        capability: 'aws',
        title: 'DynamoDB Create Table',
        description: 'Cria tabela com chave primaria simples.',
        dangerous: true,
        input: {
          fields: [
            { name: 'tableName', label: 'Table Name', type: 'text', required: true },
            { name: 'partitionKey', label: 'Partition Key', type: 'text', required: true },
            {
              name: 'partitionType',
              label: 'Partition Type',
              type: 'select',
              options: [
                { label: 'S', value: 'S' },
                { label: 'N', value: 'N' },
                { label: 'B', value: 'B' },
              ],
              defaultValue: 'S',
            },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          tableName: z.string().min(1),
          partitionKey: z.string().min(1),
          partitionType: z.enum(['S', 'N', 'B']).default('S'),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.dynamo().send(
            new CreateTableCommand({
              TableName: body.tableName as string,
              AttributeDefinitions: [
                {
                  AttributeName: body.partitionKey as string,
                  AttributeType: body.partitionType as 'S' | 'N' | 'B',
                },
              ],
              KeySchema: [
                {
                  AttributeName: body.partitionKey as string,
                  KeyType: 'HASH',
                },
              ],
              BillingMode: 'PAY_PER_REQUEST',
            })
          ),
      },
      {
        id: 'dynamodb.deleteTable',
        capability: 'aws',
        title: 'DynamoDB Delete Table',
        description: 'Remove uma tabela DynamoDB.',
        dangerous: true,
        input: {
          fields: [
            { name: 'tableName', label: 'Table Name', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({ tableName: z.string().min(1), confirm: z.boolean() }),
        handler: async ({ body }) =>
          this.dynamo().send(new DeleteTableCommand({ TableName: body.tableName as string })),
      },
      {
        id: 'dynamodb.scan',
        capability: 'aws',
        title: 'DynamoDB Scan',
        description: 'Faz scan com limite controlado.',
        input: {
          fields: [
            { name: 'tableName', label: 'Table Name', type: 'text', required: true },
            { name: 'limit', label: 'Limit', type: 'number', defaultValue: 25 },
          ],
        },
        schema: z.object({ tableName: z.string().min(1), limit: numberish(1, 100).optional().default(25) }),
        handler: async ({ body }) =>
          this.dynamo().send(
            new ScanCommand({
              TableName: body.tableName as string,
              Limit: body.limit as number,
            })
          ),
      },
      {
        id: 'dynamodb.putItem',
        capability: 'aws',
        title: 'DynamoDB Put Item',
        description: 'Insere ou substitui um item DynamoDB usando formato AttributeValue.',
        dangerous: true,
        input: {
          fields: [
            { name: 'tableName', label: 'Table Name', type: 'text', required: true },
            { name: 'item', label: 'Item JSON', type: 'json', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          tableName: z.string().min(1),
          item: jsonSchema(z.record(z.string(), z.unknown())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.dynamo().send(
            new PutItemCommand({
              TableName: body.tableName as string,
              Item: body.item as Record<string, never>,
            })
          ),
      },
      {
        id: 'dynamodb.deleteItem',
        capability: 'aws',
        title: 'DynamoDB Delete Item',
        description: 'Remove um item DynamoDB usando a chave no formato AttributeValue.',
        dangerous: true,
        input: {
          fields: [
            { name: 'tableName', label: 'Table Name', type: 'text', required: true },
            { name: 'key', label: 'Key JSON', type: 'json', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          tableName: z.string().min(1),
          key: jsonSchema(z.record(z.string(), z.unknown())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.dynamo().send(
            new DeleteItemCommand({
              TableName: body.tableName as string,
              Key: body.key as Record<string, never>,
            })
          ),
      },
      {
        id: 'lambda.listFunctions',
        capability: 'aws',
        title: 'Lambda List Functions',
        description: 'Lista funcoes Lambda.',
        handler: async () => this.lambda().send(new ListFunctionsCommand({})),
      },
      {
        id: 'lambda.getFunction',
        capability: 'aws',
        title: 'Lambda Get Function',
        description: 'Retorna detalhes de uma funcao Lambda.',
        input: {
          fields: [{ name: 'functionName', label: 'Function Name', type: 'text', required: true }],
        },
        schema: z.object({ functionName: z.string().min(1) }),
        handler: async ({ body }) =>
          this.lambda().send(new GetFunctionCommand({ FunctionName: body.functionName as string })),
      },
      {
        id: 'lambda.invoke',
        capability: 'aws',
        title: 'Lambda Invoke',
        description: 'Invoca uma funcao Lambda com payload opcional.',
        dangerous: true,
        input: {
          fields: [
            { name: 'functionName', label: 'Function Name', type: 'text', required: true },
            { name: 'payload', label: 'Payload JSON', type: 'json', defaultValue: '{}' },
            { name: 'invocationType', label: 'Invocation Type', type: 'select', defaultValue: 'RequestResponse', options: [{ label: 'RequestResponse', value: 'RequestResponse' }, { label: 'Event', value: 'Event' }, { label: 'DryRun', value: 'DryRun' }] },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          functionName: z.string().min(1),
          payload: jsonSchema(z.unknown()).optional().default({}),
          invocationType: z.string().default('RequestResponse'),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const result = await this.lambda().send(
            new InvokeCommand({
              FunctionName: body.functionName as string,
              InvocationType: body.invocationType as 'RequestResponse',
              Payload: Buffer.from(JSON.stringify(body.payload)),
            })
          );

          return {
            statusCode: result.StatusCode,
            executedVersion: result.ExecutedVersion,
            functionError: result.FunctionError,
            payload: result.Payload ? Buffer.from(result.Payload).toString('utf-8') : null,
          };
        },
      },
      {
        id: 'lambda.getFunctionEnvironment',
        capability: 'aws',
        title: 'Lambda Get Function Environment',
        description: 'Le o bloco de environment de uma funcao Lambda.',
        input: {
          fields: [{ name: 'functionName', label: 'Function Name', type: 'text', required: true }],
        },
        schema: z.object({ functionName: z.string().min(1) }),
        handler: async ({ body }) => {
          const result = await this.lambda().send(
            new GetFunctionConfigurationCommand({ FunctionName: body.functionName as string })
          );
          return result.Environment || {};
        },
      },
      {
        id: 'lambda.updateFunctionEnvironment',
        capability: 'aws',
        title: 'Lambda Update Function Environment',
        description: 'Atualiza variaveis de ambiente da funcao Lambda.',
        dangerous: true,
        input: {
          fields: [
            { name: 'functionName', label: 'Function Name', type: 'text', required: true },
            { name: 'variables', label: 'Variables JSON', type: 'json', required: true, placeholder: '{"FOO":"bar"}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          functionName: z.string().min(1),
          variables: jsonSchema(z.record(z.string(), z.string())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.lambda().send(
            new UpdateFunctionConfigurationCommand({
              FunctionName: body.functionName as string,
              Environment: {
                Variables: body.variables as Record<string, string>,
              },
            })
          ),
      },
      {
        id: 'iam.listRoles',
        capability: 'aws',
        title: 'IAM List Roles',
        description: 'Lista roles IAM.',
        handler: async () => this.iam().send(new ListRolesCommand({})),
      },
      {
        id: 'iam.createRole',
        capability: 'aws',
        title: 'IAM Create Role',
        description: 'Cria uma role IAM.',
        dangerous: true,
        input: {
          fields: [
            { name: 'roleName', label: 'Role Name', type: 'text', required: true },
            {
              name: 'assumeRolePolicyDocument',
              label: 'Assume Role Policy JSON',
              type: 'json',
              required: true,
              placeholder: '{"Version":"2012-10-17","Statement":[]}',
            },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          roleName: z.string().min(1),
          assumeRolePolicyDocument: jsonSchema(z.record(z.string(), z.unknown())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.iam().send(
            new CreateRoleCommand({
              RoleName: body.roleName as string,
              AssumeRolePolicyDocument: JSON.stringify(body.assumeRolePolicyDocument),
            })
          ),
      },
      {
        id: 'iam.listUsers',
        capability: 'aws',
        title: 'IAM List Users',
        description: 'Lista usuarios IAM.',
        handler: async () => this.iam().send(new ListUsersCommand({})),
      },
      {
        id: 'iam.createUser',
        capability: 'aws',
        title: 'IAM Create User',
        description: 'Cria um usuario IAM.',
        dangerous: true,
        input: {
          fields: [
            { name: 'userName', label: 'User Name', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({ userName: z.string().min(1), confirm: z.boolean() }),
        handler: async ({ body }) => this.iam().send(new CreateUserCommand({ UserName: body.userName as string })),
      },
      {
        id: 'iam.listPolicies',
        capability: 'aws',
        title: 'IAM List Policies',
        description: 'Lista policies IAM.',
        handler: async () => this.iam().send(new ListPoliciesCommand({ Scope: 'Local' })),
      },
      {
        id: 'apigateway.listApis',
        capability: 'aws',
        title: 'API Gateway List APIs',
        description: 'Lista REST APIs no API Gateway.',
        handler: async () => this.apiGateway().send(new GetRestApisCommand({})),
      },
      {
        id: 'apigateway.getResources',
        capability: 'aws',
        title: 'API Gateway Get Resources',
        description: 'Lista resources de uma API.',
        input: {
          fields: [{ name: 'apiId', label: 'API ID', type: 'text', required: true }],
        },
        schema: z.object({ apiId: z.string().min(1) }),
        handler: async ({ body }) =>
          this.apiGateway().send(new GetResourcesCommand({ restApiId: body.apiId as string })),
      },
      {
        id: 'apigateway.getStages',
        capability: 'aws',
        title: 'API Gateway Get Stages',
        description: 'Lista stages de uma API.',
        input: {
          fields: [{ name: 'apiId', label: 'API ID', type: 'text', required: true }],
        },
        schema: z.object({ apiId: z.string().min(1) }),
        handler: async ({ body }) =>
          this.apiGateway().send(new GetStagesCommand({ restApiId: body.apiId as string })),
      },
      {
        id: 'cloudwatch.listLogGroups',
        capability: 'aws',
        title: 'CloudWatch List Log Groups',
        description: 'Lista log groups do CloudWatch Logs.',
        input: {
          fields: [{ name: 'prefix', label: 'Prefix', type: 'text' }],
        },
        schema: z.object({ prefix: z.string().optional() }),
        handler: async ({ body }) =>
          this.logs().send(
            new DescribeLogGroupsCommand({
              logGroupNamePrefix: body.prefix as string | undefined,
            })
          ),
      },
      {
        id: 'cloudwatch.listLogStreams',
        capability: 'aws',
        title: 'CloudWatch List Log Streams',
        description: 'Lista streams de um log group.',
        input: {
          fields: [{ name: 'groupName', label: 'Group Name', type: 'text', required: true }],
        },
        schema: z.object({ groupName: z.string().min(1) }),
        handler: async ({ body }) =>
          this.logs().send(
            new DescribeLogStreamsCommand({
              logGroupName: body.groupName as string,
              descending: true,
              orderBy: 'LastEventTime',
            })
          ),
      },
      {
        id: 'cloudwatch.getLogEvents',
        capability: 'aws',
        title: 'CloudWatch Get Log Events',
        description: 'Le eventos de um log stream.',
        input: {
          fields: [
            { name: 'groupName', label: 'Group Name', type: 'text', required: true },
            { name: 'streamName', label: 'Stream Name', type: 'text', required: true },
            { name: 'limit', label: 'Limit', type: 'number', defaultValue: 100 },
          ],
        },
        schema: z.object({
          groupName: z.string().min(1),
          streamName: z.string().min(1),
          limit: numberish(1, 200).optional().default(100),
        }),
        handler: async ({ body }) =>
          this.logs().send(
            new GetLogEventsCommand({
              logGroupName: body.groupName as string,
              logStreamName: body.streamName as string,
              limit: body.limit as number,
            })
          ),
      },
      {
        id: 'cloudwatch.filterLogEvents',
        capability: 'aws',
        title: 'CloudWatch Filter Log Events',
        description: 'Filtra eventos de um log group por pattern.',
        input: {
          fields: [
            { name: 'groupName', label: 'Group Name', type: 'text', required: true },
            { name: 'filterPattern', label: 'Filter Pattern', type: 'text' },
            { name: 'limit', label: 'Limit', type: 'number', defaultValue: 100 },
          ],
        },
        schema: z.object({
          groupName: z.string().min(1),
          filterPattern: z.string().optional(),
          limit: numberish(1, 200).optional().default(100),
        }),
        handler: async ({ body }) =>
          this.logs().send(
            new FilterLogEventsCommand({
              logGroupName: body.groupName as string,
              filterPattern: body.filterPattern as string | undefined,
              limit: body.limit as number,
            })
          ),
      },
      {
        id: 'rawHttpRequest',
        capability: 'diagnostics',
        title: 'Raw LocalStack HTTP Request',
        description: 'Executa uma chamada HTTP arbitraria no endpoint do LocalStack para cobrir rotas nao modeladas no toolkit curado.',
        dangerous: true,
        input: {
          fields: [
            {
              name: 'method',
              label: 'HTTP Method',
              type: 'select',
              options: [
                { label: 'GET', value: 'get' },
                { label: 'POST', value: 'post' },
                { label: 'PUT', value: 'put' },
                { label: 'DELETE', value: 'delete' },
              ],
              defaultValue: 'get',
            },
            { name: 'path', label: 'Path', type: 'text', required: true, placeholder: '/_localstack/health' },
            { name: 'headers', label: 'Headers JSON', type: 'json', defaultValue: '{}' },
            { name: 'body', label: 'Body JSON/Text', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          method: z.enum(['get', 'post', 'put', 'delete']).default('get'),
          path: z.string().min(1),
          headers: jsonSchema(z.record(z.string(), z.string())).optional().default({}),
          body: jsonSchema(z.unknown()).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const response = await axios.request({
            method: body.method as 'get' | 'post' | 'put' | 'delete',
            url: `${this.endpoint}${String(body.path).startsWith('/') ? String(body.path) : `/${String(body.path)}`}`,
            headers: body.headers as Record<string, string>,
            data: body.body,
            timeout: 15000,
            validateStatus: () => true,
          });
          return {
            status: response.status,
            headers: response.headers,
            data: response.data,
          };
        },
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [health, s3, sqs, dynamodb] = await Promise.all([
          axios.get(`${this.endpoint}/_localstack/health`, { timeout: 5000 }),
          this.s3().send(new ListBucketsCommand({})),
          this.sqs().send(new ListQueuesCommand({})),
          this.dynamo().send(new ListTablesCommand({})),
        ]);

        return {
          endpoint: this.endpoint,
          services: health.data.services || {},
          s3: { buckets: s3.Buckets?.map((bucket) => bucket.Name) || [] },
          sqs: { queues: sqs.QueueUrls || [] },
          dynamodb: { tables: dynamodb.TableNames || [] },
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }

  private config() {
    return {
      endpoint: this.endpoint,
      region: this.region,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'test',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'test',
      },
    };
  }

  private s3() {
    return new S3Client(this.config());
  }

  private sqs() {
    return new SQSClient(this.config());
  }

  private sns() {
    return new SNSClient(this.config());
  }

  private dynamo() {
    return new DynamoDBClient(this.config());
  }

  private lambda() {
    return new LambdaClient(this.config());
  }

  private iam() {
    return new IAMClient(this.config());
  }

  private apiGateway() {
    return new APIGatewayClient(this.config());
  }

  private logs() {
    return new CloudWatchLogsClient(this.config());
  }
}
