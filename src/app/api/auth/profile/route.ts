import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import { sanitizeNoSql } from '@/lib/sanitize';

export async function PATCH(req: NextRequest) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const userId = (session.user as Record<string, unknown>).id as string;
        const rawUpdates = await req.json();
        const updates = sanitizeNoSql(rawUpdates) as Record<string, unknown>;

        if (updates.password !== undefined) {
            if (typeof updates.password !== 'string' || updates.password.length < 8 || updates.password.length > 128) {
                return NextResponse.json(
                    { error: 'Password must be between 8 and 128 characters' },
                    { status: 400 }
                );
            }
        }

        await connectToDatabase();

        const user = await User.findById(userId);
        if (!user) {
            return NextResponse.json({ error: 'User not found' }, { status: 404 });
        }
        if (user.status === 'suspended') {
            return NextResponse.json({ error: 'Account suspended' }, { status: 403 });
        }

        // Apply profile updates (explicit string/type validation)
        if (updates.full_name !== undefined) {
            user.fullName = typeof updates.full_name === 'string' ? updates.full_name.trim().slice(0, 120) || null : null;
        }
        if (updates.display_name !== undefined) {
            user.displayName = typeof updates.display_name === 'string' ? updates.display_name.trim().slice(0, 80) || null : null;
        }
        if (updates.phone !== undefined) {
            user.phone = typeof updates.phone === 'string' ? updates.phone.trim().slice(0, 30) || null : null;
        }
        if (updates.avatar_url !== undefined) {
            user.avatarUrl = typeof updates.avatar_url === 'string' ? updates.avatar_url.trim().slice(0, 500) || null : null;
        }
        if (updates.date_of_birth !== undefined) {
            if (updates.date_of_birth === null || updates.date_of_birth === '') {
                user.dateOfBirth = null;
            } else if (typeof updates.date_of_birth === 'string') {
                const d = new Date(updates.date_of_birth);
                if (!isNaN(d.getTime())) user.dateOfBirth = d;
            }
        }
        if (updates.gender !== undefined) {
            user.gender = typeof updates.gender === 'string' ? updates.gender.trim().slice(0, 30) || null : null;
        }

        // Apply password update if validated above
        if (typeof updates.password === 'string') {
            user.password = updates.password;
        }

        await user.save();

        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('Profile update error:', err);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function GET() {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }

        const userId = (session.user as Record<string, unknown>).id as string;

        await connectToDatabase();
        const user = await User.findById(userId).lean();

        if (!user) {
            return NextResponse.json({ error: 'User not found' }, { status: 404 });
        }
        if (user.status === 'suspended') {
            return NextResponse.json({ error: 'Account suspended' }, { status: 403 });
        }

        return NextResponse.json({
            profile: {
                full_name: user.fullName,
                display_name: user.displayName,
                phone: user.phone,
                avatar_url: user.avatarUrl,
                date_of_birth: user.dateOfBirth,
                gender: user.gender,
                role: user.role,
            },
        });
    } catch (err) {
        console.error('Profile fetch error:', err);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
