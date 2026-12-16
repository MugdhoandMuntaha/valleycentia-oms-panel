'use client';

import React, { useMemo, useState } from 'react';
import {
    AlertTriangle,
    Check,
    Copy,
    FileText,
    Package,
    Percent,
    RotateCcw,
    ShoppingBag,
    Sliders,
    Tag,
    TrendingDown,
    TrendingUp,
    Truck,
} from 'lucide-react';
import { NumericInput } from '@/components/admin/NumericInput';
import {
    calculateOrderProfit,
    formatProfitSummaryText,
} from '@/lib/costing/profitCalculator';
import type {
    MarketingCostBasis,
    OrderProfitInputs,
    ProfitCategoryOption,
    ProfitProductOption,
} from '@/lib/costing/profitCalculator.types';
import type { CostDefaultsData } from '@/lib/db/omsQueries';

interface ProfitCalculatorPanelProps {
    products: ProfitProductOption[];
    categories: ProfitCategoryOption[];
    defaults: CostDefaultsData;
    onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
}

const MANUAL_PRODUCT_KEY = '__manual__';
const MANUAL_CATEGORY_KEY = '__manual__';

const cardStyle: React.CSSProperties = {
    background: 'var(--color-bg-secondary)',
    border: '1px solid var(--color-border)',
    borderRadius: 12,
    padding: 18,
};

const subPanelStyle: React.CSSProperties = {
    padding: 14,
    borderRadius: 10,
    background: 'var(--color-bg-tertiary)',
    border: '1px solid var(--color-border)',
};

const fieldLabelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: 11,
    fontWeight: 700,
    color: 'var(--color-text-secondary)',
    textTransform: 'uppercase',
    letterSpacing: '0.4px',
    marginBottom: 5,
};

const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '9px 11px',
    background: 'var(--color-bg-secondary)',
    border: '1px solid var(--color-border)',
    borderRadius: 8,
    color: 'var(--color-text-primary)',
    fontSize: 14,
    fontWeight: 600,
};

function computeDefaultReturnLoss(defaults: CostDefaultsData): number {
    const pts = defaults.dispatchPoints || [];
    const totalDispatches = pts.reduce((acc, p) => acc + (Number(p.dispatches) || 0), 0);
    if (totalDispatches > 0) {
        const weighted = pts.reduce(
            (acc, p) => acc + (Number(p.dispatches) || 0) * (Number(p.returnCost) || 0),
            0
        );
        return Math.round((weighted / totalDispatches) * 100) / 100;
    }
    return Number(defaults.courierCost) || 110;
}

