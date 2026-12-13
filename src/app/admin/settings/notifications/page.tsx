'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
    Bell,
    MessageSquare,
    Check,
    Send,
    AlertCircle,
    Info,
    Loader2,
    Save,
    RotateCcw,
} from 'lucide-react';
import {
    getAdminNotificationTemplates,
    updateNotificationTemplate,
    sendTestSms,
    NotificationTemplateDto,
} from '@/lib/db/omsQueries';
import { calculateSmsSegments, SmsSegmentCalculation } from '@/lib/notifications/segments';
import { renderNotificationTemplate, ALLOWED_PLACEHOLDERS } from '@/lib/notifications/render';

const SAMPLE_CONTEXT = {
    name: 'Tasmia Rahman',
    orderNumber: 'VC-89421',
    total: 2450,
    courier: 'Steadfast',
    consignmentId: 'CID-99120',
    trackingUrl: 'https://valleycentia.com/track?order=VC-89421',
};

export default function NotificationSettingsPage() {
    const [templates, setTemplates] = useState<NotificationTemplateDto[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);

    // Edit state
    const [editBody, setEditBody] = useState('');
    const [editEnabled, setEditEnabled] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saveMessage, setSaveMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // Test send state
    const [testPhone, setTestPhone] = useState('');
    const [sendingTest, setSendingTest] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; msg: string } | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);

    const loadTemplates = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const data = await getAdminNotificationTemplates();
            setTemplates(data);
            if (data.length > 0) {
                setSelectedTemplateId(prevId => {
                    if (prevId) return prevId;
                    const first = data[0];
                    setEditBody(first.body);
                    setEditEnabled(first.enabled);
                    return first.id;
                });
            }
        } catch (err) {
            console.error('Failed to load templates:', err);
            setLoadError(err instanceof Error ? err.message : 'Failed to load templates');
        } finally {
            setLoading(false);
        }
    }, []);

    // Load templates on mount
    useEffect(() => {
        void loadTemplates();
    }, [loadTemplates]);

    const handleSelectTemplate = (tpl: NotificationTemplateDto) => {
        setSelectedTemplateId(tpl.id);
        setEditBody(tpl.body);
        setEditEnabled(tpl.enabled);
        setSaveMessage(null);
    };

    const handleInsertPlaceholder = (token: string) => {
        setEditBody(prev => `${prev} {${token}}`);
    };

    const handleSave = async () => {
        if (!selectedTemplateId) return;
        setSaving(true);
        setSaveMessage(null);

        try {
            const res = await updateNotificationTemplate(selectedTemplateId, editBody, editEnabled);
            if (res.success) {
                setSaveMessage({ type: 'success', text: 'Template saved successfully.' });
                // Update local state
                setTemplates(prev =>
                    prev.map(t => (t.id === selectedTemplateId ? { ...t, body: editBody, enabled: editEnabled } : t))
                );
            } else {
                setSaveMessage({ type: 'error', text: res.error || 'Failed to save template.' });
            }
        } catch (err) {
            setSaveMessage({ type: 'error', text: err instanceof Error ? err.message : 'Error saving template' });
        } finally {
            setSaving(false);
        }
    };

    const handleSendTest = async () => {
        if (!testPhone.trim()) {
            setTestResult({ success: false, msg: 'Please enter a valid mobile number.' });
            return;
        }

        setSendingTest(true);
        setTestResult(null);

        try {
            let rendered = editBody;
            try {
                rendered = renderNotificationTemplate(editBody, SAMPLE_CONTEXT);
            } catch (renderErr) {
                setTestResult({
                    success: false,
                    msg: renderErr instanceof Error ? renderErr.message : 'Invalid template placeholder; fix before sending test.',
                });
                return;
            }

            const res = await sendTestSms(testPhone, rendered);
            if (res.success) {
                setTestResult({ success: true, msg: 'Test SMS dispatched successfully!' });
            } else {
                setTestResult({ success: false, msg: res.error || 'Failed to send test message.' });
            }
        } catch (err) {
            setTestResult({ success: false, msg: err instanceof Error ? err.message : 'Failed to send test message.' });
        } finally {
            setSendingTest(false);
        }
    };

    const selectedTemplate = templates.find(t => t.id === selectedTemplateId);

    let livePreview = '';
    let previewError: string | null = null;
    try {
        livePreview = renderNotificationTemplate(editBody, SAMPLE_CONTEXT);
    } catch (pErr) {
        previewError = pErr instanceof Error ? pErr.message : 'Invalid placeholder in template';
    }
    const smsCalc: SmsSegmentCalculation = calculateSmsSegments(livePreview || editBody);

    if (loading) {
        return (
            <div style={{ padding: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
                <Loader2 size={32} style={{ animation: 'spin 1s linear infinite', color: '#f5c518' }} />
            </div>
        );
    }

    return (
        <div style={{ padding: '24px 32px', maxWidth: 1200, margin: '0 auto', fontFamily: "'Inter', sans-serif" }}>
            {/* Header */}
            <div style={{ marginBottom: 24, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                    <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--color-text-primary, #ffffff)', display: 'flex', alignItems: 'center', gap: 10 }}>
                        <Bell size={24} style={{ color: '#f5c518' }} /> Notification Templates & SMS Engine
                    </h1>
                    <p style={{ fontSize: 13, color: 'var(--color-text-muted, #71717a)', marginTop: 4 }}>
                        Manage automated transactional SMS and WhatsApp notifications with live segment counting and placeholder validation.
                    </p>
                </div>
            </div>

            {loadError && (
                <div style={{
                    marginBottom: 20,
                    padding: '12px 16px',
                    borderRadius: 10,
                    background: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    color: '#ef4444',
                    fontSize: 13,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                }}>
                    <AlertCircle size={16} />
                    <span>{loadError}</span>
                </div>
            )}

            {/* Main 2-column layout */}
            <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 24, alignItems: 'start' }}>
                {/* Template List Column */}
                <div style={{ background: 'var(--color-bg-secondary, #121214)', border: '1px solid var(--color-border, #27272a)', borderRadius: 12, padding: 16 }}>
                    <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-muted, #a1a1aa)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 12 }}>
                        Templates ({templates.length})
                    </h2>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {templates.map(tpl => {
                            const isSelected = tpl.id === selectedTemplateId;
                            return (
                                <button
                                    key={tpl.id}
                                    type="button"
                                    onClick={() => handleSelectTemplate(tpl)}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        padding: '10px 12px',
                                        borderRadius: 8,
                                        border: isSelected ? '1px solid var(--color-accent)' : '1px solid var(--color-subtle-border)',
                                        background: isSelected ? 'var(--color-badge-gold-bg)' : 'var(--color-subtle-bg)',
                                        cursor: 'pointer',
                                        textAlign: 'left',
                                        transition: 'all 0.15s ease',
                                    }}
                                >
                                    <div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                            <span style={{ fontSize: 13, fontWeight: 600, color: isSelected ? 'var(--color-text-accent)' : 'var(--color-text-primary)' }}>
                                                {tpl.key.toUpperCase()}
                                            </span>
                                            <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 4, background: tpl.channel === 'whatsapp' ? 'var(--color-success-bg)' : 'var(--color-cyan-bg)', color: tpl.channel === 'whatsapp' ? 'var(--color-success-text)' : 'var(--color-cyan-text)', fontWeight: 700 }}>
                                                {tpl.channel.toUpperCase()}
                                            </span>
                                            <span style={{ fontSize: 10, padding: '1px 4px', borderRadius: 4, background: 'var(--color-subtle-bg)', border: '1px solid var(--color-subtle-border)', color: 'var(--color-text-secondary)' }}>
                                                {tpl.locale.toUpperCase()}
                                            </span>
                                        </div>
                                    </div>

                                    <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 10, background: tpl.enabled ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)', color: tpl.enabled ? '#22c55e' : '#ef4444', fontWeight: 600 }}>
                                        {tpl.enabled ? 'Active' : 'Disabled'}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Editor Column */}
                {selectedTemplate ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                        {/* Editor Card */}
                        <div style={{ background: 'var(--color-bg-secondary, #121214)', border: '1px solid var(--color-border, #27272a)', borderRadius: 12, padding: 20 }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                                <div>
                                    <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary, #ffffff)' }}>
                                        {selectedTemplate.key.toUpperCase()} ({selectedTemplate.channel.toUpperCase()} - {selectedTemplate.locale.toUpperCase()})
                                    </h2>
                                    <p style={{ fontSize: 12, color: 'var(--color-text-muted, #71717a)' }}>
                                        Event trigger: Order status changes to {selectedTemplate.key}
                                    </p>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13, color: 'var(--color-text-primary, #ffffff)' }}>
                                        <input
                                            type="checkbox"
                                            checked={editEnabled}
                                            onChange={e => setEditEnabled(e.target.checked)}
                                            style={{ cursor: 'pointer', accentColor: '#f5c518' }}
                                        />
                                        Template Enabled
                                    </label>

                                    <button
                                        type="button"
                                        onClick={handleSave}
                                        disabled={saving}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 6,
                                            padding: '8px 16px',
                                            borderRadius: 8,
                                            background: '#f5c518',
                                            color: '#000000',
                                            fontWeight: 700,
                                            fontSize: 13,
                                            border: 'none',
                                            cursor: 'pointer',
                                            transition: 'opacity 0.15s ease',
                                        }}
                                    >
                                        {saving ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <Save size={14} />} Save
                                    </button>
                                </div>
                            </div>

                            {/* Placeholders Toolbar */}
                            <div style={{ marginBottom: 12 }}>
                                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted, #a1a1aa)', marginBottom: 6 }}>
                                    Insert Placeholders:
                                </div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                    {ALLOWED_PLACEHOLDERS.map(token => (
                                        <button
                                            key={token}
                                            type="button"
                                            onClick={() => handleInsertPlaceholder(token)}
                                            style={{
                                                fontSize: 11,
                                                padding: '4px 8px',
                                                borderRadius: 6,
                                                background: 'var(--color-subtle-bg)',
                                                border: '1px solid var(--color-subtle-border)',
                                                color: 'var(--color-text-accent)',
                                                cursor: 'pointer',
                                                fontFamily: 'monospace',
                                            }}
                                        >
                                            +{`{${token}}`}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Textarea */}
                            <textarea
                                value={editBody}
                                onChange={e => setEditBody(e.target.value)}
                                rows={5}
                                style={{
                                    width: '100%',
                                    padding: 12,
                                    borderRadius: 8,
                                    background: 'var(--color-bg)',
                                    border: '1px solid var(--color-border)',
                                    color: 'var(--color-text-primary)',
                                    fontSize: 14,
                                    lineHeight: 1.5,
                                    fontFamily: 'inherit',
                                    resize: 'vertical',
                                    outline: 'none',
                                }}
                            />

                            {/* SMS Segment Metrics Strip */}
                            {selectedTemplate.channel === 'sms' && (
                                <div
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        padding: '8px 12px',
                                        marginTop: 8,
                                        borderRadius: 6,
                                        background: 'var(--color-subtle-bg)',
                                        border: '1px solid var(--color-subtle-border)',
                                        fontSize: 12,
                                    }}
                                >
                                    <div style={{ display: 'flex', gap: 14 }}>
                                        <span>
                                            Encoding: <strong style={{ color: smsCalc.encoding === 'unicode' ? 'var(--color-warning-text)' : 'var(--color-success-text)' }}>{smsCalc.encoding.toUpperCase()}</strong>
                                            {smsCalc.encoding === 'unicode' && ' (Bangla/Special)'}
                                        </span>
                                        <span>Characters: <strong>{smsCalc.charCount}</strong></span>
                                        <span>Segments: <strong style={{ color: 'var(--color-text-accent)' }}>{smsCalc.segmentCount}</strong></span>
                                    </div>
                                    <span style={{ color: 'var(--color-text-muted, #71717a)' }}>
                                        {smsCalc.charsRemainingInSegment} chars remaining in segment
                                    </span>
                                </div>
                            )}

                            {saveMessage && (
                                <div
                                    style={{
                                        marginTop: 12,
                                        padding: '8px 12px',
                                        borderRadius: 6,
                                        fontSize: 12,
                                        background: saveMessage.type === 'success' ? 'rgba(34, 197, 94, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                                        color: saveMessage.type === 'success' ? '#22c55e' : '#ef4444',
                                        border: saveMessage.type === 'success' ? '1px solid rgba(34, 197, 94, 0.2)' : '1px solid rgba(239, 68, 68, 0.2)',
                                    }}
                                >
                                    {saveMessage.text}
                                </div>
                            )}
                        </div>

                        {/* Live Preview Card */}
                        <div style={{ background: 'var(--color-bg-secondary, #121214)', border: '1px solid var(--color-border, #27272a)', borderRadius: 12, padding: 20 }}>
                            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-muted, #a1a1aa)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 }}>
                                Live Preview (Sample Order Data)
                            </h3>

                            {previewError ? (
                                <div style={{ color: '#ef4444', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <AlertCircle size={15} /> {previewError}
                                </div>
                            ) : (
                                <div
                                    style={{
                                        padding: 14,
                                        borderRadius: 8,
                                        background: 'var(--color-bg)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                        lineHeight: 1.6,
                                        whiteSpace: 'pre-wrap',
                                    }}
                                >
                                    {livePreview}
                                </div>
                            )}
                        </div>

                        {/* Test Sender Card */}
                        <div style={{ background: 'var(--color-bg-secondary, #121214)', border: '1px solid var(--color-border, #27272a)', borderRadius: 12, padding: 20 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                                <Send size={15} style={{ color: '#f5c518' }} />
                                <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary, #ffffff)', textTransform: 'uppercase', letterSpacing: 1 }}>
                                    Send Test Message to My Number
                                </h3>
                            </div>
                            <p style={{ fontSize: 12, color: 'var(--color-text-muted, #71717a)', marginBottom: 14 }}>
                                Rate-limited to 3 test messages per hour per admin user. Respects Dry-Run and Mock configurations.
                            </p>

                            <div style={{ display: 'flex', gap: 10, maxWidth: 450 }}>
                                <input
                                    type="text"
                                    placeholder="01XXXXXXXXX"
                                    value={testPhone}
                                    onChange={e => setTestPhone(e.target.value)}
                                    style={{
                                        flex: 1,
                                        padding: '8px 12px',
                                        borderRadius: 8,
                                        background: 'var(--color-bg)',
                                        border: '1px solid var(--color-border)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 13,
                                        outline: 'none',
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={handleSendTest}
                                    disabled={sendingTest || !testPhone.trim()}
                                    style={{
                                        padding: '8px 16px',
                                        borderRadius: 8,
                                        background: 'var(--color-badge-gold-bg)',
                                        border: '1px solid var(--color-badge-gold-border)',
                                        color: 'var(--color-badge-gold-text)',
                                        fontWeight: 600,
                                        fontSize: 13,
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 6,
                                    }}
                                >
                                    {sendingTest ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <Send size={13} />}
                                    Send Test
                                </button>
                            </div>

                            {testResult && (
                                <div
                                    style={{
                                        marginTop: 10,
                                        fontSize: 12,
                                        color: testResult.success ? '#22c55e' : '#ef4444',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 6,
                                    }}
                                >
                                    {testResult.success ? <Check size={14} /> : <AlertCircle size={14} />}
                                    {testResult.msg}
                                </div>
                            )}
                        </div>
                    </div>
                ) : null}
            </div>
            <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
        </div>
    );
}
