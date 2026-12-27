import {computed} from 'vue'
import {useRoute} from 'vue-router'
import {useEmailStore} from '@/store/email.js'

function folderParam(name) {
    return name === '.' || name === '..' || name.startsWith('~') ? '~' + name : name
}

export function folderRoute(name) {
    return {name: 'folder', params: {folderName: folderParam(name)}}
}

export function useCurrentFolder() {
    const route = useRoute()
    const store = useEmailStore()
    return computed(() => route.name === 'folder'
        ? store.folders.find(item => folderParam(item.name) === route.params.folderName)
        : undefined)
}
