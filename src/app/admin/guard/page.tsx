import React from 'react';
import { requireAdminPageAuth } from '@/lib/serverAuth';
import { getBlockedEntitiesList, getOrderGuardOverviewStats, getOrderGuardSettingsAction } from '@/lib/db/omsQueries';
import OrderGuardClient from './OrderGuardClient';

export const dynamic = 'force-dynamic';

export const metadata = {
    title: 'Order Guard & Anti-Fraud Defense | ValleyCentia OMS',
    description: 'Configure rate limits, blacklist abusive IPs and phone numbers, and monitor fraud telemetry.',
};

export default async function OrderGuardPage() {
    await requireAdminPageAuth('/admin/guard');
    const [entities, stats, config] = await Promise.all([
        getBlockedEntitiesList({ limit: 100 }),
        getOrderGuardOverviewStats(),
        getOrderGuardSettingsAction(),
    ]);

    return (
        <OrderGuardClient
            initialEntities={entities}
            initialStats={stats}
            initialConfig={config}
        />
    );
}
