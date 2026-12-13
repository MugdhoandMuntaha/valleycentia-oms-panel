import React from 'react';
import { requireAdminPageAuth } from '@/lib/serverAuth';
import { getSocialOrdersDashboardAction } from '@/lib/social/actions';
import SocialOrdersClient from './SocialOrdersClient';

export const dynamic = 'force-dynamic';

export default async function SocialOrdersPage() {
    await requireAdminPageAuth('/admin/social-orders');
    const rawData = await getSocialOrdersDashboardAction();
    const initialData = JSON.parse(JSON.stringify(rawData));

    return <SocialOrdersClient initialData={initialData} />;
}
