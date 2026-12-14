import mongoose from 'mongoose';
import { updateOrderStatusInternal } from '@/lib/db/omsInternal';

export interface MobileOrderItemSummary {
    name: string;
    quantity: number;
    price: number;
    size: string | null;
}

export interface MobileOrderDetail {
    id: string;
    orderNumber: string;
    status: string;
    customerName: string;
    customerPhone: string;
    destination: string;
    address: string;
    paymentMethod: string;
    totalAmount: number;
    courierProvider: string | null;
    consignmentId: string | null;
    courierStatus: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    itemCount: number;
    items: MobileOrderItemSummary[];
    createdAt: string;
    updatedAt: string;
}

export function escapeMobileRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildMobileOrderLookupClauses(candidates: string[]): Record<string, unknown>[] {
    const clauses: Record<string, unknown>[] = [];
    for (const candidate of candidates) {
        const ciRegex = { $regex: `^${escapeMobileRegex(candidate)}$`, $options: 'i' };
        clauses.push(
            { orderNumber: candidate },
            { orderNumber: ciRegex },
            { trackingNumber: candidate },
            { trackingNumber: ciRegex },
            { 'courier.consignmentId': candidate },
            { 'courier.consignmentId': ciRegex }
        );
        if (mongoose.Types.ObjectId.isValid(candidate)) {
            clauses.push({ _id: new mongoose.Types.ObjectId(candidate) });
        }
    }
    return clauses;
}

export function serializeMobileOrder(doc: Record<string, any>): MobileOrderDetail {
    const rawItems = Array.isArray(doc.orderItems) ? doc.orderItems : [];
    const items: MobileOrderItemSummary[] = rawItems.map((item: Record<string, any>) => ({
        name: String(item.productName || 'Item'),
        quantity: Number(item.quantity) || 1,
        price: Number(item.totalPrice ?? item.unitPrice ?? 0),
        size: item.sizeLabel ? String(item.sizeLabel) : null,
    }));

    const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
    const createdAt = doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString();
    const updatedAt = doc.updatedAt ? new Date(doc.updatedAt).toISOString() : createdAt;

    return {
        id: String(doc._id),
        orderNumber: String(doc.orderNumber || ''),
        status: String(doc.status || 'pending'),
        customerName: String(doc.shippingName || 'Customer'),
        customerPhone: String(doc.shippingPhone || ''),
        destination: String(doc.shippingCity || doc.shippingAddressLine1 || 'Dhaka'),
        address: [doc.shippingAddressLine1, doc.shippingAddressLine2, doc.shippingCity]
            .filter(Boolean)
            .map(String)
            .join(', '),
        paymentMethod: String(doc.paymentMethod || 'cod'),
        totalAmount: Number(doc.total) || 0,
        courierProvider: doc.courier?.provider ? String(doc.courier.provider) : null,
        consignmentId: doc.courier?.consignmentId ? String(doc.courier.consignmentId) : null,
        courierStatus: doc.courier?.status ? String(doc.courier.status) : null,
        trackingNumber: doc.trackingNumber ? String(doc.trackingNumber) : null,
        trackingUrl: doc.trackingUrl ? String(doc.trackingUrl) : null,
        itemCount,
        items,
        createdAt,
        updatedAt,
    };
}

export async function advanceOrderToShipped(
    orderId: string,
    currentStatus: string,
    actor: { userId: string | null; name: string; isSystem: boolean },
    handoverNote: string
): Promise<{ error?: string }> {
    const intermediateOpts = {
        skipNotification: true,
        skipHandledIncrement: true,
        skipStorefrontSync: true,
    };

    if (['pending', 'on_hold', 'scheduled'].includes(currentStatus)) {
        const resConfirm = await updateOrderStatusInternal(
            orderId,
            'confirmed',
            `Auto-confirmed during mobile handover scan by ${actor.name}`,
            actor,
            intermediateOpts
        );
        if (resConfirm.error) return { error: resConfirm.error };

        const resProc = await updateOrderStatusInternal(
            orderId,
            'processing',
            `Moved to processing during mobile handover scan by ${actor.name}`,
            actor,
            intermediateOpts
        );
        if (resProc.error) return { error: resProc.error };
    } else if (currentStatus === 'confirmed') {
        const resProc = await updateOrderStatusInternal(
            orderId,
            'processing',
            `Moved to processing during mobile handover scan by ${actor.name}`,
            actor,
            intermediateOpts
        );
        if (resProc.error) return { error: resProc.error };
    }

    const shipRes = await updateOrderStatusInternal(orderId, 'shipped', handoverNote, actor);
    if (shipRes.error) return { error: shipRes.error };
    return {};
}
