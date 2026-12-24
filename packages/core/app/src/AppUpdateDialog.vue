<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import {
    Button,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@healseek/uikit-shadcnui'
import { useAppUpdate } from './useAppUpdate'

const props = defineProps<{ intervalMinutes: number; canShow: boolean }>()
const { t } = useI18n()
const { updateAvailable, remindLater } = useAppUpdate(props.intervalMinutes)

// 用户确认后才重新加载当前路由，保留手动保存表单的机会。
function refresh() {
    window.location.reload()
}
</script>

<template>
    <Dialog :open="canShow && updateAvailable">
        <DialogContent :show-close-button="false" @pointer-down-outside.prevent @escape-key-down.prevent>
            <DialogHeader>
                <DialogTitle>{{ t('appUpdate.title') }}</DialogTitle>
                <DialogDescription>{{ t('appUpdate.description') }}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
                <Button type="button" variant="outline" @click="remindLater">{{ t('appUpdate.later') }}</Button>
                <Button type="button" @click="refresh">{{ t('appUpdate.refresh') }}</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>
</template>
