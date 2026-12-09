<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  ArrowUpRight,
  Circle,
  Diamond,
  Hand,
  Image as ImageIcon,
  MousePointer2,
  Pencil,
  Redo2,
  Square,
  StickyNote,
  Trash2,
  Triangle,
  Type,
  Undo2,
} from 'lucide-vue-next';
import { useAppStore, type ActiveTool } from '../stores/app';

const props = defineProps<{
  readOnly: boolean;
  hasSelection: boolean;
}>();

const emit = defineEmits<{
  (e: 'undo'): void;
  (e: 'redo'): void;
  (e: 'delete'): void;
  (e: 'upload-image', file: File): void;
}>();

const { t } = useI18n();
const appStore = useAppStore();
const fileInputRef = ref<HTMLInputElement | null>(null);

const tools: Array<{ id: ActiveTool; icon: unknown; labelKey: string; editRequired: boolean }> = [
  { id: 'select', icon: MousePointer2, labelKey: 'tools.select', editRequired: false },
  { id: 'pan', icon: Hand, labelKey: 'tools.pan', editRequired: false },
  { id: 'freehand', icon: Pencil, labelKey: 'tools.freehand', editRequired: true },
  { id: 'sticky', icon: StickyNote, labelKey: 'tools.sticky', editRequired: true },
  { id: 'rectangle', icon: Square, labelKey: 'tools.rectangle', editRequired: true },
  { id: 'ellipse', icon: Circle, labelKey: 'tools.ellipse', editRequired: true },
  { id: 'diamond', icon: Diamond, labelKey: 'tools.diamond', editRequired: true },
  { id: 'triangle', icon: Triangle, labelKey: 'tools.triangle', editRequired: true },
  { id: 'connector', icon: ArrowUpRight, labelKey: 'tools.connector', editRequired: true },
  { id: 'text', icon: Type, labelKey: 'tools.text', editRequired: true },
];

function triggerImagePicker() {
  fileInputRef.value?.click();
}

function handleFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    emit('upload-image', file);
    input.value = '';
  }
}
</script>

<template>
  <aside
    class="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 px-2.5 py-2 rounded-2xl border shadow-lg backdrop-blur-md bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700"
  >
    <n-tooltip v-for="tool in tools" :key="tool.id" placement="top">
      <template #trigger>
        <n-button
          size="small"
          :type="appStore.activeTool === tool.id ? 'primary' : 'default'"
          :quaternary="appStore.activeTool !== tool.id"
          :disabled="props.readOnly && tool.editRequired"
          @click="appStore.activeTool = tool.id"
        >
          <template #icon>
            <component :is="tool.icon" class="w-4 h-4" />
          </template>
        </n-button>
      </template>
      {{ t(tool.labelKey) }}
    </n-tooltip>

    <div class="w-px h-5 mx-1 bg-slate-200 dark:bg-slate-700" />

    <n-tooltip placement="top">
      <template #trigger>
        <n-button size="small" quaternary :disabled="props.readOnly" @click="triggerImagePicker">
          <template #icon><ImageIcon class="w-4 h-4" /></template>
        </n-button>
      </template>
      {{ t('tools.image') }}
    </n-tooltip>
    <input
      ref="fileInputRef"
      type="file"
      accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
      class="hidden"
      @change="handleFileChange"
    />

    <div class="w-px h-5 mx-1 bg-slate-200 dark:bg-slate-700" />

    <n-tooltip placement="top">
      <template #trigger>
        <n-button size="small" quaternary :disabled="props.readOnly" @click="emit('undo')">
          <template #icon><Undo2 class="w-4 h-4" /></template>
        </n-button>
      </template>
      {{ t('tools.undo') }}
    </n-tooltip>

    <n-tooltip placement="top">
      <template #trigger>
        <n-button size="small" quaternary :disabled="props.readOnly" @click="emit('redo')">
          <template #icon><Redo2 class="w-4 h-4" /></template>
        </n-button>
      </template>
      {{ t('tools.redo') }}
    </n-tooltip>

    <n-tooltip placement="top">
      <template #trigger>
        <n-button
          size="small"
          quaternary
          type="error"
          :disabled="props.readOnly || !props.hasSelection"
          @click="emit('delete')"
        >
          <template #icon><Trash2 class="w-4 h-4" /></template>
        </n-button>
      </template>
      {{ t('tools.delete') }}
    </n-tooltip>
  </aside>
</template>
