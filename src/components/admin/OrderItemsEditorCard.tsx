'use client';

import React, { useMemo, useState } from 'react';
import {
    AlertCircle,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Loader2,
    Lock,
    Minus,
    PackagePlus,
    Plus,
    RotateCcw,
    Save,
    Search,
    ShoppingBag,
    Trash2,
} from 'lucide-react';
import {
    canEditOrderItems,
    computeEditedOrderTotals,
    EditableCatalogProduct,
    RequestedOrderItemInput,
} from '@/lib/orders/orderItemEditor';

export interface EditableOrderLineItem {
    id: string;
    product_id: string;
    product_name: string;
    size_label: string | null;
    size_id?: string | null;
    unit_price: number;
    quantity: number;
    total_price: number;
}

export interface OrderForItemsEditor {
    id: string;
    order_number: string;
    status: string;
    subtotal: number;
    discount_amount: number;
    shipping_cost: number;
    tax: number;
    total: number;
    courier?: { consignmentId?: string | null } | null;
    order_items: EditableOrderLineItem[];
}

interface DraftOrderItem {
    key: string;
    productId: string;
    productName: string;
    sizeId: string | null;
    sizeLabel: string | null;
    unitPrice: number;
    quantity: number;
    maxStock: number | null;
}

export interface OrderItemsEditorCardProps {
    order: OrderForItemsEditor;
    loadCatalog: () => Promise<EditableCatalogProduct[]>;
    onSaveItems: (
        orderId: string,
        items: RequestedOrderItemInput[]
    ) => Promise<{ success: boolean; error?: string; note?: string }>;
    onSaved: () => Promise<void>;
    defaultExpanded?: boolean;
}

function buildInitialDraft(items: EditableOrderLineItem[]): DraftOrderItem[] {
    return items.map((it) => ({
        key: `${it.product_id}::${it.size_id || it.size_label || 'base'}`,
        productId: it.product_id,
        productName: it.product_name,
        sizeId: it.size_id || null,
        sizeLabel: it.size_label || null,
        unitPrice: Number(it.unit_price) || 0,
        quantity: Math.max(1, Number(it.quantity) || 1),
        maxStock: null,
    }));
}

export default function OrderItemsEditorCard(props: OrderItemsEditorCardProps) {
    const signature = props.order.order_items
        .map((it) => `${it.id}:${it.product_id}:${it.size_id || ''}:${it.quantity}:${it.unit_price}`)
        .join('|');

    return (
        <OrderItemsEditorInner
            key={`${props.order.id}::${props.order.status}::${props.order.total}::${signature}`}
            {...props}
        />
    );
}

