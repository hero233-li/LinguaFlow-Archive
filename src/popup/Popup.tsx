import { useEffect, useMemo, useState } from 'react'
import {
  DEFAULT_SETTINGS,
  getSettings,
  LANGUAGES,
  saveSettings,
  type ExtensionSettings,
} from '../shared'

type Status = 'idle' | 'working' | 'success' | 'error'

interface UsageBreakdown {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  cacheHitTokens: number
  cacheMissTokens: number
  costUsd: number
}

interface ProviderBreakdown {
  microsoftCharacters: number
  microsoftItems: number
  deepSeekItems: number
  deepSeekRequests: number
}

interface BalanceSnapshot {
  isAvailable: boolean
  totalBalanceCny: number
  grantedBalanceCny: number
  toppedUpBalanceCny: number
  convertedFromUsd: boolean
  updatedAt: number
}

interface MicrosoftCharacterUsage {
  monthKey: string
  usedCharacters: number
  updatedAt: number
}

interface DeepSeekDailySpend {
  dateKey: string
  costCny: number
  updatedAt: number
}

const EMPTY_MICROSOFT_USAGE: MicrosoftCharacterUsage = {
  monthKey: '',
  usedCharacters: 0,
  updatedAt: 0,
}

const EMPTY_DEEPSEEK_DAILY_SPEND: DeepSeekDailySpend = {
  dateKey: '',
  costCny: 0,
  updatedAt: 0,
}

const EMPTY_USAGE: UsageBreakdown = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  cacheHitTokens: 0,
  cacheMissTokens: 0,
  costUsd: 0,
}

const EMPTY_PROVIDER_BREAKDOWN: ProviderBreakdown = {
  microsoftCharacters: 0,
  microsoftItems: 0,
  deepSeekItems: 0,
  deepSeekRequests: 0,
}

interface PageResponse {
  ok: boolean
  translated?: number
  cached?: number
  skipped?: number
  restored?: number
  usage?: UsageBreakdown
  providers?: ProviderBreakdown
  documentHeight?: number
  expandedControls?: number
  loadSteps?: number
  capturedFloorCount?: number
  expectedFloorCount?: number
  capturedReplyCount?: number
  contentImageCount?: number
  replyExpansion?: {
    expandableCountBefore: number
    expandedCount: number
    failedCount: number
    expandableCountAfter: number
    replyCountBefore: number
    replyCountAfter: number
  }
  error?: string
}

interface CurrentSite {
  origin: string
  pattern: string
  hostname: string
}

