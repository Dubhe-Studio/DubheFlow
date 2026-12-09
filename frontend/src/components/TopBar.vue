<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Download,
  GitBranch,
  Globe,
  Moon,
  Plus,
  Settings,
  Shield,
  Sun,
  User,
  Users,
} from 'lucide-vue-next';
import { useAppStore } from '../stores/app';
import { useAuthStore } from '../stores/auth';
import { useBoardStore } from '../stores/board';

const emit = defineEmits<{
  (e: 'open-branches'): void;
  (e: 'open-permissions'): void;
  (e: 'open-auth'): void;
  (e: 'open-admin'): void;
  (e: 'export-png'): void;
  (e: 'export-svg'): void;
}>();

const { t } = useI18n();
const appStore = useAppStore();
const authStore = useAuthStore();
const boardStore = useBoardStore();

const showNewBoard = ref(false);
const newBoardTitle = ref('');

const boardOptions = computed(() =>
  boardStore.boards.map((b) => ({ label: b.title, value: b.id })),
);

const branchOptions = computed(() =>
  boardStore.branches.map((b) => ({
    label: b.is_default ? `${b.name} (default)` : b.name,
    value: b.id,
  })),
);

const exportOptions = computed(() => [
  { label: t('topbar.exportPng'), key: 'png' },
  { label: t('topbar.exportSvg'), key: 'svg' },
]);

const localeOptions = [
  { label: '简体中文', key: 'zh-CN' },
  { label: 'English', key: 'en-US' },
];

const permissionTagType = computed(() => {
  if (boardStore.permissionTier === 'edit') return 'success';
  if (boardStore.permissionTier === 'fork') return 'warning';
  return 'default';
});

const permissionLabel = computed(() => {
  if (boardStore.permissionTier === 'edit') return t('permissions.tierEdit');
  if (boardStore.permissionTier === 'fork') return t('permissions.tierFork');
  return t('permissions.tierRead');
});

function handleExportSelect(key: string) {
  if (key === 'png') emit('export-png');
  if (key === 'svg') emit('export-svg');
}

function handleLocaleSelect(key: string) {
  if (key === 'zh-CN' || key === 'en-US') {
    appStore.setLocale(key);
  }
}

async function handleCreateBoard() {
  if (!newBoardTitle.value.trim()) return;
  await boardStore.createBoard(newBoardTitle.value.trim(), 'fork');
  newBoardTitle.value = '';
  showNewBoard.value = false;
}
</script>

