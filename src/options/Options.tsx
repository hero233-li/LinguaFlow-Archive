import { useEffect, useState } from 'react'
import { DEFAULT_SETTINGS, getSettings, saveSettings, type ExtensionSettings } from '../shared'

type Notice = { type: 'success' | 'error' | 'info'; text: string } | null

function Options() {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS)
  const [showKey, setShowKey] = useState(false)
  const [showMicrosoftKey, setShowMicrosoftKey] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  const [testing, setTesting] = useState<'deepseek' | 'microsoft' | null>(null)

  useEffect(() => {
    void getSettings().then(setSettings)
  }, [])

  const save = async () => {
    await saveSettings({
      apiKey: settings.apiKey.trim(),
      model: settings.model,
      translationStrategy: settings.translationStrategy,
      microsoftTranslatorKey: settings.microsoftTranslatorKey.trim(),
      microsoftTranslatorRegion: settings.microsoftTranslatorRegion.trim(),
      microsoftMonthlyCharacterLimit: Math.max(1, Math.round(settings.microsoftMonthlyCharacterLimit)),
      deepSeekDailyBudgetCny: Math.max(0, settings.deepSeekDailyBudgetCny),
      customGlossary: settings.customGlossary.trim(),
      usdCnyRate: settings.usdCnyRate,
    })
    setSettings((current) => ({
      ...current,
      apiKey: current.apiKey.trim(),
      microsoftTranslatorKey: current.microsoftTranslatorKey.trim(),
      microsoftTranslatorRegion: current.microsoftTranslatorRegion.trim(),
      microsoftMonthlyCharacterLimit: Math.max(1, Math.round(current.microsoftMonthlyCharacterLimit)),
      deepSeekDailyBudgetCny: Math.max(0, current.deepSeekDailyBudgetCny),
      customGlossary: current.customGlossary.trim(),
    }))
    setNotice({ type: 'success', text: '设置已保存' })
  }

  const testDeepSeek = async () => {
    await saveSettings({
      apiKey: settings.apiKey.trim(),
      model: settings.model,
      usdCnyRate: settings.usdCnyRate,
    })
    setTesting('deepseek')
    setNotice({ type: 'info', text: '正在连接 DeepSeek…' })
    try {
      const response = (await chrome.runtime.sendMessage({ type: 'TEST_API' })) as {
        ok: boolean
        error?: string
      }
      setNotice(
        response.ok
          ? { type: 'success', text: '连接成功，API Key 可用' }
          : { type: 'error', text: response.error || '连接失败' },
      )
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : '连接失败' })
    } finally {
      setTesting(null)
    }
  }

  const testMicrosoft = async () => {
    await saveSettings({
      microsoftTranslatorKey: settings.microsoftTranslatorKey.trim(),
      microsoftTranslatorRegion: settings.microsoftTranslatorRegion.trim(),
    })
    setTesting('microsoft')
    setNotice({ type: 'info', text: '正在连接 Microsoft Translator…' })
    try {
      const response = (await chrome.runtime.sendMessage({ type: 'TEST_MICROSOFT_API' })) as {
        ok: boolean
        error?: string
      }
      setNotice(
        response.ok
          ? { type: 'success', text: 'Microsoft Translator 连接成功' }
          : { type: 'error', text: response.error || 'Microsoft Translator 连接失败' },
      )
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : '连接失败' })
    } finally {
      setTesting(null)
    }
  }

  const hasRequiredCredential =
    settings.translationStrategy === 'deepseek'
      ? Boolean(settings.apiKey.trim())
      : settings.translationStrategy === 'microsoft'
        ? Boolean(settings.microsoftTranslatorKey.trim())
        : Boolean(settings.apiKey.trim() || settings.microsoftTranslatorKey.trim())

  return (
    <main className="settings-shell">
      <header>
        <div className="settings-logo">译</div>
        <div>
          <p>MICROSOFT + DEEPSEEK TRANSLATOR</p>
          <h1>翻译插件设置</h1>
        </div>
      </header>

      <section className="settings-card">
        <div className="section-heading">
          <div>
            <h2>翻译服务</h2>
            <p>支持 Microsoft Translator、DeepSeek 和混合路由。</p>
          </div>
          <span className="official-badge">Microsoft + DeepSeek</span>
        </div>

        <label className="field">
          <span>翻译策略</span>
          <select
            value={settings.translationStrategy}
            onChange={(event) =>
              setSettings((current) => ({
                ...current,
                translationStrategy: event.target.value as ExtensionSettings['translationStrategy'],
              }))
            }
          >
            <option value="hybrid">平衡模式（推荐：本地判定风险并智能分流）</option>
            <option value="microsoft">经济模式（仅 Microsoft Translator）</option>
            <option value="deepseek">质量模式（仅 DeepSeek）</option>
          </select>
          <small>网页首屏先由 Microsoft 快速覆盖，仅对当前可见的高风险段落使用 DeepSeek 精修；评论和字幕继续按质量风险分流。</small>
        </label>

        <label className="field">
          <span>API Key</span>
          <div className="key-input">
            <input
              type={showKey ? 'text' : 'password'}
              value={settings.apiKey}
              placeholder="sk-..."
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setSettings((current) => ({ ...current, apiKey: event.target.value }))}
            />
            <button onClick={() => setShowKey((value) => !value)}>{showKey ? '隐藏' : '显示'}</button>
          </div>
          <small>Key 保存在本机 chrome.storage.local，不会写入项目文件。</small>
        </label>

        <div className="provider-divider">
          <strong>Microsoft Translator</strong>
          <span>F0 免费层适合个人使用</span>
        </div>

        <label className="field">
          <span>Microsoft Translator Key</span>
          <div className="key-input">
            <input
              type={showMicrosoftKey ? 'text' : 'password'}
              value={settings.microsoftTranslatorKey}
              placeholder="Azure Translator Key"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) =>
                setSettings((current) => ({ ...current, microsoftTranslatorKey: event.target.value }))
              }
            />
            <button onClick={() => setShowMicrosoftKey((value) => !value)}>
              {showMicrosoftKey ? '隐藏' : '显示'}
            </button>
          </div>
        </label>

        <label className="field">
          <span>Azure 区域</span>
          <input
            value={settings.microsoftTranslatorRegion}
            placeholder="例如 eastasia；单服务全局资源可留空"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) =>
              setSettings((current) => ({ ...current, microsoftTranslatorRegion: event.target.value }))
            }
          />
          <small>区域值来自 Azure Translator 资源的“Keys and Endpoint”页面。</small>
        </label>

        <label className="field">
          <span>Microsoft 每月字符额度</span>
          <input
            type="number"
            min="1"
            step="1000"
            value={settings.microsoftMonthlyCharacterLimit}
            onChange={(event) =>
              setSettings((current) => ({
                ...current,
                microsoftMonthlyCharacterLimit: Math.max(1, Number(event.target.value) || 2_000_000),
              }))
            }
          />
          <small>F0 免费层默认为 2,000,000 字符/月；弹窗剩余额度按扩展本地成功请求估算。</small>
        </label>

        <label className="field">
          <span>翻译模型</span>
          <select
            value={settings.model}
            onChange={(event) =>
              setSettings((current) => ({
                ...current,
                model: event.target.value as ExtensionSettings['model'],
              }))
            }
          >
            <option value="deepseek-v4-flash">DeepSeek V4 Flash（推荐，速度优先）</option>
            <option value="deepseek-v4-pro">DeepSeek V4 Pro（质量优先）</option>
          </select>
        </label>

        <label className="field">
          <span>美元兑人民币汇率</span>
          <input
            type="number"
            min="0.1"
            max="100"
            step="0.0001"
            value={settings.usdCnyRate}
            onChange={(event) =>
              setSettings((current) => ({
                ...current,
                usdCnyRate: Number(event.target.value) || 6.8067,
              }))
            }
          />
          <small>用于将 DeepSeek 的美元价格换算为人民币；默认参考值为 1 USD = 6.8067 CNY。</small>
        </label>

        <label className="field">
          <span>DeepSeek 每日预算（人民币）</span>
          <input
            type="number"
            min="0"
            max="1000"
            step="0.1"
            value={settings.deepSeekDailyBudgetCny}
            onChange={(event) =>
              setSettings((current) => ({
                ...current,
                deepSeekDailyBudgetCny: Math.max(0, Number(event.target.value) || 0),
              }))
            }
          />
          <small>默认 ¥0.50/天。混合模式达到上限后自动改用 Microsoft；设为 0 表示不限制。</small>
        </label>

        <label className="field">
          <span>自定义术语表</span>
          <textarea
            rows={6}
            value={settings.customGlossary}
            placeholder={'每行一个：\nCentral Perk=中央公园咖啡馆\nThe One Where=老友记单集标题前缀'}
            spellCheck={false}
            onChange={(event) =>
              setSettings((current) => ({ ...current, customGlossary: event.target.value }))
            }
          />
          <small>格式为“源词=目标词”。此外会自动识别常见专名格式；手动术语表优先级最高，并同时约束 Microsoft 与 DeepSeek。</small>
        </label>

        {notice && <div className={`notice ${notice.type}`}>{notice.text}</div>}

        <div className="actions">
          <button className="test-button" disabled={Boolean(testing) || !settings.apiKey.trim()} onClick={() => void testDeepSeek()}>
            {testing === 'deepseek' ? '测试中…' : '测试 DeepSeek'}
          </button>
          <button className="test-button" disabled={Boolean(testing) || !settings.microsoftTranslatorKey.trim()} onClick={() => void testMicrosoft()}>
            {testing === 'microsoft' ? '测试中…' : '测试微软翻译'}
          </button>
          <button className="save-button" disabled={!hasRequiredCredential} onClick={() => void save()}>
            保存设置
          </button>
        </div>
      </section>

      <section className="privacy-card">
        <h3>隐私与使用范围</h3>
        <p>点击翻译后，可见文本会按所选策略发送给 Microsoft Translator 或 DeepSeek。密码输入框、代码块、表单输入和隐藏元素会被跳过。</p>
        <p>这是适合个人使用的纯前端扩展。若公开发布，API Key 不应由发布者内置，建议增加自己的鉴权后端。</p>
      </section>
    </main>
  )
}

export default Options
