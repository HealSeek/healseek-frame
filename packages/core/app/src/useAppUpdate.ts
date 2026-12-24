import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

const REQUEST_TIMEOUT = 10_000
const REMIND_LATER_DELAY = 10 * 60_000

/** 检查入口文件的版本标识，刷新决定交给使用方。 */
export function useAppUpdate(intervalMinutes: number): {
    updateAvailable: Ref<boolean>
    remindLater: () => void
} {
    const updateAvailable = ref(false)
    // 浏览器定时器使用有符号 32 位延迟，超出上限会导致密集请求。
    const interval = Math.min(intervalMinutes * 60_000, 2_147_483_647)
    let baseline: { header: string; value: string } | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let activeRequest: AbortController | undefined
    let disposed = false
    let checkAfterRequest = false
    let deferredUntil = 0

    function clearTimer(): void {
        clearTimeout(timer)
        timer = undefined
    }

    function schedule(delay: number): void {
        clearTimer()
        // 后台页和弹窗期间都不轮询，避免无效请求与重复提示。
        if (disposed || document.hidden || updateAvailable.value) return
        timer = setTimeout(() => { void check() }, delay)
    }

    async function check(): Promise<void> {
        if (disposed || document.hidden || updateAvailable.value) return
        // 可见性恢复可能早于旧请求结束，等旧请求释放后再检查。
        if (activeRequest) {
            checkAfterRequest = true
            return
        }
        const remaining = deferredUntil - Date.now()
        if (remaining > 0) {
            schedule(remaining)
            return
        }

        const request = new AbortController()
        activeRequest = request
        // 网络卡住时也要结束本轮，后续轮询才有机会恢复。
        const timeout = setTimeout(() => request.abort(), REQUEST_TIMEOUT)
        try {
            const response = await fetch(import.meta.env.BASE_URL || '/', {
                method: 'HEAD',
                cache: 'no-cache',
                // 登录跳转和 CDN 重定向不能充当入口文件的版本。
                redirect: 'manual',
                signal: request.signal,
            })
            if (disposed || request.signal.aborted || response.status !== 200 || response.redirected) return

            if (!baseline) {
                // 首次成功响应建立基线，失败或缺少标识时继续等待。
                const etag = response.headers.get('ETag')?.trim()
                const modified = response.headers.get('Last-Modified')?.trim()
                if (etag) baseline = { header: 'ETag', value: etag }
                else if (modified) baseline = { header: 'Last-Modified', value: modified }
            } else {
                // 两种标识含义不同，后续只比较建立基线时选中的头。
                const value = response.headers.get(baseline.header)?.trim()
                if (value && value !== baseline.value) updateAvailable.value = true
            }
        } catch {
            // 离线、超时和主动取消都静默处理，下轮仍可重试。
        } finally {
            clearTimeout(timeout)
            activeRequest = undefined
            const checkImmediately = checkAfterRequest
            checkAfterRequest = false
            // 从完成时间计时，慢请求不会与下一轮重叠。
            schedule(checkImmediately ? 0 : interval)
        }
    }

    function onVisibilityChange(): void {
        clearTimer()
        if (document.hidden) {
            // 取消后台请求，返回前台后重新获取有效响应。
            activeRequest?.abort()
        } else {
            void check()
        }
    }

    function remindLater(): void {
        if (disposed) return
        updateAvailable.value = false
        // 保存绝对截止时间，切换标签页不会绕过十分钟延迟。
        deferredUntil = Date.now() + REMIND_LATER_DELAY
        schedule(REMIND_LATER_DELAY)
    }

    onMounted(() => {
        document.addEventListener('visibilitychange', onVisibilityChange)
        void check()
    })

    onBeforeUnmount(() => {
        // 卸载后既不保留监听器，也不接受迟到的网络结果。
        disposed = true
        clearTimer()
        activeRequest?.abort()
        document.removeEventListener('visibilitychange', onVisibilityChange)
    })

    return { updateAvailable, remindLater }
}