<template>
  <header
    class="fixed top-3 left-3 right-3 z-30 flex items-center justify-between gap-2 px-3 py-2 rounded-2xl border shadow-sm backdrop-blur-md bg-white/90 dark:bg-slate-900/90 border-slate-200 dark:border-slate-700"
  >
    <!-- Brand & Board / Branch Selectors -->
    <div class="flex items-center gap-2.5 min-w-0">
      <div class="flex items-center gap-2 pr-2 border-r border-slate-200 dark:border-slate-700">
        <img
          src="/logo.jpg"
          alt="DubheFlow Logo"
          class="w-8 h-8 rounded-lg object-cover shadow-sm"
        />
        <span class="font-bold text-sm tracking-tight text-slate-900 dark:text-slate-100 hidden sm:inline">
          DubheFlow
        </span>
      </div>

      <n-select
        v-if="boardOptions.length > 0"
        size="small"
        class="w-40 sm:w-48"
        :value="boardStore.activeBoard?.id"
        :options="boardOptions"
        @update:value="(id: string) => boardStore.selectBoard(id)"
      />
      <span v-else class="text-sm font-medium text-slate-700 dark:text-slate-200 truncate">
        {{ boardStore.activeBoard?.title || 'DubheFlow' }}
      </span>

      <n-tooltip v-if="authStore.user && !boardStore.offlineFallback">
        <template #trigger>
          <n-button size="small" quaternary circle @click="showNewBoard = true">
            <template #icon><Plus class="w-4 h-4" /></template>
          </n-button>
        </template>
        {{ t('topbar.newBoard') }}
      </n-tooltip>

      <n-select
        size="small"
        class="w-36"
        :value="boardStore.activeBranchId"
        :options="branchOptions"
        @update:value="(id: string) => (boardStore.activeBranchId = id)"
      />

      <n-button size="small" secondary @click="emit('open-branches')">
        <template #icon><GitBranch class="w-3.5 h-3.5" /></template>
        <span class="hidden md:inline">{{ t('topbar.branches') }}</span>
      </n-button>

      <n-tag size="small" :type="permissionTagType" round class="hidden lg:inline-flex">
        {{ permissionLabel }}
      </n-tag>
    </div>

    <!-- Right Controls -->
    <div class="flex items-center gap-1.5">
      <n-tag size="small" round :type="boardStore.synced ? 'success' : 'info'" class="hidden md:inline-flex">
        <template #icon><Users class="w-3 h-3 mr-1" /></template>
        {{ boardStore.onlinePeers.length + 1 }} {{ t('topbar.online') }}
        · {{ boardStore.synced ? t('topbar.synced') : t('topbar.localMode') }}
      </n-tag>

      <n-button
        v-if="!boardStore.offlineFallback"
        size="small"
        quaternary
        @click="emit('open-permissions')"
      >
        <template #icon><Shield class="w-4 h-4" /></template>
        <span class="hidden xl:inline">{{ t('topbar.permissions') }}</span>
      </n-button>

      <n-dropdown :options="exportOptions" @select="handleExportSelect">
        <n-button size="small" secondary type="primary">
          <template #icon><Download class="w-3.5 h-3.5" /></template>
          <span class="hidden sm:inline">{{ t('topbar.export') }}</span>
        </n-button>
      </n-dropdown>

      <n-dropdown :options="localeOptions" @select="handleLocaleSelect">
        <n-button size="small" quaternary circle :title="t('topbar.language')">
          <template #icon><Globe class="w-4 h-4" /></template>
        </n-button>
      </n-dropdown>

      <n-button
        size="small"
        quaternary
        circle
        :title="appStore.isDark ? t('topbar.lightMode') : t('topbar.darkMode')"
        @click="appStore.toggleDark()"
      >
        <template #icon>
          <Sun v-if="appStore.isDark" class="w-4 h-4 text-amber-400" />
          <Moon v-else class="w-4 h-4 text-slate-600" />
        </template>
      </n-button>

      <n-button
        v-if="authStore.user?.role === 'admin'"
        size="small"
        quaternary
        circle
        :title="t('topbar.adminSettings')"
        @click="emit('open-admin')"
      >
        <template #icon><Settings class="w-4 h-4" /></template>
      </n-button>

      <template v-if="authStore.user">
        <n-popover trigger="click" placement="bottom-end">
          <template #trigger>
            <n-button size="small" secondary round>
              <template #icon><User class="w-3.5 h-3.5" /></template>
              <span class="max-w-[96px] truncate">{{ authStore.user.name }}</span>
            </n-button>
          </template>
          <div class="space-y-2 min-w-[160px]">
            <div class="text-xs text-slate-500">{{ authStore.user.email }}</div>
            <n-button size="small" block type="error" secondary @click="authStore.logout()">
              {{ t('topbar.signOut') }}
            </n-button>
          </div>
        </n-popover>
      </template>
      <n-button v-else size="small" type="primary" @click="emit('open-auth')">
        {{ t('topbar.signIn') }}
      </n-button>
    </div>

    <n-modal v-model:show="showNewBoard" preset="dialog" :title="t('topbar.newBoard')">
      <n-input
        v-model:value="newBoardTitle"
        placeholder="DubheFlow Architecture Board"
        @keyup.enter="handleCreateBoard"
      />
      <template #action>
        <n-button size="small" @click="showNewBoard = false">Cancel</n-button>
        <n-button size="small" type="primary" @click="handleCreateBoard">Create</n-button>
      </template>
    </n-modal>
  </header>
</template>