function OrderItemsEditorInner({
    order,
    loadCatalog,
    onSaveItems,
    onSaved,
    defaultExpanded = false,
}: OrderItemsEditorCardProps) {
    const [expanded, setExpanded] = useState(defaultExpanded);
    const [draftItems, setDraftItems] = useState<DraftOrderItem[]>(() =>
        buildInitialDraft(order.order_items)
    );
    const [catalog, setCatalog] = useState<EditableCatalogProduct[]>([]);
    const [catalogLoaded, setCatalogLoaded] = useState(false);
    const [loadingCatalog, setLoadingCatalog] = useState(false);

    const [productSearch, setProductSearch] = useState('');
    const [selectedProductId, setSelectedProductId] = useState('');
    const [selectedSizeId, setSelectedSizeId] = useState('');
    const [addQty, setAddQty] = useState(1);

    const [saving, setSaving] = useState(false);
    const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

    const editGuard = canEditOrderItems({ status: order.status, courier: order.courier });

    const ensureCatalogLoaded = async () => {
        if (catalogLoaded || loadingCatalog) return;
        setLoadingCatalog(true);
        try {
            const list = await loadCatalog();
            setCatalog(list);
            setCatalogLoaded(true);
            if (list.length > 0 && !selectedProductId) {
                const first = list[0];
                setSelectedProductId(first.id);
                setSelectedSizeId(first.sizes[0]?.id || '');
            }
        } catch (err) {
            setFeedback({
                type: 'err',
                text: err instanceof Error ? err.message : 'Unable to load product catalog.',
            });
        } finally {
            setLoadingCatalog(false);
        }
    };

    const handleToggleExpand = () => {
        const next = !expanded;
        setExpanded(next);
        if (next && !catalogLoaded && editGuard.editable) {
            void ensureCatalogLoaded();
        }
    };

    const filteredCatalog = useMemo(() => {
        const q = productSearch.trim().toLowerCase();
        if (!q) return catalog;
        return catalog.filter(
            (p) =>
                p.name.toLowerCase().includes(q) ||
                (p.sku && p.sku.toLowerCase().includes(q))
        );
    }, [catalog, productSearch]);

    const activeProduct =
        filteredCatalog.find((p) => p.id === selectedProductId) ||
        catalog.find((p) => p.id === selectedProductId) ||
        filteredCatalog[0] ||
        null;

    const activeSize = activeProduct?.sizes.length
        ? activeProduct.sizes.find((s) => s.id === selectedSizeId) || activeProduct.sizes[0] || null
        : null;

    const handleSelectProduct = (prodId: string) => {
        setSelectedProductId(prodId);
        const found = catalog.find((p) => p.id === prodId);
        setSelectedSizeId(found?.sizes[0]?.id || '');
        setAddQty(1);
    };

    const handleQtyChange = (key: string, nextQty: number) => {
        if (!editGuard.editable) return;
        const clamped = Math.max(1, Math.min(999, Math.floor(nextQty) || 1));
        setDraftItems((prev) =>
            prev.map((item) => (item.key === key ? { ...item, quantity: clamped } : item))
        );
        setFeedback(null);
    };

    const handleRemoveItem = (key: string) => {
        if (!editGuard.editable || draftItems.length <= 1) return;
        setDraftItems((prev) => prev.filter((item) => item.key !== key));
        setFeedback(null);
    };

    const handleAddProduct = () => {
        if (!editGuard.editable || !activeProduct) return;
        const qty = Math.max(1, Math.min(999, Math.floor(Number(addQty) || 1)));
        const resolvedSizeId = activeSize?.id || null;
        const resolvedSizeLabel = activeSize?.label || null;
        const resolvedPrice = activeSize ? activeSize.price : activeProduct.price;
        const resolvedStock = activeSize ? activeSize.stockQuantity : activeProduct.stockQuantity;

        if (resolvedStock <= 0) {
            setFeedback({
                type: 'err',
                text: `${activeProduct.name}${resolvedSizeLabel ? ` (${resolvedSizeLabel})` : ''} is currently out of stock.`,
            });
            return;
        }

        const key = `${activeProduct.id}::${resolvedSizeId || 'base'}`;
        setDraftItems((prev) => {
            const existing = prev.find((it) => it.key === key);
            if (existing) {
                return prev.map((it) =>
                    it.key === key
                        ? {
                              ...it,
                              quantity: Math.min(999, it.quantity + qty),
                              maxStock: resolvedStock,
                          }
                        : it
                );
            }
            return [
                ...prev,
                {
                    key,
                    productId: activeProduct.id,
                    productName: activeProduct.name,
                    sizeId: resolvedSizeId,
                    sizeLabel: resolvedSizeLabel,
                    unitPrice: resolvedPrice,
                    quantity: qty,
                    maxStock: resolvedStock,
                },
            ];
        });
        setAddQty(1);
        setFeedback(null);
    };

    const { subtotal: draftSubtotal, total: draftTotal } = computeEditedOrderTotals({
        items: draftItems,
        discountAmount: order.discount_amount,
        shippingCost: order.shipping_cost,
        tax: order.tax,
    });
    const totalDiff = draftTotal - (Number(order.total) || 0);

    const initialSignature = buildInitialDraft(order.order_items)
        .map((it) => `${it.productId}:${it.sizeId || ''}:${it.quantity}`)
        .join('|');
    const draftSignature = draftItems
        .map((it) => `${it.productId}:${it.sizeId || ''}:${it.quantity}`)
        .join('|');
    const isDirty = initialSignature !== draftSignature;

    const handleReset = () => {
        setDraftItems(buildInitialDraft(order.order_items));
        setFeedback(null);
    };

    const handleSave = async () => {
        if (!editGuard.editable || !isDirty || draftItems.length === 0) return;
        setSaving(true);
        setFeedback(null);
        try {
            const payload: RequestedOrderItemInput[] = draftItems.map((it) => ({
                productId: it.productId,
                sizeId: it.sizeId,
                quantity: it.quantity,
            }));
            const res = await onSaveItems(order.id, payload);
            if (!res.success) {
                setFeedback({ type: 'err', text: res.error || 'Failed to update order items.' });
                return;
            }
            setFeedback({
                type: 'ok',
                text: res.note || 'Order items and invoice totals updated.',
            });
            await onSaved();
        } catch (err) {
            setFeedback({
                type: 'err',
                text: err instanceof Error ? err.message : 'Failed to save item changes.',
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <div
            className="no-print"
            style={{
                background: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-lg)',
                marginBottom: 20,
                overflow: 'hidden',
            }}
        >
            <button
                type="button"
                onClick={handleToggleExpand}
                style={{
                    width: '100%',
                    padding: '15px 18px',
                    background: 'none',
                    border: 'none',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    cursor: 'pointer',
                    color: 'var(--color-text-primary)',
                }}
            >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: 14 }}>
                    <ShoppingBag size={16} style={{ color: 'var(--color-text-accent)' }} />
                    Edit Order Items (Add / Remove Products)
                    <span
                        style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: 'var(--color-bg-tertiary)',
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text-secondary)',
                        }}
                    >
                        {order.order_items.length} item{order.order_items.length === 1 ? '' : 's'} · ৳
                        {Math.round(order.total).toLocaleString()}
                    </span>
                    {!editGuard.editable && (
                        <span
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: 999,
                                background: 'var(--color-warning-bg)',
                                color: 'var(--color-warning-text)',
                            }}
                        >
                            <Lock size={11} /> Locked
                        </span>
                    )}
                </span>
                {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            {expanded && (
                <div style={{ padding: '0 18px 18px', borderTop: '1px solid var(--color-border)' }}>
                    {!editGuard.editable && (
                        <div
                            style={{
                                marginTop: 14,
                                padding: '10px 14px',
                                borderRadius: 8,
                                background: 'var(--color-warning-bg)',
                                color: 'var(--color-warning-text)',
                                fontSize: 12.5,
                                fontWeight: 600,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                            }}
                        >
                            <Lock size={14} />
                            {editGuard.reason}
                        </div>
                    )}

                    {feedback && (
                        <div
                            style={{
                                marginTop: 14,
                                padding: '10px 14px',
                                borderRadius: 8,
                                fontSize: 12.5,
                                fontWeight: 600,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                background:
                                    feedback.type === 'ok'
                                        ? 'var(--color-success-bg)'
                                        : 'var(--color-danger-bg)',
                                color:
                                    feedback.type === 'ok'
                                        ? 'var(--color-success-text)'
                                        : 'var(--color-danger-text)',
                            }}
                        >
                            {feedback.type === 'ok' ? (
                                <CheckCircle2 size={15} />
                            ) : (
                                <AlertCircle size={15} />
                            )}
                            {feedback.text}
                        </div>
                    )}

                    {/* Current Line Items */}
                    <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {draftItems.map((it) => (
                            <div
                                key={it.key}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    flexWrap: 'wrap',
                                    gap: 10,
                                    padding: '10px 12px',
                                    borderRadius: 10,
                                    background: 'var(--color-bg-tertiary)',
                                    border: '1px solid var(--color-border)',
                                }}
                            >
                                <div style={{ minWidth: 180, flex: '1 1 220px' }}>
                                    <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                        {it.productName}
                                    </div>
                                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                                        {it.sizeLabel ? (
                                            <span
                                                style={{
                                                    display: 'inline-block',
                                                    padding: '1px 7px',
                                                    borderRadius: 6,
                                                    background: 'var(--color-bg-secondary)',
                                                    border: '1px solid var(--color-border)',
                                                    marginRight: 8,
                                                    fontWeight: 600,
                                                    fontSize: 11,
                                                }}
                                            >
                                                {it.sizeLabel}
                                            </span>
                                        ) : null}
                                        Unit: ৳{Math.round(it.unitPrice).toLocaleString()}
                                        {it.maxStock !== null ? ` · Stock: ${it.maxStock}` : ''}
                                    </div>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                    <div
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            borderRadius: 8,
                                            border: '1px solid var(--color-border)',
                                            background: 'var(--color-bg-secondary)',
                                            overflow: 'hidden',
                                        }}
                                    >
                                        <button
                                            type="button"
                                            disabled={!editGuard.editable || it.quantity <= 1 || saving}
                                            onClick={() => handleQtyChange(it.key, it.quantity - 1)}
                                            aria-label="Decrease quantity"
                                            style={stepperBtnStyle}
                                        >
                                            <Minus size={13} />
                                        </button>
                                        <input
                                            type="number"
                                            min={1}
                                            max={999}
                                            disabled={!editGuard.editable || saving}
                                            value={it.quantity}
                                            onChange={(e) =>
                                                handleQtyChange(it.key, Number(e.target.value) || 1)
                                            }
                                            style={{
                                                width: 46,
                                                textAlign: 'center',
                                                border: 'none',
                                                background: 'transparent',
                                                color: 'var(--color-text-primary)',
                                                fontSize: 13,
                                                fontWeight: 700,
                                                outline: 'none',
                                            }}
                                        />
                                        <button
                                            type="button"
                                            disabled={!editGuard.editable || it.quantity >= 999 || saving}
                                            onClick={() => handleQtyChange(it.key, it.quantity + 1)}
                                            aria-label="Increase quantity"
                                            style={stepperBtnStyle}
                                        >
                                            <Plus size={13} />
                                        </button>
                                    </div>

                                    <div
                                        style={{
                                            minWidth: 88,
                                            textAlign: 'right',
                                            fontSize: 13.5,
                                            fontWeight: 800,
                                            color: 'var(--color-text-primary)',
                                        }}
                                    >
                                        ৳{Math.round(it.unitPrice * it.quantity).toLocaleString()}
                                    </div>

                                    <button
                                        type="button"
                                        disabled={!editGuard.editable || draftItems.length <= 1 || saving}
                                        onClick={() => handleRemoveItem(it.key)}
                                        title={
                                            draftItems.length <= 1
                                                ? 'An order must have at least one item'
                                                : 'Remove item'
                                        }
                                        style={{
                                            width: 32,
                                            height: 32,
                                            borderRadius: 8,
                                            border: '1px solid var(--color-border)',
                                            background:
                                                draftItems.length <= 1 || !editGuard.editable
                                                    ? 'transparent'
                                                    : 'var(--color-danger-bg)',
                                            color:
                                                draftItems.length <= 1 || !editGuard.editable
                                                    ? 'var(--color-text-muted)'
                                                    : 'var(--color-danger-text)',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            cursor:
                                                draftItems.length <= 1 || !editGuard.editable
                                                    ? 'not-allowed'
                                                    : 'pointer',
                                        }}
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Add Product Row */}
                    {editGuard.editable && (
                        <div
                            style={{
                                marginTop: 14,
                                padding: 12,
                                borderRadius: 10,
                                background: 'var(--color-bg-tertiary)',
                                border: '1px dashed var(--color-border)',
                            }}
                        >
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    fontSize: 12.5,
                                    fontWeight: 700,
                                    color: 'var(--color-text-primary)',
                                    marginBottom: 10,
                                }}
                            >
                                <PackagePlus size={15} style={{ color: 'var(--color-text-accent)' }} />
                                Add Product to Order
                                {loadingCatalog && (
                                    <Loader2
                                        size={13}
                                        style={{
                                            color: 'var(--color-text-accent)',
                                            animation: 'spin 1s linear infinite',
                                        }}
                                    />
                                )}
                            </div>

                            <div
                                style={{
                                    display: 'grid',
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                                    gap: 8,
                                    alignItems: 'center',
                                }}
                            >
                                <div style={{ position: 'relative' }}>
                                    <Search
                                        size={13}
                                        style={{
                                            position: 'absolute',
                                            left: 10,
                                            top: '50%',
                                            transform: 'translateY(-50%)',
                                            color: 'var(--color-text-muted)',
                                        }}
                                    />
                                    <input
                                        type="text"
                                        placeholder="Search product / SKU..."
                                        value={productSearch}
                                        onChange={(e) => setProductSearch(e.target.value)}
                                        style={{ ...fieldStyle, paddingLeft: 30, width: '100%' }}
                                    />
                                </div>

                                <select
                                    value={activeProduct?.id || ''}
                                    onChange={(e) => handleSelectProduct(e.target.value)}
                                    style={{ ...fieldStyle, width: '100%' }}
                                >
                                    {filteredCatalog.length === 0 ? (
                                        <option value="">No matching products</option>
                                    ) : (
                                        filteredCatalog.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.name}
                                                {p.sizes.length === 0
                                                    ? ` — ৳${Math.round(p.price)} (${p.stockQuantity} left)`
                                                    : ''}
                                            </option>
                                        ))
                                    )}
                                </select>

                                {activeProduct && activeProduct.sizes.length > 0 && (
                                    <select
                                        value={activeSize?.id || ''}
                                        onChange={(e) => setSelectedSizeId(e.target.value)}
                                        style={{ ...fieldStyle, width: '100%' }}
                                    >
                                        {activeProduct.sizes.map((s) => (
                                            <option
                                                key={s.id}
                                                value={s.id}
                                                disabled={s.stockQuantity <= 0}
                                            >
                                                {s.label} — ৳{Math.round(s.price)} (
                                                {s.stockQuantity > 0
                                                    ? `${s.stockQuantity} in stock`
                                                    : 'Out of stock'}
                                                )
                                            </option>
                                        ))}
                                    </select>
                                )}

                                <div style={{ display: 'flex', gap: 8 }}>
                                    <input
                                        type="number"
                                        min={1}
                                        max={999}
                                        value={addQty}
                                        onChange={(e) =>
                                            setAddQty(Math.max(1, Number(e.target.value) || 1))
                                        }
                                        style={{ ...fieldStyle, width: 72, textAlign: 'center' }}
                                    />
                                    <button
                                        type="button"
                                        disabled={
                                            !activeProduct ||
                                            loadingCatalog ||
                                            saving ||
                                            (activeSize
                                                ? activeSize.stockQuantity <= 0
                                                : activeProduct.stockQuantity <= 0)
                                        }
                                        onClick={handleAddProduct}
                                        style={{
                                            flex: 1,
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: 6,
                                            padding: '8px 12px',
                                            borderRadius: 8,
                                            border: '1px solid var(--color-accent)',
                                            background: 'var(--color-accent-glow)',
                                            color: 'var(--color-text-accent)',
                                            fontSize: 12.5,
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                            whiteSpace: 'nowrap',
                                        }}
                                    >
                                        <Plus size={14} /> Add Item
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Summary & Save Bar */}
                    <div
                        style={{
                            marginTop: 14,
                            paddingTop: 14,
                            borderTop: '1px solid var(--color-border)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 12,
                        }}
                    >
                        <div style={{ fontSize: 12.5, color: 'var(--color-text-secondary)', display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                            <span>
                                Subtotal:{' '}
                                <strong style={{ color: 'var(--color-text-primary)' }}>
                                    ৳{Math.round(draftSubtotal).toLocaleString()}
                                </strong>
                            </span>
                            {order.discount_amount > 0 && (
                                <span>
                                    Discount: <strong>-৳{Math.round(order.discount_amount).toLocaleString()}</strong>
                                </span>
                            )}
                            <span>
                                Shipping:{' '}
                                <strong>
                                    {order.shipping_cost > 0
                                        ? `৳${Math.round(order.shipping_cost).toLocaleString()}`
                                        : 'Free'}
                                </strong>
                            </span>
                            {order.tax > 0 && (
                                <span>
                                    Tax: <strong>৳{Math.round(order.tax).toLocaleString()}</strong>
                                </span>
                            )}
                            <span>
                                New Total:{' '}
                                <strong style={{ color: 'var(--color-text-accent)', fontSize: 14 }}>
                                    ৳{Math.round(draftTotal).toLocaleString()}
                                </strong>
                                {totalDiff !== 0 && (
                                    <span
                                        style={{
                                            marginLeft: 6,
                                            fontSize: 11.5,
                                            fontWeight: 700,
                                            color:
                                                totalDiff > 0
                                                    ? 'var(--color-success-text)'
                                                    : 'var(--color-warning-text)',
                                        }}
                                    >
                                        ({totalDiff > 0 ? '+' : ''}৳{Math.round(totalDiff).toLocaleString()})
                                    </span>
                                )}
                            </span>
                        </div>

                        {editGuard.editable && (
                            <div style={{ display: 'flex', gap: 8 }}>
                                <button
                                    type="button"
                                    disabled={!isDirty || saving}
                                    onClick={handleReset}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 6,
                                        padding: '8px 13px',
                                        borderRadius: 8,
                                        border: '1px solid var(--color-border)',
                                        background: 'var(--color-bg-tertiary)',
                                        color: 'var(--color-text-secondary)',
                                        fontSize: 12.5,
                                        fontWeight: 600,
                                        cursor: !isDirty || saving ? 'not-allowed' : 'pointer',
                                        opacity: !isDirty ? 0.55 : 1,
                                    }}
                                >
                                    <RotateCcw size={13} /> Reset
                                </button>
                                <button
                                    type="button"
                                    disabled={!isDirty || saving || draftItems.length === 0}
                                    onClick={() => void handleSave()}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 6,
                                        padding: '8px 15px',
                                        borderRadius: 8,
                                        border: 'none',
                                        background: 'var(--gradient-accent)',
                                        color: '#0a0a0b',
                                        fontSize: 12.5,
                                        fontWeight: 800,
                                        cursor: !isDirty || saving ? 'not-allowed' : 'pointer',
                                        opacity: !isDirty ? 0.55 : 1,
                                    }}
                                >
                                    {saving ? (
                                        <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} />
                                    ) : (
                                        <Save size={14} />
                                    )}
                                    Save Item Changes
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

const stepperBtnStyle: React.CSSProperties = {
    width: 28,
    height: 30,
    border: 'none',
    background: 'transparent',
    color: 'var(--color-text-secondary)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
};

const fieldStyle: React.CSSProperties = {
    padding: '8px 10px',
    borderRadius: 8,
    border: '1px solid var(--color-border)',
    background: 'var(--color-bg-secondary)',
    color: 'var(--color-text-primary)',
    fontSize: 12.5,
    outline: 'none',
};
