import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { signMobileToken, verifyMobileToken } from '../src/lib/mobileToken.ts';
import { MOBILE_CORS_HEADERS, mobileOptionsResponse, mobileJson } from '../src/lib/mobileCors.ts';
import { extractParcelScanCandidates } from '../src/lib/couriers/scanCodeParser.ts';

test('Mobile Auth & Scanner API Suite', async (t) => {
    await t.test('signMobileToken and verifyMobileToken roundtrip and tamper checks', () => {
        const prevSecret = process.env.NEXTAUTH_SECRET;
        process.env.NEXTAUTH_SECRET = 'test-mobile-scanner-secret-32-chars-min';
        try {
            const token = signMobileToken({
                userId: 'user-123',
                email: 'admin@valleycentia.com',
                name: 'Nafis Admin',
                role: 'admin',
            });

            const verified = verifyMobileToken(token);
            assert.ok(verified);
            assert.equal(verified.userId, 'user-123');
            assert.equal(verified.email, 'admin@valleycentia.com');
            assert.equal(verified.name, 'Nafis Admin');
            assert.equal(verified.role, 'admin');

            // Tampered signature must fail
            const parts = token.split('.');
            const tampered = `${parts[0]}.${parts[1]}.tampered_sig`;
            assert.equal(verifyMobileToken(tampered), null);

            // Expired token must fail
            const expiredToken = signMobileToken(
                {
                    userId: 'user-123',
                    email: 'admin@valleycentia.com',
                    name: 'Nafis Admin',
                    role: 'admin',
                },
                -10
            );
            assert.equal(verifyMobileToken(expiredToken), null);

            // Wrong audience must fail
            const wrongAudPayload = Buffer.from(
                JSON.stringify({
                    sub: 'user-123',
                    email: 'admin@valleycentia.com',
                    name: 'Nafis Admin',
                    role: 'admin',
                    aud: 'other-audience',
                    iat: Math.floor(Date.now() / 1000),
                    exp: Math.floor(Date.now() / 1000) + 3600,
                })
            ).toString('base64url');
            assert.equal(verifyMobileToken(`${parts[0]}.${wrongAudPayload}.${parts[2]}`), null);
        } finally {
            if (prevSecret === undefined) {
                delete process.env.NEXTAUTH_SECRET;
            } else {
                process.env.NEXTAUTH_SECRET = prevSecret;
            }
        }
    });

    await t.test('extractParcelScanCandidates parses printed ValleyCentia invoice OCR & Pathao receipts', () => {
        const vcOcrText = 'VALLEYCENTIA\nOrder Invoice\nOrder ID #VC-2911-713859\nTotal 1999 BDT';
        const vcCandidates = extractParcelScanCandidates(vcOcrText);
        assert.ok(vcCandidates.includes('VC-2911-713859'));

        const pathaoPosText =
            'Pathao Courier\nConsignment ID: 3BKJOMI5\nMerchant Order ID: VC-2911-713859';
        const pathaoCandidates = extractParcelScanCandidates(pathaoPosText);
        assert.ok(pathaoCandidates.includes('3BKJOMI5'));
        assert.ok(pathaoCandidates.includes('VC-2911-713859'));

        const pathaoUrl = 'https://pathao.com/courier/tracking/?consignment_id=1VHUWDBK';
        const urlCandidates = extractParcelScanCandidates(pathaoUrl);
        assert.equal(urlCandidates[0], '1VHUWDBK');
    });

    await t.test('Mobile scanner API routes exist and enforce authenticateMobileRequest and CORS', async () => {
        assert.equal(MOBILE_CORS_HEADERS['Access-Control-Allow-Origin'], '*');
        assert.match(MOBILE_CORS_HEADERS['Access-Control-Allow-Methods'], /OPTIONS/);
        assert.match(MOBILE_CORS_HEADERS['Access-Control-Allow-Headers'], /Authorization/i);

        const optRes = mobileOptionsResponse();
        assert.equal(optRes.status, 204);
        assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), '*');

        const jsonRes = mobileJson({ ok: true }, { status: 201 });
        assert.equal(jsonRes.status, 201);
        assert.equal(jsonRes.headers.get('Access-Control-Allow-Origin'), '*');

        const loginRoute = fs.readFileSync(
            path.join(process.cwd(), 'src/app/api/mobile/auth/login/route.ts'),
            'utf8'
        );
        const queueRoute = fs.readFileSync(
            path.join(process.cwd(), 'src/app/api/mobile/scanner/queue/route.ts'),
            'utf8'
        );
        const scanRoute = fs.readFileSync(
            path.join(process.cwd(), 'src/app/api/mobile/scanner/scan/route.ts'),
            'utf8'
        );
        const linkRoute = fs.readFileSync(
            path.join(process.cwd(), 'src/app/api/mobile/scanner/link/route.ts'),
            'utf8'
        );

        for (const routeSrc of [loginRoute, queueRoute, scanRoute, linkRoute]) {
            assert.match(routeSrc, /export function OPTIONS/);
            assert.match(routeSrc, /mobileOptionsResponse/);
            assert.match(routeSrc, /mobileJson/);
        }

        assert.match(loginRoute, /signMobileToken/);
        assert.match(loginRoute, /isUserAdmin/);
        assert.match(queueRoute, /authenticateMobileRequest/);
        assert.match(scanRoute, /authenticateMobileRequest/);
        assert.match(scanRoute, /extractParcelScanCandidates/);
        assert.match(linkRoute, /authenticateMobileRequest/);
        assert.match(linkRoute, /buildPathaoTrackingUrl/);
    });
});
