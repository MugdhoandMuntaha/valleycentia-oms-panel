import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { autoAssignOrdersInternal } from '@/lib/db/omsInternal';

export async function GET(req: NextRequest) {
    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    const expectedSecret = process.env.CRON_SECRET;

    if (!expectedSecret) {
        return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 500 });
    }

    const expectedBuf = Buffer.from(expectedSecret);
    const givenBuf = Buffer.from(token);

    if (expectedBuf.length !== givenBuf.length || !crypto.timingSafeEqual(expectedBuf, givenBuf)) {
        return NextResponse.json({ error: 'Unauthorized: Invalid cron secret' }, { status: 401 });
    }

    const autoAssignEnabled = (process.env.AUTO_ASSIGN_NEW_ORDERS || '').toLowerCase() === 'true';
    if (!autoAssignEnabled) {
        return NextResponse.json({
            success: true,
            message: 'Auto-assignment is disabled (AUTO_ASSIGN_NEW_ORDERS is false).',
            assignedCount: 0,
        });
    }

    try {
        const result = await autoAssignOrdersInternal('all_unassigned');
        return NextResponse.json({
            success: result.success,
            assignedCount: result.count,
            error: result.error,
        });
    } catch (err) {
        console.error('[Cron auto-assign] Error:', err);
        return NextResponse.json(
            { success: false, error: 'Auto-assign failed' },
            { status: 500 }
        );
    }
}
