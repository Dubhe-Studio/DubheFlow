import { createI18n } from 'vue-i18n';
import zhCN from './zh-CN';
import enUS from './en-US';

export type SupportedLocale = 'zh-CN' | 'en-US';

const savedLocale = (localStorage.getItem('dubheflow_locale') as SupportedLocale) || 'zh-CN';

export const i18n = createI18n({
  legacy: false,
  locale: savedLocale,
  fallbackLocale: 'en-US',
  messages: {
    'zh-CN': zhCN,
    'en-US': enUS,
  },
});
