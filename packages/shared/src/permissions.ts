/**
 * DubheFlow 3-tier collaboration permissions:
 * - 'read': Read-only viewing & export
 * - 'fork': Read main + fork/create branches, edit own branches, open Pull Requests
 * - 'edit': Direct editing on main + fork/branching + review & merge Pull Requests
 */
export type PermissionTier = 'read' | 'fork' | 'edit';

export interface PermissionCapabilities {
  canView: boolean;
  canEditMain: boolean;
  canForkBranch: boolean;
  canEditBranch: boolean;
  canOpenPR: boolean;
  canMergePR: boolean;
  canManageMembers: boolean;
}

export function getPermissionCapabilities(
  tier: PermissionTier,
  isOwner = false,
): PermissionCapabilities {
  if (isOwner) {
    return {
      canView: true,
      canEditMain: true,
      canForkBranch: true,
      canEditBranch: true,
      canOpenPR: true,
      canMergePR: true,
      canManageMembers: true,
    };
  }

  switch (tier) {
    case 'edit':
      return {
        canView: true,
        canEditMain: true,
        canForkBranch: true,
        canEditBranch: true,
        canOpenPR: true,
        canMergePR: true,
        canManageMembers: false,
      };
    case 'fork':
      return {
        canView: true,
        canEditMain: false,
        canForkBranch: true,
        canEditBranch: true,
        canOpenPR: true,
        canMergePR: false,
        canManageMembers: false,
      };
    case 'read':
    default:
      return {
        canView: true,
        canEditMain: false,
        canForkBranch: false,
        canEditBranch: false,
        canOpenPR: false,
        canMergePR: false,
        canManageMembers: false,
      };
  }
}

export function isValidPermissionTier(value: unknown): value is PermissionTier {
  return value === 'read' || value === 'fork' || value === 'edit';
}
