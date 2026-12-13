import React from 'react';
import crypto from 'crypto';
import { requireAdminPageAuth } from '@/lib/serverAuth';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import mongoose from 'mongoose';
import PrintTriggerButton from '@/components/admin/PrintTriggerButton';

export const dynamic = 'force-dynamic';

interface HandoverPrintPageProps {
    searchParams: Promise<{
        ids?: string;
        courier?: string;
    }>;
}

export default async function HandoverPrintPage({ searchParams }: HandoverPrintPageProps) {
    await requireAdminPageAuth('/admin/orders/handover/print');
    const params = await searchParams;
    const rawIds = (params.ids || '').split(',').map(s => s.trim()).filter(Boolean);
    const courier = (params.courier || 'Steadfast').toUpperCase();

    await connectToDatabase();

    const objectIds = rawIds.filter(id => mongoose.Types.ObjectId.isValid(id)).map(id => new mongoose.Types.ObjectId(id));
    const orders = await Order.find({ _id: { $in: objectIds }, isDeleted: { $ne: true } }).sort({ orderNumber: 1 }).lean();

    const totalCod = orders.reduce((sum, o) => sum + (o.total || 0), 0);
    const manifestSuffix = crypto
        .createHash('sha256')
        .update(orders.map(o => String(o._id)).join(',') || 'empty')
        .digest('hex')
        .slice(0, 6)
        .toUpperCase();
    const manifestId = `VC-HM-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${manifestSuffix}`;
    const printedAt = new Date().toLocaleString('en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
    });

    return (
        <div style={{
            maxWidth: 900,
            margin: '0 auto',
            padding: '24px 32px',
            fontFamily: "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif",
            color: '#111827',
            background: '#ffffff',
        }}>
            <style>{`
                @media print {
                    body {
                        margin: 0;
                        background: #fff !important;
                        color: #000 !important;
                    }
                    .no-print {
                        display: none !important;
                    }
                    .page-break {
                        page-break-after: always;
                    }
                }
            `}</style>

            {/* Print Action Bar */}
            <div className="no-print" style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '12px 18px',
                background: '#f3f4f6',
                borderRadius: 8,
                marginBottom: 24,
                border: '1px solid #e5e7eb'
            }}>
                <div>
                    <strong>Courier Dispatch Handover Manifest</strong> &bull; {orders.length} Parcels
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                    <PrintTriggerButton label="Print Manifest (A4)" />
                </div>
            </div>

            {/* Manifest Header */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                borderBottom: '2px solid #111827',
                paddingBottom: 16,
                marginBottom: 20
            }}>
                <div>
                    <h1 style={{ fontSize: 24, fontWeight: 900, margin: 0, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                        VALLEY CENTIA
                    </h1>
                    <div style={{ fontSize: 12, color: '#4b5563', marginTop: 2 }}>
                        Central Fulfillment Warehouse &bull; Order Management System
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, marginTop: 8, color: '#0369a1' }}>
                        PARCEL HANDOVER MANIFEST — {courier}
                    </div>
                </div>

                <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 13, fontWeight: 800, fontFamily: 'monospace' }}>
                        MANIFEST: {manifestId}
                    </div>
                    <div style={{ fontSize: 12, color: '#4b5563', marginTop: 2 }}>
                        Date: {printedAt}
                    </div>
                    <div style={{ fontSize: 12, color: '#4b5563' }}>
                        Partner: <strong>{courier}</strong>
                    </div>
                </div>
            </div>

            {/* Manifest Metrics Cards */}
            <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 12,
                marginBottom: 20
            }}>
                <div style={{ border: '1px solid #e5e7eb', borderRadius: 6, padding: '10px 14px', background: '#f9fafb' }}>
                    <span style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', display: 'block' }}>TOTAL PARCELS</span>
                    <strong style={{ fontSize: 18, color: '#111827' }}>{orders.length}</strong>
                </div>
                <div style={{ border: '1px solid #e5e7eb', borderRadius: 6, padding: '10px 14px', background: '#f9fafb' }}>
                    <span style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', display: 'block' }}>TOTAL COD TO COLLECT</span>
                    <strong style={{ fontSize: 18, color: '#059669' }}>৳{totalCod.toLocaleString()}</strong>
                </div>
                <div style={{ border: '1px solid #e5e7eb', borderRadius: 6, padding: '10px 14px', background: '#f9fafb' }}>
                    <span style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', display: 'block' }}>HANDOVER STATUS</span>
                    <strong style={{ fontSize: 14, color: '#2563eb' }}>READY FOR DISPATCH</strong>
                </div>
            </div>

            {/* Parcel Breakdown Table */}
            <table style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 11,
                textAlign: 'left',
                marginBottom: 36
            }}>
                <thead>
                    <tr style={{ background: '#f3f4f6', borderTop: '1px solid #111827', borderBottom: '1px solid #111827' }}>
                        <th style={{ padding: '8px 10px', width: 36 }}>SL</th>
                        <th style={{ padding: '8px 10px' }}>ORDER #</th>
                        <th style={{ padding: '8px 10px' }}>CONSIGNMENT / TRACKING</th>
                        <th style={{ padding: '8px 10px' }}>CUSTOMER & PHONE</th>
                        <th style={{ padding: '8px 10px' }}>DESTINATION</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right' }}>COD AMOUNT</th>
                        <th style={{ padding: '8px 10px', textAlign: 'center', width: 60 }}>CHECK</th>
                    </tr>
                </thead>
                <tbody>
                    {orders.map((o, idx) => (
                        <tr key={String(o._id)} style={{ borderBottom: '1px solid #e5e7eb' }}>
                            <td style={{ padding: '8px 10px', color: '#6b7280' }}>{idx + 1}</td>
                            <td style={{ padding: '8px 10px', fontWeight: 800 }}>#{o.orderNumber}</td>
                            <td style={{ padding: '8px 10px', fontFamily: 'monospace' }}>
                                {o.courier?.consignmentId || o.trackingNumber || '-'}
                            </td>
                            <td style={{ padding: '8px 10px' }}>
                                <div style={{ fontWeight: 600 }}>{o.shippingName || 'Customer'}</div>
                                <div style={{ fontFamily: 'monospace', color: '#4b5563' }}>{o.shippingPhone}</div>
                            </td>
                            <td style={{ padding: '8px 10px', color: '#4b5563' }}>
                                {o.shippingCity || o.shippingAddressLine1 || 'Dhaka'}
                            </td>
                            <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800 }}>
                                ৳{o.total?.toLocaleString()}
                            </td>
                            <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                                <div style={{ width: 14, height: 14, border: '1px solid #9ca3af', margin: '0 auto' }} />
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>

            {/* Signature & Legal Handover Block */}
            <div style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 40,
                marginTop: 40,
                paddingTop: 20,
                borderTop: '1px dashed #d1d5db'
            }}>
                <div>
                    <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 40 }}>
                        Handed Over By (ValleyCentia Warehouse Officer):
                    </div>
                    <div style={{ borderBottom: '1px solid #111827', width: '80%', marginBottom: 6 }} />
                    <div style={{ fontSize: 11, color: '#6b7280' }}>
                        Officer Signature & Timestamp
                    </div>
                </div>

                <div>
                    <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 40 }}>
                        Received By ({courier} Representative / Rider):
                    </div>
                    <div style={{ borderBottom: '1px solid #111827', width: '80%', marginBottom: 6 }} />
                    <div style={{ fontSize: 11, color: '#6b7280' }}>
                        Rider Name, Contact Number & Signature
                    </div>
                </div>
            </div>
        </div>
    );
}
