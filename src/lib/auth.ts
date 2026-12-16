import { type AuthOptions } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import GoogleProvider from 'next-auth/providers/google';
import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import { isUserAdmin } from '@/lib/authUtils';
import { hasMainOmsAccess, sanitizeStaffPermissions } from '@/lib/staffPermissions';

export const authOptions: AuthOptions = {
    providers: [
        // Username or Email + Password
        CredentialsProvider({
            name: 'credentials',
            credentials: {
                email: { label: 'Username or Email', type: 'text' },
                password: { label: 'Password', type: 'password' },
            },
            async authorize(credentials) {
                const rawIdentifier = credentials?.email?.trim().toLowerCase() || '';
                const identifier = rawIdentifier.replace(/^@/, '');
                if (!identifier || !credentials?.password) {
                    throw new Error('Please enter username or email and password');
                }

                await connectToDatabase();

                // Need to explicitly select password since it's excluded by default
                const query = identifier.includes('@') ? { email: identifier } : { username: identifier };
                const user = await User.findOne(query).select('+password');

                if (!user) {
                    throw new Error('No account found with that username or email');
                }

                if (user.status === 'suspended') {
                    throw new Error('Your account has been suspended. Please contact support.');
                }

                const isFullAdmin = isUserAdmin({ userId: user._id.toString(), email: user.email, role: user.role });
                const isAuthorizedStaff = (user.role || '').toLowerCase() === 'staff' && hasMainOmsAccess(user.permissions);

                if (!isFullAdmin && !isAuthorizedStaff) {
                    throw new Error('Access denied. You do not have permission to access the OMS panel.');
                }

                if (!user.password) {
                    throw new Error('This account uses Google sign-in. Please use Google to log in.');
                }

                const isValid = await user.comparePassword(credentials.password);
                if (!isValid) {
                    throw new Error('Invalid password');
                }

                return {
                    id: user._id.toString(),
                    email: user.email,
                    name: user.fullName || user.displayName || user.username || user.email,
                    image: user.avatarUrl,
                };
            },
        }),

        // Google OAuth (only if credentials are configured)
        ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
            ? [
                GoogleProvider({
                    clientId: process.env.GOOGLE_CLIENT_ID,
                    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
                }),
            ]
            : []),
    ],

    session: {
        strategy: 'jwt' as const,
        maxAge: 30 * 24 * 60 * 60, // 30 days
    },

    pages: {
        signIn: '/auth',
        error: '/auth',
    },

    cookies: (() => {
        const useSharedAdminCookie = process.env.NEXTAUTH_COOKIE_PREFIX === 'vc-admin';
        const isHttps = Boolean(process.env.NEXTAUTH_URL?.startsWith('https://'));
        const secPrefix = isHttps ? '__Secure-' : '';
        const hostPrefix = isHttps ? '__Host-' : '';
        const cookieDomainPrefix = useSharedAdminCookie ? 'vc-admin' : 'vc-oms';
        return {
            sessionToken: {
                name: `${secPrefix}${useSharedAdminCookie ? 'vc-admin.session-token' : 'vc-oms.session-token'}`,
                options: {
                    httpOnly: true,
                    sameSite: 'lax' as const,
                    path: '/',
                    secure: isHttps,
                },
            },
            callbackUrl: {
                name: `${secPrefix}${cookieDomainPrefix}.callback-url`,
                options: {
                    sameSite: 'lax' as const,
                    path: '/',
                    secure: isHttps,
                },
            },
            csrfToken: {
                name: `${hostPrefix}${useSharedAdminCookie ? 'vc-admin.csrf-token' : 'vc-oms.csrf-token'}`,
                options: {
                    httpOnly: true,
                    sameSite: 'lax' as const,
                    path: '/',
                    secure: isHttps,
                },
            },
            pkceCodeVerifier: {
                name: `${secPrefix}${cookieDomainPrefix}.pkce.code_verifier`,
                options: {
                    httpOnly: true,
                    sameSite: 'lax' as const,
                    path: '/',
                    secure: isHttps,
                },
            },
            state: {
                name: `${secPrefix}${cookieDomainPrefix}.state`,
                options: {
                    httpOnly: true,
                    sameSite: 'lax' as const,
                    path: '/',
                    secure: isHttps,
                },
            },
            nonce: {
                name: `${secPrefix}${cookieDomainPrefix}.nonce`,
                options: {
                    httpOnly: true,
                    sameSite: 'lax' as const,
                    path: '/',
                    secure: isHttps,
                },
            },
        };
    })(),

    callbacks: {
        async signIn({ user, account }) {
            if (account?.provider === 'google') {
                const email = user.email?.trim().toLowerCase();
                if (!email) return false;

                await connectToDatabase();

                const existingUser = await User.findOne({ email });
                if (!existingUser || existingUser.status === 'suspended') {
                    return false;
                }

                const isFullAdmin = isUserAdmin({ userId: existingUser._id.toString(), email: existingUser.email, role: existingUser.role });
                const isAuthorizedStaff = (existingUser.role || '').toLowerCase() === 'staff' && hasMainOmsAccess(existingUser.permissions);
                if (!isFullAdmin && !isAuthorizedStaff) {
                    return false;
                }

                user.id = existingUser._id.toString();
                // Update avatar if changed
                if (user.image && user.image !== existingUser.avatarUrl) {
                    existingUser.avatarUrl = user.image;
                    await existingUser.save();
                }
            }
            return true;
        },

        async jwt({ token, user, trigger }) {
            // On initial sign-in, attach user data
            if (user) {
                await connectToDatabase();
                const dbUser = await User.findOne({ email: user.email?.trim().toLowerCase() }).select('_id').lean();
                if (dbUser) {
                    token.userId = dbUser._id.toString();
                } else {
                    token.userId = user.id;
                }
            }

            // Always read authoritative role/status/permissions from database
            if (token.userId && (!token.role || trigger === 'update' || token.role === 'staff' || token.role === 'revoked')) {
                await connectToDatabase();
                const dbUser = await User.findById(token.userId)
                    .select('role status permissions username employeeProfile fullName displayName avatarUrl createdAt')
                    .lean();
                if (!dbUser || dbUser.status === 'suspended') {
                    token.role = 'suspended';
                    token.permissions = [];
                } else {
                    const normalizedRole = (dbUser.role || 'customer').toLowerCase();
                    if (normalizedRole === 'staff') {
                        const cleanPerms = sanitizeStaffPermissions(dbUser.permissions);
                        if (!hasMainOmsAccess(cleanPerms)) {
                            token.role = 'revoked';
                            token.permissions = [];
                        } else {
                            token.role = 'staff';
                            token.permissions = cleanPerms;
                        }
                    } else {
                        token.role = normalizedRole;
                        token.permissions = [];
                    }
                    token.username = dbUser.username || null;
                    token.post = dbUser.employeeProfile?.post || null;
                    token.fullName = dbUser.fullName;
                    token.displayName = dbUser.displayName;
                    token.avatarUrl = dbUser.avatarUrl;
                    token.createdAt = dbUser.createdAt ? dbUser.createdAt.toISOString() : null;
                }
            }

            return token;
        },

        async session({ session, token }) {
            if (session.user) {
                (session.user as Record<string, unknown>).id = token.userId as string;
                (session.user as Record<string, unknown>).role = (token.role as string) || 'customer';
                (session.user as Record<string, unknown>).permissions = Array.isArray(token.permissions) ? token.permissions : [];
                (session.user as Record<string, unknown>).username = token.username || null;
                (session.user as Record<string, unknown>).post = token.post || null;
                (session.user as Record<string, unknown>).fullName = token.fullName || null;
                (session.user as Record<string, unknown>).displayName = token.displayName || null;
                (session.user as Record<string, unknown>).avatarUrl = token.avatarUrl || null;
                (session.user as Record<string, unknown>).createdAt = token.createdAt || null;
            }
            return session;
        },
    },

    secret: process.env.NEXTAUTH_SECRET,
};
