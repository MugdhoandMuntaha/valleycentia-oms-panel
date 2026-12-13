export * from './types';
export * from './steadfast';
export * from './pathao';
export * from './redx';
export * from './carrybee';

import { steadfastAdapter } from './steadfast';
import { pathaoAdapter } from './pathao';
import { redxAdapter } from './redx';
import { carrybeeAdapter } from './carrybee';
import { CourierProvider, ICourierAdapter } from './types';

export const courierAdapters: Record<CourierProvider, ICourierAdapter> = {
    steadfast: steadfastAdapter,
    pathao: pathaoAdapter,
    redx: redxAdapter,
    carrybee: carrybeeAdapter,
};

export function getCourierAdapter(provider: CourierProvider): ICourierAdapter {
    const adapter = courierAdapters[provider];
    if (!adapter) {
        throw new Error(`Unsupported courier provider: ${provider}`);
    }
    return adapter;
}
