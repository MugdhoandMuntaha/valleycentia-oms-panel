import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import { getAuthorizedAdminOrNull } from '@/lib/serverAuth';
import { syncCourierStatusInternal } from '@/lib/db/omsInternal';
import { getPathaoConfig, getProviderStatus } from '@/lib/couriers/config';

const PAID_RETURN_SYNC_STATUSES = [
    'shipped',
    'in_transit',
    'courier_hold',
    'partial_delivered',
    'partial_return',
    'paid_return',
    'returning',
    'return_requested',
];

export async function POST(req: NextRequest) {
    try {
        const admin = await getAuthorizedAdminOrNull(['oms:couriers', 'oms:all_orders']);
        if (!admin) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        await connectToDatabase();

        const body = await req.json().catch(() => ({} as { orderIds?: string[]; limit?: number }));
        const requestedIds = Array.isArray(body?.orderIds)
            ? body.orderIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
            : [];
        const limit = typeof body?.limit === 'number' && body.limit > 0 ? Math.min(body.limit, 60) : 40;

        let targetOrderIds: string[] = [];
        if (requestedIds.length > 0) {
            const explicitOrders = await Order.find({
                _id: { $in: requestedIds },
                isDeleted: { $ne: true },
                'courier.provider': 'pathao',
                'courier.consignmentId': { $exists: true, $nin: [null, ''] },
            })
                .select('_id')
                .lean();
            targetOrderIds = explicitOrders.map((o) => String(o._id));
        } else {
            const candidateOrders = await Order.find({
                isDeleted: { $ne: true },
                'courier.provider': 'pathao',
                'courier.consignmentId': { $exists: true, $nin: [null, ''] },
                status: { $in: PAID_RETURN_SYNC_STATUSES },
            })
                .sort({ 'courier.lastSyncedAt': 1, updatedAt: -1 })
                .limit(limit)
                .select('_id')
                .lean();
            targetOrderIds = candidateOrders.map((o) => String(o._id));
        }

        const syncResult = targetOrderIds.length > 0
            ? await syncCourierStatusInternal(targetOrderIds)
            : { synced: 0, updated: 0, errors: [] as string[], results: [] };

        const paidReturnCount = await Order.countDocuments({
            isDeleted: { $ne: true },
            $or: [
                { status: 'paid_return' },
                { 'courier.status': 'paid_return' },
                { 'courier.rawStatus': { $regex: /paid[\s_-]*return/i } },
            ],
        });

        const providerStatus = getProviderStatus('pathao');
        const pathaoConfig = getPathaoConfig();

        return NextResponse.json({
            success: true,
            syncedCount: syncResult.synced,
            updatedCount: syncResult.updated,
            paidReturnCount,
            pathaoConnected: providerStatus.isAvailable,
            environment: pathaoConfig.env,
            syncedAt: new Date().toISOString(),
            errors: syncResult.errors,
        });
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to sync paid returns from Pathao';
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
