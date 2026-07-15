import assert from 'node:assert/strict'
import test from 'node:test'
import {ensureContentScript} from '../src/extension/ensure-content-script.ts'

test('content connection verifies PING again after script injection', async () => {
    const calls: string[] = []
    let pingCount = 0
    const previousChrome = globalThis.chrome
    Object.assign(globalThis, {
        chrome: {
            tabs: {
                sendMessage: async () => {
                    pingCount += 1
                    calls.push(`ping-${pingCount}`)
                    if (pingCount === 1) throw new Error('Receiving end does not exist')
                    return {ok: true}
                },
            },
            scripting: {
                executeScript: async () => {
                    calls.push('inject')
                    return []
                },
            },
        },
    })
    try {
        await ensureContentScript(123)
        assert.deepEqual(calls, ['ping-1', 'inject', 'ping-2'])
    } finally {
        Object.assign(globalThis, {chrome: previousChrome})
    }
})

test('content connection reports a friendly error when injected listener stays unavailable', async () => {
    const previousChrome = globalThis.chrome
    Object.assign(globalThis, {
        chrome: {
            tabs: {sendMessage: async () => { throw new Error('Receiving end does not exist') }},
            scripting: {executeScript: async () => []},
        },
    })
    try {
        await assert.rejects(ensureContentScript(123), /页面连接失败/)
    } finally {
        Object.assign(globalThis, {chrome: previousChrome})
    }
})
