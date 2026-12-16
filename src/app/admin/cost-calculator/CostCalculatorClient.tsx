'use client';

import React, { useState, useTransition, useMemo, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
    Calculator,
    RefreshCw,
    Search,
    ExternalLink,
    Clock,
    CheckCircle2,
    AlertTriangle,
    Package,
    Check,
    Copy,
    Building2,
    DollarSign,
    Percent,
    Plus,
    Trash2,
    Settings,
    ArrowUpRight,
    ArrowDownRight,
    Download,
    HelpCircle,
    Info,
    Sliders,
    X,
    TrendingUp,
    TrendingDown,
    Save,
    RotateCcw,
    Zap,
    Layers,
    Edit3,
    ChevronDown,
    ChevronUp,
} from 'lucide-react';
import {
    calculateCosting,
    perUnit,
    validateCalculatorInputs,
    formatMoney,
    formatPercent,
    CalculatorInputs,
    DispatchPointInput,
    CalculationResult,
    ProductCostRow,
} from '@/lib/costing/calc';
import {
    GetProductCostRowsResult,
    GetProductCostRowsParams,
    ProductSummaryItem,
    saveCostDefaults,
    saveProductCost,
    bulkApplyCostDefaults,
    CostDefaultsData,
} from '@/lib/db/omsQueries';
import { NumericInput } from '@/components/admin/NumericInput';
import { ProfitCalculatorPanel } from './ProfitCalculatorPanel';

interface CostCalculatorClientProps {
    initialData: GetProductCostRowsResult;
    initialParams: GetProductCostRowsParams;
}

let dpIdSequence = 0;
function nextDispatchPointId(): string {
    dpIdSequence += 1;
    return `dp-${Date.now()}-${dpIdSequence}`;
}

function parseClampedNumber(raw: string, max?: number): number {
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    if (max !== undefined && parsed > max) return max;
    return parsed;
}

function dispatchPointsMatchDefaults(
    current: DispatchPointInput[],
    defaults: DispatchPointInput[]
): boolean {
    if (current.length !== defaults.length) return false;
    return current.every((pt, idx) => {
        const def = defaults[idx];
        return (
            pt.name === def.name &&
            Number(pt.dispatches) === Number(def.dispatches) &&
            Number(pt.returnCost) === Number(def.returnCost)
        );
    });
}

