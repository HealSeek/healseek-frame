import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, type App } from 'vue'
import { useAppUpdate } from '../src/useAppUpdate'

let app: App | undefined
let host: HTMLDivElement
let hidden: boolean
const fetchMock = vi.fn<typeof fetch>()

function response(headers: Record<string, string> = {}, status = 200, redirected = false): Response {
    return { status, redirected, headers: new Headers(headers) } as Response
}

function mount(interval = 1) {
    let state!: ReturnType<typeof useAppUpdate>
    app = createApp(defineComponent({
        setup() {
            state = useAppUpdate(interval)
            return () => null
        },
    }))
    app.mount(host)
    return state
}

function visibility(value: boolean): void {
    hidden = value
    document.dispatchEvent(new Event('visibilitychange'))
}

async function settle(): Promise<void> {
    await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('BASE_URL', '/console/')
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(response({ ETag: 'v1' }))
    hidden = false
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    host = document.createElement('div')
    document.body.append(host)
})

afterEach(() => {
    app?.unmount()
    app = undefined
    host.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.useRealTimers()
})

describe('useAppUpdate', () => {
    it('checks the deployed base immediately with uncached HEAD and waits for completion before scheduling', async () => {
        let finish!: (value: Response) => void
        fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
        const state = mount(0.01)
        expect(fetchMock).toHaveBeenCalledOnce()
        expect(fetchMock).toHaveBeenCalledWith('/console/', {
            method: 'HEAD',
            cache: 'no-cache',
            redirect: 'manual',
            signal: expect.any(AbortSignal),
        })
        await vi.advanceTimersByTimeAsync(2_000)
        expect(fetchMock).toHaveBeenCalledOnce()
        finish(response({ ETag: 'v1' }))
        await settle()
        await vi.advanceTimersByTimeAsync(599)
        expect(fetchMock).toHaveBeenCalledOnce()
        await vi.advanceTimersByTimeAsync(1)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(state.updateAvailable.value).toBe(false)
    })

    it('falls back to the root URL when BASE_URL is empty', () => {
        vi.stubEnv('BASE_URL', '')
        mount()
        expect(fetchMock.mock.calls[0]?.[0]).toBe('/')
    })

    it('ignores unsuccessful, redirected, and headerless responses before establishing a baseline', async () => {
        fetchMock
            .mockRejectedValueOnce(new TypeError('offline'))
            .mockResolvedValueOnce(response({ ETag: 'error' }, 503))
            .mockResolvedValueOnce(response({ ETag: 'redirect' }, 302))
            .mockResolvedValueOnce(response({ ETag: 'login' }, 200, true))
            .mockResolvedValueOnce(response({ ETag: 'cached' }, 304))
            .mockResolvedValueOnce(response({ ETag: 'opaque' }, 0))
            .mockResolvedValueOnce(response())
            .mockResolvedValueOnce(response({ ETag: 'v1' }))
            .mockResolvedValueOnce(response({ ETag: 'v2' }))
        const state = mount()
        await settle()
        await vi.advanceTimersByTimeAsync(7 * 60_000)
        expect(state.updateAvailable.value).toBe(false)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(state.updateAvailable.value).toBe(true)
    })

    it('prefers ETag and never compares it with Last-Modified', async () => {
        fetchMock
            .mockResolvedValueOnce(response({ ETag: 'v1', 'Last-Modified': 'first' }))
            .mockResolvedValueOnce(response({ 'Last-Modified': 'second' }))
            .mockResolvedValueOnce(response({ ETag: 'v1', 'Last-Modified': 'third' }))
            .mockResolvedValueOnce(response({ ETag: 'v2' }))
        const state = mount()
        await settle()
        await vi.advanceTimersByTimeAsync(2 * 60_000)
        expect(state.updateAvailable.value).toBe(false)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(state.updateAvailable.value).toBe(true)
    })

    it('keeps using the Last-Modified baseline when ETag appears later', async () => {
        fetchMock
            .mockResolvedValueOnce(response({ 'Last-Modified': 'first' }))
            .mockResolvedValueOnce(response({ ETag: 'v2' }))
            .mockResolvedValueOnce(response({ ETag: 'v2', 'Last-Modified': 'first' }))
            .mockResolvedValueOnce(response({ 'Last-Modified': 'second' }))
        const state = mount()
        await settle()
        await vi.advanceTimersByTimeAsync(2 * 60_000)
        expect(state.updateAvailable.value).toBe(false)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(state.updateAvailable.value).toBe(true)
    })

    it('silently times out and retries the next interval', async () => {
        fetchMock.mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }))
        const state = mount()
        const signal = fetchMock.mock.calls[0]?.[1]?.signal
        await vi.advanceTimersByTimeAsync(10_000)
        expect(signal?.aborted).toBe(true)
        expect(state.updateAvailable.value).toBe(false)
        expect(fetchMock).toHaveBeenCalledOnce()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(state.updateAvailable.value).toBe(false)
    })

    it('pauses while hidden and checks immediately when visible', async () => {
        hidden = true
        mount()
        await vi.advanceTimersByTimeAsync(2 * 60_000)
        expect(fetchMock).not.toHaveBeenCalled()
        visibility(false)
        await settle()
        expect(fetchMock).toHaveBeenCalledOnce()
        visibility(true)
        await vi.advanceTimersByTimeAsync(2 * 60_000)
        expect(fetchMock).toHaveBeenCalledOnce()
        visibility(false)
        await settle()
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('aborts a hidden request and waits for its completion before checking again', async () => {
        let finish!: (value: Response) => void
        fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
        const state = mount()
        const signal = fetchMock.mock.calls[0]?.[1]?.signal
        visibility(true)
        expect(signal?.aborted).toBe(true)
        visibility(false)
        expect(fetchMock).toHaveBeenCalledOnce()
        // 即使取消后返回旧结果，也不能把它写入版本基线。
        finish(response({ ETag: 'stale' }))
        await settle()
        expect(fetchMock).toHaveBeenCalledTimes(2)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(state.updateAvailable.value).toBe(false)
    })

    it('stops during the dialog and preserves the ten-minute reminder across visibility changes', async () => {
        fetchMock.mockResolvedValueOnce(response({ ETag: 'v1' })).mockResolvedValue(response({ ETag: 'v2' }))
        const state = mount()
        await settle()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(state.updateAvailable.value).toBe(true)
        await vi.advanceTimersByTimeAsync(20 * 60_000)
        visibility(true)
        visibility(false)
        expect(fetchMock).toHaveBeenCalledTimes(2)

        state.remindLater()
        expect(state.updateAvailable.value).toBe(false)
        await vi.advanceTimersByTimeAsync(5 * 60_000)
        visibility(true)
        visibility(false)
        await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        await vi.advanceTimersByTimeAsync(1)
        expect(fetchMock).toHaveBeenCalledTimes(3)
        expect(state.updateAvailable.value).toBe(true)
    })

    it('checks an expired reminder when the hidden page becomes visible again', async () => {
        fetchMock.mockResolvedValueOnce(response({ ETag: 'v1' })).mockResolvedValue(response({ ETag: 'v2' }))
        const state = mount()
        await settle()
        await vi.advanceTimersByTimeAsync(60_000)
        state.remindLater()
        visibility(true)
        await vi.advanceTimersByTimeAsync(11 * 60_000)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        visibility(false)
        await settle()
        expect(fetchMock).toHaveBeenCalledTimes(3)
        expect(state.updateAvailable.value).toBe(true)
    })

    it('cleans up pending work and ignores responses arriving after unmount', async () => {
        let finish!: (value: Response) => void
        fetchMock.mockResolvedValueOnce(response({ ETag: 'v1' }))
            .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
        const removeListener = vi.spyOn(document, 'removeEventListener')
        const state = mount()
        await settle()
        await vi.advanceTimersByTimeAsync(60_000)
        const signal = fetchMock.mock.calls[1]?.[1]?.signal
        app!.unmount()
        app = undefined
        expect(signal?.aborted).toBe(true)
        expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
        finish(response({ ETag: 'v2' }))
        await settle()
        visibility(true)
        visibility(false)
        state.remindLater()
        await vi.advanceTimersByTimeAsync(20 * 60_000)
        expect(state.updateAvailable.value).toBe(false)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(vi.getTimerCount()).toBe(0)
    })
})
