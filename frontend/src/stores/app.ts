import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { useDark, useToggle } from '@vueuse/core';
import { DEFAULT_FONT_ID } from '@dubheflow/shared';
import type { ConnectorRouteStyle } from '@dubheflow/shared';
import { i18n, type SupportedLocale } from '../i18n';

export type ActiveTool =
  | 'select'
  | 'pan'
  | 'freehand'
  | 'sticky'
  | 'rectangle'
  | 'ellipse'
  | 'diamond'
  | 'triangle'
  | 'connector'
  | 'text';

export const useAppStore = defineStore('app', () => {
  const isDark = useDark({
    selector: 'html',
    attribute: 'class',
    valueDark: 'dark',
    valueLight: '',
    storageKey: 'dubheflow_theme',
  });
  const toggleDark = useToggle(isDark);

  const locale = ref<SupportedLocale>(i18n.global.locale.value as SupportedLocale);
  watch(locale, (val) => {
    i18n.global.locale.value = val;
    localStorage.setItem('dubheflow_locale', val);
  });

  const activeTool = ref<ActiveTool>('select');
  const strokeColor = ref('#3b82f6');
  const fillColor = ref('#dbeafe');
  const stickyColor = ref('#fef08a');
  const textColor = ref('#111827');
  const strokeWidth = ref(3);
  const fontFamily = ref(DEFAULT_FONT_ID);
  const fontSize = ref(16);
  const connectorRouteStyle = ref<ConnectorRouteStyle>('curved');

  function setLocale(next: SupportedLocale) {
    locale.value = next;
  }

  return {
    isDark,
    toggleDark,
    locale,
    setLocale,
    activeTool,
    strokeColor,
    fillColor,
    stickyColor,
    textColor,
    strokeWidth,
    fontFamily,
    fontSize,
    connectorRouteStyle,
  };
});
