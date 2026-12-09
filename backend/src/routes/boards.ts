import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { CURRENT_SCHEMA_VERSION, isValidPermissionTier } from '@dubheflow/shared';
import { query } from '../db/pool.js';
import { extractBearerUser } from './auth.js';
import { resolveBoardAccess } from '../services/branch.js';

export async function registerBoardRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/boards', async (req) => {
    const user = extractBearerUser(req);
    const res = await query<{
      id: string;
      title: string;
      description: string;
      owner_id: string;
      owner_name: string;
      default_permission: string;
      default_branch_id: string;
      updated_at: string;
    }>(
      `SELECT b.id, b.title, b.description, b.owner_id, u.name AS owner_name,
              b.default_permission, br.id AS default_branch_id, b.updated_at
       FROM boards b
       JOIN users u ON u.id = b.owner_id
       LEFT JOIN board_branches br ON br.board_id = b.id AND br.is_default = TRUE
       ORDER BY b.updated_at DESC`,
    );

    const boards = await Promise.all(
      res.rows.map(async (row) => {
        const access = await resolveBoardAccess(row.id, user?.id ?? null, user?.role);
        return {
          ...row,
          effectivePermission: access?.tier ?? row.default_permission,
          capabilities: access?.capabilities,
        };
      }),
    );

    return { boards };
  });

  app.post('/api/boards', async (req, reply) => {
    const user = extractBearerUser(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });

    const body = req.body as { title?: string; description?: string; defaultPermission?: string };
    const title = body.title?.trim() || 'Untitled Board';
    const description = body.description?.trim() || '';
    const defaultPermission = isValidPermissionTier(body.defaultPermission)
      ? body.defaultPermission
      : 'read';

    const boardId = randomUUID();
    const branchId = randomUUID();

    await query(
      `INSERT INTO boards (id, title, description, owner_id, default_permission, schema_version)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [boardId, title, description, user.id, defaultPermission, CURRENT_SCHEMA_VERSION],
    );

    await query(
      `INSERT INTO board_branches (id, board_id, name, is_default, created_by)
       VALUES ($1, $2, 'main', TRUE, $3)`,
      [branchId, boardId, user.id],
    );

    return {
      board: {
        id: boardId,
        title,
        description,
        owner_id: user.id,
        default_permission: defaultPermission,
        default_branch_id: branchId,
      },
    };
  });

  app.get('/api/boards/:boardId', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const user = extractBearerUser(req);
    const access = await resolveBoardAccess(boardId, user?.id ?? null, user?.role);
    if (!access) return reply.code(404).send({ error: 'Board not found' });

    const boardRes = await query(
      `SELECT b.id, b.title, b.description, b.owner_id, b.default_permission, b.schema_version,
              u.name AS owner_name, b.created_at, b.updated_at
       FROM boards b
       JOIN users u ON u.id = b.owner_id
       WHERE b.id = $1`,
      [boardId],
    );

    const branchesRes = await query(
      `SELECT br.id, br.name, br.is_default, br.parent_branch_id, br.created_by,
              u.name AS creator_name, br.created_at, br.updated_at
       FROM board_branches br
       JOIN users u ON u.id = br.created_by
       WHERE br.board_id = $1
       ORDER BY br.is_default DESC, br.created_at ASC`,
      [boardId],
    );

    return {
      board: boardRes.rows[0],
      branches: branchesRes.rows,
      access,
    };
  });

  app.patch('/api/boards/:boardId', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const user = extractBearerUser(req);
    const access = await resolveBoardAccess(boardId, user?.id ?? null, user?.role);
    if (!access || !access.capabilities.canEditMain) {
      return reply.code(403).send({ error: 'Edit permission required' });
    }

    const body = req.body as { title?: string; description?: string; defaultPermission?: string };
    const fields: string[] = [];
    const values: unknown[] = [];

    if (body.title !== undefined) {
      values.push(body.title.trim() || 'Untitled Board');
      fields.push(`title = $${values.length}`);
    }
    if (body.description !== undefined) {
      values.push(body.description.trim());
      fields.push(`description = $${values.length}`);
    }
    if (body.defaultPermission !== undefined && isValidPermissionTier(body.defaultPermission)) {
      if (!access.capabilities.canManageMembers) {
        return reply.code(403).send({ error: 'Only board owner can update default permission' });
      }
      values.push(body.defaultPermission);
      fields.push(`default_permission = $${values.length}`);
    }

    if (fields.length > 0) {
      values.push(boardId);
      await query(
        `UPDATE boards SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${values.length}`,
        values,
      );
    }

    return { ok: true };
  });

  app.get('/api/boards/:boardId/permissions', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const user = extractBearerUser(req);
    const access = await resolveBoardAccess(boardId, user?.id ?? null, user?.role);
    if (!access) return reply.code(404).send({ error: 'Board not found' });

    const membersRes = await query(
      `SELECT bp.user_id, bp.permission, u.email, u.name, u.avatar_url
       FROM board_permissions bp
       JOIN users u ON u.id = bp.user_id
       WHERE bp.board_id = $1
       ORDER BY u.name ASC`,
      [boardId],
    );
    return { members: membersRes.rows };
  });

  app.put('/api/boards/:boardId/permissions', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const user = extractBearerUser(req);
    const access = await resolveBoardAccess(boardId, user?.id ?? null, user?.role);
    if (!access || !access.capabilities.canManageMembers) {
      return reply.code(403).send({ error: 'Owner permission required to manage collaborators' });
    }

    const body = req.body as { email?: string; permission?: string };
    const email = body.email?.trim().toLowerCase();
    if (!email || !isValidPermissionTier(body.permission)) {
      return reply.code(400).send({ error: 'Valid email and permission (read | fork | edit) required' });
    }

    const targetRes = await query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]);
    const target = targetRes.rows[0];
    if (!target) {
      return reply.code(404).send({ error: 'User with that email not found' });
    }

    await query(
      `INSERT INTO board_permissions (board_id, user_id, permission, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (board_id, user_id) DO UPDATE SET permission = $3, updated_at = NOW()`,
      [boardId, target.id, body.permission],
    );

    return { ok: true };
  });

  app.delete('/api/boards/:boardId/permissions/:userId', async (req, reply) => {
    const { boardId, userId } = req.params as { boardId: string; userId: string };
    const user = extractBearerUser(req);
    const access = await resolveBoardAccess(boardId, user?.id ?? null, user?.role);
    if (!access || !access.capabilities.canManageMembers) {
      return reply.code(403).send({ error: 'Owner permission required' });
    }

    await query(`DELETE FROM board_permissions WHERE board_id = $1 AND user_id = $2`, [boardId, userId]);
    return { ok: true };
  });

  app.post('/api/boards/:boardId/snapshots', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const user = extractBearerUser(req);
    const access = await resolveBoardAccess(boardId, user?.id ?? null, user?.role);
    if (!access || !user) return reply.code(403).send({ error: 'Forbidden' });

    const { branchId } = (req.body as { branchId?: string }) ?? {};
    const branchRes = await query<{ id: string; yjs_state: Buffer | null; snapshot_json: unknown }>(
      `SELECT id, yjs_state, snapshot_json FROM board_branches WHERE id = $1 AND board_id = $2`,
      [branchId, boardId],
    );
    const branch = branchRes.rows[0];
    if (!branch) return reply.code(404).send({ error: 'Branch not found' });

    const snapshotId = randomUUID();
    await query(
      `INSERT INTO board_snapshots (id, board_id, branch_id, schema_version, yjs_state, elements_json, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [
        snapshotId,
        boardId,
        branch.id,
        CURRENT_SCHEMA_VERSION,
        branch.yjs_state ?? Buffer.alloc(0),
        JSON.stringify(branch.snapshot_json ?? []),
        user.id,
      ],
    );
    return { snapshotId };
  });
}
