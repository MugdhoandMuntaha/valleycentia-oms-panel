import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import { syncCourierStatusInternal } from '@/lib/db/omsInternal';

export async function GET(req: NextRequest) {
    // 1. Bearer CRON_SECRET verification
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

    await connectToDatabase();

    // 2. Find eligible orders (in active transit states with consignmentId, oldest synced first)
    const activeStatuses = ['shipped', 'in_transit', 'courier_hold', 'partial_return', 'paid_return', 'returning'];
    const orders = await Order.find({
        isDeleted: { $ne: true },
        status: { $in: activeStatuses },
        'courier.consignmentId': { $exists: true, $ne: null },
    })
        .sort({ 'courier.lastSyncedAt': 1 })
        .limit(20);

    const orderIds = orders.map(o => String(o._id));
    const syncRes = orderIds.length > 0
        ? await syncCourierStatusInternal(orderIds)
        : { synced: 0, updated: 0, errors: [], results: [] };

    return NextResponse.json({
        syncedCount: syncRes.synced,
        updatedCount: syncRes.updated,
        totalQueued: orderIds.length,
        errors: syncRes.errors,
        timestamp: new Date().toISOString(),
    });
}
