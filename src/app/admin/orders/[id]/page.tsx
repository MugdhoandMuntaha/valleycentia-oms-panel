'use client';

import React, { useCallback, useEffect, useState, use } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
    ArrowLeft, Loader2, CheckCircle2, AlertCircle, Clock, Truck, ShieldAlert,
    User, Calendar, Edit3, Send, Check, AlertTriangle, Printer,
    ExternalLink, RefreshCw, ChevronDown, ChevronUp, Copy, MessageSquare, Bell
} from 'lucide-react';
import {
    getAdminOrderById, updateOrderStatus, undoOrderStatus, updateOrderPaymentStatus,
    updateOrderTracking, AdminOrderDetail, getCourierEventsForOrder,
    bookCourier, syncCourierStatus, AdminCourierEventItem,
    getOrderNotificationLogs, resendOrderNotification, NotificationLogDto,
    recordOrderActivity, getOrderCatalogProductsForEdit, updateAdminOrderItems
} from '@/lib/db/omsQueries';
import { useAuth } from '@/lib/AuthContext';
import type { StatusUndoDescriptor } from '@/lib/constants/statusUndo';
import { StatusUndoToast } from '@/components/admin/StatusUndoToast';
import OmsOrderInvoice from '@/components/admin/OmsOrderInvoice';
import OrderItemsEditorCard from '@/components/admin/OrderItemsEditorCard';
import { VALID_ORDER_TRANSITIONS } from '@/lib/constants/orderTransitions';

