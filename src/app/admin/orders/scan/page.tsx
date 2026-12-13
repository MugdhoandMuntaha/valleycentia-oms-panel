import React from 'react';
import { requireAdminPageAuth } from '@/lib/serverAuth';
import { getExpectedReturns } from '@/lib/db/omsQueries';
import ParcelScanClient from './ParcelScanClient';

export const dynamic = 'force-dynamic';

export const metadata = {
    title: 'Parcel QR & Barcode Scanner | ValleyCentia OMS',
    description: 'Fast handheld barcode and QR intake for courier handover and returns',
};

export default async function ParcelScanPage() {
    await requireAdminPageAuth('/admin/orders/scan');
    const expectedReturns = await getExpectedReturns();

    return (
        <ParcelScanClient initialExpectedReturns={expectedReturns} />
    );
}
