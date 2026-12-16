export function normalizeEstimatedFinishDays(raw: unknown): number | null {
    if (raw === null || raw === undefined || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.min(3650, Math.floor(n));
}

export function normalizeRemindEarlyDays(
    raw: unknown,
    totalFinishDays: number | null
): number {
    if (!totalFinishDays || totalFinishDays <= 1) return 0;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(Math.floor(n), Math.max(0, totalFinishDays - 1));
}

export interface ReorderPlanItemInput {
    productName: string;
    sizeLabel?: string | null;
    quantity: number;
    estimatedFinishDays: number | null | undefined;
    remindEarlyDays?: number | null;
}

export interface ReorderFollowUpPlan {
    scheduledAt: Date;
    finishDays: number;
    remindInDays: number;
    products: string[];
    note: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function formatItemLabel(item: {
    productName: string;
    sizeLabel?: string | null;
    quantity: number;
}): string {
    const base = item.sizeLabel
        ? `${item.productName} (${item.sizeLabel})`
        : item.productName;
    return item.quantity > 1 ? `${item.quantity}x ${base}` : base;
}

export function computeReorderFollowUpPlan(input: {
    deliveredAt: Date;
    items: ReorderPlanItemInput[];
}): ReorderFollowUpPlan | null {
    const deliveredAt =
        input.deliveredAt instanceof Date && !Number.isNaN(input.deliveredAt.getTime())
            ? input.deliveredAt
            : new Date();

    const candidates: Array<{
        label: string;
        totalFinishDays: number;
        remindInDays: number;
    }> = [];

    for (const item of input.items || []) {
        const perUnitDays = normalizeEstimatedFinishDays(item.estimatedFinishDays);
        if (!perUnitDays) continue;

        const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));
        const totalFinishDays = Math.min(3650, perUnitDays * qty);
        const earlyDays = normalizeRemindEarlyDays(item.remindEarlyDays, totalFinishDays);
        const remindInDays = Math.max(1, totalFinishDays - earlyDays);

        candidates.push({
            label: formatItemLabel({
                productName: String(item.productName || 'Product'),
                sizeLabel: item.sizeLabel || null,
                quantity: qty,
            }),
            totalFinishDays,
            remindInDays,
        });
    }

    if (candidates.length === 0) {
        return null;
    }

    candidates.sort((a, b) => a.remindInDays - b.remindInDays);
    const earliest = candidates[0];
    const earliestGroup = candidates.filter((c) => c.remindInDays === earliest.remindInDays);
    const products = Array.from(new Set(earliestGroup.map((c) => c.label)));

    const scheduledAt = new Date(deliveredAt.getTime() + earliest.remindInDays * DAY_MS);
    const deliveredDateLabel = deliveredAt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });

    const note = `Refill / reorder reminder: ${products.join(', ')} estimated to finish (~${earliest.totalFinishDays}d from ${deliveredDateLabel} delivery). Call customer to offer a reorder.`;

    return {
        scheduledAt,
        finishDays: earliest.totalFinishDays,
        remindInDays: earliest.remindInDays,
        products,
        note,
    };
}
