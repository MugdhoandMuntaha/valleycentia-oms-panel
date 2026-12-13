export type CourierProvider = 'steadfast' | 'pathao' | 'redx' | 'carrybee';

export interface BookParcelPayload {
    orderId: string;
    orderNumber: string;
    customerName: string;
    customerPhone: string;
    deliveryAddress: string;
    city: string;
    zone?: string;
    area?: string;
    codAmount: number;
    itemCount?: number;
    weightKg?: number;
    itemDescription?: string;
    internalNote?: string;
    rebook?: boolean;
    items?: Array<{
        productId?: string;
        productName?: string;
        quantity?: number;
        unitPrice?: number;
        weightKg?: number;
    }>;
    // Pathao specific IDs if resolved or overridden
    pathaoStoreId?: number;
    pathaoCityId?: number;
    pathaoZoneId?: number;
    pathaoAreaId?: number;
}

export interface BookParcelResult {
    success: boolean;
    provider: CourierProvider;
    environment: 'live' | 'sandbox' | 'mock';
    consignmentId: string;
    trackingCode?: string;
    trackingUrl?: string;
    status: string;
    rawStatus?: string;
    courierCharge?: number;
    rawResponse?: unknown;
    error?: string;
}

export interface CourierStatusResult {
    provider: CourierProvider;
    environment: 'live' | 'sandbox' | 'mock';
    consignmentId: string;
    status: string;
    normalizedStatus: string;
    suggestedOrderStatus: string;
    deliveryFee?: number;
    collectedAmount?: number;
    lastUpdated: Date;
    rawResponse?: unknown;
}

export interface ParsedWebhookResult {
    consignmentId: string;
    orderNumber?: string;
    rawStatus: string;
    payloadHash: string;
    raw: unknown;
}

export interface ICourierAdapter {
    readonly provider: CourierProvider;
    bookParcel(payload: BookParcelPayload): Promise<BookParcelResult>;
    getStatus(consignmentId: string): Promise<CourierStatusResult>;
    normalizeStatus(providerStatus: string): string;
    parseWebhookPayload(body: unknown, headers?: Record<string, string>): ParsedWebhookResult;
    verifyWebhookSignature(rawBody: string, tokenOrSignature: string): boolean;
    checkDeliverySuccess?(phone: string): Promise<{
        totalOrders: number;
        successfulDeliveries: number;
        returnRatePercent: number;
        raw: unknown;
    } | null>;
}
