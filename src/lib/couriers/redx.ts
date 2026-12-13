import crypto from 'crypto';
import type {
    ICourierAdapter, BookParcelPayload, BookParcelResult,
    CourierStatusResult, CourierProvider, ParsedWebhookResult
} from './types';
import { normalizeRedxStatus } from './normalizers/redx';

export class RedxAdapter implements ICourierAdapter {
    readonly provider: CourierProvider = 'redx';

    async bookParcel(payload: BookParcelPayload): Promise<BookParcelResult> {
        const isMock = (process.env.REDX_MOCK || '').toLowerCase() === 'true';

        if (isMock) {
            const mockConsignmentId = `REDX-MOCK-${payload.orderNumber.replace(/\D/g, '') || Date.now().toString().slice(-6)}`;
            return {
                success: true,
                provider: 'redx',
                environment: 'mock',
                consignmentId: mockConsignmentId,
                trackingCode: mockConsignmentId,
                trackingUrl: `https://redx.com.bd/track/${mockConsignmentId}`,
                status: 'pickup_pending',
                courierCharge: 80,
                rawResponse: { mock: true, tracking_id: mockConsignmentId },
            };
        }

        const token = process.env.REDX_API_TOKEN;
        if (!token) {
            return {
                success: false,
                provider: 'redx',
                environment: 'live',
                consignmentId: '',
                status: 'failed',
                error: 'RedX courier credentials are not configured. Enable REDX_MOCK=true for testing.',
            };
        }

        throw new Error('NotImplemented: RedX live API integration is pending enterprise merchant key verification.');
    }

    async getStatus(consignmentId: string): Promise<CourierStatusResult> {
        const isMock = (process.env.REDX_MOCK || '').toLowerCase() === 'true';

        if (isMock) {
            return {
                provider: 'redx',
                environment: 'mock',
                consignmentId,
                status: 'in_transit',
                normalizedStatus: 'in_transit',
                suggestedOrderStatus: 'in_transit',
                deliveryFee: 80,
                lastUpdated: new Date(),
                rawResponse: { mock: true },
            };
        }

        throw new Error('NotImplemented: RedX live tracking is pending credentials.');
    }

    normalizeStatus(providerStatus: string): string {
        return normalizeRedxStatus(providerStatus).internalCourierStatus;
    }

    verifyWebhookSignature(_rawBody: string, tokenOrSignature: string): boolean {
        const expected = process.env.REDX_WEBHOOK_SECRET;
        if (!expected) return false;
        const expectedBuf = Buffer.from(expected);
        const givenBuf = Buffer.from(tokenOrSignature || '');
        if (expectedBuf.length !== givenBuf.length) return false;
        return crypto.timingSafeEqual(expectedBuf, givenBuf);
    }

    parseWebhookPayload(body: unknown): ParsedWebhookResult {
        const payload = (body || {}) as Record<string, unknown>;
        const consignmentId = String(payload.tracking_id || payload.consignment_id || '');
        const orderNumber = payload.merchant_invoice_id ? String(payload.merchant_invoice_id) : undefined;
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

export const redxAdapter = new RedxAdapter();
