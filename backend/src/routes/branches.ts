import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { query } from '../db/pool.js';
import { extractBearerUser } from './auth.js';
import {
  computeBranchDiff,
  decodeYjsElements,
  mergeBranchStates,
  resolveBoardAccess,
} from '../services/branch.js';

export async function registerBranchRoutes(app: FastifyInstance): Promise<void> {
  // Fork / create a new branch from a parent branch (allowed for 'fork' and 'edit' tiers)
  app.post('/api/boards/:boardId/branches', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const user = extractBearerUser(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });

    const access = await resolveBoardAccess(boardId, user.id, user.role);
    if (!access || !access.capabilities.canForkBranch) {
      return reply.code(403).send({ error: 'Fork or Edit permission required to create a branch' });
    }

    const body = req.body as { name?: string; sourceBranchId?: string };
    const name = body.name?.trim().replace(/[^a-zA-Z0-9/_-]/g, '-');
    if (!name || name === 'main') {
      return reply.code(400).send({ error: 'Valid non-main branch name is required' });
    }

    const sourceRes = await query<{ id: string; yjs_state: Buffer | null; snapshot_json: unknown }>(
      body.sourceBranchId
        ? `SELECT id, yjs_state, snapshot_json FROM board_branches WHERE id = $1 AND board_id = $2`
        : `SELECT id, yjs_state, snapshot_json FROM board_branches WHERE board_id = $1 AND is_default = TRUE`,
      body.sourceBranchId ? [body.sourceBranchId, boardId] : [boardId],
    );
    const source = sourceRes.rows[0];
    if (!source) return reply.code(404).send({ error: 'Source branch not found' });

    const branchId = randomUUID();
    try {
      await query(
        `INSERT INTO board_branches (id, board_id, name, is_default, parent_branch_id, created_by, yjs_state, snapshot_json)
         VALUES ($1, $2, $3, FALSE, $4, $5, $6, $7::jsonb)`,
        [
          branchId,
          boardId,
          name,
          source.id,
          user.id,
          source.yjs_state,
          JSON.stringify(source.snapshot_json ?? []),
        ],
      );
    } catch {
      return reply.code(409).send({ error: 'Branch name already exists on this board' });
    }

    return {
      branch: {
        id: branchId,
        board_id: boardId,
        name,
        is_default: false,
        parent_branch_id: source.id,
        created_by: user.id,
      },
    };
  });

  // List Pull Requests on a board
  app.get('/api/boards/:boardId/prs', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const user = extractBearerUser(req);
    const access = await resolveBoardAccess(boardId, user?.id ?? null, user?.role);
    if (!access) return reply.code(404).send({ error: 'Board not found' });

    const res = await query(
      `SELECT pr.id, pr.title, pr.description, pr.status, pr.diff_summary,
              pr.source_branch_id, sb.name AS source_branch_name,
              pr.target_branch_id, tb.name AS target_branch_name,
              pr.author_id, au.name AS author_name,
              pr.merged_by, mu.name AS merged_by_name,
              pr.created_at, pr.updated_at
       FROM pull_requests pr
       JOIN board_branches sb ON sb.id = pr.source_branch_id
       JOIN board_branches tb ON tb.id = pr.target_branch_id
       JOIN users au ON au.id = pr.author_id
       LEFT JOIN users mu ON mu.id = pr.merged_by
       WHERE pr.board_id = $1
       ORDER BY pr.created_at DESC`,
      [boardId],
    );
    return { pullRequests: res.rows };
  });

  // Open a Pull Request from a forked branch to target branch (usually main)
  app.post('/api/boards/:boardId/prs', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const user = extractBearerUser(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });

    const access = await resolveBoardAccess(boardId, user.id, user.role);
    if (!access || !access.capabilities.canOpenPR) {
      return reply.code(403).send({ error: 'Fork or Edit permission required to open a PR' });
    }

    const body = req.body as {
      sourceBranchId?: string;
      targetBranchId?: string;
      title?: string;
      description?: string;
    };
    if (!body.sourceBranchId || !body.targetBranchId || body.sourceBranchId === body.targetBranchId) {
      return reply.code(400).send({ error: 'Distinct sourceBranchId and targetBranchId are required' });
    }

    const branchesRes = await query<{ id: string; yjs_state: Buffer | null }>(
      `SELECT id, yjs_state FROM board_branches WHERE board_id = $1 AND id IN ($2, $3)`,
      [boardId, body.sourceBranchId, body.targetBranchId],
    );
    const source = branchesRes.rows.find((r) => r.id === body.sourceBranchId);
    const target = branchesRes.rows.find((r) => r.id === body.targetBranchId);
    if (!source || !target) {
      return reply.code(404).send({ error: 'Source or target branch not found' });
    }

    const diffSummary = computeBranchDiff(
      decodeYjsElements(source.yjs_state),
      decodeYjsElements(target.yjs_state),
    );

    const prId = randomUUID();
    await query(
      `INSERT INTO pull_requests (id, board_id, source_branch_id, target_branch_id, title, description, status, author_id, diff_summary)
       VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, $8::jsonb)`,
      [
        prId,
        boardId,
        source.id,
        target.id,
        body.title?.trim() || 'Merge branch changes',
        body.description?.trim() || '',
        user.id,
        JSON.stringify(diffSummary),
      ],
    );

    return { id: prId, diffSummary };
  });

  // Merge an open Pull Request into target branch (requires 'edit' or owner permission)
  app.post('/api/boards/:boardId/prs/:prId/merge', async (req, reply) => {
    const { boardId, prId } = req.params as { boardId: string; prId: string };
    const user = extractBearerUser(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });

    const access = await resolveBoardAccess(boardId, user.id, user.role);
    if (!access || !access.capabilities.canMergePR) {
      return reply.code(403).send({ error: 'Edit or Owner permission required to merge a PR' });
    }

    const prRes = await query<{
      id: string;
      status: string;
      source_branch_id: string;
      target_branch_id: string;
    }>(`SELECT id, status, source_branch_id, target_branch_id FROM pull_requests WHERE id = $1 AND board_id = $2`, [
      prId,
      boardId,
    ]);
    const pr = prRes.rows[0];
    if (!pr || pr.status !== 'open') {
      return reply.code(404).send({ error: 'Open Pull Request not found' });
    }

    const branchesRes = await query<{ id: string; yjs_state: Buffer | null }>(
      `SELECT id, yjs_state FROM board_branches WHERE id IN ($1, $2)`,
      [pr.source_branch_id, pr.target_branch_id],
    );
    const source = branchesRes.rows.find((r) => r.id === pr.source_branch_id);
    const target = branchesRes.rows.find((r) => r.id === pr.target_branch_id);
    if (!source || !target) {
      return reply.code(404).send({ error: 'Branch state missing' });
    }

    const merged = mergeBranchStates(target.yjs_state, source.yjs_state);

    await query(
      `UPDATE board_branches SET yjs_state = $1, snapshot_json = $2::jsonb, updated_at = NOW() WHERE id = $3`,
      [merged.mergedState, JSON.stringify(merged.mergedElements), target.id],
    );

    await query(
      `UPDATE pull_requests SET status = 'merged', merged_by = $1, updated_at = NOW() WHERE id = $2`,
      [user.id, pr.id],
    );

    return {
      ok: true,
      mergedElementCount: merged.mergedElements.length,
      schemaVersion: merged.schemaVersion,
    };
  });

  // Close a Pull Request without merging
  app.post('/api/boards/:boardId/prs/:prId/close', async (req, reply) => {
    const { boardId, prId } = req.params as { boardId: string; prId: string };
    const user = extractBearerUser(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });

    const access = await resolveBoardAccess(boardId, user.id, user.role);
    if (!access || !access.capabilities.canOpenPR) {
      return reply.code(403).send({ error: 'Forbidden' });
    }

    await query(
      `UPDATE pull_requests SET status = 'closed', updated_at = NOW() WHERE id = $1 AND board_id = $2`,
      [prId, boardId],
    );
    return { ok: true };
  });
}
