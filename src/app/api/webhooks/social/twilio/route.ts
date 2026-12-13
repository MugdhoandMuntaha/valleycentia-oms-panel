import { NextRequest, NextResponse } from 'next/server';
import { parseTwilioWhatsAppPayload, verifyTwilioSignature } from '@/lib/social/webhooks';
import { ingestSocialMessages } from '@/lib/social/service';

function resolveTwilioRequestUrl(req: NextRequest): string {
    const explicit = process.env.TWILIO_WEBHOOK_URL?.trim();
    if (explicit) return explicit;

    const proto = req.headers.get('x-forwarded-proto');
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    if (proto && host) {
        return `${proto}://${host}${req.nextUrl.pathname}${req.nextUrl.search}`;
    }
    return req.url;
}

/**
 * Twilio WhatsApp Sandbox / Live Inbound Webhook (POST application/x-www-form-urlencoded)
 */
export async function POST(req: NextRequest) {
    try {
        const authToken = process.env.TWILIO_AUTH_TOKEN || '';
        if (!authToken) {
            return NextResponse.json({ error: 'Webhook auth token not configured' }, { status: 401 });
        }

        const rawBody = await req.text();
        const urlParams = new URLSearchParams(rawBody);
        const paramsObj: Record<string, string> = {};
        for (const [key, val] of urlParams.entries()) {
            paramsObj[key] = val;
        }

        const signature = req.headers.get('x-twilio-signature');
        const requestUrl = resolveTwilioRequestUrl(req);
        if (!verifyTwilioSignature(requestUrl, paramsObj, signature, authToken)) {
            return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
        }

        const message = parseTwilioWhatsAppPayload(paramsObj);
        if (message) {
            await ingestSocialMessages([message]);
        }

        return new NextResponse('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
            status: 200,
            headers: { 'Content-Type': 'text/xml; charset=utf-8' },
        });
    } catch (err) {
        console.error('[Social Webhook Twilio] Unexpected error:', err);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
