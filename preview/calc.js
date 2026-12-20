// حساب المطالبة: خصم السداد، الشريحة، الديل، المطلوب سداده.

const ARABIC = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN = '۰۱۲۳۴۵۶۷۸۹';

export function parseNum(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    if (!String(raw).length) return null;
    let text = '';
    for (const ch of String(raw)) {
        const a = ARABIC.indexOf(ch);
        const p = PERSIAN.indexOf(ch);
        if (a >= 0) text += String(a);
        else if (p >= 0) text += String(p);
        else if (ch === '٫') text += '.';
        else if (ch === '٬' || ch === '،' || ch === ',' || ch === ' ' || ch === '\u00a0') text += '';
        else text += ch;
    }
    text = text.replace(/[^\d.\-]/g, '');
    if (text === '' || text === '-' || text === '.' || text === '-.') return null;
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
}

export function fmt(value) {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(value);
}

export function round5(value) {
    // بقى تقريب لأقرب رقم صحيح (كان لأقرب 5)
    return Math.round(value);
}

export function pctText(value) {
    return value === null || value === undefined ? '—' : `${value}%`;
}

export function formatDate(iso) {
    if (!iso || iso.length < 10) return iso || '—';
    return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

export function cutoffDate(cycle) {
    return `${cycle}-25`;
}

export function whenFor(date, cycle) {
    if (!date) return 'before';
    if (!/^\d{4}-\d{2}$/.test(cycle)) return Number(date.slice(8, 10)) <= 25 ? 'before' : 'after';
    return date <= cutoffDate(cycle) ? 'before' : 'after';
}

export function groupOf(client, clients) {
    const merge = (client.merge || '').trim();
    if (!merge) return [client];
    return clients.filter((c) => (c.merge || '').trim() === merge);
}

export function targetsFor(client, clients) {
    const group = groupOf(client, clients);
    const holder = group.find((c) => c.t.some((t) => (t.v || '').trim() !== '' || (t.p || '').trim() !== ''));
    return (holder || client).t;
}

export function othersNetFor(client, clients, claims, cycle) {
    return groupOf(client, clients)
        .filter((c) => c.id !== client.id)
        .reduce((sum, c) => {
            const list = (claims && claims[c.id]) || [];
            if (!list.length) return sum;
            const same = list.filter((claim) => claim.cycle === cycle);
            const pick = same.length ? same[same.length - 1] : list[list.length - 1];
            const amount = pick ? parseNum(pick.claim) : null;
            return sum + (amount === null ? 0 : amount);
        }, 0);
}

export function compute(input, client, clients) {
    const tiers = targetsFor(client, clients)
        .map((t) => ({ v: parseNum(t.v), p: parseNum(t.p) }))
        .filter((t) => t.v !== null && t.p !== null && t.v > 0)
        .sort((a, b) => a.v - b.v);

    const methodAmount = input.methodAmount === null ? 0 : input.methodAmount;
    const otherNet = input.otherNet === null ? 0 : input.otherNet;
    // الشريحة بتتحسب على صافي المطالبة، مش على مبلغ الطريقة.
    const netForTier = (input.claim === null ? 0 : input.claim) + otherNet;

    let rate = null;
    let tierValue = null;
    for (const tier of tiers) {
        if (netForTier >= tier.v) {
            rate = tier.p;
            tierValue = tier.v;
        }
    }

    const next = tiers.find((tier) => tier.v > netForTier) || null;
    const local = input.local === null ? 0 : input.local;
    const deal = rate === null ? 0 : (local * rate) / 100;
    const settle = input.claim === null || input.methodAmount === null ? null : input.claim - methodAmount;
    const due = input.methodAmount === null ? null : methodAmount - deal;

    return {
        claim: input.claim === null || input.claim === undefined ? null : input.claim,
        local: input.local === null || input.local === undefined ? null : input.local,
        methodAmount,
        netForTier,
        rate,
        tierValue,
        deal,
        settle,
        due,
        dueRounded: due === null ? null : round5(due),
        nextValue: next ? next.v : null,
        nextPct: next ? next.p : null,
        remaining: next ? next.v - netForTier : null,
    };
}
