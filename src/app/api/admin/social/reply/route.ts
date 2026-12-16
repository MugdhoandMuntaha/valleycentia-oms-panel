import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectToDatabase from '@/lib/mongodb';
import SocialConversation from '@/lib/models/SocialConversation';
import { getAuthorizedAdminOrNull } from '@/lib/serverAuth';
import { sanitizeNoSql } from '@/lib/sanitize';
import { sendMetaMediaMessage, sendMetaTextMessage } from '@/lib/social/metaGraph';
import { appendMerchantReplyToConversation } from '@/lib/social/service';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_MIME_TYPES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'application/pdf',
]);

export async function POST(req: NextRequest) {
    const admin = await getAuthorizedAdminOrNull('oms:social_orders');
    if (!admin) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        let conversationId = '';
        let text = '';
        let mediaUrl = '';
        let fileBuffer: Buffer | undefined;
        let fileName: string | undefined;
        let mimeType: string | undefined;

        const contentType = req.headers.get('content-type') || '';
        if (contentType.includes('multipart/form-data')) {
            const form = await req.formData();
            conversationId = String(form.get('conversationId') || '').trim();
            text = String(form.get('text') || '').trim();
            mediaUrl = String(form.get('mediaUrl') || '').trim();
            const rawFile = form.get('file');
            if (rawFile && typeof rawFile === 'object' && 'arrayBuffer' in rawFile && rawFile.size > 0) {
                if (rawFile.size > MAX_FILE_BYTES) {
                    return NextResponse.json(
                        { error: 'Attachment exceeds 10 MB limit.' },
                        { status: 400 }
                    );
                }
                const normalizedMime = (rawFile.type || '').toLowerCase();
                if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
                    return NextResponse.json(
                        { error: 'Unsupported file type. Allowed: JPG, PNG, WebP, GIF, MP4, PDF.' },
                        { status: 400 }
                    );
                }
                mimeType = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;
                fileName = rawFile.name || 'attachment';
                fileBuffer = Buffer.from(await rawFile.arrayBuffer());
            }
        } else {
            const rawJson: unknown = await req.json().catch(() => null);
            if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
                return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
            }
            const clean = sanitizeNoSql(rawJson as Record<string, unknown>);
            conversationId = String(clean.conversationId || '').trim();
            text = String(clean.text || '').trim();
            mediaUrl = String(clean.mediaUrl || '').trim();
        }

        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return NextResponse.json({ error: 'Invalid conversation ID' }, { status: 400 });
        }

        if (!text && !fileBuffer && !mediaUrl) {
            return NextResponse.json(
                { error: 'Enter a message or attach a photo/file to send.' },
                { status: 400 }
            );
        }

        if (mediaUrl && !/^https?:\/\//i.test(mediaUrl)) {
            return NextResponse.json(
                { error: 'Media URL must start with http:// or https://' },
                { status: 400 }
            );
        }

        await connectToDatabase();
        const conv = await SocialConversation.findById(conversationId).lean();
        if (!conv) {
            return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
        }

        const isSimulated = String(conv.threadId || '').startsWith('sim_');
        if (isSimulated) {
            const simMediaUrls: string[] = [];
            if (fileBuffer && mimeType && mimeType.startsWith('image/') && fileBuffer.length <= 180 * 1024) {
                simMediaUrls.push(`data:${mimeType};base64,${fileBuffer.toString('base64')}`);
            } else if (mediaUrl) {
                simMediaUrls.push(mediaUrl);
            }

            const appended = await appendMerchantReplyToConversation(conversationId, {
                externalMessageId: `sim_out_${Date.now()}`,
                text: text || (fileName ? `[Sent attachment: ${fileName}]` : ''),
                mediaUrls: simMediaUrls,
            });
            if (!appended) {
                return NextResponse.json({ error: 'Failed to save simulated reply' }, { status: 500 });
            }
            return NextResponse.json({
                ok: true,
                simulated: true,
                message: appended.message,
                conversation: appended.conversation,
            });
        }

        const recipientId = String(conv.senderId || conv.threadId || '').trim();
        if (!recipientId) {
            return NextResponse.json(
                { error: 'Conversation is missing recipient ID for Meta API reply.' },
                { status: 400 }
            );
        }

        let externalMessageId = `meta_out_${Date.now()}`;
        const persistedMediaUrls: string[] = [];

        if (fileBuffer || mediaUrl) {
            const mediaRes = await sendMetaMediaMessage({
                channel: conv.channel,
                recipientId,
                fileBuffer,
                fileName,
                mimeType,
                mediaUrl: mediaUrl || undefined,
                caption: text || undefined,
            });
            if (!mediaRes.ok) {
                return NextResponse.json(
                    { error: mediaRes.error || 'Failed to send media via Meta API' },
                    { status: 502 }
                );
            }
            if (mediaRes.externalMessageId) externalMessageId = mediaRes.externalMessageId;
            if (mediaRes.storedMediaUrl) persistedMediaUrls.push(mediaRes.storedMediaUrl);
        } else {
            const textRes = await sendMetaTextMessage({
                channel: conv.channel,
                recipientId,
                text,
            });
            if (!textRes.ok) {
                return NextResponse.json(
                    { error: textRes.error || 'Failed to send message via Meta API' },
                    { status: 502 }
                );
            }
            if (textRes.externalMessageId) externalMessageId = textRes.externalMessageId;
        }

        const storedText = text || (fileName ? `[Sent attachment: ${fileName}]` : '');
        const appended = await appendMerchantReplyToConversation(conversationId, {
            externalMessageId,
            text: storedText,
            mediaUrls: persistedMediaUrls,
        });

        if (!appended) {
            return NextResponse.json({ error: 'Sent to Meta, but failed to persist conversation.' }, { status: 500 });
        }

        return NextResponse.json({
            ok: true,
            message: appended.message,
            conversation: appended.conversation,
        });
    } catch (err) {
        console.error('[Social Reply API] Error:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Internal server error' },
            { status: 500 }
        );
    }
}
