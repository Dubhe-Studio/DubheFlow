<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useMessage } from 'naive-ui';
import { CURRENT_SCHEMA_VERSION, type BoardElement } from '@dubheflow/shared';
import { Minus, Plus, RotateCcw } from 'lucide-vue-next';
import { apiRequest, getAuthToken } from '../api/client';
import { useAppStore } from '../stores/app';
import { useAuthStore } from '../stores/auth';
import { useBoardStore } from '../stores/board';
import { CanvasEngine } from '../engine/CanvasEngine';
import { YjsBridge } from '../engine/YjsBridge';
import { exportCanvasToPng, exportCanvasToSvg } from '../engine/Exporter';
import TopBar from '../components/TopBar.vue';
import Toolbar from '../components/Toolbar.vue';
import PropertyPanel from '../components/PropertyPanel.vue';
import BranchPRDrawer from '../components/BranchPRDrawer.vue';
import PermissionModal from '../components/PermissionModal.vue';
import AuthModal from '../components/AuthModal.vue';
import AdminSettingsModal from '../components/AdminSettingsModal.vue';

const { t } = useI18n();
const message = useMessage();
const appStore = useAppStore();
const authStore = useAuthStore();
const boardStore = useBoardStore();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const selectedElements = shallowRef<BoardElement[]>([]);
const zoomPercent = ref(100);
const elementCount = ref(0);

const showBranches = ref(false);
const showPermissions = ref(false);
const showAuth = ref(false);
const showAdmin = ref(false);

// Inline text editor state for sticky notes / shapes / text
const editingText = ref<{
  elementId: string;
  value: string;
  x: number;
  y: number;
  width: number;
  height: number;
} | null>(null);
const textEditorRef = ref<HTMLTextAreaElement | null>(null);

let engine: CanvasEngine | null = null;
let bridge: YjsBridge | null = null;

const readOnly = computed(() => !boardStore.canEditCurrentBranch);

function connectActiveRoom() {
  if (!bridge || !boardStore.activeBoard) return;
  const room = `board:${boardStore.activeBoard.id}:branch:${boardStore.activeBranchId}`;
  bridge.connect(room, getAuthToken(), boardStore.offlineFallback);
}

onMounted(async () => {
  await boardStore.loadBoards();
  if (!canvasRef.value) return;

  bridge = new YjsBridge(
    {
      onElementsChanged: (elements) => engine?.setElements(elements),
      onPeersChanged: (peers) => {
        boardStore.onlinePeers = peers;
        engine?.setPeers(peers);
      },
      onSyncStatusChanged: (synced) => {
        boardStore.synced = synced;
      },
    },
    authStore.user?.name || 'Guest',
  );

  engine = new CanvasEngine(canvasRef.value, bridge, {
    onSelectionChanged: (sel) => {
      selectedElements.value = sel;
    },
    onCameraChanged: (cam) => {
      zoomPercent.value = Math.round(cam.zoom * 100);
    },
    onElementCountChanged: (count) => {
      elementCount.value = count;
    },
    onEditTextRequested: (el, rect) => {
      editingText.value = {
        elementId: el.id,
        value: 'text' in el ? el.text : '',
        x: rect.x,
        y: rect.y,
        width: Math.max(120, rect.width),
        height: Math.max(40, rect.height),
      };
      nextTick(() => textEditorRef.value?.focus());
    },
  });

  engine.setDark(appStore.isDark);
  engine.setReadOnly(readOnly.value);
  engine.setTool(appStore.activeTool);
  syncEngineStyle();
  connectActiveRoom();
});

onUnmounted(() => {
  engine?.destroy();
  bridge?.destroy();
});

function syncEngineStyle() {
  engine?.setStyle({
    strokeColor: appStore.strokeColor,
    fillColor: appStore.fillColor,
    stickyColor: appStore.stickyColor,
    textColor: appStore.textColor,
    strokeWidth: appStore.strokeWidth,
    fontFamily: appStore.fontFamily,
    fontSize: appStore.fontSize,
    connectorRouteStyle: appStore.connectorRouteStyle,
  });
}

watch(() => appStore.isDark, (v) => engine?.setDark(v));
watch(() => appStore.activeTool, (v) => engine?.setTool(v));
watch(readOnly, (v) => engine?.setReadOnly(v));
watch(
  () => [
    appStore.strokeColor,
    appStore.fillColor,
    appStore.stickyColor,
    appStore.textColor,
    appStore.strokeWidth,
    appStore.fontFamily,
    appStore.fontSize,
    appStore.connectorRouteStyle,
  ],
  syncEngineStyle,
);
watch(
  () => [boardStore.activeBoard?.id, boardStore.activeBranchId],
  () => connectActiveRoom(),
);
watch(
  () => authStore.user?.name,
  (name) => {
    if (name) bridge?.updateUserIdentity(name);
  },
);

function commitInlineText() {
  if (!editingText.value) return;
  engine?.updateElementText(editingText.value.elementId, editingText.value.value);
  editingText.value = null;
}

