import crypto from 'crypto';
import type {
    ICourierAdapter, BookParcelPayload, BookParcelResult,
    CourierStatusResult, CourierProvider, ParsedWebhookResult
} from './types';
import { getSteadfastConfig } from './config';
import { normalizeSteadfastStatus } from './normalizers/steadfast';

export class SteadfastAdapter implements ICourierAdapter {
    readonly provider: CourierProvider = 'steadfast';

    async bookParcel(payload: BookParcelPayload): Promise<BookParcelResult> {
        const config = getSteadfastConfig();

        if (config.isMock) {
            // Deterministic mock consignment
            const mockConsignmentId = `SF-MOCK-${payload.orderNumber.replace(/\D/g, '') || Date.now().toString().slice(-6)}`;
            const mockTrackingCode = `TRK-${mockConsignmentId}`;

            return {
                success: true,
                provider: 'steadfast',
                environment: 'mock',
                consignmentId: mockConsignmentId,
                trackingCode: mockTrackingCode,
                trackingUrl: `https://steadfast.com.bd/t/${mockTrackingCode}`,
                status: 'in_review',
                courierCharge: 70,
                rawResponse: { mock: true, order: { consignment_id: mockConsignmentId, tracking_code: mockTrackingCode } },
            };
        }

        if (!config.apiKey || !config.secretKey) {
            throw new Error('Steadfast API credentials are not configured.');
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
            const body = {
                invoice: payload.orderNumber,
                recipient_name: payload.customerName,
                recipient_phone: payload.customerPhone.replace(/\D/g, ''),
                recipient_address: payload.deliveryAddress,
                cod_amount: payload.codAmount,
                note: payload.internalNote || '',
            };

            const res = await fetch(`${config.baseUrl}/create_order`, {
                method: 'POST',
                headers: {
                    'Api-Key': config.apiKey,
                    'Secret-Key': config.secretKey,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(body),
                signal: controller.signal,
            });

            const data = await res.json();

            if (!res.ok || data.status !== 200 || !data.order) {
                const errMsg = data.message || (data.errors ? JSON.stringify(data.errors) : `HTTP ${res.status}`);
                return {
                    success: false,
                    provider: 'steadfast',
                    environment: 'live',
                    consignmentId: '',
                    status: 'failed',
                    error: `Steadfast booking failed: ${errMsg}`,
                    rawResponse: data,
                };
            }

            const consignmentId = String(data.order.consignment_id);
            const trackingCode = String(data.order.tracking_code || consignmentId);

            return {
                success: true,
                provider: 'steadfast',
                environment: 'live',
                consignmentId,
                trackingCode,
                trackingUrl: `https://steadfast.com.bd/t/${trackingCode}`,
                status: data.order.status || 'in_review',
                courierCharge: Number(data.order.delivery_fee) || 70,
                rawResponse: data,
            };
        } catch (err: unknown) {
            const isAbort = err instanceof Error && err.name === 'AbortError';
            return {
                success: false,
                provider: 'steadfast',
                environment: 'live',
                consignmentId: '',
                status: 'failed',
                error: isAbort ? 'Steadfast request timed out after 10s.' : (err instanceof Error ? err.message : 'Network error'),
            };
        } finally {
            clearTimeout(timeout);
        }
    }

    async getStatus(consignmentId: string): Promise<CourierStatusResult> {
        const config = getSteadfastConfig();

        if (config.isMock) {
            return {
                provider: 'steadfast',
                environment: 'mock',
                consignmentId,
                status: 'in_transit',
                normalizedStatus: 'in_transit',
                suggestedOrderStatus: 'in_transit',
                deliveryFee: 70,
                lastUpdated: new Date(),
                rawResponse: { mock: true, delivery_status: 'in_transit' },
            };
        }

        if (!config.apiKey || !config.secretKey) {
            throw new Error('Steadfast API credentials are not configured.');
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
            const res = await fetch(`${config.baseUrl}/status_by_cid/${encodeURIComponent(consignmentId)}`, {
                headers: {
                    'Api-Key': config.apiKey,
                    'Secret-Key': config.secretKey,
                },
                signal: controller.signal,
            });

            const rawText = await res.text();
            let data: Record<string, any> = {};
            try {
                data = rawText ? JSON.parse(rawText) : {};
            } catch {
                data = {};
            }
            if (!res.ok) {
                throw new Error(data.message || data.error || `Steadfast HTTP ${res.status}`);
            }
            const rawStatus = data.delivery_status || data.status || 'unknown';
            const norm = normalizeSteadfastStatus(rawStatus);

            return {
                provider: 'steadfast',
                environment: 'live',
                consignmentId,
                status: rawStatus,
                normalizedStatus: norm.internalCourierStatus,
                suggestedOrderStatus: norm.suggestedOrderStatus,
                deliveryFee: Number(data.delivery_fee) || undefined,
                collectedAmount: Number(data.collected_amount) || undefined,
                lastUpdated: new Date(),
                rawResponse: data,
            };
        } finally {
            clearTimeout(timeout);
        }
    }

    normalizeStatus(providerStatus: string): string {
        return normalizeSteadfastStatus(providerStatus).internalCourierStatus;
    }

    verifyWebhookSignature(_rawBody: string, tokenOrSignature: string): boolean {
        const config = getSteadfastConfig();
        const expected = config.webhookToken;
        if (!expected) return false;

        const expectedBuf = Buffer.from(expected);
        const givenBuf = Buffer.from(tokenOrSignature || '');
        if (expectedBuf.length !== givenBuf.length) return false;
        return crypto.timingSafeEqual(expectedBuf, givenBuf);
    }

    parseWebhookPayload(body: unknown): ParsedWebhookResult {
        const payload = (body || {}) as Record<string, unknown>;
        const consignmentId = String(payload.consignment_id || payload.order_id || '');
        const orderNumber = payload.invoice ? String(payload.invoice) : undefined;
        const rawStatus = String(payload.status || payload.delivery_status || 'unknown');

        const payloadHash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');

        return {
            consignmentId,
            orderNumber,
            rawStatus,
            payloadHash,
            raw: payload,
        };
    }

    async checkDeliverySuccess(phone: string): Promise<{
        totalOrders: number;
        successfulDeliveries: number;
        returnRatePercent: number;
        raw: unknown;
    } | null> {
        const config = getSteadfastConfig();
        if (config.isMock) {
            return {
                totalOrders: 5,
                successfulDeliveries: 4,
                returnRatePercent: 20,
                raw: { mock: true, phone },
            };
        }

        if (!config.apiKey || !config.secretKey) {
            return null;
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);

        try {
            const digits = phone.replace(/\D/g, '');
            const res = await fetch(`${config.baseUrl}/check_delivery_status/${digits}`, {
                headers: {
                    'Api-Key': config.apiKey,
                    'Secret-Key': config.secretKey,
                },
                signal: controller.signal,
            });

            if (!res.ok) return null;
            const data = await res.json();
            const total = Number(data.total_parcels || data.total_orders) || 0;
            const delivered = Number(data.delivered_parcels || data.delivered_orders) || 0;
            const cancelled = Number(data.cancelled_parcels || data.cancelled_orders) || 0;

            const returnRate = total > 0 ? Math.round((cancelled / total) * 100) : 0;

            return {
                totalOrders: total,
                successfulDeliveries: delivered,
                returnRatePercent: returnRate,
                raw: data,
            };
        } catch {
            return null;
        } finally {
            clearTimeout(timeout);
        }
    }
}

export const steadfastAdapter = new SteadfastAdapter();
