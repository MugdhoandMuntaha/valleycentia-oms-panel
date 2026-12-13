import React from 'react';
import { requireAdminPageAuth } from '@/lib/serverAuth';
import { getProductCostRows, GetProductCostRowsParams } from '@/lib/db/omsQueries';
import CostCalculatorClient from './CostCalculatorClient';

interface CostCalculatorPageProps {
    searchParams: Promise<{
        search?: string;
        sort?: string;
        order?: 'asc' | 'desc';
        filter?: 'all' | 'profitable' | 'loss' | 'cost_missing' | 'price_missing';
        page?: string;
        limit?: string;
    }>;
}

export default async function AdminCostCalculatorPage({ searchParams }: CostCalculatorPageProps) {
    await requireAdminPageAuth('/admin/cost-calculator');
    const params = await searchParams;

    const queryParams: GetProductCostRowsParams = {
        search: params.search || undefined,
        sort: params.sort || 'name',
        order: params.order || 'asc',
        filter: params.filter || 'all',
        page: Number(params.page) || 1,
        limit: Number(params.limit) || 25,
    };

    const rawData = await getProductCostRows(queryParams);

    // Deep sanitize data across Next.js 16 RSC boundary
    const initialData = JSON.parse(JSON.stringify(rawData));

    const stateKey = `${queryParams.filter}-${queryParams.sort}-${queryParams.order}-${queryParams.search || ''}-${queryParams.page}-${queryParams.limit}-${initialData.total}-${initialData.defaults?.updatedAt || ''}`;

    return (
        <CostCalculatorClient
            key={stateKey}
            initialData={initialData}
            initialParams={queryParams}
        />
    );
}
