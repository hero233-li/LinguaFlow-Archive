export async function ensureContentScript(tabId: number) {
    try {
        await chrome.tabs.sendMessage(tabId, {type: 'PING'})
        console.info('[Extension] content connection ready', {tabId, injected: false})
        return
    } catch {
        console.info('[Extension] content connection missing; injecting script', {tabId})
    }

    try {
        await chrome.scripting.executeScript({target: {tabId}, files: ['assets/content.js']})
    } catch (error) {
        console.error('[Extension] content script injection failed', {tabId, error})
        throw new Error(toContentConnectionError(error))
    }

    try {
        await chrome.tabs.sendMessage(tabId, {type: 'PING'})
        console.info('[Extension] content connection ready', {tabId, injected: true})
    } catch (error) {
        console.error('[Extension] content script did not respond after injection', {tabId, error})
        throw new Error('页面连接失败。请刷新原网页后重试；如果刚更新过插件，请先在扩展管理页重新加载插件。')
    }
}

function toContentConnectionError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    if (/Cannot access|extensions gallery|chrome:\/\/|edge:\/\/|about:/i.test(message)) {
        return '当前页面受浏览器保护，无法注入扩展脚本。请在普通 http/https 网页中使用。'
    }
    return '无法向原网页注入扩展脚本。请刷新原网页后重试；如果刚更新过插件，请先在扩展管理页重新加载插件。'
}
