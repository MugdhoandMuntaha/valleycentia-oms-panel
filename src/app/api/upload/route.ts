import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isUserAdmin } from '@/lib/authUtils';
import connectToDatabase from '@/lib/mongodb';
import User from '@/lib/models/User';
import { hasMainOmsAccess, sanitizeStaffPermissions } from '@/lib/staffPermissions';

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
};

function matchesMagicBytes(buf: Buffer, ext: string): boolean {
    if (buf.length < 12) return false;
    switch (ext) {
        case 'jpg':
            return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
        case 'png':
            return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
        case 'gif':
            return (
                buf[0] === 0x47 &&
                buf[1] === 0x49 &&
                buf[2] === 0x46 &&
                buf[3] === 0x38
            );
        case 'webp':
            return (
                buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
                buf.subarray(8, 12).toString('ascii') === 'WEBP'
            );
        default:
            return false;
    }
}

export async function POST(req: NextRequest) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const user = session.user as Record<string, unknown>;
        const role = ((user.role as string) || 'customer').toLowerCase();
        const userId = (user.id as string) || null;
        const isFullAdmin = isUserAdmin({
            userId,
            email: session.user.email || null,
            role,
        });
        let isAuthorizedStaff = false;
        if (!isFullAdmin && role === 'staff' && userId) {
            await connectToDatabase();
            const dbUser = await User.findById(userId)
                .select('role status permissions')
                .lean<{ role?: string; status?: string; permissions?: string[] } | null>();
            isAuthorizedStaff =
                Boolean(dbUser) &&
                (dbUser?.role || '').toLowerCase() === 'staff' &&
                (dbUser?.status || '').toLowerCase() !== 'suspended' &&
                hasMainOmsAccess(sanitizeStaffPermissions(dbUser?.permissions));
        }
        if (role === 'suspended' || (!isFullAdmin && !isAuthorizedStaff)) {
            return NextResponse.json({ error: 'Forbidden: OMS access required' }, { status: 403 });
        }

        const formData = await req.formData();
        const file = formData.get('file') as File | null;
        if (!file) {
            return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
        }

        if (file.size <= 0) {
            return NextResponse.json({ error: 'Empty file uploaded' }, { status: 400 });
        }

        if (file.size > MAX_FILE_SIZE_BYTES) {
            return NextResponse.json({ error: 'File exceeds maximum allowed size of 5MB' }, { status: 413 });
        }

        const ext = ALLOWED_IMAGE_MIMES[(file.type || '').toLowerCase()];
        if (!ext) {
            return NextResponse.json(
                { error: 'Unsupported file type. Allowed: JPEG, PNG, WebP, GIF' },
                { status: 400 }
            );
        }

        const bytes = await file.arrayBuffer();
        const buffer = Buffer.from(bytes);

        if (!matchesMagicBytes(buffer, ext)) {
            return NextResponse.json(
                { error: 'Invalid image file signature' },
                { status: 400 }
            );
        }

        // Save under the main storefront's public/uploads directory
        const uploadDir = path.resolve(process.cwd(), '..', 'storefront', 'public', 'uploads');
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }

        const filename = `${crypto.randomUUID()}.${ext}`;
        const filePath = path.resolve(uploadDir, filename);
        if (!filePath.startsWith(uploadDir + path.sep)) {
            return NextResponse.json({ error: 'Invalid target path' }, { status: 400 });
        }

        await fs.promises.writeFile(filePath, buffer);

        const fileUrl = `/uploads/${filename}`;
        return NextResponse.json({ url: fileUrl });
    } catch (error: unknown) {
        console.error('Error uploading file:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}
