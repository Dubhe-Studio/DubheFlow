import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { runMigrations } from './db/migrate.js';
import { createHocuspocusServer } from './collab/hocuspocus.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerBoardRoutes } from './routes/boards.js';
import { registerBranchRoutes } from './routes/branches.js';
import { registerAssetRoutes } from './routes/assets.js';

async function bootstrap() {
  await runMigrations();

  const app = Fastify({ logger: true });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  await app.register(multipart, {
    limits: {
      fileSize: 15 * 1024 * 1024, // 15 MB per image upload
    },
  });

  // Serve local fallback uploads if S3/OSS/R2 is not configured
  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  await mkdir(uploadsDir, { recursive: true });
  await app.register(fastifyStatic, {
    root: uploadsDir,
    prefix: '/uploads/',
    decorateReply: false,
  });

  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'dubheflow',
    timestamp: new Date().toISOString(),
  }));

  await registerAuthRoutes(app);
  await registerAdminRoutes(app);
  await registerBoardRoutes(app);
  await registerBranchRoutes(app);
  await registerAssetRoutes(app);

  // Serve built Vue SPA in production / Docker container
  const frontendDist = path.resolve(process.cwd(), '../frontend/dist');
  if (existsSync(frontendDist)) {
    await app.register(fastifyStatic, {
      root: frontendDist,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/collab')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  // Attach Hocuspocus Yjs collaboration over WebSocket at /collab
  const hocuspocus = createHocuspocusServer();
  const wss = new WebSocketServer({ noServer: true });

  app.server.on('upgrade', (request, socket, head) => {
    if (request.url && request.url.startsWith('/collab')) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        hocuspocus.handleConnection(ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  await app.listen({ port: config.port, host: config.host });
  app.log.info(`DubheFlow server running on http://${config.host}:${config.port}`);
}

bootstrap().catch((err) => {
  console.error('Failed to start DubheFlow backend:', err);
  process.exit(1);
});
