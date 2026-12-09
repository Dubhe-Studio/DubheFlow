import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../config.js';

export interface UploadedAssetResult {
  provider: 's3' | 'local';
  objectKey: string;
  publicUrl: string;
  mimeType: string;
  sizeBytes: number;
}

let s3Client: S3Client | null = null;

function getS3Client(): S3Client | null {
  if (!config.s3.bucket || !config.s3.accessKeyId || !config.s3.secretAccessKey) {
    return null;
  }
  if (!s3Client) {
    s3Client = new S3Client({
      region: config.s3.region,
      endpoint: config.s3.endpoint || undefined,
      forcePathStyle: config.s3.forcePathStyle,
      credentials: {
        accessKeyId: config.s3.accessKeyId,
        secretAccessKey: config.s3.secretAccessKey,
      },
    });
  }
  return s3Client;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

export async function uploadImageAsset(
  buffer: Buffer,
  mimeType: string,
  boardId?: string,
): Promise<UploadedAssetResult> {
  const ext = MIME_TO_EXT[mimeType] ?? 'bin';
  const objectKey = `boards/${boardId ?? 'shared'}/${Date.now()}-${randomUUID()}.${ext}`;
  const client = getS3Client();

  if (client) {
    await client.send(
      new PutObjectCommand({
        Bucket: config.s3.bucket,
        Key: objectKey,
        Body: buffer,
        ContentType: mimeType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );

    const publicUrl = config.s3.publicBaseUrl
      ? `${config.s3.publicBaseUrl}/${objectKey}`
      : config.s3.endpoint
        ? `${config.s3.endpoint.replace(/\/$/, '')}/${config.s3.bucket}/${objectKey}`
        : `https://${config.s3.bucket}.s3.${config.s3.region}.amazonaws.com/${objectKey}`;

    return {
      provider: 's3',
      objectKey,
      publicUrl,
      mimeType,
      sizeBytes: buffer.byteLength,
    };
  }

  // Local fallback for frictionless local development
  const localDir = path.resolve(process.cwd(), 'uploads', path.dirname(objectKey));
  await mkdir(localDir, { recursive: true });
  const targetPath = path.resolve(process.cwd(), 'uploads', objectKey);
  await writeFile(targetPath, buffer);

  return {
    provider: 'local',
    objectKey,
    publicUrl: `/uploads/${objectKey}`,
    mimeType,
    sizeBytes: buffer.byteLength,
  };
}
