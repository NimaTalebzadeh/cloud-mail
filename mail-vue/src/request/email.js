import http from '@/axios/index.js';

export function emailMessage(emailId, admin = false, signal, noMsg = false) {
    return http.get(admin ? '/allEmail/message' : '/email/message', {params: {emailId}, signal, noMsg})
}

export function emailList(params, searchParams = {}) {
    const {type: searchType, text, startDate, endDate} = searchParams
    return http.get('/email/list', {params: {...params, searchType, text, startDate, endDate}})
}

export function emailDelete(emailIds) {
    return http.delete('/email/delete?emailIds=' + emailIds)
}

export function trashDelete(emailIds) {
    return http.delete('/email/trashDelete?emailIds=' + emailIds)
}

export function emailRestore(emailIds) {
    return http.put('/email/restore', {emailIds})
}

export function emailLatest(emailId, accountId, allReceive) {
    return http.get('/email/latest', {params: {emailId, accountId, allReceive}, noMsg: true, timeout: 35 * 1000})
}

export function emailMove(emailIds, folderId) {
    return http.put('/email/move', {emailIds, folderId})
}

export function emailRead(emailIds, unread) {
    return http.put('/email/read', {emailIds, unread})
}

export function emailSend(form,progress) {
    return http.post('/email/send', form,{
        onUploadProgress: (e) => {
            progress(e)
        },
        noMsg: true
    })
}
