import { localizeContentText } from '../i18n/content'
import type { AppLocale } from '../i18n/locales'
import type { LocalizedText } from './roadmap-domain'
export function localizeRoadmapText(value: LocalizedText, locale: AppLocale) {
  if (locale === 'en-us') return value.en?.trim() || value.zhCN
  return localizeContentText(value.zhCN, locale)
}
