export const LANGUAGES = [
  { code: 'auto', label: '自动检测' },
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁体中文' },
  { code: 'en', label: '英语' },
  { code: 'ja', label: '日语' },
  { code: 'ko', label: '韩语' },
  { code: 'fr', label: '法语' },
  { code: 'de', label: '德语' },
  { code: 'es', label: '西班牙语' },
  { code: 'ru', label: '俄语' },
  { code: 'pt', label: '葡萄牙语' },
  { code: 'it', label: '意大利语' },
  { code: 'ar', label: '阿拉伯语' },
] as const

export interface ExtensionSettings {
  apiKey: string
  model: 'deepseek-v4-flash' | 'deepseek-v4-pro'
  translationStrategy: 'deepseek' | 'microsoft' | 'hybrid'
  microsoftTranslatorKey: string
  microsoftTranslatorRegion: string
  microsoftMonthlyCharacterLimit: number
  deepSeekDailyBudgetCny: number
  customGlossary: string
  sourceLanguage: string
  targetLanguage: string
  displayMode: 'bilingual' | 'original' | 'translated'
  autoTranslateSites: string[]
  usdCnyRate: number
  youtubeSubtitlesEnabled: boolean
  youtubeLiveMode: 'low-latency' | 'sync-priority'
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  apiKey: '',
  model: 'deepseek-v4-flash',
  translationStrategy: 'hybrid',
  microsoftTranslatorKey: '',
  microsoftTranslatorRegion: '',
  microsoftMonthlyCharacterLimit: 2_000_000,
  deepSeekDailyBudgetCny: 0.5,
  customGlossary: '',
  sourceLanguage: 'auto',
  targetLanguage: 'zh-CN',
  displayMode: 'translated',
  autoTranslateSites: [],
  usdCnyRate: 6.8067,
  youtubeSubtitlesEnabled: false,
  youtubeLiveMode: 'sync-priority',
}

export async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS)
  return { ...DEFAULT_SETTINGS, ...stored } as ExtensionSettings
}

export async function saveSettings(settings: Partial<ExtensionSettings>) {
  await chrome.storage.local.set(settings)
}

export function languageName(code: string) {
  return LANGUAGES.find((language) => language.code === code)?.label ?? code
}
