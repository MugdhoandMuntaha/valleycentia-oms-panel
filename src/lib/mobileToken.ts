import crypto from 'crypto';
import type { AdminSessionActor } from '@/lib/serverAuth';

const MOBILE_TOKEN_AUDIENCE = 'vc-oms-mobile';
const DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60;

interface MobileTokenPayload {
    sub: string | null;
    email: string | null;
    name: string;
    role: string;
    aud: string;
    iat: number;
    exp: number;
}

function getMobileAuthSecret(): string {
    const secret = process.env.MOBILE_AUTH_SECRET || process.env.NEXTAUTH_SECRET;
    if (secret && secret.trim().length > 0) {
        return secret;
    }
    if (process.env.NODE_ENV !== 'production') {
        return 'valleycentia-dev-mobile-auth-secret-key';
    }
    throw new Error('Server misconfiguration: NEXTAUTH_SECRET is not set.');
}

function base64UrlEncode(input: string | Buffer): string {
    return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
    return Buffer.from(input, 'base64url').toString('utf8');
}

export function signMobileToken(
    actor: AdminSessionActor,
    ttlSeconds: number = DEFAULT_TTL_SECONDS
): string {
    const secret = getMobileAuthSecret();
    const now = Math.floor(Date.now() / 1000);

    const headerPart = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload: MobileTokenPayload = {
        sub: actor.userId,
        email: actor.email,
        name: actor.name,
        role: actor.role,
        aud: MOBILE_TOKEN_AUDIENCE,
        iat: now,
        exp: now + ttlSeconds,
    };
    const payloadPart = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${headerPart}.${payloadPart}`;
    const sigPart = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');

    return `${signingInput}.${sigPart}`;
}

export function verifyMobileToken(token: string): AdminSessionActor | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.trim().split('.');
    if (parts.length !== 3) return null;

    const [headerPart, payloadPart, sigPart] = parts;
    if (!headerPart || !payloadPart || !sigPart) return null;

    try {
        const secret = getMobileAuthSecret();
        const signingInput = `${headerPart}.${payloadPart}`;
        const expectedSig = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');

        const actualBuf = Buffer.from(sigPart);
        const expectedBuf = Buffer.from(expectedSig);
        if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
            return null;
        }

        const payload = JSON.parse(base64UrlDecode(payloadPart)) as Partial<MobileTokenPayload>;
        if (!payload || payload.aud !== MOBILE_TOKEN_AUDIENCE) {
            return null;
        }

        const now = Math.floor(Date.now() / 1000);
        if (typeof payload.exp !== 'number' || payload.exp <= now) {
            return null;
        }

        return {
            userId: typeof payload.sub === 'string' ? payload.sub : null,
            email: typeof payload.email === 'string' ? payload.email : null,
            name: typeof payload.name === 'string' && payload.name ? payload.name : 'Admin',
            role: typeof payload.role === 'string' ? payload.role.toLowerCase() : 'customer',
        };
    } catch {
        return null;
    }
}
