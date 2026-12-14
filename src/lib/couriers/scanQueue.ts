export interface ProcessingScanOrderItem {
    id: string;
    orderNumber: string;
    customerName: string;
    customerPhone: string;
    destination: string;
    courierProvider: string | null;
    consignmentId: string | null;
    trackingNumber: string | null;
    totalAmount: number;
    itemCount: number;
    updatedAt: string;
    scanned?: boolean;
    scannedAt?: string;
}

export interface ProcessingScanProgress {
    total: number;
    scanned: number;
    left: number;
    percent: number;
}

export function computeProcessingScanProgress(items: ProcessingScanOrderItem[]): ProcessingScanProgress {
    const total = items.length;
    const scanned = items.filter((item) => Boolean(item.scanned)).length;
    const left = total - scanned;
    const percent = total > 0 ? Math.round((scanned / total) * 100) : 0;
    return { total, scanned, left, percent };
}

export interface MarkScannedOrderInput {
    id: string;
    order_number: string;
    shipping_name?: string | null;
    shipping_phone?: string | null;
    shipping_city?: string | null;
    shipping_address_line_1?: string | null;
    total?: number | null;
    items_count?: number | null;
    order_items?: unknown[] | null;
    items?: unknown[] | null;
    courier?: {
        provider?: string | null;
        consignmentId?: string | null;
    } | null;
    tracking_number?: string | null;
}

export function markProcessingOrderScanned(
    items: ProcessingScanOrderItem[],
    order: MarkScannedOrderInput,
    scannedAt: string
): ProcessingScanOrderItem[] {
    let found = false;
    const updated = items.map((item) => {
        if (item.id !== order.id) return item;
        found = true;
        return {
            ...item,
            courierProvider: order.courier?.provider ?? item.courierProvider,
            consignmentId: order.courier?.consignmentId ?? item.consignmentId,
            trackingNumber: order.tracking_number ?? item.trackingNumber,
            scanned: true,
            scannedAt,
        };
    });

    if (found) {
        return updated;
    }

    const lineItems = order.order_items ?? order.items;
    const itemCount =
        typeof order.items_count === 'number'
            ? order.items_count
            : Array.isArray(lineItems)
              ? lineItems.reduce((sum: number, entry: unknown) => {
                    const qty = (entry as { quantity?: number } | null)?.quantity;
                    return sum + (Number(qty) || 1);
                }, 0)
              : 0;

    const newItem: ProcessingScanOrderItem = {
        id: order.id,
        orderNumber: order.order_number,
        customerName: order.shipping_name || 'Customer',
        customerPhone: order.shipping_phone || '',
        destination: order.shipping_city || order.shipping_address_line_1 || 'Dhaka',
        courierProvider: order.courier?.provider || null,
        consignmentId: order.courier?.consignmentId || null,
        trackingNumber: order.tracking_number || null,
        totalAmount: Number(order.total) || 0,
        itemCount,
        updatedAt: new Date().toISOString(),
        scanned: true,
        scannedAt,
    };

    return [newItem, ...updated];
}

export function mergeRefreshedProcessingOrders(
    currentItems: ProcessingScanOrderItem[],
    freshDbItems: ProcessingScanOrderItem[]
): ProcessingScanOrderItem[] {
    const scannedItems = currentItems.filter((item) => Boolean(item.scanned));
    const scannedIds = new Set(scannedItems.map((item) => item.id));

    const remainingFresh: ProcessingScanOrderItem[] = [];
    const seenFresh = new Set<string>();
    for (const fresh of freshDbItems) {
        if (scannedIds.has(fresh.id) || seenFresh.has(fresh.id)) continue;
        seenFresh.add(fresh.id);
        remainingFresh.push({ ...fresh, scanned: false });
    }

    return [...remainingFresh, ...scannedItems];
}

export function filterProcessingQueue(
    items: ProcessingScanOrderItem[],
    filter: 'all' | 'left' | 'scanned',
    searchQuery?: string
): ProcessingScanOrderItem[] {
    const query = (searchQuery || '').trim().toLowerCase();

    const filtered = items.filter((item) => {
        if (filter === 'left' && item.scanned) return false;
        if (filter === 'scanned' && !item.scanned) return false;

        if (!query) return true;
        const haystack = [
            item.orderNumber,
            item.customerName,
            item.customerPhone,
            item.consignmentId || '',
            item.trackingNumber || '',
            item.courierProvider || '',
        ]
            .join(' ')
            .toLowerCase();
        return haystack.includes(query);
    });

    if (filter !== 'all') {
        return filtered;
    }

    const unscanned = filtered.filter((item) => !item.scanned);
    const scanned = filtered.filter((item) => Boolean(item.scanned));
    return [...unscanned, ...scanned];
}

export interface LiveScannedHandoverOrder {
    order: MarkScannedOrderInput & { total: number; status: string };
    scannedAtIso: string;
    courier: string;
    source: 'mobile' | 'web';
}

export function reconcileLiveProcessingQueue(
    currentProcessing: ProcessingScanOrderItem[],
    freshDbProcessing: ProcessingScanOrderItem[],
    liveScanned: LiveScannedHandoverOrder[],
    formatTime: (iso: string) => string
): ProcessingScanOrderItem[] {
    let next = [...currentProcessing];

    for (const entry of liveScanned) {
        next = markProcessingOrderScanned(
            next,
            entry.order,
            formatTime(entry.scannedAtIso)
        );
    }

    return mergeRefreshedProcessingOrders(next, freshDbProcessing);
}

export function reconcileLiveHandoverBatch<T extends { order: { id: string } }>(
    currentBatch: T[],
    liveScanned: LiveScannedHandoverOrder[],
    dismissedIds: Set<string>,
    toBatchItem: (entry: LiveScannedHandoverOrder) => T
): { batch: T[]; newlyAdded: LiveScannedHandoverOrder[] } {
    const existingIds = new Set(currentBatch.map((item) => item.order.id));
    const newlyAdded: LiveScannedHandoverOrder[] = [];

    for (const entry of liveScanned) {
        const id = entry.order.id;
        if (!id || existingIds.has(id) || dismissedIds.has(id)) continue;
        existingIds.add(id);
        newlyAdded.push(entry);
    }

    if (newlyAdded.length === 0) {
        return { batch: currentBatch, newlyAdded: [] };
    }

    const mapped = newlyAdded.map(toBatchItem);
    return {
        batch: [...mapped, ...currentBatch],
        newlyAdded,
    };
}
