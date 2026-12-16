import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedAdminOrNull } from '@/lib/serverAuth';
import { fetchWhatsAppMediaBinary } from '@/lib/social/metaGraph';

const SAFE_MEDIA_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;

export async function GET(
    _req: NextRequest,
    context: { params: Promise<{ mediaId: string }> }
) {
    const admin = await getAuthorizedAdminOrNull('oms:social_orders');
    if (!admin) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { mediaId } = await context.params;
    const cleanId = (mediaId || '').trim();
    if (!SAFE_MEDIA_ID_REGEX.test(cleanId)) {
        return NextResponse.json({ error: 'Invalid WhatsApp media ID' }, { status: 400 });
    }

    const result = await fetchWhatsAppMediaBinary(cleanId);
    if (!result.ok || !result.buffer) {
        return NextResponse.json(
            { error: result.error || 'Unable to fetch WhatsApp media' },
            { status: 502 }
        );
    }

    return new NextResponse(new Uint8Array(result.buffer), {
        status: 200,
        headers: {
            'Content-Type': result.contentType || 'application/octet-stream',
            'Cache-Control': 'private, max-age=3600',
        },
    });
}
