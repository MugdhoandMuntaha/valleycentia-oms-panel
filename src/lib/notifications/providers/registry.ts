import type { ISmsProvider } from './types';
import { mockSmsProvider } from './mock';
import { greenwebSmsProvider } from './greenweb';
import { twilioSmsProvider } from './twilio';

export function getSmsProvider(providerName?: string): ISmsProvider {
    const selected = (providerName || process.env.SMS_PROVIDER || 'mock').trim().toLowerCase();

    switch (selected) {
        case 'twilio':
            return twilioSmsProvider;
        case 'greenweb':
            return greenwebSmsProvider;
        case 'mock':
        default:
            return mockSmsProvider;
    }
}