export function ProfitCalculatorPanel({
    products,
    categories,
    defaults,
    onNotify,
}: ProfitCalculatorPanelProps) {
    const defaultReturnLoss = useMemo(() => computeDefaultReturnLoss(defaults), [defaults]);
    const defaultFixedCost = useMemo(
        () =>
            (Number(defaults.packagingCost) || 0) +
            (Number(defaults.extraExpense) || 0) +
            (Number(defaults.technicalCost) || 0),
        [defaults.extraExpense, defaults.packagingCost, defaults.technicalCost]
    );

    // Build merged category dropdown list (Catalog Categories + any product category names)
    const categoryOptions = useMemo(() => {
        const map = new Map<string, ProfitCategoryOption>();
        for (const cat of categories) {
            const cleanName = (cat.name || '').trim();
            if (cleanName) {
                map.set(cleanName.toLowerCase(), { id: cat.id, name: cleanName });
            }
        }
        for (const prod of products) {
            const cleanName = (prod.categoryName || '').trim();
            if (cleanName && !map.has(cleanName.toLowerCase())) {
                map.set(cleanName.toLowerCase(), {
                    id: prod.categoryId || cleanName,
                    name: cleanName,
                });
            }
        }
        return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
    }, [categories, products]);

    // Product & Category selection states (supports existing dropdown + manual input)
    const [selectedProductKey, setSelectedProductKey] = useState<string>('');
    const [manualProductName, setManualProductName] = useState<string>('');
    const [selectedCategoryKey, setSelectedCategoryKey] = useState<string>('');
    const [manualCategoryName, setManualCategoryName] = useState<string>('');

    // Cost and Pricing
    const [costPricePerUnit, setCostPricePerUnit] = useState<number>(500);
    const [sellingPricePerUnit, setSellingPricePerUnit] = useState<number>(1000);
    const [marketingCost, setMarketingCost] = useState<number>(Number(defaults.adCost) || 100);
    const [marketingCostBasis, setMarketingCostBasis] = useState<MarketingCostBasis>('per_unit');
    const [fixedCostPerUnit, setFixedCostPerUnit] = useState<number>(defaultFixedCost || 30);

    // Order and Return
    const [quantityMode, setQuantityMode] = useState<'target_units' | 'total_orders'>('target_units');
    const [targetUnits, setTargetUnits] = useState<number>(100);
    const [totalOrdersInput, setTotalOrdersInput] = useState<number>(100);
    const [callCancelPercent, setCallCancelPercent] = useState<number>(20);
    const [returnPercent, setReturnPercent] = useState<number>(10);
    const [netDeliveryIncomePerUnit, setNetDeliveryIncomePerUnit] = useState<number>(40);
    const [returnLossPerOrder, setReturnLossPerOrder] = useState<number>(defaultReturnLoss || 110);

    // Optional Note & UI feedback
    const [note, setNote] = useState<string>('');
    const [copiedSummary, setCopiedSummary] = useState<boolean>(false);

    const resolvedProductName = useMemo(() => {
        if (selectedProductKey === MANUAL_PRODUCT_KEY) return manualProductName;
        const found = products.find((p) => (p.optionKey || p.productId) === selectedProductKey || p.productId === selectedProductKey);
        if (!found) return '';
        return found.sizeLabel ? `${found.productName} (${found.sizeLabel})` : found.productName;
    }, [manualProductName, products, selectedProductKey]);

    const resolvedCategoryName = useMemo(() => {
        if (selectedCategoryKey === MANUAL_CATEGORY_KEY) return manualCategoryName;
        const found = categoryOptions.find((c) => c.id === selectedCategoryKey || c.name === selectedCategoryKey);
        return found ? found.name : '';
    }, [categoryOptions, manualCategoryName, selectedCategoryKey]);

    const calculationInputs = useMemo<OrderProfitInputs>(
        () => ({
            productName: resolvedProductName,
            categoryName: resolvedCategoryName,
            costPricePerUnit,
            sellingPricePerUnit,
            marketingCost,
            fixedCostPerUnit,
            quantityMode,
            targetUnits,
            totalOrdersInput,
            callCancelPercent,
            returnPercent,
            netDeliveryIncomePerUnit,
            returnLossPerOrder,
            note,
        }),
        [
            callCancelPercent,
            costPricePerUnit,
            fixedCostPerUnit,
            marketingCost,
            netDeliveryIncomePerUnit,
            note,
            quantityMode,
            resolvedCategoryName,
            resolvedProductName,
            returnLossPerOrder,
            returnPercent,
            sellingPricePerUnit,
            targetUnits,
            totalOrdersInput,
        ]
    );

    const result = useMemo(
        () =>
            calculateOrderProfit(calculationInputs, {
                marketingCostBasis,
                fixedCostBasis: 'all_dispatched',
            }),
        [calculationInputs, marketingCostBasis]
    );

    const handleProductSelect = (key: string) => {
        setSelectedProductKey(key);
        if (!key || key === MANUAL_PRODUCT_KEY) {
            return;
        }
        const prod = products.find((p) => (p.optionKey || p.productId) === key || p.productId === key);
        if (!prod) return;

        setCostPricePerUnit(prod.purchasePrice ?? 0);
        setSellingPricePerUnit(prod.sellingPrice || 0);
        setMarketingCost(prod.adCost ?? (Number(defaults.adCost) || 0));
        setFixedCostPerUnit(
            (Number(prod.packagingCost) || 0) +
                (Number(prod.extraExpense) || 0) +
                (Number(prod.technicalCost) || 0)
        );
        if (prod.returnCostOverride !== null && prod.returnCostOverride !== undefined) {
            setReturnLossPerOrder(prod.returnCostOverride);
        } else {
            setReturnLossPerOrder(defaultReturnLoss);
        }

        if (prod.categoryName) {
            const matchedCat = categoryOptions.find(
                (c) =>
                    (prod.categoryId && c.id === prod.categoryId) ||
                    c.name.toLowerCase() === prod.categoryName?.trim().toLowerCase()
            );
            if (matchedCat) {
                setSelectedCategoryKey(matchedCat.id);
                setManualCategoryName('');
            } else {
                setSelectedCategoryKey(MANUAL_CATEGORY_KEY);
                setManualCategoryName(prod.categoryName);
            }
        }

        onNotify?.('info', `Loaded "${prod.productName}" pricing and category defaults.`);
    };

    const handleReset = () => {
        setSelectedProductKey('');
        setManualProductName('');
        setSelectedCategoryKey('');
        setManualCategoryName('');
        setCostPricePerUnit(500);
        setSellingPricePerUnit(1000);
        setMarketingCost(Number(defaults.adCost) || 100);
        setMarketingCostBasis('per_unit');
        setFixedCostPerUnit(defaultFixedCost || 30);
        setQuantityMode('target_units');
        setTargetUnits(100);
        setTotalOrdersInput(100);
        setCallCancelPercent(20);
        setReturnPercent(10);
        setNetDeliveryIncomePerUnit(40);
        setReturnLossPerOrder(defaultReturnLoss || 110);
        setNote('');
        onNotify?.('info', 'Profit Calculator reset to default values.');
    };

    const handleCopySummary = async () => {
        try {
            const text = formatProfitSummaryText(calculationInputs, result);
            await navigator.clipboard.writeText(text);
            setCopiedSummary(true);
            onNotify?.('success', 'Order profit summary copied to clipboard.');
            setTimeout(() => setCopiedSummary(false), 2200);
        } catch {
            onNotify?.('error', 'Failed to copy summary to clipboard.');
        }
    };

    const heroTheme =
        result.profitabilityStatus === 'profitable'
            ? {
                border: 'rgba(34, 197, 94, 0.35)',
                badgeBg: 'var(--color-success-bg)',
                badgeColor: 'var(--color-success-text)',
                valueColor: '#22c55e',
                label: 'Profitable Scenario',
            }
            : result.profitabilityStatus === 'loss'
                ? {
                    border: 'rgba(239, 68, 68, 0.35)',
                    badgeBg: 'var(--color-danger-bg)',
                    badgeColor: 'var(--color-danger-text)',
                    valueColor: '#ef4444',
                    label: 'Loss Warning',
                }
                : {
                    border: 'var(--color-border)',
                    badgeBg: 'var(--color-bg-tertiary)',
                    badgeColor: 'var(--color-text-secondary)',
                    valueColor: 'var(--color-text-primary)',
                    label: result.profitabilityStatus === 'breakeven' ? 'Break-Even' : 'Enter Target Units',
                };

    return (
        <div className="cost-calc-grid">
            {/* LEFT COLUMN: STRUCTURED INPUT FORM */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* 1 & 2: Product Name & Category Selection (Dropdown + Manual) */}
                <div style={cardStyle}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <ShoppingBag size={16} style={{ color: 'var(--color-accent)' }} />
                            <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--color-text-primary)', margin: 0 }}>
                                Product &amp; Category
                            </h2>
                        </div>
                        <button
                            type="button"
                            onClick={handleReset}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                padding: '5px 10px',
                                borderRadius: 6,
                                fontSize: 12,
                                fontWeight: 600,
                                border: '1px solid var(--color-border)',
                                background: 'var(--color-bg-tertiary)',
                                color: 'var(--color-text-secondary)',
                                cursor: 'pointer',
                            }}
                        >
                            <RotateCcw size={12} />
                            <span>Reset</span>
                        </button>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                        {/* Product Name Dropdown + Manual */}
                        <div>
                            <label style={fieldLabelStyle}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                    <Package size={12} /> Product Name
                                </span>
                            </label>
                            <select
                                aria-label="Product Name"
                                value={selectedProductKey}
                                onChange={(e) => handleProductSelect(e.target.value)}
                                style={inputStyle}
                            >
                                <option value="">Select existing product...</option>
                                {products.map((p) => {
                                    const optKey = p.optionKey || p.productId;
                                    return (
                                        <option key={optKey} value={optKey}>
                                            {p.productName}{p.sizeLabel ? ` [${p.sizeLabel}]` : ''} {p.sku ? `(${p.sku})` : ''} — Sell: ৳{p.sellingPrice}{p.purchasePrice !== null ? ` | Cost: ৳${p.purchasePrice}` : ''}
                                        </option>
                                    );
                                })}
                                <option value={MANUAL_PRODUCT_KEY}>+ Add New Product (Write Manually)</option>
                            </select>

                            {selectedProductKey === MANUAL_PRODUCT_KEY && (
                                <input
                                    type="text"
                                    value={manualProductName}
                                    onChange={(e) => setManualProductName(e.target.value)}
                                    placeholder="Enter new product name manually..."
                                    aria-label="Manual Product Name"
                                    style={{ ...inputStyle, marginTop: 8 }}
                                />
                            )}
                        </div>

                        {/* Product Category Dropdown + Manual */}
                        <div>
                            <label style={fieldLabelStyle}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                    <Tag size={12} /> Product Category
                                </span>
                            </label>
                            <select
                                aria-label="Product Category"
                                value={selectedCategoryKey}
                                onChange={(e) => setSelectedCategoryKey(e.target.value)}
                                style={inputStyle}
                            >
                                <option value="">Select existing category...</option>
                                {categoryOptions.map((c) => (
                                    <option key={c.id} value={c.id}>
                                        {c.name}
                                    </option>
                                ))}
                                <option value={MANUAL_CATEGORY_KEY}>+ Add New Category (Write Manually)</option>
                            </select>

                            {selectedCategoryKey === MANUAL_CATEGORY_KEY && (
                                <input
                                    type="text"
                                    value={manualCategoryName}
                                    onChange={(e) => setManualCategoryName(e.target.value)}
                                    placeholder="Enter category name manually..."
                                    aria-label="Manual Product Category"
                                    style={{ ...inputStyle, marginTop: 8 }}
                                />
                            )}
                        </div>
                    </div>
                </div>

                {/* 3: Cost and Pricing */}
                <div style={cardStyle}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <Sliders size={16} style={{ color: 'var(--color-accent)' }} />
                            <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--color-text-primary)', margin: 0 }}>
                                Cost and Pricing
                            </h2>
                        </div>

                        {/* Marketing Cost Basis Policy Toggle (OCP) */}
                        <div style={{
                            display: 'inline-flex',
                            background: 'var(--color-bg-tertiary)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 8,
                            padding: 2,
                            gap: 2,
                        }}>
                            {([
                                { key: 'per_unit', label: 'Mktg / Unit' },
                                { key: 'per_order', label: 'Mktg / Order' },
                                { key: 'total', label: 'Total Spend' },
                            ] as const).map((mode) => (
                                <button
                                    key={mode.key}
                                    type="button"
                                    onClick={() => setMarketingCostBasis(mode.key)}
                                    style={{
                                        padding: '4px 9px',
                                        borderRadius: 6,
                                        fontSize: 11,
                                        fontWeight: 700,
                                        border: 'none',
                                        cursor: 'pointer',
                                        background: marketingCostBasis === mode.key ? 'var(--color-accent)' : 'transparent',
                                        color: marketingCostBasis === mode.key ? 'var(--color-accent-contrast)' : 'var(--color-text-secondary)',
                                    }}
                                >
                                    {mode.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>Cost Price / Unit (৳)</label>
                            <NumericInput
                                value={costPricePerUnit}
                                onValueChange={setCostPricePerUnit}
                                ariaLabel="Cost Price per unit"
                                style={inputStyle}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                Purchase / product COGS per delivered unit
                            </div>
                        </div>

                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>Selling Price / Unit (৳)</label>
                            <NumericInput
                                value={sellingPricePerUnit}
                                onValueChange={setSellingPricePerUnit}
                                ariaLabel="Selling Price per unit"
                                style={inputStyle}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                Customer selling price per unit (excluding COD delivery fee)
                            </div>
                        </div>

                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>
                                {marketingCostBasis === 'per_unit'
                                    ? 'Marketing Cost / Unit (৳)'
                                    : marketingCostBasis === 'per_order'
                                        ? 'Marketing Cost / Order (৳)'
                                        : 'Marketing Cost Total (৳)'}
                            </label>
                            <NumericInput
                                value={marketingCost}
                                onValueChange={setMarketingCost}
                                ariaLabel="Marketing Cost"
                                style={inputStyle}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                Ad spend &amp; other marketing cost ({marketingCostBasis === 'per_unit' ? 'per delivered unit' : marketingCostBasis === 'per_order' ? 'per incoming order' : 'for entire batch'})
                            </div>
                        </div>

                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>Fixed Cost / Unit (৳)</label>
                            <NumericInput
                                value={fixedCostPerUnit}
                                onValueChange={setFixedCostPerUnit}
                                ariaLabel="Fixed Cost per unit"
                                style={inputStyle}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                Official packaging &amp; handling cost (applies to all dispatched orders)
                            </div>
                        </div>
                    </div>
                </div>

                {/* 4: Order and Return */}
                <div style={cardStyle}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <Truck size={16} style={{ color: 'var(--color-accent)' }} />
                            <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--color-text-primary)', margin: 0 }}>
                                Order and Return
                            </h2>
                        </div>

                        {quantityMode === 'total_orders' && (
                            <button
                                type="button"
                                onClick={() => setQuantityMode('target_units')}
                                style={{
                                    padding: '4px 10px',
                                    borderRadius: 6,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    border: '1px solid var(--color-border)',
                                    background: 'var(--color-bg-tertiary)',
                                    color: 'var(--color-accent)',
                                    cursor: 'pointer',
                                }}
                            >
                                Switch Back to Target Units Mode
                            </button>
                        )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>Target Units</label>
                            <NumericInput
                                value={quantityMode === 'target_units' ? targetUnits : result.funnel.deliveredUnits}
                                integer
                                onValueChange={(next) => {
                                    setQuantityMode('target_units');
                                    setTargetUnits(next);
                                }}
                                ariaLabel="Target Units"
                                style={{
                                    ...inputStyle,
                                    borderColor: quantityMode === 'target_units' ? 'var(--color-accent)' : 'var(--color-border)',
                                }}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                Units expected to be successfully delivered &amp; sold
                            </div>
                        </div>

                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>Quantities / Total Orders</label>
                            <NumericInput
                                value={quantityMode === 'total_orders' ? totalOrdersInput : result.funnel.totalNeededOrders}
                                integer
                                onValueChange={(next) => {
                                    setQuantityMode('total_orders');
                                    setTotalOrdersInput(next);
                                }}
                                ariaLabel="Quantities or Total Orders"
                                style={{
                                    ...inputStyle,
                                    borderColor: quantityMode === 'total_orders' ? 'var(--color-accent)' : 'var(--color-border)',
                                }}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                {quantityMode === 'target_units'
                                    ? 'Auto-calculated incoming orders needed for target units'
                                    : 'Manual total orders override active'}
                            </div>
                        </div>

                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>Call Cancel (%)</label>
                            <NumericInput
                                value={callCancelPercent}
                                max={99.9}
                                onValueChange={setCallCancelPercent}
                                ariaLabel="Call cancel percentage"
                                style={inputStyle}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                Cancelled during confirmation call before courier dispatch
                            </div>
                        </div>

                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>Return (%)</label>
                            <NumericInput
                                value={returnPercent}
                                max={99.9}
                                onValueChange={setReturnPercent}
                                ariaLabel="Return percentage"
                                style={inputStyle}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                Dispatched orders returned without paying delivery charge
                            </div>
                        </div>

                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>Net Delivery Income / Delivered Unit (৳)</label>
                            <NumericInput
                                value={netDeliveryIncomePerUnit}
                                allowNegative
                                onValueChange={setNetDeliveryIncomePerUnit}
                                ariaLabel="Net Delivery Income per Delivered unit"
                                style={inputStyle}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                e.g., ৳150 charged − ৳110 courier fee = ৳40 profit per parcel
                            </div>
                        </div>

                        <div style={subPanelStyle}>
                            <label style={fieldLabelStyle}>Return Loss / Returned Order (৳)</label>
                            <NumericInput
                                value={returnLossPerOrder}
                                onValueChange={setReturnLossPerOrder}
                                ariaLabel="Return Loss per returned order"
                                style={inputStyle}
                            />
                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                Unpaid return charge loss absorbed per returned order
                            </div>
                        </div>
                    </div>
                </div>

                {/* 5: Note Optional */}
                <div style={cardStyle}>
                    <label style={{ ...fieldLabelStyle, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                        <FileText size={13} style={{ color: 'var(--color-accent)' }} />
                        <span>Note (Optional)</span>
                    </label>
                    <textarea
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        rows={3}
                        placeholder="Add campaign assumptions, ad platform notes, supplier details..."
                        style={{
                            ...inputStyle,
                            resize: 'vertical',
                            fontWeight: 500,
                            fontSize: 13,
                        }}
                    />
                </div>
            </div>

            {/* RIGHT COLUMN: LIVE EXPECTED OUTPUTS DASHBOARD */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {!result.isValid && result.validationErrors.length > 0 && (
                    <div style={{
                        padding: '12px 14px',
                        borderRadius: 10,
                        background: 'var(--color-danger-bg)',
                        border: '1px solid rgba(239, 68, 68, 0.35)',
                        color: 'var(--color-danger-text)',
                        fontSize: 12,
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                    }}>
                        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                        <div>
                            <strong style={{ display: 'block', marginBottom: 2 }}>Invalid Input</strong>
                            {result.validationErrors[0]}
                        </div>
                    </div>
                )}

                {/* 1. Headline Output: Net Profit */}
                <div style={{
                    ...cardStyle,
                    border: `1px solid ${heroTheme.border}`,
                }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8 }}>
                        <span style={{
                            fontSize: 11,
                            fontWeight: 800,
                            textTransform: 'uppercase',
                            padding: '3px 9px',
                            borderRadius: 9999,
                            background: heroTheme.badgeBg,
                            color: heroTheme.badgeColor,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                        }}>
                            {result.profitabilityStatus === 'loss' ? <TrendingDown size={12} /> : <TrendingUp size={12} />}
                            {heroTheme.label}
                        </span>

                        <button
                            type="button"
                            onClick={handleCopySummary}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                padding: '5px 10px',
                                borderRadius: 6,
                                fontSize: 11,
                                fontWeight: 700,
                                border: '1px solid var(--color-border)',
                                background: 'var(--color-bg-tertiary)',
                                color: 'var(--color-text-primary)',
                                cursor: 'pointer',
                            }}
                        >
                            {copiedSummary ? <Check size={12} style={{ color: '#22c55e' }} /> : <Copy size={12} />}
                            <span>{copiedSummary ? 'Copied' : 'Copy Summary'}</span>
                        </button>
                    </div>

                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>
                        Net Profit From Order Batch ({result.funnel.deliveredUnits} Delivered Units)
                    </div>
                    <div style={{
                        fontSize: 32,
                        fontWeight: 900,
                        color: heroTheme.valueColor,
                        marginTop: 4,
                        lineHeight: 1.1,
                    }}>
                        {result.netProfit < 0 ? '-' : ''}৳{Math.abs(result.netProfit).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </div>
                    <div style={{
                        marginTop: 10,
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 14,
                        fontSize: 12,
                        color: 'var(--color-text-secondary)',
                    }}>
                        <span>
                            Net / Delivered Unit:{' '}
                            <strong style={{ color: 'var(--color-text-primary)' }}>
                                {result.netProfitPerDeliveredUnit < 0 ? '-' : ''}৳{Math.abs(result.netProfitPerDeliveredUnit).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                            </strong>
                        </span>
                        <span>
                            Profit %:{' '}
                            <strong style={{ color: heroTheme.valueColor }}>
                                {result.profitMarginPercent.toFixed(2)}%
                            </strong>
                        </span>
                        <span>
                            ROI:{' '}
                            <strong style={{ color: 'var(--color-text-primary)' }}>
                                {result.roiPercent.toFixed(2)}%
                            </strong>
                        </span>
                    </div>
                </div>

                {/* 2, 3, 4, 5: Core Requested Outputs Grid */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
                    <div style={cardStyle}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>
                            Total Needed Orders
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-text-primary)', marginTop: 4 }}>
                            {result.funnel.totalNeededOrders.toLocaleString()}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 3 }}>
                            {result.funnel.endToEndSuccessRatePercent.toFixed(1)}% deliver rate ({result.funnel.dispatchedOrders} dispatched)
                        </div>
                    </div>

                    <div style={cardStyle}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>
                            Return Loss
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 800, color: '#ef4444', marginTop: 4 }}>
                            ৳{result.totalReturnLoss.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 3 }}>
                            {result.funnel.returnedOrders} returned × ৳{returnLossPerOrder.toLocaleString()}
                        </div>
                    </div>

                    <div style={cardStyle}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>
                            Delivery Charge Profit
                        </div>
                        <div style={{
                            fontSize: 22,
                            fontWeight: 800,
                            color: result.totalDeliveryChargeProfit >= 0 ? '#22c55e' : '#ef4444',
                            marginTop: 4,
                        }}>
                            {result.totalDeliveryChargeProfit < 0 ? '-' : ''}৳{Math.abs(result.totalDeliveryChargeProfit).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 3 }}>
                            {result.funnel.deliveredUnits} delivered × ৳{netDeliveryIncomePerUnit}
                        </div>
                    </div>

                    <div style={cardStyle}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 4 }}>
                            <Percent size={11} /> Profit Percentage
                        </div>
                        <div style={{
                            fontSize: 22,
                            fontWeight: 800,
                            color: heroTheme.valueColor,
                            marginTop: 4,
                        }}>
                            {result.profitMarginPercent.toFixed(2)}%
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 3 }}>
                            ROI: {result.roiPercent.toFixed(2)}% on ৳{result.totalCost.toLocaleString()} cost
                        </div>
                    </div>
                </div>

                {/* Order & Return Funnel Breakdown */}
                <div style={cardStyle}>
                    <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--color-text-primary)', marginBottom: 10 }}>
                        Order &amp; Return Funnel
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 6, textAlign: 'center' }}>
                        {[
                            { label: 'Needed', value: result.funnel.totalNeededOrders, color: 'var(--color-text-primary)', sub: '100%' },
                            { label: 'Call Cancel', value: result.funnel.callCancelledOrders, color: '#f97316', sub: `-${callCancelPercent}%` },
                            { label: 'Dispatched', value: result.funnel.dispatchedOrders, color: '#3b82f6', sub: `${result.funnel.confirmationRatePercent}%` },
                            { label: 'Returned', value: result.funnel.returnedOrders, color: '#ef4444', sub: `-${returnPercent}%` },
                            { label: 'Delivered', value: result.funnel.deliveredUnits, color: '#22c55e', sub: 'Target' },
                        ].map((stage) => (
                            <div
                                key={stage.label}
                                style={{
                                    padding: '8px 4px',
                                    borderRadius: 8,
                                    background: 'var(--color-bg-tertiary)',
                                    border: '1px solid var(--color-border)',
                                }}
                            >
                                <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>
                                    {stage.label}
                                </div>
                                <div style={{ fontSize: 16, fontWeight: 800, color: stage.color, marginTop: 2 }}>
                                    {stage.value}
                                </div>
                                <div style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>
                                    {stage.sub}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Complete Financial P&L Statement */}
                <div style={cardStyle}>
                    <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--color-text-primary)', marginBottom: 10 }}>
                        Complete Profit &amp; Loss Breakdown
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-secondary)' }}>
                            <span>Total Revenue ({result.funnel.deliveredUnits} × ৳{sellingPricePerUnit.toLocaleString()})</span>
                            <strong style={{ color: 'var(--color-text-primary)' }}>৳{result.totalRevenue.toLocaleString()}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-secondary)' }}>
                            <span>Product COGS ({result.funnel.deliveredUnits} × ৳{costPricePerUnit.toLocaleString()})</span>
                            <span>−৳{result.totalProductCost.toLocaleString()}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 6, borderTop: '1px dashed var(--color-border)', color: 'var(--color-text-primary)' }}>
                            <span style={{ fontWeight: 700 }}>Gross Product Profit</span>
                            <strong>৳{result.grossProductProfit.toLocaleString()}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-secondary)' }}>
                            <span>+ Delivery Charge Profit ({result.funnel.deliveredUnits} × ৳{netDeliveryIncomePerUnit})</span>
                            <strong style={{ color: result.totalDeliveryChargeProfit >= 0 ? '#22c55e' : '#ef4444' }}>
                                {result.totalDeliveryChargeProfit >= 0 ? '+' : '-'}৳{Math.abs(result.totalDeliveryChargeProfit).toLocaleString()}
                            </strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-secondary)' }}>
                            <span>
                                − Marketing Cost ({result.policy.marketingCostBasis === 'per_unit'
                                    ? `${result.funnel.deliveredUnits} delivered × ৳${marketingCost}`
                                    : result.policy.marketingCostBasis === 'per_order'
                                        ? `${result.funnel.totalNeededOrders} orders × ৳${marketingCost}`
                                        : 'Total batch spend'})
                            </span>
                            <span>−৳{result.totalMarketingCost.toLocaleString()}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-secondary)' }}>
                            <span>− Fixed / Packaging Cost ({result.funnel.dispatchedOrders} dispatched × ৳{fixedCostPerUnit})</span>
                            <span>−৳{result.totalFixedCost.toLocaleString()}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#ef4444' }}>
                            <span>− Return Loss ({result.funnel.returnedOrders} returned × ৳{returnLossPerOrder})</span>
                            <span>−৳{result.totalReturnLoss.toLocaleString()}</span>
                        </div>
                        <div style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            paddingTop: 10,
                            borderTop: '2px solid var(--color-border)',
                            fontSize: 15,
                            fontWeight: 900,
                            color: heroTheme.valueColor,
                        }}>
                            <span>Net Profit</span>
                            <span>{result.netProfit < 0 ? '-' : ''}৳{Math.abs(result.netProfit).toLocaleString()}</span>
                        </div>
                    </div>
                </div>

                {/* Decision Insights */}
                <div style={{
                    ...cardStyle,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: 10,
                    fontSize: 12,
                }}>
                    <div>
                        <span style={{ color: 'var(--color-text-muted)', display: 'block', fontSize: 11 }}>Break-Even Selling Price</span>
                        <strong style={{ color: 'var(--color-text-primary)' }}>
                            {result.breakEvenSellingPrice !== null ? `৳${result.breakEvenSellingPrice.toLocaleString()}` : '—'}
                        </strong>
                    </div>
                    <div>
                        <span style={{ color: 'var(--color-text-muted)', display: 'block', fontSize: 11 }}>Max Affordable Return %</span>
                        <strong style={{ color: 'var(--color-text-primary)' }}>
                            {result.maxAffordableReturnPercent !== null ? `${result.maxAffordableReturnPercent.toFixed(1)}%` : '—'}
                        </strong>
                    </div>
                    <div>
                        <span style={{ color: 'var(--color-text-muted)', display: 'block', fontSize: 11 }}>Effective Mktg / Delivered Unit</span>
                        <strong style={{ color: 'var(--color-text-primary)' }}>
                            ৳{result.effectiveMarketingPerDeliveredUnit.toLocaleString()}
                        </strong>
                    </div>
                    <div>
                        <span style={{ color: 'var(--color-text-muted)', display: 'block', fontSize: 11 }}>Effective Fixed / Delivered Unit</span>
                        <strong style={{ color: 'var(--color-text-primary)' }}>
                            ৳{result.effectiveFixedCostPerDeliveredUnit.toLocaleString()}
                        </strong>
                    </div>
                </div>
            </div>
        </div>
    );
}
