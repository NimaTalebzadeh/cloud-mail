import {computed, ref} from 'vue'
import {useI18n} from 'vue-i18n'
import {ElMessage, ElMessageBox} from 'element-plus'
import {emailMove, emailRestore} from '@/request/email.js'
import {useEmailStore} from '@/store/email.js'

const successMessages = {
    move: 'movedToTrash',
    restore: 'restoreSuccessMsg',
    trashDelete: 'delSuccessMsg',
    physics: 'delSuccessMsg',
}

export function useMailActions() {
    const store = useEmailStore()
    const {t} = useI18n()
    const pending = ref(null)
    const moving = computed(() => pending.value === 'moveToFolder')

    async function changeMail(action, ids, request, confirmKey) {
        if (pending.value || !ids.length) return false
        pending.value = action
        try {
            if (confirmKey) {
                const confirmed = await ElMessageBox.confirm(t(confirmKey), {
                    confirmButtonText: t('confirm'),
                    cancelButtonText: t('cancel'),
                    type: 'warning'
                }).catch(() => false)
                if (!confirmed) return false
            }
            await request(ids)
            store.removeDetails(ids)
            store.mailChange = {action, ids}
            ElMessage({message: t(successMessages[action]), type: 'success', plain: true})
            return true
        } finally {
            pending.value = null
        }
    }

    function restoreMail(ids) {
        return changeMail('restore', ids, emailRestore)
    }

    async function moveMessages(folderId, ids, folderName) {
        if (pending.value || !ids.length) return false
        pending.value = 'moveToFolder'
        try {
            const name = folderName ?? store.folders.find(folder => folder.folderId === folderId)?.name
            const moved = await emailMove(ids, folderId)
            if (!moved.length) return false
            for (const id of moved) store.updateCachedEmail(id, {folderId})
            store.mailChange = {action: 'moveToFolder', ids: moved, folderId}
            const message = name ? t('movedToFolder', {name}) : t('movedMail')
            ElMessage({message, type: 'success', plain: true})
            return true
        } finally {
            pending.value = null
        }
    }

    return {changeMail, restoreMail, moveMessages, moving}
}
