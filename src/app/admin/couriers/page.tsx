import React from 'react';
import { requireAdminPageAuth } from '@/lib/serverAuth';
import { getCourierShipments, GetCourierShipmentsParams } from '@/lib/db/omsQueries';
import CourierShipmentsClient from './CourierShipmentsClient';

interface CourierPageProps {
    searchParams: Promise<{
        provider?: 'all' | 'pathao' | 'steadfast' | 'redx' | 'carrybee';
        state?: 'all' | 'pending' | 'in_transit' | 'delivered' | 'returning' | 'review';
        search?: string;
        page?: string;
        limit?: string;
    }>;
}

export default async function AdminCourierShipmentsPage({ searchParams }: CourierPageProps) {
    await requireAdminPageAuth('/admin/couriers');
    const params = await searchParams;

    const queryParams: GetCourierShipmentsParams = {
        provider: params.provider || 'all',
        state: params.state || 'all',
        search: params.search || undefined,
        page: Number(params.page) || 1,
        limit: Number(params.limit) || 25,
    };

    const rawData = await getCourierShipments(queryParams);

    // Deep sanitize data to pure plain objects across Next.js RSC boundary
    const initialData = JSON.parse(JSON.stringify(rawData));

    const stateKey = `${queryParams.provider}-${queryParams.state}-${queryParams.search || ''}-${queryParams.page}-${initialData.total}`;

    return (
        <CourierShipmentsClient
            key={stateKey}
            initialData={initialData}
            initialParams={queryParams}
        />
    );
}
