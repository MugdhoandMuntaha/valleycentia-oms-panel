import { resolveDisplayMediaUrl } from './mediaUrl';
import { normalizeBdPhone, isValidBdPhone } from '../fraud/phone';
import type { NormalizedInboundMessage, SocialChannel } from './types';

export { resolveDisplayMediaUrl };

export const META_GRAPH_API_VERSION = (process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';

export interface MetaChannelCredentials {
    configured: boolean;
    accessToken: string;
    targetId: string;
    missingEnvHint: string;
}

export function getMetaChannelCredentials(
    channel: SocialChannel,
    env: Record<string, string | undefined> = process.env
): MetaChannelCredentials {
    if (channel === 'whatsapp') {
        const accessToken = (
            env.WHATSAPP_ACCESS_TOKEN ||
            env.META_WHATSAPP_ACCESS_TOKEN ||
            env.META_ACCESS_TOKEN ||
            ''
        ).trim();
        const targetId = (
            env.WHATSAPP_PHONE_NUMBER_ID ||
            env.META_WHATSAPP_PHONE_NUMBER_ID ||
            ''
        ).trim();
        return {
            configured: Boolean(accessToken && targetId),
            accessToken,
            targetId,
            missingEnvHint: 'Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID',
        };
    }

    if (channel === 'messenger') {
        const accessToken = (
            env.META_PAGE_ACCESS_TOKEN ||
            env.FACEBOOK_PAGE_ACCESS_TOKEN ||
            env.META_ACCESS_TOKEN ||
            ''
        ).trim();
        const targetId = (
            env.META_PAGE_ID ||
            env.FACEBOOK_PAGE_ID ||
            'me'
        ).trim();
        return {
            configured: Boolean(accessToken),
            accessToken,
            targetId,
            missingEnvHint: 'Set META_PAGE_ACCESS_TOKEN (and optionally META_PAGE_ID)',
        };
    }

    const accessToken = (
        env.META_INSTAGRAM_ACCESS_TOKEN ||
        env.META_PAGE_ACCESS_TOKEN ||
        env.META_ACCESS_TOKEN ||
        ''
    ).trim();
    const targetId = (
        env.META_INSTAGRAM_ACCOUNT_ID ||
        env.META_PAGE_ID ||
        'me'
    ).trim();
    return {
        configured: Boolean(accessToken),
        accessToken,
        targetId,
        missingEnvHint: 'Set META_INSTAGRAM_ACCESS_TOKEN (or META_PAGE_ACCESS_TOKEN) and META_INSTAGRAM_ACCOUNT_ID',
    };
}

export function buildWhatsAppTextPayload(recipientId: string, text: string) {
    return {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientId.replace(/^\+/, '').trim(),
        type: 'text',
        text: {
            preview_url: false,
            body: text,
        },
    };
}

export function buildWhatsAppMediaPayload(
    recipientId: string,
    mediaType: 'image' | 'video' | 'document',
    source: { id?: string; link?: string },
    caption?: string,
    filename?: string
) {
    const mediaPayload: Record<string, unknown> = {};
    if (source.id) mediaPayload.id = source.id;
    else if (source.link) mediaPayload.link = source.link;

    if (caption && caption.trim()) {
        mediaPayload.caption = caption.trim();
    }
    if (mediaType === 'document' && filename) {
        mediaPayload.filename = filename;
    }

    return {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientId.replace(/^\+/, '').trim(),
        type: mediaType,
        [mediaType]: mediaPayload,
    };
}

export function buildMessengerOrIgTextPayload(recipientId: string, text: string) {
    return {
        recipient: { id: recipientId.trim() },
        messaging_type: 'RESPONSE',
        message: { text },
    };
}

export function buildMessengerOrIgMediaPayload(
    recipientId: string,
    attachmentType: 'image' | 'video' | 'file',
    url: string
) {
    return {
        recipient: { id: recipientId.trim() },
        messaging_type: 'RESPONSE',
        message: {
            attachment: {
                type: attachmentType,
                payload: {
                    url,
                    is_reusable: true,
                },
            },
        },
    };
}

function getGraphBaseUrl(): string {
    return `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;
}

function parseMetaError(data: unknown, status: number): string {
    if (data && typeof data === 'object') {
        const err = (data as { error?: { message?: unknown; error_user_msg?: unknown; code?: unknown } }).error;
        if (err) {
            const msg = typeof err.error_user_msg === 'string' && err.error_user_msg
                ? err.error_user_msg
                : typeof err.message === 'string'
                  ? err.message
                  : `Meta API HTTP ${status}`;
            return err.code ? `${msg} (code ${String(err.code)})` : msg;
        }
    }
    return `Meta API request failed with HTTP ${status}`;
}

function resolveMediaCategory(mimeType: string): {
    waType: 'image' | 'video' | 'document';
    fbType: 'image' | 'video' | 'file';
} {
    const lower = (mimeType || '').toLowerCase();
    if (lower.startsWith('image/')) {
        return { waType: 'image', fbType: 'image' };
    }
    if (lower.startsWith('video/')) {
        return { waType: 'video', fbType: 'video' };
    }
    return { waType: 'document', fbType: 'file' };
}

export async function sendMetaTextMessage(params: {
    channel: SocialChannel;
    recipientId: string;
    text: string;
}): Promise<{ ok: boolean; externalMessageId?: string; error?: string }> {
    const creds = getMetaChannelCredentials(params.channel);
    if (!creds.configured) {
        return { ok: false, error: creds.missingEnvHint };
    }

    const body =
        params.channel === 'whatsapp'
            ? buildWhatsAppTextPayload(params.recipientId, params.text)
            : buildMessengerOrIgTextPayload(params.recipientId, params.text);

    try {
        const res = await fetch(`${getGraphBaseUrl()}/${encodeURIComponent(creds.targetId)}/messages`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${creds.accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
            cache: 'no-store',
        });

        const data = (await res.json().catch(() => ({}))) as {
            message_id?: string;
            messages?: Array<{ id?: string }>;
        };
        if (!res.ok) {
            return { ok: false, error: parseMetaError(data, res.status) };
        }

        const msgId =
            data?.messages?.[0]?.id ||
            data?.message_id ||
            `meta_out_${params.channel}_${Date.now()}`;
        return { ok: true, externalMessageId: String(msgId) };
    } catch (err) {
        return {
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to connect to Meta Graph API',
        };
    }
}

export async function sendMetaMediaMessage(params: {
    channel: SocialChannel;
    recipientId: string;
    fileBuffer?: Buffer;
    fileName?: string;
    mimeType?: string;
    mediaUrl?: string;
    caption?: string;
}): Promise<{
    ok: boolean;
    externalMessageId?: string;
    storedMediaUrl?: string;
    error?: string;
}> {
    const creds = getMetaChannelCredentials(params.channel);
    if (!creds.configured) {
        return { ok: false, error: creds.missingEnvHint };
    }

    const caption = (params.caption || '').trim();
    const mime = params.mimeType || 'image/jpeg';
    const { waType, fbType } = resolveMediaCategory(mime);

    try {
        // Direct file upload path (no external CDN needed)
        if (params.fileBuffer && params.fileBuffer.length > 0) {
            const safeName = params.fileName || 'attachment.jpg';
            const blobBytes = new Uint8Array(params.fileBuffer);
            const fileBlob = new Blob([blobBytes], { type: mime });

            if (params.channel === 'whatsapp') {
                const uploadForm = new FormData();
                uploadForm.append('messaging_product', 'whatsapp');
                uploadForm.append('type', mime);
                uploadForm.append('file', fileBlob, safeName);

                const uploadRes = await fetch(`${getGraphBaseUrl()}/${encodeURIComponent(creds.targetId)}/media`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${creds.accessToken}` },
                    body: uploadForm,
                    cache: 'no-store',
                });
                const uploadJson = (await uploadRes.json().catch(() => ({}))) as { id?: string };
                if (!uploadRes.ok || !uploadJson.id) {
                    return { ok: false, error: parseMetaError(uploadJson, uploadRes.status) };
                }

                const msgBody = buildWhatsAppMediaPayload(
                    params.recipientId,
                    waType,
                    { id: uploadJson.id },
                    caption,
                    safeName
                );
                const msgRes = await fetch(`${getGraphBaseUrl()}/${encodeURIComponent(creds.targetId)}/messages`, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${creds.accessToken}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(msgBody),
                    cache: 'no-store',
                });
                const msgJson = (await msgRes.json().catch(() => ({}))) as { messages?: Array<{ id?: string }> };
                if (!msgRes.ok) {
                    return { ok: false, error: parseMetaError(msgJson, msgRes.status) };
                }

                return {
                    ok: true,
                    externalMessageId: String(msgJson?.messages?.[0]?.id || `wa_media_${Date.now()}`),
                    storedMediaUrl: `whatsapp-media:${uploadJson.id}`,
                };
            }

            // Messenger / Instagram multipart file upload
            const form = new FormData();
            form.append('recipient', JSON.stringify({ id: params.recipientId.trim() }));
            form.append('messaging_type', 'RESPONSE');
            form.append(
                'message',
                JSON.stringify({
                    attachment: {
                        type: fbType,
                        payload: { is_reusable: true },
                    },
                })
            );
            form.append('filedata', fileBlob, safeName);

            const res = await fetch(`${getGraphBaseUrl()}/${encodeURIComponent(creds.targetId)}/messages`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${creds.accessToken}` },
                body: form,
                cache: 'no-store',
            });
            const data = (await res.json().catch(() => ({}))) as { message_id?: string };
            if (!res.ok) {
                return { ok: false, error: parseMetaError(data, res.status) };
            }

            if (caption) {
                await sendMetaTextMessage({
                    channel: params.channel,
                    recipientId: params.recipientId,
                    text: caption,
                });
            }

            const inlinePreview =
                mime.startsWith('image/') && params.fileBuffer.length <= 180 * 1024
                    ? `data:${mime};base64,${params.fileBuffer.toString('base64')}`
                    : '';

            return {
                ok: true,
                externalMessageId: String(data?.message_id || `meta_media_${Date.now()}`),
                storedMediaUrl: inlinePreview || undefined,
            };
        }

        // Public HTTPS media URL path (e.g. storefront catalog product image)
        const publicUrl = (params.mediaUrl || '').trim();
        if (!publicUrl || !/^https?:\/\//i.test(publicUrl)) {
            return { ok: false, error: 'A valid file or public image URL is required.' };
        }

        const inferredMedia = /\.(mp4|webm|mov)(\?|$)/i.test(publicUrl)
            ? { waType: 'video' as const, fbType: 'video' as const }
            : /\.pdf(\?|$)/i.test(publicUrl)
              ? { waType: 'document' as const, fbType: 'file' as const }
              : { waType: 'image' as const, fbType: 'image' as const };

        if (params.channel === 'whatsapp') {
            const msgBody = buildWhatsAppMediaPayload(
                params.recipientId,
                inferredMedia.waType,
                { link: publicUrl },
                caption
            );
            const msgRes = await fetch(`${getGraphBaseUrl()}/${encodeURIComponent(creds.targetId)}/messages`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${creds.accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(msgBody),
                cache: 'no-store',
            });
            const msgJson = (await msgRes.json().catch(() => ({}))) as { messages?: Array<{ id?: string }> };
            if (!msgRes.ok) {
                return { ok: false, error: parseMetaError(msgJson, msgRes.status) };
            }
            return {
                ok: true,
                externalMessageId: String(msgJson?.messages?.[0]?.id || `wa_url_${Date.now()}`),
                storedMediaUrl: publicUrl,
            };
        }

        const msgBody = buildMessengerOrIgMediaPayload(params.recipientId, inferredMedia.fbType, publicUrl);
        const res = await fetch(`${getGraphBaseUrl()}/${encodeURIComponent(creds.targetId)}/messages`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${creds.accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(msgBody),
            cache: 'no-store',
        });
        const data = (await res.json().catch(() => ({}))) as { message_id?: string };
        if (!res.ok) {
            return { ok: false, error: parseMetaError(data, res.status) };
        }

        if (caption) {
            await sendMetaTextMessage({
                channel: params.channel,
                recipientId: params.recipientId,
                text: caption,
            });
        }

        return {
            ok: true,
            externalMessageId: String(data?.message_id || `meta_url_${Date.now()}`),
            storedMediaUrl: publicUrl,
        };
    } catch (err) {
        return {
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to send media via Meta Graph API',
        };
    }
}

export async function fetchWhatsAppMediaBinary(mediaId: string): Promise<{
    ok: boolean;
    buffer?: Buffer;
    contentType?: string;
    error?: string;
}> {
    const creds = getMetaChannelCredentials('whatsapp');
    if (!creds.accessToken) {
        return { ok: false, error: 'WHATSAPP_ACCESS_TOKEN is not configured' };
    }

    try {
        const metaRes = await fetch(`${getGraphBaseUrl()}/${encodeURIComponent(mediaId)}`, {
            headers: { Authorization: `Bearer ${creds.accessToken}` },
            cache: 'no-store',
        });
        const metaJson = (await metaRes.json().catch(() => ({}))) as {
            url?: string;
            mime_type?: string;
        };
        if (!metaRes.ok || !metaJson.url) {
            return { ok: false, error: parseMetaError(metaJson, metaRes.status) };
        }

        const binRes = await fetch(metaJson.url, {
            headers: { Authorization: `Bearer ${creds.accessToken}` },
            cache: 'no-store',
        });
        if (!binRes.ok) {
            return { ok: false, error: `Failed to download WhatsApp media (HTTP ${binRes.status})` };
        }

        const arrBuf = await binRes.arrayBuffer();
        return {
            ok: true,
            buffer: Buffer.from(arrBuf),
            contentType: binRes.headers.get('content-type') || metaJson.mime_type || 'application/octet-stream',
        };
    } catch (err) {
        return {
            ok: false,
            error: err instanceof Error ? err.message : 'WhatsApp media download failed',
        };
    }
}

interface GraphConversationParticipant {
    id?: string;
    name?: string;
    username?: string;
}

interface GraphConversationMessage {
    id?: string;
    message?: string;
    created_time?: string;
    from?: GraphConversationParticipant;
    attachments?: {
        data?: Array<{
            image_data?: { url?: string };
            video_data?: { url?: string };
            file_url?: string;
        }>;
    };
}

export async function fetchMetaInboxMessages(): Promise<{
    messages: NormalizedInboundMessage[];
    syncedChannels: SocialChannel[];
    errors: string[];
}> {
    const out: NormalizedInboundMessage[] = [];
    const syncedChannels: SocialChannel[] = [];
    const errors: string[] = [];

    for (const channel of ['messenger', 'instagram'] as const) {
        const creds = getMetaChannelCredentials(channel);
        if (!creds.configured) continue;

        try {
            const fields = encodeURIComponent(
                'id,updated_time,participants{id,name,username},messages.limit(15){id,message,created_time,from,attachments{image_data,video_data,file_url}}'
            );
            const pageNode = channel === 'messenger' ? creds.targetId : (process.env.META_PAGE_ID || creds.targetId);
            const url = `${getGraphBaseUrl()}/${encodeURIComponent(pageNode)}/conversations?platform=${channel}&fields=${fields}&limit=15`;

            const res = await fetch(url, {
                headers: { Authorization: `Bearer ${creds.accessToken}` },
                cache: 'no-store',
            });
            const json = (await res.json().catch(() => ({}))) as {
                data?: Array<{
                    id?: string;
                    participants?: { data?: GraphConversationParticipant[] };
                    messages?: { data?: GraphConversationMessage[] };
                }>;
            };

            if (!res.ok) {
                errors.push(`${channel}: ${parseMetaError(json, res.status)}`);
                continue;
            }

            syncedChannels.push(channel);
            const conversations = Array.isArray(json.data) ? json.data : [];

            for (const conv of conversations) {
                const participants = Array.isArray(conv.participants?.data) ? conv.participants.data : [];
                const customer =
                    participants.find(
                        p =>
                            p?.id &&
                            String(p.id) !== String(creds.targetId) &&
                            String(p.id) !== String(process.env.META_PAGE_ID || '')
                    ) || participants[0];

                const customerId = String(customer?.id || conv.id || '').trim();
                if (!customerId) continue;

                const msgs = Array.isArray(conv.messages?.data) ? [...conv.messages.data].reverse() : [];
                for (const m of msgs) {
                    if (!m?.id) continue;
                    const fromId = String(m.from?.id || '').trim();
                    const isCustomer = !fromId || fromId === customerId;
                    const text = typeof m.message === 'string' ? m.message.trim() : '';

                    const mediaUrls: string[] = [];
                    for (const att of m.attachments?.data || []) {
                        const attUrl = att?.image_data?.url || att?.video_data?.url || att?.file_url;
                        if (typeof attUrl === 'string' && attUrl.trim()) {
                            mediaUrls.push(attUrl.trim());
                        }
                    }

                    if (!text && mediaUrls.length === 0) continue;

                    const normPhone = isValidBdPhone(normalizeBdPhone(customerId)) ? normalizeBdPhone(customerId) : null;

                    out.push({
                        channel,
                        externalMessageId: String(m.id),
                        threadId: customerId,
                        senderId: customerId,
                        senderName: typeof customer?.name === 'string' ? customer.name.trim() || null : null,
                        senderHandle: typeof customer?.username === 'string' ? customer.username.trim() || null : null,
                        senderPhone: normPhone,
                        role: isCustomer ? 'customer' : 'merchant',
                        text,
                        mediaUrls,
                        timestamp: m.created_time ? new Date(m.created_time) : new Date(),
                    });
                }
            }
        } catch (err) {
            errors.push(`${channel}: ${err instanceof Error ? err.message : 'Sync error'}`);
        }
    }

    return { messages: out, syncedChannels, errors };
}
