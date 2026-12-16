import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import crypto from 'crypto';

function timingSafeCompare(a: string, b: string): boolean {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const bufA = Buffer.from(a, 'utf-8');
    const bufB = Buffer.from(b, 'utf-8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

export async function POST(req: NextRequest) {
    try {
        const configuredSecret = process.env.REVALIDATE_SECRET;
        if (!configuredSecret) {
            return NextResponse.json({ error: 'REVALIDATE_SECRET not configured' }, { status: 500 });
        }

        const authHeader = req.headers.get('authorization') || '';
        const secretHeader = req.headers.get('x-revalidate-secret') || '';
        const bearerSecret = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const providedSecret = secretHeader.trim() || bearerSecret;

        if (!providedSecret || !timingSafeCompare(providedSecret, configuredSecret)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        let body: unknown = {};
        try {
            body = await req.json();
        } catch {
            body = {};
        }

        const bodyObj = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
        const rawPaths = Array.isArray(bodyObj.paths) ? bodyObj.paths : [];
        const paths = rawPaths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
        const targets = paths.length > 0 ? paths : ['/admin/cost-calculator', '/admin/analytics'];

        const revalidatedPaths: string[] = [];
        for (const target of targets) {
            const cleanTarget = target.trim();
            revalidatePath(cleanTarget);
            revalidatedPaths.push(cleanTarget);
        }

        return NextResponse.json({
            success: true,
            revalidatedPaths,
            timestamp: new Date().toISOString(),
        });
    } catch (error) {
        console.error('[OMS Revalidate] Unexpected error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
