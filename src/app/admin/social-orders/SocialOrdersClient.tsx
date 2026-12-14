'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
    MessageSquareText,
    Sparkles,
    CheckCircle2,
    XCircle,
    RefreshCw,
    ExternalLink,
    Search,
    Plus,
    Trash2,
    Settings2,
    AlertTriangle,
    Send,
    Clock,
    Phone,
    MapPin,
    User,
    Package,
    ChevronDown,
    ChevronUp,
    Image as ImageIcon,
    Paperclip,
    X,
    Copy,
    Loader2,
    FileText,
} from 'lucide-react';
import {
    getSocialOrdersDashboardAction,
    approveSocialConversationAction,
    reExtractSocialConversationAction,
    dismissSocialConversationAction,
    simulateSocialChatAction,
    syncMetaInboxAction,
    type SocialOrdersDashboardData,
} from '@/lib/social/actions';
import { resolveDisplayMediaUrl, isLikelyPdfUrl, isLikelyVideoUrl } from '@/lib/social/mediaUrl';
import type { SocialChannel, SocialConversationDto } from '@/lib/social/types';

function formatChannelBadge(channel: SocialChannel) {
    if (channel === 'instagram') {
        return { label: 'Instagram', bg: 'var(--color-pink-bg)', color: 'var(--color-pink-text)', border: 'rgba(236, 72, 153, 0.4)' };
    }
    if (channel === 'messenger') {
        return { label: 'Messenger', bg: 'var(--color-info-bg)', color: 'var(--color-info-text)', border: 'rgba(59, 130, 246, 0.4)' };
    }
    return { label: 'WhatsApp', bg: 'var(--color-success-bg)', color: 'var(--color-success-text)', border: 'rgba(34, 197, 94, 0.4)' };
}

function formatStatusBadge(status: SocialConversationDto['status']) {
    if (status === 'order_created') {
        return { label: 'Order Created', bg: 'var(--color-success-bg)', color: 'var(--color-success-text)' };
    }
    if (status === 'ready_for_review') {
        return { label: 'AI Ready for Review', bg: 'var(--color-badge-gold-bg)', color: 'var(--color-badge-gold-text)' };
    }
    if (status === 'dismissed') {
        return { label: 'Dismissed', bg: 'var(--color-subtle-bg)', color: 'var(--color-text-secondary)' };
    }
    return { label: 'Collecting Details', bg: 'var(--color-cyan-bg)', color: 'var(--color-cyan-text)' };
}

interface EditableItem {
    productId: string;
    sizeId: string;
    quantity: number;
}

