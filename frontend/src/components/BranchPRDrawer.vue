<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useMessage } from 'naive-ui';
import { useBoardStore } from '../stores/board';

const show = defineModel<boolean>('show', { required: true });

const { t } = useI18n();
const message = useMessage();
const boardStore = useBoardStore();

const newBranchName = ref('');
const prTitle = ref('');
const prDesc = ref('');
const creatingBranch = ref(false);
const openingPr = ref(false);

const defaultBranch = computed(() => boardStore.branches.find((b) => b.is_default));
const canOpenPrFromCurrent = computed(
  () =>
    boardStore.capabilities.canOpenPR &&
    boardStore.activeBranch &&
    !boardStore.activeBranch.is_default &&
    defaultBranch.value,
);

async function handleCreateBranch() {
  if (!newBranchName.value.trim()) return;
  creatingBranch.value = true;
  try {
    await boardStore.createBranch(newBranchName.value.trim());
    newBranchName.value = '';
    message.success('Branch created');
  } catch (err) {
    message.error((err as Error).message);
  } finally {
    creatingBranch.value = false;
  }
}

async function handleOpenPr() {
  if (!defaultBranch.value || !boardStore.activeBranch) return;
  openingPr.value = true;
  try {
    await boardStore.openPullRequest(
      boardStore.activeBranch.id,
      defaultBranch.value.id,
      prTitle.value.trim() || `Merge ${boardStore.activeBranch.name} into ${defaultBranch.value.name}`,
      prDesc.value.trim(),
    );
    prTitle.value = '';
    prDesc.value = '';
    message.success('Pull Request opened');
  } catch (err) {
    message.error((err as Error).message);
  } finally {
    openingPr.value = false;
  }
}

async function handleMerge(prId: string) {
  try {
    await boardStore.mergePullRequest(prId);
    message.success('Pull Request merged');
  } catch (err) {
    message.error((err as Error).message);
  }
}
</script>

<template>
  <n-drawer v-model:show="show" :width="420" placement="right">
    <n-drawer-content :title="t('branches.title')" closable>
      <div class="space-y-6">
        <!-- Create / Fork Branch -->
        <div v-if="boardStore.capabilities.canForkBranch" class="space-y-2">
          <div class="text-sm font-medium">{{ t('branches.createBranch') }}</div>
          <div class="flex gap-2">
            <n-input
              v-model:value="newBranchName"
              size="small"
              :placeholder="t('branches.branchNamePlaceholder')"
              @keyup.enter="handleCreateBranch"
            />
            <n-button size="small" type="primary" :loading="creatingBranch" @click="handleCreateBranch">
              {{ t('branches.create') }}
            </n-button>
          </div>
        </div>

        <!-- Open PR from current forked branch -->
        <div v-if="canOpenPrFromCurrent" class="space-y-2 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
          <div class="text-sm font-medium">
            {{ t('branches.openPr') }} ({{ boardStore.activeBranch?.name }} → {{ defaultBranch?.name }})
          </div>
          <n-input v-model:value="prTitle" size="small" :placeholder="t('branches.prTitlePlaceholder')" />
          <n-input
            v-model:value="prDesc"
            type="textarea"
            size="small"
            :rows="2"
            :placeholder="t('branches.prDescPlaceholder')"
          />
          <n-button size="small" type="primary" block :loading="openingPr" @click="handleOpenPr">
            {{ t('branches.openPr') }}
          </n-button>
        </div>

        <!-- Pull Requests List -->
        <div class="space-y-3">
          <div class="text-sm font-medium">{{ t('branches.pullRequests') }}</div>
          <div v-if="boardStore.pullRequests.length === 0" class="text-xs text-slate-500">
            {{ t('branches.noPrs') }}
          </div>
          <div
            v-for="pr in boardStore.pullRequests"
            :key="pr.id"
            class="p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="font-medium text-sm">{{ pr.title }}</div>
              <n-tag
                size="tiny"
                :type="pr.status === 'merged' ? 'success' : pr.status === 'open' ? 'info' : 'default'"
              >
                {{
                  pr.status === 'merged'
                    ? t('branches.statusMerged')
                    : pr.status === 'open'
                      ? t('branches.statusOpen')
                      : t('branches.statusClosed')
                }}
              </n-tag>
            </div>
            <div class="text-xs text-slate-500">
              {{ pr.source_branch_name }} → {{ pr.target_branch_name }} · {{ pr.author_name }}
            </div>
            <div class="text-xs text-sky-600 dark:text-sky-400">
              {{
                t('branches.diffStats', {
                  added: pr.diff_summary?.addedCount ?? 0,
                  modified: pr.diff_summary?.modifiedCount ?? 0,
                  removed: pr.diff_summary?.removedCount ?? 0,
                })
              }}
            </div>
            <div v-if="pr.status === 'open'" class="flex gap-2 pt-1">
              <n-button
                v-if="boardStore.capabilities.canMergePR"
                size="tiny"
                type="success"
                @click="handleMerge(pr.id)"
              >
                {{ t('branches.merge') }}
              </n-button>
              <n-button size="tiny" quaternary @click="boardStore.closePullRequest(pr.id)">
                {{ t('branches.close') }}
              </n-button>
            </div>
          </div>
        </div>
      </div>
    </n-drawer-content>
  </n-drawer>
</template>
