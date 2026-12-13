#!/usr/bin/env node

/**
 * Migration CLI Script: Migrate Legacy Single Return Cost to Multi-Dispatch Points
 * Usage:
 *   node scripts/migrate-costing.mjs --dry-run
 *   node scripts/migrate-costing.mjs --execute
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env.local') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const isDryRun = process.argv.includes('--dry-run') || !process.argv.includes('--execute');

console.log('====================================================');
console.log(` ValleyCentia Costing Data Migration [${isDryRun ? 'DRY RUN' : 'LIVE EXECUTION'}]`);
console.log('====================================================');

async function run() {
    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
        console.error('Error: MONGODB_URI environment variable not configured.');
        process.exit(1);
    }

    console.log('Connecting to MongoDB Atlas...');
    await mongoose.connect(mongoUri);
    console.log('Connected successfully.');

    const db = mongoose.connection.db;

    // 1. Inspect CostDefaults collection
    const costDefaultsCol = db.collection('costdefaults');
    const defaultsDocs = await costDefaultsCol.find({}).toArray();

    console.log(`\nFound ${defaultsDocs.length} CostDefaults document(s).`);
    for (const doc of defaultsDocs) {
        if (!Array.isArray(doc.dispatchPoints) || doc.dispatchPoints.length === 0) {
            const oldReturnCost = typeof doc.returnCost === 'number' ? doc.returnCost : 30;
            const migratedPoints = [
                {
                    id: 'dp-main',
                    name: 'Main',
                    dispatches: 1,
                    returnCost: oldReturnCost,
                },
            ];

            console.log(`- [CostDefaults ID: ${doc._id}] Needs migration: old returnCost=${doc.returnCost} -> 1 point 'Main' (1 dispatch @ ৳${oldReturnCost})`);

            if (!isDryRun) {
                await costDefaultsCol.updateOne(
                    { _id: doc._id },
                    {
                        $set: { dispatchPoints: migratedPoints },
                        $unset: { returnCost: '' },
                    }
                );
                console.log(`  -> Successfully migrated CostDefaults ID: ${doc._id}`);
            }
        } else {
            console.log(`- [CostDefaults ID: ${doc._id}] Already has ${doc.dispatchPoints.length} dispatch points. Skipping.`);
        }
    }

    // 2. Inspect ProductCost collection
    const productCostCol = db.collection('productcosts');
    const legacyProdCosts = await productCostCol.find({ returnCost: { $exists: true } }).toArray();

    console.log(`\nFound ${legacyProdCosts.length} ProductCost document(s) with legacy returnCost.`);
    for (const pc of legacyProdCosts) {
        const hasExistingOverride = typeof pc.returnCostOverride === 'number' && Number.isFinite(pc.returnCostOverride);
        const hasValidLegacy = typeof pc.returnCost === 'number' && Number.isFinite(pc.returnCost);
        if (hasExistingOverride || !hasValidLegacy) {
            console.log(`- [ProductCost ID: ${pc._id}, Product: ${pc.productId}] Preserving existing returnCostOverride (${pc.returnCostOverride}) and cleaning up legacy returnCost field.`);
            if (!isDryRun) {
                await productCostCol.updateOne(
                    { _id: pc._id },
                    { $unset: { returnCost: '' } }
                );
            }
        } else {
            console.log(`- [ProductCost ID: ${pc._id}, Product: ${pc.productId}] Migrating returnCost=${pc.returnCost} -> returnCostOverride=${pc.returnCost}`);
            if (!isDryRun) {
                await productCostCol.updateOne(
                    { _id: pc._id },
                    {
                        $set: { returnCostOverride: pc.returnCost },
                        $unset: { returnCost: '' },
                    }
                );
            }
        }
    }

    console.log('\n====================================================');
    if (isDryRun) {
        console.log(' Dry run complete. No database changes were applied.');
        console.log(' Run with "--execute" to commit changes.');
    } else {
        console.log(' Migration applied successfully!');
    }
    console.log('====================================================\n');

    await mongoose.disconnect();
    process.exit(0);
}

run().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
});
