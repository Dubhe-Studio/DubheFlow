import { Server } from '@hocuspocus/server';
import * as Y from 'yjs';
import { migrateAndNormalizeElement } from '@dubheflow/shared';
import { query } from '../db/pool.js';
import { verifyToken } from '../services/auth.js';
import { extractNormalizedElementsFromDoc, resolveBoardAccess } from '../services/branch.js';

function parseRoomName(documentName: string): { boardId: string; branchId: string } | null {
  // Format: board:<boardId>:branch:<branchId>
  const parts = documentName.split(':');
  if (parts.length === 4 && parts[0] === 'board' && parts[2] === 'branch') {
    return { boardId: parts[1], branchId: parts[3] };
  }
  return null;
}

export function createHocuspocusServer() {
  return Server.configure({
    name: 'dubheflow-collab',
    debounce: 1500,
    maxDebounce: 8000,

    async onAuthenticate({ token, documentName, connection }) {
      const parsed = parseRoomName(documentName);
      if (!parsed) {
        throw new Error('Invalid room identifier');
      }

      const user = token ? verifyToken(token) : null;
      const access = await resolveBoardAccess(parsed.boardId, user?.id ?? null, user?.role);
      if (!access) {
        throw new Error('Board not found');
      }

      const branchRes = await query<{ id: string; is_default: boolean; created_by: string }>(
        `SELECT id, is_default, created_by FROM board_branches WHERE id = $1 AND board_id = $2`,
        [parsed.branchId, parsed.boardId],
      );
      const branch = branchRes.rows[0];
      if (!branch) {
        throw new Error('Branch not found');
      }

      // Enforce 3-tier permission model:
      // - 'read': always readOnly
      // - 'fork': readOnly on default branch ('main'), writable on non-default forked branches
      // - 'edit' / owner: writable on all branches
      let canWrite = false;
      if (access.capabilities.canEditMain) {
        canWrite = true;
      } else if (access.capabilities.canEditBranch && !branch.is_default) {
        canWrite = true;
      }

      connection.readOnly = !canWrite;
      return {
        userId: user?.id ?? 'guest',
        userName: user?.name ?? 'Guest',
        permission: access.tier,
        readOnly: !canWrite,
      };
    },

    async onLoadDocument({ documentName, document }) {
      const parsed = parseRoomName(documentName);
      if (!parsed) return document;

      const res = await query<{ yjs_state: Buffer | null }>(
        `SELECT yjs_state FROM board_branches WHERE id = $1 AND board_id = $2`,
        [parsed.branchId, parsed.boardId],
      );
      const row = res.rows[0];
      if (row?.yjs_state && row.yjs_state.byteLength > 0) {
        Y.applyUpdate(document, new Uint8Array(row.yjs_state));
      }

      // Normalize any legacy elements upon load so all clients receive canonical v2 structures
      const yElements = document.getMap<Record<string, unknown>>('elements');
      document.transact(() => {
        const entries = Array.from(yElements.entries());
        for (const [id, raw] of entries) {
          if (raw && typeof raw === 'object' && Number(raw.schemaVersion ?? 1) < 2) {
            const clean = migrateAndNormalizeElement({ ...raw, id: raw.id ?? id });
            yElements.set(id, clean as unknown as Record<string, unknown>);
          }
        }
      });

      return document;
    },

    async onStoreDocument({ documentName, document }) {
      const parsed = parseRoomName(documentName);
      if (!parsed) return;

      const encoded = Buffer.from(Y.encodeStateAsUpdate(document));
      const elements = extractNormalizedElementsFromDoc(document);

      await query(
        `UPDATE board_branches
         SET yjs_state = $1, snapshot_json = $2::jsonb, updated_at = NOW()
         WHERE id = $3 AND board_id = $4`,
        [encoded, JSON.stringify(elements), parsed.branchId, parsed.boardId],
      );
    },
  });
}
