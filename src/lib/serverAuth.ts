import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import mongoose from 'mongoose';
import { authOptions } from '@/lib/auth';
import { isUserAdmin } from '@/lib/authUtils';
import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import {
    canAccessOmsRoute,
    getFirstPermittedOmsRoute,
    hasMainOmsAccess,
    sanitizeStaffPermissions,
    type StaffPermission,
} from '@/lib/staffPermissions';

export interface AdminSessionActor {
    userId: string | null;
    name: string;
    email: string | null;
    role: string;
    permissions?: StaffPermission[];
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

async function resolveLiveOmsActor(
    user: { userId: string | null; email: string | null; name: string; role: string }
): Promise<AdminSessionActor | null> {
    if (user.role === 'suspended') {
        return null;
    }
    if (isUserAdmin({ userId: user.userId, email: user.email, role: user.role })) {
        return {
            ...user,
            permissions: [],
        };
    }
    if (user.role === 'staff' && user.userId && mongoose.Types.ObjectId.isValid(user.userId)) {
        await connectToDatabase();
        const dbUser = await User.findById(user.userId)
            .select('role status permissions fullName displayName email username')
            .lean<{
                role?: string;
                status?: string;
                permissions?: string[];
                fullName?: string;
                displayName?: string;
                email?: string;
                username?: string;
            } | null>();
        if (!dbUser || (dbUser.status || '').toLowerCase() === 'suspended') {
            return null;
        }
        if ((dbUser.role || '').toLowerCase() !== 'staff') {
            return null;
        }
        const permissions = sanitizeStaffPermissions(dbUser.permissions);
        if (!hasMainOmsAccess(permissions)) {
            return null;
        }
        return {
            userId: user.userId,
            email: dbUser.email || user.email,
            name: dbUser.fullName || dbUser.displayName || dbUser.username || user.name,
            role: 'staff',
            permissions,
        };
    }
    return null;
}

function matchesRequiredPermission(
    actor: AdminSessionActor,
    requiredPermission?: StaffPermission | StaffPermission[]
): boolean {
    if (actor.role !== 'staff') {
        return true;
    }
    const perms = actor.permissions || [];
    if (!requiredPermission) {
        return hasMainOmsAccess(perms);
    }
    const needed = Array.isArray(requiredPermission) ? requiredPermission : [requiredPermission];
    return needed.some((p) => perms.includes(p));
}

/**
 * Verifies an active authenticated admin or authorized staff session for OMS API routes and Server Actions.
 */
export async function verifyAdminSession(
    requiredPermission?: StaffPermission | StaffPermission[]
): Promise<AdminSessionActor> {
    try {
        const session = await getServerSession(authOptions);
        const user = getSessionUserFields(session);
        if (user) {
            const actor = await resolveLiveOmsActor(user);
            if (actor && matchesRequiredPermission(actor, requiredPermission)) {
                return actor;
            }
            if (actor) {
                throw new Error('Forbidden: Missing required OMS permission');
            }
        }
    } catch (err) {
        if (err instanceof Error && err.message.startsWith('Forbidden: Missing')) {
            throw err;
        }
        console.warn('[OMS Auth Guard] Failed to verify session:', err);
    }

    if (process.env.NODE_ENV === 'development' && process.env.OMS_DEV_AUTH_BYPASS === 'true') {
        return {
            userId: null,
            name: 'Admin (Dev)',
            email: null,
            role: 'admin',
            permissions: [],
        };
    }

    throw new Error('Forbidden: Active admin session required');
}

/**
 * Checks admin or authorized staff permission for API routes without throwing.
 */
export async function getAuthorizedAdminOrNull(
    requiredPermission?: StaffPermission | StaffPermission[]
): Promise<AdminSessionActor | null> {
    try {
        return await verifyAdminSession(requiredPermission);
    } catch {
        return null;
    }
}

/**
 * Enforces admin or authorized staff authentication on Next.js Server Component pages.
 * Must be called outside try/catch so redirect() propagates cleanly.
 */
export async function requireAdminPageAuth(redirectPath = '/admin'): Promise<AdminSessionActor> {
    const session = await getServerSession(authOptions);
    const user = getSessionUserFields(session);

    if (!user) {
        if (process.env.NODE_ENV === 'development' && process.env.OMS_DEV_AUTH_BYPASS === 'true') {
            return { userId: null, name: 'Admin (Dev)', email: null, role: 'admin', permissions: [] };
        }
        redirect(`/auth?redirect=${encodeURIComponent(redirectPath)}`);
    }

    const actor = await resolveLiveOmsActor(user);
    if (!actor) {
        redirect('/auth?error=access_revoked');
    }

    if (actor.role === 'staff' && !canAccessOmsRoute(actor.permissions, redirectPath)) {
        const fallbackRoute = getFirstPermittedOmsRoute(actor.permissions);
        if (fallbackRoute && fallbackRoute !== redirectPath) {
            redirect(fallbackRoute);
        }
        redirect('/auth?error=access_revoked');
    }

    return actor;
}
