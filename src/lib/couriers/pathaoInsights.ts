export type PathaoInsightRange = 'today' | '7d' | '30d' | '90d' | 'all';

export type PathaoInsightBucketKey =
    | 'delivered'
    | 'active_deliveries'
    | 'on_hold'
    | 'regular_return'
    | 'paid_return'
    | 'partial_return'
    | 'exchange'
    | 'others';

export interface PathaoInsightBucketMeta {
    key: PathaoInsightBucketKey;
    label: string;
    color: string;
}

export const PATHAO_INSIGHT_BUCKETS: PathaoInsightBucketMeta[] = [
    { key: 'delivered', label: 'Delivered', color: '#059669' },
    { key: 'active_deliveries', label: 'Active Deliveries', color: '#34d399' },
    { key: 'on_hold', label: 'On hold', color: '#f97316' },
    { key: 'regular_return', label: 'Regular Return', color: '#e11d48' },
    { key: 'paid_return', label: 'Paid Return', color: '#f43f5e' },
    { key: 'partial_return', label: 'Partial Return', color: '#fda4af' },
    { key: 'exchange', label: 'Exchange', color: '#fecdd3' },
    { key: 'others', label: 'Others', color: '#0284c7' },
];

export interface PathaoInsightBucketStat {
    key: PathaoInsightBucketKey;
    label: string;
    color: string;
    count: number;
    pct: number;
    amount: number;
}

export interface PathaoInsightSummary {
    deliveryRatePct: number;
    returnRatePct: number;
    activeValue: number;
    deliveredValue: number;
    collectedAmount: number;
    totalDeliveryFee: number;
    unpaidReturnFee: number;
    syncedOrdersCount: number;
    updatedOrdersCount: number;
    warehouseName: string | null;
    warehouseId: number | null;
    pathaoConnected: boolean;
    environment: 'live' | 'sandbox' | 'mock' | null;
}

export interface PathaoOrdersInsightData {
    range: PathaoInsightRange;
    totalOrders: number;
    totalAmount: number;
    buckets: PathaoInsightBucketStat[];
    summary: PathaoInsightSummary;
    lastUpdatedAt: string;
}

export interface PathaoInsightOrderInput {
    status?: string | null;
    total?: number | null;
    shippingCost?: number | null;
    courier?: {
        status?: string | null;
        rawStatus?: string | null;
        codAmount?: number | null;
        collectedAmount?: number | null;
        courierCharge?: number | null;
    } | null;
}

export function normalizePathaoInsightRange(raw: string | null | undefined): PathaoInsightRange {
    const val = (raw || '').toLowerCase().trim();
    if (val === 'today' || val === '7d' || val === '30d' || val === '90d' || val === 'all') {
        return val;
    }
    return '30d';
}

