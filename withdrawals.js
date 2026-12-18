// مسحوبات العميل والديل: مجموع المسحوبات، الشريحة اللي وصلها، نسبة الديل، ومبلغ الديل.

import { parseNum, groupOf, targetsFor } from './calc.js';

export function entriesFor(all, id) {
    const list = all && all[id];
    return Array.isArray(list) ? list : [];
}

export function totalFor(entries) {
    return (Array.isArray(entries) ? entries : []).reduce((sum, entry) => {
        const amount = parseNum(entry && entry.amount);
        return sum + (amount === null ? 0 : amount);
    }, 0);
}

export function lastDateFor(entries) {
    let last = null;
    (Array.isArray(entries) ? entries : []).forEach((entry) => {
        const date = entry && entry.date ? String(entry.date) : '';
        if (date && (!last || date > last)) last = date;
    });
    return last;
}

export function tiersFor(client, clients) {
    return targetsFor(client, clients)
        .map((tier) => ({ v: parseNum(tier.v), p: parseNum(tier.p) }))
        .filter((tier) => tier.v !== null && tier.p !== null && tier.v > 0)
        .sort((a, b) => a.v - b.v);
}

// الديل بيتحدد من مجموع المسحوبات (بمجموعة الضم لو فيه ضم)، والنسبة بتتحسب على مسحوبات العميل نفسه.
export function dealFor(client, clients, withdrawals) {
    const own = totalFor(entriesFor(withdrawals, client.id));
    const group = groupOf(client, clients);
    const groupTotal = group.reduce((sum, member) => sum + totalFor(entriesFor(withdrawals, member.id)), 0);
    const tiers = tiersFor(client, clients);

    let rate = null;
    let tierValue = null;
    tiers.forEach((tier) => {
        if (groupTotal >= tier.v) {
            rate = tier.p;
            tierValue = tier.v;
        }
    });

    const next = tiers.find((tier) => tier.v > groupTotal) || null;
    const deal = rate === null ? 0 : (own * rate) / 100;

    return {
        own,
        groupTotal,
        others: groupTotal - own,
        tiers,
        rate,
        tierValue,
        deal,
        achieved: rate !== null,
        nextValue: next ? next.v : null,
        nextPct: next ? next.p : null,
        remaining: next ? next.v - groupTotal : null,
        atTop: !next && tiers.length > 0 && rate !== null,
    };
}
