<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { FONT_REGISTRY, type BoardElement, type ConnectorRouteStyle } from '@dubheflow/shared';
import { useAppStore } from '../stores/app';

const props = defineProps<{
  selectedElements: BoardElement[];
  readOnly: boolean;
}>();

const emit = defineEmits<{
  (e: 'update-selected', patch: Partial<BoardElement>): void;
}>();

const { t } = useI18n();
const appStore = useAppStore();

const primaryEl = computed(() => props.selectedElements[0] ?? null);

const SWATCHES = ['#0f172a', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#fef08a', '#dbeafe', '#ffffff', 'transparent'];

const fontOptions = computed(() => {
  const isZh = appStore.locale === 'zh-CN';
  const group = (cat: 'sc' | 'pixel' | 'unifont', label: string) => ({
    type: 'group',
    label,
    key: cat,
    children: FONT_REGISTRY.filter((f) => f.category === cat).map((f) => ({
      label: isZh ? f.displayNameZh : f.displayNameEn,
      value: f.id,
    })),
  });
  return [
    group('sc', t('inspector.fontGroupSc')),
    group('pixel', t('inspector.fontGroupPixel')),
    group('unifont', t('inspector.fontGroupUnifont')),
  ];
});

const routeOptions = computed(() => [
  { label: t('inspector.routeCurved'), value: 'curved' },
  { label: t('inspector.routeStraight'), value: 'straight' },
  { label: t('inspector.routeOrthogonal'), value: 'orthogonal' },
]);

function setStrokeColor(color: string) {
  appStore.strokeColor = color;
  if (primaryEl.value) emit('update-selected', { strokeColor: color });
}

function setFillColor(color: string) {
  if (primaryEl.value?.type === 'sticky') {
    appStore.stickyColor = color;
  } else {
    appStore.fillColor = color;
  }
  if (primaryEl.value) emit('update-selected', { fillColor: color });
}

function setFontFamily(fontId: string) {
  appStore.fontFamily = fontId;
  if (primaryEl.value) emit('update-selected', { fontFamily: fontId });
}

function setFontSize(size: number) {
  appStore.fontSize = size;
  if (primaryEl.value) emit('update-selected', { fontSize: size });
}

function setStrokeWidth(width: number) {
  appStore.strokeWidth = width;
  if (primaryEl.value) emit('update-selected', { strokeWidth: width });
}

function setRouteStyle(style: ConnectorRouteStyle) {
  appStore.connectorRouteStyle = style;
  if (primaryEl.value?.type === 'connector') {
    emit('update-selected', { routeStyle: style } as Partial<BoardElement>);
  }
}
</script>

<template>
  <aside
    class="fixed top-20 right-3 z-20 w-64 p-3.5 rounded-2xl border shadow-md backdrop-blur-md bg-white/92 dark:bg-slate-900/92 border-slate-200 dark:border-slate-700 space-y-3.5 text-xs"
  >
    <div class="flex items-center justify-between">
      <span class="font-semibold text-slate-800 dark:text-slate-100">{{ t('inspector.title') }}</span>
      <n-tag v-if="primaryEl" size="tiny" round type="info">
        v{{ primaryEl.schemaVersion }} · {{ primaryEl.type }}
      </n-tag>
    </div>

    <!-- Stroke Color -->
    <div class="space-y-1.5">
      <div class="text-slate-500 dark:text-slate-400">{{ t('inspector.strokeColor') }}</div>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="c in SWATCHES"
          :key="`s-${c}`"
          type="button"
          :disabled="props.readOnly"
          class="w-5 h-5 rounded-full border border-slate-300 dark:border-slate-600 transition-transform hover:scale-110"
          :style="{ background: c === 'transparent' ? 'repeating-conic-gradient(#cbd5e1 0% 25%, transparent 0% 50%) 50% / 8px 8px' : c }"
          @click="setStrokeColor(c)"
        />
      </div>
    </div>

    <!-- Fill Color -->
    <div class="space-y-1.5">
      <div class="text-slate-500 dark:text-slate-400">{{ t('inspector.fillColor') }}</div>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="c in SWATCHES"
          :key="`f-${c}`"
          type="button"
          :disabled="props.readOnly"
          class="w-5 h-5 rounded-full border border-slate-300 dark:border-slate-600 transition-transform hover:scale-110"
          :style="{ background: c === 'transparent' ? 'repeating-conic-gradient(#cbd5e1 0% 25%, transparent 0% 50%) 50% / 8px 8px' : c }"
          @click="setFillColor(c)"
        />
      </div>
    </div>

    <!-- Stroke Width -->
    <div class="space-y-1">
      <div class="flex justify-between text-slate-500 dark:text-slate-400">
        <span>{{ t('inspector.strokeWidth') }}</span>
        <span>{{ primaryEl?.strokeWidth ?? appStore.strokeWidth }}px</span>
      </div>
      <n-slider
        :value="primaryEl?.strokeWidth ?? appStore.strokeWidth"
        :min="1"
        :max="16"
        :step="1"
        :disabled="props.readOnly"
        @update:value="setStrokeWidth"
      />
    </div>

    <!-- Font Family (SC Commercial-Free + FontPixel + Unifont) -->
    <div class="space-y-1">
      <div class="text-slate-500 dark:text-slate-400">{{ t('inspector.fontFamily') }}</div>
      <n-select
        size="small"
        :value="primaryEl?.fontFamily ?? appStore.fontFamily"
        :options="fontOptions"
        :disabled="props.readOnly"
        @update:value="setFontFamily"
      />
    </div>

    <!-- Font Size -->
    <div class="space-y-1">
      <div class="flex justify-between text-slate-500 dark:text-slate-400">
        <span>{{ t('inspector.fontSize') }}</span>
        <span>{{ primaryEl?.fontSize ?? appStore.fontSize }}px</span>
      </div>
      <n-slider
        :value="primaryEl?.fontSize ?? appStore.fontSize"
        :min="12"
        :max="48"
        :step="2"
        :disabled="props.readOnly"
        @update:value="setFontSize"
      />
    </div>

    <!-- Connector Route Style -->
    <div v-if="appStore.activeTool === 'connector' || primaryEl?.type === 'connector'" class="space-y-1">
      <div class="text-slate-500 dark:text-slate-400">{{ t('inspector.routeStyle') }}</div>
      <n-select
        size="small"
        :value="primaryEl?.type === 'connector' ? primaryEl.routeStyle : appStore.connectorRouteStyle"
        :options="routeOptions"
        :disabled="props.readOnly"
        @update:value="setRouteStyle"
      />
    </div>
  </aside>
</template>
