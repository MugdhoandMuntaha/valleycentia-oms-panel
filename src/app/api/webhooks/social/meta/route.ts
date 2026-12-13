import { NextRequest, NextResponse } from 'next/server';
import {
    parseMetaWebhookPayload,
    verifyMetaSignature,
    verifyMetaVerifyToken,
} from '@/lib/social/webhooks';
import { ingestSocialMessages } from '@/lib/social/service';

/**
 * Meta Graph API Webhook Verification Handshake (GET)
 * Supports Instagram Messaging, Facebook Messenger, and WhatsApp Cloud API.
 */
export async function GET(req: NextRequest) {
    const mode = req.nextUrl.searchParams.get('hub.mode');
    const token = req.nextUrl.searchParams.get('hub.verify_token');
    const challenge = req.nextUrl.searchParams.get('hub.challenge') || '';

    const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN || '';
    if (mode === 'subscribe' && verifyMetaVerifyToken(token, expectedToken)) {
        return new NextResponse(challenge, {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
    }

    return NextResponse.json({ error: 'Forbidden: Invalid verify token' }, { status: 403 });
}

/**
 * Meta Graph API Inbound Message Webhook (POST)
 */
export async function POST(req: NextRequest) {
    try {
        const appSecret = process.env.META_APP_SECRET || '';
        if (!appSecret) {
            return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 401 });
        }

        const rawBody = await req.text();
        const sigHeader = req.headers.get('x-hub-signature-256');
        if (!verifyMetaSignature(rawBody, sigHeader, appSecret)) {
            return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
        }

        let parsedJson: unknown;
        try {
            parsedJson = JSON.parse(rawBody);
        } catch {
            return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
        }

        if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
            return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
        }

        const normalizedMessages = parseMetaWebhookPayload(parsedJson);
        if (normalizedMessages.length === 0) {
            const rootObj = parsedJson as {
                object?: unknown;
                entry?: Array<{ changes?: Array<{ field?: unknown; value?: Record<string, unknown> }>; messaging?: unknown[] }>;
            };
            const firstEntry = Array.isArray(rootObj.entry) ? rootObj.entry[0] : undefined;
            const changeSummary = Array.isArray(firstEntry?.changes)
                ? firstEntry.changes.map(c => ({
                      field: c?.field,
                      valueKeys: c?.value && typeof c.value === 'object' ? Object.keys(c.value) : [],
                      messageTypes: Array.isArray(c?.value?.messages)
                          ? (c.value.messages as Array<{ type?: unknown }>).map(m => m?.type)
                          : [],
                  }))
                : [];
            console.info('[Social Webhook Meta] 0 parsable messages:', JSON.stringify({
                object: rootObj.object,
                hasMessaging: Array.isArray(firstEntry?.messaging) ? firstEntry.messaging.length : 0,
                changes: changeSummary,
            }));
            return NextResponse.json({ ok: true, received: 0, processed: 0, ordersCreated: 0 });
        }

        const result = await ingestSocialMessages(normalizedMessages);
        console.info('[Social Webhook Meta] Ingested messages:', {
            received: normalizedMessages.length,
            processed: result.processed,
            ordersCreated: result.ordersCreated,
        });
        return NextResponse.json({
            ok: true,
            received: normalizedMessages.length,
            processed: result.processed,
            skippedDuplicates: result.skippedDuplicates,
            ordersCreated: result.ordersCreated,
        });
    } catch (err) {
        console.error('[Social Webhook Meta] Unexpected error:', err);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
