import React from 'react';
import { requireAdminPageAuth } from '@/lib/serverAuth';
import { getExpectedReturns, getProcessingOrdersForScan } from '@/lib/db/omsQueries';
import ParcelScanClient from './ParcelScanClient';

export const dynamic = 'force-dynamic';

export const metadata = {
    title: 'Parcel QR & Barcode Scanner | ValleyCentia OMS',
    description: 'Fast handheld barcode and QR intake for courier handover and returns',
};

export default async function ParcelScanPage() {
    await requireAdminPageAuth('/admin/orders/scan');
    const [expectedReturns, processingOrders] = await Promise.all([
        getExpectedReturns(),
        getProcessingOrdersForScan(),
    ]);

    return (
        <ParcelScanClient
            initialExpectedReturns={expectedReturns}
            initialProcessingOrders={processingOrders}
        />
    );
}
