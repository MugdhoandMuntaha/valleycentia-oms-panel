'use client';

import React, { useEffect, useState, use } from 'react';
import Link from 'next/link';
import { AlertCircle, Loader2 } from 'lucide-react';
import { getAdminOrderById, AdminOrderDetail } from '@/lib/db/omsQueries';
import OmsOrderInvoice from '@/components/admin/OmsOrderInvoice';

export default function OrderInvoicePage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const [order, setOrder] = useState<AdminOrderDetail | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        async function loadOrder() {
            setLoading(true);
            try {
                const data = await getAdminOrderById(id);
                if (data) {
                    setOrder(data);
                }
            } catch (err) {
                console.error('Error fetching order detail for invoice:', err);
            } finally {
                setLoading(false);
            }
        }
        loadOrder();
    }, [id]);

    if (loading) {
        return (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
                <Loader2 size={32} style={{ color: 'var(--color-accent)', animation: 'spin 1s linear infinite' }} />
                <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
            </div>
        );
    }

    if (!order) {
        return (
            <div style={{ padding: 40, textAlign: 'center' }}>
                <AlertCircle size={40} style={{ color: 'var(--color-error)', marginBottom: 16 }} />
                <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 8 }}>Order Not Found</h2>
                <p style={{ color: 'var(--color-text-muted)', marginBottom: 20 }}>The order you are requesting an invoice for does not exist.</p>
                <Link href="/admin/orders" style={{ color: 'var(--color-accent)', textDecoration: 'none', fontWeight: 600 }}>
                    &larr; Back to Orders
                </Link>
            </div>
        );
    }

    return (
        <div style={{ paddingBottom: 60 }}>
            <OmsOrderInvoice
                order={order}
                mode="standalone"
                backHref={`/admin/orders/${order.id}`}
            />
        </div>
    );
}
