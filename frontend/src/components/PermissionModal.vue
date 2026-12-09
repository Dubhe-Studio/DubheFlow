<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useMessage } from 'naive-ui';
import type { PermissionTier } from '@dubheflow/shared';
import { apiRequest } from '../api/client';
import { useBoardStore } from '../stores/board';

const show = defineModel<boolean>('show', { required: true });

const { t } = useI18n();
const message = useMessage();
const boardStore = useBoardStore();

interface MemberRow {
  user_id: string;
  email: string;
  name: string;
  permission: PermissionTier;
}

const members = ref<MemberRow[]>([]);
const newEmail = ref('');
const newTier = ref<PermissionTier>('fork');
const defaultTier = ref<PermissionTier>('fork');

const tierOptions = computed(() => [
  { label: t('permissions.tierRead'), value: 'read' },
  { label: t('permissions.tierFork'), value: 'fork' },
  { label: t('permissions.tierEdit'), value: 'edit' },
]);

watch(show, async (val) => {
  if (val && boardStore.activeBoard) {
    defaultTier.value = boardStore.activeBoard.default_permission;
    await fetchMembers();
  }
});

async function fetchMembers() {
  if (!boardStore.activeBoard) return;
  const res = await apiRequest<{ members: MemberRow[] }>(
    `/api/boards/${boardStore.activeBoard.id}/permissions`,
  );
  members.value = res.members;
}

async function updateDefaultPermission(tier: PermissionTier) {
  if (!boardStore.activeBoard) return;
  try {
    await apiRequest(`/api/boards/${boardStore.activeBoard.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ defaultPermission: tier }),
    });
    defaultTier.value = tier;
    message.success('Default permission updated');
  } catch (err) {
    message.error((err as Error).message);
  }
}

async function addOrUpdateMember() {
  if (!boardStore.activeBoard || !newEmail.value.trim()) return;
  try {
    await apiRequest(`/api/boards/${boardStore.activeBoard.id}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ email: newEmail.value.trim(), permission: newTier.value }),
    });
    newEmail.value = '';
    await fetchMembers();
    message.success('Collaborator permission saved');
  } catch (err) {
    message.error((err as Error).message);
  }
}

async function removeMember(userId: string) {
  if (!boardStore.activeBoard) return;
  await apiRequest(`/api/boards/${boardStore.activeBoard.id}/permissions/${userId}`, {
    method: 'DELETE',
  });
  await fetchMembers();
}
</script>

<template>
  <n-modal v-model:show="show" preset="card" :title="t('permissions.title')" class="max-w-lg">
    <div class="space-y-5">
      <div class="space-y-1.5">
        <div class="text-xs font-medium text-slate-500">{{ t('permissions.defaultPermission') }}</div>
        <n-select
          size="small"
          :value="defaultTier"
          :options="tierOptions"
          :disabled="!boardStore.capabilities.canManageMembers"
          @update:value="updateDefaultPermission"
        />
      </div>

      <div v-if="boardStore.capabilities.canManageMembers" class="space-y-2">
        <div class="text-xs font-medium text-slate-500">{{ t('permissions.addCollaborator') }}</div>
        <div class="flex gap-2">
          <n-input
            v-model:value="newEmail"
            size="small"
            :placeholder="t('permissions.emailPlaceholder')"
          />
          <n-select v-model:value="newTier" size="small" class="w-44" :options="tierOptions" />
          <n-button size="small" type="primary" @click="addOrUpdateMember">
            {{ t('permissions.save') }}
          </n-button>
        </div>
      </div>

      <div class="space-y-2">
        <div v-if="members.length === 0" class="text-xs text-slate-500">
          {{ t('permissions.empty') }}
        </div>
        <div
          v-for="m in members"
          :key="m.user_id"
          class="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-700"
        >
          <div>
            <div class="text-sm font-medium">{{ m.name }}</div>
            <div class="text-xs text-slate-500">{{ m.email }}</div>
          </div>
          <div class="flex items-center gap-2">
            <n-tag size="small" round>{{ m.permission }}</n-tag>
            <n-button
              v-if="boardStore.capabilities.canManageMembers"
              size="tiny"
              type="error"
              quaternary
              @click="removeMember(m.user_id)"
            >
              {{ t('permissions.remove') }}
            </n-button>
          </div>
        </div>
      </div>
    </div>
  </n-modal>
</template>
