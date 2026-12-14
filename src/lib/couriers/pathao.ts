import crypto from 'crypto';
import type {
    ICourierAdapter, BookParcelPayload, BookParcelResult,
    CourierStatusResult, CourierProvider, ParsedWebhookResult
} from './types';
import { getPathaoConfig } from './config';
import { normalizePathaoStatus } from './normalizers/pathao';

interface TokenCacheEntry {
    accessToken: string;
    expiresAt: number;
}

// Namespaced token cache per environment ('sandbox' | 'production')
const tokenCache: Record<string, TokenCacheEntry> = {};

// Location cache
interface PathaoCity {
    city_id: number;
    city_name: string;
}

interface PathaoZone {
    zone_id: number;
    zone_name: string;
    city_id: number;
}

const locationCache: Record<string, { cities: PathaoCity[]; zones: Record<number, PathaoZone[]> }> = {};

export class PathaoAdapter implements ICourierAdapter {
    readonly provider: CourierProvider = 'pathao';

    private async getAccessToken(config: ReturnType<typeof getPathaoConfig>): Promise<string> {
        // Direct bearer token support for Pathao Commerce
        if (config.accessToken) {
            return config.accessToken;
        }

        const now = Date.now();
        const cached = tokenCache[config.env];

        if (cached && cached.expiresAt > now + 60000) {
            return cached.accessToken;
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
            const body = {
                client_id: config.clientId,
                client_secret: config.clientSecret,
                username: config.username,
                password: config.password,
                grant_type: 'password',
            };

            const res = await fetch(`${config.baseUrl}/aladdin/api/v1/issue-token`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                },
                body: JSON.stringify(body),
                signal: controller.signal,
            });

            if (!res.ok) {
                const text = await res.text();
                throw new Error(`Pathao auth failed (${res.status}): ${text}`);
            }

            const data = await res.json();
            const token = data.access_token;
            const expiresIn = Number(data.expires_in) || 3600;

            tokenCache[config.env] = {
                accessToken: token,
                expiresAt: now + expiresIn * 1000,
            };