export default function SocialOrdersClient({ initialData }: { initialData: SocialOrdersDashboardData }) {
    const router = useRouter();
    const [data, setData] = useState<SocialOrdersDashboardData>(initialData);
    const [selectedId, setSelectedId] = useState<string | null>(initialData.conversations[0]?.id || null);

    // Filters
    const [channelFilter, setChannelFilter] = useState<string>('all');
    const [statusFilter, setStatusFilter] = useState<string>('all');
    const [searchTerm, setSearchTerm] = useState<string>('');
    const [loadingList, setLoadingList] = useState(false);

    // Setup panel & Simulator modal
    const [showSetup, setShowSetup] = useState(false);
    const [simModalOpen, setSimModalOpen] = useState(false);
    const [simChannel, setSimChannel] = useState<SocialChannel>('instagram');
    const [simName, setSimName] = useState('');
    const [simHandle, setSimHandle] = useState('');
    const [simPhone, setSimPhone] = useState('');
    const [simThreadId, setSimThreadId] = useState('');
    const [simMessage, setSimMessage] = useState('');
    const [simAutoCreate, setSimAutoCreate] = useState(false);
    const [simSubmitting, setSimSubmitting] = useState(false);

    // Detail editor form state
    const [editName, setEditName] = useState('');
    const [editPhone, setEditPhone] = useState('');
    const [editAddress, setEditAddress] = useState('');
    const [editCity, setEditCity] = useState('Dhaka');
    const [editNotes, setEditNotes] = useState('');
    const [editItems, setEditItems] = useState<EditableItem[]>([]);
    const [actionBusy, setActionBusy] = useState(false);

    // Live Meta Reply & Inbox Sync state
    const [syncingInbox, setSyncingInbox] = useState(false);
    const [replyText, setReplyText] = useState('');
    const [replyFile, setReplyFile] = useState<File | null>(null);
    const [replyFilePreviewUrl, setReplyFilePreviewUrl] = useState<string | null>(null);
    const [replyMediaUrl, setReplyMediaUrl] = useState('');
    const [sendingReply, setSendingReply] = useState(false);
    const [copiedWebhook, setCopiedWebhook] = useState(false);
    const chatScrollRef = useRef<HTMLDivElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const lastPopulatedIdRef = useRef<string | null>(null);

    // Toast
    const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
    const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const showToast = (type: 'ok' | 'err', text: string) => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToast({ type, text });
        toastTimerRef.current = setTimeout(() => setToast(null), 4500);
    };

    useEffect(() => {
        return () => {
            if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        };
    }, []);

    const selectedConv = data.conversations.find(c => c.id === selectedId) || null;

    const populateEditorFromConversation = (conv: SocialConversationDto | null) => {
        if (!conv) return;
        setEditName(conv.extraction.customerName || conv.senderName || conv.senderHandle || '');
        setEditPhone(conv.extraction.customerPhone || conv.senderPhone || '');
        setEditAddress(conv.extraction.addressLine1 || '');
        setEditCity(conv.extraction.city || 'Dhaka');
        setEditNotes(conv.extraction.notes || '');
        setEditItems(
            conv.extraction.items.map(it => ({
                productId: it.productId || data.catalog[0]?.productId || '',
                sizeId: it.sizeId || '',
                quantity: Math.max(1, it.quantity || 1),
            }))
        );
    };

    useEffect(() => {
        if (selectedId && lastPopulatedIdRef.current !== selectedId) {
            lastPopulatedIdRef.current = selectedId;
            populateEditorFromConversation(selectedConv);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedId, selectedConv]);

    useEffect(() => {
        if (!replyFile) {
            setReplyFilePreviewUrl(null);
            return;
        }
        if (replyFile.type.startsWith('image/')) {
            const url = URL.createObjectURL(replyFile);
            setReplyFilePreviewUrl(url);
            return () => URL.revokeObjectURL(url);
        }
        setReplyFilePreviewUrl(null);
    }, [replyFile]);

    useEffect(() => {
        if (chatScrollRef.current) {
            chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
        }
    }, [selectedId, selectedConv?.messages.length]);

    // Quiet 8s polling for live incoming IG / Messenger / WhatsApp messages
    useEffect(() => {
        const timer = setInterval(() => {
            if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
            if (actionBusy || sendingReply || simModalOpen || loadingList || syncingInbox) return;

            getSocialOrdersDashboardAction({
                channel: channelFilter === 'all' ? undefined : channelFilter,
                status: statusFilter === 'all' ? undefined : statusFilter,
                search: searchTerm.trim() || undefined,
            })
                .then(fresh => {
                    setData(fresh);
                })
                .catch(() => {});
        }, 8000);
        return () => clearInterval(timer);
    }, [channelFilter, statusFilter, searchTerm, actionBusy, sendingReply, simModalOpen, loadingList, syncingInbox]);

    const handleSelectConversation = (conv: SocialConversationDto) => {
        setSelectedId(conv.id);
        lastPopulatedIdRef.current = conv.id;
        populateEditorFromConversation(conv);
        setReplyText('');
        setReplyFile(null);
        setReplyMediaUrl('');
    };

    const fetchDashboard = async (
        nextChannel = channelFilter,
        nextStatus = statusFilter,
        nextSearch = searchTerm,
        focusConversationId?: string
    ) => {
        setLoadingList(true);
        try {
            const fresh = await getSocialOrdersDashboardAction({
                channel: nextChannel === 'all' ? undefined : nextChannel,
                status: nextStatus === 'all' ? undefined : nextStatus,
                search: nextSearch.trim() || undefined,
            });
            setData(fresh);
            const targetId =
                focusConversationId ||
                (fresh.conversations.some(c => c.id === selectedId) ? selectedId : fresh.conversations[0]?.id || null);
            setSelectedId(targetId);
            const targetConv = fresh.conversations.find(c => c.id === targetId) || null;
            populateEditorFromConversation(targetConv);
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Failed to refresh social conversations');
        } finally {
            setLoadingList(false);
        }
    };

    const handleApproveAndCreate = async () => {
        if (!selectedConv || actionBusy) return;
        const cleanItems = editItems.filter(i => i.productId && i.quantity >= 1);
        if (cleanItems.length === 0) {
            showToast('err', 'Add at least one catalog product before creating the order.');
            return;
        }
        setActionBusy(true);
        try {
            const res = await approveSocialConversationAction(selectedConv.id, {
                customerName: editName,
                customerPhone: editPhone,
                addressLine1: editAddress,
                city: editCity,
                notes: editNotes,
                items: cleanItems.map(i => ({
                    productId: i.productId,
                    sizeId: i.sizeId || null,
                    quantity: i.quantity,
                })),
            });
            if (res.success) {
                showToast('ok', `Order #${res.orderNumber} created in OMS from ${selectedConv.channel.toUpperCase()} chat!`);
                await fetchDashboard(channelFilter, statusFilter, searchTerm, selectedConv.id);
                router.refresh();
            } else {
                showToast('err', res.error || 'Could not create order');
            }
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Order creation failed');
        } finally {
            setActionBusy(false);
        }
    };

    const handleReExtract = async () => {
        if (!selectedConv || actionBusy) return;
        setActionBusy(true);
        try {
            const res = await reExtractSocialConversationAction(selectedConv.id);
            if (res.success && res.conversation) {
                showToast('ok', 'AI re-analyzed chat messages.');
                await fetchDashboard(channelFilter, statusFilter, searchTerm, selectedConv.id);
            } else {
                showToast('err', res.error || 'Re-extraction failed');
            }
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Re-extraction failed');
        } finally {
            setActionBusy(false);
        }
    };

    const handleDismiss = async () => {
        if (!selectedConv || actionBusy) return;
        if (!window.confirm('Dismiss this chat thread from the order review queue?')) return;
        setActionBusy(true);
        try {
            const res = await dismissSocialConversationAction(selectedConv.id);
            if (res.success) {
                showToast('ok', 'Conversation dismissed.');
                await fetchDashboard(channelFilter, statusFilter, searchTerm);
            } else {
                showToast('err', res.error || 'Failed to dismiss');
            }
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Failed to dismiss');
        } finally {
            setActionBusy(false);
        }
    };

    const handleSimulateSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (simSubmitting) return;
        setSimSubmitting(true);
        try {
            const res = await simulateSocialChatAction({
                channel: simChannel,
                senderName: simName || 'Social Customer',
                senderHandle: simHandle,
                senderPhone: simPhone,
                messageText: simMessage,
                threadId: simThreadId,
                autoCreate: simAutoCreate,
            });
            if (res.success) {
                showToast(
                    'ok',
                    res.ordersCreated > 0
                        ? 'Chat processed and OMS Order auto-created!'
                        : 'Chat processed by AI and added to queue.'
                );
                setSimModalOpen(false);
                setSimMessage('');
                if (res.conversationId) {
                    lastPopulatedIdRef.current = null;
                }
                await fetchDashboard(channelFilter, statusFilter, searchTerm, res.conversationId);
                router.refresh();
            } else {
                showToast('err', res.error || 'Simulation failed');
            }
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Simulation failed');
        } finally {
            setSimSubmitting(false);
        }
    };

    const handleSyncMetaInbox = async () => {
        if (syncingInbox) return;
        setSyncingInbox(true);
        try {
            const res = await syncMetaInboxAction();
            if (res.errors.length > 0 && res.syncedChannels.length === 0) {
                showToast('err', res.errors[0]);
            } else {
                const channelsLabel = res.syncedChannels.length > 0 ? res.syncedChannels.join(', ') : 'Meta';
                showToast(
                    'ok',
                    `Synced ${channelsLabel}: ${res.processed} new message(s) imported${res.errors.length > 0 ? ` (${res.errors[0]})` : ''}.`
                );
                await fetchDashboard();
            }
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Failed to sync Meta inbox');
        } finally {
            setSyncingInbox(false);
        }
    };

    const handleSendReply = async (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        if (!selectedConv || sendingReply) return;
        const cleanText = replyText.trim();
        const cleanMediaUrl = replyMediaUrl.trim();
        if (!cleanText && !replyFile && !cleanMediaUrl) {
            showToast('err', 'Type a reply message or attach a photo/file first.');
            return;
        }

        setSendingReply(true);
        try {
            const form = new FormData();
            form.append('conversationId', selectedConv.id);
            if (cleanText) form.append('text', cleanText);
            if (cleanMediaUrl) form.append('mediaUrl', cleanMediaUrl);
            if (replyFile) form.append('file', replyFile);

            const res = await fetch('/api/admin/social/reply', {
                method: 'POST',
                body: form,
            });
            const json = (await res.json().catch(() => ({}))) as {
                ok?: boolean;
                error?: string;
                conversation?: SocialConversationDto;
            };

            if (!res.ok || !json.ok || !json.conversation) {
                showToast('err', json.error || `Failed to send reply (HTTP ${res.status})`);
                return;
            }

            setData(prev => ({
                ...prev,
                conversations: prev.conversations.map(c =>
                    c.id === json.conversation!.id ? json.conversation! : c
                ),
            }));
            setReplyText('');
            setReplyFile(null);
            setReplyMediaUrl('');
            if (fileInputRef.current) fileInputRef.current.value = '';
            showToast('ok', `Reply sent via ${selectedConv.channel.toUpperCase()}.`);
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Failed to send reply');
        } finally {
            setSendingReply(false);
        }
    };

    const handleAttachProductFromCatalog = (productId: string) => {
        const prod = data.catalog.find(p => p.productId === productId);
        if (!prod) return;
        const unit = prod.sizes[0]?.price ?? prod.basePrice;
        const snippet = `${prod.name} — ৳${Math.ceil(unit).toLocaleString()}`;
        setReplyText(prev => (prev.trim() ? `${prev.trim()}\n${snippet}` : snippet));
        if (prod.imageUrl) {
            const absUrl = prod.imageUrl.startsWith('http')
                ? prod.imageUrl
                : `https://valleycentia.vercel.app${prod.imageUrl.startsWith('/') ? '' : '/'}${prod.imageUrl}`;
            setReplyFile(null);
            setReplyMediaUrl(absUrl);
        }
    };

    const addEmptyProductRow = () => {
        const firstProd = data.catalog[0];
        if (!firstProd) return;
        setEditItems(prev => [
            ...prev,
            {
                productId: firstProd.productId,
                sizeId: firstProd.sizes[0]?.sizeId || '',
                quantity: 1,
            },
        ]);
    };

    const estimatedSubtotal = editItems.reduce((sum, row) => {
        const prod = data.catalog.find(p => p.productId === row.productId);
        if (!prod) return sum;
        const sz = row.sizeId ? prod.sizes.find(s => s.sizeId === row.sizeId) : prod.sizes[0];
        const unit = sz ? sz.price : prod.basePrice;
        return sum + Math.ceil(unit) * Math.max(1, row.quantity);
    }, 0);

    const cardStyle: React.CSSProperties = {
        background: 'var(--color-bg-secondary)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-lg, 12px)',
    };

    const inputStyle: React.CSSProperties = {
        width: '100%',
        padding: '8px 10px',
        background: 'var(--color-bg-tertiary, #18181b)',
        border: '1px solid var(--color-border)',
        borderRadius: 8,
        color: 'var(--color-text-primary)',
        fontSize: 13,
    };

    return (
        <div style={{ maxWidth: 1440, margin: '0 auto' }}>
            {/* Toast */}
            {toast && (
                <div style={{
                    position: 'fixed',
                    bottom: 24,
                    right: 24,
                    zIndex: 9999,
                    padding: '12px 18px',
                    borderRadius: 10,
                    background: toast.type === 'ok' ? '#14532d' : '#7f1d1d',
                    border: `1px solid ${toast.type === 'ok' ? '#22c55e' : '#ef4444'}`,
                    color: '#fff',
                    fontSize: 13,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
                }}>
                    {toast.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                    <span>{toast.text}</span>
                </div>
            )}

            {/* Header */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 20,
            }}>
                <div>
                    <h1 style={{
                        fontFamily: "'Outfit', sans-serif",
                        fontSize: 26,
                        fontWeight: 800,
                        margin: 0,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                    }}>
                        <MessageSquareText size={24} style={{ color: 'var(--color-accent)' }} />
                        Social AI Orders
                    </h1>
                    <p style={{ color: 'var(--color-text-muted)', fontSize: 13, margin: '4px 0 0' }}>
                        Automatic order detection from Instagram DM, Facebook Messenger, and WhatsApp chats
                    </p>
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        onClick={() => setShowSetup(s => !s)}
                        style={{
                            padding: '8px 14px',
                            borderRadius: 8,
                            background: 'var(--color-bg-secondary)',
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text-secondary)',
                            fontSize: 13,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                        }}
                    >
                        <Settings2 size={15} />
                        Webhook & AI Setup
                        {showSetup ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>

                    <button
                        type="button"
                        onClick={() => void handleSyncMetaInbox()}
                        disabled={syncingInbox}
                        style={{
                            padding: '8px 14px',
                            borderRadius: 8,
                            background: 'var(--color-info-bg)',
                            border: '1px solid rgba(59, 130, 246, 0.35)',
                            color: 'var(--color-info-text)',
                            fontSize: 13,
                            fontWeight: 700,
                            cursor: syncingInbox ? 'not-allowed' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                        }}
                    >
                        {syncingInbox ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <RefreshCw size={14} />}
                        Sync Meta Inbox
                    </button>

                    <button
                        type="button"
                        onClick={() => setSimModalOpen(true)}
                        style={{
                            padding: '8px 14px',
                            borderRadius: 8,
                            background: 'var(--color-badge-gold-bg)',
                            border: '1px solid var(--color-badge-gold-border)',
                            color: 'var(--color-badge-gold-text)',
                            fontSize: 13,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                        }}
                    >
                        <Sparkles size={15} />
                        Test / Paste Chat
                    </button>

                    <button
                        type="button"
                        onClick={() => void fetchDashboard()}
                        disabled={loadingList}
                        style={{
                            padding: '8px 14px',
                            borderRadius: 8,
                            background: 'var(--color-bg-secondary)',
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text-primary)',
                            fontSize: 13,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                        }}
                    >
                        <RefreshCw size={14} className={loadingList ? 'animate-spin' : ''} />
                        Refresh
                    </button>
                </div>
            </div>

            {/* Collapsible Webhook & Integration Status Panel */}
            {showSetup && (
                <div style={{ ...cardStyle, padding: 18, marginBottom: 18 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Sparkles size={16} style={{ color: 'var(--color-accent)' }} />
                        Channel Webhook & AI Configuration Status
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginBottom: 14 }}>
                        {[
                            {
                                label: 'Meta App Secret (IG + Messenger + WA Cloud)',
                                ok: data.integrationStatus.metaAppSecretConfigured,
                                key: 'META_APP_SECRET',
                            },
                            {
                                label: 'Meta Verify Token',
                                ok: data.integrationStatus.metaVerifyTokenConfigured,
                                key: 'META_WEBHOOK_VERIFY_TOKEN',
                            },
                            {
                                label: 'Twilio WhatsApp Auth Token',
                                ok: data.integrationStatus.twilioAuthTokenConfigured,
                                key: 'TWILIO_AUTH_TOKEN',
                            },
                            {
                                label: 'WhatsApp Cloud Outbound API',
                                ok: data.integrationStatus.whatsappOutboundConfigured,
                                key: 'WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID',
                            },
                            {
                                label: 'Facebook Messenger Outbound API',
                                ok: data.integrationStatus.messengerOutboundConfigured,
                                key: 'META_PAGE_ACCESS_TOKEN + META_PAGE_ID',
                            },
                            {
                                label: 'Instagram DM Outbound API',
                                ok: data.integrationStatus.instagramOutboundConfigured,
                                key: 'META_INSTAGRAM_ACCESS_TOKEN + META_INSTAGRAM_ACCOUNT_ID',
                            },
                            {
                                label: data.integrationStatus.llmProvider
                                    ? `AI LLM: ${data.integrationStatus.llmProvider}`
                                    : 'AI LLM: Multilingual Heuristic Fallback (Optional LLM Key)',
                                ok: Boolean(data.integrationStatus.llmProvider),
                                key: 'GEMINI_API_KEY / AI_API_KEY',
                            },
                        ].map(item => (
                            <div
                                key={item.key}
                                style={{
                                    padding: '10px 12px',
                                    borderRadius: 8,
                                    background: 'var(--color-bg-tertiary, #18181b)',
                                    border: `1px solid ${item.ok ? 'rgba(34,197,94,0.35)' : 'rgba(245,158,11,0.35)'}`,
                                    fontSize: 12,
                                }}
                            >
                                <div style={{ fontWeight: 600, color: item.ok ? 'var(--color-success-text)' : 'var(--color-warning-text)', marginBottom: 4 }}>
                                    {item.ok ? 'Configured' : 'Needs Env Config'}
                                </div>
                                <div style={{ color: 'var(--color-text-secondary)' }}>{item.label}</div>
                                <code style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{item.key}</code>
                            </div>
                        ))}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <strong>Meta Webhook Callback URL ({data.integrationStatus.metaGraphVersion}):</strong>
                            <code style={{ padding: '2px 6px', borderRadius: 4, background: 'var(--color-bg-tertiary)' }}>
                                {data.integrationStatus.publicWebhookUrl}
                            </code>
                            <button
                                type="button"
                                onClick={() => {
                                    void navigator.clipboard.writeText(data.integrationStatus.publicWebhookUrl);
                                    setCopiedWebhook(true);
                                    setTimeout(() => setCopiedWebhook(false), 2000);
                                }}
                                style={{
                                    padding: '2px 8px',
                                    borderRadius: 6,
                                    border: '1px solid var(--color-border)',
                                    background: 'var(--color-bg-tertiary)',
                                    color: 'var(--color-text-secondary)',
                                    fontSize: 11,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                }}
                            >
                                <Copy size={11} />
                                {copiedWebhook ? 'Copied' : 'Copy'}
                            </button>
                        </div>
                        <div>
                            <strong>Twilio WhatsApp Endpoint:</strong>{' '}
                            <code>/api/webhooks/social/twilio</code> ·{' '}
                            <strong>Auto-Create Orders:</strong>{' '}
                            {data.integrationStatus.autoCreateEnabled
                                ? `Enabled (>= ${Math.round(data.integrationStatus.minConfidence * 100)}% confidence)`
                                : 'Review Queue Mode (Set SOCIAL_AI_AUTO_CREATE=true to auto-create complete orders)'}
                        </div>
                    </div>
                </div>
            )}

            {/* Stats Row */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 18 }}>
                {[
                    { label: 'Total Chats', value: data.stats.total, color: 'var(--color-text-primary)' },
                    { label: 'Ready for Review', value: data.stats.readyForReview, color: 'var(--color-warning-text)' },
                    { label: 'Orders Created', value: data.stats.orderCreated, color: 'var(--color-success-text)' },
                    { label: 'Instagram DM', value: data.stats.instagram, color: 'var(--color-pink-text)' },
                    { label: 'Messenger', value: data.stats.messenger, color: 'var(--color-info-text)' },
                    { label: 'WhatsApp', value: data.stats.whatsapp, color: 'var(--color-success-text)' },
                ].map(st => (
                    <div key={st.label} style={{ ...cardStyle, padding: '12px 16px' }}>
                        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: 0.6 }}>
                            {st.label}
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 800, color: st.color, marginTop: 4 }}>{st.value}</div>
                    </div>
                ))}
            </div>

            {/* Filter Bar */}
            <div style={{
                ...cardStyle,
                padding: '12px 16px',
                marginBottom: 18,
                display: 'flex',
                gap: 10,
                flexWrap: 'wrap',
                alignItems: 'center',
            }}>
                <select
                    value={channelFilter}
                    onChange={e => {
                        const val = e.target.value;
                        setChannelFilter(val);
                        void fetchDashboard(val, statusFilter, searchTerm);
                    }}
                    style={{ ...inputStyle, width: 170 }}
                >
                    <option value="all">All Channels</option>
                    <option value="instagram">Instagram DM</option>
                    <option value="messenger">Messenger</option>
                    <option value="whatsapp">WhatsApp</option>
                </select>

                <select
                    value={statusFilter}
                    onChange={e => {
                        const val = e.target.value;
                        setStatusFilter(val);
                        void fetchDashboard(channelFilter, val, searchTerm);
                    }}
                    style={{ ...inputStyle, width: 190 }}
                >
                    <option value="all">All Queue Statuses</option>
                    <option value="ready_for_review">Ready for Review</option>
                    <option value="collecting">Collecting Details</option>
                    <option value="order_created">Order Created</option>
                    <option value="dismissed">Dismissed</option>
                </select>

                <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
                    <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--color-text-muted)' }} />
                    <input
                        type="text"
                        placeholder="Search by customer, handle, phone, order #..."
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        onKeyDown={e => {
                            if (e.key === 'Enter') void fetchDashboard(channelFilter, statusFilter, searchTerm);
                        }}
                        style={{ ...inputStyle, paddingLeft: 32 }}
                    />
                </div>

                <button
                    type="button"
                    onClick={() => void fetchDashboard(channelFilter, statusFilter, searchTerm)}
                    style={{
                        padding: '8px 14px',
                        borderRadius: 8,
                        background: 'var(--color-accent)',
                        color: '#0a0a0b',
                        border: 'none',
                        fontWeight: 700,
                        fontSize: 13,
                        cursor: 'pointer',
                    }}
                >
                    Filter
                </button>
            </div>

            {/* Split View: Queue Left + Transcript & AI Extraction Right */}
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 380px) 1fr', gap: 16, alignItems: 'start' }}>
                {/* Left Thread List */}
                <div style={{ ...cardStyle, overflow: 'hidden' }}>
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--color-border)', fontSize: 13, fontWeight: 700 }}>
                        Incoming Social Threads ({data.conversations.length})
                    </div>
                    {data.conversations.length === 0 ? (
                        <div style={{ padding: 28, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
                            No social chat orders yet. Connect Meta/Twilio webhooks or click <strong>Test / Paste Chat</strong> above.
                        </div>
                    ) : (
                        <div style={{ maxHeight: 680, overflowY: 'auto' }}>
                            {data.conversations.map(conv => {
                                const ch = formatChannelBadge(conv.channel);
                                const st = formatStatusBadge(conv.status);
                                const active = conv.id === selectedId;
                                const lastMsg = conv.messages[conv.messages.length - 1]?.text || '';
                                return (
                                    <button
                                        key={conv.id}
                                        type="button"
                                        onClick={() => handleSelectConversation(conv)}
                                        style={{
                                            width: '100%',
                                            textAlign: 'left',
                                            padding: '12px 14px',
                                            background: active ? 'rgba(245, 197, 24, 0.08)' : 'transparent',
                                            border: 'none',
                                            borderBottom: '1px solid var(--color-border)',
                                            borderLeft: active ? '3px solid var(--color-accent)' : '3px solid transparent',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: 6,
                                        }}
                                    >
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                            <span style={{
                                                fontSize: 10,
                                                fontWeight: 700,
                                                padding: '2px 7px',
                                                borderRadius: 999,
                                                background: ch.bg,
                                                color: ch.color,
                                                border: `1px solid ${ch.border}`,
                                            }}>
                                                {ch.label}
                                            </span>
                                            <span style={{
                                                fontSize: 10,
                                                fontWeight: 700,
                                                padding: '2px 7px',
                                                borderRadius: 999,
                                                background: st.bg,
                                                color: st.color,
                                            }}>
                                                {st.label}
                                            </span>
                                        </div>

                                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                            {conv.extraction.customerName || conv.senderName || conv.senderHandle || conv.senderId}
                                            {conv.orderNumber && (
                                                <span style={{ color: 'var(--color-success-text)', marginLeft: 6, fontSize: 11 }}>
                                                    #{conv.orderNumber}
                                                </span>
                                            )}
                                        </div>

                                        <div style={{
                                            fontSize: 12,
                                            color: 'var(--color-text-muted)',
                                            whiteSpace: 'nowrap',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                        }}>
                                            {lastMsg}
                                        </div>

                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--color-text-muted)' }}>
                                            <span>
                                                {conv.extraction.items.length} item(s) · AI {Math.round(conv.extraction.confidence * 100)}%
                                            </span>
                                            <span>{new Date(conv.lastMessageAt).toLocaleDateString()}</span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Right Detail Panel */}
                {selectedConv ? (
                    <div style={{ ...cardStyle, padding: 20 }}>
                        <div style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 10,
                            paddingBottom: 14,
                            borderBottom: '1px solid var(--color-border)',
                            marginBottom: 16,
                        }}>
                            <div>
                                <div style={{ fontSize: 17, fontWeight: 800 }}>
                                    {selectedConv.senderName || selectedConv.senderHandle || selectedConv.senderId}
                                    {selectedConv.senderHandle && (
                                        <span style={{ fontSize: 12, color: 'var(--color-text-muted)', marginLeft: 8 }}>
                                            @{selectedConv.senderHandle}
                                        </span>
                                    )}
                                </div>
                                <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                                    <span>Channel: <strong>{selectedConv.channel.toUpperCase()}</strong></span>
                                    <span>AI Engine: <strong>{selectedConv.extraction.provider}</strong></span>
                                    <span>Confidence: <strong>{Math.round(selectedConv.extraction.confidence * 100)}%</strong></span>
                                </div>
                            </div>

                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    onClick={handleReExtract}
                                    disabled={actionBusy}
                                    style={{
                                        padding: '7px 12px',
                                        borderRadius: 8,
                                        background: 'var(--color-bg-tertiary, #18181b)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-secondary)',
                                        fontSize: 12,
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 6,
                                    }}
                                >
                                    <Sparkles size={13} />
                                    Re-run AI
                                </button>

                                {selectedConv.status !== 'order_created' && selectedConv.status !== 'dismissed' && (
                                    <button
                                        type="button"
                                        onClick={handleDismiss}
                                        disabled={actionBusy}
                                        style={{
                                            padding: '7px 12px',
                                            borderRadius: 8,
                                            background: 'rgba(239, 68, 68, 0.1)',
                                            border: '1px solid rgba(239, 68, 68, 0.35)',
                                            color: '#f87171',
                                            fontSize: 12,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 6,
                                        }}
                                    >
                                        <XCircle size={13} />
                                        Dismiss
                                    </button>
                                )}

                                {selectedConv.orderId && (
                                    <Link
                                        href={`/admin/orders/${selectedConv.orderId}`}
                                        style={{
                                            padding: '7px 14px',
                                            borderRadius: 8,
                                            background: 'var(--color-success-bg)',
                                            border: '1px solid rgba(34, 197, 94, 0.45)',
                                            color: 'var(--color-success-text)',
                                            fontSize: 12,
                                            fontWeight: 700,
                                            textDecoration: 'none',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 6,
                                        }}
                                    >
                                        Order #{selectedConv.orderNumber} <ExternalLink size={13} />
                                    </Link>
                                )}
                            </div>
                        </div>

                        {/* Missing Fields Warning */}
                        {selectedConv.status !== 'order_created' && selectedConv.extraction.missingFields.length > 0 && (
                            <div style={{
                                padding: '10px 14px',
                                borderRadius: 8,
                                background: 'var(--color-warning-bg)',
                                border: '1px solid rgba(245, 158, 11, 0.35)',
                                color: 'var(--color-warning-text)',
                                fontSize: 12,
                                marginBottom: 14,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                            }}>
                                <AlertTriangle size={15} />
                                <span>
                                    Missing info detected: <strong>{selectedConv.extraction.missingFields.join(', ')}</strong>. Fill below or wait for customer reply.
                                </span>
                            </div>
                        )}

                        {/* Chat Transcript & Live Reply Composer */}
                        <div style={{ marginBottom: 18 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>
                                    Live {selectedConv.channel.toUpperCase()} Chat ({selectedConv.messages.length} messages)
                                </span>
                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                    Auto-refreshes every 8s
                                </span>
                            </div>

                            <div
                                ref={chatScrollRef}
                                style={{
                                    background: 'var(--color-bg)',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 10,
                                    padding: 12,
                                    minHeight: 200,
                                    maxHeight: 340,
                                    overflowY: 'auto',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 10,
                                }}
                            >
                                {selectedConv.messages.map((m, i) => {
                                    const isMerchant = m.role === 'merchant';
                                    return (
                                        <div
                                            key={`${m.externalMessageId}-${i}`}
                                            style={{
                                                alignSelf: isMerchant ? 'flex-end' : 'flex-start',
                                                maxWidth: '82%',
                                                padding: '9px 12px',
                                                borderRadius: 10,
                                                background: isMerchant ? 'var(--color-badge-gold-bg)' : 'var(--color-bg-secondary)',
                                                border: `1px solid ${isMerchant ? 'var(--color-badge-gold-border)' : 'var(--color-border)'}`,
                                                color: 'var(--color-text-primary)',
                                                fontSize: 13,
                                            }}
                                        >
                                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 4, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                                                <strong>{isMerchant ? 'Store Reply' : (selectedConv.senderName || 'Customer')}</strong>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                                    <Clock size={10} /> {new Date(m.timestamp).toLocaleString()}
                                                </span>
                                            </div>
                                            {m.text && <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>}
                                            {Array.isArray(m.mediaUrls) && m.mediaUrls.length > 0 && (
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: m.text ? 8 : 0 }}>
                                                    {m.mediaUrls.map((rawUrl, mIdx) => {
                                                        const resolved = resolveDisplayMediaUrl(rawUrl);
                                                        if (!resolved) return null;
                                                        if (isLikelyVideoUrl(resolved)) {
                                                            return (
                                                                <video
                                                                    key={mIdx}
                                                                    src={resolved}
                                                                    controls
                                                                    style={{ maxWidth: 240, maxHeight: 180, borderRadius: 8, border: '1px solid var(--color-border)' }}
                                                                />
                                                            );
                                                        }
                                                        if (isLikelyPdfUrl(resolved)) {
                                                            return (
                                                                <a
                                                                    key={mIdx}
                                                                    href={resolved}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    style={{
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: 6,
                                                                        padding: '6px 10px',
                                                                        borderRadius: 8,
                                                                        background: 'var(--color-bg-tertiary)',
                                                                        border: '1px solid var(--color-border)',
                                                                        color: 'var(--color-text-primary)',
                                                                        fontSize: 12,
                                                                        textDecoration: 'none',
                                                                    }}
                                                                >
                                                                    <FileText size={14} /> Open PDF / Document
                                                                </a>
                                                            );
                                                        }
                                                        return (
                                                            <a key={mIdx} href={resolved} target="_blank" rel="noopener noreferrer">
                                                                <img
                                                                    src={resolved}
                                                                    alt="Chat attachment"
                                                                    style={{
                                                                        maxWidth: 220,
                                                                        maxHeight: 180,
                                                                        objectFit: 'cover',
                                                                        borderRadius: 8,
                                                                        border: '1px solid var(--color-border)',
                                                                        display: 'block',
                                                                    }}
                                                                />
                                                            </a>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                            {!m.text && (!m.mediaUrls || m.mediaUrls.length === 0) && (
                                                <div style={{ color: 'var(--color-text-muted)' }}>(Media attachment)</div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Outbound credentials notice if live Meta channel is not configured yet */}
                            {!selectedConv.threadId.startsWith('sim_') &&
                                ((selectedConv.channel === 'whatsapp' && !data.integrationStatus.whatsappOutboundConfigured) ||
                                    (selectedConv.channel === 'messenger' && !data.integrationStatus.messengerOutboundConfigured) ||
                                    (selectedConv.channel === 'instagram' && !data.integrationStatus.instagramOutboundConfigured)) && (
                                    <div style={{
                                        marginTop: 8,
                                        padding: '8px 12px',
                                        borderRadius: 8,
                                        background: 'var(--color-warning-bg)',
                                        border: '1px solid rgba(245, 158, 11, 0.35)',
                                        color: 'var(--color-warning-text)',
                                        fontSize: 12,
                                    }}>
                                        Outbound {selectedConv.channel.toUpperCase()} token is not configured in Vercel yet — open <strong>Webhook &amp; AI Setup</strong> above to see the required env vars.
                                    </div>
                                )}

                            {/* Direct Reply Form (Text + Photo / File + Catalog Product) */}
                            <form
                                onSubmit={handleSendReply}
                                style={{
                                    marginTop: 10,
                                    padding: 10,
                                    borderRadius: 10,
                                    background: 'var(--color-bg-tertiary)',
                                    border: '1px solid var(--color-border)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 8,
                                }}
                            >
                                {(replyFile || replyMediaUrl) && (
                                    <div style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: 10,
                                        padding: '6px 10px',
                                        borderRadius: 8,
                                        background: 'var(--color-bg-secondary)',
                                        border: '1px solid var(--color-border)',
                                        fontSize: 12,
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                            {replyFilePreviewUrl || replyMediaUrl ? (
                                                <img
                                                    src={replyFilePreviewUrl || replyMediaUrl}
                                                    alt="Attachment preview"
                                                    style={{ width: 34, height: 34, objectFit: 'cover', borderRadius: 6 }}
                                                />
                                            ) : (
                                                <Paperclip size={14} />
                                            )}
                                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-text-primary)' }}>
                                                {replyFile ? replyFile.name : replyMediaUrl}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setReplyFile(null);
                                                setReplyMediaUrl('');
                                                if (fileInputRef.current) fileInputRef.current.value = '';
                                            }}
                                            aria-label="Remove attachment"
                                            style={{
                                                background: 'transparent',
                                                border: 'none',
                                                color: 'var(--color-text-muted)',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            <X size={14} />
                                        </button>
                                    </div>
                                )}

                                <textarea
                                    rows={2}
                                    value={replyText}
                                    onChange={e => setReplyText(e.target.value)}
                                    onKeyDown={e => {
                                        if (e.key === 'Enter' && !e.shiftKey) {
                                            e.preventDefault();
                                            void handleSendReply();
                                        }
                                    }}
                                    placeholder={`Reply directly via ${selectedConv.channel.toUpperCase()} (Enter to send, Shift+Enter for new line)...`}
                                    disabled={sendingReply}
                                    style={{ ...inputStyle, resize: 'vertical', background: 'var(--color-bg)' }}
                                />

                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                        <input
                                            ref={fileInputRef}
                                            type="file"
                                            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,application/pdf"
                                            style={{ display: 'none' }}
                                            onChange={e => {
                                                const f = e.target.files?.[0] || null;
                                                if (f) {
                                                    setReplyMediaUrl('');
                                                    setReplyFile(f);
                                                }
                                            }}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => fileInputRef.current?.click()}
                                            disabled={sendingReply}
                                            style={{
                                                padding: '6px 10px',
                                                borderRadius: 8,
                                                background: 'var(--color-bg-secondary)',
                                                border: '1px solid var(--color-border)',
                                                color: 'var(--color-text-primary)',
                                                fontSize: 12,
                                                fontWeight: 600,
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: 5,
                                            }}
                                        >
                                            <ImageIcon size={13} /> Photo / File
                                        </button>

                                        {data.catalog.length > 0 && (
                                            <select
                                                defaultValue=""
                                                onChange={e => {
                                                    if (e.target.value) {
                                                        handleAttachProductFromCatalog(e.target.value);
                                                        e.target.value = '';
                                                    }
                                                }}
                                                disabled={sendingReply}
                                                style={{ ...inputStyle, width: 190, padding: '6px 8px', fontSize: 12 }}
                                                aria-label="Send catalog product"
                                            >
                                                <option value="">+ Share Product &amp; Photo</option>
                                                {data.catalog.map(p => (
                                                    <option key={p.productId} value={p.productId}>
                                                        {p.name} (৳{p.sizes[0]?.price ?? p.basePrice})
                                                    </option>
                                                ))}
                                            </select>
                                        )}
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={sendingReply || (!replyText.trim() && !replyFile && !replyMediaUrl.trim())}
                                        style={{
                                            padding: '7px 14px',
                                            borderRadius: 8,
                                            background: 'var(--color-accent)',
                                            color: '#0a0a0b',
                                            border: 'none',
                                            fontSize: 12,
                                            fontWeight: 700,
                                            cursor: sendingReply ? 'not-allowed' : 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 6,
                                            opacity: sendingReply || (!replyText.trim() && !replyFile && !replyMediaUrl.trim()) ? 0.6 : 1,
                                        }}
                                    >
                                        {sendingReply ? (
                                            <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                                        ) : (
                                            <Send size={13} />
                                        )}
                                        {sendingReply ? 'Sending...' : `Send via ${selectedConv.channel.toUpperCase()}`}
                                    </button>
                                </div>
                            </form>
                        </div>

                        {/* Extracted Order Details Editor */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 14 }}>
                            <div>
                                <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4 }}>
                                    <User size={12} /> Customer Name *
                                </label>
                                <input
                                    type="text"
                                    value={editName}
                                    disabled={selectedConv.status === 'order_created'}
                                    onChange={e => setEditName(e.target.value)}
                                    style={inputStyle}
                                />
                            </div>
                            <div>
                                <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4 }}>
                                    <Phone size={12} /> Mobile Number (11 digits) *
                                </label>
                                <input
                                    type="text"
                                    placeholder="017XXXXXXXX"
                                    value={editPhone}
                                    disabled={selectedConv.status === 'order_created'}
                                    onChange={e => setEditPhone(e.target.value)}
                                    style={inputStyle}
                                />
                            </div>
                            <div>
                                <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4 }}>
                                    <MapPin size={12} /> City / District *
                                </label>
                                <input
                                    type="text"
                                    value={editCity}
                                    disabled={selectedConv.status === 'order_created'}
                                    onChange={e => setEditCity(e.target.value)}
                                    style={inputStyle}
                                />
                            </div>
                        </div>

                        <div style={{ marginBottom: 14 }}>
                            <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block', marginBottom: 4 }}>
                                Full Delivery Address *
                            </label>
                            <input
                                type="text"
                                value={editAddress}
                                disabled={selectedConv.status === 'order_created'}
                                onChange={e => setEditAddress(e.target.value)}
                                style={inputStyle}
                            />
                        </div>

                        {/* Matched Products */}
                        <div style={{ marginBottom: 16 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                    <Package size={13} /> Detected Products
                                </span>
                                {selectedConv.status !== 'order_created' && (
                                    <button
                                        type="button"
                                        onClick={addEmptyProductRow}
                                        style={{
                                            padding: '4px 10px',
                                            borderRadius: 6,
                                            background: 'var(--color-bg-tertiary, #18181b)',
                                            border: '1px solid var(--color-border)',
                                            color: 'var(--color-accent)',
                                            fontSize: 12,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 4,
                                        }}
                                    >
                                        <Plus size={12} /> Add Product
                                    </button>
                                )}
                            </div>

                            {editItems.length === 0 ? (
                                <div style={{ fontSize: 12, color: 'var(--color-text-muted)', padding: '10px 0' }}>
                                    No products matched automatically. Click <strong>Add Product</strong> to select from catalog.
                                </div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    {editItems.map((row, idx) => {
                                        const prod = data.catalog.find(p => p.productId === row.productId);
                                        return (
                                            <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 140px 80px 36px', gap: 8, alignItems: 'center' }}>
                                                <select
                                                    value={row.productId}
                                                    disabled={selectedConv.status === 'order_created'}
                                                    onChange={e => {
                                                        const newPid = e.target.value;
                                                        const nextProd = data.catalog.find(p => p.productId === newPid);
                                                        setEditItems(prev => prev.map((it, i) => i === idx ? {
                                                            ...it,
                                                            productId: newPid,
                                                            sizeId: nextProd?.sizes[0]?.sizeId || '',
                                                        } : it));
                                                    }}
                                                    style={inputStyle}
                                                >
                                                    {data.catalog.map(p => (
                                                        <option key={p.productId} value={p.productId}>
                                                            {p.name} (৳{p.sizes[0]?.price ?? p.basePrice})
                                                        </option>
                                                    ))}
                                                </select>

                                                <select
                                                    value={row.sizeId}
                                                    disabled={selectedConv.status === 'order_created' || !prod?.sizes.length}
                                                    onChange={e => setEditItems(prev => prev.map((it, i) => i === idx ? { ...it, sizeId: e.target.value } : it))}
                                                    style={inputStyle}
                                                >
                                                    {prod?.sizes.length ? (
                                                        prod.sizes.map(sz => (
                                                            <option key={sz.sizeId} value={sz.sizeId}>
                                                                {sz.label} (৳{sz.price})
                                                            </option>
                                                        ))
                                                    ) : (
                                                        <option value="">Standard</option>
                                                    )}
                                                </select>

                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={20}
                                                    value={row.quantity}
                                                    disabled={selectedConv.status === 'order_created'}
                                                    onChange={e => setEditItems(prev => prev.map((it, i) => i === idx ? { ...it, quantity: Math.max(1, parseInt(e.target.value, 10) || 1) } : it))}
                                                    style={inputStyle}
                                                />

                                                {selectedConv.status !== 'order_created' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setEditItems(prev => prev.filter((_, i) => i !== idx))}
                                                        style={{
                                                            padding: 8,
                                                            borderRadius: 8,
                                                            background: 'rgba(239, 68, 68, 0.1)',
                                                            border: '1px solid rgba(239, 68, 68, 0.3)',
                                                            color: '#f87171',
                                                            cursor: 'pointer',
                                                        }}
                                                        aria-label="Remove product"
                                                    >
                                                        <Trash2 size={14} />
                                                    </button>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <div style={{ marginBottom: 16 }}>
                            <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block', marginBottom: 4 }}>
                                Internal Note (optional)
                            </label>
                            <input
                                type="text"
                                value={editNotes}
                                disabled={selectedConv.status === 'order_created'}
                                onChange={e => setEditNotes(e.target.value)}
                                style={inputStyle}
                            />
                        </div>

                        {selectedConv.status !== 'order_created' && (
                            <div style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                paddingTop: 14,
                                borderTop: '1px solid var(--color-border)',
                                flexWrap: 'wrap',
                                gap: 10,
                            }}>
                                <div style={{ fontSize: 13 }}>
                                    Estimated Product Subtotal: <strong>৳{estimatedSubtotal.toLocaleString()}</strong>{' '}
                                    <span style={{ color: 'var(--color-text-muted)', fontSize: 12 }}>
                                        (+ shipping at store rate)
                                    </span>
                                </div>

                                <button
                                    type="button"
                                    onClick={handleApproveAndCreate}
                                    disabled={actionBusy}
                                    style={{
                                        padding: '10px 20px',
                                        borderRadius: 10,
                                        background: 'var(--color-accent)',
                                        color: '#0a0a0b',
                                        border: 'none',
                                        fontWeight: 800,
                                        fontSize: 13,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 8,
                                    }}
                                >
                                    <CheckCircle2 size={16} />
                                    {actionBusy ? 'Creating Order...' : `Approve & Create ${selectedConv.channel.toUpperCase()} Order`}
                                </button>
                            </div>
                        )}
                    </div>
                ) : (
                    <div style={{ ...cardStyle, padding: 48, textAlign: 'center', color: 'var(--color-text-muted)' }}>
                        Select a conversation on the left or click <strong>Test / Paste Chat</strong> to test AI order extraction.
                    </div>
                )}
            </div>

            {/* Simulator / Paste Chat Modal */}
            {simModalOpen && (
                <div
                    onClick={() => setSimModalOpen(false)}
                    style={{
                        position: 'fixed',
                        inset: 0,
                        background: 'rgba(0,0,0,0.65)',
                        zIndex: 1000,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 20,
                    }}
                >
                    <div
                        onClick={e => e.stopPropagation()}
                        style={{
                            ...cardStyle,
                            width: '100%',
                            maxWidth: 520,
                            padding: 24,
                            boxShadow: '0 24px 60px rgba(0,0,0,0.55)',
                        }}
                    >
                        <h2 style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 800 }}>
                            Test / Paste Social Chat Message
                        </h2>
                        <p style={{ margin: '0 0 16px', fontSize: 12, color: 'var(--color-text-muted)' }}>
                            Paste a real Instagram, Messenger, or WhatsApp message (English, Bangla, or Banglish) to run the AI extractor and merge into the conversation queue.
                        </p>

                        <form onSubmit={handleSimulateSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                                <div>
                                    <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block', marginBottom: 4 }}>
                                        Channel
                                    </label>
                                    <select value={simChannel} onChange={e => setSimChannel(e.target.value as SocialChannel)} style={inputStyle}>
                                        <option value="instagram">Instagram DM</option>
                                        <option value="messenger">Facebook Messenger</option>
                                        <option value="whatsapp">WhatsApp</option>
                                    </select>
                                </div>
                                <div>
                                    <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block', marginBottom: 4 }}>
                                        Thread ID (optional, reuses open chat)
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="e.g. ig_user_101"
                                        value={simThreadId}
                                        onChange={e => setSimThreadId(e.target.value)}
                                        style={inputStyle}
                                    />
                                </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                                <div>
                                    <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block', marginBottom: 4 }}>
                                        Sender Profile Name
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="e.g. Ayesha Rahman"
                                        value={simName}
                                        onChange={e => setSimName(e.target.value)}
                                        style={inputStyle}
                                    />
                                </div>
                                <div>
                                    <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block', marginBottom: 4 }}>
                                        Handle or Phone (optional)
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="@ayesha_beauty or 017..."
                                        value={simHandle || simPhone}
                                        onChange={e => {
                                            const v = e.target.value;
                                            if (/^\+?0?1\d*/.test(v.replace(/\s+/g, ''))) {
                                                setSimPhone(v);
                                                setSimHandle('');
                                            } else {
                                                setSimHandle(v);
                                                setSimPhone('');
                                            }
                                        }}
                                        style={inputStyle}
                                    />
                                </div>
                            </div>

                            <div>
                                <label style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block', marginBottom: 4 }}>
                                    Customer Chat Message *
                                </label>
                                <textarea
                                    rows={4}
                                    required
                                    placeholder={'Example:\n"Vai Bare Anatomy Anti Dandruff Shampoo 1ta lagbe.\nName: Tanvir Ahmed\nPhone: 01712345678\nHouse 12, Road 5, Dhanmondi, Dhaka"'}
                                    value={simMessage}
                                    onChange={e => setSimMessage(e.target.value)}
                                    style={{ ...inputStyle, resize: 'vertical' }}
                                />
                            </div>

                            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--color-text-secondary)', cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    checked={simAutoCreate}
                                    onChange={e => setSimAutoCreate(e.target.checked)}
                                />
                                Auto-create OMS order immediately if AI extracts complete items, phone &amp; address
                            </label>

                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                                <button
                                    type="button"
                                    onClick={() => setSimModalOpen(false)}
                                    style={{
                                        padding: '8px 14px',
                                        borderRadius: 8,
                                        background: 'transparent',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-secondary)',
                                        fontSize: 13,
                                        cursor: 'pointer',
                                    }}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={simSubmitting}
                                    style={{
                                        padding: '8px 16px',
                                        borderRadius: 8,
                                        background: 'var(--color-accent)',
                                        color: '#0a0a0b',
                                        border: 'none',
                                        fontWeight: 700,
                                        fontSize: 13,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 6,
                                    }}
                                >
                                    <Send size={14} />
                                    {simSubmitting ? 'Analyzing...' : 'Run AI Extraction'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
