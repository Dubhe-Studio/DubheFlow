import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { PermissionCapabilities, PermissionTier } from '@dubheflow/shared';
import { getPermissionCapabilities } from '@dubheflow/shared';
import { apiRequest } from '../api/client';

export interface BoardSummary {
  id: string;
  title: string;
  description: string;
  owner_id: string;
  owner_name: string;
  default_permission: PermissionTier;
  default_branch_id: string;
  effectivePermission: PermissionTier;
}

export interface BranchItem {
  id: string;
  name: string;
  is_default: boolean;
  parent_branch_id: string | null;
  created_by: string;
  creator_name?: string;
}

export interface PullRequestItem {
  id: string;
  title: string;
  description: string;
  status: 'open' | 'merged' | 'closed';
  source_branch_id: string;
  source_branch_name: string;
  target_branch_id: string;
  target_branch_name: string;
  author_name: string;
  merged_by_name?: string | null;
  diff_summary: {
    addedCount?: number;
    modifiedCount?: number;
    removedCount?: number;
  };
  created_at: string;
}

export interface OnlinePeer {
  clientId: number;
  name: string;
  color: string;
  cursor?: { x: number; y: number } | null;
}

export const useBoardStore = defineStore('board', () => {
  const boards = ref<BoardSummary[]>([]);
  const activeBoard = ref<BoardSummary | null>(null);
  const branches = ref<BranchItem[]>([]);
  const activeBranchId = ref<string>('local-main');
  const pullRequests = ref<PullRequestItem[]>([]);
  const permissionTier = ref<PermissionTier>('edit');
  const isOwner = ref(true);
  const capabilities = ref<PermissionCapabilities>(getPermissionCapabilities('edit', true));
  const onlinePeers = ref<OnlinePeer[]>([]);
  const synced = ref(false);
  const offlineFallback = ref(false);

  const activeBranch = computed(
    () => branches.value.find((b) => b.id === activeBranchId.value) ?? null,
  );

  /**
   * Whether the user can directly mutate elements on the currently open branch.
   * - 'read': false
   * - 'fork': false on default main branch, true on forked branches
   * - 'edit' / owner: true everywhere
   */
  const canEditCurrentBranch = computed(() => {
    if (offlineFallback.value) return true;
    if (capabilities.value.canEditMain) return true;
    if (capabilities.value.canEditBranch && activeBranch.value && !activeBranch.value.is_default) {
      return true;
    }
    return false;
  });

  async function loadBoards() {
    try {
      const res = await apiRequest<{ boards: BoardSummary[] }>('/api/boards');
      boards.value = res.boards;
      offlineFallback.value = false;
      if (boards.value.length > 0 && !activeBoard.value) {
        await selectBoard(boards.value[0].id);
      }
    } catch {
      // Allow standalone local canvas usage when backend/DB is not running
      offlineFallback.value = true;
      activeBoard.value = {
        id: 'local-demo',
        title: 'DubheFlow Local Sandbox',
        description: '',
        owner_id: 'local',
        owner_name: 'Local User',
        default_permission: 'edit',
        default_branch_id: 'local-main',
        effectivePermission: 'edit',
      };
      branches.value = [
        {
          id: 'local-main',
          name: 'main',
          is_default: true,
          parent_branch_id: null,
          created_by: 'local',
        },
      ];
      activeBranchId.value = 'local-main';
      permissionTier.value = 'edit';
      isOwner.value = true;
      capabilities.value = getPermissionCapabilities('edit', true);
    }
  }

  async function selectBoard(boardId: string) {
    const res = await apiRequest<{
      board: BoardSummary;
      branches: BranchItem[];
      access: {
        tier: PermissionTier;
        isOwner: boolean;
        capabilities: PermissionCapabilities;
      };
    }>(`/api/boards/${boardId}`);

    activeBoard.value = res.board;
    branches.value = res.branches;
    permissionTier.value = res.access.tier;
    isOwner.value = res.access.isOwner;
    capabilities.value = res.access.capabilities;

    const defaultBranch = res.branches.find((b) => b.is_default) ?? res.branches[0];
    if (defaultBranch) {
      activeBranchId.value = defaultBranch.id;
    }
    await loadPullRequests();
  }

  async function createBoard(title: string, defaultPermission: PermissionTier = 'fork') {
    const res = await apiRequest<{ board: BoardSummary }>('/api/boards', {
      method: 'POST',
      body: JSON.stringify({ title, defaultPermission }),
    });
    await loadBoards();
    await selectBoard(res.board.id);
  }

  async function createBranch(name: string) {
    if (!activeBoard.value) return;
    const res = await apiRequest<{ branch: BranchItem }>(
      `/api/boards/${activeBoard.value.id}/branches`,
      {
        method: 'POST',
        body: JSON.stringify({ name, sourceBranchId: activeBranchId.value }),
      },
    );
    await selectBoard(activeBoard.value.id);
    activeBranchId.value = res.branch.id;
  }

  async function loadPullRequests() {
    if (!activeBoard.value || offlineFallback.value) return;
    const res = await apiRequest<{ pullRequests: PullRequestItem[] }>(
      `/api/boards/${activeBoard.value.id}/prs`,
    );
    pullRequests.value = res.pullRequests;
  }

  async function openPullRequest(sourceBranchId: string, targetBranchId: string, title: string, description: string) {
    if (!activeBoard.value) return;
    await apiRequest(`/api/boards/${activeBoard.value.id}/prs`, {
      method: 'POST',
      body: JSON.stringify({ sourceBranchId, targetBranchId, title, description }),
    });
    await loadPullRequests();
  }

  async function mergePullRequest(prId: string) {
    if (!activeBoard.value) return;
    await apiRequest(`/api/boards/${activeBoard.value.id}/prs/${prId}/merge`, {
      method: 'POST',
    });
    await loadPullRequests();
  }

  async function closePullRequest(prId: string) {
    if (!activeBoard.value) return;
    await apiRequest(`/api/boards/${activeBoard.value.id}/prs/${prId}/close`, {
      method: 'POST',
    });
    await loadPullRequests();
  }

  return {
    boards,
    activeBoard,
    branches,
    activeBranchId,
    activeBranch,
    pullRequests,
    permissionTier,
    isOwner,
    capabilities,
    canEditCurrentBranch,
    onlinePeers,
    synced,
    offlineFallback,
    loadBoards,
    selectBoard,
    createBoard,
    createBranch,
    loadPullRequests,
    openPullRequest,
    mergePullRequest,
    closePullRequest,
  };
});
