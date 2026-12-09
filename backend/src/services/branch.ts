import * as Y from 'yjs';
import {
  BoardElement,
  CURRENT_SCHEMA_VERSION,
  PermissionTier,
  getPermissionCapabilities,
  migrateAndNormalizeElement,
} from '@dubheflow/shared';
import { query } from '../db/pool.js';

export interface ResolvedBoardAccess {
  boardId: string;
  ownerId: string;
  tier: PermissionTier;
  isOwner: boolean;
  capabilities: ReturnType<typeof getPermissionCapabilities>;
}

export async function resolveBoardAccess(
  boardId: string,
  userId: string | null,
  userRole?: 'admin' | 'user',
): Promise<ResolvedBoardAccess | null> {
  const boardRes = await query<{
    id: string;
    owner_id: string;
    default_permission: PermissionTier;
  }>(`SELECT id, owner_id, default_permission FROM boards WHERE id = $1`, [boardId]);

  const board = boardRes.rows[0];
  if (!board) return null;

  const isOwner = Boolean(userId && (board.owner_id === userId || userRole === 'admin'));
  let tier: PermissionTier = board.default_permission;

  if (userId && !isOwner) {
    const permRes = await query<{ permission: PermissionTier }>(
      `SELECT permission FROM board_permissions WHERE board_id = $1 AND user_id = $2`,
      [boardId, userId],
    );
    if (permRes.rows[0]) {
      tier = permRes.rows[0].permission;
    }
  }

  return {
    boardId: board.id,
    ownerId: board.owner_id,
    tier: isOwner ? 'edit' : tier,
    isOwner,
    capabilities: getPermissionCapabilities(isOwner ? 'edit' : tier, isOwner),
  };
}

export function extractNormalizedElementsFromDoc(doc: Y.Doc): BoardElement[] {
  const yElements = doc.getMap<Record<string, unknown>>('elements');
  const list: BoardElement[] = [];
  yElements.forEach((raw, id) => {
    if (raw && typeof raw === 'object') {
      list.push(migrateAndNormalizeElement({ ...raw, id: raw.id ?? id }));
    }
  });
  return list.sort((a, b) => a.zIndex - b.zIndex);
}

export function decodeYjsElements(state: Buffer | null): BoardElement[] {
  const doc = new Y.Doc();
  if (state && state.byteLength > 0) {
    Y.applyUpdate(doc, new Uint8Array(state));
  }
  return extractNormalizedElementsFromDoc(doc);
}

export interface BranchDiffSummary {
  added: string[];
  modified: string[];
  removed: string[];
  addedCount: number;
  modifiedCount: number;
  removedCount: number;
}

export function computeBranchDiff(
  sourceElements: BoardElement[],
  targetElements: BoardElement[],
): BranchDiffSummary {
  const sourceMap = new Map(sourceElements.map((e) => [e.id, e]));
  const targetMap = new Map(targetElements.map((e) => [e.id, e]));

  const added: string[] = [];
  const modified: string[] = [];
  const removed: string[] = [];

  for (const [id, srcEl] of sourceMap.entries()) {
    const tgtEl = targetMap.get(id);
    if (!tgtEl) {
      added.push(id);
    } else if (JSON.stringify(srcEl) !== JSON.stringify(tgtEl)) {
      modified.push(id);
    }
  }
  for (const id of targetMap.keys()) {
    if (!sourceMap.has(id)) {
      removed.push(id);
    }
  }

  return {
    added,
    modified,
    removed,
    addedCount: added.length,
    modifiedCount: modified.length,
    removedCount: removed.length,
  };
}

/**
 * Merges source branch Yjs state into target branch Yjs state while normalizing
 * every element through the canonical schema migration pipeline.
 */
export function mergeBranchStates(
  targetState: Buffer | null,
  sourceState: Buffer | null,
): { mergedState: Buffer; mergedElements: BoardElement[]; schemaVersion: number } {
  const mergedDoc = new Y.Doc();
  if (targetState && targetState.byteLength > 0) {
    Y.applyUpdate(mergedDoc, new Uint8Array(targetState));
  }
  if (sourceState && sourceState.byteLength > 0) {
    Y.applyUpdate(mergedDoc, new Uint8Array(sourceState));
  }

  // Re-normalize all merged elements so schemaVersion & alignment remain strictly uniform
  const yElements = mergedDoc.getMap<Record<string, unknown>>('elements');
  const normalized: BoardElement[] = [];
  mergedDoc.transact(() => {
    const entries = Array.from(yElements.entries());
    for (const [id, raw] of entries) {
      if (raw && typeof raw === 'object') {
        const clean = migrateAndNormalizeElement({ ...raw, id: raw.id ?? id });
        yElements.set(id, clean as unknown as Record<string, unknown>);
        normalized.push(clean);
      }
    }
  });

  return {
    mergedState: Buffer.from(Y.encodeStateAsUpdate(mergedDoc)),
    mergedElements: normalized.sort((a, b) => a.zIndex - b.zIndex),
    schemaVersion: CURRENT_SCHEMA_VERSION,
  };
}
