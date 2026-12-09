import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import {
  AuthUser,
  getGitHubOAuthConfig,
  hashPassword,
  signToken,
  verifyPassword,
  verifyToken,
} from '../services/auth.js';

export function extractBearerUser(req: FastifyRequest): AuthUser | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return verifyToken(header.slice(7).trim());
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/auth/providers', async () => {
    const gh = await getGitHubOAuthConfig();
    return {
      github: {
        enabled: Boolean(gh.enabled && gh.clientId && gh.clientSecret),
      },
    };
  });

  app.post('/api/auth/register', async (req, reply) => {
    const body = req.body as { email?: string; password?: string; name?: string };
    const email = body.email?.trim().toLowerCase();
    const password = body.password ?? '';
    const name = body.name?.trim() || email?.split('@')[0] || 'User';

    if (!email || !email.includes('@') || password.length < 6) {
      return reply.code(400).send({ error: 'Valid email and password (min 6 chars) are required' });
    }

    const exists = await query(`SELECT id FROM users WHERE email = $1`, [email]);
    if (exists.rowCount && exists.rowCount > 0) {
      return reply.code(409).send({ error: 'Email already registered' });
    }

    const id = randomUUID();
    const passwordHash = hashPassword(password);
    await query(
      `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, 'user')`,
      [id, email, name, passwordHash],
    );

    const user: AuthUser = { id, email, name, role: 'user', avatarUrl: null };
    return { token: signToken(user), user };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = req.body as { email?: string; password?: string };
    const email = body.email?.trim().toLowerCase();
    const password = body.password ?? '';

    if (!email || !password) {
      return reply.code(400).send({ error: 'Email and password are required' });
    }

    const res = await query<{
      id: string;
      email: string;
      name: string;
      role: 'admin' | 'user';
      avatar_url: string | null;
      password_hash: string | null;
    }>(`SELECT id, email, name, role, avatar_url, password_hash FROM users WHERE email = $1`, [email]);

    const row = res.rows[0];
    if (!row || !verifyPassword(password, row.password_hash)) {
      return reply.code(401).send({ error: 'Invalid credentials' });
    }

    const user: AuthUser = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      avatarUrl: row.avatar_url,
    };
    return { token: signToken(user), user };
  });

  app.get('/api/auth/me', async (req, reply) => {
    const tokenUser = extractBearerUser(req);
    if (!tokenUser) return reply.code(401).send({ error: 'Unauthorized' });

    const res = await query<{
      id: string;
      email: string;
      name: string;
      role: 'admin' | 'user';
      avatar_url: string | null;
    }>(`SELECT id, email, name, role, avatar_url FROM users WHERE id = $1`, [tokenUser.id]);

    const row = res.rows[0];
    if (!row) return reply.code(401).send({ error: 'User not found' });

    return {
      user: {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        avatarUrl: row.avatar_url,
      },
    };
  });

  // Dynamic GitHub OAuth flow configured by admin
  app.get('/api/auth/github', async (_req, reply) => {
    const gh = await getGitHubOAuthConfig();
    if (!gh.enabled || !gh.clientId || !gh.clientSecret) {
      return reply.code(503).send({ error: 'GitHub OAuth is not enabled by administrator' });
    }
    const params = new URLSearchParams({
      client_id: gh.clientId,
      redirect_uri: gh.callbackUrl,
      scope: 'read:user user:email',
    });
    return reply.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`);
  });

  app.get('/api/auth/github/callback', async (req, reply) => {
    const { code } = req.query as { code?: string };
    const gh = await getGitHubOAuthConfig();
    if (!gh.enabled || !gh.clientId || !gh.clientSecret || !code) {
      return reply.code(400).send({ error: 'Invalid GitHub OAuth callback' });
    }

    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: gh.clientId,
        client_secret: gh.clientSecret,
        code,
        redirect_uri: gh.callbackUrl,
      }),
    });
    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return reply.code(401).send({ error: 'Failed to exchange GitHub OAuth token' });
    }

    const ghUserRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'DubheFlow',
      },
    });
    const ghUser = (await ghUserRes.json()) as {
      id: number;
      login: string;
      name?: string;
      email?: string;
      avatar_url?: string;
    };

    const githubId = String(ghUser.id);
    const email = (ghUser.email || `${ghUser.login}@users.noreply.github.com`).toLowerCase();
    const displayName = ghUser.name || ghUser.login;

    let userRow = (
      await query<{
        id: string;
        email: string;
        name: string;
        role: 'admin' | 'user';
        avatar_url: string | null;
      }>(`SELECT id, email, name, role, avatar_url FROM users WHERE github_id = $1 OR email = $2 LIMIT 1`, [
        githubId,
        email,
      ])
    ).rows[0];

    if (!userRow) {
      const id = randomUUID();
      await query(
        `INSERT INTO users (id, email, name, avatar_url, role, github_id)
         VALUES ($1, $2, $3, $4, 'user', $5)`,
        [id, email, displayName, ghUser.avatar_url ?? null, githubId],
      );
      userRow = {
        id,
        email,
        name: displayName,
        role: 'user',
        avatar_url: ghUser.avatar_url ?? null,
      };
    } else {
      await query(
        `UPDATE users SET github_id = $1, avatar_url = COALESCE($2, avatar_url), updated_at = NOW() WHERE id = $3`,
        [githubId, ghUser.avatar_url ?? null, userRow.id],
      );
    }

    const token = signToken({
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      avatarUrl: userRow.avatar_url,
    });

    return reply.redirect(`${config.publicBaseUrl}/?oauth_token=${encodeURIComponent(token)}`);
  });
}
