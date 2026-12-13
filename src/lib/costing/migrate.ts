/**
 * Migration helper for ValleyCentia Costing Data
 * Idempotently migrates old single returnCost values to the multi-dispatch point structure.
 */

export interface LegacyCostDefaultsDoc {
    returnCost?: number;
    dispatchPoints?: Array<{
        id: string;
        name: string;
        dispatches: number;
        returnCost: number;
    }>;
    [key: string]: any;
}

export interface LegacyProductCostDoc {
    returnCost?: number;
    returnCostOverride?: number | null;
    [key: string]: any;
}

export interface MigrationPlan {
    needsDefaultsMigration: boolean;
    migratedDispatchPoints?: Array<{
        id: string;
        name: string;
        dispatches: number;
        returnCost: number;
    }>;
    needsProductCostMigration: boolean;
    migratedReturnCostOverride?: number | null;
}

/**
 * Pure function to inspect and compute the migration plan for CostDefaults
 */
export function planCostDefaultsMigration(defaultsDoc: LegacyCostDefaultsDoc | null | undefined): {
    needed: boolean;
    updatedPoints?: Array<{ id: string; name: string; dispatches: number; returnCost: number }>;
} {
    if (!defaultsDoc) {
        return { needed: false };
    }

    // If dispatchPoints already has items, no migration needed
    if (Array.isArray(defaultsDoc.dispatchPoints) && defaultsDoc.dispatchPoints.length > 0) {
        return { needed: false };
    }

    // If an old returnCost exists, migrate to a single "Main" dispatch point with 1 dispatch
    const oldCost = typeof defaultsDoc.returnCost === 'number' && !isNaN(defaultsDoc.returnCost)
        ? defaultsDoc.returnCost
        : 30; // standard fallback

    return {
        needed: true,
        updatedPoints: [
            {
                id: 'dp-main',
                name: 'Main',
                dispatches: 1,
                returnCost: oldCost,
            },
        ],
    };
}

/**
 * Pure function to inspect and compute the migration plan for ProductCost
 */
export function planProductCostMigration(prodCostDoc: LegacyProductCostDoc | null | undefined): {
    needed: boolean;
    newOverride?: number | null;
} {
    if (!prodCostDoc) {
        return { needed: false };
    }

    // If returnCostOverride is already populated, never overwrite it with legacy returnCost
    if (typeof prodCostDoc.returnCostOverride === 'number' && Number.isFinite(prodCostDoc.returnCostOverride)) {
        return { needed: false };
    }

    // If old returnCost exists and returnCostOverride is not yet set
    if (typeof prodCostDoc.returnCost === 'number' && Number.isFinite(prodCostDoc.returnCost)) {
        return {
            needed: true,
            newOverride: prodCostDoc.returnCost,
        };
    }

    return { needed: false };
}
