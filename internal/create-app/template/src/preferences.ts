import { definePreferences } from '@healseek/config/preferences'
import { appEnv } from './config/env'

const appPreferences = definePreferences({
    app: {
        name: appEnv.appName,
        title: appEnv.appTitle,
        homePath: '/dashboard/overview',
        menusMod: 'mixed' as const,
        // 更新探测默认开启，部署环境可按需覆盖，<= 0 表示关闭定时探测。
        // enableCheckUpdates: true,
        // checkUpdatesInterval: 1,
    },
    layout: {
        mode: 'sidebar' as const,
        sidebarVariant: 'inset' as const,
        sidebarCollapsible: 'icon' as const,
        contentLayout: 'full' as const,
    },
})

export { appPreferences }
export default appPreferences