export default function AdminOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const router = useRouter();
    const { role, permissions } = useAuth();
    const canEditItems =
        role === 'admin' ||
        role === 'superadmin' ||
        permissions.includes('oms:all_orders') ||
        permissions.includes('orders:edit_items');
    const [order, setOrder] = useState<AdminOrderDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [updatingStatus, setUpdatingStatus] = useState(false);
    const [updatingPayment, setUpdatingPayment] = useState(false);
    const [updatingTracking, setUpdatingTracking] = useState(false);

    // Form states
    const [status, setStatus] = useState('');
    const [statusNote, setStatusNote] = useState('');
    const [paymentStatus, setPaymentStatus] = useState('');
    const [trackingNumber, setTrackingNumber] = useState('');
    const [trackingUrl, setTrackingUrl] = useState('');
    const [estimatedDelivery, setEstimatedDelivery] = useState('');

    // Courier logistics states
    const [courierEvents, setCourierEvents] = useState<AdminCourierEventItem[]>([]);
    const [showEvents, setShowEvents] = useState(false);
    const [syncingCourier, setSyncingCourier] = useState(false);
    const [bookingCourierLoading, setBookingCourierLoading] = useState(false);
    const [selectedProvider, setSelectedProvider] = useState<'steadfast' | 'pathao' | 'redx' | 'carrybee'>('steadfast');
    const [bookingNote, setBookingNote] = useState('');
    const [copiedConsignment, setCopiedConsignment] = useState(false);

    // Notification states
    const [notificationLogs, setNotificationLogs] = useState<NotificationLogDto[]>([]);
    const [resendingLogId, setResendingLogId] = useState<string | null>(null);

    const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
    const [undoItem, setUndoItem] = useState<StatusUndoDescriptor | null>(null);
    const [undoLoading, setUndoLoading] = useState(false);

    // Collapsible right-sidebar panels & Order Actions sub-accordions
    const [openSections, setOpenSections] = useState({
        courierLogistics: true,
        orderActions: true,
        statusSection: false,
        paymentSection: false,
        trackingSection: false,
        notifications: false,
        timeline: false,
    });
    const toggleSection = (key: keyof typeof openSections) => {
        setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    const loadNotificationLogs = useCallback(async () => {
        try {
            const logs = await getOrderNotificationLogs(id);
            setNotificationLogs(logs);
        } catch (err) {
            console.error('Error fetching notification logs:', err);
        }
    }, [id]);

    const loadCourierEvents = useCallback(async () => {
        try {
            const evts = await getCourierEventsForOrder(id);
            setCourierEvents(evts);
        } catch (err) {
            console.error('Error fetching courier events:', err);
        }
    }, [id]);

    const loadOrder = useCallback(async () => {
        setLoading(true);
        try {
            const data = await getAdminOrderById(id);
            if (data) {
                setOrder(data);
                setStatus(data.status);
                setPaymentStatus(data.payment_status);
                setTrackingNumber(data.tracking_number || '');
                setTrackingUrl(data.tracking_url || '');
                setEstimatedDelivery(data.estimated_delivery ? data.estimated_delivery.split('T')[0] : '');
            }
        } catch (err) {
            console.error('Error fetching order detail:', err);
        } finally {
            setLoading(false);
        }
    }, [id]);

    useEffect(() => {
        loadOrder();
        loadCourierEvents();
        loadNotificationLogs();
    }, [loadOrder, loadCourierEvents, loadNotificationLogs]);

    async function handleResend(logId: string) {
        if (!window.confirm('Resend this notification to the customer? This will bypass deduplication once.')) {
            return;
        }
        setResendingLogId(logId);
        try {
            const res = await resendOrderNotification(logId);
            if (res.success) {
                showFlash('ok', 'Notification resent successfully.');
                await loadNotificationLogs();
                await loadOrder();
            } else {
                showFlash('err', res.error || 'Failed to resend notification.');
            }
        } catch (err) {
            showFlash('err', err instanceof Error ? err.message : 'Error resending notification');
        } finally {
            setResendingLogId(null);
        }
    }

    function handleWhatsAppClick() {
        if (!order?.shipping_phone) return;
        const digits = order.shipping_phone.replace(/\D/g, '');
        let normalized = digits;
        if (normalized.startsWith('0')) normalized = '88' + normalized;
        else if (!normalized.startsWith('88')) normalized = '880' + normalized;

        const text = encodeURIComponent(
            `Hello ${order.shipping_name || 'Customer'}, this is ValleyCentia regarding your order #${order.order_number}.`
        );
        recordOrderActivity(id, 'whatsapp_click', `Opened WhatsApp chat with +${normalized}`).catch(() => {});
        window.open(`https://wa.me/${normalized}?text=${text}`, '_blank', 'noopener,noreferrer');
    }

    const handleSyncCourier = async () => {
        setSyncingCourier(true);
        try {
            const res = await syncCourierStatus([id]);
            if (res.results[0]?.changed) {
                showFlash('ok', `Courier status updated: ${res.results[0].status}`);
            } else if (res.results[0]?.error) {
                showFlash('err', res.results[0].error);
            } else {
                showFlash('ok', 'Courier status is up to date.');
            }
            await loadOrder();
            await loadCourierEvents();
        } catch {
            showFlash('err', 'Failed to sync with courier');
        } finally {
            setSyncingCourier(false);
        }
    };

    const handleBookCourier = async (e: React.FormEvent) => {
        e.preventDefault();
        setBookingCourierLoading(true);
        try {
            const res = await bookCourier(id, selectedProvider, {
                specialInstruction: bookingNote,
            });
            if (res.success) {
                showFlash('ok', `Booked with ${selectedProvider.toUpperCase()} (Consignment: ${res.consignmentId})`);
                await loadOrder();
                await loadCourierEvents();
            } else {
                showFlash('err', res.error || 'Courier booking failed');
            }
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Booking failed';
            showFlash('err', message);
        } finally {
            setBookingCourierLoading(false);
        }
    };

    const showFlash = (type: 'ok' | 'err', text: string) => {
        setMsg({ type, text });
        setTimeout(() => setMsg(null), 4000);
    };

    const handleStatusUpdate = async (e: React.FormEvent) => {
        e.preventDefault();
        setUpdatingStatus(true);
        try {
            const res = await updateOrderStatus(id, status, statusNote);
            if (res.error) {
                showFlash('err', res.error);
            } else {
                showFlash('ok', 'Order status updated successfully!');
                setStatusNote('');
                if (res.undo) {
                    setUndoItem(res.undo);
                }
                await loadOrder();
                await loadNotificationLogs();
            }
        } catch (err) {
            showFlash('err', 'Failed to update order status');
        } finally {
            setUpdatingStatus(false);
        }
    };

    const handleQuickStatusAction = async (target: string) => {
        setUpdatingStatus(true);
        try {
            const res = await updateOrderStatus(id, target, statusNote || undefined);
            if (res.error) {
                showFlash('err', res.error);
            } else {
                showFlash('ok', `Order status updated to ${target.replace(/_/g, ' ')}.`);
                setStatusNote('');
                if (res.undo) {
                    setUndoItem(res.undo);
                }
                await loadOrder();
                await loadNotificationLogs();
            }
        } catch {
            showFlash('err', 'Failed to update order status');
        } finally {
            setUpdatingStatus(false);
        }
    };

    const handleUndoStatus = async () => {
        if (!undoItem || undoLoading) return;
        setUndoLoading(true);
        try {
            const res = await undoOrderStatus(
                undoItem.orderId,
                undoItem.newStatus,
                undoItem.previousStatus,
                undoItem.historyEntryId
            );
            if (res.error) {
                showFlash('err', res.error);
            } else {
                showFlash('ok', `Order status restored back to ${undoItem.previousStatus.replace(/_/g, ' ')}.`);
                await loadOrder();
                await loadNotificationLogs();
            }
            setUndoItem(null);
        } catch (err: unknown) {
            showFlash('err', err instanceof Error ? err.message : 'Failed to undo order status');
            setUndoItem(null);
        } finally {
            setUndoLoading(false);
        }
    };

    const handlePaymentUpdate = async (e: React.FormEvent) => {
        e.preventDefault();
        setUpdatingPayment(true);
        try {
            const res = await updateOrderPaymentStatus(id, paymentStatus);
            if (res.error) {
                showFlash('err', res.error);
            } else {
                showFlash('ok', 'Payment status updated successfully!');
                await loadOrder();
                await loadNotificationLogs();
            }
        } catch (err) {
            showFlash('err', 'Failed to update payment status');
        } finally {
            setUpdatingPayment(false);
        }
    };

    const handleTrackingUpdate = async (e: React.FormEvent) => {
        e.preventDefault();
        setUpdatingTracking(true);
        try {
            const res = await updateOrderTracking(id, {
                trackingNumber,
                trackingUrl,
                estimatedDelivery
            });
            if (res.error) {
                showFlash('err', res.error);
            } else {
                showFlash('ok', 'Tracking details updated successfully!');
                await loadOrder();
                await loadNotificationLogs();
            }
        } catch (err) {
            showFlash('err', 'Failed to update tracking details');
        } finally {
            setUpdatingTracking(false);
        }
    };

    // Styling helpers
    const getStatusStyle = (orderStatus: string) => {
        switch (orderStatus) {
            case 'delivered':
                return { bg: 'rgba(34, 197, 94, 0.1)', color: '#22c55e', label: 'Delivered', icon: CheckCircle2 };
            case 'partial_delivered':
                return { bg: 'rgba(16, 185, 129, 0.1)', color: '#10b981', label: 'Partial Delivered', icon: CheckCircle2 };
            case 'shipped':
            case 'in_transit':
                return { bg: 'rgba(99, 102, 241, 0.1)', color: '#6366f1', label: orderStatus === 'in_transit' ? 'In Transit' : 'Shipped', icon: Truck };
            case 'courier_hold':
                return { bg: 'rgba(139, 92, 246, 0.1)', color: '#8b5cf6', label: 'Courier Hold', icon: Truck };
            case 'confirmed':
                return { bg: 'rgba(59, 130, 246, 0.12)', color: '#3b82f6', label: 'Confirmed', icon: CheckCircle2 };
            case 'processing':
                return { bg: 'rgba(20, 184, 166, 0.1)', color: '#14b8a6', label: 'Processing', icon: RefreshCw };
            case 'on_hold':
                return { bg: 'rgba(249, 115, 22, 0.1)', color: '#f97316', label: 'On Hold', icon: Clock };
            case 'scheduled':
                return { bg: 'rgba(6, 182, 212, 0.1)', color: '#06b6d4', label: 'Scheduled', icon: Calendar };
            case 'pending':
                return { bg: 'rgba(245, 158, 11, 0.12)', color: '#f59e0b', label: 'Pending', icon: Clock };
            case 'partial_return':
                return { bg: 'rgba(225, 29, 72, 0.12)', color: '#e11d48', label: 'Partial Return', icon: AlertCircle };
            case 'paid_return':
                return { bg: 'rgba(219, 39, 119, 0.14)', color: '#db2777', label: 'Paid Return', icon: AlertCircle };
            case 'returning':
            case 'return_received':
            case 'return_missing':
                return { bg: 'rgba(244, 63, 94, 0.1)', color: '#f43f5e', label: orderStatus.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), icon: AlertCircle };
            case 'cancelled':
                return { bg: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', label: 'Cancelled', icon: ShieldAlert };
            default:
                return { bg: 'rgba(156, 163, 175, 0.1)', color: '#9ca3af', label: orderStatus.replace(/_/g, ' '), icon: AlertCircle };
        }
    };

    const getPaymentStatusStyle = (status: string) => {
        switch (status) {
            case 'paid':
            case 'captured':
                return { bg: 'rgba(34, 197, 94, 0.1)', color: '#22c55e', label: 'Paid' };
            case 'refunded':
                return { bg: 'rgba(168, 85, 247, 0.1)', color: '#a855f7', label: 'Refunded' };
            case 'failed':
                return { bg: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', label: 'Failed' };
            default:
                return { bg: 'var(--color-badge-gold-bg)', color: 'var(--color-badge-gold-text)', label: status };
        }
    };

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
                <p style={{ color: 'var(--color-text-muted)', marginBottom: 20 }}>The order you are searching for does not exist in the database.</p>
                <Link href="/admin/orders" style={{ color: 'var(--color-accent)', textDecoration: 'none', fontWeight: 600 }}>
                    &larr; Back to Orders
                </Link>
            </div>
        );
    }

    const oStatus = getStatusStyle(order.status);
    const pStatus = getPaymentStatusStyle(order.payment_status);
    const StatusIcon = oStatus.icon;

    return (
        <div style={{ paddingBottom: 80 }}>
            {/* Back to list */}
            <Link className="no-print" href="/admin/orders" style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                color: 'var(--color-text-secondary)', textDecoration: 'none',
                fontSize: 13, fontWeight: 600, marginBottom: 20, transition: 'color var(--transition-fast)'
            }}>
                <ArrowLeft size={14} /> Back to Orders
            </Link>

            {/* Flash Messages */}
            {msg && (
                <div className="no-print" style={{
                    padding: '12px 16px', borderRadius: 8, marginBottom: 20, fontSize: 13, fontWeight: 500,
                    display: 'flex', alignItems: 'center', gap: 8,
                    background: msg.type === 'ok' ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)',
                    color: msg.type === 'ok' ? '#22c55e' : '#ef4444',
                    border: `1px solid ${msg.type === 'ok' ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)'}`,
                }}>
                    {msg.type === 'ok' ? <Check size={14} /> : <AlertTriangle size={14} />} {msg.text}
                </div>
            )}

            {/* Title Block */}
            <div className="no-print" style={{
                display: 'flex', flexWrap: 'wrap', gap: 16, justifyContent: 'space-between',
                alignItems: 'center', marginBottom: 28, borderBottom: '1px solid var(--color-border)',
                paddingBottom: 24
            }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <h1 style={{ fontSize: 28, fontWeight: 800, fontFamily: "'Outfit', sans-serif" }}>
                            Order #{order.order_number}
                        </h1>
                        <span style={{
                            display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '5px 12px',
                            borderRadius: '9999px', fontSize: 12, fontWeight: 600, background: oStatus.bg, color: oStatus.color
                        }}>
                            <StatusIcon size={12} />
                            {oStatus.label}
                        </span>
                        <span style={{
                            display: 'inline-flex', padding: '5px 12px', borderRadius: '9999px',
                            fontSize: 12, fontWeight: 600, background: pStatus.bg, color: pStatus.color
                        }}>
                            {pStatus.label}
                        </span>
                    </div>
                    <p style={{ color: 'var(--color-text-muted)', fontSize: 13, marginTop: 4 }}>
                        Placed on {new Date(order.created_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
                    </p>
                </div>
                
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {order.shipping_phone && (
                        <button
                            type="button"
                            onClick={handleWhatsAppClick}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '10px 16px',
                                background: 'rgba(34, 197, 94, 0.15)',
                                color: '#22c55e',
                                border: '1.5px solid rgba(34, 197, 94, 0.3)',
                                borderRadius: 'var(--radius-md)',
                                fontSize: 13,
                                fontWeight: 700,
                                cursor: 'pointer',
                            }}
                        >
                            <MessageSquare size={15} />
                            WhatsApp
                        </button>
                    )}

                    <Link
                        href={`/admin/orders/${order.id}/invoice`}
                        target="_blank"
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 8,
                            padding: '10px 18px',
                            background: 'var(--color-bg-secondary)',
                            border: '1.5px solid var(--color-border)',
                            borderRadius: 'var(--radius-md)',
                            color: 'var(--color-text-primary)',
                            fontSize: 13,
                            fontWeight: 700,
                            textDecoration: 'none',
                            transition: 'all var(--transition-fast)',
                            cursor: 'pointer'
                        }}
                    >
                        <Printer size={15} color="var(--color-accent)" />
                        Print/View Invoice
                    </Link>
                </div>
            </div>

            {/* Delivery Lifecycle Pipeline Strip */}
            {(() => {
                const s = (order.status || 'pending').toLowerCase();
                const isCancelled = s === 'cancelled' || s === 'failed';
                const reachedOrder = ['pending', 'confirmed', 'processing', 'shipped', 'in_transit', 'delivered'];
                const currentIdx = reachedOrder.indexOf(
                    s === 'on_hold' || s === 'scheduled' || s === 'incomplete'
                        ? 'pending'
                        : s === 'courier_hold'
                            ? 'in_transit'
                            : s === 'partial_delivered'
                                ? 'delivered'
                                : s
                );
                const histSet = new Set((order.status_history || []).map((h) => (h.status || '').toLowerCase()));
                const pipeline = [
                    { key: 'placed', label: 'Order Placed', done: true, cancel: false },
                    { key: 'pending', label: 'Pending', done: true, cancel: false },
                    {
                        key: 'decision',
                        label: isCancelled ? 'Cancelled' : currentIdx >= 1 || histSet.has('confirmed') ? 'Confirmed' : 'Confirmed / Cancelled',
                        done: !isCancelled && (currentIdx >= 1 || histSet.has('confirmed')),
                        cancel: isCancelled,
                    },
                    { key: 'processing', label: 'Processing', done: !isCancelled && (currentIdx >= 2 || histSet.has('processing')), cancel: false },
                    { key: 'shipped', label: 'Shipped', done: !isCancelled && (currentIdx >= 3 || histSet.has('shipped')), cancel: false },
                    { key: 'in_transit', label: 'In Transit', done: !isCancelled && (currentIdx >= 4 || histSet.has('in_transit')), cancel: false },
                    { key: 'delivered', label: 'Delivered', done: !isCancelled && (currentIdx >= 5 || histSet.has('delivered')), cancel: false },
                ];
                return (
                    <div className="no-print" style={{ ...panelStyle, marginBottom: 24, padding: '16px 20px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
                            {pipeline.map((stage, idx) => (
                                <React.Fragment key={stage.key}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <span style={{
                                            width: 22, height: 22, borderRadius: '50%',
                                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                            fontSize: 11, fontWeight: 800,
                                            background: stage.cancel ? 'rgba(239,68,68,0.18)' : stage.done ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
                                            color: stage.cancel ? '#ef4444' : stage.done ? '#0a0a0b' : 'var(--color-text-muted)',
                                            border: stage.cancel ? '1px solid rgba(239,68,68,0.5)' : stage.done ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                                        }}>
                                            {stage.cancel ? '×' : stage.done ? '✓' : idx + 1}
                                        </span>
                                        <span style={{
                                            fontSize: 12,
                                            fontWeight: stage.done || stage.cancel ? 700 : 500,
                                            color: stage.cancel ? '#ef4444' : stage.done ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                                        }}>
                                            {stage.label}
                                        </span>
                                    </div>
                                    {idx < pipeline.length - 1 && (
                                        <span style={{ color: 'var(--color-border)', fontSize: 12 }}>→</span>
                                    )}
                                </React.Fragment>
                            ))}
                        </div>
                    </div>
                );
            })()}

            {/* Layout Grid */}
            <div className="order-detail-layout-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 24, alignItems: 'start' }}>
                
                {/* Left Area (Edit Order Items + Embedded Order Invoice + Additional Info) */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                    {canEditItems && (
                        <OrderItemsEditorCard
                            order={order}
                            loadCatalog={getOrderCatalogProductsForEdit}
                            onSaveItems={updateAdminOrderItems}
                            onSaved={loadOrder}
                        />
                    )}
                    <OmsOrderInvoice order={order} mode="embedded" />

                    {/* Order Notes / Extra Details */}
                    {(order.notes || order.transaction_id) && (
                        <div className="no-print" style={panelStyle}>
                            <h3 style={panelTitleStyle}>Additional Information</h3>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
                                {order.transaction_id && (
                                    <div>
                                        <strong style={{ color: 'var(--color-text-primary)' }}>Transaction/SSL Gateway ID:</strong>{' '}
                                        <code style={{ background: 'var(--color-bg-tertiary)', padding: '2px 6px', borderRadius: 4, color: 'var(--color-accent)' }}>
                                            {order.transaction_id}
                                        </code>
                                    </div>
                                )}
                                {order.notes && (
                                    <div>
                                        <strong style={{ color: 'var(--color-text-primary)', display: 'block', marginBottom: 4 }}>Customer Notes:</strong>
                                        <p style={{ background: 'var(--color-bg-tertiary)', padding: 12, borderRadius: 6, margin: 0, color: 'var(--color-text-secondary)', fontStyle: 'italic' }}>
                                            &quot;{order.notes}&quot;
                                        </p>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                </div>

                {/* Right Area (Order modifiers / Timeline) */}
                <div className="no-print" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

                    {/* Cancelled Order Reason Panel */}
                    {order.status === 'cancelled' && (
                        <div style={{
                            ...panelStyle,
                            border: '1px solid rgba(239, 68, 68, 0.4)',
                            background: 'rgba(239, 68, 68, 0.08)',
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                                <h3 style={{ ...panelTitleStyle, margin: 0, display: 'flex', alignItems: 'center', gap: 6, color: '#ef4444' }}>
                                    <ShieldAlert size={15} /> Order Cancelled
                                </h3>
                                {order.cancelled_at && (
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                        {new Date(order.cancelled_at).toLocaleString()}
                                    </span>
                                )}
                            </div>
                            <p style={{ fontSize: 13, color: 'var(--color-text-primary)', margin: 0, lineHeight: 1.5 }}>
                                <strong>Reason:</strong> {order.cancellation_reason || 'No cancellation reason recorded.'}
                            </p>
                        </div>
                    )}

                    {/* Partial Return Explanation Panel */}
                    {order.status === 'partial_return' && (
                        <div style={{
                            ...panelStyle,
                            border: '1px solid rgba(225, 29, 72, 0.4)',
                            background: 'rgba(225, 29, 72, 0.08)',
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                                <h3 style={{ ...panelTitleStyle, margin: 0, display: 'flex', alignItems: 'center', gap: 6, color: '#e11d48' }}>
                                    <AlertCircle size={15} /> Partial Return
                                </h3>
                            </div>
                            <p style={{ fontSize: 13, color: 'var(--color-text-primary)', margin: 0, lineHeight: 1.5 }}>
                                Customer did not receive the order and did not pay the return charge (৳0 collected; return fee absorbed by ValleyCentia).
                            </p>
                        </div>
                    )}

                    {/* Paid Return Explanation Panel */}
                    {order.status === 'paid_return' && (
                        <div style={{
                            ...panelStyle,
                            border: '1px solid rgba(219, 39, 119, 0.4)',
                            background: 'rgba(219, 39, 119, 0.08)',
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                                <h3 style={{ ...panelTitleStyle, margin: 0, display: 'flex', alignItems: 'center', gap: 6, color: '#db2777' }}>
                                    <AlertCircle size={15} /> Paid Return
                                </h3>
                                {order.courier?.provider && (
                                    <span style={{ fontSize: 11, fontWeight: 700, color: '#db2777' }}>
                                        {order.courier.provider.toUpperCase()} LIVE SYNC
                                    </span>
                                )}
                            </div>
                            <p style={{ fontSize: 13, color: 'var(--color-text-primary)', margin: 0, lineHeight: 1.5 }}>
                                Customer returned this parcel and paid the return charge synced via Pathao Courier API
                                {order.courier?.rawStatus ? ` (Pathao status: ${order.courier.rawStatus})` : ''}.
                            </p>
                        </div>
                    )}
                    
                    {/* Courier Logistics Panel */}
                    <div style={panelStyle}>
                        <button
                            type="button"
                            aria-expanded={openSections.courierLogistics}
                            onClick={() => toggleSection('courierLogistics')}
                            style={{
                                ...panelHeaderToggleStyle,
                                marginBottom: openSections.courierLogistics ? 16 : 0,
                                borderBottom: openSections.courierLogistics ? '1px solid var(--color-border)' : 'none',
                                paddingBottom: openSections.courierLogistics ? 12 : 0,
                            }}
                        >
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <Truck size={15} /> Courier Logistics
                            </span>
                            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                {order.courier?.environment && (
                                    <span style={{
                                        fontSize: 9, fontWeight: 800, textTransform: 'uppercase',
                                        padding: '2px 6px', borderRadius: 'var(--radius-sm)',
                                        background: order.courier.environment === 'mock' ? 'rgba(168, 85, 247, 0.2)' : order.courier.environment === 'sandbox' ? 'rgba(245, 158, 11, 0.2)' : 'rgba(34, 197, 94, 0.2)',
                                        color: order.courier.environment === 'mock' ? '#c084fc' : order.courier.environment === 'sandbox' ? '#f59e0b' : '#22c55e',
                                    }}>
                                        {order.courier.environment} mode
                                    </span>
                                )}
                                {openSections.courierLogistics ? <ChevronUp size={16} color="var(--color-text-muted)" /> : <ChevronDown size={16} color="var(--color-text-muted)" />}
                            </span>
                        </button>

                        {openSections.courierLogistics && (
                        <>

                        {order.courier?.needsReview && (
                            <div style={{
                                padding: 10, borderRadius: 'var(--radius-md)',
                                background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)',
                                color: '#ef4444', fontSize: 12, marginBottom: 14, display: 'flex', gap: 8, alignItems: 'center'
                            }}>
                                <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                                <div>
                                    <strong>Needs Review:</strong> Courier reported an out-of-order status update. Check courier tracking.
                                </div>
                            </div>
                        )}

                        {order.courier?.consignmentId ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: 'var(--color-text-muted)' }}>Provider</span>
                                    <strong style={{ color: 'var(--color-text-primary)', textTransform: 'uppercase' }}>{order.courier.provider}</strong>
                                </div>

                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ color: 'var(--color-text-muted)' }}>Consignment ID</span>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <code style={{ background: 'var(--color-bg-tertiary)', padding: '2px 6px', borderRadius: 4, fontFamily: 'monospace' }}>
                                            {order.courier.consignmentId}
                                        </code>
                                        <button
                                            onClick={() => {
                                                if (order.courier?.consignmentId) {
                                                    navigator.clipboard.writeText(order.courier.consignmentId);
                                                    setCopiedConsignment(true);
                                                    setTimeout(() => setCopiedConsignment(false), 2000);
                                                }
                                            }}
                                            style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', padding: 2 }}
                                            title="Copy Consignment ID"
                                        >
                                            {copiedConsignment ? <Check size={12} color="#22c55e" /> : <Copy size={12} />}
                                        </button>
                                        {order.tracking_url && (
                                            <a
                                                href={order.tracking_url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                title="Open Tracking Portal"
                                                style={{ color: 'var(--color-accent)', display: 'inline-flex' }}
                                            >
                                                <ExternalLink size={12} />
                                            </a>
                                        )}
                                    </div>
                                </div>

                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: 'var(--color-text-muted)' }}>Courier Status</span>
                                    <span style={{ fontWeight: 700, textTransform: 'capitalize', color: 'var(--color-text-primary)' }}>
                                        {order.courier.status?.replace(/_/g, ' ') || 'Booked'}
                                    </span>
                                </div>

                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: 'var(--color-text-muted)' }}>Courier Charge</span>
                                    <span>৳{order.courier.courierCharge || 0}</span>
                                </div>

                                {order.courier.lastSyncedAt && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--color-text-muted)' }}>
                                        <span>Last Synced</span>
                                        <span>{new Date(order.courier.lastSyncedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                                    </div>
                                )}

                                <button
                                    onClick={handleSyncCourier}
                                    disabled={syncingCourier}
                                    style={{
                                        ...submitButtonStyle,
                                        background: 'var(--color-bg-elevated)',
                                        color: 'var(--color-text-primary)',
                                        border: '1px solid var(--color-border)',
                                        marginTop: 4
                                    }}
                                >
                                    {syncingCourier ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <RefreshCw size={13} />}
                                    Sync Courier Status
                                </button>
                            </div>
                        ) : !['confirmed', 'processing'].includes(order.status) ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: 0 }}>
                                    This order is currently &quot;{order.status.replace(/_/g, ' ')}&quot;. Confirm the order first before booking courier dispatch.
                                </p>
                                {(VALID_ORDER_TRANSITIONS[order.status] || []).includes('confirmed') && (
                                    <button
                                        type="button"
                                        disabled={updatingStatus}
                                        onClick={() => handleQuickStatusAction('confirmed')}
                                        style={submitButtonStyle}
                                    >
                                        {updatingStatus ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <CheckCircle2 size={13} />}
                                        Confirm Order to Enable Dispatch
                                    </button>
                                )}
                                {(VALID_ORDER_TRANSITIONS[order.status] || []).includes('processing') && (
                                    <button
                                        type="button"
                                        disabled={updatingStatus}
                                        onClick={() => handleQuickStatusAction('processing')}
                                        style={{
                                            ...submitButtonStyle,
                                            marginTop: 0,
                                            background: 'rgba(20, 184, 166, 0.14)',
                                            color: '#14b8a6',
                                            border: '1px solid rgba(20, 184, 166, 0.4)',
                                        }}
                                    >
                                        {updatingStatus ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <RefreshCw size={13} />}
                                        Start Processing
                                    </button>
                                )}
                            </div>
                        ) : (
                            <form onSubmit={handleBookCourier} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: 0 }}>
                                    Order is not dispatched yet. Select courier to book consignment:
                                </p>
                                <div>
                                    <label style={labelStyle}>Provider</label>
                                    <select
                                        value={selectedProvider}
                                        onChange={e => setSelectedProvider(e.target.value as any)}
                                        style={inputStyle}
                                    >
                                        <option value="steadfast">Steadfast Courier</option>
                                        <option value="pathao">Pathao Courier</option>
                                        <option value="redx">RedX</option>
                                        <option value="carrybee">Carrybee</option>
                                    </select>
                                </div>

                                <div>
                                    <label style={labelStyle}>Delivery Note</label>
                                    <input
                                        type="text"
                                        value={bookingNote}
                                        onChange={e => setBookingNote(e.target.value)}
                                        placeholder="Special handling note..."
                                        style={inputStyle}
                                    />
                                </div>

                                <button
                                    type="submit"
                                    disabled={bookingCourierLoading}
                                    style={submitButtonStyle}
                                >
                                    {bookingCourierLoading ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <Truck size={13} />}
                                    Book Consignment
                                </button>
                            </form>
                        )}

                        {/* Collapsible Courier Events Timeline */}
                        {courierEvents.length > 0 && (
                            <div style={{ marginTop: 14, borderTop: '1px solid var(--color-border)', paddingTop: 10 }}>
                                <button
                                    type="button"
                                    onClick={() => setShowEvents(!showEvents)}
                                    style={{
                                        background: 'none', border: 'none', width: '100%',
                                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                        color: 'var(--color-text-muted)', fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0
                                    }}
                                >
                                    <span>Courier Webhooks & Events ({courierEvents.length})</span>
                                    {showEvents ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                </button>

                                {showEvents && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10, maxHeight: 200, overflowY: 'auto' }}>
                                        {courierEvents.map(evt => (
                                            <div
                                                key={evt.id}
                                                style={{
                                                    padding: '6px 10px', borderRadius: 'var(--radius-sm)',
                                                    background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)', fontSize: 11
                                                }}
                                            >
                                                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                    <span>{evt.normalizedStatus}</span>
                                                    <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
                                                        {new Date(evt.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                    </span>
                                                </div>
                                                <div style={{ color: 'var(--color-text-muted)', fontSize: 10, marginTop: 2 }}>
                                                    Raw: {evt.rawStatus} | Provider: {evt.provider}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                        </>
                        )}
                    </div>

                    {/* Order Status Action Panel */}
                    <div style={panelStyle}>
                        <button
                            type="button"
                            aria-expanded={openSections.orderActions}
                            onClick={() => toggleSection('orderActions')}
                            style={{
                                ...panelHeaderToggleStyle,
                                marginBottom: openSections.orderActions ? 14 : 0,
                                borderBottom: openSections.orderActions ? '1px solid var(--color-border)' : 'none',
                                paddingBottom: openSections.orderActions ? 12 : 0,
                            }}
                        >
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <Edit3 size={15} /> Order Actions
                            </span>
                            {openSections.orderActions ? <ChevronUp size={16} color="var(--color-text-muted)" /> : <ChevronDown size={16} color="var(--color-text-muted)" />}
                        </button>

                        {openSections.orderActions && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            {/* 1. Order Status Section */}
                            <div style={accordionSectionStyle}>
                                <button
                                    type="button"
                                    aria-expanded={openSections.statusSection}
                                    onClick={() => toggleSection('statusSection')}
                                    style={accordionTriggerStyle}
                                >
                                    <span>Order Status</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <span style={{
                                            fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 9999,
                                            background: oStatus.bg, color: oStatus.color,
                                        }}>
                                            {oStatus.label}
                                        </span>
                                        {openSections.statusSection ? <ChevronUp size={14} color="var(--color-text-muted)" /> : <ChevronDown size={14} color="var(--color-text-muted)" />}
                                    </span>
                                </button>

                                {openSections.statusSection && (
                                    <div style={{ paddingTop: 12 }}>
                                        {/* Lifecycle Quick Actions driven by VALID_ORDER_TRANSITIONS */}
                                        {(() => {
                                            const allowed = VALID_ORDER_TRANSITIONS[order.status] || [];
                                            const quickDefs: Array<{ target: string; label: string; color: string; bg: string; border: string }> = [
                                                { target: 'confirmed', label: 'Confirm Order', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.14)', border: 'rgba(59, 130, 246, 0.4)' },
                                                { target: 'processing', label: 'Start Processing', color: '#14b8a6', bg: 'rgba(20, 184, 166, 0.14)', border: 'rgba(20, 184, 166, 0.4)' },
                                                { target: 'shipped', label: 'Mark Shipped', color: '#6366f1', bg: 'rgba(99, 102, 241, 0.14)', border: 'rgba(99, 102, 241, 0.4)' },
                                                { target: 'in_transit', label: 'Mark In Transit', color: '#818cf8', bg: 'rgba(129, 140, 248, 0.14)', border: 'rgba(129, 140, 248, 0.4)' },
                                                { target: 'delivered', label: 'Mark Delivered', color: '#22c55e', bg: 'rgba(34, 197, 94, 0.14)', border: 'rgba(34, 197, 94, 0.4)' },
                                                { target: 'partial_return', label: 'Mark Partial Return', color: '#e11d48', bg: 'rgba(225, 29, 72, 0.14)', border: 'rgba(225, 29, 72, 0.4)' },
                                                { target: 'paid_return', label: 'Mark Paid Return', color: '#db2777', bg: 'rgba(219, 39, 119, 0.14)', border: 'rgba(219, 39, 119, 0.4)' },
                                                { target: 'on_hold', label: 'Put On Hold', color: '#f97316', bg: 'rgba(249, 115, 22, 0.14)', border: 'rgba(249, 115, 22, 0.4)' },
                                                { target: 'cancelled', label: 'Cancel Order', color: '#ef4444', bg: 'rgba(239, 68, 68, 0.14)', border: 'rgba(239, 68, 68, 0.4)' },
                                            ];
                                            const visibleQuick = quickDefs.filter((q) => allowed.includes(q.target));
                                            if (visibleQuick.length === 0) return null;
                                            return (
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                                                    {visibleQuick.map((q) => (
                                                        <button
                                                            key={q.target}
                                                            type="button"
                                                            disabled={updatingStatus}
                                                            onClick={() => handleQuickStatusAction(q.target)}
                                                            style={{
                                                                flex: '1 1 110px',
                                                                padding: '8px 10px',
                                                                borderRadius: 'var(--radius-md)',
                                                                border: `1px solid ${q.border}`,
                                                                background: q.bg,
                                                                color: q.color,
                                                                fontSize: 12,
                                                                fontWeight: 700,
                                                                cursor: updatingStatus ? 'wait' : 'pointer',
                                                            }}
                                                        >
                                                            {q.label}
                                                        </button>
                                                    ))}
                                                </div>
                                            );
                                        })()}

                                        {/* Status Update Form */}
                                        <form onSubmit={handleStatusUpdate}>
                                            <label style={labelStyle}>Order Status</label>
                                            <select
                                                value={status}
                                                onChange={(e) => setStatus(e.target.value)}
                                                style={inputStyle}
                                            >
                                                {Array.from(new Set([order.status, ...(VALID_ORDER_TRANSITIONS[order.status] || [])])).map(st => (
                                                    <option key={st} value={st} style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text-primary)' }}>
                                                        {st.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}
                                                    </option>
                                                ))}
                                            </select>

                                            <label style={{ ...labelStyle, marginTop: 12 }}>Status Update Note</label>
                                            <textarea
                                                value={statusNote}
                                                onChange={(e) => setStatusNote(e.target.value)}
                                                placeholder="Add optional log note..."
                                                rows={2}
                                                style={{ ...inputStyle, resize: 'none' }}
                                            />

                                            <button type="submit" disabled={updatingStatus || order.status === status} style={submitButtonStyle}>
                                                {updatingStatus ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <Send size={13} />} Update Status
                                            </button>
                                        </form>
                                    </div>
                                )}
                            </div>

                            {/* 2. Payment Status Section */}
                            <div style={accordionSectionStyle}>
                                <button
                                    type="button"
                                    aria-expanded={openSections.paymentSection}
                                    onClick={() => toggleSection('paymentSection')}
                                    style={accordionTriggerStyle}
                                >
                                    <span>Payment Status</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <span style={{
                                            fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 9999,
                                            background: pStatus.bg, color: pStatus.color,
                                        }}>
                                            {pStatus.label}
                                        </span>
                                        {openSections.paymentSection ? <ChevronUp size={14} color="var(--color-text-muted)" /> : <ChevronDown size={14} color="var(--color-text-muted)" />}
                                    </span>
                                </button>

                                {openSections.paymentSection && (
                                    <form onSubmit={handlePaymentUpdate} style={{ paddingTop: 12 }}>
                                        <label style={labelStyle}>Payment Status</label>
                                        <select
                                            value={paymentStatus}
                                            onChange={(e) => setPaymentStatus(e.target.value)}
                                            style={inputStyle}
                                        >
                                            <option value="pending">Pending</option>
                                            <option value="captured">Paid</option>
                                            <option value="refunded">Refunded</option>
                                            <option value="failed">Failed</option>
                                        </select>

                                        <button type="submit" disabled={updatingPayment || order.payment_status === paymentStatus} style={{ ...submitButtonStyle, background: 'var(--color-bg-elevated)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border)' }}>
                                            {updatingPayment ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <CheckCircle2 size={13} />} Update Payment
                                        </button>
                                    </form>
                                )}
                            </div>

                            {/* 3. Delivery / Courier Info Section */}
                            <div style={{ ...accordionSectionStyle, borderBottom: 'none', paddingBottom: 0 }}>
                                <button
                                    type="button"
                                    aria-expanded={openSections.trackingSection}
                                    onClick={() => toggleSection('trackingSection')}
                                    style={accordionTriggerStyle}
                                >
                                    <span>Delivery / Courier Info</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <span style={{
                                            fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 9999,
                                            background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                                            color: 'var(--color-text-secondary)',
                                            maxWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                        }}>
                                            {order.tracking_number || order.courier?.consignmentId || 'Not set'}
                                        </span>
                                        {openSections.trackingSection ? <ChevronUp size={14} color="var(--color-text-muted)" /> : <ChevronDown size={14} color="var(--color-text-muted)" />}
                                    </span>
                                </button>

                                {openSections.trackingSection && (
                                    <form onSubmit={handleTrackingUpdate} style={{ paddingTop: 12 }}>
                                        <label style={labelStyle}>Tracking Number</label>
                                        <input
                                            type="text"
                                            value={trackingNumber}
                                            onChange={(e) => setTrackingNumber(e.target.value)}
                                            placeholder="Courier Tracking Code"
                                            style={inputStyle}
                                        />

                                        <label style={{ ...labelStyle, marginTop: 10 }}>Tracking Portal URL</label>
                                        <input
                                            type="text"
                                            value={trackingUrl}
                                            onChange={(e) => setTrackingUrl(e.target.value)}
                                            placeholder="e.g. https://steadfast.com/track"
                                            style={inputStyle}
                                        />

                                        <label style={{ ...labelStyle, marginTop: 10 }}>Estimated Delivery Date</label>
                                        <input
                                            type="date"
                                            value={estimatedDelivery}
                                            onChange={(e) => setEstimatedDelivery(e.target.value)}
                                            style={inputStyle}
                                        />

                                        <button type="submit" disabled={updatingTracking} style={{ ...submitButtonStyle, background: 'var(--color-bg-elevated)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border)' }}>
                                            {updatingTracking ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <Check size={13} />} Save Tracking
                                        </button>
                                    </form>
                                )}
                            </div>
                        </div>
                        )}
                    </div>

                    {/* Customer Notifications Panel */}
                    <div style={panelStyle}>
                        <div style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                            borderBottom: openSections.notifications ? '1px solid var(--color-border)' : 'none',
                            paddingBottom: openSections.notifications ? 10 : 0,
                            marginBottom: openSections.notifications ? 14 : 0,
                        }}>
                            <button
                                type="button"
                                aria-expanded={openSections.notifications}
                                onClick={() => toggleSection('notifications')}
                                style={{
                                    ...panelHeaderToggleStyle,
                                    marginBottom: 0,
                                    borderBottom: 'none',
                                    paddingBottom: 0,
                                }}
                            >
                                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <Bell size={15} style={{ color: 'var(--color-accent)' }} /> Notifications ({notificationLogs.length})
                                </span>
                                {openSections.notifications ? <ChevronUp size={16} color="var(--color-text-muted)" /> : <ChevronDown size={16} color="var(--color-text-muted)" />}
                            </button>
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    loadNotificationLogs();
                                }}
                                style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', padding: 2, flexShrink: 0 }}
                                title="Refresh notification logs"
                            >
                                <RefreshCw size={13} />
                            </button>
                        </div>

                        {openSections.notifications && (notificationLogs.length === 0 ? (
                            <div style={{ fontSize: 12, color: 'var(--color-text-muted)', textAlign: 'center', padding: '12px 0' }}>
                                No notifications dispatched yet.
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                {notificationLogs.map(log => {
                                    const isSent = log.status === 'sent';
                                    const isSkipped = log.status === 'skipped';

                                    const badgeBg = isSent ? 'rgba(34, 197, 94, 0.15)' : isSkipped ? 'rgba(245, 158, 11, 0.15)' : 'rgba(239, 68, 68, 0.15)';
                                    const badgeColor = isSent ? '#22c55e' : isSkipped ? '#f59e0b' : '#ef4444';

                                    return (
                                        <div
                                            key={log.id}
                                            style={{
                                                padding: '10px 12px',
                                                borderRadius: 8,
                                                background: 'var(--color-bg-tertiary)',
                                                border: '1px solid var(--color-border)',
                                                fontSize: 12,
                                            }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                    <span style={{ fontWeight: 700, color: 'var(--color-text-primary)', textTransform: 'uppercase' }}>
                                                        {log.templateKey}
                                                    </span>
                                                    <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 4, background: badgeBg, color: badgeColor, fontWeight: 700 }}>
                                                        {log.status.toUpperCase()}
                                                    </span>
                                                </div>

                                                <button
                                                    type="button"
                                                    onClick={() => handleResend(log.id)}
                                                    disabled={resendingLogId === log.id}
                                                    style={{
                                                        fontSize: 11,
                                                        fontWeight: 600,
                                                        background: 'none',
                                                        border: '1px solid var(--color-border)',
                                                        borderRadius: 4,
                                                        color: '#f5c518',
                                                        padding: '2px 8px',
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    {resendingLogId === log.id ? 'Sending...' : 'Resend'}
                                                </button>
                                            </div>

                                            <div style={{ color: 'var(--color-text-muted)', fontSize: 11 }}>
                                                To: {log.phone} ({log.provider})
                                            </div>

                                            {log.skipReason && (
                                                <div style={{ color: '#f59e0b', fontSize: 11, marginTop: 2 }}>
                                                    Reason: {log.skipReason}
                                                </div>
                                            )}

                                            {log.lastError && (
                                                <div style={{ color: '#ef4444', fontSize: 11, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                    {log.lastError}
                                                </div>
                                            )}

                                            <div style={{ color: 'var(--color-text-muted)', fontSize: 10, marginTop: 4 }}>
                                                {new Date(log.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ))}
                    </div>

                    {/* Timeline Log */}
                    <div style={panelStyle}>
                        <button
                            type="button"
                            aria-expanded={openSections.timeline}
                            onClick={() => toggleSection('timeline')}
                            style={{
                                ...panelHeaderToggleStyle,
                                marginBottom: openSections.timeline ? 18 : 0,
                                borderBottom: openSections.timeline ? '1px solid var(--color-border)' : 'none',
                                paddingBottom: openSections.timeline ? 10 : 0,
                            }}
                        >
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <Calendar size={15} /> Order Timeline ({(order.status_history?.length || 0) + (order.activity?.length || 0)})
                            </span>
                            {openSections.timeline ? <ChevronUp size={16} color="var(--color-text-muted)" /> : <ChevronDown size={16} color="var(--color-text-muted)" />}
                        </button>
                        {openSections.timeline && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, position: 'relative', paddingLeft: 12 }}>
                            {/* Vertical timeline line */}
                            <div style={{
                                position: 'absolute', left: 4, top: 4, bottom: 4,
                                width: 2, background: 'var(--color-border)', zIndex: 1
                            }} />

                            {[
                                ...(order.status_history || []).map(h => ({
                                    id: h.id,
                                    isActivity: false,
                                    title: h.status.replace(/_/g, ' '),
                                    note: h.note,
                                    by: h.changed_by,
                                    at: h.created_at,
                                })),
                                ...(order.activity || []).map((a, i) => ({
                                    id: `act_${i}_${a.at}`,
                                    isActivity: true,
                                    title: `${a.type.toUpperCase()}${a.by ? ` by ${a.by}` : ''}`,
                                    note: a.note,
                                    by: a.by,
                                    at: a.at,
                                })),
                            ]
                                .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
                                .map((entry, i) => {
                                    const isLatest = i === 0;
                                    return (
                                        <div key={entry.id} style={{ position: 'relative', zIndex: 2 }}>
                                            {/* Dot */}
                                            <div style={{
                                                position: 'absolute', left: -12, top: 4, width: 8, height: 8,
                                                borderRadius: '50%',
                                                background: entry.isActivity ? '#06b6d4' : (isLatest ? 'var(--color-accent)' : 'var(--color-text-muted)'),
                                                border: `2.5px solid ${isLatest ? 'var(--color-accent-glow)' : 'var(--color-bg-secondary)'}`
                                            }} />
                                            <div style={{ fontSize: 13, fontWeight: 700, color: isLatest ? 'var(--color-text-primary)' : 'var(--color-text-secondary)', textTransform: 'capitalize' }}>
                                                {entry.title}
                                            </div>
                                            {entry.note && (
                                                <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>
                                                    {entry.note}
                                                </div>
                                            )}
                                            <div style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                                {new Date(entry.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                            </div>
                                        </div>
                                    );
                                })}
                        </div>
                        )}
                    </div>

                </div>

            </div>
            <StatusUndoToast
                items={undoItem ? [undoItem] : []}
                undoing={undoLoading}
                onUndo={handleUndoStatus}
                onDismiss={() => setUndoItem(null)}
            />
            <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
        </div>
    );
}

// Styling elements
const panelStyle: React.CSSProperties = {
    background: 'var(--color-bg-secondary)',
    border: '1px solid var(--color-border)',
    borderRadius: 'var(--radius-lg)',
    padding: 24,
};

const panelTitleStyle: React.CSSProperties = {
    fontSize: 16,
    fontWeight: 700,
    margin: '0 0 18px 0',
    fontFamily: "'Outfit', sans-serif",
    borderBottom: '1px solid var(--color-border)',
    paddingBottom: 10,
    color: 'var(--color-text-primary)',
};

const panelHeaderToggleStyle: React.CSSProperties = {
    width: '100%',
    background: 'none',
    border: 'none',
    padding: 0,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontSize: 16,
    fontWeight: 700,
    fontFamily: "'Outfit', sans-serif",
    color: 'var(--color-text-primary)',
    cursor: 'pointer',
    textAlign: 'left',
};

const accordionSectionStyle: React.CSSProperties = {
    borderBottom: '1px solid var(--color-border)',
    paddingBottom: 12,
};

const accordionTriggerStyle: React.CSSProperties = {
    width: '100%',
    background: 'none',
    border: 'none',
    padding: '4px 0',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontSize: 13,
    fontWeight: 700,
    color: 'var(--color-text-primary)',
    cursor: 'pointer',
    textAlign: 'left',
};

const labelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--color-text-secondary)',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
};

const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '8px 12px',
    background: 'var(--color-bg-tertiary)',
    border: '1px solid var(--color-border)',
    borderRadius: 6,
    color: 'var(--color-text-primary)',
    fontSize: 13,
    outline: 'none',
    boxSizing: 'border-box',
    marginBottom: 12,
};

const submitButtonStyle: React.CSSProperties = {
    width: '100%',
    padding: '10px 14px',
    background: 'var(--gradient-accent)',
    color: '#0a0a0b',
    border: 'none',
    borderRadius: 6,
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    transition: 'opacity var(--transition-fast)',
};
