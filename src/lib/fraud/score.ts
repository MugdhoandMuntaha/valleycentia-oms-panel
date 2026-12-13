import type { IRiskFactor, IRiskStats } from '../models/CustomerRisk';
import { isValidBdPhone, normalizeBdPhone } from './phone';

export const HIGH_RISK_THRESHOLD = 61;
export const MEDIUM_RISK_THRESHOLD = 21;

export const AUTO_HOLD_HIGH_RISK = (process.env.AUTO_HOLD_HIGH_RISK || 'false').toLowerCase() === 'true';
export const REQUIRE_STAFF_NOTE_FOR_HIGH_RISK = (process.env.REQUIRE_STAFF_NOTE_FOR_HIGH_RISK || 'false').toLowerCase() === 'true';

export interface FraudCalculationInput {
    phone: string;
    stats: IRiskStats;
    courierDeliveryRatePercent?: number | null;
}

export interface FraudCalculationResult {
    score: number;
    band: 'low' | 'medium' | 'high';
    factors: IRiskFactor[];
}

/**
 * ============================================================================
 * FRAUD RISK SCORE WEIGHTING TABLE (0 to 100 Scale)
 * ============================================================================
 *
 * | Factor Code            | Condition                                      | Points |
 * | :---                   | :---                                            | :---:  |
 * | `PHONE_INVALID`        | Does not match Bangladesh operator prefix       | +45    |
 * | `PHONE_REPETITIVE`     | Repeated identical trailing digits (e.g. 01700) | +40    |
 * | `HIGH_RETURN_COUNT`    | Return or Return Missing orders in history      | +25/ea |
 * | `HIGH_CANCELLATION`    | >= 2 orders and cancellation rate >= 50%        | +30    |
 * | `ZERO_DELIVERIES`      | >= 2 orders with 0 delivered shipments         | +35    |
 * | `ADDRESS_HOPPING`      | Same phone used with >= 3 distinct addresses    | +20    |
 * | `ORDER_VELOCITY_24H`   | >= 3 orders placed in the trailing 24 hours     | +25    |
 * | `HIGH_COD_EXPOSURE`    | Total COD value > ৳10,000 without prior success | +20    |
 * | `COURIER_HISTORY_FLAG` | External courier signal reports > 40% returns   | +25    |
 * | `LOYAL_CUSTOMER_BONUS` | >= 3 successful deliveries and 0 cancellations  | -20    |
 *
 * Risk Bands:
 *   - Low Risk:    0 to 20  (Green)
 *   - Medium Risk: 21 to 60 (Amber)
 *   - High Risk:   61 to 100 (Red - Auto-hold candidate)
 * ============================================================================
 */
export function computeFraudScore(input: FraudCalculationInput): FraudCalculationResult {
    const factors: IRiskFactor[] = [];
    let score = 0;

    const normPhone = normalizeBdPhone(input.phone);

    // 1. Phone number structure check
    if (!isValidBdPhone(normPhone)) {
        factors.push({
            factor: 'PHONE_INVALID',
            points: 45,
            description: 'Phone number does not match standard 11-digit Bangladeshi mobile prefixes (013-019).',
        });
        score += 45;
    } else {
        // Check repetitive/fake sequences like 01700000000 or 01712345678
        const body = normPhone.slice(2);
        if (/^(\d)\1{8}$/.test(body) || body === '123456789' || body === '000000000') {
            factors.push({
                factor: 'PHONE_REPETITIVE',
                points: 40,
                description: 'Phone number uses suspicious repetitive or sequential digits.',
            });
            score += 40;
        }
    }

    const { stats } = input;

    // 2. Returns and missing parcel history
    const totalReturns = (stats.returnedCount || 0) + (stats.returnMissingCount || 0);
    if (totalReturns > 0) {
        const returnPoints = Math.min(75, totalReturns * 25);
        factors.push({
            factor: 'HIGH_RETURN_COUNT',
            points: returnPoints,
            description: `Customer has ${totalReturns} returned or return-missing parcel(s) in store history.`,
        });
        score += returnPoints;
    }

    // 3. Cancellation rates
    if (stats.totalOrders >= 2) {
        const cancelRate = (stats.cancelledCount / stats.totalOrders) * 100;
        if (cancelRate >= 50) {
            factors.push({
                factor: 'HIGH_CANCELLATION',
                points: 30,
                description: `Customer has cancelled ${stats.cancelledCount} of ${stats.totalOrders} total orders (${Math.round(cancelRate)}%).`,
            });
            score += 30;
        }

        if (stats.deliveredCount === 0 && stats.cancelledCount >= 2) {
            factors.push({
                factor: 'ZERO_DELIVERIES',
                points: 35,
                description: 'Customer has never received a successful delivery, but has 2+ cancelled orders.',
            });
            score += 35;
        }
    }

    // 4. Address hopping
    if (stats.distinctAddressesCount >= 3) {
        factors.push({
            factor: 'ADDRESS_HOPPING',
            points: 20,
            description: `Customer has ordered across ${stats.distinctAddressesCount} distinct shipping destinations with this phone.`,
        });
        score += 20;
    }

    // 5. Order velocity in 24 hours
    if (stats.recentOrders24hCount >= 3) {
        factors.push({
            factor: 'ORDER_VELOCITY_24H',
            points: 25,
            description: `Rapid ordering pattern: placed ${stats.recentOrders24hCount} orders within the last 24 hours.`,
        });
        score += 25;
    }

    // 6. High COD exposure with no delivery track record
    if (stats.maxCodValue > 10000 && stats.deliveredCount === 0) {
        factors.push({
            factor: 'HIGH_COD_EXPOSURE',
            points: 20,
            description: `High-value Cash-on-Delivery (৳${stats.maxCodValue.toLocaleString()}) without prior completed delivery.`,
        });
        score += 20;
    }

    // 7. Secondary Courier Signal (if verified)
    if (typeof input.courierDeliveryRatePercent === 'number' && input.courierDeliveryRatePercent > 40) {
        factors.push({
            factor: 'COURIER_HISTORY_FLAG',
            points: 25,
            description: `Courier ecosystem report indicates ${input.courierDeliveryRatePercent}% parcel return/cancellation history.`,
        });
        score += 25;
    }

    // 8. Positive Customer Trust Bonus
    if (stats.deliveredCount >= 3 && totalReturns === 0 && stats.cancelledCount === 0) {
        factors.push({
            factor: 'LOYAL_CUSTOMER_BONUS',
            points: -20,
            description: `Verified repeat customer with ${stats.deliveredCount} successful deliveries and clean delivery record.`,
        });
        score -= 20;
    }

    // Clamp score to [0, 100]
    const finalScore = Math.max(0, Math.min(100, score));

    let band: 'low' | 'medium' | 'high' = 'low';
    if (finalScore >= HIGH_RISK_THRESHOLD) {
        band = 'high';
    } else if (finalScore >= MEDIUM_RISK_THRESHOLD) {
        band = 'medium';
    }

    return {
        score: finalScore,
        band,
        factors,
    };
}