function Popup() {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS)
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState<Status>('idle')
  const [message, setMessage] = useState('准备翻译当前页面')
  const [progress, setProgress] = useState({ completed: 0, total: 0 })
  const [cachedCount, setCachedCount] = useState(0)
  const [currentSite, setCurrentSite] = useState<CurrentSite | null>(null)
  const [autoTranslate, setAutoTranslate] = useState(false)
  const [currentUsage, setCurrentUsage] = useState<UsageBreakdown>(EMPTY_USAGE)
  const [currentProviders, setCurrentProviders] = useState<ProviderBreakdown>(EMPTY_PROVIDER_BREAKDOWN)
  const [balance, setBalance] = useState<BalanceSnapshot | null>(null)
  const [balanceLoading, setBalanceLoading] = useState(false)
  const [balanceError, setBalanceError] = useState('')
  const [microsoftUsage, setMicrosoftUsage] = useState<MicrosoftCharacterUsage>(EMPTY_MICROSOFT_USAGE)
  const [deepSeekDailySpend, setDeepSeekDailySpend] = useState<DeepSeekDailySpend>(EMPTY_DEEPSEEK_DAILY_SPEND)
  const [youtubeSubtitles, setYoutubeSubtitles] = useState(false)
  const [youtubeStatusText, setYoutubeStatusText] = useState('需要开启播放器 CC 字幕')
  const [youtubeBusy, setYoutubeBusy] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)

  useEffect(() => {
    void Promise.all([
      getSettings(),
      getCurrentSite(),
      readLastTranslationUsage(),
      readMicrosoftCharacterUsage(),
      readDeepSeekDailySpend(),
    ]).then(([value, site, lastUsage, microsoftCharacterUsage, dailySpend]) => {
      setSettings(value)
      setCurrentSite(site)
      setAutoTranslate(Boolean(site && value.autoTranslateSites.includes(site.origin)))
      setYoutubeSubtitles(value.youtubeSubtitlesEnabled)
      setCurrentUsage(lastUsage)
      setMicrosoftUsage(microsoftCharacterUsage)
      setDeepSeekDailySpend(dailySpend)
      setReady(true)
      if (value.apiKey) void loadBalance(false)
    })

    const listener = (event: {
      type?: string
      completed?: number
      total?: number
      translated?: number
      cached?: number
      skipped?: number
      usage?: UsageBreakdown
      providers?: ProviderBreakdown
      status?: string
      message?: string
      phase?: string
      documentHeight?: number
      expandedControls?: number
    }) => {
      if (event.type === 'TRANSLATION_PROGRESS') {
        setProgress({ completed: event.completed ?? 0, total: event.total ?? 0 })
        setCachedCount(event.cached ?? 0)
        setCurrentUsage(event.usage ?? EMPTY_USAGE)
        setCurrentProviders(event.providers ?? EMPTY_PROVIDER_BREAKDOWN)
        setMessage(
          `已处理 ${event.translated ?? 0} 个，缓存 ${event.cached ?? 0} 个，跳过 ${event.skipped ?? 0} 个`,
        )
      }
      if (event.type === 'TRANSLATION_FOREGROUND_DONE') {
        setMessage('首屏内容已完成，正在后台翻译页面其余部分…')
      }
      if (event.type === 'TRANSLATION_QUALITY_REFINED') {
        setCurrentUsage(event.usage ?? EMPTY_USAGE)
        setCurrentProviders(event.providers ?? EMPTY_PROVIDER_BREAKDOWN)
      }
      if (event.type === 'AUTO_TRANSLATION_DONE') {
        setCurrentUsage(event.usage ?? EMPTY_USAGE)
      }
      if (event.type === 'YOUTUBE_USAGE') {
        setCurrentUsage(event.usage ?? EMPTY_USAGE)
      }
      if (event.type === 'YOUTUBE_SUBTITLE_STATUS') {
        setYoutubeStatusText(event.message ?? 'YouTube 字幕翻译状态已更新')
        setYoutubeBusy(event.status === 'translating')
      }
      if (event.type === 'PDF_EXPORT_PROGRESS') {
        setProgress({ completed: event.completed ?? 0, total: event.total ?? 0 })
        setMessage(
          event.phase === 'printing'
            ? '页面已整理完成，正在打开打印窗口…'
            : `正在加载长页面和评论… 已展开 ${event.expandedControls ?? 0} 处`,
        )
      }
    }
    chrome.runtime.onMessage.addListener(listener)
    const storageListener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: chrome.storage.AreaName,
    ) => {
      if (areaName !== 'local') return
      if (changes.microsoftCharacterUsage) {
        void readMicrosoftCharacterUsage().then(setMicrosoftUsage)
      }
      if (changes.deepSeekDailySpend) {
        void readDeepSeekDailySpend().then(setDeepSeekDailySpend)
      }
    }
    chrome.storage.onChanged.addListener(storageListener)
    return () => {
      chrome.runtime.onMessage.removeListener(listener)
      chrome.storage.onChanged.removeListener(storageListener)
    }
  }, [])

  const progressValue = useMemo(() => {
    if (!progress.total) return status === 'success' ? 100 : 0
    return Math.round((progress.completed / progress.total) * 100)
  }, [progress, status])

  const updateSetting = async (key: 'sourceLanguage' | 'targetLanguage', value: string) => {
    const next = { ...settings, [key]: value }
    setSettings(next)
    await saveSettings({ [key]: value })
    if (youtubeSubtitles) await updateYoutubeRuntime(next)
  }

  const updateDisplayMode = async (displayMode: ExtensionSettings['displayMode']) => {
    setSettings((current) => ({ ...current, displayMode }))
    await saveSettings({ displayMode })
    setStatus('success')
    setMessage('显示模式已切换，不会重新调用 DeepSeek')

    try {
      const tabId = await getActiveTabId()
      await ensureContentScript(tabId)
      await chrome.tabs.sendMessage(tabId, { type: 'CHANGE_DISPLAY_MODE', displayMode })
    } catch {
      // 设置会保留，并在下次可翻译页面中生效。
    }
  }

  const updateYoutubeLiveMode = async (youtubeLiveMode: ExtensionSettings['youtubeLiveMode']) => {
    const next = { ...settings, youtubeLiveMode }
    setSettings(next)
    await saveSettings({ youtubeLiveMode })
    setYoutubeStatusText(
      youtubeLiveMode === 'low-latency' ? '直播会先显示草稿并持续修正' : '直播只显示完整的最终译文',
    )
    if (youtubeSubtitles) await updateYoutubeRuntime(next)
  }

  const swapLanguages = async () => {
    if (settings.sourceLanguage === 'auto') return
    const next = {
      sourceLanguage: settings.targetLanguage,
      targetLanguage: settings.sourceLanguage,
    }
    setSettings((current) => ({ ...current, ...next }))
    await saveSettings(next)
  }

  const translate = async (forceRefresh = false) => {
    if (!hasTranslationCredential(settings)) {
      setStatus('error')
      setMessage('请先配置当前翻译策略所需的 API Key')
      await chrome.runtime.openOptionsPage()
      return
    }

    setStatus('working')
    setMessage(forceRefresh ? '正在跳过缓存并重新翻译…' : '正在读取页面文本与缓存…')
    setProgress({ completed: 0, total: 0 })
    setCachedCount(0)
    setCurrentUsage(EMPTY_USAGE)
    setCurrentProviders(EMPTY_PROVIDER_BREAKDOWN)

    try {
      const tabId = await getActiveTabId()
      await ensureContentScript(tabId)
      const response = (await chrome.tabs.sendMessage(tabId, {
        type: 'START_TRANSLATION',
        sourceLanguage: settings.sourceLanguage,
        targetLanguage: settings.targetLanguage,
        displayMode: settings.displayMode,
        liveMode: settings.youtubeLiveMode,
        forceRefresh,
      })) as PageResponse
      if (!response.ok) throw new Error(response.error || '翻译失败')
      setStatus('success')
      setCachedCount(response.cached ?? 0)
      setCurrentUsage(response.usage ?? EMPTY_USAGE)
      setCurrentProviders(response.providers ?? EMPTY_PROVIDER_BREAKDOWN)
      await loadBalance(true)
      if ((response.translated ?? 0) === 0 && (response.skipped ?? 0) > 0) {
        setMessage('检测到页面内容已是目标语言，无需翻译')
      } else {
        setMessage(
          forceRefresh
            ? `重新翻译完成，跳过同语言内容 ${response.skipped ?? 0} 个`
            : `翻译完成：${response.translated ?? 0} 个，缓存 ${response.cached ?? 0} 个，跳过 ${response.skipped ?? 0} 个`,
        )
      }
    } catch (error) {
      setStatus('error')
      setMessage(toFriendlyError(error))
    }
  }

  const toggleAutoTranslate = async () => {
    if (!currentSite) {
      setStatus('error')
      setMessage('当前页面不支持自动翻译')
      return
    }

    const enabling = !autoTranslate
    try {
      if (enabling) {
        const granted = await chrome.permissions.request({ origins: [currentSite.pattern] })
        if (!granted) throw new Error('未获得此网站的自动翻译权限')
      }

      const sites = enabling
        ? Array.from(new Set([...settings.autoTranslateSites, currentSite.origin]))
        : settings.autoTranslateSites.filter((origin) => origin !== currentSite.origin)
      await saveSettings({ autoTranslateSites: sites })
      const syncResult = (await chrome.runtime.sendMessage({ type: 'SYNC_AUTO_SITES' })) as {
        ok: boolean
        error?: string
      }
      if (!syncResult.ok) throw new Error(syncResult.error || '自动翻译设置失败')

      setSettings((current) => ({ ...current, autoTranslateSites: sites }))
      setAutoTranslate(enabling)
      setStatus('success')
      setMessage(enabling ? `进入 ${currentSite.hostname} 时将自动翻译` : '已关闭此网站的自动翻译')

      if (enabling) {
        await translate(false)
      } else {
        await chrome.permissions.remove({ origins: [currentSite.pattern] })
      }
    } catch (error) {
      setStatus('error')
      setMessage(toFriendlyError(error))
    }
  }

  const toggleYoutubeSubtitles = async () => {
    const isYoutube = currentSite?.hostname === 'www.youtube.com'
    if (!isYoutube || !currentSite) {
      setStatus('error')
      setMessage('请先打开 YouTube 视频页面')
      return
    }
    if (!hasTranslationCredential(settings)) {
      setStatus('error')
      setMessage('请先配置当前翻译策略所需的 API Key')
      await chrome.runtime.openOptionsPage()
      return
    }

    const enabling = !youtubeSubtitles
    try {
      if (enabling) {
        const granted = await chrome.permissions.request({ origins: ['https://www.youtube.com/*'] })
        if (!granted) throw new Error('未获得 YouTube 字幕访问权限')
      }
      await saveSettings({ youtubeSubtitlesEnabled: enabling })
      const syncResult = (await chrome.runtime.sendMessage({ type: 'SYNC_YOUTUBE_SCRIPT' })) as {
        ok: boolean
        error?: string
      }
      if (!syncResult.ok) throw new Error(syncResult.error || 'YouTube 字幕设置失败')

      const tabId = await getActiveTabId()
      await ensureContentScript(tabId)
      const response = (await chrome.tabs.sendMessage(tabId, {
        type: enabling ? 'START_YOUTUBE_SUBTITLES' : 'STOP_YOUTUBE_SUBTITLES',
        sourceLanguage: settings.sourceLanguage,
        targetLanguage: settings.targetLanguage,
        displayMode: settings.displayMode,
      })) as { ok: boolean; error?: string }
      if (!response.ok) throw new Error(response.error || 'YouTube 字幕翻译启动失败')

      setSettings((current) => ({ ...current, youtubeSubtitlesEnabled: enabling }))
      setYoutubeSubtitles(enabling)
      setYoutubeBusy(false)
      setYoutubeStatusText(enabling ? '字幕翻译已启动，请开启播放器 CC 字幕' : '字幕翻译已关闭')
    } catch (error) {
      setStatus('error')
      setMessage(toFriendlyError(error))
    }
  }

  const restore = async () => {
    setStatus('working')
    setMessage('正在恢复原文…')
    try {
      const tabId = await getActiveTabId()
      await ensureContentScript(tabId)
      const response = (await chrome.tabs.sendMessage(tabId, {
        type: 'RESTORE_PAGE',
      })) as PageResponse
      if (!response.ok) throw new Error(response.error || '恢复失败')
      setStatus('success')
      setMessage(response.restored ? `已恢复 ${response.restored} 个文本块` : '当前页面没有可恢复内容')
    } catch (error) {
      setStatus('error')
      setMessage(toFriendlyError(error))
    }
  }

  const exportPagePdf = async () => {
    setExportingPdf(true)
    setStatus('working')
    setMessage('正在从顶部逐屏加载并展开全部评论，长页面可能需要数分钟…')
    setProgress({ completed: 0, total: 100 })
    try {
      const tabId = await getActiveTabId()
      await ensureContentScript(tabId)
      const response = (await chrome.tabs.sendMessage(tabId, {
        type: 'EXPORT_PAGE_PDF',
        options: { autoLoad: true, expandComments: true },
      })) as PageResponse
      if (!response.ok) throw new Error(response.error || 'PDF 导出准备失败')
      setStatus('success')
      setProgress({ completed: 1, total: 1 })
      setMessage(
        `已提取 ${response.capturedFloorCount ?? 0}${response.expectedFloorCount ? ` / 当前模式目标 ${response.expectedFloorCount}` : ''} 个楼层、${response.capturedReplyCount ?? 0} 条回复、${response.contentImageCount ?? 0} 张正文图片；展开回复 ${response.replyExpansion?.expandedCount ?? 0} 处${response.replyExpansion?.expandableCountAfter ? `，仍有 ${response.replyExpansion.expandableCountAfter} 处未展开` : ''}，请选择“另存为 PDF”`,
      )
    } catch (error) {
      setStatus('error')
      setMessage(toFriendlyError(error))
    } finally {
      setExportingPdf(false)
    }
  }

  const openImageExport = async () => {
    setStatus('working')
    setMessage('正在打开图片选择器…')
    try {
      const tabId = await getActiveTabId()
      await ensureContentScript(tabId)
      const url = chrome.runtime.getURL(`image-export.html?tabId=${tabId}`)
      console.info('[Image Export] popup opening view', { tabId, url })
      await chrome.windows.create({
        url,
        type: 'popup',
        width: 1040,
        height: 780,
        focused: true,
      })
      setStatus('success')
      setMessage('图片选择器已打开')
      window.close()
    } catch (error) {
      setStatus('error')
      setMessage(toFriendlyError(error))
    }
  }

  const loadBalance = async (force: boolean) => {
    setBalanceLoading(true)
    setBalanceError('')
    try {
      const response = (await chrome.runtime.sendMessage({ type: 'GET_BALANCE', force })) as {
        ok: boolean
        balance?: BalanceSnapshot
        error?: string
      }
      if (!response.ok || !response.balance) throw new Error(response.error || '余额查询失败')
      setBalance(response.balance)
    } catch (error) {
      setBalanceError(toFriendlyError(error))
    } finally {
      setBalanceLoading(false)
    }
  }

  return (
    <main className="popup-shell">
      <header className="popup-header">
        <div className="brand-mark">译</div>
        <div>
          <h1>DeepSeek 翻译</h1>
          <p>当前网页 · 快速翻译</p>
        </div>
        <button className="icon-button" onClick={() => chrome.runtime.openOptionsPage()} aria-label="打开设置">
          <SettingsIcon />
        </button>
      </header>

      <section className="language-panel" aria-label="语言选择">
        <label>
          <span>源语言</span>
          <select
            disabled={!ready || status === 'working'}
            value={settings.sourceLanguage}
            onChange={(event) => void updateSetting('sourceLanguage', event.target.value)}
          >
            {LANGUAGES.map((language) => (
              <option key={language.code} value={language.code}>{language.label}</option>
            ))}
          </select>
        </label>

        <button
          className="swap-button"
          onClick={() => void swapLanguages()}
          disabled={settings.sourceLanguage === 'auto' || status === 'working'}
          title="交换语言"
          aria-label="交换源语言和目标语言"
        >
          ⇄
        </button>

        <label>
          <span>目标语言</span>
          <select
            disabled={!ready || status === 'working'}
            value={settings.targetLanguage}
            onChange={(event) => void updateSetting('targetLanguage', event.target.value)}
          >
            {LANGUAGES.filter((language) => language.code !== 'auto').map((language) => (
              <option key={language.code} value={language.code}>{language.label}</option>
            ))}
          </select>
        </label>
      </section>

      <section className="display-mode-panel" aria-label="显示模式">
        <span>显示模式</span>
        <div className="segmented-control">
          {([
            ['bilingual', '双语'],
            ['original', '原语言'],
            ['translated', '目标语言'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={settings.displayMode === value ? 'active' : ''}
              disabled={!ready || status === 'working'}
              onClick={() => void updateDisplayMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="auto-site-card">
        <div>
          <strong>自动翻译此网站</strong>
          <span>{currentSite?.hostname ?? '当前页面不可用'}</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={autoTranslate}
          className={`toggle-switch ${autoTranslate ? 'active' : ''}`}
          disabled={!ready || !currentSite || status === 'working'}
          onClick={() => void toggleAutoTranslate()}
        >
          <span />
        </button>
      </section>

      {currentSite?.hostname === 'www.youtube.com' && (
        <>
          <section className="auto-site-card youtube-card">
            <div>
              <strong>YouTube 字幕翻译</strong>
              <span className={youtubeBusy ? 'youtube-busy' : ''}>{youtubeStatusText}</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={youtubeSubtitles}
              className={`toggle-switch ${youtubeSubtitles ? 'active' : ''}`}
              disabled={!ready}
              onClick={() => void toggleYoutubeSubtitles()}
            >
              <span />
            </button>
          </section>
          <section className="youtube-mode-panel" aria-label="直播翻译模式">
            <span>直播模式</span>
            <div className="segmented-control youtube-mode-control">
              {([
                ['low-latency', '草稿低延迟'],
                ['sync-priority', '最终译文'],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={settings.youtubeLiveMode === value ? 'active' : ''}
                  disabled={!ready}
                  onClick={() => void updateYoutubeLiveMode(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        </>
      )}

      <section className={`status-card status-${status}`} aria-live="polite">
        <div className="status-row">
          <span className="status-dot" />
          <span>{message}</span>
          {status === 'working' && <span className="spinner" />}
        </div>
        {(status === 'working' || progressValue > 0) && (
          <div className="progress-track">
            <div className="progress-value" style={{ width: `${progressValue}%` }} />
          </div>
        )}
      </section>

      <button className="primary-button" disabled={!ready || status === 'working'} onClick={() => void translate(false)}>
        <TranslateIcon />
        {status === 'working'
          ? exportingPdf
            ? '准备 PDF…'
            : '翻译中…'
          : cachedCount > 0
            ? '使用缓存翻译'
            : '翻译当前页面'}
      </button>
      <div className="secondary-actions">
        <button className="secondary-button" disabled={status === 'working'} onClick={() => void translate(true)}>
          重新翻译
        </button>
        <button className="secondary-button" disabled={status === 'working'} onClick={() => void restore()}>
          恢复原文
        </button>
      </div>

      <section className="export-tools" aria-label="页面导出工具">
        <span className="export-tools-label">导出</span>
        <div className="export-tool-row">
          <div>
            <strong>长页面 PDF</strong>
            <span>自动加载评论，保留当前原文/译文显示</span>
          </div>
          <button
            type="button"
            className="export-tool-button"
            disabled={!ready || status === 'working'}
            onClick={() => void exportPagePdf()}
          >
            {exportingPdf ? '准备中…' : '导出 PDF'}
          </button>
        </div>
        <div className="export-tool-row image-export-row">
          <div>
            <strong>页面原图</strong>
            <span>选择正文图片，过滤头像与表情，打包为 ZIP</span>
          </div>
          <button
            type="button"
            className="export-tool-button"
            disabled={!ready || status === 'working'}
            onClick={() => void openImageExport()}
          >
            选择图片
          </button>
        </div>
      </section>

      <section className="usage-card" aria-label="Token 与费用统计">
        {settings.apiKey && <div className="balance-panel">
          <div className="balance-main">
            <span>DeepSeek 可用余额</span>
            <strong>{balanceLoading ? '查询中…' : balance ? formatBalance(balance.totalBalanceCny) : '--'}</strong>
            <button type="button" disabled={balanceLoading || !settings.apiKey} onClick={() => void loadBalance(true)}>
              刷新
            </button>
          </div>
          {balance && (
            <div className="balance-detail">
              <span>充值 {formatBalance(balance.toppedUpBalanceCny)}</span>
              <span>赠金 {formatBalance(balance.grantedBalanceCny)}</span>
              <span className={balance.isAvailable ? 'available' : 'unavailable'}>
                {balance.isAvailable ? '可调用' : '余额不足'}
              </span>
            </div>
          )}
          {balanceError && <div className="balance-error">{balanceError}</div>}
          <DeepSeekBudgetPanel
            spend={deepSeekDailySpend}
            dailyLimit={settings.deepSeekDailyBudgetCny}
          />
        </div>}
        {settings.microsoftTranslatorKey && (
          <MicrosoftUsagePanel
            usage={microsoftUsage}
            monthlyLimit={settings.microsoftMonthlyCharacterLimit}
          />
        )}
        <div className="usage-heading">
          <strong>本次 DeepSeek 用量</strong>
          <span>人民币估算</span>
        </div>
        <UsageRow label="本次翻译" tokens={currentUsage.totalTokens} cost={currentUsage.costUsd} rate={settings.usdCnyRate} />
        <div className="usage-breakdown">
          <UsageDetailRow tone="hit" label="输入（命中缓存）" tokens={currentUsage.cacheHitTokens} />
          <UsageDetailRow tone="miss" label="输入（未命中缓存）" tokens={currentUsage.cacheMissTokens} />
          <UsageDetailRow tone="output" label="输出" tokens={currentUsage.completionTokens} />
        </div>
        {(currentProviders.microsoftItems > 0 || currentProviders.deepSeekRequests > 0) && (
          <p className="usage-provider-note">
            本页实际请求：Microsoft {currentProviders.microsoftItems} 段 /{' '}
            {formatCharacters(currentProviders.microsoftCharacters)} 字符；DeepSeek{' '}
            {currentProviders.deepSeekRequests} 次 / {currentProviders.deepSeekItems} 段。
          </p>
        )}
        {currentUsage.totalTokens === 0 && (
          <p className="usage-empty-note">
            本次没有产生 DeepSeek Token：可能使用了 Microsoft Translator、本地缓存，或内容已是目标语言。
          </p>
        )}
      </section>

      <footer>
        <span className={`api-indicator ${hasTranslationCredential(settings) ? 'connected' : ''}`} />
        {formatProviderStatus(settings)}
        <span className="version-label">v{chrome.runtime.getManifest().version}</span>
        <button onClick={() => chrome.runtime.openOptionsPage()}>设置</button>
      </footer>
    </main>
  )
}

function DeepSeekBudgetPanel({ spend, dailyLimit }: { spend: DeepSeekDailySpend; dailyLimit: number }) {
  const used = Math.max(0, spend.costCny)
  const unlimited = !Number.isFinite(dailyLimit) || dailyLimit <= 0
  const percentage = unlimited ? 0 : Math.min(100, (used / dailyLimit) * 100)
  const remaining = unlimited ? 0 : Math.max(0, dailyLimit - used)
  const remainingPercentage = unlimited ? 0 : Math.max(0, 100 - percentage)
  return (
    <div className="deepseek-budget-panel">
      <div className="deepseek-budget-summary">
        <span>今日 DeepSeek</span>
        <strong>¥{used.toFixed(4)} / {unlimited ? '不限额' : `¥${dailyLimit.toFixed(2)}`}</strong>
      </div>
      {!unlimited && (
        <>
          <div className="deepseek-budget-remaining">
            <span>距离 ¥{dailyLimit.toFixed(2)} 还剩</span>
            <strong>¥{remaining.toFixed(4)} · {remainingPercentage.toFixed(1)}%</strong>
          </div>
          <div className="deepseek-budget-track" aria-label={`预算剩余 ${remainingPercentage.toFixed(1)}%`}>
            <div className="deepseek-budget-value" style={{ width: `${percentage}%` }} />
          </div>
        </>
      )}
      {!unlimited && percentage >= 100 && <p>已达到预算，混合模式将自动使用 Microsoft。</p>}
    </div>
  )
}

function MicrosoftUsagePanel({
  usage,
  monthlyLimit,
}: {
  usage: MicrosoftCharacterUsage
  monthlyLimit: number
}) {
  const safeLimit = Math.max(1, monthlyLimit || 2_000_000)
  const used = Math.max(0, usage.usedCharacters)
  const remaining = Math.max(0, safeLimit - used)
  const percentage = Math.min(100, (used / safeLimit) * 100)
  return (
    <div className="microsoft-usage-panel">
      <div className="microsoft-usage-heading">
        <strong>Microsoft 本月字符</strong>
        <span>本地统计</span>
      </div>
      <div className="microsoft-character-row">
        <span>已使用</span>
        <strong>{formatCharacters(used)} 字符</strong>
      </div>
      <div className="microsoft-character-row">
        <span>剩余</span>
        <strong>{formatCharacters(remaining)} 字符</strong>
      </div>
      <div className="microsoft-usage-track" aria-label={`已使用 ${percentage.toFixed(1)}%`}>
        <div className="microsoft-usage-value" style={{ width: `${percentage}%` }} />
      </div>
      <p>额度 {formatCharacters(safeLimit)} 字符/月；缓存命中不计入。</p>
    </div>
  )
}

function UsageRow({
  label,
  tokens,
  cost,
  rate,
}: {
  label: string
  tokens: number
  cost: number
  rate: number
}) {
  return (
    <div className="usage-row">
      <span>{label}</span>
      <strong>{formatTokens(tokens)} token</strong>
      <em>{formatCost(cost, rate)}</em>
    </div>
  )
}

function UsageDetailRow({
  tone,
  label,
  tokens,
}: {
  tone: 'hit' | 'miss' | 'output'
  label: string
  tokens: number
}) {
  return (
    <div className="usage-detail-row">
      <span className={`usage-swatch ${tone}`} />
      <span>{label}</span>
      <strong>{formatTokens(tokens)} tokens</strong>
    </div>
  )
}

function formatTokens(value: number) {
  return Math.round(value).toLocaleString('zh-CN')
}

function formatCharacters(value: number) {
  return Math.round(value).toLocaleString('zh-CN')
}

function formatBalance(value: number) {
  return `¥${value.toFixed(2)}`
}

function formatCost(usdValue: number, rate: number) {
  const cnyValue = usdValue * (Number.isFinite(rate) && rate > 0 ? rate : 6.8067)
  if (cnyValue === 0) return '¥0.000000'
  return `¥${cnyValue.toFixed(cnyValue < 0.01 ? 6 : 4)}`
}

function hasTranslationCredential(settings: ExtensionSettings) {
  if (settings.translationStrategy === 'deepseek') return Boolean(settings.apiKey)
  if (settings.translationStrategy === 'microsoft') return Boolean(settings.microsoftTranslatorKey)
  return Boolean(settings.apiKey || settings.microsoftTranslatorKey)
}

function formatProviderStatus(settings: ExtensionSettings) {
  if (!hasTranslationCredential(settings)) return '尚未配置翻译服务'
  if (settings.translationStrategy === 'microsoft') return 'Microsoft Translator 已配置'
  if (settings.translationStrategy === 'hybrid') return '微软 + DeepSeek 平衡模式'
  return `${settings.model} 已配置`
}

async function readLastTranslationUsage(): Promise<UsageBreakdown> {
  const stored = await chrome.storage.local.get({
    lastTranslationUsage: { usage: EMPTY_USAGE, completedAt: 0, pageUrl: '' },
  })
  const usage = stored.lastTranslationUsage?.usage as UsageBreakdown | undefined
  return usage ? { ...EMPTY_USAGE, ...usage } : EMPTY_USAGE
}

async function readMicrosoftCharacterUsage(): Promise<MicrosoftCharacterUsage> {
  const stored = await chrome.storage.local.get({
    microsoftCharacterUsage: EMPTY_MICROSOFT_USAGE,
  })
  const usage = stored.microsoftCharacterUsage as MicrosoftCharacterUsage | undefined
  if (!usage || usage.monthKey !== currentUtcMonthKey()) {
    return { ...EMPTY_MICROSOFT_USAGE, monthKey: currentUtcMonthKey() }
  }
  return { ...EMPTY_MICROSOFT_USAGE, ...usage }
}

async function readDeepSeekDailySpend(): Promise<DeepSeekDailySpend> {
  const stored = await chrome.storage.local.get({
    deepSeekDailySpend: EMPTY_DEEPSEEK_DAILY_SPEND,
  })
  const spend = stored.deepSeekDailySpend as DeepSeekDailySpend | undefined
  if (!spend || spend.dateKey !== currentLocalDateKey()) {
    return { ...EMPTY_DEEPSEEK_DAILY_SPEND, dateKey: currentLocalDateKey() }
  }
  return { ...EMPTY_DEEPSEEK_DAILY_SPEND, ...spend }
}

function currentUtcMonthKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

function currentLocalDateKey(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

async function getActiveTabId() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab.id) throw new Error('无法获取当前标签页')
  if (tab.url?.startsWith('chrome://') || tab.url?.startsWith('edge://') || tab.url?.startsWith('chrome-extension://')) {
    throw new Error('浏览器内部页面不允许插件翻译')
  }
  return tab.id
}

async function getCurrentSite(): Promise<CurrentSite | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab.url) return null
  try {
    const url = new URL(tab.url)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return {
      origin: url.origin,
      pattern: `${url.origin}/*`,
      hostname: url.hostname,
    }
  } catch {
    return null
  }
}

async function ensureContentScript(tabId: number) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'PING' })
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['assets/content.js'] })
  }
}

