export function trimMailSearch(value) {
    const text = (value ?? '').trim()
    const {read} = new TextEncoder().encodeInto(text, new Uint8Array(48))
    return text.slice(0, read).trimEnd()
}
