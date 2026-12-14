import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    STATUS_UNDO_WINDOW_MS,
    validateStatusUndoEligibility,
} from '@/lib/constants/statusUndo';

const OMS_ROOT = process.cwd();

test('validateStatusUndoEligibility allows undo within 10s window including 0ms, 5000ms, and 10000ms boundary', () => {
    const baseTime = 1_700_000_000_000;

    const atZero = validateStatusUndoEligibility({
        currentStatus: 'cancelled',
        expectedNewStatus: 'cancelled',
        targetPreviousStatus: 'pending',
        latestHistoryEntry: { id: 'hist-1', note: 'Cancelled', createdAtMs: baseTime },
        expectedHistoryEntryId: 'hist-1',
        nowMs: baseTime,
    });
    assert.deepEqual(atZero, { eligible: true, remainingMs: 10_000 });

    const atMid = validateStatusUndoEligibility({
        currentStatus: 'cancelled',
        expectedNewStatus: 'cancelled',
        targetPreviousStatus: 'pending',
        latestHistoryEntry: { id: 'hist-1', note: 'Cancelled', createdAtMs: baseTime },
        expectedHistoryEntryId: 'hist-1',
        nowMs: baseTime + 5_000,
    });
    assert.deepEqual(atMid, { eligible: true, remainingMs: 5_000 });

    const atBoundary = validateStatusUndoEligibility({
        currentStatus: 'cancelled',
        expectedNewStatus: 'cancelled',
        targetPreviousStatus: 'pending',
        latestHistoryEntry: { id: 'hist-1', note: 'Cancelled', createdAtMs: baseTime },
        expectedHistoryEntryId: 'hist-1',
        nowMs: baseTime + STATUS_UNDO_WINDOW_MS,
    });
    assert.deepEqual(atBoundary, { eligible: true, remainingMs: 0 });
});

test('validateStatusUndoEligibility rejects undo after 10s window expires', () => {
    const baseTime = 1_700_000_000_000;

    const justExpired = validateStatusUndoEligibility({
        currentStatus: 'cancelled',
        expectedNewStatus: 'cancelled',
        targetPreviousStatus: 'pending',
        latestHistoryEntry: { id: 'hist-1', note: 'Cancelled', createdAtMs: baseTime },
        expectedHistoryEntryId: 'hist-1',
        nowMs: baseTime + 10_001,
    });
    assert.equal(justExpired.eligible, false);
    assert.match(justExpired.error, /expired/i);

    const longExpired = validateStatusUndoEligibility({
        currentStatus: 'cancelled',
        expectedNewStatus: 'cancelled',
        targetPreviousStatus: 'pending',
        latestHistoryEntry: { id: 'hist-1', note: 'Cancelled', createdAtMs: baseTime },
        expectedHistoryEntryId: 'hist-1',
        nowMs: baseTime + 20_000,
    });
    assert.equal(longExpired.eligible, false);
    assert.match(longExpired.error, /10-second/i);
});

test('validateStatusUndoEligibility rejects mismatched status, stale historyEntryId, and double-undo', () => {
    const baseTime = 1_700_000_000_000;

    const statusChangedAgain = validateStatusUndoEligibility({
        currentStatus: 'shipped',
        expectedNewStatus: 'processing',
        targetPreviousStatus: 'confirmed',
        latestHistoryEntry: { id: 'hist-2', note: 'Shipped', createdAtMs: baseTime },
        expectedHistoryEntryId: 'hist-1',
        nowMs: baseTime + 2_000,
    });
    assert.equal(statusChangedAgain.eligible, false);

    const staleHistory = validateStatusUndoEligibility({
        currentStatus: 'processing',
        expectedNewStatus: 'processing',
        targetPreviousStatus: 'confirmed',
        latestHistoryEntry: { id: 'hist-2', note: 'Updated', createdAtMs: baseTime },
        expectedHistoryEntryId: 'hist-1',
        nowMs: baseTime + 2_000,
    });
    assert.equal(staleHistory.eligible, false);

    const alreadyUndone = validateStatusUndoEligibility({
        currentStatus: 'pending',
        expectedNewStatus: 'pending',
        targetPreviousStatus: 'confirmed',
        latestHistoryEntry: {
            id: 'hist-3',
            note: '[UNDO] Reverted status from cancelled back to pending',
            createdAtMs: baseTime,
        },
        nowMs: baseTime + 1_000,
    });
    assert.equal(alreadyUndone.eligible, false);
    assert.match(alreadyUndone.error, /already been undone/i);
});

test('OMS server actions and UI wire STATUS_UNDO_WINDOW_MS, verifyAdminAuth, undoOrderStatus, and StatusUndoToast', () => {
    const internalSrc = fs.readFileSync(path.join(OMS_ROOT, 'src/lib/db/omsInternal.ts'), 'utf8');
    const queriesSrc = fs.readFileSync(path.join(OMS_ROOT, 'src/lib/db/omsQueries.ts'), 'utf8');
    const commandCenterSrc = fs.readFileSync(
        path.join(OMS_ROOT, 'src/app/admin/orders/OrdersCommandCenterClient.tsx'),
        'utf8'
    );
    const detailPageSrc = fs.readFileSync(
        path.join(OMS_ROOT, 'src/app/admin/orders/[id]/page.tsx'),
        'utf8'
    );

    assert.match(internalSrc, /STATUS_UNDO_WINDOW_MS/);
    assert.match(internalSrc, /undoOrderStatusInternal/);
    assert.match(internalSrc, /validateStatusUndoEligibility/);
    assert.match(internalSrc, /reDeductOrderStockOnUndo/);

    assert.match(queriesSrc, /export async function undoOrderStatus/);
    assert.match(queriesSrc, /export async function bulkUndoOrderStatus/);
    assert.match(queriesSrc, /verifyAdminAuth/);

    assert.match(commandCenterSrc, /StatusUndoToast/);
    assert.match(commandCenterSrc, /undoOrderStatus/);
    assert.match(commandCenterSrc, /bulkUndoOrderStatus/);

    assert.match(detailPageSrc, /StatusUndoToast/);
    assert.match(detailPageSrc, /undoOrderStatus/);
});
