import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
    void req;
    return NextResponse.json(
        { error: 'Registration is disabled for the OMS panel.' },
        { status: 403 }
    );
}
