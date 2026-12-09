import type { FastifyInstance } from 'fastify';
import { extractBearerUser } from './auth.js';
import { getGitHubOAuthConfig, saveGitHubOAuthConfig } from '../services/auth.js';

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/admin/settings/github-oauth', async (req, reply) => {
    const user = extractBearerUser(req);
    if (!user || user.role !== 'admin') {
      return reply.code(403).send({ error: 'Administrator privileges required' });
    }
    const cfg = await getGitHubOAuthConfig();
    return {
      enabled: cfg.enabled,
      clientId: cfg.clientId,
      clientSecretConfigured: Boolean(cfg.clientSecret),
      callbackUrl: cfg.callbackUrl,
    };
  });

  app.put('/api/admin/settings/github-oauth', async (req, reply) => {
    const user = extractBearerUser(req);
    if (!user || user.role !== 'admin') {
      return reply.code(403).send({ error: 'Administrator privileges required' });
    }

    const body = req.body as {
      enabled?: boolean;
      clientId?: string;
      clientSecret?: string;
      callbackUrl?: string;
    };
    const current = await getGitHubOAuthConfig();
    const updated = await saveGitHubOAuthConfig({
      enabled: body.enabled ?? current.enabled,
      clientId: (body.clientId ?? current.clientId).trim(),
      clientSecret:
        body.clientSecret && body.clientSecret.trim().length > 0
          ? body.clientSecret.trim()
          : current.clientSecret,
      callbackUrl: (body.callbackUrl ?? current.callbackUrl).trim(),
    });

    return {
      enabled: updated.enabled,
      clientId: updated.clientId,
      clientSecretConfigured: Boolean(updated.clientSecret),
      callbackUrl: updated.callbackUrl,
    };
  });
}
