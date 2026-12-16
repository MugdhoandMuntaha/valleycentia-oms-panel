import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import { getAuthorizedAdminOrNull } from '@/lib/serverAuth';
import { syncCourierStatusInternal } from '@/lib/db/omsInternal';
import { getPathaoConfig, getProviderStatus } from '@/lib/couriers/config';
import { pathaoAdapter } from '@/lib/couriers/pathao';
import {
    aggregatePathaoOrdersInsight,
    normalizePathaoInsightRange,
    resolveInsightDateCutoff,
} from '@/lib/couriers/pathaoInsights';

const ACTIVE_SYNC_STATUSES = new Set([
    'confirmed',
    'processing',
    'shipped',
    'in_transit',
    'courier_hold',
    'partial_return',
    'paid_return',
    'returning',
]);

export async function GET(req: NextRequest) {
    const admin = await getAuthorizedAdminOrNull('oms:couriers');
    if (!admin) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const range = normalizePathaoInsightRange(req.nextUrl.searchParams.get('range'));
    const shouldSync = req.nextUrl.searchParams.get('sync') !== '0';
    const cutoff = resolveInsightDateCutoff(range);

    await connectToDatabase();

    const pathaoAvail = getProviderStatus('pathao');
    const pathaoConfig = getPathaoConfig();

    let warehouseName: string | null = null;
    let warehouseId: number | null = null;
    let pathaoConnected = false;

    if (pathaoAvail.isAvailable) {
        try {
            const warehouses = await pathaoAdapter.getWarehouses(pathaoConfig);
            if (Array.isArray(warehouses) && warehouses.length > 0) {
                warehouseName = warehouses[0].name || null;
                warehouseId = warehouses[0].id || null;
                pathaoConnected = true;
            }
        } catch {
            pathaoConnected = false;
        }
    }

    const baseQuery: Record<string, unknown> = {
        isDeleted: { $ne: true },
        'courier.provider': 'pathao',
    };

    if (cutoff) {
        baseQuery.$or = [
            { 'courier.bookedAt': { $gte: cutoff } },
            { createdAt: { $gte: cutoff } },
        ];
    }

    let orders = await Order.find(baseQuery)
        .select('_id status total shippingCost courier createdAt')
        .sort({ createdAt: -1 })
        .limit(500)
        .lean();

    let syncedOrdersCount = 0;
    let updatedOrdersCount = 0;

    if (shouldSync && pathaoAvail.isAvailable) {
        const staleCutoffMs = Date.now() - 20_000;
        const idsToSync = orders
            .filter(o => {
                if (!o.courier?.consignmentId) return false;
                const statusLower = (o.status || '').toLowerCase();
                if (!ACTIVE_SYNC_STATUSES.has(statusLower)) return false;
                const lastSynced = o.courier?.lastSyncedAt ? new Date(o.courier.lastSyncedAt).getTime() : 0;
                return !lastSynced || lastSynced < staleCutoffMs;
            })
            .slice(0, 30)
            .map(o => String(o._id));

        if (idsToSync.length > 0) {
            const syncRes = await syncCourierStatusInternal(idsToSync);
            syncedOrdersCount = syncRes.synced;
            updatedOrdersCount = syncRes.updated;
            pathaoConnected = pathaoConnected || syncRes.errors.length < idsToSync.length;

            orders = await Order.find(baseQuery)
                .select('_id status total shippingCost courier createdAt')
                .sort({ createdAt: -1 })
                .limit(500)
                .lean();
        }
    }

    const insight = aggregatePathaoOrdersInsight(orders, {
        range,
        syncedOrdersCount,
        updatedOrdersCount,
        warehouseName,
        warehouseId,
        pathaoConnected,
        environment: pathaoAvail.environment,
        lastUpdatedAt: new Date().toISOString(),
    });

    return NextResponse.json(
        { ok: true, insight },
        {
            status: 200,
            headers: {
                'Cache-Control': 'no-store',
            },
        }
    );
}
