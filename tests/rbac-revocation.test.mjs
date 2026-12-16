import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    canAccessOmsRoute,
    hasMainOmsAccess,
} from '../src/lib/staffPermissions.ts';

describe('Main OMS RBAC and immediate revocation guards', () => {
    it('does not grant Main OMS access or /admin/orders/scan route access for Staff OMS parcel:scan alone', () => {
        assert.equal(hasMainOmsAccess(['orders:view', 'parcel:scan', 'courier:book']), false);
        assert.equal(hasMainOmsAccess(['oms:parcel_scan']), true);
        assert.equal(canAccessOmsRoute(['parcel:scan'], '/admin/orders/scan'), false);
        assert.equal(canAccessOmsRoute(['oms:parcel_scan'], '/admin/orders/scan'), true);
    });

    it('revokes stale JWT tokens and redirects unauthorized staff out of Main OMS', () => {
        const root = process.cwd();
        const authSrc = fs.readFileSync(path.join(root, 'src/lib/auth.ts'), 'utf8');
        const serverAuthSrc = fs.readFileSync(path.join(root, 'src/lib/serverAuth.ts'), 'utf8');
        const layoutSrc = fs.readFileSync(path.join(root, 'src/app/admin/layout.tsx'), 'utf8');

        assert.ok(authSrc.includes("token.role = 'revoked'"));
        assert.ok(authSrc.includes('hasMainOmsAccess(cleanPerms)'));
        assert.ok(serverAuthSrc.includes('/auth?error=access_revoked'));
        assert.ok(layoutSrc.includes('signOut'));
        assert.ok(layoutSrc.includes('/auth?error=access_revoked'));
    });
});