            return token;
        } finally {
            clearTimeout(timeout);
        }
    }

    async getWarehouses(config: ReturnType<typeof getPathaoConfig>): Promise<Array<{ id: number; name: string; city_id: number; zone_id: number }>> {
        if (config.isMock) {
            return [{ id: 75465, name: 'VALLEY CENTIA', city_id: 39, zone_id: 141 }];
        }
        try {
            const isCommerceApi = config.baseUrl.includes('commerce-api.pathao.com') || Boolean(config.accessToken);
            const token = await this.getAccessToken(config);
            if (!isCommerceApi) {
                const res = await fetch(`${config.baseUrl}/aladdin/api/v1/stores`, {
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Accept': 'application/json',
                    },
                });
                if (res.ok) {
                    const data = await res.json();
                    const stores = data.data?.data || data.data;
                    if (Array.isArray(stores)) {
                        return stores.map((w: any) => ({
                            id: Number(w.store_id ?? w.id),
                            name: String(w.store_name ?? w.name ?? 'Store'),
                            city_id: Number(w.city_id ?? 39),
                            zone_id: Number(w.zone_id ?? 141),
                        }));
                    }
                }
            }
            const res = await fetch(`${config.baseUrl}/api/v2/warehouses`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json',
                },
            });
            if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data.data)) {
                    return data.data.map((w: any) => ({
                        id: w.id,
                        name: w.name,
                        city_id: w.city_id,
                        zone_id: w.zone_id,
                    }));
                }
            }
        } catch {
            // fallback
        }
        return [{ id: 75465, name: 'VALLEY CENTIA', city_id: 39, zone_id: 141 }];
    }

    async getCitiesAndZones(config: ReturnType<typeof getPathaoConfig>): Promise<{
        cities: PathaoCity[];
        zones: Record<number, PathaoZone[]>;
    }> {
        if (locationCache[config.env]) {
            return locationCache[config.env];
        }

        // Standard Bangladesh cities & zones map for Pathao
        const defaultCities = [
            { city_id: 1, city_name: 'Dhaka' },
            { city_id: 2, city_name: 'Chittagong' },
            { city_id: 3, city_name: 'Sylhet' },
            { city_id: 39, city_name: 'Saidpur / Nilphamari' },
            { city_id: 4, city_name: 'Rajshahi' },
            { city_id: 5, city_name: 'Khulna' },
            { city_id: 6, city_name: 'Barisal' },
            { city_id: 7, city_name: 'Rangpur' },
        ];

        const defaultZones: Record<number, PathaoZone[]> = {
            1: [
                { zone_id: 101, zone_name: 'Gulshan', city_id: 1 },
                { zone_id: 102, zone_name: 'Dhanmondi', city_id: 1 },
                { zone_id: 103, zone_name: 'Uttara', city_id: 1 },
                { zone_id: 104, zone_name: 'Mirpur', city_id: 1 },
                { zone_id: 105, zone_name: 'Banani', city_id: 1 },
                { zone_id: 106, zone_name: 'Mohammadpur', city_id: 1 },
                { zone_id: 107, zone_name: 'Motijheel', city_id: 1 },
                { zone_id: 108, zone_name: 'Badda', city_id: 1 },
            ],
            2: [
                { zone_id: 201, zone_name: 'Agrabad', city_id: 2 },
                { zone_id: 202, zone_name: 'Nasirabad', city_id: 2 },
                { zone_id: 203, zone_name: 'GEC', city_id: 2 },
            ],
            39: [
                { zone_id: 141, zone_name: 'Saidpur Town', city_id: 39 },
            ],
        };

        if (config.isMock || config.baseUrl.includes('commerce-api.pathao.com') || config.accessToken) {
            const loc = { cities: defaultCities, zones: defaultZones };
            locationCache[config.env] = loc;
            return loc;
        }

        const token = await this.getAccessToken(config);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
            const res = await fetch(`${config.baseUrl}/aladdin/api/v1/countries/1/city-list`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json',
                },
                signal: controller.signal,
            });

            const data = await res.json();
            const cities: PathaoCity[] = (data.data?.data || []).map((c: { city_id: number; city_name: string }) => ({
                city_id: c.city_id,
                city_name: c.city_name,
            }));

            locationCache[config.env] = { cities: cities.length > 0 ? cities : defaultCities, zones: defaultZones };
            return locationCache[config.env];
        } catch {
            return { cities: defaultCities, zones: defaultZones };
        } finally {
            clearTimeout(timeout);
        }
    }

    async bookParcel(payload: BookParcelPayload): Promise<BookParcelResult> {
        const config = getPathaoConfig();
        const activeEnv: 'live' | 'sandbox' | 'mock' = config.isMock ? 'mock' : (config.env === 'production' ? 'live' : 'sandbox');

        if (config.isMock) {
            const mockConsignmentId = `PT-MOCK-${payload.orderNumber.replace(/\D/g, '') || Date.now().toString().slice(-6)}`;
            return {
                success: true,
                provider: 'pathao',
                environment: 'mock',
                consignmentId: mockConsignmentId,
                trackingCode: mockConsignmentId,
                trackingUrl: `https://pathao.com/courier/tracking/?consignment_id=${mockConsignmentId}`,
                status: 'Pickup_Requested',
                courierCharge: 60,
                rawResponse: { mock: true, consignment_id: mockConsignmentId },
            };
        }

        if (!config.accessToken && (!config.clientId || !config.clientSecret || !config.username || !config.password)) {
            throw new Error('Pathao API credentials are not configured.');
        }

        const token = await this.getAccessToken(config);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
            // City & Zone fallback or override
            const cityId = payload.pathaoCityId || 1; // Default 1 (Dhaka)
            const zoneId = payload.pathaoZoneId || 101;
            const storeId = payload.pathaoStoreId || config.storeId || 75465;

            const isCommerceApi = config.baseUrl.includes('commerce-api.pathao.com') || Boolean(config.accessToken);

            if (isCommerceApi) {
                // Pathao Commerce v2 Orders API
                const products = (payload.items && payload.items.length > 0)
                    ? payload.items.map(it => ({
                        name: it.productName || 'Order Item',
                        quantity: Math.max(1, it.quantity || 1),
                        price: it.unitPrice || payload.codAmount || 100,
                        weight: payload.weightKg || 0.5,
                    }))
                    : [{
                        name: payload.itemDescription || `Order #${payload.orderNumber}`,
                        quantity: 1,
                        price: payload.codAmount || 100,
                        weight: payload.weightKg || 0.5,
                    }];

                const body = {
                    delivery_type_id: 4,
                    item_type: 2,
                    channel_type: 'direct',
                    warehouse_id: storeId,
                    merchant_order_id: payload.orderNumber,
                    recipient_name: payload.customerName,
                    recipient_phone: payload.customerPhone.replace(/\D/g, ''),
                    recipient_address: payload.deliveryAddress,
                    recipient_city: cityId,
                    recipient_zone: zoneId,
                    amount_to_collect: payload.codAmount,
                    products,
                };

                const res = await fetch(`${config.baseUrl}/api/v2/orders`, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                    },
                    body: JSON.stringify(body),
                    signal: controller.signal,
                });

                const data = await res.json();

                if (!res.ok || (!data.data?.order_id && !data.data?.consignment_id)) {
                    const errMsg = data.message || (data.errors ? JSON.stringify(data.errors) : `HTTP ${res.status}`);
                    return {
                        success: false,
                        provider: 'pathao',
                        environment: activeEnv,
                        consignmentId: '',
                        status: 'failed',
                        error: `Pathao Commerce booking failed: ${errMsg}`,
                        rawResponse: data,
                    };
                }

                const consignmentId = String(data.data.order_id || data.data.consignment_id);

                return {
                    success: true,
                    provider: 'pathao',
                    environment: activeEnv,
                    consignmentId,
                    trackingCode: consignmentId,
                    trackingUrl: `https://pathao.com/courier/tracking/?consignment_id=${consignmentId}`,
                    status: data.data.order_status || 'accepted',
                    courierCharge: Number(data.data.delivery_fee) || 110,
                    rawResponse: data,
                };
            }

            // Legacy Aladdin API fallback
            const body = {
                store_id: storeId,
                merchant_order_id: payload.orderNumber,
                recipient_name: payload.customerName,
                recipient_phone: payload.customerPhone.replace(/\D/g, ''),
                recipient_address: payload.deliveryAddress,
                recipient_city: cityId,
                recipient_zone: zoneId,
                recipient_area: payload.pathaoAreaId || undefined,
                delivery_type: 48,
                item_type: 2, // Parcel
                special_instruction: payload.internalNote || '',
                item_quantity: 1,
                item_weight: payload.weightKg || 0.5,
                amount_to_collect: payload.codAmount,
                item_description: payload.itemDescription || `Order #${payload.orderNumber}`,
            };

            const res = await fetch(`${config.baseUrl}/aladdin/api/v1/orders`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                },
                body: JSON.stringify(body),
                signal: controller.signal,
            });

            const data = await res.json();

            if (!res.ok || !data.data?.consignment_id) {
                const errMsg = data.message || (data.errors ? JSON.stringify(data.errors) : `HTTP ${res.status}`);
                return {
                    success: false,
                    provider: 'pathao',
                    environment: activeEnv,
                    consignmentId: '',
                    status: 'failed',
                    error: `Pathao booking failed: ${errMsg}`,
                    rawResponse: data,
                };
            }

            const consignmentId = String(data.data.consignment_id);

            return {
                success: true,
                provider: 'pathao',
                environment: activeEnv,
                consignmentId,
                trackingCode: consignmentId,
                trackingUrl: `https://pathao.com/courier/tracking/?consignment_id=${consignmentId}`,
                status: data.data.order_status || 'Pickup_Requested',
                courierCharge: Number(data.data.delivery_fee) || 60,
                rawResponse: data,
            };
        } catch (err: unknown) {
            const isAbort = err instanceof Error && err.name === 'AbortError';
            return {
                success: false,
                provider: 'pathao',
                environment: activeEnv,
                consignmentId: '',
                status: 'failed',
                error: isAbort ? 'Pathao request timed out after 10s.' : (err instanceof Error ? err.message : 'Network error'),
            };
        } finally {
            clearTimeout(timeout);
        }
    }

    private async fetchAladdinOrderStatus(
        consignmentId: string,
        config: ReturnType<typeof getPathaoConfig>,
        activeEnv: 'live' | 'sandbox' | 'mock',
        signal: AbortSignal
    ): Promise<CourierStatusResult> {
        const token = await this.getAccessToken(config);
        const res = await fetch(`${config.baseUrl}/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/info`, {
            headers: {
                'Authorization': `Bearer ${token}`,
                'Accept': 'application/json',
            },
            signal,
        });

        const rawText = await res.text();
        let data: Record<string, any> = {};
        try {
            data = rawText ? JSON.parse(rawText) : {};
        } catch {
            data = {};
        }
        if (!res.ok) {
            throw new Error(data.message || data.error || `Pathao Aladdin HTTP ${res.status}`);
        }
        const rawStatus = data.data?.order_status || data.order_status || 'unknown';
        const norm = normalizePathaoStatus(rawStatus);
        const rawCollected = data.data?.collected_amount ?? data.data?.amount_collected ?? data.collected_amount;
        const parsedCollected = rawCollected !== undefined && rawCollected !== null && rawCollected !== '' ? Number(rawCollected) : undefined;

        return {
            provider: 'pathao',
            environment: activeEnv,
            consignmentId,
            status: rawStatus,
            normalizedStatus: norm.internalCourierStatus,
            suggestedOrderStatus: norm.suggestedOrderStatus,
            deliveryFee: Number(data.data?.delivery_fee) || undefined,
            collectedAmount: Number.isFinite(parsedCollected) ? parsedCollected : undefined,
            lastUpdated: new Date(),
            rawResponse: data,
        };
    }

    async getStatus(consignmentId: string): Promise<CourierStatusResult> {
        const config = getPathaoConfig();
        const activeEnv: 'live' | 'sandbox' | 'mock' = config.isMock ? 'mock' : (config.env === 'production' ? 'live' : 'sandbox');

        if (config.isMock) {
            return {
                provider: 'pathao',
                environment: 'mock',
                consignmentId,
                status: 'In_Transit',
                normalizedStatus: 'in_transit',
                suggestedOrderStatus: 'in_transit',
                deliveryFee: 60,
                lastUpdated: new Date(),
                rawResponse: { mock: true, order_status: 'In_Transit' },
            };
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
            const isCommerceApi = config.baseUrl.includes('commerce-api.pathao.com') || Boolean(config.accessToken);

            if (isCommerceApi) {
                const token = await this.getAccessToken(config);
                const res = await fetch(`${config.baseUrl}/api/v2/orders/${encodeURIComponent(consignmentId)}`, {
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Accept': 'application/json',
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

                if (res.status === 500) {
                    const hasAladdinOAuth = Boolean(
                        config.clientId && config.clientSecret && config.username && config.password
                    );
                    if (hasAladdinOAuth) {
                        const aladdinConfig = {
                            ...config,
                            accessToken: '',
                            baseUrl:
                                config.env === 'production'
                                    ? 'https://api-hermes.pathao.com'
                                    : 'https://courier-api-sandbox.pathao.com',
                        };
                        return await this.fetchAladdinOrderStatus(
                            consignmentId,
                            aladdinConfig,
                            activeEnv,
                            controller.signal
                        );
                    }
                    throw new Error(
                        `Pathao Commerce returned HTTP 500 for consignment "${consignmentId}". Add PATHAO_USERNAME and PATHAO_PASSWORD alongside Client ID/Secret to poll Pathao Aladdin status, or update dispatch via Webhook / Parcel Scan & QR.`
                    );
                }

                if (!res.ok) {
                    throw new Error(data.message || data.error || `Pathao Commerce HTTP ${res.status}`);
                }
                const rawStatus = data.data?.order_status || data.data?.order_status_slug || data.order_status || 'accepted';
                const norm = normalizePathaoStatus(rawStatus);
                const rawCollected = data.data?.collected_amount ?? data.data?.amount_collected ?? data.collected_amount;
                const parsedCollected = rawCollected !== undefined && rawCollected !== null && rawCollected !== '' ? Number(rawCollected) : undefined;

                return {
                    provider: 'pathao',
                    environment: activeEnv,
                    consignmentId,
                    status: rawStatus,
                    normalizedStatus: norm.internalCourierStatus,
                    suggestedOrderStatus: norm.suggestedOrderStatus,
                    deliveryFee: Number(data.data?.delivery_fee) || 110,
                    collectedAmount: Number.isFinite(parsedCollected) ? parsedCollected : undefined,
                    lastUpdated: data.data?.updated_at ? new Date(data.data.updated_at) : new Date(),
                    rawResponse: data,
                };
            }

            return await this.fetchAladdinOrderStatus(consignmentId, config, activeEnv, controller.signal);
        } finally {
            clearTimeout(timeout);
        }
    }

    normalizeStatus(providerStatus: string): string {
        return normalizePathaoStatus(providerStatus).internalCourierStatus;
    }

    verifyWebhookSignature(rawBody: string, tokenOrSignature: string): boolean {
        const config = getPathaoConfig();
        const secret = config.webhookSecret;
        if (!secret || !tokenOrSignature) return false;

        const given = tokenOrSignature.trim();

        // 1. HMAC-SHA256 hex digest comparison (Pathao official webhook signature)
        try {
            const hmacHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
            const hmacBuf = Buffer.from(hmacHex);
            const givenBuf = Buffer.from(given);
            if (hmacBuf.length === givenBuf.length && crypto.timingSafeEqual(hmacBuf, givenBuf)) {
                return true;
            }
        } catch {
            // Ignore HMAC error and fall through
        }

        // 2. Direct token comparison if merchant configured plain token in portal
        const secretBuf = Buffer.from(secret);
        const givenBuf = Buffer.from(given);
        if (secretBuf.length === givenBuf.length && crypto.timingSafeEqual(secretBuf, givenBuf)) {
            return true;
        }

        return false;
    }

    parseWebhookPayload(body: unknown): ParsedWebhookResult {
        const payload = (body || {}) as Record<string, unknown>;
        const consignmentId = String(payload.consignment_id || payload.order_id || '');
        const orderNumber = payload.merchant_order_id ? String(payload.merchant_order_id) : undefined;
        const rawStatus = String(payload.order_status || payload.order_status_slug || payload.status || payload.event || 'unknown');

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

export const pathaoAdapter = new PathaoAdapter();
