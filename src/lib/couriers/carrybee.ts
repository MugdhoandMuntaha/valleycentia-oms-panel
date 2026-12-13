import crypto from 'crypto';
import type {
    ICourierAdapter, BookParcelPayload, BookParcelResult,
    CourierStatusResult, CourierProvider, ParsedWebhookResult
} from './types';
import { normalizeCarrybeeStatus } from './normalizers/carrybee';

export class CarrybeeAdapter implements ICourierAdapter {
    readonly provider: CourierProvider = 'carrybee';

    async bookParcel(payload: BookParcelPayload): Promise<BookParcelResult> {
        const isMock = (process.env.CARRYBEE_MOCK || '').toLowerCase() === 'true';

        if (isMock) {
            const mockConsignmentId = `CB-MOCK-${payload.orderNumber.replace(/\D/g, '') || Date.now().toString().slice(-6)}`;
            return {
                success: true,
                provider: 'carrybee',
                environment: 'mock',
                consignmentId: mockConsignmentId,
                trackingCode: mockConsignmentId,
                trackingUrl: `https://carrybee.com/tracking?id=${mockConsignmentId}`,
                status: 'pending',
                courierCharge: 75,
                rawResponse: { mock: true, id: mockConsignmentId },
            };
        }

        const clientId = process.env.CARRYBEE_CLIENT_ID;
        const clientSecret = process.env.CARRYBEE_CLIENT_SECRET;
        if (!clientId || !clientSecret) {
            return {
                success: false,
                provider: 'carrybee',
                environment: 'live',
                consignmentId: '',
                status: 'failed',
                error: 'Carrybee courier credentials are not configured. Enable CARRYBEE_MOCK=true for testing.',
            };
        }

        throw new Error('NotImplemented: Carrybee live API integration is pending partner key verification.');
    }

    async getStatus(consignmentId: string): Promise<CourierStatusResult> {
        const isMock = (process.env.CARRYBEE_MOCK || '').toLowerCase() === 'true';

        if (isMock) {
            return {
                provider: 'carrybee',
                environment: 'mock',
                consignmentId,
                status: 'in_transit',
                normalizedStatus: 'in_transit',
                suggestedOrderStatus: 'in_transit',
                deliveryFee: 75,
                lastUpdated: new Date(),
                rawResponse: { mock: true },
            };
        }

        throw new Error('NotImplemented: Carrybee live tracking is pending credentials.');
    }

    normalizeStatus(providerStatus: string): string {
        return normalizeCarrybeeStatus(providerStatus).internalCourierStatus;
    }

    verifyWebhookSignature(_rawBody: string, tokenOrSignature: string): boolean {
        const expected = process.env.CARRYBEE_WEBHOOK_SECRET;
        if (!expected) return false;
        const expectedBuf = Buffer.from(expected);
        const givenBuf = Buffer.from(tokenOrSignature || '');
        if (expectedBuf.length !== givenBuf.length) return false;
        return crypto.timingSafeEqual(expectedBuf, givenBuf);
    }

    parseWebhookPayload(body: unknown): ParsedWebhookResult {
        const payload = (body || {}) as Record<string, unknown>;
        const consignmentId = String(payload.tracking_id || payload.consignment_id || payload.id || '');
        const orderNumber = payload.order_id || payload.invoice ? String(payload.order_id || payload.invoice) : undefined;
        const rawStatus = String(payload.status || 'unknown');
        const payloadHash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');

        return {
            consignmentId,
            orderNumber,
            rawStatus,
            payloadHash,
            raw: payload,
        };
    }
}

export const carrybeeAdapter = new CarrybeeAdapter();
