'use client';

import React, { useEffect, useState, use } from 'react';
import Link from 'next/link';
import { ArrowLeft, Printer, Loader2, AlertCircle, MapPin, CreditCard, Phone, Tag } from 'lucide-react';
import { getOrdersForPrint, AdminOrderDetail } from '@/lib/db/omsQueries';
import InvoiceBarcode from '@/components/admin/InvoiceBarcode';

export default function BatchPrintInvoicesPage({
    searchParams,
}: {
    searchParams: Promise<{ ids?: string }>;
}) {
    const resolvedParams = use(searchParams);
    const idsString = resolvedParams?.ids || '';
    const [orders, setOrders] = useState<AdminOrderDetail[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        async function loadInvoices() {
            setLoading(true);
            try {
                const ids = idsString.split(',').map(s => s.trim()).filter(Boolean);
                if (ids.length > 0) {
                    const data = await getOrdersForPrint(ids);
                    setOrders(data);
                }
            } catch (err) {
                console.error('Failed to load batch print orders:', err);
            } finally {
                setLoading(false);
            }
        }
        loadInvoices();
    }, [idsString]);

    if (loading) {
        return (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: 12 }}>
                <Loader2 size={32} style={{ color: 'var(--color-accent)', animation: 'spin 1s linear infinite' }} />
                <p style={{ color: 'var(--color-text-muted)', fontSize: 14 }}>Preparing invoices for print...</p>
                <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
            </div>
        );
    }

    if (orders.length === 0) {
        return (
            <div style={{ padding: 40, textAlign: 'center' }}>
                <AlertCircle size={40} style={{ color: 'var(--color-error)', marginBottom: 16 }} />
                <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 8 }}>No Orders Selected</h2>
                <p style={{ color: 'var(--color-text-muted)', marginBottom: 20 }}>Please select at least one order from the orders table to print invoices.</p>
                <Link href="/admin/orders" style={{ color: 'var(--color-accent)', textDecoration: 'none', fontWeight: 600 }}>
                    &larr; Back to Orders
                </Link>
            </div>
        );
    }

    return (
        <div style={{ paddingBottom: 60 }}>
            {/* Top Toolbar (Hidden on print) */}
            <div className="no-print" style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                marginBottom: 24, padding: '16px 20px', background: 'var(--color-bg-secondary)',
                borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', flexWrap: 'wrap', gap: 12
            }}>
                <Link href="/admin/orders" style={{
                    display: 'inline-flex', alignItems: 'center', gap: 6,
                    color: 'var(--color-text-secondary)', textDecoration: 'none',
                    fontSize: 13, fontWeight: 600,
                }}>
                    <ArrowLeft size={14} /> Back to Orders
                </Link>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <span style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                        <strong>{orders.length}</strong> {orders.length === 1 ? 'invoice' : 'invoices'} ready
                    </span>
                    <button
                        onClick={() => window.print()}
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: 8,
                            padding: '10px 18px', background: 'var(--color-accent)', color: '#0a0a0b',
                            borderRadius: 'var(--radius-md)', border: 'none', fontSize: 13, fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        <Printer size={16} /> Print All ({orders.length})
                    </button>
                </div>
            </div>

            {/* Invoices List */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 40, alignItems: 'center' }}>
                {orders.map((order, idx) => {
                    const orderDate = new Date(order.created_at).toLocaleDateString('en-US', {
                        year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'
                    });

                    return (
                        <div
                            key={order.id}
                            className={`invoice-card ${idx < orders.length - 1 ? 'page-break' : ''}`}
                            style={{
                                width: '100%',
                                maxWidth: '720px',
                                background: '#ffffff',
                                borderRadius: '16px',
                                boxShadow: '0 4px 20px rgba(0,0,0,0.05)',
                                border: '1px solid #e5e7eb',
                                overflow: 'hidden',
                                color: '#1f2937'
                            }}
                        >
                            {/* Header */}
                            <div style={{
                                padding: '32px',
                                borderBottom: '1px solid #f3f4f6',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'flex-start',
                            }}>
                                <div>
                                    <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: '24px', fontWeight: 800, color: '#111827', letterSpacing: '-0.5px' }}>
                                        VALLEY<span style={{ color: '#c9a96e' }}>CENTIA</span>
                                    </div>
                                    <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '4px', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.5px' }}>Order Invoice</div>
                                </div>
                                <div style={{ textAlign: 'right' }}>
                                    <div style={{ fontSize: '10px', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '1px' }}>Order ID</div>
                                    <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: '18px', fontWeight: 800, color: '#111827', marginTop: '2px' }}>
                                        #{order.order_number}
                                    </div>
                                    <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>Date: {orderDate}</div>
                                </div>
                            </div>

                            {/* Scannable Barcode Strip */}
                            <div style={{
                                padding: '14px 32px',
                                background: '#ffffff',
                                borderBottom: '1px solid #f3f4f6',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: 16
                            }}>
                                <InvoiceBarcode
                                    value={order.order_number}
                                    label="ValleyCentia Invoice Barcode"
                                />
                                {order.courier?.consignmentId && (
                                    <InvoiceBarcode
                                        value={order.courier.consignmentId}
                                        label={`${(order.courier.provider || 'Courier').toUpperCase()} Consignment Barcode`}
                                    />
                                )}
                            </div>

                            {/* Meta info row: Payment and Status */}
                            <div style={{
                                padding: '16px 32px',
                                background: '#f9fafb',
                                borderBottom: '1px solid #f3f4f6',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: 12
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <CreditCard size={15} color="#6b7280" />
                                    <span style={{ fontSize: '13px', fontWeight: 600, color: '#4b5563' }}>Payment Method:</span>
                                    <span style={{ fontSize: '13px', fontWeight: 700, color: '#111827', textTransform: 'uppercase' }}>
                                        {order.payment_method || 'COD'}
                                    </span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <span style={{ fontSize: '13px', fontWeight: 600, color: '#4b5563' }}>Status:</span>
                                    <span style={{
                                        display: 'inline-flex',
                                        padding: '4px 10px',
                                        borderRadius: '9999px',
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        textTransform: 'uppercase',
                                        background: order.status === 'delivered' ? 'rgba(34, 197, 94, 0.1)' : 'rgba(201, 169, 110, 0.15)',
                                        color: order.status === 'delivered' ? '#22c55e' : '#a88a50'
                                    }}>
                                        {order.status.replace(/_/g, ' ')}
                                    </span>
                                </div>
                            </div>

                            {/* Address section */}
                            <div style={{
                                padding: '24px 32px',
                                borderBottom: '1px solid #f3f4f6',
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr',
                                gap: 24
                            }}>
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                                        <MapPin size={14} color="#c9a96e" />
                                        <span style={{ fontSize: '11px', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Delivery Destination</span>
                                    </div>
                                    <div style={{ fontSize: '14px', fontWeight: 700, color: '#111827', marginBottom: 4 }}>
                                        {order.shipping_name || 'N/A'}
                                    </div>
                                    <div style={{ fontSize: '13px', color: '#4b5563', lineHeight: '1.5' }}>
                                        {order.shipping_address_line_1}
                                        {order.shipping_address_line_2 ? `, ${order.shipping_address_line_2}` : ''}
                                        <br />
                                        {order.shipping_city}, {order.shipping_state || ''} {order.shipping_postal_code || ''}
                                        <br />
                                        {order.shipping_country}
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 8, fontSize: '12px', color: '#6b7280' }}>
                                        <Phone size={12} /> {order.shipping_phone || 'N/A'}
                                    </div>
                                </div>

                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                                        <CreditCard size={14} color="#c9a96e" />
                                        <span style={{ fontSize: '11px', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Billing Address</span>
                                    </div>
                                    <div style={{ fontSize: '14px', fontWeight: 700, color: '#111827', marginBottom: 4 }}>
                                        {order.billing_name || order.shipping_name || 'N/A'}
                                    </div>
                                    <div style={{ fontSize: '13px', color: '#4b5563', lineHeight: '1.5' }}>
                                        {order.billing_address_line_1 || order.shipping_address_line_1}
                                        <br />
                                        {order.billing_city || order.shipping_city}, {order.billing_state || order.shipping_state || ''}
                                        <br />
                                        {order.billing_country || order.shipping_country}
                                    </div>
                                </div>
                            </div>

                            {/* Items table */}
                            <div style={{ padding: '0 32px' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                    <thead>
                                        <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
                                            <th style={{ textAlign: 'left', padding: '16px 0', fontSize: '11px', textTransform: 'uppercase', color: '#9ca3af', letterSpacing: '0.5px', fontWeight: 700 }}>Item</th>
                                            <th style={{ textAlign: 'center', padding: '16px 0', fontSize: '11px', textTransform: 'uppercase', color: '#9ca3af', letterSpacing: '0.5px', fontWeight: 700 }}>Size</th>
                                            <th style={{ textAlign: 'center', padding: '16px 0', fontSize: '11px', textTransform: 'uppercase', color: '#9ca3af', letterSpacing: '0.5px', fontWeight: 700 }}>Qty</th>
                                            <th style={{ textAlign: 'right', padding: '16px 0', fontSize: '11px', textTransform: 'uppercase', color: '#9ca3af', letterSpacing: '0.5px', fontWeight: 700 }}>Price</th>
                                            <th style={{ textAlign: 'right', padding: '16px 0', fontSize: '11px', textTransform: 'uppercase', color: '#9ca3af', letterSpacing: '0.5px', fontWeight: 700 }}>Total</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {order.order_items.map((item) => (
                                            <tr key={item.id} style={{ borderBottom: '1px solid #f9fafb' }}>
                                                <td style={{ padding: '14px 0' }}>
                                                    <div style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>{item.product_name}</div>
                                                </td>
                                                <td style={{ textAlign: 'center', padding: '14px 0', fontSize: '12px', color: '#6b7280' }}>
                                                    {item.size_label || '-'}
                                                </td>
                                                <td style={{ textAlign: 'center', padding: '14px 0', fontSize: '13px', fontWeight: 600, color: '#111827' }}>
                                                    {item.quantity}
                                                </td>
                                                <td style={{ textAlign: 'right', padding: '14px 0', fontSize: '13px', color: '#4b5563' }}>
                                                    ৳{item.unit_price.toLocaleString()}
                                                </td>
                                                <td style={{ textAlign: 'right', padding: '14px 0', fontSize: '13px', fontWeight: 700, color: '#111827' }}>
                                                    ৳{item.total_price.toLocaleString()}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Summary */}
                            <div style={{ padding: '24px 32px', background: '#f9fafb', display: 'flex', justifyContent: 'flex-end' }}>
                                <div style={{ width: '280px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#4b5563' }}>
                                        <span>Subtotal</span>
                                        <span>৳{order.subtotal.toLocaleString()}</span>
                                    </div>
                                    {order.discount_amount > 0 && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#ef4444' }}>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                                <Tag size={12} /> Discount
                                            </span>
                                            <span>-৳{order.discount_amount.toLocaleString()}</span>
                                        </div>
                                    )}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#4b5563' }}>
                                        <span>Delivery Fee</span>
                                        <span>৳{order.shipping_cost.toLocaleString()}</span>
                                    </div>
                                    {order.tax > 0 && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#4b5563' }}>
                                            <span>Tax</span>
                                            <span>৳{order.tax.toLocaleString()}</span>
                                        </div>
                                    )}
                                    <div style={{
                                        display: 'flex', justifyContent: 'space-between',
                                        fontSize: '16px', fontWeight: 800, color: '#111827',
                                        borderTop: '1px solid #e5e7eb', paddingTop: '10px', marginTop: '4px'
                                    }}>
                                        <span>Grand Total</span>
                                        <span style={{ color: '#a88a50' }}>৳{order.total.toLocaleString()} {order.currency}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>

            <style>{`
                @media print {
                    .no-print, aside, nav, header {
                        display: none !important;
                    }
                    body {
                        background: #ffffff !important;
                        color: #000000 !important;
                    }
                    .invoice-card {
                        box-shadow: none !important;
                        border: none !important;
                        max-width: 100% !important;
                        width: 100% !important;
                    }
                    .page-break {
                        page-break-after: always !important;
                        break-after: page !important;
                    }
                }
            `}</style>
        </div>
    );
}