async function updateYoutubeRuntime(settings: ExtensionSettings) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab.id || !tab.url?.startsWith('https://www.youtube.com/')) return
  await ensureContentScript(tab.id)
  await chrome.tabs.sendMessage(tab.id, {
    type: 'START_YOUTUBE_SUBTITLES',
    sourceLanguage: settings.sourceLanguage,
    targetLanguage: settings.targetLanguage,
    displayMode: settings.displayMode,
    liveMode: settings.youtubeLiveMode,
  })
}

function toFriendlyError(error: unknown) {
  const text = error instanceof Error ? error.message : '发生未知错误'
  if (text.includes('Cannot access') || text.includes('The extensions gallery')) {
    return '此页面受浏览器保护，无法注入翻译脚本'
  }
  return text
}

function SettingsIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm8.5 3.5c0-.5-.05-.98-.14-1.45l2-1.56-2-3.46-2.47 1a8.7 8.7 0 0 0-2.51-1.45L15 2.45h-4l-.38 2.63a8.7 8.7 0 0 0-2.51 1.45l-2.47-1-2 3.46 2 1.56A7.8 7.8 0 0 0 5.5 12c0 .5.05.98.14 1.45l-2 1.56 2 3.46 2.47-1a8.7 8.7 0 0 0 2.51 1.45l.38 2.63h4l.38-2.63a8.7 8.7 0 0 0 2.51-1.45l2.47 1 2-3.46-2-1.56c.09-.47.14-.95.14-1.45Z" /></svg>
}

function TranslateIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.9 15.6 9.8 12.5l.04-.04A21.4 21.4 0 0 0 14.37 4H18V2h-7V0H9v2H2v2h10.45A19.4 19.4 0 0 1 8.5 11.35 19.5 19.5 0 0 1 5.62 7H3.6a21.5 21.5 0 0 0 3.56 5.5L.93 18.63 2.35 20l6.15-6.15 3.82 3.82.58-2.07ZM18.5 8h-2L12 20h2l1.12-3h4.75L21 20h2L18.5 8Zm-2.62 7 1.62-4.33L19.12 15h-3.24Z" /></svg>
}

export default Popup