async function handleImageUpload(file: File) {
  try {
    let url = '';
    let assetId: string = crypto.randomUUID();

    if (!boardStore.offlineFallback && authStore.user) {
      const form = new FormData();
      form.append('file', file);
      if (boardStore.activeBoard) form.append('boardId', boardStore.activeBoard.id);
      const res = await apiRequest<{ assetId: string; url: string }>('/api/assets/upload', {
        method: 'POST',
        body: form,
      });
      url = res.url;
      assetId = res.assetId;
    } else {
      url = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(file);
      });
    }

    const img = new Image();
    img.onload = () => {
      engine?.insertImage(url, assetId, img.naturalWidth, img.naturalHeight);
    };
    img.src = url;
  } catch (err) {
    message.error((err as Error).message);
  }
}

async function handleExportPng() {
  if (!engine) return;
  await exportCanvasToPng(
    engine.getElements(),
    appStore.isDark,
    `${boardStore.activeBoard?.title || 'dubheflow'}.png`,
  );
}

function handleExportSvg() {
  if (!engine) return;
  exportCanvasToSvg(
    engine.getElements(),
    appStore.isDark,
    `${boardStore.activeBoard?.title || 'dubheflow'}.svg`,
  );
}
</script>

<template>
  <div class="relative w-full h-full overflow-hidden bg-slate-50 dark:bg-slate-950">
    <!-- Top Bar -->
    <TopBar
      @open-branches="showBranches = true"
      @open-permissions="showPermissions = true"
      @open-auth="showAuth = true"
      @open-admin="showAdmin = true"
      @export-png="handleExportPng"
      @export-svg="handleExportSvg"
    />

    <!-- Permission status banner when main branch is read-only or fork-only -->
    <div
      v-if="readOnly"
      class="fixed top-16 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full text-xs font-medium shadow bg-amber-100 text-amber-900 dark:bg-amber-900/80 dark:text-amber-100 border border-amber-300 dark:border-amber-700"
    >
      {{
        boardStore.capabilities.canForkBranch
          ? t('topbar.forkOnlyBanner')
          : t('topbar.readOnlyBanner')
      }}
    </div>

    <!-- Decoupled HTML5 Canvas 2D Surface -->
    <canvas
      ref="canvasRef"
      class="block w-full h-full touch-none"
      :class="appStore.activeTool === 'pan' ? 'cursor-grab' : 'cursor-crosshair'"
    />

    <!-- Inline Text Editor Overlay -->
    <textarea
      v-if="editingText"
      ref="textEditorRef"
      v-model="editingText.value"
      class="fixed z-40 p-2 rounded-lg border-2 border-sky-500 bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 text-sm outline-none resize-none shadow-lg"
      :style="{
        left: `${editingText.x}px`,
        top: `${editingText.y}px`,
        width: `${editingText.width}px`,
        height: `${editingText.height}px`,
      }"
      @blur="commitInlineText"
      @keydown.esc="commitInlineText"
    />

    <!-- Property Inspector -->
    <PropertyPanel
      :selected-elements="selectedElements"
      :read-only="readOnly"
      @update-selected="(patch) => engine?.updateSelectedProperties(patch)"
    />

    <!-- Bottom Tool Dock -->
    <Toolbar
      :read-only="readOnly"
      :has-selection="selectedElements.length > 0"
      @undo="bridge?.undo()"
      @redo="bridge?.redo()"
      @delete="engine?.deleteSelection()"
      @upload-image="handleImageUpload"
    />

    <!-- Bottom-Left Zoom & Schema Status Pill -->
    <div
      class="fixed bottom-4 left-4 z-20 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs backdrop-blur-md bg-white/90 dark:bg-slate-900/90 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
    >
      <n-button size="tiny" quaternary circle @click="engine?.zoomBy(0.85)">
        <template #icon><Minus class="w-3.5 h-3.5" /></template>
      </n-button>
      <span class="w-10 text-center font-mono">{{ zoomPercent }}%</span>
      <n-button size="tiny" quaternary circle @click="engine?.zoomBy(1.15)">
        <template #icon><Plus class="w-3.5 h-3.5" /></template>
      </n-button>
      <n-button size="tiny" quaternary circle :title="t('status.zoomReset')" @click="engine?.resetCamera()">
        <template #icon><RotateCcw class="w-3 h-3" /></template>
      </n-button>
      <span class="pl-2 ml-1 border-l border-slate-200 dark:border-slate-700 hidden sm:inline">
        {{ t('status.elementsCount', { count: elementCount }) }} ·
        {{ t('status.schemaTag', { version: CURRENT_SCHEMA_VERSION }) }}
      </span>
    </div>

    <!-- Drawers & Modals -->
    <BranchPRDrawer v-model:show="showBranches" />
    <PermissionModal v-model:show="showPermissions" />
    <AuthModal v-model:show="showAuth" />
    <AdminSettingsModal v-model:show="showAdmin" />
  </div>
</template>
