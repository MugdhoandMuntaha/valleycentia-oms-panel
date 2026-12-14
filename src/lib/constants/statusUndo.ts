export const STATUS_UNDO_WINDOW_MS = 10_000;

export interface StatusUndoDescriptor {
    orderId: string;
    orderNumber: string;
    previousStatus: string;
    newStatus: string;
    changedAt: string;
    expiresAt: string;
    historyEntryId?: string;
}

export interface ValidateStatusUndoInput {
    currentStatus: string;
    expectedNewStatus: string;
    targetPreviousStatus: string;
    changedAtMs?: number;
    latestHistoryEntry?: {
        id?: string;
        note?: string | null;
        createdAtMs?: number;
    } | null;
    expectedHistoryEntryId?: string;
    nowMs: number;
    windowMs?: number;
}

export type ValidateStatusUndoResult =
    | { eligible: true; remainingMs: number }
    | { eligible: false; error: string };

export function validateStatusUndoEligibility(
    input: ValidateStatusUndoInput
): ValidateStatusUndoResult {
    const windowMs = input.windowMs ?? STATUS_UNDO_WINDOW_MS;
    const currentStatus = (input.currentStatus || '').toLowerCase();
    const expectedNewStatus = (input.expectedNewStatus || '').toLowerCase();
    const targetPreviousStatus = (input.targetPreviousStatus || '').toLowerCase();

    if (!targetPreviousStatus || targetPreviousStatus === currentStatus) {
        return {
            eligible: false,
            error: 'No previous order status is available to undo.',
        };
    }

    if (currentStatus !== expectedNewStatus) {
        return {
            eligible: false,
            error: 'Order status was already changed again and can no longer be undone.',
        };
    }

    if (
        input.expectedHistoryEntryId &&
        input.latestHistoryEntry?.id &&
        input.expectedHistoryEntryId !== input.latestHistoryEntry.id
    ) {
        return {
            eligible: false,
            error: 'This status change is no longer the latest update and cannot be undone.',
        };
    }

    if (input.latestHistoryEntry?.note?.startsWith('[UNDO]')) {
        return {
            eligible: false,
            error: 'This status change has already been undone.',
        };
    }

    const referenceMs = input.latestHistoryEntry?.createdAtMs ?? input.changedAtMs;
    if (referenceMs === undefined || !Number.isFinite(referenceMs)) {
        return {
            eligible: false,
            error: 'Undo window expired (10-second limit has passed).',
        };
    }

    const elapsedMs = input.nowMs - referenceMs;
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > windowMs) {
        return {
            eligible: false,
            error: 'Undo window expired (10-second limit has passed).',
        };
    }

    return {
        eligible: true,
        remainingMs: Math.max(0, windowMs - elapsedMs),
    };
}
