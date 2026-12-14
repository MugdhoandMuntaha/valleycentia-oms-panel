import type { NormalizedCourierStatus } from './types';

/**
 * Pure status normalizer for Carrybee Courier.
 */
export function normalizeCarrybeeStatus(raw: string): NormalizedCourierStatus {
    const s = (raw || '').toLowerCase().trim().replace(/[- ]/g, '_');

    if (s.includes('delivered') && !s.includes('partial') && !s.includes('return')) {
        return { rawStatus: raw, internalCourierStatus: 'delivered', suggestedOrderStatus: 'delivered' };
    }
    if (s.includes('paid') && s.includes('return')) {
        return { rawStatus: raw, internalCourierStatus: 'paid_return', suggestedOrderStatus: 'paid_return' };
    }
    if (s.includes('partial') && s.includes('return')) {
        return { rawStatus: raw, internalCourierStatus: 'partial_return', suggestedOrderStatus: 'partial_return' };
    }
    if (s.includes('partial')) {
        return { rawStatus: raw, internalCourierStatus: 'partial_delivered', suggestedOrderStatus: 'partial_delivered' };
    }
    if (s === 'returned' || s === 'return_received') {
        return { rawStatus: raw, internalCourierStatus: 'return_received', suggestedOrderStatus: 'return_received' };
    }
    if (s.includes('lost') || s.includes('missing')) {
        return { rawStatus: raw, internalCourierStatus: 'return_missing', suggestedOrderStatus: 'return_missing' };
    }
    if (s.includes('return')) {
        return { rawStatus: raw, internalCourierStatus: 'returning', suggestedOrderStatus: 'returning' };
    }
    if (s.includes('hold')) {
        return { rawStatus: raw, internalCourierStatus: 'courier_hold', suggestedOrderStatus: 'courier_hold' };
    }
    if (s.includes('cancelled')) {
        return { rawStatus: raw, internalCourierStatus: 'cancelled', suggestedOrderStatus: 'cancelled' };
    }
    if (s.includes('transit') || s.includes('picked') || s.includes('delivery') || s.includes('dispatched')) {
        return { rawStatus: raw, internalCourierStatus: 'in_transit', suggestedOrderStatus: 'in_transit' };
    }

    return { rawStatus: raw, internalCourierStatus: 'pending', suggestedOrderStatus: 'shipped' };
}
