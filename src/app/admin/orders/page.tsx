import React from 'react';
import { requireAdminPageAuth } from '@/lib/serverAuth';
import {
    getOrdersList, getOrderStatusCounts, getAllProductsSummary,
    getAdminStaffList, getFollowUpSummary, GetOrdersListParams
} from '@/lib/db/omsQueries';
import OrdersCommandCenterClient from './OrdersCommandCenterClient';

interface OrdersPageProps {
    searchParams: Promise<{
        status?: string;
        search?: string;
        productId?: string;
        source?: string;
        courierStatus?: string;
        assignedTo?: string;
        datePreset?: string;
        dateFrom?: string;
        dateTo?: string;
        page?: string;
        limit?: string;
        sort?: 'date_desc' | 'date_asc' | 'total_desc' | 'total_asc' | 'follow_up';
        followUpFilter?: 'all' | 'queue' | 'overdue' | 'today' | 'upcoming' | 'unassigned_on_hold';
    }>;
}

export default async function AdminOrdersPage({ searchParams }: OrdersPageProps) {
    await requireAdminPageAuth('/admin/orders');
    const params = await searchParams;

    const listParams: GetOrdersListParams = {
        status: params.status || 'all',
        search: params.search || undefined,
        productId: params.productId || undefined,
        source: params.source || undefined,
        courierStatus: params.courierStatus || undefined,
        assignedTo: params.assignedTo || undefined,
        dateFrom: params.dateFrom || undefined,
        dateTo: params.dateTo || undefined,
        page: Number(params.page) || 1,
        limit: Number(params.limit) || 25,
        sort: params.sort || (params.followUpFilter === 'queue' || params.followUpFilter === 'overdue' ? 'follow_up' : 'date_desc'),
        followUpFilter: params.followUpFilter || undefined,
    };

    const filtersWithoutStatus: Omit<GetOrdersListParams, 'status' | 'page' | 'limit' | 'sort'> = {
        search: params.search || undefined,
        productId: params.productId || undefined,
        source: params.source || undefined,
        courierStatus: params.courierStatus || undefined,
        assignedTo: params.assignedTo && params.assignedTo !== 'unassigned' ? params.assignedTo : undefined,
        dateFrom: params.dateFrom || undefined,
        dateTo: params.dateTo || undefined,
    };

    // Parallel fetch: List, Grouped counts, Products catalog, Admin staff, Follow-up summary
    const [rawOrdersResult, rawCountsResult, rawProductsList, rawStaffList, rawFollowUpSummary] = await Promise.all([
        getOrdersList(listParams),
        getOrderStatusCounts(filtersWithoutStatus),
        getAllProductsSummary(),
        getAdminStaffList(),
        getFollowUpSummary(),
    ]);

    // Deep sanitize data to pure plain objects across Next.js RSC boundary
    // Prevents MongoDB ObjectId / BSON toJSON serialization errors
    const ordersResult = JSON.parse(JSON.stringify(rawOrdersResult));
    const countsResult = JSON.parse(JSON.stringify(rawCountsResult));
    const productsList = JSON.parse(JSON.stringify(rawProductsList));
    const staffList = JSON.parse(JSON.stringify(rawStaffList));
    const followUpSummary = JSON.parse(JSON.stringify(rawFollowUpSummary));

    const stateKey = `${listParams.status}-${listParams.search || ''}-${listParams.productId || ''}-${listParams.source || ''}-${listParams.courierStatus || ''}-${listParams.assignedTo || ''}-${listParams.dateFrom || ''}-${listParams.dateTo || ''}-${listParams.sort || ''}-${listParams.followUpFilter || ''}-${listParams.page}-${listParams.limit}-${ordersResult.total}`;

    return (
        <OrdersCommandCenterClient
            key={stateKey}
            initialData={ordersResult}
            initialCounts={countsResult}
            productsList={productsList}
            staffList={staffList}
            initialFollowUpSummary={followUpSummary}
        />
    );
}
