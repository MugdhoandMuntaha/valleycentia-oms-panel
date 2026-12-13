import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Pure Follow-up Reminder & Callback Sorting Logic under test
 */

function formatOverdueMinutes(mins) {
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) return `${hours}h ${remMins > 0 ? remMins + 'm ' : ''}ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}

function calculateFollowUpDto(order, nowMs = Date.now()) {
    const effectiveSchedAt = order.followUp?.scheduledAt || order.scheduledFor || null;
    if (!effectiveSchedAt && !order.followUp?.status) return null;

    const schedDate = effectiveSchedAt ? new Date(effectiveSchedAt) : null;
    const st = order.followUp?.status || (order.scheduledFor ? 'pending' : null);
    const isPending = st === 'pending';
    const schedMs = schedDate && !isNaN(schedDate.getTime()) ? schedDate.getTime() : null;
    const isOverdue = Boolean(isPending && schedMs && schedMs < nowMs);
    const overdueMinutes = (isOverdue && schedMs) ? Math.max(0, Math.floor((nowMs - schedMs) / 60000)) : 0;

    return {
        scheduled_at: schedDate && !isNaN(schedDate.getTime()) ? schedDate.toISOString() : null,
        note: order.followUp?.note || null,
        status: st,
        completed_at: order.followUp?.completedAt ? new Date(order.followUp.completedAt).toISOString() : null,
        completed_by: order.followUp?.completedBy || null,
        resolution: order.followUp?.resolution || null,
        is_overdue: isOverdue,
        overdue_minutes: overdueMinutes,
    };
}

/**
 * Priority queue sorting: Overdue first (oldest first), then upcoming (soonest first), then others
 */
function sortOrdersFollowUpQueue(orders, nowMs = Date.now()) {
    return [...orders].sort((a, b) => {
        const aDto = calculateFollowUpDto(a, nowMs);
        const bDto = calculateFollowUpDto(b, nowMs);

        const aPriority = aDto?.is_overdue ? 1 : (aDto?.status === 'pending' && aDto.scheduled_at ? 2 : 3);
        const bPriority = bDto?.is_overdue ? 1 : (bDto?.status === 'pending' && bDto.scheduled_at ? 2 : 3);

        if (aPriority !== bPriority) {
            return aPriority - bPriority;
        }

        // Within same priority, sort by scheduled_at ascending
        if (aPriority === 1 || aPriority === 2) {
            const aTime = aDto?.scheduled_at ? new Date(aDto.scheduled_at).getTime() : 0;
            const bTime = bDto?.scheduled_at ? new Date(bDto.scheduled_at).getTime() : 0;
            return aTime - bTime;
        }

        // Priority 3: sort by createdAt descending
        const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return bCreated - aCreated;
    });
}

test('Follow-up Reminders & Callback Queue Logic', async (t) => {
    const fixedNow = new Date('2026-11-21T14:00:00.000Z').getTime();

    await t.test('detects overdue callback when scheduledAt is in the past and pending', () => {
        const order = {
            orderNumber: 'VC-101',
            status: 'on_hold',
            followUp: {
                scheduledAt: new Date('2026-11-21T12:30:00.000Z'), // 1.5 hours ago
                note: 'Customer wants to confirm delivery address',
                status: 'pending',
            },
        };

        const dto = calculateFollowUpDto(order, fixedNow);
        assert.equal(dto.is_overdue, true);
        assert.equal(dto.overdue_minutes, 90);
        assert.equal(formatOverdueMinutes(dto.overdue_minutes), '1h 30m ago');
    });

    await t.test('does NOT mark completed callbacks as overdue even if scheduled in the past', () => {
        const order = {
            orderNumber: 'VC-102',
            status: 'confirmed',
            followUp: {
                scheduledAt: new Date('2026-11-20T10:00:00.000Z'), // Yesterday
                note: 'Customer address verified',
                status: 'completed',
                completedAt: new Date('2026-11-20T10:15:00.000Z'),
                resolution: 'Customer confirmed address',
            },
        };

        const dto = calculateFollowUpDto(order, fixedNow);
        assert.equal(dto.is_overdue, false);
        assert.equal(dto.overdue_minutes, 0);
        assert.equal(dto.status, 'completed');
    });

    await t.test('does NOT mark upcoming callbacks as overdue', () => {
        const order = {
            orderNumber: 'VC-103',
            status: 'scheduled',
            followUp: {
                scheduledAt: new Date('2026-11-21T16:00:00.000Z'), // 2 hours in the future
                note: 'Call after office hours',
                status: 'pending',
            },
        };

        const dto = calculateFollowUpDto(order, fixedNow);
        assert.equal(dto.is_overdue, false);
        assert.equal(dto.overdue_minutes, 0);
        assert.equal(dto.status, 'pending');
    });

    await t.test('sorts overdue follow-ups to the very top of the queue in order of oldest overdue first', () => {
        const orders = [
            {
                id: '1',
                orderNumber: 'UPCOMING_LATER',
                followUp: {
                    scheduledAt: new Date('2026-11-21T18:00:00.000Z'), // +4 hours
                    status: 'pending',
                },
                createdAt: new Date('2026-11-21T08:00:00.000Z'),
            },
            {
                id: '2',
                orderNumber: 'MOST_OVERDUE',
                followUp: {
                    scheduledAt: new Date('2026-11-21T10:00:00.000Z'), // -4 hours (most overdue)
                    status: 'pending',
                },
                createdAt: new Date('2026-11-21T07:00:00.000Z'),
            },
            {
                id: '3',
                orderNumber: 'NO_CALLBACK',
                createdAt: new Date('2026-11-21T13:00:00.000Z'),
            },
            {
                id: '4',
                orderNumber: 'SLIGHTLY_OVERDUE',
                followUp: {
                    scheduledAt: new Date('2026-11-21T13:30:00.000Z'), // -30 mins
                    status: 'pending',
                },
                createdAt: new Date('2026-11-21T09:00:00.000Z'),
            },
            {
                id: '5',
                orderNumber: 'UPCOMING_SOON',
                followUp: {
                    scheduledAt: new Date('2026-11-21T14:30:00.000Z'), // +30 mins
                    status: 'pending',
                },
                createdAt: new Date('2026-11-21T09:30:00.000Z'),
            },
        ];

        const sorted = sortOrdersFollowUpQueue(orders, fixedNow);

        // Verification:
        // Position 0: MOST_OVERDUE (-4 hours)
        // Position 1: SLIGHTLY_OVERDUE (-30 mins)
        // Position 2: UPCOMING_SOON (+30 mins)
        // Position 3: UPCOMING_LATER (+4 hours)
        // Position 4: NO_CALLBACK
        assert.equal(sorted[0].orderNumber, 'MOST_OVERDUE');
        assert.equal(sorted[1].orderNumber, 'SLIGHTLY_OVERDUE');
        assert.equal(sorted[2].orderNumber, 'UPCOMING_SOON');
        assert.equal(sorted[3].orderNumber, 'UPCOMING_LATER');
        assert.equal(sorted[4].orderNumber, 'NO_CALLBACK');
    });

    await t.test('supports backward compatibility with scheduledFor field', () => {
        const legacyOrder = {
            orderNumber: 'VC-LEGACY-1',
            status: 'scheduled',
            scheduledFor: new Date('2026-11-21T11:00:00.000Z'), // 3 hours ago
        };

        const dto = calculateFollowUpDto(legacyOrder, fixedNow);
        assert.equal(dto.is_overdue, true);
        assert.equal(dto.overdue_minutes, 180);
        assert.equal(formatOverdueMinutes(dto.overdue_minutes), '3h ago');
    });

    await t.test('keeps All Order tab count independent from Follow-ups and Unassigned chips and clears followUpFilter on tab switch', () => {
        const pageSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/admin/orders/page.tsx'), 'utf8');
        const clientSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/admin/orders/OrdersCommandCenterClient.tsx'), 'utf8');

        const filtersMatch = pageSrc.match(/const filtersWithoutStatus[\s\S]*?};/);
        assert.ok(filtersMatch, 'filtersWithoutStatus declaration should exist');
        assert.equal(
            filtersMatch[0].includes('followUpFilter'),
            false,
            'getOrderStatusCounts(filtersWithoutStatus) must not be restricted by followUpFilter'
        );
        assert.ok(
            filtersMatch[0].includes("params.assignedTo !== 'unassigned'"),
            'getOrderStatusCounts(filtersWithoutStatus) must ignore the unassigned quick chip'
        );

        assert.ok(clientSrc.includes('const isFollowUpChipActive = activeFollowUpFilter !== \'all\' || activeSort === \'follow_up\';'));
        assert.ok(clientSrc.includes('followUpFilter: null'));
    });
});
