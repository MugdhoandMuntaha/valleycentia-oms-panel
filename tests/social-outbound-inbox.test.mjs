import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    getMetaChannelCredentials,
    buildWhatsAppTextPayload,
    buildWhatsAppMediaPayload,
    buildMessengerOrIgTextPayload,
    buildMessengerOrIgMediaPayload,
} from '@/lib/social/metaGraph';
import { resolveDisplayMediaUrl } from '@/lib/social/mediaUrl';

const OMS_ROOT = process.cwd();

test('getMetaChannelCredentials resolves WhatsApp, Messenger, and Instagram credentials cleanly', () => {
    const waMissing = getMetaChannelCredentials('whatsapp', { WHATSAPP_ACCESS_TOKEN: 'tok' });
    assert.equal(waMissing.configured, false);

    const waOk = getMetaChannelCredentials('whatsapp', {
        WHATSAPP_ACCESS_TOKEN: 'wa-token',
        WHATSAPP_PHONE_NUMBER_ID: '123456789',
    });
    assert.equal(waOk.configured, true);
    assert.equal(waOk.accessToken, 'wa-token');
    assert.equal(waOk.targetId, '123456789');

    const msgOk = getMetaChannelCredentials('messenger', {
        META_PAGE_ACCESS_TOKEN: 'page-token',
        META_PAGE_ID: '987654',
    });
    assert.equal(msgOk.configured, true);
    assert.equal(msgOk.targetId, '987654');

    const igOk = getMetaChannelCredentials('instagram', {
        META_PAGE_ACCESS_TOKEN: 'page-token',
        META_INSTAGRAM_ACCOUNT_ID: '1784140000',
    });
    assert.equal(igOk.configured, true);
    assert.equal(igOk.accessToken, 'page-token');
    assert.equal(igOk.targetId, '1784140000');
});

test('Meta Graph payload builders construct valid WhatsApp, Messenger, and Instagram API bodies', () => {
    const waText = buildWhatsAppTextPayload('+8801712345678', 'Hello!');
    assert.deepEqual(waText, {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '8801712345678',
        type: 'text',
        text: { preview_url: false, body: 'Hello!' },
    });

    const waMedia = buildWhatsAppMediaPayload('8801712345678', 'image', { id: 'media_99' }, 'Serum photo');
    assert.deepEqual(waMedia, {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '8801712345678',
        type: 'image',
        image: { id: 'media_99', caption: 'Serum photo' },
    });

    const fbText = buildMessengerOrIgTextPayload('psid_101', 'Thanks for messaging!');
    assert.deepEqual(fbText, {
        recipient: { id: 'psid_101' },
        messaging_type: 'RESPONSE',
        message: { text: 'Thanks for messaging!' },
    });

    const igMedia = buildMessengerOrIgMediaPayload('igsid_202', 'image', 'https://valleycentia.vercel.app/uploads/a.png');
    assert.deepEqual(igMedia, {
        recipient: { id: 'igsid_202' },
        messaging_type: 'RESPONSE',
        message: {
            attachment: {
                type: 'image',
                payload: { url: 'https://valleycentia.vercel.app/uploads/a.png', is_reusable: true },
            },
        },
    });
});

test('resolveDisplayMediaUrl proxies whatsapp-media IDs and passes safe HTTP/data URLs', () => {
    assert.equal(resolveDisplayMediaUrl('whatsapp-media:123456_abc'), '/api/admin/social/media/123456_abc');
    assert.equal(resolveDisplayMediaUrl('https://cdn.example.com/a.jpg'), 'https://cdn.example.com/a.jpg');
    assert.equal(resolveDisplayMediaUrl('data:image/png;base64,AAA'), 'data:image/png;base64,AAA');
    assert.equal(resolveDisplayMediaUrl('javascript:alert(1)'), '');
});

test('Omnichannel reply route, WhatsApp media proxy route, sync action, and SocialOrdersClient are wired cleanly', () => {
    const replyRoute = fs.readFileSync(path.join(OMS_ROOT, 'src/app/api/admin/social/reply/route.ts'), 'utf8');
    const mediaRoute = fs.readFileSync(path.join(OMS_ROOT, 'src/app/api/admin/social/media/[mediaId]/route.ts'), 'utf8');
    const actionsSrc = fs.readFileSync(path.join(OMS_ROOT, 'src/lib/social/actions.ts'), 'utf8');
    const uiSrc = fs.readFileSync(path.join(OMS_ROOT, 'src/app/admin/social-orders/SocialOrdersClient.tsx'), 'utf8');

    assert.match(replyRoute, /getAuthorizedAdminOrNull/);
    assert.match(replyRoute, /sendMetaMediaMessage/);
    assert.match(replyRoute, /sendMetaTextMessage/);
    assert.match(replyRoute, /appendMerchantReplyToConversation/);

    assert.match(mediaRoute, /getAuthorizedAdminOrNull/);
    assert.match(mediaRoute, /fetchWhatsAppMediaBinary/);

    assert.match(actionsSrc, /export async function syncMetaInboxAction/);
    assert.match(uiSrc, /\/api\/admin\/social\/reply/);
    assert.match(uiSrc, /syncMetaInboxAction/);
    assert.match(uiSrc, /resolveDisplayMediaUrl/);
});
