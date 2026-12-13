/**
 * Backfill Orders Script (Idempotent, Dry-Run Capable)
 * Ensures existing order documents have default values for newly added Phase 1 schema fields:
 * - source = 'direct' (if missing)
 * - isDeleted = false (if missing)
 * - handledCount = 0 (if missing)
 *
 * Usage:
 *   node scripts/backfill-orders.mjs            (Live update)
 *   node scripts/backfill-orders.mjs --dry-run  (Dry run simulation)
 */

import mongoose from 'mongoose';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Minimal environment variable loader without external deps
function loadEnvFile(filePath) {
    if (!fs.existsSync(filePath)) return;
    const content = fs.readFileSync(filePath, 'utf-8');
    for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        if (!process.env[key]) {
            process.env[key] = val;
        }
    }
}

loadEnvFile(join(__dirname, '../.env.local'));
loadEnvFile(join(__dirname, '../.env'));
loadEnvFile(join(__dirname, '../../.env.local'));

const uri = process.env.MONGODB_URI;
if (!uri) {
    console.error('ERROR: MONGODB_URI is not defined in environment variables.');
    process.exit(1);
}

const isDryRun = process.argv.includes('--dry-run');

async function run() {
    console.log(`Connecting to MongoDB... [Mode: ${isDryRun ? 'DRY-RUN' : 'LIVE'}]`);
    await mongoose.connect(uri);
    const db = mongoose.connection.db;

    const collection = db.collection('orders');
    const totalOrders = await collection.countDocuments({});
    console.log(`Found ${totalOrders} total orders in database.`);

    const filter = {
        $or: [
            { source: { $exists: false } },
            { isDeleted: { $exists: false } },
            { handledCount: { $exists: false } },
        ]
    };

    const eligibleCount = await collection.countDocuments(filter);
    console.log(`Eligible orders needing default backfill: ${eligibleCount}`);

    if (eligibleCount === 0) {
        console.log('All orders already have required Phase 1 fields. No changes needed.');
        await mongoose.disconnect();
        return;
    }

    if (isDryRun) {
        console.log(`[DRY-RUN] Would update ${eligibleCount} orders with: { source: 'direct', isDeleted: false, handledCount: 0 }`);
        await mongoose.disconnect();
        return;
    }

    const result = await collection.updateMany(filter, {
        $set: {
            source: 'direct',
            isDeleted: false,
            handledCount: 0,
        }
    });

    console.log(`Successfully updated ${result.modifiedCount} orders.`);
    await mongoose.disconnect();
}

run().catch(err => {
    console.error('Backfill error:', err);
    process.exit(1);
});
