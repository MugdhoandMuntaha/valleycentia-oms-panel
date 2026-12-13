import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { isUserAdmin } from '@/lib/authUtils';

export interface AdminSessionActor {
    userId: string | null;
    name: string;
    email: string | null;
    role: string;
}

function getSessionUserFields(session: unknown) {
    if (!session || typeof session !== 'object') return null;
    const s = session as { user?: Record<string, unknown> | null };
    if (!s.user || typeof s.user !== 'object') return null;
    const u = s.user;
    return {
        userId: (u.id as string) || null,
        email: ((u.email as string) || null) as string | null,
        name: ((u.name as string) || (u.email as string) || 'Admin') as string,
        role: ((u.role as string) || 'customer').toLowerCase(),
    };
}

/**
 * Verifies an active authenticated admin session for OMS API routes and Server Actions.
 */
export async function verifyAdminSession(): Promise<AdminSessionActor> {
    try {
        const session = await getServerSession(authOptions);
        const user = getSessionUserFields(session);
        if (user && user.role !== 'suspended' && isUserAdmin({ userId: user.userId, email: user.email, role: user.role })) {
            return user;
        }
    } catch (err) {
        console.warn('[OMS Auth Guard] Failed to verify session:', err);
    }

    if (process.env.NODE_ENV === 'development' && process.env.OMS_DEV_AUTH_BYPASS === 'true') {
        return {
            userId: null,
            name: 'Admin (Dev)',
            email: null,
            role: 'admin',
        };
    }

    throw new Error('Forbidden: Active admin session required');
}

/**
 * Checks admin authorization for API routes without throwing.
 */
export async function getAuthorizedAdminOrNull(): Promise<AdminSessionActor | null> {
    try {
        return await verifyAdminSession();
    } catch {
        return null;
    }
}

/**
 * Enforces admin authentication on Next.js Server Component pages.
 * Must be called outside try/catch so redirect() propagates cleanly.
 */
export async function requireAdminPageAuth(redirectPath = '/admin'): Promise<AdminSessionActor> {
    const session = await getServerSession(authOptions);
    const user = getSessionUserFields(session);

    if (!user) {
        if (process.env.NODE_ENV === 'development' && process.env.OMS_DEV_AUTH_BYPASS === 'true') {
            return { userId: null, name: 'Admin (Dev)', email: null, role: 'admin' };
        }
        redirect(`/auth?redirect=${encodeURIComponent(redirectPath)}`);
    }

    if (user.role === 'suspended' || !isUserAdmin({ userId: user.userId, email: user.email, role: user.role })) {
        const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';
        redirect(`${baseUrl}/?error=unauthorized`);
    }

    return user;
}
