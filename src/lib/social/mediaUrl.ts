export function resolveDisplayMediaUrl(rawUrl: string): string {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('whatsapp-media:')) {
        const mediaId = trimmed.slice('whatsapp-media:'.length).trim();
        return `/api/admin/social/media/${encodeURIComponent(mediaId)}`;
    }
    if (
        trimmed.startsWith('https://') ||
        trimmed.startsWith('http://') ||
        trimmed.startsWith('/') ||
        trimmed.startsWith('data:image/')
    ) {
        return trimmed;
    }
    return '';
}

export function isLikelyVideoUrl(url: string): boolean {
    return /\.(mp4|webm|mov)(\?|$)/i.test(url);
}

export function isLikelyPdfUrl(url: string): boolean {
    return /\.pdf(\?|$)/i.test(url) || url.startsWith('data:application/pdf');
}
