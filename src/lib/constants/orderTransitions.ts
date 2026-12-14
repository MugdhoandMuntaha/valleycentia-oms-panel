export const VALID_ORDER_TRANSITIONS: Record<string, string[]> = {
    incomplete: ['pending', 'cancelled'],
    pending: ['confirmed', 'processing', 'on_hold', 'scheduled', 'cancelled'],
    confirmed: ['processing', 'on_hold', 'scheduled', 'cancelled'],
    on_hold: ['pending', 'confirmed', 'cancelled'],
    scheduled: ['pending', 'confirmed', 'cancelled'],
    processing: ['shipped', 'cancelled', 'on_hold'],
    shipped: ['in_transit', 'courier_hold', 'delivered', 'partial_delivered', 'partial_return', 'paid_return', 'returning', 'cancelled'],
    in_transit: ['delivered', 'partial_delivered', 'partial_return', 'paid_return', 'courier_hold', 'returning', 'cancelled'],
    courier_hold: ['in_transit', 'delivered', 'partial_delivered', 'partial_return', 'paid_return', 'returning', 'cancelled'],
    partial_delivered: ['delivered', 'partial_return', 'paid_return', 'returning', 'cancelled'],
    partial_return: ['return_received', 'return_missing'],
    paid_return: ['return_received', 'return_missing'],
    returning: ['paid_return', 'return_received', 'return_missing'],
    return_received: [],
    return_missing: [],
    delivered: ['return_requested', 'partial_return', 'paid_return', 'returning', 'refunded'],
    cancelled: [],
    refunded: [],
    return_requested: ['partial_return', 'paid_return', 'returning', 'cancelled'],
    returned: [],
};

export function canTransitionOrder(fromStatus: string, toStatus: string): boolean {
    const from = (fromStatus || '').toLowerCase();
    const to = (toStatus || '').toLowerCase();
    if (from === to) return true;
    const allowed = VALID_ORDER_TRANSITIONS[from];
    return Boolean(allowed && allowed.includes(to));
}

export const PARTIAL_DELIVERY_POINTS_MODE: 'none' | 'pro_rata' =
    (process.env.PARTIAL_DELIVERY_POINTS_MODE as 'none' | 'pro_rata') || 'none';
