export const EDITABLE_ORDER_ITEM_STATUSES = [
    'pending',
    'incomplete',
    'on_hold',
    'scheduled',
    'confirmed',
    'processing',
] as const;

export type EditableOrderItemStatus = (typeof EDITABLE_ORDER_ITEM_STATUSES)[number];

const EDITABLE_STATUS_SET = new Set<string>(EDITABLE_ORDER_ITEM_STATUSES);

export interface RequestedOrderItemInput {
    productId: string;
    sizeId?: string | null;
    quantity: number;
}

export interface NormalizedRequestedOrderItem {
    productId: string;
    sizeId: string | null;
    quantity: number;
}

export interface OrderItemSnapshot {
    productId: string;
    sizeId?: string | null;
    productName: string;
    sizeLabel?: string | null;
    unitPrice: number;
    quantity: number;
}

export interface StockDeltaItem {
    key: string;
    productId: string;
    sizeId: string | null;
    delta: number;
    prevQty: number;
    nextQty: number;
}

export interface EditableCatalogVariant {
    id: string;
    label: string;
    price: number;
    stockQuantity: number;
}

export interface EditableCatalogProduct {
    id: string;
    name: string;
    sku: string;
    price: number;
    stockQuantity: number;
    image: string | null;
    sizes: EditableCatalogVariant[];
}

export function canEditOrderItems(order: {
    status?: string | null;
    courier?: { consignmentId?: string | null } | null;
}): { editable: boolean; reason?: string } {
    const consignment = order.courier?.consignmentId ? String(order.courier.consignmentId).trim() : '';
    if (consignment) {
        return {
            editable: false,
            reason: 'Cannot edit items after a courier parcel has been booked.',
        };
    }

    const status = String(order.status || '').trim().toLowerCase();
    if (!EDITABLE_STATUS_SET.has(status)) {
        return {
            editable: false,
            reason: 'Items can only be edited before dispatch (Pending, Incomplete, On Hold, Scheduled, Confirmed, or Processing).',
        };
    }

    return { editable: true };
}

export function normalizeRequestedOrderItems(
    items: RequestedOrderItemInput[]
):
    | { ok: true; items: NormalizedRequestedOrderItem[] }
    | { ok: false; error: string } {
    if (!Array.isArray(items) || items.length === 0) {
        return { ok: false, error: 'An order must contain at least one item.' };
    }

    const merged = new Map<string, NormalizedRequestedOrderItem>();

    for (const raw of items) {
        const productId = typeof raw?.productId === 'string' ? raw.productId.trim() : '';
        if (!productId) {
            return { ok: false, error: 'Every item must reference a valid product.' };
        }
        const qty = Number(raw?.quantity);
        if (!Number.isInteger(qty) || qty < 1 || qty > 999) {
            return { ok: false, error: 'Item quantity must be a whole number between 1 and 999.' };
        }
        const sizeId =
            typeof raw?.sizeId === 'string' && raw.sizeId.trim() ? raw.sizeId.trim() : null;
        const key = `${productId}::${sizeId || 'base'}`;
        const existing = merged.get(key);
        if (existing) {
            existing.quantity = Math.min(999, existing.quantity + qty);
        } else {
            merged.set(key, { productId, sizeId, quantity: qty });
        }
    }

    return { ok: true, items: Array.from(merged.values()) };
}

