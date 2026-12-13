import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure output directory exists
const fixturesDir = path.resolve(__dirname, '../tests/fixtures/pathao');
if (!fs.existsSync(fixturesDir)) {
    fs.mkdirSync(fixturesDir, { recursive: true });
}

// Load env vars from oms-panel/.env.local if available
const envPath = path.resolve(__dirname, '../.env.local');
if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    content.split('\n').forEach(line => {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#')) {
            const eqIdx = trimmed.indexOf('=');
            if (eqIdx > 0) {
                const key = trimmed.slice(0, eqIdx).trim();
                const val = trimmed.slice(eqIdx + 1).trim();
                if (!process.env[key]) {
                    process.env[key] = val;
                }
            }
        }
    });
}

const baseUrl = (process.env.PATHAO_BASE_URL || 'https://commerce-sandbox-api.pathao.com').replace(/\/$/, '');
const clientId = process.env.PATHAO_CLIENT_ID;
const clientSecret = process.env.PATHAO_CLIENT_SECRET;
const username = process.env.PATHAO_USERNAME;
const password = process.env.PATHAO_PASSWORD;
const storeId = Number(process.env.PATHAO_STORE_ID) || 0;

console.log('[Pathao Sandbox Check] Target Base URL:', baseUrl);

async function runCheck() {
    if (!clientId || !clientSecret || !username || !password) {
        const missing = [];
        if (!clientId) missing.push('PATHAO_CLIENT_ID');
        if (!clientSecret) missing.push('PATHAO_CLIENT_SECRET');
        if (!username) missing.push('PATHAO_USERNAME');
        if (!password) missing.push('PATHAO_PASSWORD');

        console.warn(`[Pathao Sandbox Check] FAIL: Missing sandbox credentials in environment: ${missing.join(', ')}.`);
        console.warn('[Pathao Sandbox Check] To execute live sandbox tests, configure these variables in oms-panel/.env.local.');

        // Save representative redacted fixture files for tests
        const tokenFixture = {
            access_token: '[REDACTED_BEARER_TOKEN]',
            token_type: 'Bearer',
            expires_in: 604800,
            refresh_token: '[REDACTED_REFRESH_TOKEN]'
        };
        const citiesFixture = {
            data: {
                data: [
                    { city_id: 1, city_name: 'Dhaka' },
                    { city_id: 2, city_name: 'Chittagong' },
                    { city_id: 3, city_name: 'Sylhet' }
                ]
            }
        };
        const zonesFixture = {
            data: {
                data: [
                    { zone_id: 1, zone_name: 'Gulshan', city_id: 1 },
                    { zone_id: 2, zone_name: 'Banani', city_id: 1 },
                    { zone_id: 3, zone_name: 'Dhanmondi', city_id: 1 }
                ]
            }
        };
        const areasFixture = {
            data: {
                data: [
                    { area_id: 101, area_name: 'Gulshan-1', zone_id: 1 },
                    { area_id: 102, area_name: 'Gulshan-2', zone_id: 1 }
                ]
            }
        };
        const orderFixture = {
            type: 'success',
            message: 'Order created successfully',
            data: {
                consignment_id: 'PA-SANDBOX-789456',
                merchant_order_id: 'VC-TEST-001',
                order_status: 'Pickup_Requested',
                delivery_fee: 60
            }
        };
        const statusFixture = {
            type: 'success',
            data: {
                consignment_id: 'PA-SANDBOX-789456',
                order_status: 'In_Transit',
                delivery_fee: 60,
                updated_at: '2026-11-18T16:00:00Z'
            }
        };

        fs.writeFileSync(path.join(fixturesDir, 'token.json'), JSON.stringify(tokenFixture, null, 2), 'utf8');
        fs.writeFileSync(path.join(fixturesDir, 'cities.json'), JSON.stringify(citiesFixture, null, 2), 'utf8');
        fs.writeFileSync(path.join(fixturesDir, 'zones.json'), JSON.stringify(zonesFixture, null, 2), 'utf8');
        fs.writeFileSync(path.join(fixturesDir, 'areas.json'), JSON.stringify(areasFixture, null, 2), 'utf8');
        fs.writeFileSync(path.join(fixturesDir, 'order.json'), JSON.stringify(orderFixture, null, 2), 'utf8');
        fs.writeFileSync(path.join(fixturesDir, 'status.json'), JSON.stringify(statusFixture, null, 2), 'utf8');

        return {
            success: false,
            reason: `Missing credentials: ${missing.join(', ')}`,
            fixturesWritten: true
        };
    }

    try {
        console.log('[Pathao Sandbox Check] Requesting oauth token...');
        const tokenRes = await fetch(`${baseUrl}/aladdin/api/v1/issue-token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({
                client_id: clientId,
                client_secret: clientSecret,
                username: username,
                password: password,
                grant_type: 'password'
            })
        });

        const tokenData = await tokenRes.json();
        if (!tokenRes.ok || !tokenData.access_token) {
            console.error('[Pathao Sandbox Check] Token issue failed:', tokenRes.status, tokenData);
            return { success: false, step: 'token', error: tokenData };
        }

        const accessToken = tokenData.access_token;
        const redactedToken = {
            ...tokenData,
            access_token: '[REDACTED_TOKEN]',
            refresh_token: tokenData.refresh_token ? '[REDACTED_REFRESH]' : undefined
        };
        fs.writeFileSync(path.join(fixturesDir, 'token.json'), JSON.stringify(redactedToken, null, 2), 'utf8');
        console.log('[Pathao Sandbox Check] Token acquired and redacted fixture saved.');

        const authHeaders = {
            'Authorization': `Bearer ${accessToken}`,
            'Accept': 'application/json'
        };

        // Fetch cities
        const citiesRes = await fetch(`${baseUrl}/aladdin/api/v1/countries/1/city-list`, { headers: authHeaders });
        const citiesData = await citiesRes.json();
        fs.writeFileSync(path.join(fixturesDir, 'cities.json'), JSON.stringify(citiesData, null, 2), 'utf8');
        console.log('[Pathao Sandbox Check] Cities fetched.');

        const cityId = citiesData.data?.data?.[0]?.city_id || 1;
        const zonesRes = await fetch(`${baseUrl}/aladdin/api/v1/cities/${cityId}/zone-list`, { headers: authHeaders });
        const zonesData = await zonesRes.json();
        fs.writeFileSync(path.join(fixturesDir, 'zones.json'), JSON.stringify(zonesData, null, 2), 'utf8');
        console.log('[Pathao Sandbox Check] Zones fetched.');

        const zoneId = zonesData.data?.data?.[0]?.zone_id || 1;
        const areasRes = await fetch(`${baseUrl}/aladdin/api/v1/zones/${zoneId}/area-list`, { headers: authHeaders });
        const areasData = await areasRes.json();
        fs.writeFileSync(path.join(fixturesDir, 'areas.json'), JSON.stringify(areasData, null, 2), 'utf8');
        console.log('[Pathao Sandbox Check] Areas fetched.');

        return { success: true };
    } catch (err) {
        console.error('[Pathao Sandbox Check] Error during sandbox check:', err.message);
        return { success: false, error: err.message };
    }
}

runCheck().then(res => {
    console.log('[Pathao Sandbox Check] Completed. Result:', JSON.stringify(res));
});
