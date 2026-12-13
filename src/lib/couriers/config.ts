import type { CourierProvider } from './types';

export type CourierAvailabilityStatus = 'live' | 'sandbox' | 'mock' | 'not_configured';

export interface ProviderAvailability {
    provider: CourierProvider;
    status: CourierAvailabilityStatus;
    environment: 'live' | 'sandbox' | 'mock' | null;
    isAvailable: boolean;
    label: string;
}

export function getProviderStatus(provider: CourierProvider): ProviderAvailability {
    const isMock = (process.env[`${provider.toUpperCase()}_MOCK`] || '').trim().toLowerCase() === 'true';

    if (isMock) {
        const isProduction = process.env.NODE_ENV === 'production';
        const allowMockInProd = (process.env.ALLOW_MOCK_IN_PRODUCTION || '').trim().toLowerCase() === 'true';

        if (isProduction && !allowMockInProd) {
            return {
                provider,
                status: 'mock',
                environment: 'mock',
                isAvailable: false,
                label: 'Mock (Blocked in Prod)',
            };
        }

        return {
            provider,
            status: 'mock',
            environment: 'mock',
            isAvailable: true,
            label: isProduction ? 'Mock (Prod Allowed)' : 'Mock Simulation',
        };
    }

    if (provider === 'steadfast') {
        const apiKey = process.env.STEADFAST_API_KEY;
        const secretKey = process.env.STEADFAST_SECRET_KEY;
        if (apiKey && secretKey) {
            return {
                provider,
                status: 'live',
                environment: 'live',
                isAvailable: true,
                label: 'Steadfast Live',
            };
        }
    } else if (provider === 'pathao') {
        const env = (process.env.PATHAO_ENV || 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox';
        const accessToken = process.env.PATHAO_ACCESS_TOKEN;
        const clientId = process.env.PATHAO_CLIENT_ID;
        const clientSecret = process.env.PATHAO_CLIENT_SECRET;
        const username = process.env.PATHAO_USERNAME;
        const password = process.env.PATHAO_PASSWORD;

        if (accessToken || (clientId && clientSecret && username && password)) {
            return {
                provider,
                status: env === 'production' ? 'live' : 'sandbox',
                environment: env === 'production' ? 'live' : 'sandbox',
                isAvailable: true,
                label: accessToken ? 'Pathao Commerce Live' : (env === 'production' ? 'Pathao Live' : 'Pathao Sandbox'),
            };
        }
    } else if (provider === 'redx') {
        const token = process.env.REDX_API_TOKEN;
        if (token) {
            return {
                provider,
                status: 'live',
                environment: 'live',
                isAvailable: true,
                label: 'RedX Live',
            };
        }
    } else if (provider === 'carrybee') {
        const clientId = process.env.CARRYBEE_CLIENT_ID;
        const clientSecret = process.env.CARRYBEE_CLIENT_SECRET;
        if (clientId && clientSecret) {
            return {
                provider,
                status: 'live',
                environment: 'live',
                isAvailable: true,
                label: 'Carrybee Live',
            };
        }
    }

    return {
        provider,
        status: 'not_configured',
        environment: null,
        isAvailable: false,
        label: 'Not Configured',
    };
}

export function isProviderConfigured(provider: CourierProvider): boolean {
    const info = getProviderStatus(provider);
    return info.isAvailable;
}

export function getAllCouriersAvailability(): Record<CourierProvider, ProviderAvailability> {
    return {
        steadfast: getProviderStatus('steadfast'),
        pathao: getProviderStatus('pathao'),
        redx: getProviderStatus('redx'),
        carrybee: getProviderStatus('carrybee'),
    };
}

export function getPathaoConfig() {
    const env = (process.env.PATHAO_ENV || 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox';
    const defaultBaseUrl = env === 'production'
        ? 'https://commerce-api.pathao.com'
        : 'https://commerce-sandbox-api.pathao.com';

    return {
        env,
        baseUrl: (process.env.PATHAO_BASE_URL || defaultBaseUrl).replace(/\/$/, ''),
        accessToken: process.env.PATHAO_ACCESS_TOKEN || '',
        clientId: process.env.PATHAO_CLIENT_ID || '',
        clientSecret: process.env.PATHAO_CLIENT_SECRET || '',
        username: process.env.PATHAO_USERNAME || '',
        password: process.env.PATHAO_PASSWORD || '',
        storeId: Number(process.env.PATHAO_STORE_ID) || 75465,
        webhookSecret: process.env.PATHAO_WEBHOOK_SECRET || '',
        isMock: (process.env.PATHAO_MOCK || '').toLowerCase() === 'true',
    };
}

export function getSteadfastConfig() {
    return {
        baseUrl: 'https://portal.steadfast.com.bd/api/v1',
        apiKey: process.env.STEADFAST_API_KEY || '',
        secretKey: process.env.STEADFAST_SECRET_KEY || '',
        webhookToken: process.env.STEADFAST_WEBHOOK_TOKEN || '',
        isMock: (process.env.STEADFAST_MOCK || '').toLowerCase() === 'true',
    };
}