export function computeOrderItemStockDeltas(
    previousItems: Array<{ productId?: unknown; sizeId?: unknown; quantity?: number }>,
    nextItems: Array<{ productId?: unknown; sizeId?: unknown; quantity?: number }>
): StockDeltaItem[] {
    const prevMap = new Map<string, { productId: string; sizeId: string | null; qty: number }>();
    const nextMap = new Map<string, { productId: string; sizeId: string | null; qty: number }>();

    for (const item of previousItems) {
        if (!item?.productId) continue;
        const productId = String(item.productId);
        const sizeId = item.sizeId ? String(item.sizeId) : null;
        const key = `${productId}::${sizeId || 'base'}`;
        const qty = Math.max(0, Number(item.quantity) || 0);
        const existing = prevMap.get(key);
        if (existing) existing.qty += qty;
        else prevMap.set(key, { productId, sizeId, qty });
    }

    for (const item of nextItems) {
        if (!item?.productId) continue;
        const productId = String(item.productId);
        const sizeId = item.sizeId ? String(item.sizeId) : null;
        const key = `${productId}::${sizeId || 'base'}`;
        const qty = Math.max(0, Number(item.quantity) || 0);
        const existing = nextMap.get(key);
        if (existing) existing.qty += qty;
        else nextMap.set(key, { productId, sizeId, qty });
    }

    const allKeys = new Set<string>([...prevMap.keys(), ...nextMap.keys()]);
    const deltas: StockDeltaItem[] = [];

    for (const key of allKeys) {
        const prev = prevMap.get(key);
        const next = nextMap.get(key);
        const prevQty = prev?.qty || 0;
        const nextQty = next?.qty || 0;
        const delta = nextQty - prevQty;
        if (delta === 0) continue;

        deltas.push({
            key,
            productId: next?.productId || prev!.productId,
            sizeId: next ? next.sizeId : prev!.sizeId,
            delta,
            prevQty,
            nextQty,
        });
    }

    return deltas;
}

export function computeEditedOrderTotals(input: {
    items: Array<{ unitPrice: number; quantity: number }>;
    discountAmount?: number | null;
    shippingCost?: number | null;
    tax?: number | null;
}): { subtotal: number; total: number } {
    const subtotal = input.items.reduce(
        (sum, i) => sum + Math.max(0, Number(i.unitPrice) || 0) * Math.max(1, Number(i.quantity) || 1),
        0
    );
    const discount = Math.max(0, Number(input.discountAmount) || 0);
    const shipping = Math.max(0, Number(input.shippingCost) || 0);
    const tax = Math.max(0, Number(input.tax) || 0);
    const total = Math.max(0, subtotal - discount + shipping + tax);

    return { subtotal, total };
}

function formatSnapshotLabel(item: { productName: string; sizeLabel?: string | null }): string {
    return item.sizeLabel ? `${item.productName} (${item.sizeLabel})` : item.productName;
}

export function buildOrderItemsDiffNote(
    previousItems: OrderItemSnapshot[],
    nextItems: OrderItemSnapshot[],
    oldTotal: number,
    newTotal: number
): string {
    const prevMap = new Map<string, { label: string; qty: number }>();
    const nextMap = new Map<string, { label: string; qty: number }>();

    for (const it of previousItems) {
        const key = `${it.productId}::${it.sizeId || 'base'}`;
        const existing = prevMap.get(key);
        const qty = Math.max(0, Number(it.quantity) || 0);
        if (existing) existing.qty += qty;
        else prevMap.set(key, { label: formatSnapshotLabel(it), qty });
    }

    for (const it of nextItems) {
        const key = `${it.productId}::${it.sizeId || 'base'}`;
        const existing = nextMap.get(key);
        const qty = Math.max(0, Number(it.quantity) || 0);
        if (existing) existing.qty += qty;
        else nextMap.set(key, { label: formatSnapshotLabel(it), qty });
    }

    const parts: string[] = [];
    const allKeys = new Set<string>([...prevMap.keys(), ...nextMap.keys()]);

    for (const key of allKeys) {
        const prev = prevMap.get(key);
        const next = nextMap.get(key);
        if (!prev && next) {
            parts.push(`Added ${next.qty}x ${next.label}`);
        } else if (prev && !next) {
            parts.push(`Removed ${prev.qty}x ${prev.label}`);
        } else if (prev && next && prev.qty !== next.qty) {
            parts.push(`Updated ${next.label} (${prev.qty} → ${next.qty})`);
        }
    }

    const summary = parts.length > 0 ? parts.join('; ') : 'Updated order items';
    return `${summary} — Total ৳${Math.round(oldTotal).toLocaleString()} → ৳${Math.round(newTotal).toLocaleString()}`;
}