export function resolveInsightDateCutoff(range: PathaoInsightRange, nowMs = Date.now()): Date | null {
    if (range === 'all') return null;
    if (range === 'today') {
        const d = new Date(nowMs);
        return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
    if (range === '7d') return new Date(nowMs - 7 * 86_400_000);
    if (range === '90d') return new Date(nowMs - 90 * 86_400_000);
    return new Date(nowMs - 30 * 86_400_000);
}

function normalizeToken(val: string | null | undefined): string {
    return (val || '').toLowerCase().trim().replace(/[- ]/g, '_');
}

export function classifyPathaoOrderBucket(input: {
    rawStatus?: string | null;
    courierStatus?: string | null;
    orderStatus?: string | null;
}): PathaoInsightBucketKey {
    const tokens = [
        normalizeToken(input.rawStatus),
        normalizeToken(input.courierStatus),
        normalizeToken(input.orderStatus),
    ].filter(Boolean);

    const has = (needle: string) => tokens.some(t => t.includes(needle));

    if (has('exchange')) {
        return 'exchange';
    }
    if (has('paid_return')) {
        return 'paid_return';
    }
    if (has('partial')) {
        return 'partial_return';
    }
    if (has('return')) {
        return 'regular_return';
    }
    if (has('hold') || has('delivery_failed') || has('failed')) {
        return 'on_hold';
    }
    if (has('delivered') || has('payment_invoice') || has('paid') || has('settled')) {
        return 'delivered';
    }
    if (has('cancel')) {
        return 'others';
    }
    if (
        has('transit') ||
        has('shipped') ||
        has('picked') ||
        has('pickup') ||
        has('accepted') ||
        has('assigned') ||
        has('sorting') ||
        has('out_for_delivery') ||
        has('pending')
    ) {
        return 'active_deliveries';
    }

    return 'others';
}

export function aggregatePathaoOrdersInsight(
    orders: PathaoInsightOrderInput[],
    meta: {
        range: PathaoInsightRange;
        syncedOrdersCount?: number;
        updatedOrdersCount?: number;
        warehouseName?: string | null;
        warehouseId?: number | null;
        pathaoConnected?: boolean;
        environment?: 'live' | 'sandbox' | 'mock' | null;
        lastUpdatedAt?: string;
    }
): PathaoOrdersInsightData {
    const counts = new Map<PathaoInsightBucketKey, number>();
    const amounts = new Map<PathaoInsightBucketKey, number>();
    for (const b of PATHAO_INSIGHT_BUCKETS) {
        counts.set(b.key, 0);
        amounts.set(b.key, 0);
    }

    let totalAmount = 0;
    let collectedAmount = 0;
    let totalDeliveryFee = 0;
    let unpaidReturnFee = 0;

    for (const order of orders) {
        const bucket = classifyPathaoOrderBucket({
            rawStatus: order.courier?.rawStatus,
            courierStatus: order.courier?.status,
            orderStatus: order.status,
        });
        const codVal = Number(order.courier?.codAmount ?? order.total ?? 0);
        const safeCod = Number.isFinite(codVal) ? Math.max(0, codVal) : 0;

        const feeVal = Number(order.courier?.courierCharge ?? order.shippingCost ?? 0);
        if (Number.isFinite(feeVal) && feeVal > 0) {
            totalDeliveryFee += feeVal;
        }

        const collVal = Number(order.courier?.collectedAmount ?? 0);
        if (bucket === 'partial_return' || bucket === 'regular_return') {
            // Partial / Regular Return: customer did NOT receive the order and did NOT pay the return charge
            if (Number.isFinite(feeVal) && feeVal > 0) {
                unpaidReturnFee += feeVal;
            }
        } else if (Number.isFinite(collVal) && collVal > 0) {
            collectedAmount += collVal;
        } else if (bucket === 'delivered') {
            collectedAmount += safeCod;
        }

        totalAmount += safeCod;
        counts.set(bucket, (counts.get(bucket) || 0) + 1);
        amounts.set(bucket, (amounts.get(bucket) || 0) + safeCod);
    }

    const totalOrders = orders.length;
    const buckets: PathaoInsightBucketStat[] = PATHAO_INSIGHT_BUCKETS.map(b => {
        const count = counts.get(b.key) || 0;
        const amount = Math.round(amounts.get(b.key) || 0);
        const pct = totalOrders > 0 ? Math.round((count / totalOrders) * 100) : 0;
        return {
            key: b.key,
            label: b.label,
            color: b.color,
            count,
            pct,
            amount,
        };
    });

    const deliveredCount = counts.get('delivered') || 0;
    const returnCount =
        (counts.get('regular_return') || 0) +
        (counts.get('paid_return') || 0) +
        (counts.get('partial_return') || 0);

    return {
        range: meta.range,
        totalOrders,
        totalAmount: Math.round(totalAmount),
        buckets,
        summary: {
            deliveryRatePct: totalOrders > 0 ? Math.round((deliveredCount / totalOrders) * 100) : 0,
            returnRatePct: totalOrders > 0 ? Math.round((returnCount / totalOrders) * 100) : 0,
            activeValue: Math.round(amounts.get('active_deliveries') || 0),
            deliveredValue: Math.round(amounts.get('delivered') || 0),
            collectedAmount: Math.round(collectedAmount),
            totalDeliveryFee: Math.round(totalDeliveryFee),
            unpaidReturnFee: Math.round(unpaidReturnFee),
            syncedOrdersCount: meta.syncedOrdersCount || 0,
            updatedOrdersCount: meta.updatedOrdersCount || 0,
            warehouseName: meta.warehouseName ?? null,
            warehouseId: meta.warehouseId ?? null,
            pathaoConnected: Boolean(meta.pathaoConnected),
            environment: meta.environment ?? null,
        },
        lastUpdatedAt: meta.lastUpdatedAt || new Date().toISOString(),
    };
}
