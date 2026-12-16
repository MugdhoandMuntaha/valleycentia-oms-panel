export interface OmsAttentionAlert {
    id: string;
    label: string;
    count: number;
    href: string;
    severity: 'warning' | 'danger' | 'info';
}

export interface OmsRecentOrderItem {
    id: string;
    orderNumber: string;
    customerName: string;
    city: string;
    status: string;
    total: number;
    createdAt: string;
}

export interface OmsDashboardOverview {
    generatedAt: string;
    kpis: {
        actualDeliveredSales: number;
        pipelineValue: number;
        totalOrders: number;
        deliveredOrders: number;
        pendingOrders: number;
        returnedOrders: number;
        deliveryRate: number | null;
        todayDeliveredSales: number;
        todayDeliveredOrders: number;
    };
    orders: {
        total: number;
        pending: number;
        confirmed: number;
        processing: number;
        shipped: number;
        delivered: number;
        returned: number;
        paidReturn: number;
        cancelled: number;
        unassigned: number;
        overdueFollowUps: number;
    };
    salesReports: {
        deliveredSales: number;
        deliveredOrders: number;
        unitsSold: number;
        todayDeliveredSales: number;
        todayDeliveredOrders: number;
        topProductName: string | null;
        topProductRevenue: number;
        topDistrictName: string | null;
        topDistrictRevenue: number;
    };
    couriers: {
        totalBooked: number;
        inTransit: number;
        pathaoCount: number;
        steadfastCount: number;
        otherCourierCount: number;
        needsReviewCount: number;
        paidReturnsCount: number;
        unpaidReturnsCount: number;
    };
    parcelScan: {
        processingLeftToScan: number;
        scannedToday: number;
    };
    socialOrders: {
        totalConversations: number;
        readyForReview: number;
        collecting: number;
        ordersCreated: number;
        whatsappCount: number;
        messengerCount: number;
        instagramCount: number;
    };
    costCalculator: {
        totalProducts: number;
        totalVariants: number;
        costedVariants: number;
        missingCostVariants: number;
        dispatchPointsCount: number;
        defaultVatPercent: number;
        defaultTaxPercent: number;
    };
    orderGuard: {
        activeBlockedCount: number;
        totalBlockHits: number;
        highRiskCustomers: number;
        mediumRiskCustomers: number;
        onHoldOrders: number;
    };
    incompleteCarts: {
        abandonedCartsCount: number;
        totalItemsInCarts: number;
        potentialRevenue: number;
    };
    notifications: {
        totalTemplates: number;
        activeTemplates: number;
        disabledTemplates: number;
        sentCount: number;
        failedCount: number;
        queuedCount: number;
    };
    recentOrders: OmsRecentOrderItem[];
    alerts: OmsAttentionAlert[];
}

/**
 * Computes delivery completion rate against finalized outcomes (delivered vs returned).
 */
export function computeDeliveryRate(deliveredCount: number, totalReturnedCount: number): number | null {
    const delivered = Math.max(0, Number(deliveredCount) || 0);
    const returned = Math.max(0, Number(totalReturnedCount) || 0);
    const totalOutcome = delivered + returned;
    if (totalOutcome <= 0) {
        return null;
    }
    return (delivered / totalOutcome) * 100;
}

/**
 * Generates actionable alert pills from live section counts.
 */
export function buildOmsAttentionAlerts(sections: {
    orders: Pick<OmsDashboardOverview['orders'], 'pending' | 'overdueFollowUps'>;
    parcelScan: Pick<OmsDashboardOverview['parcelScan'], 'processingLeftToScan'>;
    socialOrders: Pick<OmsDashboardOverview['socialOrders'], 'readyForReview'>;
    couriers: Pick<OmsDashboardOverview['couriers'], 'needsReviewCount'>;
    costCalculator: Pick<OmsDashboardOverview['costCalculator'], 'missingCostVariants'>;
    notifications: Pick<OmsDashboardOverview['notifications'], 'failedCount'>;
    orderGuard: Pick<OmsDashboardOverview['orderGuard'], 'onHoldOrders'>;
}): OmsAttentionAlert[] {
    const alerts: OmsAttentionAlert[] = [];

    if (sections.orders.pending > 0) {
        alerts.push({
            id: 'pending-orders',
            label: `${sections.orders.pending} Pending Order${sections.orders.pending === 1 ? '' : 's'}`,
            count: sections.orders.pending,
            href: '/admin/orders',
            severity: 'warning',
        });
    }
    if (sections.parcelScan.processingLeftToScan > 0) {
        alerts.push({
            id: 'left-to-scan',
            label: `${sections.parcelScan.processingLeftToScan} Processing Left to Scan`,
            count: sections.parcelScan.processingLeftToScan,
            href: '/admin/orders/scan',
            severity: 'info',
        });
    }
    if (sections.orders.overdueFollowUps > 0) {
        alerts.push({
            id: 'overdue-followups',
            label: `${sections.orders.overdueFollowUps} Overdue Follow-up${sections.orders.overdueFollowUps === 1 ? '' : 's'}`,
            count: sections.orders.overdueFollowUps,
            href: '/admin/orders',
            severity: 'danger',
        });
    }
    if (sections.socialOrders.readyForReview > 0) {
        alerts.push({
            id: 'social-ready',
            label: `${sections.socialOrders.readyForReview} Social Order${sections.socialOrders.readyForReview === 1 ? '' : 's'} Ready`,
            count: sections.socialOrders.readyForReview,
            href: '/admin/social-orders',
            severity: 'info',
        });
    }
    if (sections.couriers.needsReviewCount > 0) {
        alerts.push({
            id: 'courier-review',
            label: `${sections.couriers.needsReviewCount} Courier Review${sections.couriers.needsReviewCount === 1 ? '' : 's'}`,
            count: sections.couriers.needsReviewCount,
            href: '/admin/couriers',
            severity: 'warning',
        });
    }
    if (sections.costCalculator.missingCostVariants > 0) {
        alerts.push({
            id: 'missing-costs',
            label: `${sections.costCalculator.missingCostVariants} Missing Product Cost${sections.costCalculator.missingCostVariants === 1 ? '' : 's'}`,
            count: sections.costCalculator.missingCostVariants,
            href: '/admin/cost-calculator',
            severity: 'warning',
        });
    }
    if (sections.notifications.failedCount > 0) {
        alerts.push({
            id: 'failed-notifications',
            label: `${sections.notifications.failedCount} Failed Notification${sections.notifications.failedCount === 1 ? '' : 's'}`,
            count: sections.notifications.failedCount,
            href: '/admin/settings/notifications',
            severity: 'danger',
        });
    }
    if (sections.orderGuard.onHoldOrders > 0) {
        alerts.push({
            id: 'on-hold-orders',
            label: `${sections.orderGuard.onHoldOrders} On Hold Order${sections.orderGuard.onHoldOrders === 1 ? '' : 's'}`,
            count: sections.orderGuard.onHoldOrders,
            href: '/admin/guard',
            severity: 'warning',
        });
    }

    return alerts;
}
