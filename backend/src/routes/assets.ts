import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { query } from '../db/pool.js';
import { extractBearerUser } from './auth.js';
import { uploadImageAsset } from '../services/storage.js';

const ALLOWED_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);

export async function registerAssetRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/assets/upload', async (req, reply) => {
    const user = extractBearerUser(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });

    const data = await req.file();
    if (!data) return reply.code(400).send({ error: 'Image file is required' });

    if (!ALLOWED_MIMES.has(data.mimetype)) {
      return reply.code(400).send({ error: `Unsupported image type: ${data.mimetype}` });
    }

    const buffer = await data.toBuffer();
    const boardIdField = data.fields.boardId;
    const boardId =
      boardIdField && 'value' in boardIdField && typeof boardIdField.value === 'string'
        ? boardIdField.value
        : undefined;

    const uploaded = await uploadImageAsset(buffer, data.mimetype, boardId);
    const assetId = randomUUID();

    await query(
      `INSERT INTO assets (id, board_id, uploader_id, storage_provider, object_key, public_url, mime_type, size_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        assetId,
        boardId ?? null,
        user.id,
        uploaded.provider,
        uploaded.objectKey,
        uploaded.publicUrl,
        uploaded.mimeType,
        uploaded.sizeBytes,
      ],
    );

    return {
      assetId,
      url: uploaded.publicUrl,
      provider: uploaded.provider,
      mimeType: uploaded.mimeType,
      sizeBytes: uploaded.sizeBytes,
    };
  });
}
