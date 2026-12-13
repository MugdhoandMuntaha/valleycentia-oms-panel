'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Plus, Trash2, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { createManualOrder, getAllProductsSummary } from '@/lib/db/omsQueries';

export default function NewManualOrderPage() {
    const router = useRouter();
    const [submitting, setSubmitting] = useState(false);
    const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

    // Products catalog for selection
    const [products, setProducts] = useState<{ id: string; name: string; sku: string; price: number }[]>([]);

    // Form state
    const [customerName, setCustomerName] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [customerEmail, setCustomerEmail] = useState('');
    const [addressLine1, setAddressLine1] = useState('');
    const [city, setCity] = useState('Dhaka');
    const [shippingCost, setShippingCost] = useState<number>(60);
    const [shippingEdited, setShippingEdited] = useState(false);
    const [internalNote, setInternalNote] = useState('');
    const [courierProvider, setCourierProvider] = useState<'steadfast' | 'pathao' | 'redx' | 'carrybee' | ''>('steadfast');

    // Line items
    const [items, setItems] = useState<
        { productId: string; productName: string; sizeLabel: string; unitPrice: number; quantity: number }[]
    >([
        { productId: '', productName: '', sizeLabel: '', unitPrice: 0, quantity: 1 }
    ]);

    useEffect(() => {
        async function fetchProducts() {
            try {
                const list = await getAllProductsSummary();
                setProducts(list);
                if (list.length > 0) {
                    setItems([
                        {
                            productId: list[0].id,
                            productName: list[0].name,
                            sizeLabel: 'Standard',
                            unitPrice: list[0].price || 0,
                            quantity: 1,
                        }
                    ]);
                }
            } catch (err) {
                console.error('Failed to load products list:', err);
            }
        }
        fetchProducts();
    }, []);

    const handleProductChange = (index: number, prodId: string) => {
        const found = products.find(p => p.id === prodId);
        setItems(prev => {
            const next = [...prev];
            next[index] = {
                ...next[index],
                productId: prodId,
                productName: found ? found.name : next[index].productName,
                unitPrice: found ? found.price : next[index].unitPrice,
            };
            return next;
        });
    };

    const handleItemChange = (index: number, field: string, val: string | number) => {
        setItems(prev => {
            const next = [...prev];
            next[index] = { ...next[index], [field]: val };
            return next;
        });
    };

    const addItem = () => {
        const defaultProd = products[0];
        setItems(prev => [
            ...prev,
            {
                productId: defaultProd ? defaultProd.id : '',
                productName: defaultProd ? defaultProd.name : '',
                sizeLabel: 'Standard',
                unitPrice: defaultProd ? defaultProd.price : 0,
                quantity: 1,
            }
        ]);
    };

    const removeItem = (index: number) => {
        if (items.length <= 1) return;
        setItems(prev => prev.filter((_, i) => i !== index));
    };

    const subtotal = items.reduce((sum, it) => sum + (Number(it.unitPrice) || 0) * (Number(it.quantity) || 1), 0);
    const total = subtotal + Math.max(0, Number(shippingCost) || 0);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!customerName.trim() || !customerPhone.trim() || !addressLine1.trim()) {
            setMsg({ type: 'err', text: 'Please fill in Customer Name, Phone, and Delivery Address' });
            return;
        }

        setSubmitting(true);
        setMsg(null);

        try {
            const res = await createManualOrder({
                customerName: customerName.trim(),
                customerPhone: customerPhone.trim(),
                customerEmail: customerEmail.trim() || undefined,
                addressLine1: addressLine1.trim(),
                city: city.trim(),
                internalNote: internalNote.trim() || undefined,
                source: 'manual',
                shippingCost: Math.max(0, Number(shippingCost) || 0),
                courierProvider: (courierProvider as 'steadfast' | 'pathao' | 'redx' | 'carrybee') || null,
                items: items.map(it => ({
                    productId: it.productId,
                    productName: it.productName || 'Custom Product',
                    sizeLabel: it.sizeLabel || undefined,
                    unitPrice: Number(it.unitPrice) || 0,
                    quantity: Math.max(1, Number(it.quantity) || 1),
                })),
            });

            if (res.error) {
                setMsg({ type: 'err', text: res.error });
            } else {
                setMsg({ type: 'ok', text: 'Manual order created successfully!' });
                setTimeout(() => {
                    router.push('/admin/orders');
                }, 1200);
            }
        } catch (err) {
            setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create order' });
        } finally {
            setSubmitting(false);
        }
    };

    const inputStyle: React.CSSProperties = {
        width: '100%',
        padding: '10px 14px',
        borderRadius: 'var(--radius-md)',
        background: 'var(--color-bg-tertiary)',
        border: '1px solid var(--color-border)',
        color: 'var(--color-text-primary)',
        fontSize: 14,
        outline: 'none',
    };

    const labelStyle: React.CSSProperties = {
        display: 'block',
        fontSize: 12,
        fontWeight: 600,
        color: 'var(--color-text-secondary)',
        marginBottom: 6,
        textTransform: 'uppercase',
        letterSpacing: 0.5,
    };

    return (
        <div style={{ paddingBottom: 80, maxWidth: 880, margin: '0 auto' }}>
            <Link href="/admin/orders" style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                color: 'var(--color-text-secondary)', textDecoration: 'none',
                fontSize: 13, fontWeight: 600, marginBottom: 20,
            }}>
                <ArrowLeft size={14} /> Back to Orders
            </Link>

            <div style={{ marginBottom: 24 }}>
                <h1 style={{ fontSize: 26, fontWeight: 800, fontFamily: "'Outfit', sans-serif", marginBottom: 4 }}>
                    Create Manual Order
                </h1>
                <p style={{ color: 'var(--color-text-muted)', fontSize: 14 }}>
                    Quickly log offline, telephone, or direct showroom orders with source tag &quot;manual&quot;
                </p>
            </div>

            {msg && (
                <div style={{
                    padding: '12px 16px', borderRadius: 'var(--radius-md)', marginBottom: 24, fontSize: 13, fontWeight: 600,
                    display: 'flex', alignItems: 'center', gap: 8,
                    background: msg.type === 'ok' ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)',
                    color: msg.type === 'ok' ? '#22c55e' : '#ef4444',
                    border: `1px solid ${msg.type === 'ok' ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)'}`,
                }}>
                    {msg.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                    {msg.text}
                </div>
            )}

            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                {/* Customer Information */}
                <div style={{
                    background: 'var(--color-bg-secondary)', padding: 24,
                    borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)',
                }}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16, color: 'var(--color-text-primary)' }}>
                        Customer Details
                    </h3>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
                        <div>
                            <label style={labelStyle}>Customer Name *</label>
                            <input
                                type="text"
                                required
                                value={customerName}
                                onChange={e => setCustomerName(e.target.value)}
                                placeholder="Full Name"
                                style={inputStyle}
                            />
                        </div>
                        <div>
                            <label style={labelStyle}>Phone Number *</label>
                            <input
                                type="text"
                                required
                                value={customerPhone}
                                onChange={e => setCustomerPhone(e.target.value)}
                                placeholder="01XXXXXXXXX"
                                style={inputStyle}
                            />
                        </div>
                        <div>
                            <label style={labelStyle}>Email (Optional)</label>
                            <input
                                type="email"
                                value={customerEmail}
                                onChange={e => setCustomerEmail(e.target.value)}
                                placeholder="customer@example.com"
                                style={inputStyle}
                            />
                        </div>
                    </div>
                </div>

                {/* Delivery Information */}
                <div style={{
                    background: 'var(--color-bg-secondary)', padding: 24,
                    borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)',
                }}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16, color: 'var(--color-text-primary)' }}>
                        Shipping Address & Courier
                    </h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                        <div>
                            <label style={labelStyle}>Street Address *</label>
                            <input
                                type="text"
                                required
                                value={addressLine1}
                                onChange={e => setAddressLine1(e.target.value)}
                                placeholder="House / Road / Area"
                                style={inputStyle}
                            />
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                            <div>
                                <label style={labelStyle}>City / District</label>
                                <input
                                    type="text"
                                    value={city}
                                    onChange={e => {
                                        const nextCity = e.target.value;
                                        setCity(nextCity);
                                        if (!shippingEdited) {
                                            setShippingCost(nextCity.toLowerCase().includes('dhaka') ? 60 : 120);
                                        }
                                    }}
                                    placeholder="Dhaka"
                                    style={inputStyle}
                                />
                            </div>
                            <div>
                                <label style={labelStyle}>Preferred Courier</label>
                                <select
                                    value={courierProvider}
                                    onChange={e => setCourierProvider(e.target.value as 'steadfast' | 'pathao' | 'redx' | 'carrybee')}
                                    style={inputStyle}
                                >
                                    <option value="steadfast">Steadfast</option>
                                    <option value="pathao">Pathao</option>
                                    <option value="redx">RedX</option>
                                    <option value="carrybee">Carrybee</option>
                                </select>
                            </div>
                        </div>
                        <div>
                            <label style={labelStyle}>Internal Staff Note</label>
                            <input
                                type="text"
                                value={internalNote}
                                onChange={e => setInternalNote(e.target.value)}
                                placeholder="e.g. Call before delivery, requested Friday delivery"
                                style={inputStyle}
                            />
                        </div>
                    </div>
                </div>

                {/* Items in Order */}
                <div style={{
                    background: 'var(--color-bg-secondary)', padding: 24,
                    borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)',
                }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                        <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                            Order Items
                        </h3>
                        <button
                            type="button"
                            onClick={addItem}
                            style={{
                                display: 'inline-flex', alignItems: 'center', gap: 4,
                                padding: '6px 12px', background: 'var(--color-bg-elevated)',
                                border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
                                color: 'var(--color-accent)', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                            }}
                        >
                            <Plus size={14} /> Add Product
                        </button>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        {items.map((it, idx) => (
                            <div key={idx} style={{
                                display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto',
                                gap: 12, alignItems: 'center', padding: '12px',
                                background: 'var(--color-bg-tertiary)', borderRadius: 'var(--radius-md)',
                            }}>
                                <div>
                                    <label style={labelStyle}>Product</label>
                                    {products.length > 0 ? (
                                        <select
                                            value={it.productId}
                                            onChange={e => handleProductChange(idx, e.target.value)}
                                            style={inputStyle}
                                        >
                                            {products.map(p => (
                                                <option key={p.id} value={p.id}>{p.name}</option>
                                            ))}
                                        </select>
                                    ) : (
                                        <input
                                            type="text"
                                            value={it.productName}
                                            onChange={e => handleItemChange(idx, 'productName', e.target.value)}
                                            placeholder="Product Name"
                                            style={inputStyle}
                                        />
                                    )}
                                </div>
                                <div>
                                    <label style={labelStyle}>Variant / Size</label>
                                    <input
                                        type="text"
                                        value={it.sizeLabel}
                                        onChange={e => handleItemChange(idx, 'sizeLabel', e.target.value)}
                                        placeholder="e.g. 50ml / M"
                                        style={inputStyle}
                                    />
                                </div>
                                <div>
                                    <label style={labelStyle}>Unit Price (৳)</label>
                                    <input
                                        type="number"
                                        min={0}
                                        value={it.unitPrice}
                                        onChange={e => handleItemChange(idx, 'unitPrice', Number(e.target.value))}
                                        style={inputStyle}
                                    />
                                </div>
                                <div>
                                    <label style={labelStyle}>Qty</label>
                                    <input
                                        type="number"
                                        min={1}
                                        value={it.quantity}
                                        onChange={e => handleItemChange(idx, 'quantity', Number(e.target.value))}
                                        style={inputStyle}
                                    />
                                </div>
                                <div style={{ paddingTop: 20 }}>
                                    <button
                                        type="button"
                                        disabled={items.length <= 1}
                                        onClick={() => removeItem(idx)}
                                        style={{
                                            background: 'none', border: 'none',
                                            color: items.length <= 1 ? 'var(--color-text-muted)' : 'var(--color-error)',
                                            cursor: items.length <= 1 ? 'not-allowed' : 'pointer',
                                            padding: 6,
                                        }}
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Summary row */}
                    <div style={{
                        marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--color-border)',
                        display: 'flex', justifyContent: 'flex-end',
                    }}>
                        <div style={{ width: 240, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-text-muted)' }}>
                                <span>Subtotal:</span>
                                <span>৳{subtotal.toLocaleString()}</span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--color-text-muted)' }}>
                                <span>Delivery Fee (৳):</span>
                                <input
                                    type="number"
                                    min="0"
                                    value={shippingCost}
                                    onChange={e => {
                                        setShippingEdited(true);
                                        setShippingCost(Math.max(0, Number(e.target.value) || 0));
                                    }}
                                    style={{
                                        width: 80,
                                        padding: '4px 8px',
                                        textAlign: 'right',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 'var(--radius-sm)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                    }}
                                />
                            </div>
                            <div style={{
                                display: 'flex', justifyContent: 'space-between',
                                fontWeight: 800, fontSize: 16, color: 'var(--color-accent)',
                                borderTop: '1px solid var(--color-border)', paddingTop: 6,
                            }}>
                                <span>Total:</span>
                                <span>৳{total.toLocaleString()} BDT</span>
                            </div>
                        </div>
                    </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
                    <Link
                        href="/admin/orders"
                        style={{
                            padding: '12px 20px', borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--color-border)', background: 'var(--color-bg-secondary)',
                            color: 'var(--color-text-secondary)', textDecoration: 'none', fontSize: 14, fontWeight: 600,
                        }}
                    >
                        Cancel
                    </Link>
                    <button
                        type="submit"
                        disabled={submitting}
                        style={{
                            padding: '12px 28px', borderRadius: 'var(--radius-md)',
                            border: 'none', background: 'var(--color-accent)',
                            color: '#0a0a0b', fontSize: 14, fontWeight: 700, cursor: 'pointer',
                            display: 'inline-flex', alignItems: 'center', gap: 8,
                        }}
                    >
                        {submitting ? (
                            <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Creating Order...</>
                        ) : (
                            'Create Order'
                        )}
                    </button>
                </div>
            </form>
            <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
        </div>
    );
}
