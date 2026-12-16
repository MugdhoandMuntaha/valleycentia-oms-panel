import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import { isUserAdmin } from '@/lib/authUtils';
import { sanitizeStaffPermissions } from '@/lib/staffPermissions';
import { signMobileToken } from '@/lib/mobileAuth';
import { mobileJson, mobileOptionsResponse } from '@/lib/mobileCors';
import { sanitizeNoSql } from '@/lib/sanitize';

export function OPTIONS() {
    return mobileOptionsResponse();
}

export async function POST(req: Request) {
    try {
        const rawBody = await req.json().catch(() => null);
        if (!rawBody || typeof rawBody !== 'object') {
            return mobileJson(
                { success: false, error: 'Invalid JSON request body.' },
                { status: 400 }
            );
        }

        const body = sanitizeNoSql(rawBody as { email?: unknown; password?: unknown });
        const rawIdentifier = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const identifier = rawIdentifier.replace(/^@/, '');
        const password = typeof body.password === 'string' ? body.password : '';

        if (!identifier || !password) {
            return mobileJson(
                { success: false, error: 'Username or email and password are required.' },
                { status: 400 }
            );
        }

        await connectToDatabase();
        const query = identifier.includes('@') ? { email: identifier } : { username: identifier };
        const user = await User.findOne(query).select('+password');

        if (!user) {
            return mobileJson(
                { success: false, error: 'No account found with this username or email.' },
                { status: 401 }
            );
        }

        if (user.status === 'suspended') {
            return mobileJson(
                { success: false, error: 'Your account has been suspended.' },
                { status: 403 }
            );
        }

        const userId = String(user._id);
        const role = (user.role || 'customer').toLowerCase();
        const isFullAdmin = isUserAdmin({ userId, email: user.email, role });
        const cleanPerms = sanitizeStaffPermissions(user.permissions);
        const canMobileScan =
            role === 'staff' && (cleanPerms.includes('parcel:scan') || cleanPerms.includes('oms:parcel_scan'));

        if (!isFullAdmin && !canMobileScan) {
            return mobileJson(
                { success: false, error: 'Access denied. Only authorized OMS staff or admins can use the scanner app.' },
                { status: 403 }
            );
        }

        if (!user.password) {
            return mobileJson(
                {
                    success: false,
                    error: 'This account uses Google sign-in. Set a password in Admin Panel to sign in on mobile.',
                },
                { status: 401 }
            );
        }

        const isValid = await user.comparePassword(password);
        if (!isValid) {
            return mobileJson(
                { success: false, error: 'Invalid password.' },
                { status: 401 }
            );
        }

        const displayName = user.fullName || user.displayName || user.email;
        const token = signMobileToken({
            userId,
            email: user.email,
            name: displayName,
            role,
        });

        return mobileJson({
            success: true,
            token,
            user: {
                id: userId,
                name: displayName,
                email: user.email,
                role,
            },
        });
    } catch (err) {
        console.error('[Mobile Login Error]:', err);
        return mobileJson(
            { success: false, error: 'Authentication failed.' },
            { status: 500 }
        );
    }
}
