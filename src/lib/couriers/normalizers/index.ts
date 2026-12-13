export * from './types';
export * from './steadfast';
export * from './pathao';
export * from './redx';
export * from './carrybee';

import type { CourierProvider } from '../types';
import { normalizeSteadfastStatus } from './steadfast';
import { normalizePathaoStatus } from './pathao';
import { normalizeRedxStatus } from './redx';
import { normalizeCarrybeeStatus } from './carrybee';
import type { NormalizedCourierStatus, StatusNormalizerFn } from './types';

const normalizers: Record<CourierProvider, StatusNormalizerFn> = {
    steadfast: normalizeSteadfastStatus,
    pathao: normalizePathaoStatus,
    redx: normalizeRedxStatus,
    carrybee: normalizeCarrybeeStatus,
};

export function normalizeCourierStatus(provider: CourierProvider, rawStatus: string): NormalizedCourierStatus {
    const fn = normalizers[provider];
    if (!fn) {
        return {
            rawStatus,
            internalCourierStatus: 'pending',
            suggestedOrderStatus: 'shipped',
        };
    }
    return fn(rawStatus);
}
