import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import { isUserAdmin } from '@/lib/authUtils';
import type { AdminSessionActor } from '@/lib/serverAuth';
import { signMobileToken, verifyMobileToken } from '@/lib/mobileToken';

export { signMobileToken, verifyMobileToken };

export async function authenticateMobileRequest(req: Request): Promise<AdminSessionActor | null> {
    const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (!match) return null;

    const parsed = verifyMobileToken(match[1]);
    if (!parsed) return null;

    try {
        await connectToDatabase();
        const dbUser = parsed.userId
            ? await User.findById(parsed.userId).select('email fullName displayName role status').lean()
            : parsed.email
              ? await User.findOne({ email: parsed.email.toLowerCase() })
                    .select('email fullName displayName role status')
                    .lean()
              : null;

        if (!dbUser || dbUser.status === 'suspended') {
            return null;
        }

        const resolvedRole = (dbUser.role || 'customer').toLowerCase();
        const resolvedId = String(dbUser._id);
        const resolvedEmail = dbUser.email || parsed.email;

        if (!isUserAdmin({ userId: resolvedId, email: resolvedEmail, role: resolvedRole })) {
            return null;
        }

        return {
            userId: resolvedId,
            email: resolvedEmail,
            name: dbUser.fullName || dbUser.displayName || resolvedEmail || parsed.name,
            role: resolvedRole,
        };
    } catch (err) {
        console.warn('[Mobile Auth] Database check failed:', err);
        return null;
    }
}
