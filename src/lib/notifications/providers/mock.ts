import type { ISmsProvider, SmsSendPayload, SmsSendResult } from './types';

export class MockSmsProvider implements ISmsProvider {
    readonly name = 'mock';

    async send(payload: SmsSendPayload): Promise<SmsSendResult> {
        // Deterministic mock message ID
        const messageId = `MOCK-SMS-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

        return {
            success: true,
            provider: 'mock',
            messageId,
            rawResponse: {
                mock: true,
                to: payload.to,
                length: payload.message.length,
                timestamp: new Date().toISOString(),
            },
        };
    }
}

export const mockSmsProvider = new MockSmsProvider();
