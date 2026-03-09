import { S3Client, ListBucketsCommand } from '@aws-sdk/client-s3';
import { SQSClient, ListQueuesCommand } from '@aws-sdk/client-sqs';
import { DynamoDBClient, ListTablesCommand } from '@aws-sdk/client-dynamodb';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class LocalstackService extends BaseService {
  name = 'LocalStack';
  private endpoint: string;
  private region: string;

  constructor() {
    super();
    this.endpoint = process.env.LOCALSTACK_ENDPOINT || 'http://localstack:4566';
    this.region = process.env.LOCALSTACK_REGION || 'us-east-1';
  }

  private getCredentials() {
    return {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'test',
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'test',
    };
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const config = {
          endpoint: this.endpoint,
          region: this.region,
          credentials: this.getCredentials(),
        };

        // S3 Buckets
        const s3 = new S3Client(config);
        const s3Result = await s3.send(new ListBucketsCommand({}));

        // SQS Queues
        const sqs = new SQSClient(config);
        const sqsResult = await sqs.send(new ListQueuesCommand({}));

        // DynamoDB Tables
        const dynamodb = new DynamoDBClient(config);
        const dynamoResult = await dynamodb.send(new ListTablesCommand({}));

        return {
          s3: {
            buckets: s3Result.Buckets?.map((b) => b.Name) || [],
          },
          sqs: {
            queues: sqsResult.QueueUrls || [],
          },
          dynamodb: {
            tables: dynamoResult.TableNames || [],
          },
          endpoint: this.endpoint,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    }
  }
}
