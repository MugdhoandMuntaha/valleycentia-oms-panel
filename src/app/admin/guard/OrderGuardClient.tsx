'use client';

import React, { useState } from 'react';
import {
    Shield,
    ShieldAlert,
    ShieldCheck,
    Globe,
    Smartphone,
    Laptop,
    Plus,
    Search,
    Trash2,
    ToggleLeft,
    ToggleRight,
    RefreshCw,
    Sliders,
    Zap,
    PauseCircle,
    CheckCircle2,
    AlertTriangle,
    X,
    Loader2,
} from 'lucide-react';
import {
    BlockedEntityItem,
    OrderGuardOverviewStats,
    addBlockedEntityAction,
    toggleBlockedEntityAction,
    deleteBlockedEntityAction,
    updateOrderGuardSettingsAction,
    getBlockedEntitiesList,
    getOrderGuardOverviewStats,
} from '@/lib/db/omsQueries';
import { OrderGuardConfig } from '@/lib/fraud/orderGuard';

interface OrderGuardClientProps {
    initialEntities: BlockedEntityItem[];
    initialStats: OrderGuardOverviewStats;
    initialConfig: OrderGuardConfig;
}

export default function OrderGuardClient({
    initialEntities,
    initialStats,
    initialConfig,
}: OrderGuardClientProps) {
    const [entities, setEntities] = useState<BlockedEntityItem[]>(initialEntities);
    const [stats, setStats] = useState<OrderGuardOverviewStats>(initialStats);
    const [config, setConfig] = useState<OrderGuardConfig>(initialConfig);

    const [activeTab, setActiveTab] = useState<'blocklist' | 'settings'>('blocklist');
    const [searchQuery, setSearchQuery] = useState('');
    const [typeFilter, setTypeFilter] = useState<string>('all');
    const [loading, setLoading] = useState(false);

    // Modal state for adding a new block
    const [addModalOpen, setAddModalOpen] = useState(false);
    const [newType, setNewType] = useState<'phone' | 'ip' | 'device' | 'postal_code'>('phone');
    const [newValue, setNewValue] = useState('');
    const [newAction, setNewAction] = useState<'block' | 'hold' | 'otp_required'>('block');
    const [newReason, setNewReason] = useState('Excessive COD cancellations / abusive ordering pattern');
    const [newNotes, setNewNotes] = useState('');
    const [newExpiryDays, setNewExpiryDays] = useState<string>('0');
    const [savingBlock, setSavingBlock] = useState(false);

    // Settings form state
    const [settingsForm, setSettingsForm] = useState<OrderGuardConfig>(initialConfig);
    const [savingSettings, setSavingSettings] = useState(false);

    // Toast state
    const [toast, setToast] = useState<{ type: 'ok' | 'err'; message: string } | null>(null);

    const showToast = (type: 'ok' | 'err', message: string) => {
        setToast({ type, message });
        setTimeout(() => setToast(null), 3500);
    };

    const handleRefresh = async () => {
        setLoading(true);
        try {
            const [freshEntities, freshStats] = await Promise.all([
                getBlockedEntitiesList({ limit: 100 }),
                getOrderGuardOverviewStats(),
            ]);
            setEntities(freshEntities);
            setStats(freshStats);
            showToast('ok', 'Order Guard status refreshed');
        } catch {
            showToast('err', 'Failed to refresh data');
        } finally {
            setLoading(false);
        }
    };

    const handleToggleActive = async (id: string, currentActive: boolean) => {
        const nextActive = !currentActive;
        // Optimistic update
        setEntities(prev => prev.map(e => e.id === id ? { ...e, isActive: nextActive } : e));
        const res = await toggleBlockedEntityAction(id, nextActive);
        if (res.success) {
            showToast('ok', `Block rule marked ${nextActive ? 'Active' : 'Inactive'}`);
        } else {
            showToast('err', res.error || 'Failed to update rule');
            setEntities(prev => prev.map(e => e.id === id ? { ...e, isActive: currentActive } : e));
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to delete this block rule?')) return;
        setEntities(prev => prev.filter(e => e.id !== id));
        const res = await deleteBlockedEntityAction(id);
        if (res.success) {
            showToast('ok', 'Block rule deleted');
            handleRefresh();
        } else {
            showToast('err', res.error || 'Failed to delete rule');
        }
    };

    const handleCreateBlock = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newValue.trim()) {
            showToast('err', 'Target value is required');
            return;
        }

        setSavingBlock(true);
        try {
            const days = parseInt(newExpiryDays, 10);
            const res = await addBlockedEntityAction({
                type: newType,
                value: newValue.trim(),
                action: newAction,
                reason: newReason.trim(),
                notes: newNotes.trim(),
                expiresDays: days > 0 ? days : null,
            });

            if (res.success) {
                showToast('ok', `Successfully blacklisted ${newType.toUpperCase()}: ${newValue.trim()}`);
                setAddModalOpen(false);
                setNewValue('');
                setNewNotes('');
                handleRefresh();
            } else {
                showToast('err', res.error || 'Failed to create block');
            }
        } finally {
            setSavingBlock(false);
        }
    };

    const handleSaveSettings = async (e: React.FormEvent) => {
        e.preventDefault();
        setSavingSettings(true);
        try {
            const res = await updateOrderGuardSettingsAction(settingsForm);
            if (res.success && res.config) {
                setConfig(res.config);
                showToast('ok', 'Order Guard parameters saved and applied');
            } else {
                showToast('err', res.error || 'Failed to save settings');
            }
        } finally {
            setSavingSettings(false);
        }
    };

    const filteredEntities = entities.filter(item => {
        if (typeFilter !== 'all' && item.type !== typeFilter) return false;
        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            return (
                item.value.toLowerCase().includes(q) ||
                item.reason.toLowerCase().includes(q) ||
                (item.notes && item.notes.toLowerCase().includes(q))
            );
        }
        return true;
    });

    const getTypeIcon = (type: string) => {
        switch (type) {
            case 'phone':
                return <Smartphone size={14} className="text-amber-500" />;
            case 'ip':
                return <Globe size={14} className="text-blue-500" />;
            case 'device':
                return <Laptop size={14} className="text-purple-500" />;
            default:
                return <ShieldAlert size={14} className="text-red-500" />;
        }
    };

    return (
        <div style={{ padding: '24px 32px', maxWidth: 1400, margin: '0 auto', color: 'var(--color-text-primary)' }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div style={{
                            padding: 8,
                            borderRadius: 'var(--radius-md)',
                            background: 'rgba(239, 68, 68, 0.12)',
                            color: '#ef4444',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}>
                            <Shield size={24} />
                        </div>
                        <div>
                            <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>
                                Order Guard & Anti-Fraud Defense
                            </h1>
                            <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: '2px 0 0' }}>
                                Velocity rate limiting, automated abuse interception, and multi-courier fraud shielding
                            </p>
                        </div>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <button
                        onClick={handleRefresh}
                        disabled={loading}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '8px 14px',
                            borderRadius: 'var(--radius-md)',
                            background: 'var(--color-bg-secondary)',
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text-secondary)',
                            fontSize: 13,
                            cursor: 'pointer',
                        }}
                    >
                        <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                        Refresh
                    </button>
                    <button
                        onClick={() => setAddModalOpen(true)}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '8px 16px',
                            borderRadius: 'var(--radius-md)',
                            background: '#ef4444',
                            border: 'none',
                            color: '#ffffff',
                            fontWeight: 600,
                            fontSize: 13,
                            cursor: 'pointer',
                            boxShadow: '0 2px 8px rgba(239, 68, 68, 0.25)',
                        }}
                    >
                        <Plus size={16} />
                        Blacklist Entity
                    </button>
                </div>
            </div>

            {/* Top KPI Cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16, marginBottom: 24 }}>
                <div style={{
                    padding: 16,
                    borderRadius: 'var(--radius-lg)',
                    background: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                }}>
                    <div style={{
                        padding: 12,
                        borderRadius: 'var(--radius-md)',
                        background: 'rgba(245, 158, 11, 0.12)',
                        color: '#f59e0b',
                    }}>
                        <Smartphone size={22} />
                    </div>
                    <div>
                        <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.activeBlockedPhones}</div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Blacklisted Phones</div>
                    </div>
                </div>

                <div style={{
                    padding: 16,
                    borderRadius: 'var(--radius-lg)',
                    background: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                }}>
                    <div style={{
                        padding: 12,
                        borderRadius: 'var(--radius-md)',
                        background: 'rgba(59, 130, 246, 0.12)',
                        color: '#3b82f6',
                    }}>
                        <Globe size={22} />
                    </div>
                    <div>
                        <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.activeBlockedIps}</div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Blocked IP Addresses</div>
                    </div>
                </div>

                <div style={{
                    padding: 16,
                    borderRadius: 'var(--radius-lg)',
                    background: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                }}>
                    <div style={{
                        padding: 12,
                        borderRadius: 'var(--radius-md)',
                        background: 'rgba(239, 68, 68, 0.12)',
                        color: '#ef4444',
                    }}>
                        <Zap size={22} />
                    </div>
                    <div>
                        <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.totalInterceptedAttempts}</div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Interceptions Blocked</div>
                    </div>
                </div>

                <div style={{
                    padding: 16,
                    borderRadius: 'var(--radius-lg)',
                    background: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                }}>
                    <div style={{
                        padding: 12,
                        borderRadius: 'var(--radius-md)',
                        background: 'rgba(168, 85, 247, 0.12)',
                        color: '#a855f7',
                    }}>
                        <PauseCircle size={22} />
                    </div>
                    <div>
                        <div style={{ fontSize: 22, fontWeight: 700 }}>{stats.heldOrdersCount}</div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Orders Currently On Hold</div>
                    </div>
                </div>
            </div>

            {/* Tabs */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 20, borderBottom: '1px solid var(--color-border)', paddingBottom: 8 }}>
                <button
                    onClick={() => setActiveTab('blocklist')}
                    style={{
                        padding: '8px 16px',
                        borderRadius: 'var(--radius-md)',
                        background: activeTab === 'blocklist' ? 'var(--color-accent-glow)' : 'transparent',
                        color: activeTab === 'blocklist' ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                        fontWeight: 600,
                        fontSize: 14,
                        border: 'none',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                    }}
                >
                    <ShieldAlert size={16} />
                    Blacklist Rules & Entities ({entities.length})
                </button>
                <button
                    onClick={() => setActiveTab('settings')}
                    style={{
                        padding: '8px 16px',
                        borderRadius: 'var(--radius-md)',
                        background: activeTab === 'settings' ? 'var(--color-accent-glow)' : 'transparent',
                        color: activeTab === 'settings' ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                        fontWeight: 600,
                        fontSize: 14,
                        border: 'none',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                    }}
                >
                    <Sliders size={16} />
                    Velocity Thresholds & Guard Policy
                </button>
            </div>

            {/* Tab 1: Blacklist Management */}
            {activeTab === 'blocklist' && (
                <div style={{ background: 'var(--color-bg-secondary)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)', overflow: 'hidden' }}>
                    {/* Filter Bar */}
                    <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--color-border)', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                        <div style={{ position: 'relative', flex: 1, minWidth: 260 }}>
                            <Search size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
                            <input
                                type="text"
                                placeholder="Search by phone, IP, device ID, or reason..."
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '8px 12px 8px 36px',
                                    borderRadius: 'var(--radius-md)',
                                    background: 'var(--color-bg-tertiary)',
                                    border: '1px solid var(--color-border)',
                                    color: 'var(--color-text-primary)',
                                    fontSize: 13,
                                    outline: 'none',
                                }}
                            />
                        </div>

                        <div style={{ display: 'flex', gap: 6 }}>
                            {['all', 'phone', 'ip', 'device'].map(type => (
                                <button
                                    key={type}
                                    onClick={() => setTypeFilter(type)}
                                    style={{
                                        padding: '6px 12px',
                                        borderRadius: 'var(--radius-md)',
                                        background: typeFilter === type ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
                                        color: typeFilter === type ? '#000' : 'var(--color-text-secondary)',
                                        fontWeight: 600,
                                        fontSize: 12,
                                        border: '1px solid var(--color-border)',
                                        cursor: 'pointer',
                                        textTransform: 'uppercase',
                                    }}
                                >
                                    {type}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Table */}
                    <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, textAlign: 'left' }}>
                            <thead>
                                <tr style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-muted)', borderBottom: '1px solid var(--color-border)' }}>
                                    <th style={{ padding: '12px 20px', fontWeight: 600 }}>Target Entity</th>
                                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Type</th>
                                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Enforcement Action</th>
                                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Reason & Notes</th>
                                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Hits</th>
                                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Status</th>
                                    <th style={{ padding: '12px 20px', fontWeight: 600, textAlign: 'right' }}>Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredEntities.length === 0 ? (
                                    <tr>
                                        <td colSpan={7} style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                            <ShieldCheck size={40} style={{ margin: '0 auto 12px', opacity: 0.4, color: 'var(--color-accent)' }} />
                                            <div>No blocked entities found matching your filters.</div>
                                        </td>
                                    </tr>
                                ) : (
                                    filteredEntities.map(item => (
                                        <tr
                                            key={item.id}
                                            style={{
                                                borderBottom: '1px solid var(--color-border)',
                                                opacity: item.isActive ? 1 : 0.6,
                                            }}
                                        >
                                            <td style={{ padding: '12px 20px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                                    {getTypeIcon(item.type)}
                                                    <span>{item.value}</span>
                                                </div>
                                            </td>
                                            <td style={{ padding: '12px 16px' }}>
                                                <span style={{
                                                    fontSize: 11,
                                                    fontWeight: 600,
                                                    padding: '2px 8px',
                                                    borderRadius: 'var(--radius-sm)',
                                                    background: 'var(--color-bg-tertiary)',
                                                    border: '1px solid var(--color-border)',
                                                    textTransform: 'uppercase',
                                                }}>
                                                    {item.type}
                                                </span>
                                            </td>
                                            <td style={{ padding: '12px 16px' }}>
                                                <span style={{
                                                    fontSize: 11,
                                                    fontWeight: 700,
                                                    padding: '3px 10px',
                                                    borderRadius: 'var(--radius-full)',
                                                    background: item.action === 'block' ? 'rgba(239, 68, 68, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                                                    color: item.action === 'block' ? '#ef4444' : '#f59e0b',
                                                    textTransform: 'uppercase',
                                                }}>
                                                    {item.action === 'block' ? 'Reject Order' : item.action === 'hold' ? 'Auto-Hold' : 'Require OTP'}
                                                </span>
                                            </td>
                                            <td style={{ padding: '12px 16px', maxWidth: 300 }}>
                                                <div style={{ color: 'var(--color-text-primary)', fontWeight: 500 }}>{item.reason}</div>
                                                {item.notes && <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>{item.notes}</div>}
                                            </td>
                                            <td style={{ padding: '12px 16px' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                                    <span style={{ fontWeight: 700, color: item.hitCount > 0 ? '#ef4444' : 'var(--color-text-muted)' }}>
                                                        {item.hitCount}
                                                    </span>
                                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>attempts</span>
                                                </div>
                                            </td>
                                            <td style={{ padding: '12px 16px' }}>
                                                <button
                                                    onClick={() => handleToggleActive(item.id, item.isActive)}
                                                    style={{
                                                        background: 'none',
                                                        border: 'none',
                                                        cursor: 'pointer',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: 6,
                                                        color: item.isActive ? '#22c55e' : 'var(--color-text-muted)',
                                                        fontSize: 12,
                                                        fontWeight: 600,
                                                    }}
                                                >
                                                    {item.isActive ? <ToggleRight size={22} /> : <ToggleLeft size={22} />}
                                                    {item.isActive ? 'Active' : 'Disabled'}
                                                </button>
                                            </td>
                                            <td style={{ padding: '12px 20px', textAlign: 'right' }}>
                                                <button
                                                    onClick={() => handleDelete(item.id)}
                                                    style={{
                                                        background: 'none',
                                                        border: 'none',
                                                        color: 'var(--color-text-muted)',
                                                        cursor: 'pointer',
                                                        padding: 6,
                                                        borderRadius: 'var(--radius-sm)',
                                                    }}
                                                    title="Delete block rule"
                                                >
                                                    <Trash2 size={16} />
                                                </button>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Tab 2: Velocity & Policy Settings */}
            {activeTab === 'settings' && (
                <div style={{ maxWidth: 840, background: 'var(--color-bg-secondary)', padding: 24, borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)' }}>
                    <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 16px' }}>
                        Automated Order Guard Policy & Velocity Limits
                    </h2>

                    <form onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6, color: 'var(--color-text-secondary)' }}>
                                    MAX ORDERS PER PHONE / HOUR
                                </label>
                                <input
                                    type="number"
                                    min={1}
                                    max={20}
                                    value={settingsForm.maxOrdersPerPhonePerHour}
                                    onChange={e => setSettingsForm({ ...settingsForm, maxOrdersPerPhonePerHour: parseInt(e.target.value, 10) || 1 })}
                                    style={{
                                        width: '100%',
                                        padding: '10px 14px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 14,
                                    }}
                                />
                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4, display: 'block' }}>
                                    Orders beyond this placed in 1 hour are automatically held for review.
                                </span>
                            </div>

                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6, color: 'var(--color-text-secondary)' }}>
                                    MAX ORDERS PER PHONE / DAY
                                </label>
                                <input
                                    type="number"
                                    min={1}
                                    max={50}
                                    value={settingsForm.maxOrdersPerPhonePerDay}
                                    onChange={e => setSettingsForm({ ...settingsForm, maxOrdersPerPhonePerDay: parseInt(e.target.value, 10) || 1 })}
                                    style={{
                                        width: '100%',
                                        padding: '10px 14px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 14,
                                    }}
                                />
                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4, display: 'block' }}>
                                    Maximum legitimate retail orders per phone in a 24-hour window.
                                </span>
                            </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6, color: 'var(--color-text-secondary)' }}>
                                    MAX ORDERS PER IP / HOUR
                                </label>
                                <input
                                    type="number"
                                    min={1}
                                    max={50}
                                    value={settingsForm.maxOrdersPerIpPerHour}
                                    onChange={e => setSettingsForm({ ...settingsForm, maxOrdersPerIpPerHour: parseInt(e.target.value, 10) || 1 })}
                                    style={{
                                        width: '100%',
                                        padding: '10px 14px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 14,
                                    }}
                                />
                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4, display: 'block' }}>
                                    Prevents automated bot attacks and high-speed multi-phone submissions from one IP.
                                </span>
                            </div>

                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6, color: 'var(--color-text-secondary)' }}>
                                    DUPLICATE COOLDOWN (SECONDS)
                                </label>
                                <input
                                    type="number"
                                    min={30}
                                    max={1800}
                                    value={settingsForm.duplicateOrderCooldownSeconds}
                                    onChange={e => setSettingsForm({ ...settingsForm, duplicateOrderCooldownSeconds: parseInt(e.target.value, 10) || 60 })}
                                    style={{
                                        width: '100%',
                                        padding: '10px 14px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 14,
                                    }}
                                />
                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4, display: 'block' }}>
                                    Flags repeated customer button-clicks or duplicate submissions.
                                </span>
                            </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6, color: 'var(--color-text-secondary)' }}>
                                    AUTO-HOLD RISK SCORE THRESHOLD (%)
                                </label>
                                <input
                                    type="number"
                                    min={30}
                                    max={95}
                                    value={settingsForm.autoHoldScoreThreshold}
                                    onChange={e => setSettingsForm({ ...settingsForm, autoHoldScoreThreshold: parseInt(e.target.value, 10) || 60 })}
                                    style={{
                                        width: '100%',
                                        padding: '10px 14px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 14,
                                    }}
                                />
                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4, display: 'block' }}>
                                    Orders with fraud score at or above this score are set to On Hold.
                                </span>
                            </div>

                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6, color: 'var(--color-text-secondary)' }}>
                                    HARD BLOCK SCORE THRESHOLD (%)
                                </label>
                                <input
                                    type="number"
                                    min={50}
                                    max={100}
                                    value={settingsForm.blockScoreThreshold}
                                    onChange={e => setSettingsForm({ ...settingsForm, blockScoreThreshold: parseInt(e.target.value, 10) || 85 })}
                                    style={{
                                        width: '100%',
                                        padding: '10px 14px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 14,
                                    }}
                                />
                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4, display: 'block' }}>
                                    Confirmed abusive profiles above this score cannot submit checkout.
                                </span>
                            </div>
                        </div>

                        <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    checked={settingsForm.enableAbuseBlocking}
                                    onChange={e => setSettingsForm({ ...settingsForm, enableAbuseBlocking: e.target.checked })}
                                    style={{ width: 16, height: 16, accentColor: 'var(--color-accent)' }}
                                />
                                <span style={{ fontSize: 13, fontWeight: 600 }}>
                                    Enable Active Abuse Interception (Blacklist checking on new orders)
                                </span>
                            </label>

                            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    checked={settingsForm.enablePhoneOtpVerification}
                                    onChange={e => setSettingsForm({ ...settingsForm, enablePhoneOtpVerification: e.target.checked })}
                                    style={{ width: 16, height: 16, accentColor: 'var(--color-accent)' }}
                                />
                                <span style={{ fontSize: 13, fontWeight: 600 }}>
                                    Enforce Phone OTP Verification on High-Risk or Flagged Entities
                                </span>
                            </label>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                            <button
                                type="submit"
                                disabled={savingSettings}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                    padding: '10px 24px',
                                    borderRadius: 'var(--radius-md)',
                                    background: 'var(--color-accent)',
                                    color: '#000000',
                                    fontWeight: 700,
                                    fontSize: 14,
                                    border: 'none',
                                    cursor: 'pointer',
                                }}
                            >
                                {savingSettings ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                                Save Order Guard Rules
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Modal: Add New Block */}
            {addModalOpen && (
                <div
                    onClick={() => !savingBlock && setAddModalOpen(false)}
                    style={{
                        position: 'fixed',
                        inset: 0,
                        background: 'rgba(0,0,0,0.7)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 100,
                        padding: 16,
                    }}
                >
                    <div
                        onClick={e => e.stopPropagation()}
                        style={{
                            background: 'var(--color-bg-secondary)',
                            borderRadius: 'var(--radius-lg)',
                            border: '1px solid var(--color-border)',
                            width: '100%',
                            maxWidth: 480,
                            padding: 24,
                            boxShadow: '0 20px 40px rgba(0,0,0,0.5)',
                        }}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <ShieldAlert size={20} className="text-red-500" />
                                <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Blacklist Suspicious Entity</h3>
                            </div>
                            <button
                                onClick={() => setAddModalOpen(false)}
                                style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <form onSubmit={handleCreateBlock} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}>TARGET TYPE</label>
                                <select
                                    value={newType}
                                    onChange={e => setNewType(e.target.value as any)}
                                    style={{
                                        width: '100%',
                                        padding: '8px 12px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                    }}
                                >
                                    <option value="phone">Phone Number</option>
                                    <option value="ip">IP Address</option>
                                    <option value="device">Device Fingerprint ID</option>
                                    <option value="postal_code">Postal Code / Area</option>
                                </select>
                            </div>

                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}>
                                    {newType === 'phone' ? 'PHONE NUMBER (e.g. 01712345678)' : newType === 'ip' ? 'IP ADDRESS (e.g. 103.205.71.12)' : 'IDENTIFIER VALUE'}
                                </label>
                                <input
                                    type="text"
                                    required
                                    placeholder={newType === 'phone' ? '01XXXXXXXXX' : newType === 'ip' ? '103.XXX.XXX.XXX' : 'Identifier...'}
                                    value={newValue}
                                    onChange={e => setNewValue(e.target.value)}
                                    style={{
                                        width: '100%',
                                        padding: '8px 12px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 14,
                                        fontFamily: 'monospace',
                                    }}
                                />
                            </div>

                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}>ACTION</label>
                                <select
                                    value={newAction}
                                    onChange={e => setNewAction(e.target.value as any)}
                                    style={{
                                        width: '100%',
                                        padding: '8px 12px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                    }}
                                >
                                    <option value="block">Hard Block (Reject checkout completely)</option>
                                    <option value="hold">Auto-Hold (Accept order but hold for inspection)</option>
                                    <option value="otp_required">Require OTP Verification</option>
                                </select>
                            </div>

                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}>REASON</label>
                                <input
                                    type="text"
                                    required
                                    value={newReason}
                                    onChange={e => setNewReason(e.target.value)}
                                    style={{
                                        width: '100%',
                                        padding: '8px 12px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                    }}
                                />
                            </div>

                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}>EXPIRATION</label>
                                <select
                                    value={newExpiryDays}
                                    onChange={e => setNewExpiryDays(e.target.value)}
                                    style={{
                                        width: '100%',
                                        padding: '8px 12px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                    }}
                                >
                                    <option value="0">Permanent (No expiration)</option>
                                    <option value="7">7 Days</option>
                                    <option value="30">30 Days</option>
                                    <option value="90">90 Days</option>
                                </select>
                            </div>

                            <div>
                                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}>INTERNAL NOTES (OPTIONAL)</label>
                                <textarea
                                    rows={2}
                                    value={newNotes}
                                    onChange={e => setNewNotes(e.target.value)}
                                    placeholder="Reference incident, courier returns history, etc."
                                    style={{
                                        width: '100%',
                                        padding: '8px 12px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                        resize: 'none',
                                    }}
                                />
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 10 }}>
                                <button
                                    type="button"
                                    onClick={() => setAddModalOpen(false)}
                                    style={{
                                        padding: '8px 16px',
                                        borderRadius: 'var(--radius-md)',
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
                                    disabled={savingBlock}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 6,
                                        padding: '8px 18px',
                                        borderRadius: 'var(--radius-md)',
                                        background: '#ef4444',
                                        color: '#ffffff',
                                        fontWeight: 600,
                                        fontSize: 13,
                                        border: 'none',
                                        cursor: 'pointer',
                                    }}
                                >
                                    {savingBlock ? <Loader2 size={14} className="animate-spin" /> : <ShieldAlert size={14} />}
                                    Apply Blacklist
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Toast Notification */}
            {toast && (
                <div style={{
                    position: 'fixed',
                    bottom: 24,
                    right: 24,
                    background: toast.type === 'ok' ? '#10b981' : '#ef4444',
                    color: '#ffffff',
                    padding: '10px 18px',
                    borderRadius: 'var(--radius-md)',
                    fontWeight: 600,
                    fontSize: 13,
                    boxShadow: '0 4px 14px rgba(0,0,0,0.3)',
                    zIndex: 200,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                }}>
                    {toast.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                    {toast.message}
                </div>
            )}
        </div>
    );
}
