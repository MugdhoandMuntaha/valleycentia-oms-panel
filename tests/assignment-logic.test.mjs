import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Pure round-robin workload distribution selection algorithm under test
 */
function selectNextAgent(
    agents,
    orderId
) {
    // 1. Filter active agents with openLoad < capacity
    const eligible = agents.filter(a => a.active && a.openLoad < a.capacity);
    if (eligible.length === 0) return null;

    // 2. Sort by least open load, tie-break: oldest lastAssignedAt
    eligible.sort((a, b) => {
        if (a.openLoad !== b.openLoad) {
            return a.openLoad - b.openLoad;
        }
        return a.lastAssignedAt - b.lastAssignedAt;
    });

    const chosen = eligible[0];
    chosen.openLoad += 1;
    chosen.lastAssignedAt = Date.now();
    return chosen.userId;
}

test('Staff Auto-Assignment & Workload Balance Logic', async (t) => {
    await t.test('selects agent with least open workload', () => {
        const agents = [
            { userId: 'u1', name: 'Rahim', active: true, openLoad: 12, capacity: 50, lastAssignedAt: 1000 },
            { userId: 'u2', name: 'Karim', active: true, openLoad: 5, capacity: 50, lastAssignedAt: 2000 },
            { userId: 'u3', name: 'Salma', active: true, openLoad: 8, capacity: 50, lastAssignedAt: 1500 },
        ];

        const selected = selectNextAgent(agents, 'order_1');
        assert.equal(selected, 'u2'); // Karim has lowest load (5)
        assert.equal(agents[1].openLoad, 6);
    });

    await t.test('uses oldest lastAssignedAt as tie-breaker when open load is equal', () => {
        const agents = [
            { userId: 'u1', name: 'Agent A', active: true, openLoad: 10, capacity: 50, lastAssignedAt: 5000 },
            { userId: 'u2', name: 'Agent B', active: true, openLoad: 10, capacity: 50, lastAssignedAt: 2000 }, // Older
            { userId: 'u3', name: 'Agent C', active: true, openLoad: 10, capacity: 50, lastAssignedAt: 3000 },
        ];

        const selected = selectNextAgent(agents, 'order_2');
        assert.equal(selected, 'u2'); // Agent B was assigned least recently (2000)
    });

    await t.test('skips agents that are inactive or have reached capacity', () => {
        const agents = [
            { userId: 'u1', name: 'Agent A', active: false, openLoad: 0, capacity: 50, lastAssignedAt: 1000 }, // Inactive
            { userId: 'u2', name: 'Agent B', active: true, openLoad: 50, capacity: 50, lastAssignedAt: 2000 }, // Full capacity
            { userId: 'u3', name: 'Agent C', active: true, openLoad: 45, capacity: 50, lastAssignedAt: 3000 }, // Eligible
        ];

        const selected = selectNextAgent(agents, 'order_3');
        assert.equal(selected, 'u3');
    });

    await t.test('returns null when all agents have reached maximum capacity', () => {
        const agents = [
            { userId: 'u1', name: 'Agent A', active: true, openLoad: 20, capacity: 20, lastAssignedAt: 1000 },
            { userId: 'u2', name: 'Agent B', active: true, openLoad: 15, capacity: 15, lastAssignedAt: 2000 },
        ];

        const selected = selectNextAgent(agents, 'order_4');
        assert.equal(selected, null);
    });

    await t.test('balances 10 consecutive orders evenly across 2 identical agents', () => {
        const agents = [
            { userId: 'u1', name: 'Agent 1', active: true, openLoad: 0, capacity: 50, lastAssignedAt: 100 },
            { userId: 'u2', name: 'Agent 2', active: true, openLoad: 0, capacity: 50, lastAssignedAt: 200 },
        ];

        const assignments = [];
        for (let i = 0; i < 10; i++) {
            assignments.push(selectNextAgent(agents, `ord_${i}`));
        }

        const u1Count = assignments.filter(id => id === 'u1').length;
        const u2Count = assignments.filter(id => id === 'u2').length;

        assert.equal(u1Count, 5);
        assert.equal(u2Count, 5);
        assert.equal(agents[0].openLoad, 5);
        assert.equal(agents[1].openLoad, 5);
    });
});
