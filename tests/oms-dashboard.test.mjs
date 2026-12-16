import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    buildOmsAttentionAlerts,
    computeDeliveryRate,
} from '../src/lib/dashboard/omsOverview.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, 'src', rel), 'utf8');

describe('OMS Dashboard Overview', () => {
    it('computes delivery success rate safely including divide-by-zero', () => {
        assert.equal(computeDeliveryRate(0, 0), null);
        assert.equal(computeDeliveryRate(10, 0), 100);
        const rate = computeDeliveryRate(10, 2);
        assert.ok(rate !== null && Math.abs(rate - (10 / 12) * 100) < 0.01);
    });

    it('builds actionable attention alerts only for non-zero items and maps exact routes', () => {
        const emptyAlerts = buildOmsAttentionAlerts({
            orders: { pending: 0, overdueFollowUps: 0 },
            parcelScan: { processingLeftToScan: 0 },
            socialOrders: { readyForReview: 0 },
            couriers: { needsReviewCount: 0 },
            costCalculator: { missingCostVariants: 0 },
            notifications: { failedCount: 0 },
            orderGuard: { onHoldOrders: 0 },
        });
        assert.deepEqual(emptyAlerts, []);

        const activeAlerts = buildOmsAttentionAlerts({
            orders: { pending: 9, overdueFollowUps: 1 },
            parcelScan: { processingLeftToScan: 4 },
            socialOrders: { readyForReview: 2 },
            couriers: { needsReviewCount: 3 },
            costCalculator: { missingCostVariants: 5 },
            notifications: { failedCount: 2 },
            orderGuard: { onHoldOrders: 1 },
        });
        assert.equal(activeAlerts.length, 8);
        assert.equal(activeAlerts[0].href, '/admin/orders');
        assert.equal(activeAlerts[1].href, '/admin/orders/scan');
        assert.equal(activeAlerts[3].href, '/admin/social-orders');
        assert.equal(activeAlerts[4].href, '/admin/couriers');
        assert.equal(activeAlerts[5].href, '/admin/cost-calculator');
        assert.equal(activeAlerts[6].href, '/admin/settings/notifications');
        assert.equal(activeAlerts[7].href, '/admin/guard');
    });

    it('wires OMS Dashboard UI to getOmsDashboardOverview and all 9 OMS sections', () => {
        const pageSrc = readSrc('app/admin/page.tsx');
        const queriesSrc = readSrc('lib/db/omsQueries.ts');

        assert.ok(queriesSrc.includes('export async function getOmsDashboardOverview'));
        assert.ok(pageSrc.includes('getOmsDashboardOverview'));

        const expectedRoutes = [
            '/admin/orders',
            '/admin/analytics',
            '/admin/couriers',
            '/admin/orders/scan',
            '/admin/social-orders',
            '/admin/cost-calculator',
            '/admin/guard',
            '/admin/incomplete',
            '/admin/settings/notifications',
        ];
        for (const route of expectedRoutes) {
            assert.ok(pageSrc.includes(route), `Missing dashboard link for ${route}`);
        }
    });
});
