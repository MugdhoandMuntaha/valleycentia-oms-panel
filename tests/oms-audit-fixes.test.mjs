import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isUserAdmin } from '../src/lib/authUtils.ts';
import { sanitizeNoSql } from '../src/lib/sanitize.ts';
import { normalizeCourierStatus } from '../src/lib/couriers/normalizers/index.ts';
import { calculateCosting, perUnit } from '../src/lib/costing/calc.ts';
import { renderNotificationTemplate } from '../src/lib/notifications/render.ts';
import { calculateSmsSegments } from '../src/lib/notifications/segments.ts';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readRel(relPath) {
    return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

describe('OMS Audit Security & Logic Regression Suite', () => {
    it('isUserAdmin authorizes admin, superadmin, ADMIN_EMAILS, and ADMIN_USER_IDS only', () => {
        const prevEmails = process.env.ADMIN_EMAILS;
        const prevIds = process.env.ADMIN_USER_IDS;
        process.env.ADMIN_EMAILS = 'boss@valleycentia.com';
        process.env.ADMIN_USER_IDS = 'usr_special_1';

        try {
            assert.equal(isUserAdmin({ role: 'admin' }), true);
            assert.equal(isUserAdmin({ role: 'superadmin' }), true);
            assert.equal(isUserAdmin({ email: 'BOSS@VALLEYCENTIA.COM', role: 'customer' }), true);
            assert.equal(isUserAdmin({ userId: 'usr_special_1', role: 'customer' }), true);
            assert.equal(isUserAdmin({ userId: 'usr_other', email: 'user@example.com', role: 'customer' }), false);
        } finally {
            process.env.ADMIN_EMAILS = prevEmails;
            process.env.ADMIN_USER_IDS = prevIds;
        }
    });

    it('auth callbacks strip client role elevation and block suspended accounts', () => {
        const authSource = readRel('src/lib/auth.ts');
        assert.doesNotMatch(authSource, /session\.role/);
        assert.match(authSource, /status\s*===\s*'suspended'/);

        const uploadSource = readRel('src/app/api/upload/route.ts');
        assert.match(uploadSource, /isUserAdmin/);
        assert.match(uploadSource, /status:\s*403/);
        assert.match(uploadSource, /5\s*\*\s*1024\s*\*\s*1024/);
        assert.match(uploadSource, /randomUUID/);

        const registerSource = readRel('src/app/api/auth/register/route.ts');
        assert.match(registerSource, /403/);
        assert.match(registerSource, /disabled/i);

        const sanitized = sanitizeNoSql({ email: 'a@b.com', $ne: '', nested: { $gt: 0, ok: 'yes' } });
        assert.deepEqual(sanitized, { email: 'a@b.com', nested: { ok: 'yes' } });
    });

    it('updateOrderStatus Server Action requires admin auth and system callers use omsInternal', () => {
        const queriesSource = readRel('src/lib/db/omsQueries.ts');
        assert.doesNotMatch(queriesSource, /changedBy\.startsWith\('system:'\)/);
        assert.doesNotMatch(queriesSource, /changedBy\.startsWith\('cron:'\)/);
        assert.match(queriesSource, /export async function updateOrderStatus\([\s\S]*?\{[\s\S]*?verifyAdminAuth\(\)/);
        assert.match(queriesSource, /booking_in_progress/);
        assert.match(queriesSource, /escapeRegex/);

        const internalSource = readRel('src/lib/db/omsInternal.ts');
        assert.doesNotMatch(internalSource, /['"]use server['"]/);
        assert.match(internalSource, /export async function updateOrderStatusInternal/);
        assert.match(internalSource, /stockRestored:\s*\{\s*\$ne:\s*true\s*\}/);
        assert.match(internalSource, /rewards_settings/);

        const webhookSource = readRel('src/app/api/webhooks/courier/[provider]/route.ts');
        assert.match(webhookSource, /updateOrderStatusInternal/);

        const courierSyncCron = readRel('src/app/api/cron/courier-sync/route.ts');
        assert.match(courierSyncCron, /syncCourierStatusInternal/);

        const autoAssignCron = readRel('src/app/api/cron/auto-assign/route.ts');
        assert.match(autoAssignCron, /autoAssignOrdersInternal/);
    });

    it('server-side admin page guards protect admin pages and client upload/navigation checks are clean', () => {
        const guardedPages = [
            'src/app/admin/orders/page.tsx',
            'src/app/admin/orders/scan/page.tsx',
            'src/app/admin/orders/handover/print/page.tsx',
            'src/app/admin/couriers/page.tsx',
            'src/app/admin/guard/page.tsx',
            'src/app/admin/cost-calculator/page.tsx',
        ];
        for (const pagePath of guardedPages) {
            const src = readRel(pagePath);
            assert.match(src, /requireAdminPageAuth/, `${pagePath} must enforce requireAdminPageAuth`);
        }

        const adminLayout = readRel('src/app/admin/layout.tsx');
        assert.match(adminLayout, /OrderEventsProvider/);
        assert.match(adminLayout, /@media print/);
    });

    it('courier normalizers map statuses accurately across providers', () => {
        assert.equal(normalizeCourierStatus('pathao', 'Partial Delivered').suggestedOrderStatus, 'partial_delivered');
        assert.equal(normalizeCourierStatus('steadfast', 'delivered').suggestedOrderStatus, 'delivered');
        assert.equal(normalizeCourierStatus('redx', 'in_transit').suggestedOrderStatus, 'in_transit');
        assert.equal(normalizeCourierStatus('carrybee', 'Return').suggestedOrderStatus, 'returning');
    });

    it('costing calculator computes net profit and per-unit totals cleanly', () => {
        const res = calculateCosting({
            sellingPrice: 1200,
            purchasePrice: 500,
            packagingCost: 20,
            courierCost: 80,
            extraExpense: 10,
            technicalCost: 15,
            vatPercent: 0,
            taxPercent: 0,
            sellingPriceIncludesVat: true,
            dispatchPoints: [{ id: 'dhaka', name: 'Dhaka', dispatches: 2, returnCost: 100 }],
        });

        assert.equal(res.revenue, 2400);
        assert.equal(res.cogs, 1040);
        assert.ok(res.netProfit !== null);
        const unit = perUnit(res);
        assert.equal(unit.revenue, 1200);
        assert.ok(unit.netProfit !== null);
    });

    it('notification rendering and segment calculation work for ASCII and Unicode', () => {
        const msg = renderNotificationTemplate('Hi {name}, order #{orderNumber} is ready.', {
            name: 'Ayesha',
            orderNumber: 'ORD-1001',
        });
        assert.equal(msg, 'Hi Ayesha, order #ORD-1001 is ready.');
        assert.equal(calculateSmsSegments(msg).encoding, 'gsm7');

        const bnMsg = 'ধন্যবাদ {name}';
        const renderedBn = renderNotificationTemplate(bnMsg, { name: 'আয়েশা' });
        assert.equal(calculateSmsSegments(renderedBn).encoding, 'unicode');
    });
});