export default function CostCalculatorClient({ initialData, initialParams }: CostCalculatorClientProps) {
    const router = useRouter();
    const [isPending, startTransition] = useTransition();

    // Defaults state
    const [systemDefaults, setSystemDefaults] = useState<CostDefaultsData>(initialData.defaults);

    // Toast notification (placed early cleanly with timer cleanup)
    const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
    const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const showToast = useCallback((type: 'success' | 'error' | 'info', text: string) => {
        if (toastTimerRef.current) {
            clearTimeout(toastTimerRef.current);
        }
        setToastMessage({ type, text });
        toastTimerRef.current = setTimeout(() => {
            setToastMessage(null);
            toastTimerRef.current = null;
        }, 4500);
    }, []);

    useEffect(() => {
        return () => {
            if (toastTimerRef.current) {
                clearTimeout(toastTimerRef.current);
            }
        };
    }, []);

    // All products list for the top dropdown quick-loader (derived without effect setState)
    const [localProductOverrides, setLocalProductOverrides] = useState<Record<string, Partial<ProductSummaryItem>>>({});

    const allProductsList = useMemo<ProductSummaryItem[]>(() => {
        const baseList: ProductSummaryItem[] =
            initialData.allProducts && initialData.allProducts.length > 0
                ? initialData.allProducts
                : initialData.rows.map((r) => ({
                    optionKey: r.rowKey || r.productId,
                    productId: r.productId,
                    sizeId: r.sizeId ?? null,
                    sizeLabel: r.sizeLabel ?? null,
                    productName: r.productName,
                    sku: r.sku,
                    sellingPrice: r.sellingPrice,
                    purchasePrice: r.purchasePrice,
                    packagingCost: r.packagingCost,
                    adCost: r.adCost ?? systemDefaults.adCost,
                    extraExpense: r.extraExpense,
                    technicalCost: r.technicalCost,
                    courierCost: r.courierCost,
                    vatPercent: r.vatPercent,
                    taxPercent: r.taxPercent,
                    sellingPriceIncludesVat: r.sellingPriceIncludesVat,
                    returnCostOverride: r.returnCostOverride,
                    hasReturnOverride: r.hasReturnOverride,
                }));

        return baseList.map((item) => {
            const key = item.optionKey || item.productId;
            const override = localProductOverrides[key] || localProductOverrides[item.productId];
            return override ? { ...item, ...override } : item;
        });
    }, [initialData.allProducts, initialData.rows, localProductOverrides]);

    const [selectedDropdownProductId, setSelectedDropdownProductId] = useState<string>('');

    // Simplified workspace tabs, progressive disclosure & view mode
    const [activeTab, setActiveTab] = useState<'calculator' | 'profit' | 'catalog'>(() =>
        (initialParams.search && initialParams.search.trim()) ||
        (initialParams.filter && initialParams.filter !== 'all') ||
        (initialParams.page && initialParams.page > 1)
            ? 'catalog'
            : 'calculator'
    );
    const [resultViewMode, setResultViewMode] = useState<'unit' | 'total'>('unit');
    const [showCostsSection, setShowCostsSection] = useState(false);
    const [showDispatchSection, setShowDispatchSection] = useState(false);
    const [showBreakdownSection, setShowBreakdownSection] = useState(false);
    const [showDetailedColumns, setShowDetailedColumns] = useState(false);

    // ──────────────────────────────────────────────────────────────────────────
    // PART 1: WHAT-IF CALCULATOR STATE (Live client calculation)
    // ──────────────────────────────────────────────────────────────────────────
    const [calcPurchasePrice, setCalcPurchasePrice] = useState<number>(500);
    const [calcSellingPrice, setCalcSellingPrice] = useState<number>(1050);
    const [calcPackagingCost, setCalcPackagingCost] = useState<number>(initialData.defaults.packagingCost ?? 20);
    const [calcAdCost, setCalcAdCost] = useState<number>(initialData.defaults.adCost ?? 0);
    const [calcExtraExpense, setCalcExtraExpense] = useState<number>(initialData.defaults.extraExpense ?? 10);
    const [calcTechnicalCost, setCalcTechnicalCost] = useState<number>(initialData.defaults.technicalCost ?? 5);
    const [calcCourierCost, setCalcCourierCost] = useState<number>(initialData.defaults.courierCost ?? 80);
    const [calcVatPercent, setCalcVatPercent] = useState<number>(initialData.defaults.vatPercent ?? 5);
    const [calcTaxPercent, setCalcTaxPercent] = useState<number>(initialData.defaults.taxPercent ?? 10);
    const [calcPriceIncludesVat, setCalcPriceIncludesVat] = useState<boolean>(initialData.defaults.sellingPriceIncludesVat ?? true);

    const [calcDispatchPoints, setCalcDispatchPoints] = useState<DispatchPointInput[]>(() => {
        if (initialData.defaults.dispatchPoints && initialData.defaults.dispatchPoints.length > 0) {
            return initialData.defaults.dispatchPoints.map((p) => ({ ...p }));
        }
        return [
            { id: 'dp-1', name: 'Main Hub', dispatches: 60, returnCost: 30 },
            { id: 'dp-2', name: 'Secondary Hub', dispatches: 40, returnCost: 50 },
        ];
    });

    // Live calculation memo (0 network calls)
    const liveCalculation: CalculationResult = useMemo(() => {
        const inputs: CalculatorInputs = {
            purchasePrice: Number(calcPurchasePrice) || 0,
            sellingPrice: Number(calcSellingPrice) || 0,
            packagingCost: Number(calcPackagingCost) || 0,
            adCost: Number(calcAdCost) || 0,
            extraExpense: Number(calcExtraExpense) || 0,
            technicalCost: Number(calcTechnicalCost) || 0,
            courierCost: Number(calcCourierCost) || 0,
            vatPercent: Number(calcVatPercent) || 0,
            taxPercent: Number(calcTaxPercent) || 0,
            sellingPriceIncludesVat: Boolean(calcPriceIncludesVat),
            dispatchPoints: calcDispatchPoints,
        };
        return calculateCosting(inputs);
    }, [
        calcPurchasePrice,
        calcSellingPrice,
        calcPackagingCost,
        calcAdCost,
        calcExtraExpense,
        calcTechnicalCost,
        calcCourierCost,
        calcVatPercent,
        calcTaxPercent,
        calcPriceIncludesVat,
        calcDispatchPoints,
    ]);

    const liveUnitCalculation = useMemo(() => perUnit(liveCalculation), [liveCalculation]);

    // Dispatch point actions in what-if calculator
    const handleAddDispatchPoint = () => {
        if (calcDispatchPoints.length >= 10) return;
        const newId = nextDispatchPointId();
        setCalcDispatchPoints([
            ...calcDispatchPoints,
            { id: newId, name: `Dispatch Point ${calcDispatchPoints.length + 1}`, dispatches: 10, returnCost: 30 },
        ]);
    };

    const handleRemoveDispatchPoint = (id: string) => {
        if (calcDispatchPoints.length <= 1) return;
        setCalcDispatchPoints(calcDispatchPoints.filter((p) => p.id !== id));
    };

    const handleUpdateDispatchPoint = (id: string, field: 'name' | 'dispatches' | 'returnCost', value: any) => {
        setCalcDispatchPoints(
            calcDispatchPoints.map((p) => {
                if (p.id !== id) return p;
                if (field === 'dispatches') {
                    const parsed = parseInt(value, 10);
                    return { ...p, dispatches: isNaN(parsed) ? 0 : Math.max(0, parsed) };
                }
                if (field === 'returnCost') {
                    const parsed = parseFloat(value);
                    return { ...p, returnCost: isNaN(parsed) ? 0 : Math.max(0, parsed) };
                }
                return { ...p, [field]: value };
            })
        );
    };

    const handleResetCalculator = () => {
        setCalcPurchasePrice(500);
        setCalcSellingPrice(1050);
        setCalcPackagingCost(systemDefaults.packagingCost);
        setCalcAdCost(systemDefaults.adCost ?? 0);
        setCalcExtraExpense(systemDefaults.extraExpense);
        setCalcTechnicalCost(systemDefaults.technicalCost);
        setCalcCourierCost(systemDefaults.courierCost);
        setCalcVatPercent(systemDefaults.vatPercent);
        setCalcTaxPercent(systemDefaults.taxPercent);
        setCalcPriceIncludesVat(systemDefaults.sellingPriceIncludesVat);
        setCalcDispatchPoints(systemDefaults.dispatchPoints.map((p) => ({ ...p })));
        showToast('info', 'Calculator reset to default configuration.');
    };

    const handleLoadDefaultsIntoCalculator = () => {
        setCalcPackagingCost(systemDefaults.packagingCost);
        setCalcAdCost(systemDefaults.adCost ?? 0);
        setCalcExtraExpense(systemDefaults.extraExpense);
        setCalcTechnicalCost(systemDefaults.technicalCost);
        setCalcCourierCost(systemDefaults.courierCost);
        setCalcVatPercent(systemDefaults.vatPercent);
        setCalcTaxPercent(systemDefaults.taxPercent);
        setCalcPriceIncludesVat(systemDefaults.sellingPriceIncludesVat);
        setCalcDispatchPoints(systemDefaults.dispatchPoints.map((p) => ({ ...p })));
        showToast('success', 'Loaded current system defaults and dispatch mix.');
    };

    const loadProductById = (optionKeyOrId: string) => {
        setSelectedDropdownProductId(optionKeyOrId);
        if (!optionKeyOrId) return;
        const prod = allProductsList.find((p) => (p.optionKey || p.productId) === optionKeyOrId || p.productId === optionKeyOrId);
        if (!prod) return;

        const displayName = prod.sizeLabel ? `${prod.productName} [${prod.sizeLabel}]` : prod.productName;
        const hasPurchase = prod.purchasePrice !== null && prod.purchasePrice !== undefined;
        setCalcSellingPrice(prod.sellingPrice || 0);
        setCalcPurchasePrice(hasPurchase ? Number(prod.purchasePrice) : 0);
        setCalcPackagingCost(prod.packagingCost ?? systemDefaults.packagingCost);
        setCalcAdCost(prod.adCost ?? systemDefaults.adCost ?? 0);
        setCalcExtraExpense(prod.extraExpense ?? systemDefaults.extraExpense);
        setCalcTechnicalCost(prod.technicalCost ?? systemDefaults.technicalCost);
        setCalcCourierCost(prod.courierCost ?? systemDefaults.courierCost);
        setCalcVatPercent(prod.vatPercent ?? systemDefaults.vatPercent);
        setCalcTaxPercent(prod.taxPercent ?? systemDefaults.taxPercent);
        setCalcPriceIncludesVat(prod.sellingPriceIncludesVat ?? systemDefaults.sellingPriceIncludesVat);

        if (prod.hasReturnOverride && prod.returnCostOverride !== null) {
            setCalcDispatchPoints([
                { id: 'dp-override', name: 'Product Return Override', dispatches: 100, returnCost: prod.returnCostOverride },
            ]);
        } else {
            setCalcDispatchPoints(systemDefaults.dispatchPoints.map((p) => ({ ...p })));
        }

        if (!hasPurchase) {
            showToast('info', `Loaded "${displayName}" (purchase cost is not set yet — defaulted to ৳0).`);
        } else {
            showToast('success', `Loaded "${displayName}" into calculator.`);
        }
    };

    const [isSettingPrices, setIsSettingPrices] = useState(false);

    const handleCalculateAndSetPrices = async () => {
        if (!selectedDropdownProductId) {
            showToast('error', 'Please select a website product from the dropdown above or click "⚡ Calc" on a row first.');
            return;
        }

        const targetProduct = allProductsList.find(
            (p) => (p.optionKey || p.productId) === selectedDropdownProductId || p.productId === selectedDropdownProductId
        );
        if (!targetProduct) {
            showToast('error', 'Selected product was not found in catalog.');
            return;
        }

        if (!liveCalculation.isValid) {
            showToast('error', liveCalculation.validationErrors?.[0] || 'Invalid calculator inputs.');
            return;
        }

        if (calcSellingPrice <= 0) {
            showToast('error', 'Selling price must be greater than 0.');
            return;
        }

        if (calcPurchasePrice < 0 || !Number.isFinite(calcPurchasePrice)) {
            showToast('error', 'Purchase price must be a non-negative number.');
            return;
        }

        setIsSettingPrices(true);
        try {
            const pointsMatchSystemDefaults = dispatchPointsMatchDefaults(calcDispatchPoints, systemDefaults.dispatchPoints);
            const returnCostVal = pointsMatchSystemDefaults
                ? null
                : (liveCalculation.blendedReturnCostPerUnit !== null
                    ? Math.round(liveCalculation.blendedReturnCostPerUnit * 100) / 100
                    : null);

            const res = await saveProductCost(targetProduct.productId, {
                sizeId: targetProduct.sizeId ?? null,
                sellingPrice: calcSellingPrice,
                purchasePrice: calcPurchasePrice,
                packagingCost: calcPackagingCost,
                adCost: calcAdCost,
                extraExpense: calcExtraExpense,
                technicalCost: calcTechnicalCost,
                courierCost: calcCourierCost,
                vatPercent: calcVatPercent,
                taxPercent: calcTaxPercent,
                sellingPriceIncludesVat: calcPriceIncludesVat,
                returnCostOverride: returnCostVal,
            });

            if (res.success) {
                setLocalProductOverrides((prev) => ({
                    ...prev,
                    [selectedDropdownProductId]: {
                        sellingPrice: calcSellingPrice,
                        purchasePrice: calcPurchasePrice,
                        packagingCost: calcPackagingCost,
                        adCost: calcAdCost,
                        extraExpense: calcExtraExpense,
                        technicalCost: calcTechnicalCost,
                        courierCost: calcCourierCost,
                        vatPercent: calcVatPercent,
                        taxPercent: calcTaxPercent,
                        sellingPriceIncludesVat: calcPriceIncludesVat,
                        returnCostOverride: returnCostVal,
                        hasReturnOverride: returnCostVal !== null,
                    },
                }));

                const pu = perUnit(liveCalculation);
                const netProfitStr = pu.netProfit !== null ? formatMoney(pu.netProfit) : '-';
                const netMarginStr = pu.netMarginPercent !== null ? `${pu.netMarginPercent.toFixed(1)}%` : '-';

                showToast(
                    'success',
                    `Saved to "${targetProduct.productName}": Selling ৳${calcSellingPrice.toLocaleString()}, Cost ৳${calcPurchasePrice.toLocaleString()} (Net: ${netProfitStr}, ${netMarginStr} margin)`
                );
                startTransition(() => {
                    router.refresh();
                });
            } else {
                showToast('error', res.error || 'Failed to update product prices.');
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to save product prices.';
            showToast('error', msg);
        } finally {
            setIsSettingPrices(false);
        }
    };

    // ──────────────────────────────────────────────────────────────────────────
    // PART 2: PRODUCTS TABLE STATE (Search, Filter, Sort, Pagination)
    // ──────────────────────────────────────────────────────────────────────────
    const [searchQuery, setSearchQuery] = useState(initialParams.search || '');
    const [statusFilter, setStatusFilter] = useState<'all' | 'profitable' | 'loss' | 'cost_missing' | 'price_missing'>(
        initialParams.filter || 'all'
    );
    const [sortField, setSortField] = useState(initialParams.sort || 'name');
    const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(initialParams.order || 'asc');
    const [selectedIds, setSelectedIds] = useState<string[]>([]);

    // Modals & Drawers
    const [productDrawerOpen, setProductDrawerOpen] = useState(false);
    const [editingProduct, setEditingProduct] = useState<ProductCostRow | null>(null);
    const [isSavingProduct, setIsSavingProduct] = useState(false);
    const [editForm, setEditForm] = useState({
        sellingPrice: '',
        purchasePrice: '',
        packagingCost: '',
        adCost: '',
        extraExpense: '',
        technicalCost: '',
        courierCost: '',
        vatPercent: '',
        taxPercent: '',
        sellingPriceIncludesVatMode: 'default' as 'default' | 'included' | 'excluded',
        returnCostOverride: '',
    });

    const [defaultsDrawerOpen, setDefaultsDrawerOpen] = useState(false);
    const [defaultsForm, setDefaultsForm] = useState<CostDefaultsData>(systemDefaults);
    const [isSavingDefaults, setIsSavingDefaults] = useState(false);

    const [bulkApplyModalOpen, setBulkApplyModalOpen] = useState(false);
    const [isBulkApplying, setIsBulkApplying] = useState(false);
    const [bulkFields, setBulkFields] = useState<string[]>([
        'packagingCost',
        'adCost',
        'extraExpense',
        'technicalCost',
        'courierCost',
        'vatPercent',
        'taxPercent',
        'sellingPriceIncludesVat',
    ]);

    // Table navigation
    const updateTableQuery = (newFilter = statusFilter, newSearch = searchQuery, newSort = sortField, newOrder = sortOrder, newPage = 1) => {
        setActiveTab('catalog');
        startTransition(() => {
            const params = new URLSearchParams();
            if (newFilter && newFilter !== 'all') params.set('filter', newFilter);
            if (newSearch && newSearch.trim()) params.set('search', newSearch.trim());
            if (newSort) params.set('sort', newSort);
            if (newOrder) params.set('order', newOrder);
            if (newPage > 1) params.set('page', String(newPage));
            router.push(`/admin/cost-calculator?${params.toString()}`);
        });
    };

    const handleSortClick = (field: string) => {
        const nextOrder = sortField === field && sortOrder === 'asc' ? 'desc' : 'asc';
        setSortField(field);
        setSortOrder(nextOrder);
        updateTableQuery(statusFilter, searchQuery, field, nextOrder, 1);
    };

    const handleSearchSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        updateTableQuery(statusFilter, searchQuery, sortField, sortOrder, 1);
    };

    // Row Actions: Load into calculator
    const handleLoadProductIntoCalculator = (prod: ProductCostRow) => {
        const optionKey = prod.rowKey || prod.productId;
        const displayName = prod.sizeLabel ? `${prod.productName} [${prod.sizeLabel}]` : prod.productName;
        setSelectedDropdownProductId(optionKey);
        setCalcSellingPrice(prod.sellingPrice || 0);
        setCalcPurchasePrice(prod.purchasePrice !== null ? prod.purchasePrice : 0);
        setCalcPackagingCost(prod.packagingCost);
        setCalcAdCost(prod.adCost ?? systemDefaults.adCost ?? 0);
        setCalcExtraExpense(prod.extraExpense);
        setCalcTechnicalCost(prod.technicalCost);
        setCalcCourierCost(prod.courierCost);
        setCalcVatPercent(prod.vatPercent);
        setCalcTaxPercent(prod.taxPercent);
        setCalcPriceIncludesVat(prod.sellingPriceIncludesVat);

        if (prod.hasReturnOverride && prod.returnCostOverride !== null) {
            setCalcDispatchPoints([
                { id: 'dp-override', name: 'Product Return Override', dispatches: 100, returnCost: prod.returnCostOverride },
            ]);
        } else {
            setCalcDispatchPoints(systemDefaults.dispatchPoints.map((p) => ({ ...p })));
        }

        setActiveTab('calculator');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (prod.purchasePrice === null) {
            showToast('info', `Loaded "${displayName}" (purchase cost is not set yet — defaulted to ৳0).`);
        } else {
            showToast('success', `Loaded "${displayName}" into calculator.`);
        }
    };

    // Edit Product Cost
    const handleOpenEditProduct = (prod: ProductCostRow) => {
        setEditingProduct(prod);
        setEditForm({
            sellingPrice: prod.sellingPrice > 0 ? String(prod.sellingPrice) : '',
            purchasePrice: prod.purchasePrice !== null ? String(prod.purchasePrice) : '',
            packagingCost: prod.packagingCost !== systemDefaults.packagingCost ? String(prod.packagingCost) : '',
            adCost: (prod.adCost ?? systemDefaults.adCost ?? 0) !== (systemDefaults.adCost ?? 0) ? String(prod.adCost) : '',
            extraExpense: prod.extraExpense !== systemDefaults.extraExpense ? String(prod.extraExpense) : '',
            technicalCost: prod.technicalCost !== systemDefaults.technicalCost ? String(prod.technicalCost) : '',
            courierCost: prod.courierCost !== systemDefaults.courierCost ? String(prod.courierCost) : '',
            vatPercent: prod.vatPercent !== systemDefaults.vatPercent ? String(prod.vatPercent) : '',
            taxPercent: prod.taxPercent !== systemDefaults.taxPercent ? String(prod.taxPercent) : '',
            sellingPriceIncludesVatMode: prod.sellingPriceIncludesVat === systemDefaults.sellingPriceIncludesVat
                ? 'default'
                : (prod.sellingPriceIncludesVat ? 'included' : 'excluded'),
            returnCostOverride: prod.returnCostOverride !== null ? String(prod.returnCostOverride) : '',
        });
        setProductDrawerOpen(true);
    };

    const handleSaveProductCost = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingProduct || isSavingProduct) return;

        const sellingVal = editForm.sellingPrice.trim() !== '' ? Number(editForm.sellingPrice) : undefined;
        if (sellingVal !== undefined && (!Number.isFinite(sellingVal) || sellingVal <= 0)) {
            showToast('error', 'Selling price must be greater than 0.');
            return;
        }

        const purchaseVal = editForm.purchasePrice.trim() !== '' ? Number(editForm.purchasePrice) : null;
        if (purchaseVal !== null && (!Number.isFinite(purchaseVal) || purchaseVal < 0)) {
            showToast('error', 'Purchase price must be a non-negative number.');
            return;
        }

        const parseOptionalCost = (raw: string): number | null => (raw.trim() !== '' ? Number(raw) : null);
        const packagingVal = parseOptionalCost(editForm.packagingCost);
        const adVal = parseOptionalCost(editForm.adCost);
        const extraVal = parseOptionalCost(editForm.extraExpense);
        const technicalVal = parseOptionalCost(editForm.technicalCost);
        const courierVal = parseOptionalCost(editForm.courierCost);
        const vatVal = parseOptionalCost(editForm.vatPercent);
        const taxVal = parseOptionalCost(editForm.taxPercent);
        const returnVal = parseOptionalCost(editForm.returnCostOverride);

        for (const [label, v] of [
            ['Packaging cost', packagingVal],
            ['Ad cost', adVal],
            ['Extra expense', extraVal],
            ['Technical cost', technicalVal],
            ['Courier cost', courierVal],
            ['Return cost override', returnVal],
        ] as const) {
            if (v !== null && (!Number.isFinite(v) || v < 0)) {
                showToast('error', `${label} must be a non-negative finite number.`);
                return;
            }
        }
        if (vatVal !== null && (!Number.isFinite(vatVal) || vatVal < 0 || vatVal > 100)) {
            showToast('error', 'VAT percent must be between 0 and 100.');
            return;
        }
        if (taxVal !== null && (!Number.isFinite(taxVal) || taxVal < 0 || taxVal > 100)) {
            showToast('error', 'Tax percent must be between 0 and 100.');
            return;
        }

        const payload = {
            sizeId: editingProduct.sizeId ?? null,
            ...(sellingVal !== undefined ? { sellingPrice: sellingVal } : {}),
            purchasePrice: purchaseVal,
            packagingCost: packagingVal,
            adCost: adVal,
            extraExpense: extraVal,
            technicalCost: technicalVal,
            courierCost: courierVal,
            vatPercent: vatVal,
            taxPercent: taxVal,
            sellingPriceIncludesVat:
                editForm.sellingPriceIncludesVatMode === 'default'
                    ? null
                    : editForm.sellingPriceIncludesVatMode === 'included',
            returnCostOverride: returnVal,
        };

        setIsSavingProduct(true);
        try {
            const res = await saveProductCost(editingProduct.productId, payload);
            if (res.success) {
                const editKey = editingProduct.rowKey || editingProduct.productId;
                setLocalProductOverrides((prev) => {
                    if (!(editKey in prev) && !(editingProduct.productId in prev)) return prev;
                    const next = { ...prev };
                    delete next[editKey];
                    delete next[editingProduct.productId];
                    return next;
                });
                showToast('success', `Saved cost profile for "${editingProduct.productName}".`);
                setProductDrawerOpen(false);
                router.refresh();
            } else {
                showToast('error', res.error || 'Failed to save product cost');
            }
        } catch (err: any) {
            showToast('error', err?.message || 'Error saving product cost');
        } finally {
            setIsSavingProduct(false);
        }
    };

    // Save System Defaults
    const handleSaveSystemDefaults = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSavingDefaults) return;
        setIsSavingDefaults(true);
        try {
            const res = await saveCostDefaults(defaultsForm);
            if (res.success && res.defaults) {
                setSystemDefaults(res.defaults);
                setLocalProductOverrides({});
                showToast('success', 'System cost defaults and dispatch mix updated successfully.');
                setDefaultsDrawerOpen(false);
                router.refresh();
            } else {
                showToast('error', res.error || 'Failed to save defaults');
            }
        } catch (err: any) {
            showToast('error', err?.message || 'Error saving system defaults');
        } finally {
            setIsSavingDefaults(false);
        }
    };

    // Bulk apply defaults
    const handleBulkApply = async () => {
        if (selectedIds.length === 0 || bulkFields.length === 0 || isBulkApplying) return;
        setIsBulkApplying(true);
        try {
            const res = await bulkApplyCostDefaults(selectedIds, bulkFields);
            if (res.success) {
                setLocalProductOverrides({});
                showToast('success', `Applied defaults to ${res.updatedCount} selected products.`);
                setBulkApplyModalOpen(false);
                setSelectedIds([]);
                router.refresh();
            } else {
                showToast('error', res.error || 'Bulk apply failed');
            }
        } catch (err: any) {
            showToast('error', err?.message || 'Bulk apply error');
        } finally {
            setIsBulkApplying(false);
        }
    };

    // Export CSV of current filtered products
    const handleExportCsv = () => {
        const rows = initialData.rows;
        if (rows.length === 0) {
            showToast('info', 'No products to export in the current view.');
            return;
        }

        const headers = [
            'Product Name',
            'SKU',
            'Selling Price (BDT)',
            'Purchase Price (BDT)',
            'Ad Cost Per Unit (BDT)',
            'Return Cost Per Unit (BDT)',
            'Net Revenue (BDT)',
            'COGS (BDT)',
            'Gross Profit (BDT)',
            'EBITDA (BDT)',
            'Net Profit (BDT)',
            'Net Margin %',
            'Return Cost %',
            'Loss Amount (BDT)',
            'Status',
        ];

        const sanitizeCsvCell = (val: string | number | null | undefined): string => {
            const raw = String(val ?? '');
            const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
            return `"${neutralized.replace(/"/g, '""')}"`;
        };

        const csvRows = rows.map((r) => [
            sanitizeCsvCell(r.productName),
            sanitizeCsvCell(r.sku || ''),
            r.sellingPrice,
            r.purchasePrice !== null ? r.purchasePrice : '',
            r.adCost !== undefined ? r.adCost.toFixed(2) : '0.00',
            r.blendedReturnCost !== null ? r.blendedReturnCost.toFixed(2) : '',
            r.outputs.revenue !== null ? r.outputs.revenue.toFixed(2) : '',
            r.outputs.cogs !== null ? r.outputs.cogs.toFixed(2) : '',
            r.outputs.grossProfit !== null ? r.outputs.grossProfit.toFixed(2) : '',
            r.outputs.ebitda !== null ? r.outputs.ebitda.toFixed(2) : '',
            r.outputs.netProfit !== null ? r.outputs.netProfit.toFixed(2) : '',
            r.outputs.netMarginPercent !== null ? r.outputs.netMarginPercent.toFixed(2) : '',
            r.outputs.returnCostPercent !== null ? r.outputs.returnCostPercent.toFixed(2) : '',
            r.outputs.lossAmount !== null ? r.outputs.lossAmount.toFixed(2) : '',
            sanitizeCsvCell(r.status),
        ]);

        const csvText = [headers.join(','), ...csvRows.map((e) => e.join(','))].join('\n');
        const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', `valleycentia-product-costing-${new Date().toISOString().split('T')[0]}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        const scopeLabel = initialData.total > rows.length
            ? `Exported ${rows.length} of ${initialData.total} products (Page ${initialData.page}) to CSV.`
            : `Exported ${rows.length} product rows to CSV.`;
        showToast('success', scopeLabel);
    };

    const toggleSelectAll = () => {
        const uniqueIds = Array.from(new Set(initialData.rows.map((r) => r.productId)));
        if (selectedIds.length === uniqueIds.length && uniqueIds.length > 0) {
            setSelectedIds([]);
        } else {
            setSelectedIds(uniqueIds);
        }
    };

    const toggleSelectOne = (id: string) => {
        if (selectedIds.includes(id)) {
            setSelectedIds(selectedIds.filter((x) => x !== id));
        } else {
            setSelectedIds([...selectedIds, id]);
        }
    };

    return (
        <div style={{
            padding: '24px 32px',
            background: 'var(--color-bg)',
            minHeight: '100vh',
            color: 'var(--color-text-primary)',
            fontFamily: 'inherit',
        }}>
            {/* TOAST FEEDBACK */}
            {toastMessage && (
                <div style={{
                    position: 'fixed',
                    bottom: 24,
                    right: 24,
                    zIndex: 9999,
                    padding: '12px 18px',
                    borderRadius: 8,
                    background: toastMessage.type === 'success' ? '#14532d' : toastMessage.type === 'error' ? '#7f1d1d' : '#1e3a8a',
                    border: `1px solid ${toastMessage.type === 'success' ? '#22c55e' : toastMessage.type === 'error' ? '#ef4444' : '#3b82f6'}`,
                    color: '#fff',
                    fontSize: 13,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
                }}>
                    {toastMessage.type === 'success' && <CheckCircle2 size={16} color="#86efac" />}
                    {toastMessage.type === 'error' && <AlertTriangle size={16} color="#fca5a5" />}
                    {toastMessage.type === 'info' && <Info size={16} color="#93c5fd" />}
                    <span>{toastMessage.text}</span>
                </div>
            )}

            {/* PAGE HEADER */}
            <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 16,
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{
                        width: 36,
                        height: 36,
                        borderRadius: 8,
                        background: 'var(--color-accent-glow)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--color-text-accent)',
                    }}>
                        <Calculator size={20} />
                    </div>
                    <div>
                        <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>
                            Cost & Profit Calculator
                        </h1>
                        <p style={{ fontSize: 12, margin: '2px 0 0 0', color: 'var(--color-text-muted)' }}>
                            Quick product pricing, unit profit, and catalog margins
                        </p>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                        type="button"
                        onClick={() => {
                            setDefaultsForm(systemDefaults);
                            setDefaultsDrawerOpen(true);
                        }}
                        style={{
                            padding: '7px 14px',
                            background: 'var(--color-bg-secondary)',
                            color: 'var(--color-text-secondary)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                        }}
                    >
                        <Settings size={14} />
                        Default Costs
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            setLocalProductOverrides({});
                            startTransition(() => router.refresh());
                        }}
                        disabled={isPending}
                        style={{
                            padding: '7px 14px',
                            background: 'var(--color-bg-secondary)',
                            color: 'var(--color-text-secondary)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                        }}
                    >
                        <RefreshCw size={13} className={isPending ? 'animate-spin' : ''} />
                        Refresh
                    </button>
                </div>
            </div>

            {/* WORKSPACE TAB BAR */}
            <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginBottom: 18,
                borderBottom: '1px solid var(--color-border)',
                paddingBottom: 10,
            }}>
                <button
                    type="button"
                    onClick={() => setActiveTab('calculator')}
                    style={{
                        padding: '8px 16px',
                        borderRadius: 8,
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        border: activeTab === 'calculator' ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                        background: activeTab === 'calculator' ? 'var(--color-accent)' : 'var(--color-bg-secondary)',
                        color: activeTab === 'calculator' ? 'var(--color-accent-contrast)' : 'var(--color-text-secondary)',
                    }}
                >
                    <Calculator size={14} />
                    <span>Calculator</span>
                </button>

                <button
                    type="button"
                    onClick={() => setActiveTab('profit')}
                    style={{
                        padding: '8px 16px',
                        borderRadius: 8,
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        border: activeTab === 'profit' ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                        background: activeTab === 'profit' ? 'var(--color-accent)' : 'var(--color-bg-secondary)',
                        color: activeTab === 'profit' ? 'var(--color-accent-contrast)' : 'var(--color-text-secondary)',
                    }}
                >
                    <TrendingUp size={14} />
                    <span>Profit Calculator</span>
                </button>

                <button
                    type="button"
                    onClick={() => setActiveTab('catalog')}
                    style={{
                        padding: '8px 16px',
                        borderRadius: 8,
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        border: activeTab === 'catalog' ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                        background: activeTab === 'catalog' ? 'var(--color-accent)' : 'var(--color-bg-secondary)',
                        color: activeTab === 'catalog' ? 'var(--color-accent-contrast)' : 'var(--color-text-secondary)',
                    }}
                >
                    <Package size={14} />
                    <span>Product Catalog ({initialData.counts.all})</span>
                    {initialData.counts.loss > 0 && (
                        <span style={{
                            fontSize: 10,
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: 9999,
                            background: activeTab === 'catalog' ? 'rgba(0,0,0,0.18)' : 'var(--color-danger-bg)',
                            color: activeTab === 'catalog' ? 'var(--color-accent-contrast)' : 'var(--color-danger-text)',
                        }}>
                            {initialData.counts.loss} loss
                        </span>
                    )}
                </button>
            </div>

            {/* ================================================================== */}
            {/* TAB 1: SIMPLE 2-COLUMN COST & PROFIT CALCULATOR                    */}
            {/* ================================================================== */}
            {activeTab === 'calculator' && (() => {
                const isUnitMode = resultViewMode === 'unit';
                const headlineNetProfit = isUnitMode ? liveUnitCalculation.netProfit : liveCalculation.netProfit;
                const headlineRevenue = isUnitMode ? liveUnitCalculation.revenue : (liveCalculation.units > 0 ? liveCalculation.revenue : null);
                const headlineTotalCost = isUnitMode
                    ? (liveUnitCalculation.cogs !== null && liveUnitCalculation.operatingExpenses !== null
                        ? liveUnitCalculation.cogs + liveUnitCalculation.operatingExpenses
                        : null)
                    : (liveCalculation.units > 0 ? liveCalculation.cogs + liveCalculation.operatingExpenses : null);
                const headlineGrossProfit = isUnitMode ? liveUnitCalculation.grossProfit : (liveCalculation.units > 0 ? liveCalculation.grossProfit : null);
                const selectedProductObj = selectedDropdownProductId
                    ? allProductsList.find((p) => (p.optionKey || p.productId) === selectedDropdownProductId || p.productId === selectedDropdownProductId)
                    : null;
                const blendedReturnPerUnit = liveCalculation.blendedReturnCostPerUnit ?? calcDispatchPoints[0]?.returnCost ?? 0;
                const displayedReturnPerUnit = Math.round(blendedReturnPerUnit * 100) / 100;
                const hasMixedPointReturns = calcDispatchPoints.length > 1 && calcDispatchPoints.some((pt) => Number(pt.returnCost) !== Number(calcDispatchPoints[0]?.returnCost));
                const operationalPerUnit =
                    calcPackagingCost +
                    calcCourierCost +
                    calcAdCost +
                    calcExtraExpense +
                    calcTechnicalCost +
                    blendedReturnPerUnit;

                return (
                    <div className="cost-calc-grid">
                        {/* LEFT COLUMN: SIMPLE INPUTS WITH COLLAPSIBLE SECTIONS */}
                        <div style={{
                            background: 'var(--color-bg-secondary)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 12,
                            padding: 20,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 18,
                        }}>
                            {/* 1. Product Picker (Auto-loads on change) */}
                            <div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8, flexWrap: 'wrap' }}>
                                    <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <Package size={14} color="var(--color-text-accent)" />
                                        <span>Product (Optional — auto-loads prices)</span>
                                    </label>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                        <button
                                            type="button"
                                            onClick={handleLoadDefaultsIntoCalculator}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                padding: 0,
                                                fontSize: 11,
                                                fontWeight: 600,
                                                color: 'var(--color-text-accent)',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            Load Defaults
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleResetCalculator}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                padding: 0,
                                                fontSize: 11,
                                                fontWeight: 600,
                                                color: 'var(--color-text-muted)',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            Reset
                                        </button>
                                    </div>
                                </div>
                                <select
                                    value={selectedDropdownProductId}
                                    onChange={(e) => loadProductById(e.target.value)}
                                    style={{
                                        width: '100%',
                                        padding: '9px 12px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 8,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                        outline: 'none',
                                    }}
                                >
                                    <option value="">-- Custom / What-If Simulation ({allProductsList.length} product/size entries) --</option>
                                    {allProductsList.map((prod) => {
                                        const optKey = prod.optionKey || prod.productId;
                                        return (
                                            <option key={optKey} value={optKey}>
                                                {prod.productName}{prod.sizeLabel ? ` [${prod.sizeLabel}]` : ''} — Sell: ৳{prod.sellingPrice.toLocaleString()}{prod.purchasePrice !== null ? ` | Cost: ৳${prod.purchasePrice}` : ''}{prod.sku ? ` (${prod.sku})` : ''}
                                            </option>
                                        );
                                    })}
                                </select>
                            </div>

                            {/* 2. Core Pricing (Purchase + Selling + VAT Included) */}
                            <div style={{
                                padding: 16,
                                background: 'var(--color-bg-tertiary)',
                                borderRadius: 10,
                                border: '1px solid var(--color-border)',
                            }}>
                                <div style={{
                                    display: 'grid',
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                                    gap: 14,
                                }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', marginBottom: 6 }}>
                                            Purchase Price (৳)
                                        </label>
                                        <NumericInput
                                            value={calcPurchasePrice}
                                            onValueChange={setCalcPurchasePrice}
                                            style={{
                                                width: '100%',
                                                padding: '9px 12px',
                                                background: 'var(--color-bg-secondary)',
                                                border: '1px solid var(--color-border)',
                                                borderRadius: 8,
                                                color: 'var(--color-text-primary)',
                                                fontSize: 15,
                                                fontWeight: 700,
                                            }}
                                        />
                                    </div>

                                    <div>
                                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', marginBottom: 6 }}>
                                            Selling Price (৳)
                                        </label>
                                        <NumericInput
                                            value={calcSellingPrice}
                                            onValueChange={setCalcSellingPrice}
                                            style={{
                                                width: '100%',
                                                padding: '9px 12px',
                                                background: 'var(--color-bg-secondary)',
                                                border: '1px solid var(--color-border)',
                                                borderRadius: 8,
                                                color: 'var(--color-text-primary)',
                                                fontSize: 15,
                                                fontWeight: 700,
                                            }}
                                        />
                                    </div>
                                </div>

                                <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                        <input
                                            type="checkbox"
                                            checked={calcPriceIncludesVat}
                                            onChange={(e) => setCalcPriceIncludesVat(e.target.checked)}
                                            style={{ accentColor: 'var(--color-accent)' }}
                                        />
                                        <span>Selling Price Includes VAT</span>
                                    </label>
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                        {calcPriceIncludesVat ? 'VAT deducted from price' : 'VAT added on top'}
                                    </span>
                                </div>
                            </div>

                            {/* 3. Collapsible Section: Costs & Taxes */}
                            <div style={{ border: '1px solid var(--color-border)', borderRadius: 10, overflow: 'hidden' }}>
                                <button
                                    type="button"
                                    aria-expanded={showCostsSection}
                                    onClick={() => setShowCostsSection(!showCostsSection)}
                                    style={{
                                        width: '100%',
                                        padding: '12px 14px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: 'none',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        cursor: 'pointer',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                        fontWeight: 700,
                                    }}
                                >
                                    <span>Costs & Taxes</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)' }}>
                                            ৳{operationalPerUnit.toFixed(0)}/u • VAT {calcVatPercent}% • Tax {calcTaxPercent}%
                                        </span>
                                        {showCostsSection ? <ChevronUp size={15} color="var(--color-text-muted)" /> : <ChevronDown size={15} color="var(--color-text-muted)" />}
                                    </span>
                                </button>

                                {showCostsSection && (
                                    <div style={{
                                        padding: 14,
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                                        gap: 12,
                                        borderTop: '1px solid var(--color-border)',
                                    }}>
                                        <div>
                                            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                                Packaging Cost (৳/u)
                                            </label>
                                            <NumericInput
                                                value={calcPackagingCost}
                                                onValueChange={setCalcPackagingCost}
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 10px',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 6,
                                                    color: 'var(--color-text-primary)',
                                                    fontSize: 12,
                                                }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                                Courier Cost (৳/u)
                                            </label>
                                            <NumericInput
                                                value={calcCourierCost}
                                                onValueChange={setCalcCourierCost}
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 10px',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 6,
                                                    color: 'var(--color-text-primary)',
                                                    fontSize: 12,
                                                }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                                Extra Expense (৳/u)
                                            </label>
                                            <NumericInput
                                                value={calcExtraExpense}
                                                onValueChange={setCalcExtraExpense}
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 10px',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 6,
                                                    color: 'var(--color-text-primary)',
                                                    fontSize: 12,
                                                }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                                Technical Cost (৳/u)
                                            </label>
                                            <NumericInput
                                                value={calcTechnicalCost}
                                                onValueChange={setCalcTechnicalCost}
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 10px',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 6,
                                                    color: 'var(--color-text-primary)',
                                                    fontSize: 12,
                                                }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                                Ad Cost (৳/u)
                                            </label>
                                            <NumericInput
                                                value={calcAdCost}
                                                onValueChange={setCalcAdCost}
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 10px',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 6,
                                                    color: 'var(--color-text-primary)',
                                                    fontSize: 12,
                                                }}
                                            />
                                        </div>

                                        <div>
                                            <label
                                                title="Merchant-absorbed return charge when customer refuses / partial-returns without paying"
                                                style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}
                                            >
                                                {hasMixedPointReturns ? 'Return Cost (৳/u • blended)' : 'Return Cost (৳/u)'}
                                            </label>
                                            <NumericInput
                                                value={displayedReturnPerUnit}
                                                title="Merchant-absorbed return charge when customer refuses / partial-returns without paying"
                                                onValueChange={(val) =>
                                                    setCalcDispatchPoints((prev) =>
                                                        prev.map((pt) => ({ ...pt, returnCost: val }))
                                                    )
                                                }
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 10px',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 6,
                                                    color: 'var(--color-text-primary)',
                                                    fontSize: 12,
                                                }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                                VAT Rate (%)
                                            </label>
                                            <NumericInput
                                                value={calcVatPercent}
                                                max={100}
                                                onValueChange={setCalcVatPercent}
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 10px',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 6,
                                                    color: 'var(--color-text-primary)',
                                                    fontSize: 12,
                                                }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                                Tax Rate (%)
                                            </label>
                                            <NumericInput
                                                value={calcTaxPercent}
                                                max={100}
                                                onValueChange={setCalcTaxPercent}
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 10px',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 6,
                                                    color: 'var(--color-text-primary)',
                                                    fontSize: 12,
                                                }}
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* 4. Collapsible Section: Dispatch Points & Return Cost */}
                            <div style={{ border: '1px solid var(--color-border)', borderRadius: 10, overflow: 'hidden' }}>
                                <button
                                    type="button"
                                    aria-expanded={showDispatchSection}
                                    onClick={() => setShowDispatchSection(!showDispatchSection)}
                                    style={{
                                        width: '100%',
                                        padding: '12px 14px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: 'none',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        cursor: 'pointer',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                        fontWeight: 700,
                                    }}
                                >
                                    <span>Dispatch Points & Returns</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)' }}>
                                            {liveCalculation.units} u • {calcDispatchPoints.length} pt{calcDispatchPoints.length > 1 ? 's' : ''} • {formatMoney(liveCalculation.blendedReturnCostPerUnit)}/u
                                        </span>
                                        {showDispatchSection ? <ChevronUp size={15} color="var(--color-text-muted)" /> : <ChevronDown size={15} color="var(--color-text-muted)" />}
                                    </span>
                                </button>

                                {showDispatchSection && (
                                    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--color-border)' }}>
                                        {calcDispatchPoints.map((pt, idx) => (
                                            <div key={pt.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)', width: 20 }}>#{idx + 1}</span>

                                                <input
                                                    type="text"
                                                    value={pt.name}
                                                    placeholder="Dispatch Point Name"
                                                    onChange={(e) => handleUpdateDispatchPoint(pt.id, 'name', e.target.value)}
                                                    style={{
                                                        flex: 2,
                                                        minWidth: 130,
                                                        padding: '5px 8px',
                                                        background: 'var(--color-bg-tertiary)',
                                                        border: '1px solid var(--color-border)',
                                                        borderRadius: 5,
                                                        color: 'var(--color-text-primary)',
                                                        fontSize: 12,
                                                    }}
                                                />

                                                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1, minWidth: 100 }}>
                                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Units:</span>
                                                    <NumericInput
                                                        integer
                                                        value={pt.dispatches}
                                                        onValueChange={(val) => handleUpdateDispatchPoint(pt.id, 'dispatches', String(val))}
                                                        style={{
                                                            width: '100%',
                                                            padding: '5px 8px',
                                                            background: 'var(--color-bg-tertiary)',
                                                            border: '1px solid var(--color-border)',
                                                            borderRadius: 5,
                                                            color: 'var(--color-text-primary)',
                                                            fontSize: 12,
                                                        }}
                                                    />
                                                </div>

                                                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1, minWidth: 110 }}>
                                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Return:</span>
                                                    <NumericInput
                                                        value={pt.returnCost}
                                                        onValueChange={(val) => handleUpdateDispatchPoint(pt.id, 'returnCost', String(val))}
                                                        style={{
                                                            width: '100%',
                                                            padding: '5px 8px',
                                                            background: 'var(--color-bg-tertiary)',
                                                            border: '1px solid var(--color-border)',
                                                            borderRadius: 5,
                                                            color: 'var(--color-text-primary)',
                                                            fontSize: 12,
                                                        }}
                                                    />
                                                </div>

                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveDispatchPoint(pt.id)}
                                                    disabled={calcDispatchPoints.length <= 1}
                                                    style={{
                                                        padding: '5px 8px',
                                                        background: 'transparent',
                                                        border: '1px solid var(--color-border)',
                                                        borderRadius: 5,
                                                        color: calcDispatchPoints.length <= 1 ? 'var(--color-border)' : 'var(--color-error)',
                                                        cursor: calcDispatchPoints.length <= 1 ? 'not-allowed' : 'pointer',
                                                    }}
                                                    title="Remove Dispatch Point"
                                                >
                                                    <Trash2 size={12} />
                                                </button>
                                            </div>
                                        ))}

                                        <div style={{ marginTop: 4 }}>
                                            <button
                                                type="button"
                                                onClick={handleAddDispatchPoint}
                                                disabled={calcDispatchPoints.length >= 10}
                                                style={{
                                                    padding: '5px 12px',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 5,
                                                    fontSize: 11,
                                                    fontWeight: 600,
                                                    color: calcDispatchPoints.length >= 10 ? 'var(--color-text-muted)' : 'var(--color-text-accent)',
                                                    cursor: calcDispatchPoints.length >= 10 ? 'not-allowed' : 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: 4,
                                                }}
                                            >
                                                <Plus size={12} />
                                                Add Dispatch Point {calcDispatchPoints.length >= 10 ? '(Max 10 reached)' : ''}
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* RIGHT COLUMN: STICKY PROFIT RESULT CARD */}
                        <div style={{
                            position: 'sticky',
                            top: 16,
                            background: 'var(--color-bg-secondary)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 12,
                            padding: 20,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 14,
                        }}>
                            {/* Header + Per Unit / Total Toggle */}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                    Profit Summary
                                </span>
                                <div style={{
                                    display: 'inline-flex',
                                    background: 'var(--color-bg-tertiary)',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 8,
                                    padding: 2,
                                }}>
                                    <button
                                        type="button"
                                        onClick={() => setResultViewMode('unit')}
                                        style={{
                                            padding: '4px 10px',
                                            borderRadius: 6,
                                            border: 'none',
                                            fontSize: 11,
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                            background: isUnitMode ? 'var(--color-accent)' : 'transparent',
                                            color: isUnitMode ? 'var(--color-accent-contrast)' : 'var(--color-text-muted)',
                                        }}
                                    >
                                        Per Unit
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setResultViewMode('total')}
                                        style={{
                                            padding: '4px 10px',
                                            borderRadius: 6,
                                            border: 'none',
                                            fontSize: 11,
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                            background: !isUnitMode ? 'var(--color-accent)' : 'transparent',
                                            color: !isUnitMode ? 'var(--color-accent-contrast)' : 'var(--color-text-muted)',
                                        }}
                                    >
                                        Total ({liveCalculation.units}u)
                                    </button>
                                </div>
                            </div>

                            {/* Validation / Zero Units Banner */}
                            {(!liveCalculation.isValid || liveCalculation.isZeroUnits) && (
                                <div style={{
                                    padding: '10px 12px',
                                    borderRadius: 8,
                                    background: 'var(--color-warning-bg)',
                                    border: '1px solid rgba(245, 158, 11, 0.35)',
                                    color: 'var(--color-warning-text)',
                                    fontSize: 12,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                }}>
                                    <AlertTriangle size={14} />
                                    <span>
                                        {!liveCalculation.isValid
                                            ? (liveCalculation.validationErrors?.[0] || 'Invalid calculator inputs.')
                                            : 'Total dispatch units is 0 — open Dispatch Points to set at least 1 unit.'}
                                    </span>
                                </div>
                            )}

                            {/* Hero Net Profit Card */}
                            <div style={{
                                padding: '16px 18px',
                                borderRadius: 10,
                                background: liveCalculation.isLoss ? 'var(--color-danger-bg)' : 'var(--color-success-bg)',
                                border: `1px solid ${liveCalculation.isLoss ? 'rgba(239, 68, 68, 0.3)' : 'rgba(34, 197, 94, 0.3)'}`,
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{
                                        fontSize: 11,
                                        fontWeight: 700,
                                        textTransform: 'uppercase',
                                        letterSpacing: '0.4px',
                                        color: liveCalculation.isLoss ? 'var(--color-danger-text)' : 'var(--color-success-text)',
                                    }}>
                                        Net {liveCalculation.isLoss ? 'Loss' : 'Profit'} ({isUnitMode ? 'Per Unit' : `Batch ${liveCalculation.units}u`})
                                    </span>
                                    <span style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 4,
                                        fontSize: 12,
                                        fontWeight: 800,
                                        color: liveCalculation.isLoss ? 'var(--color-danger-text)' : 'var(--color-success-text)',
                                    }}>
                                        {liveCalculation.isLoss ? <ArrowDownRight size={14} /> : <ArrowUpRight size={14} />}
                                        {formatPercent(liveCalculation.netMarginPercent)} margin
                                    </span>
                                </div>

                                <div style={{
                                    fontSize: 28,
                                    fontWeight: 900,
                                    color: liveCalculation.isLoss ? 'var(--color-danger-text)' : 'var(--color-success-text)',
                                    marginTop: 6,
                                    lineHeight: 1.1,
                                }}>
                                    {formatMoney(liveCalculation.units > 0 ? headlineNetProfit : null)}
                                </div>

                                <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 6 }}>
                                    {isUnitMode
                                        ? `Total batch (${liveCalculation.units}u): ${formatMoney(liveCalculation.units > 0 ? liveCalculation.netProfit : null)}`
                                        : `Per unit: ${formatMoney(liveCalculation.units > 0 ? liveUnitCalculation.netProfit : null)}/u`}
                                </div>
                            </div>

                            {/* 3 Compact Key Metrics */}
                            <div style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 8,
                                padding: '12px 14px',
                                background: 'var(--color-bg-tertiary)',
                                borderRadius: 10,
                                border: '1px solid var(--color-border)',
                                fontSize: 13,
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ color: 'var(--color-text-secondary)' }}>Net Revenue</span>
                                    <strong style={{ color: 'var(--color-text-primary)' }}>{formatMoney(headlineRevenue)}</strong>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ color: 'var(--color-text-secondary)' }}>Total Cost (COGS + OpEx)</span>
                                    <strong style={{ color: 'var(--color-text-primary)' }}>{formatMoney(headlineTotalCost)}</strong>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--color-border)', paddingTop: 8 }}>
                                    <span style={{ color: 'var(--color-text-secondary)' }}>
                                        Gross Profit ({formatPercent(liveCalculation.grossMarginPercent)})
                                    </span>
                                    <strong style={{ color: 'var(--color-text-primary)' }}>{formatMoney(headlineGrossProfit)}</strong>
                                </div>
                            </div>

                            {/* Primary Save CTA */}
                            <button
                                type="button"
                                onClick={handleCalculateAndSetPrices}
                                disabled={!selectedDropdownProductId || isSettingPrices}
                                title="Calculate outputs and save selling price, purchase cost, and operational cost overrides directly to this product"
                                style={{
                                    width: '100%',
                                    padding: '10px 16px',
                                    background: selectedDropdownProductId ? '#15803d' : 'var(--color-bg-tertiary)',
                                    color: selectedDropdownProductId ? '#ffffff' : 'var(--color-text-muted)',
                                    border: selectedDropdownProductId ? '1px solid #22c55e' : '1px solid var(--color-border)',
                                    borderRadius: 8,
                                    fontSize: 13,
                                    fontWeight: 700,
                                    cursor: selectedDropdownProductId && !isSettingPrices ? 'pointer' : 'not-allowed',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: 8,
                                }}
                            >
                                <Save size={14} className={isSettingPrices ? 'animate-spin' : ''} />
                                <span>
                                    {isSettingPrices
                                        ? 'Saving Prices...'
                                        : selectedProductObj
                                            ? `Save Prices to "${selectedProductObj.productName}"`
                                            : 'Select a product to save prices'}
                                </span>
                            </button>

                            {/* Collapsible Detailed Financial Breakdown */}
                            <div style={{ border: '1px solid var(--color-border)', borderRadius: 10, overflow: 'hidden' }}>
                                <button
                                    type="button"
                                    aria-expanded={showBreakdownSection}
                                    onClick={() => setShowBreakdownSection(!showBreakdownSection)}
                                    style={{
                                        width: '100%',
                                        padding: '10px 14px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: 'none',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        cursor: 'pointer',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                        fontWeight: 700,
                                    }}
                                >
                                    <span>Detailed Financial Breakdown</span>
                                    {showBreakdownSection ? <ChevronUp size={15} color="var(--color-text-muted)" /> : <ChevronDown size={15} color="var(--color-text-muted)" />}
                                </button>

                                {showBreakdownSection && (
                                    <div style={{ padding: 14, borderTop: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12 }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                            <span style={{ color: 'var(--color-text-muted)' }}>COGS (Product + Packaging)</span>
                                            <strong style={{ color: 'var(--color-text-primary)' }}>
                                                {formatMoney(isUnitMode ? liveUnitCalculation.cogs : (liveCalculation.units > 0 ? liveCalculation.cogs : null))}
                                            </strong>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                            <span style={{ color: 'var(--color-text-muted)' }}>Operating Expenses (Courier + Ads + Extra + Tech + Returns)</span>
                                            <strong style={{ color: 'var(--color-text-primary)' }}>
                                                {formatMoney(isUnitMode ? liveUnitCalculation.operatingExpenses : liveCalculation.operatingExpenses)}
                                            </strong>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                            <span style={{ color: 'var(--color-text-muted)' }}>Ad Cost</span>
                                            <strong style={{ color: 'var(--color-text-primary)' }}>
                                                {formatMoney(isUnitMode ? calcAdCost : calcAdCost * liveCalculation.units)}
                                            </strong>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                            <span style={{ color: 'var(--color-text-muted)' }}>
                                                Return Cost ({formatPercent(liveCalculation.returnCostPercent)} • Blended {formatMoney(liveCalculation.blendedReturnCostPerUnit)}/u)
                                            </span>
                                            <strong style={{ color: 'var(--color-warning-text)' }}>
                                                {formatMoney(isUnitMode ? liveUnitCalculation.returnCost : liveCalculation.returnCostTotal)}
                                            </strong>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                            <span style={{ color: 'var(--color-text-muted)' }}>
                                                EBITDA ({formatPercent(liveCalculation.ebitdaMarginPercent)})
                                            </span>
                                            <strong style={{ color: liveCalculation.ebitda >= 0 ? 'var(--color-text-primary)' : 'var(--color-danger-text)' }}>
                                                {formatMoney(isUnitMode ? liveUnitCalculation.ebitda : (liveCalculation.units > 0 ? liveCalculation.ebitda : null))}
                                            </strong>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                            <span style={{ color: 'var(--color-text-muted)' }}>Tax & VAT Collected (Info)</span>
                                            <strong style={{ color: 'var(--color-text-primary)' }}>
                                                {formatMoney(isUnitMode ? liveUnitCalculation.tax : liveCalculation.tax)} / {formatMoney(liveCalculation.vatAmount)}
                                            </strong>
                                        </div>
                                        {liveCalculation.lossAmount > 0 && (
                                            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-danger-text)' }}>
                                                <span>Loss Amount ({formatPercent(liveCalculation.lossPercent)})</span>
                                                <strong>{formatMoney(isUnitMode ? liveUnitCalculation.lossAmount : liveCalculation.lossAmount)}</strong>
                                            </div>
                                        )}

                                        {/* Per-point breakdown table when 2+ dispatch points */}
                                        {calcDispatchPoints.length >= 2 && (
                                            <div style={{
                                                marginTop: 6,
                                                padding: '10px 12px',
                                                background: 'var(--color-bg-tertiary)',
                                                borderRadius: 8,
                                                border: '1px solid var(--color-border)',
                                            }}>
                                                <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-text-accent)', textTransform: 'uppercase', marginBottom: 6 }}>
                                                    Dispatch Points EBITDA Breakdown
                                                </div>
                                                <div style={{ overflowX: 'auto' }}>
                                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                                                        <thead>
                                                            <tr style={{ borderBottom: '1px solid var(--color-border)', color: 'var(--color-text-muted)' }}>
                                                                <th style={{ padding: '4px 6px' }}>POINT</th>
                                                                <th style={{ padding: '4px 6px', textAlign: 'right' }}>UNITS</th>
                                                                <th style={{ padding: '4px 6px', textAlign: 'right' }}>RET / U</th>
                                                                <th style={{ padding: '4px 6px', textAlign: 'right' }}>EBITDA</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {liveCalculation.perPoint.map((pt) => (
                                                                <tr key={pt.id} style={{ borderBottom: '1px solid var(--color-subtle-border)' }}>
                                                                    <td style={{ padding: '4px 6px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{pt.name}</td>
                                                                    <td style={{ padding: '4px 6px', textAlign: 'right' }}>{pt.dispatches}</td>
                                                                    <td style={{ padding: '4px 6px', textAlign: 'right' }}>{formatMoney(pt.returnCost)}</td>
                                                                    <td style={{
                                                                        padding: '4px 6px',
                                                                        textAlign: 'right',
                                                                        fontWeight: 700,
                                                                        color: pt.ebitdaContribution >= 0 ? 'var(--color-success-text)' : 'var(--color-danger-text)',
                                                                    }}>
                                                                        {formatMoney(pt.ebitdaContribution)}
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                );
            })()}

            <style>{`
                .cost-calc-grid {
                    display: grid;
                    grid-template-columns: minmax(0, 1.15fr) minmax(320px, 0.85fr);
                    gap: 20px;
                    align-items: start;
                }
                @media (max-width: 960px) {
                    .cost-calc-grid {
                        grid-template-columns: 1fr;
                    }
                }
            `}</style>

            {/* ================================================================== */}
            {/* TAB 2: ORDER PROFIT CALCULATOR                                     */}
            {/* ================================================================== */}
            {activeTab === 'profit' && (
                <ProfitCalculatorPanel
                    products={allProductsList}
                    categories={initialData.categories || []}
                    defaults={systemDefaults}
                    onNotify={showToast}
                />
            )}

            {/* ================================================================== */}
            {/* TAB 3: PRODUCT CATALOG (UNIT ECONOMICS & BULK UPDATES)             */}
            {/* ================================================================== */}
            {activeTab === 'catalog' && (
                <>
                    <div style={{
                        background: 'var(--color-bg-secondary)',
                        border: '1px solid var(--color-border)',
                        borderRadius: 10,
                        padding: '14px 18px',
                        marginBottom: 16,
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
                            <div>
                                <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                    Product Catalog Unit Economics
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>
                                    Per-unit profit & margins using default dispatch mix (click Calc to load into calculator)
                                </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                {selectedIds.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setBulkApplyModalOpen(true)}
                                        style={{
                                            padding: '6px 12px',
                                            background: 'var(--color-accent)',
                                            color: 'var(--color-accent-contrast)',
                                            border: 'none',
                                            borderRadius: 6,
                                            fontSize: 12,
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 6,
                                        }}
                                    >
                                        <Layers size={13} />
                                        Apply Defaults ({selectedIds.length})
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={() => setShowDetailedColumns(!showDetailedColumns)}
                                    style={{
                                        padding: '6px 12px',
                                        background: showDetailedColumns ? 'var(--color-accent-glow)' : 'var(--color-bg-tertiary)',
                                        color: showDetailedColumns ? 'var(--color-text-accent)' : 'var(--color-text-secondary)',
                                        border: showDetailedColumns ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        fontSize: 12,
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                    }}
                                >
                                    {showDetailedColumns ? 'Simple View' : 'More Columns'}
                                </button>

                                <button
                                    type="button"
                                    onClick={handleExportCsv}
                                    style={{
                                        padding: '6px 12px',
                                        background: 'var(--color-bg-tertiary)',
                                        color: 'var(--color-text-primary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        fontSize: 12,
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 6,
                                    }}
                                >
                                    <Download size={13} />
                                    Export CSV
                                </button>
                            </div>
                        </div>

                        {/* SEARCH & FILTER CHIPS */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                {[
                                    { id: 'all', label: 'All Products', count: initialData.counts.all },
                                    { id: 'profitable', label: 'Profitable', count: initialData.counts.profitable },
                                    { id: 'loss', label: 'Loss-Making', count: initialData.counts.loss },
                                    { id: 'cost_missing', label: 'Cost Missing', count: initialData.counts.costMissing },
                                    { id: 'price_missing', label: 'Price Missing', count: initialData.counts.priceMissing },
                                ].map((chip) => (
                                    <button
                                        key={chip.id}
                                        type="button"
                                        onClick={() => {
                                            setStatusFilter(chip.id as any);
                                            updateTableQuery(chip.id as any, searchQuery, sortField, sortOrder, 1);
                                        }}
                                        style={{
                                            padding: '5px 10px',
                                            borderRadius: 6,
                                            fontSize: 11,
                                            fontWeight: statusFilter === chip.id ? 700 : 500,
                                            background: statusFilter === chip.id ? 'var(--color-bg-elevated)' : 'transparent',
                                            color: statusFilter === chip.id ? 'var(--color-text-accent)' : 'var(--color-text-muted)',
                                            border: `1px solid ${statusFilter === chip.id ? 'var(--color-accent)' : 'var(--color-border)'}`,
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 5,
                                        }}
                                    >
                                        <span>{chip.label}</span>
                                        <span style={{ fontSize: 10, opacity: 0.8 }}>({chip.count})</span>
                                    </button>
                                ))}
                            </div>

                            <form onSubmit={handleSearchSubmit} style={{ display: 'flex', alignItems: 'center', position: 'relative', minWidth: 240 }}>
                                <Search size={14} color="var(--color-text-muted)" style={{ position: 'absolute', left: 10 }} />
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Search by product name or SKU..."
                                    style={{
                                        width: '100%',
                                        padding: '6px 12px 6px 30px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                />
                            </form>
                        </div>
                    </div>

                    {/* CLEAN PRODUCTS TABLE */}
                    <div style={{
                        background: 'var(--color-bg-secondary)',
                        border: '1px solid var(--color-border)',
                        borderRadius: 10,
                        overflowX: 'auto',
                    }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 12 }}>
                            <thead>
                                <tr style={{
                                    background: 'var(--color-bg-tertiary)',
                                    borderBottom: '1px solid var(--color-border)',
                                    fontSize: 10,
                                    fontWeight: 700,
                                    color: 'var(--color-text-muted)',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.5px',
                                }}>
                                    <th style={{ width: 36, padding: '10px 8px', textAlign: 'center' }}>
                                        <input
                                            type="checkbox"
                                            checked={initialData.rows.length > 0 && selectedIds.length === initialData.rows.length}
                                            onChange={toggleSelectAll}
                                            style={{ cursor: 'pointer', accentColor: 'var(--color-accent)' }}
                                        />
                                    </th>
                                    <th
                                        onClick={() => handleSortClick('name')}
                                        style={{ padding: '10px 8px', minWidth: 210, cursor: 'pointer' }}
                                    >
                                        PRODUCT {sortField === 'name' && (sortOrder === 'asc' ? '▲' : '▼')}
                                    </th>
                                    <th
                                        onClick={() => handleSortClick('sellingPrice')}
                                        style={{ width: 95, padding: '10px 8px', textAlign: 'right', cursor: 'pointer' }}
                                    >
                                        SELLING {sortField === 'sellingPrice' && (sortOrder === 'asc' ? '▲' : '▼')}
                                    </th>
                                    <th
                                        onClick={() => handleSortClick('purchasePrice')}
                                        style={{ width: 95, padding: '10px 8px', textAlign: 'right', cursor: 'pointer' }}
                                    >
                                        PURCHASE {sortField === 'purchasePrice' && (sortOrder === 'asc' ? '▲' : '▼')}
                                    </th>
                                    {showDetailedColumns && (
                                        <>
                                            <th
                                                onClick={() => handleSortClick('returnCost')}
                                                style={{ width: 105, padding: '10px 8px', textAlign: 'right', cursor: 'pointer' }}
                                            >
                                                RETURN COST {sortField === 'returnCost' && (sortOrder === 'asc' ? '▲' : '▼')}
                                            </th>
                                            <th
                                                onClick={() => handleSortClick('revenue')}
                                                style={{ width: 90, padding: '10px 8px', textAlign: 'right', cursor: 'pointer' }}
                                            >
                                                REVENUE {sortField === 'revenue' && (sortOrder === 'asc' ? '▲' : '▼')}
                                            </th>
                                            <th
                                                onClick={() => handleSortClick('grossProfit')}
                                                style={{ width: 90, padding: '10px 8px', textAlign: 'right', cursor: 'pointer' }}
                                            >
                                                GROSS {sortField === 'grossProfit' && (sortOrder === 'asc' ? '▲' : '▼')}
                                            </th>
                                            <th
                                                onClick={() => handleSortClick('ebitda')}
                                                style={{ width: 90, padding: '10px 8px', textAlign: 'right', cursor: 'pointer' }}
                                            >
                                                EBITDA {sortField === 'ebitda' && (sortOrder === 'asc' ? '▲' : '▼')}
                                            </th>
                                        </>
                                    )}
                                    <th
                                        onClick={() => handleSortClick('netProfit')}
                                        style={{ width: 105, padding: '10px 8px', textAlign: 'right', cursor: 'pointer' }}
                                    >
                                        NET PROFIT/U {sortField === 'netProfit' && (sortOrder === 'asc' ? '▲' : '▼')}
                                    </th>
                                    <th
                                        onClick={() => handleSortClick('marginPercent')}
                                        style={{ width: 85, padding: '10px 8px', textAlign: 'right', cursor: 'pointer' }}
                                    >
                                        MARGIN % {sortField === 'marginPercent' && (sortOrder === 'asc' ? '▲' : '▼')}
                                    </th>
                                    <th style={{ width: 95, padding: '10px 8px', textAlign: 'center' }}>
                                        STATUS
                                    </th>
                                    <th style={{ width: 110, padding: '10px 8px', textAlign: 'right' }}>
                                        ACTIONS
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {initialData.rows.length === 0 ? (
                                    <tr>
                                        <td colSpan={showDetailedColumns ? 12 : 8} style={{ padding: '50px 20px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                            <Package size={32} color="var(--color-border-hover)" style={{ margin: '0 auto 8px', display: 'block' }} />
                                            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>No Products Found</div>
                                            <p style={{ fontSize: 12, margin: '4px 0 0 0' }}>No products match your current search or status filter.</p>
                                        </td>
                                    </tr>
                                ) : (
                                    initialData.rows.map((row) => {
                                        const isSelected = selectedIds.includes(row.productId);
                                        const isLoss = row.status === 'loss';

                                        return (
                                            <tr
                                                key={row.rowKey || row.productId}
                                                style={{
                                                    borderBottom: '1px solid var(--color-border)',
                                                    background: isSelected ? 'var(--color-accent-glow)' : 'transparent',
                                                    transition: 'background 0.15s ease',
                                                }}
                                            >
                                                {/* Checkbox */}
                                                <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        onChange={() => toggleSelectOne(row.productId)}
                                                        style={{ cursor: 'pointer', accentColor: 'var(--color-accent)' }}
                                                    />
                                                </td>

                                                {/* Product Info */}
                                                <td style={{ padding: '10px 8px' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                                        <div style={{
                                                            width: 28,
                                                            height: 28,
                                                            borderRadius: 5,
                                                            background: 'var(--color-bg-tertiary)',
                                                            border: '1px solid var(--color-border)',
                                                            overflow: 'hidden',
                                                            flexShrink: 0,
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                        }}>
                                                            {row.productImage ? (
                                                                <img src={row.productImage} alt={row.productName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                                            ) : (
                                                                <Package size={12} color="var(--color-text-muted)" />
                                                            )}
                                                        </div>
                                                        <div style={{ minWidth: 0 }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                                                <span style={{
                                                                    fontWeight: 600,
                                                                    color: 'var(--color-text-primary)',
                                                                    whiteSpace: 'nowrap',
                                                                    overflow: 'hidden',
                                                                    textOverflow: 'ellipsis',
                                                                    maxWidth: 190,
                                                                }}>
                                                                    {row.productName}
                                                                </span>
                                                                {row.sizeLabel && (
                                                                    <span style={{
                                                                        fontSize: 10,
                                                                        fontWeight: 700,
                                                                        padding: '1px 6px',
                                                                        borderRadius: 999,
                                                                        background: 'var(--color-info-bg)',
                                                                        color: 'var(--color-info-text)',
                                                                        flexShrink: 0,
                                                                    }}>
                                                                        {row.sizeLabel}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div style={{ fontSize: 10, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                                                                {row.sku && <span>SKU: {row.sku}</span>}
                                                                {row.variantsDiffer && (
                                                                    <span style={{
                                                                        color: 'var(--color-warning-text)',
                                                                        background: 'var(--color-warning-bg)',
                                                                        padding: '1px 4px',
                                                                        borderRadius: 3,
                                                                        fontSize: 9,
                                                                    }}>
                                                                        variants differ
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>

                                                {/* Selling Price */}
                                                <td style={{ padding: '10px 8px', textAlign: 'right', fontWeight: 600 }}>
                                                    {formatMoney(row.sellingPrice)}
                                                </td>

                                                {/* Purchase Price */}
                                                <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                                                    {row.purchasePrice !== null ? (
                                                        formatMoney(row.purchasePrice)
                                                    ) : (
                                                        <span style={{ color: 'var(--color-warning-text)', fontStyle: 'italic', fontSize: 10 }}>
                                                            Cost missing
                                                        </span>
                                                    )}
                                                </td>

                                                {showDetailedColumns && (
                                                    <>
                                                        <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                                                            <div>{formatMoney(row.blendedReturnCost)}</div>
                                                            {row.hasReturnOverride && (
                                                                <span style={{
                                                                    fontSize: 9,
                                                                    color: 'var(--color-text-accent)',
                                                                    background: 'var(--color-accent-glow)',
                                                                    padding: '1px 4px',
                                                                    borderRadius: 3,
                                                                }}>
                                                                    Overridden
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                                                            {formatMoney(row.outputs.revenue)}
                                                        </td>
                                                        <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                                                            {formatMoney(row.outputs.grossProfit)}
                                                        </td>
                                                        <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                                                            {formatMoney(row.outputs.ebitda)}
                                                        </td>
                                                    </>
                                                )}

                                                {/* Net Profit / Unit */}
                                                <td style={{
                                                    padding: '10px 8px',
                                                    textAlign: 'right',
                                                    fontWeight: 700,
                                                    color: isLoss ? 'var(--color-danger-text)' : (row.outputs.netProfit !== null ? 'var(--color-success-text)' : 'inherit'),
                                                }}>
                                                    {row.outputs.netProfit !== null ? (
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                                                            {isLoss ? '▼' : '▲'} {formatMoney(row.outputs.netProfit)}
                                                        </span>
                                                    ) : '-'}
                                                </td>

                                                {/* Net Margin % */}
                                                <td style={{
                                                    padding: '10px 8px',
                                                    textAlign: 'right',
                                                    fontWeight: 600,
                                                    color: isLoss ? 'var(--color-danger-text)' : (row.outputs.netMarginPercent !== null ? 'var(--color-success-text)' : 'inherit'),
                                                }}>
                                                    {formatPercent(row.outputs.netMarginPercent)}
                                                </td>

                                                {/* Status Badge */}
                                                <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                                                    {row.status === 'profitable' && (
                                                        <span style={{
                                                            padding: '2px 7px',
                                                            borderRadius: 4,
                                                            background: 'var(--color-success-bg)',
                                                            color: 'var(--color-success-text)',
                                                            border: '1px solid rgba(34, 197, 94, 0.25)',
                                                            fontSize: 10,
                                                            fontWeight: 700,
                                                        }}>
                                                            Profitable
                                                        </span>
                                                    )}
                                                    {row.status === 'loss' && (
                                                        <span style={{
                                                            padding: '2px 7px',
                                                            borderRadius: 4,
                                                            background: 'var(--color-danger-bg)',
                                                            color: 'var(--color-danger-text)',
                                                            border: '1px solid rgba(239, 68, 68, 0.25)',
                                                            fontSize: 10,
                                                            fontWeight: 700,
                                                        }}>
                                                            Loss
                                                        </span>
                                                    )}
                                                    {row.status === 'cost_missing' && (
                                                        <span style={{
                                                            padding: '2px 7px',
                                                            borderRadius: 4,
                                                            background: 'var(--color-warning-bg)',
                                                            color: 'var(--color-warning-text)',
                                                            border: '1px solid rgba(245, 158, 11, 0.25)',
                                                            fontSize: 10,
                                                            fontWeight: 600,
                                                        }}>
                                                            Cost Missing
                                                        </span>
                                                    )}
                                                    {row.status === 'price_missing' && (
                                                        <span style={{
                                                            padding: '2px 7px',
                                                            borderRadius: 4,
                                                            background: 'var(--color-bg-tertiary)',
                                                            color: 'var(--color-text-muted)',
                                                            border: '1px solid var(--color-border)',
                                                            fontSize: 10,
                                                            fontWeight: 600,
                                                        }}>
                                                            Price Missing
                                                        </span>
                                                    )}
                                                </td>

                                                {/* Actions */}
                                                <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleLoadProductIntoCalculator(row)}
                                                            title="Load into Calculator"
                                                            style={{
                                                                padding: '4px 8px',
                                                                background: 'var(--color-accent-glow)',
                                                                color: 'var(--color-text-accent)',
                                                                border: '1px solid rgba(201, 169, 110, 0.35)',
                                                                borderRadius: 5,
                                                                fontSize: 11,
                                                                fontWeight: 700,
                                                                cursor: 'pointer',
                                                            }}
                                                        >
                                                            Calc
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenEditProduct(row)}
                                                            title="Edit Product Cost & Overrides"
                                                            style={{
                                                                padding: '4px 8px',
                                                                background: 'var(--color-bg-tertiary)',
                                                                color: 'var(--color-text-secondary)',
                                                                border: '1px solid var(--color-border)',
                                                                borderRadius: 5,
                                                                fontSize: 11,
                                                                cursor: 'pointer',
                                                            }}
                                                        >
                                                            <Edit3 size={12} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* PAGINATION BAR */}
                    <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 12,
                        marginTop: 14,
                        fontSize: 12,
                        color: 'var(--color-text-muted)',
                    }}>
                        <div>
                            Showing <strong>{initialData.rows.length}</strong> of <strong>{initialData.total}</strong> products
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <button
                                type="button"
                                onClick={() => updateTableQuery(statusFilter, searchQuery, sortField, sortOrder, initialData.page - 1)}
                                disabled={initialData.page <= 1}
                                style={{
                                    padding: '4px 10px',
                                    background: 'var(--color-bg-secondary)',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 4,
                                    color: initialData.page <= 1 ? 'var(--color-border)' : 'var(--color-text-primary)',
                                    cursor: initialData.page <= 1 ? 'not-allowed' : 'pointer',
                                }}
                            >
                                Previous
                            </button>
                            <span>Page {initialData.page} of {initialData.pages}</span>
                            <button
                                type="button"
                                onClick={() => updateTableQuery(statusFilter, searchQuery, sortField, sortOrder, initialData.page + 1)}
                                disabled={initialData.page >= initialData.pages}
                                style={{
                                    padding: '4px 10px',
                                    background: 'var(--color-bg-secondary)',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 4,
                                    color: initialData.page >= initialData.pages ? 'var(--color-border)' : 'var(--color-text-primary)',
                                    cursor: initialData.page >= initialData.pages ? 'not-allowed' : 'pointer',
                                }}
                            >
                                Next
                            </button>
                        </div>
                    </div>
                </>
            )}

            {/* ================================================================== */}
            {/* DRAWER: EDIT PRODUCT COST                                         */}
            {/* ================================================================== */}
            {productDrawerOpen && editingProduct && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    zIndex: 9999,
                    background: 'rgba(0,0,0,0.7)',
                    backdropFilter: 'blur(4px)',
                    display: 'flex',
                    justifyContent: 'flex-end',
                }}>
                    <div style={{
                        background: 'var(--color-bg-secondary)',
                        width: '100%',
                        maxWidth: 480,
                        height: '100%',
                        overflowY: 'auto',
                        padding: 24,
                        borderLeft: '1px solid var(--color-border)',
                        display: 'flex',
                        flexDirection: 'column',
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                            <div>
                                <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Product Cost Profile</h3>
                                <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '2px 0 0 0' }}>
                                    {editingProduct.productName}
                                    {editingProduct.sizeLabel ? ` — ${editingProduct.sizeLabel}` : ''}
                                </p>
                            </div>
                            <button
                                onClick={() => setProductDrawerOpen(false)}
                                style={{ background: 'transparent', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <form onSubmit={handleSaveProductCost} style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
                            <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                    Selling Price (BDT)
                                </label>
                                <input
                                    type="number"
                                    min="0.01"
                                    step="any"
                                    placeholder={`Current: ৳${editingProduct.sellingPrice}`}
                                    value={editForm.sellingPrice}
                                    onChange={(e) => setEditForm({ ...editForm, sellingPrice: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '7px 10px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                    Purchase Price (BDT) *
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    placeholder="e.g. 500 (Required for profit calculation)"
                                    value={editForm.purchasePrice}
                                    onChange={(e) => setEditForm({ ...editForm, purchasePrice: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '7px 10px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                    Packaging Cost (Leave blank to use default ৳{systemDefaults.packagingCost})
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    placeholder={`Default: ৳${systemDefaults.packagingCost}`}
                                    value={editForm.packagingCost}
                                    onChange={(e) => setEditForm({ ...editForm, packagingCost: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '7px 10px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                    Courier Cost (Leave blank to use default ৳{systemDefaults.courierCost})
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    placeholder={`Default: ৳${systemDefaults.courierCost}`}
                                    value={editForm.courierCost}
                                    onChange={(e) => setEditForm({ ...editForm, courierCost: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '7px 10px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                    Ad Cost (Leave blank to use default ৳{systemDefaults.adCost ?? 0})
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    placeholder={`Default: ৳${systemDefaults.adCost ?? 0}`}
                                    value={editForm.adCost}
                                    onChange={(e) => setEditForm({ ...editForm, adCost: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '7px 10px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                    Extra Expense (Leave blank to use default ৳{systemDefaults.extraExpense})
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    placeholder={`Default: ৳${systemDefaults.extraExpense}`}
                                    value={editForm.extraExpense}
                                    onChange={(e) => setEditForm({ ...editForm, extraExpense: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '7px 10px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                    Technical Cost (Leave blank to use default ৳{systemDefaults.technicalCost})
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    placeholder={`Default: ৳${systemDefaults.technicalCost}`}
                                    value={editForm.technicalCost}
                                    onChange={(e) => setEditForm({ ...editForm, technicalCost: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '7px 10px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                    Return Cost Override (BDT per unit)
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    placeholder="Leave blank to use blended dispatch mix"
                                    value={editForm.returnCostOverride}
                                    onChange={(e) => setEditForm({ ...editForm, returnCostOverride: e.target.value })}
                                    style={{
                                        width: '100%',
                                        padding: '7px 10px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                />
                                <span style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 2, display: 'block' }}>
                                    When set, this product overrides the blended dispatch point return calculation.
                                </span>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                        VAT Rate % (Default {systemDefaults.vatPercent}%)
                                    </label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="any"
                                        placeholder={`Default: ${systemDefaults.vatPercent}%`}
                                        value={editForm.vatPercent}
                                        onChange={(e) => setEditForm({ ...editForm, vatPercent: e.target.value })}
                                        style={{
                                            width: '100%',
                                            padding: '7px 10px',
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 6,
                                            color: 'var(--color-text-primary)',
                                            fontSize: 12,
                                        }}
                                    />
                                </div>
                                <div>
                                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                        Tax Rate % (Default {systemDefaults.taxPercent}%)
                                    </label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="any"
                                        placeholder={`Default: ${systemDefaults.taxPercent}%`}
                                        value={editForm.taxPercent}
                                        onChange={(e) => setEditForm({ ...editForm, taxPercent: e.target.value })}
                                        style={{
                                            width: '100%',
                                            padding: '7px 10px',
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 6,
                                            color: 'var(--color-text-primary)',
                                            fontSize: 12,
                                        }}
                                    />
                                </div>
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                    Selling Price VAT Mode
                                </label>
                                <select
                                    value={editForm.sellingPriceIncludesVatMode}
                                    onChange={(e) =>
                                        setEditForm({
                                            ...editForm,
                                            sellingPriceIncludesVatMode: e.target.value as 'default' | 'included' | 'excluded',
                                        })
                                    }
                                    style={{
                                        width: '100%',
                                        padding: '7px 10px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12,
                                    }}
                                >
                                    <option value="default">
                                        Use System Default ({systemDefaults.sellingPriceIncludesVat ? 'VAT Included' : 'VAT Excluded'})
                                    </option>
                                    <option value="included">Override: Selling Price Includes VAT</option>
                                    <option value="excluded">Override: Selling Price Excludes VAT</option>
                                </select>
                            </div>

                            <div style={{ marginTop: 'auto', paddingTop: 16, display: 'flex', gap: 8 }}>
                                <button
                                    type="button"
                                    onClick={() => setProductDrawerOpen(false)}
                                    style={{
                                        flex: 1,
                                        padding: '8px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        cursor: 'pointer',
                                        fontSize: 12,
                                    }}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSavingProduct}
                                    style={{
                                        flex: 2,
                                        padding: '8px',
                                        background: 'var(--color-accent)',
                                        color: '#000',
                                        border: 'none',
                                        borderRadius: 6,
                                        fontWeight: 700,
                                        cursor: isSavingProduct ? 'not-allowed' : 'pointer',
                                        opacity: isSavingProduct ? 0.7 : 1,
                                        fontSize: 12,
                                    }}
                                >
                                    {isSavingProduct ? 'Saving...' : 'Save to Product'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ================================================================== */}
            {/* DRAWER: DEFAULT COSTS & DISPATCH MIX (SYSTEM-WIDE)                */}
            {/* ================================================================== */}
            {defaultsDrawerOpen && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    zIndex: 9999,
                    background: 'rgba(0,0,0,0.7)',
                    backdropFilter: 'blur(4px)',
                    display: 'flex',
                    justifyContent: 'flex-end',
                }}>
                    <div style={{
                        background: 'var(--color-bg-secondary)',
                        width: '100%',
                        maxWidth: 520,
                        height: '100%',
                        overflowY: 'auto',
                        padding: 24,
                        borderLeft: '1px solid var(--color-border)',
                        display: 'flex',
                        flexDirection: 'column',
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                            <div>
                                <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>System Cost Defaults & Dispatch Mix</h3>
                                <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '2px 0 0 0' }}>
                                    Defines default costs and dispatch point volume ratios for all products
                                </p>
                            </div>
                            <button
                                onClick={() => setDefaultsDrawerOpen(false)}
                                style={{ background: 'transparent', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <form onSubmit={handleSaveSystemDefaults} style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                        Packaging Cost (BDT/u)
                                    </label>
                                    <NumericInput
                                        value={defaultsForm.packagingCost}
                                        onValueChange={(val) => setDefaultsForm({ ...defaultsForm, packagingCost: val })}
                                        style={{
                                            width: '100%',
                                            padding: '7px 10px',
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 6,
                                            color: 'var(--color-text-primary)',
                                            fontSize: 12,
                                        }}
                                    />
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                        Courier Cost (BDT/u)
                                    </label>
                                    <NumericInput
                                        value={defaultsForm.courierCost}
                                        onValueChange={(val) => setDefaultsForm({ ...defaultsForm, courierCost: val })}
                                        style={{
                                            width: '100%',
                                            padding: '7px 10px',
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 6,
                                            color: 'var(--color-text-primary)',
                                            fontSize: 12,
                                        }}
                                    />
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                        Extra Expense (BDT/u)
                                    </label>
                                    <NumericInput
                                        value={defaultsForm.extraExpense}
                                        onValueChange={(val) => setDefaultsForm({ ...defaultsForm, extraExpense: val })}
                                        style={{
                                            width: '100%',
                                            padding: '7px 10px',
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 6,
                                            color: 'var(--color-text-primary)',
                                            fontSize: 12,
                                        }}
                                    />
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                        Technical Cost (BDT/u)
                                    </label>
                                    <NumericInput
                                        value={defaultsForm.technicalCost}
                                        onValueChange={(val) => setDefaultsForm({ ...defaultsForm, technicalCost: val })}
                                        style={{
                                            width: '100%',
                                            padding: '7px 10px',
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 6,
                                            color: 'var(--color-text-primary)',
                                            fontSize: 12,
                                        }}
                                    />
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                        Ad Cost (BDT/u)
                                    </label>
                                    <NumericInput
                                        value={defaultsForm.adCost ?? 0}
                                        onValueChange={(val) => setDefaultsForm({ ...defaultsForm, adCost: val })}
                                        style={{
                                            width: '100%',
                                            padding: '7px 10px',
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 6,
                                            color: 'var(--color-text-primary)',
                                            fontSize: 12,
                                        }}
                                    />
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                        VAT Percent (%)
                                    </label>
                                    <NumericInput
                                        value={defaultsForm.vatPercent}
                                        max={100}
                                        onValueChange={(val) => setDefaultsForm({ ...defaultsForm, vatPercent: val })}
                                        style={{
                                            width: '100%',
                                            padding: '7px 10px',
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 6,
                                            color: 'var(--color-text-primary)',
                                            fontSize: 12,
                                        }}
                                    />
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                        Tax Percent (%)
                                    </label>
                                    <NumericInput
                                        value={defaultsForm.taxPercent}
                                        max={100}
                                        onValueChange={(val) => setDefaultsForm({ ...defaultsForm, taxPercent: val })}
                                        style={{
                                            width: '100%',
                                            padding: '7px 10px',
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 6,
                                            color: 'var(--color-text-primary)',
                                            fontSize: 12,
                                        }}
                                    />
                                </div>
                            </div>

                            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                                <input
                                    type="checkbox"
                                    checked={Boolean(defaultsForm.sellingPriceIncludesVat)}
                                    onChange={(e) => setDefaultsForm({ ...defaultsForm, sellingPriceIncludesVat: e.target.checked })}
                                    style={{ accentColor: 'var(--color-accent)' }}
                                />
                                <span>Default: Selling Price Includes VAT</span>
                            </label>

                            {/* DISPATCH MIX EDITOR */}
                            <div style={{
                                marginTop: 10,
                                padding: 12,
                                background: 'var(--color-bg-tertiary)',
                                borderRadius: 8,
                                border: '1px solid var(--color-border)',
                            }}>
                                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-accent)', marginBottom: 4 }}>
                                    Default Dispatch Mix (Sets catalog return ratios)
                                </div>
                                <p style={{ fontSize: 10, color: 'var(--color-text-muted)', margin: '0 0 10px 0' }}>
                                    The dispatch counts define the default volume share: share_i = dispatches_i / sum.
                                </p>

                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    {defaultsForm.dispatchPoints.map((pt, idx) => (
                                        <div key={pt.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                            <input
                                                type="text"
                                                value={pt.name}
                                                onChange={(e) => {
                                                    const updated = defaultsForm.dispatchPoints.map((p) => p.id === pt.id ? { ...p, name: e.target.value } : p);
                                                    setDefaultsForm({ ...defaultsForm, dispatchPoints: updated });
                                                }}
                                                placeholder="Point Name"
                                                style={{
                                                    flex: 2,
                                                    padding: '5px 8px',
                                                    background: 'var(--color-bg-secondary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 4,
                                                    fontSize: 11,
                                                    color: 'var(--color-text-primary)',
                                                }}
                                            />

                                            <NumericInput
                                                integer
                                                value={pt.dispatches}
                                                title="Typical dispatch volume (sets the mix)"
                                                onValueChange={(val) => {
                                                    const updated = defaultsForm.dispatchPoints.map((p) => p.id === pt.id ? { ...p, dispatches: val } : p);
                                                    setDefaultsForm({ ...defaultsForm, dispatchPoints: updated });
                                                }}
                                                style={{
                                                    flex: 1,
                                                    padding: '5px 8px',
                                                    background: 'var(--color-bg-secondary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 4,
                                                    fontSize: 11,
                                                    color: 'var(--color-text-primary)',
                                                }}
                                            />

                                            <NumericInput
                                                value={pt.returnCost}
                                                title="Return cost BDT per unit"
                                                onValueChange={(val) => {
                                                    const updated = defaultsForm.dispatchPoints.map((p) => p.id === pt.id ? { ...p, returnCost: val } : p);
                                                    setDefaultsForm({ ...defaultsForm, dispatchPoints: updated });
                                                }}
                                                style={{
                                                    flex: 1,
                                                    padding: '5px 8px',
                                                    background: 'var(--color-bg-secondary)',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 4,
                                                    fontSize: 11,
                                                    color: 'var(--color-text-primary)',
                                                }}
                                            />

                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (defaultsForm.dispatchPoints.length <= 1) return;
                                                    setDefaultsForm({
                                                        ...defaultsForm,
                                                        dispatchPoints: defaultsForm.dispatchPoints.filter((p) => p.id !== pt.id),
                                                    });
                                                }}
                                                disabled={defaultsForm.dispatchPoints.length <= 1}
                                                style={{
                                                    background: 'transparent',
                                                    border: 'none',
                                                    color: defaultsForm.dispatchPoints.length <= 1 ? 'var(--color-border)' : 'var(--color-error)',
                                                    cursor: defaultsForm.dispatchPoints.length <= 1 ? 'not-allowed' : 'pointer',
                                                }}
                                            >
                                                <Trash2 size={12} />
                                            </button>
                                        </div>
                                    ))}

                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (defaultsForm.dispatchPoints.length >= 10) return;
                                            const newId = nextDispatchPointId();
                                            setDefaultsForm({
                                                ...defaultsForm,
                                                dispatchPoints: [
                                                    ...defaultsForm.dispatchPoints,
                                                    { id: newId, name: `Hub ${defaultsForm.dispatchPoints.length + 1}`, dispatches: 10, returnCost: 30 },
                                                ],
                                            });
                                        }}
                                        disabled={defaultsForm.dispatchPoints.length >= 10}
                                        style={{
                                            padding: '4px 8px',
                                            background: 'var(--color-bg-elevated)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 4,
                                            fontSize: 10,
                                            fontWeight: 600,
                                            color: 'var(--color-accent)',
                                            cursor: 'pointer',
                                            alignSelf: 'flex-start',
                                            marginTop: 4,
                                        }}
                                    >
                                        + Add Point to Mix
                                    </button>
                                </div>
                            </div>

                            <div style={{ marginTop: 'auto', paddingTop: 16, display: 'flex', gap: 8 }}>
                                <button
                                    type="button"
                                    onClick={() => setDefaultsDrawerOpen(false)}
                                    style={{
                                        flex: 1,
                                        padding: '8px',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        color: 'var(--color-text-primary)',
                                        cursor: 'pointer',
                                        fontSize: 12,
                                    }}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSavingDefaults}
                                    style={{
                                        flex: 2,
                                        padding: '8px',
                                        background: 'var(--color-accent)',
                                        color: '#000',
                                        border: 'none',
                                        borderRadius: 6,
                                        fontWeight: 700,
                                        cursor: isSavingDefaults ? 'not-allowed' : 'pointer',
                                        opacity: isSavingDefaults ? 0.7 : 1,
                                        fontSize: 12,
                                    }}
                                >
                                    {isSavingDefaults ? 'Saving...' : 'Save System Defaults'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ================================================================== */}
            {/* MODAL: BULK APPLY DEFAULTS                                         */}
            {/* ================================================================== */}
            {bulkApplyModalOpen && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    zIndex: 9999,
                    background: 'rgba(0,0,0,0.7)',
                    backdropFilter: 'blur(4px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 16,
                }}>
                    <div style={{
                        background: 'var(--color-bg-secondary)',
                        border: '1px solid var(--color-border)',
                        borderRadius: 10,
                        width: '100%',
                        maxWidth: 440,
                        padding: 20,
                        boxShadow: '0 10px 40px rgba(0,0,0,0.6)',
                    }}>
                        <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 6px 0' }}>
                            Apply Defaults to {selectedIds.length} Products
                        </h3>
                        <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 14px 0' }}>
                            Select which default cost fields to write into the selected products:
                        </p>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, marginBottom: 16 }}>
                            {[
                                { key: 'packagingCost', label: `Packaging Cost (৳${systemDefaults.packagingCost})` },
                                { key: 'courierCost', label: `Courier Cost (৳${systemDefaults.courierCost})` },
                                { key: 'adCost', label: `Ad Cost (৳${systemDefaults.adCost ?? 0})` },
                                { key: 'extraExpense', label: `Extra Expense (৳${systemDefaults.extraExpense})` },
                                { key: 'technicalCost', label: `Technical Cost (৳${systemDefaults.technicalCost})` },
                                { key: 'vatPercent', label: `VAT Rate (${systemDefaults.vatPercent}%)` },
                                { key: 'taxPercent', label: `Tax Rate (${systemDefaults.taxPercent}%)` },
                                { key: 'sellingPriceIncludesVat', label: `Selling Price Includes VAT (${systemDefaults.sellingPriceIncludesVat ? 'Yes' : 'No'})` },
                                { key: 'returnCostOverride', label: 'Reset Return Cost Override to Blended Dispatch Mix' },
                            ].map((f) => (
                                <label key={f.key} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={bulkFields.includes(f.key)}
                                        onChange={(e) => {
                                            if (e.target.checked) {
                                                setBulkFields([...bulkFields, f.key]);
                                            } else {
                                                setBulkFields(bulkFields.filter((x) => x !== f.key));
                                            }
                                        }}
                                        style={{ accentColor: 'var(--color-accent)' }}
                                    />
                                    <span>{f.label}</span>
                                </label>
                            ))}
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                            <button
                                onClick={() => setBulkApplyModalOpen(false)}
                                style={{
                                    padding: '6px 12px',
                                    background: 'var(--color-bg-tertiary)',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 5,
                                    fontSize: 12,
                                    color: 'var(--color-text-primary)',
                                    cursor: 'pointer',
                                }}
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleBulkApply}
                                disabled={bulkFields.length === 0 || isBulkApplying}
                                style={{
                                    padding: '6px 14px',
                                    background: 'var(--color-accent)',
                                    color: '#000',
                                    border: 'none',
                                    borderRadius: 5,
                                    fontSize: 12,
                                    fontWeight: 700,
                                    cursor: bulkFields.length === 0 || isBulkApplying ? 'not-allowed' : 'pointer',
                                    opacity: bulkFields.length === 0 || isBulkApplying ? 0.55 : 1,
                                }}
                            >
                                {isBulkApplying ? 'Applying...' : 'Confirm & Apply'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
