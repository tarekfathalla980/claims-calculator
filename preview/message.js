// رسالة العميل: نص الرسالة، رقم الموبايل، وقالب قابل للتعديل — كله على الجهاز.

import { fmt, parseNum } from './calc.js';

export const DEFAULT_TEMPLATE = `[التحية] يا دكتور

مرسل لسيادتكم حساب المطالبة الخاص بـ [الصيدلية]
مع التفاصيل والمتبقي

[الشكر]`;

export const SIGN_OFF = 'مع جزيل الشكر';

export const DEFAULT_ACCOUNT = '21131304956565801018';

export const PLACEHOLDERS = [
    { key: '[التحية]', text: 'صباح الخير أو مساء الخير حسب ساعة الجهاز' },
    { key: '[الصيدلية]', text: 'اسم العميل' },
    { key: '[الشكر]', text: 'سطر «مع جزيل الشكر» في آخر الرسالة' },
    { key: '[المطلوب]', text: 'المطلوب سداده' },
    { key: '[الخصم]', text: 'سطر «خصم الديل» مع اسم الشريحة ونسبتها' },
    { key: '[الدفعات]', text: 'كل دفعة في سطر لوحدها' },
    { key: '[المتبقي]', text: 'المتبقي بعد الدفعات' },
    { key: '[الحساب]', text: 'سطر حساب الشركة (للعملاء اللي بيدفعوا أونلاين بس)' },
    { key: '[الشريحة1]', text: 'حالة الشريحة الأولى (وكذلك [الشريحة2] و[الشريحة3])' },
];

const TIER_NAMES = ['الأولى', 'الثانية', 'الثالثة'];

const NUMBER_KEYS = ['[المطلوب]', '[الخصم]', '[الدفعات]', '[المتبقي]', '[الشريحة1]', '[الشريحة2]', '[الشريحة3]'];

export function greeting(date = new Date()) {
    const hour = date.getHours();
    return hour >= 5 && hour < 12 ? 'صباح الخير' : 'مساء الخير';
}

// أرقام مصر: أرقام بس، 00 تتشال، 0 تبقى 20، والرقم اللي من غير مقدمة بياخد 20.
export function normPhone(raw) {
    let digits = String(raw === null || raw === undefined ? '' : raw).replace(/[^\d]/g, '');
    if (!digits) return '';
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.startsWith('0')) digits = `20${digits.slice(1)}`;
    else if (digits.length === 10 && digits.startsWith('1')) digits = `20${digits}`;
    return digits;
}

export function normName(raw) {
    return String(raw === null || raw === undefined ? '' : raw)
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .toLowerCase();
}

export function clientKey(client) {
    if (!client) return '';
    return String(client.code || client.id || '').trim();
}

// رقم الموبايل: المحفوظ على الجهاز للعميل، وبعده الرقم اللي جاي مع بيانات العميل،
// وبعده ملف أرقام العملاء بالكود، وبعده بالاسم بعد التطبيع، وبعده فاضي.
export function findPhone(client, saved, contacts) {
    if (!client) return { phone: '', from: 'none' };
    const key = clientKey(client);
    const own = saved && key ? saved[key] : '';
    if (own && String(own).trim()) return { phone: String(own).trim(), from: 'saved' };

    const inClient = client.phone ? String(client.phone).trim() : '';
    if (inClient) return { phone: inClient, from: 'client' };

    const list = Array.isArray(contacts) ? contacts : [];
    const code = String(client.code || '').trim();
    if (code) {
        const byCode = list.find((row) => row && String(row.code || '').trim() === code && String(row.phone || '').trim());
        if (byCode) return { phone: String(byCode.phone).trim(), from: 'code' };
    }
    const name = normName(client.name);
    if (name) {
        const byName = list.find((row) => row && normName(row.name) === name && String(row.phone || '').trim());
        if (byName) return { phone: String(byName.phone).trim(), from: 'name' };
    }
    return { phone: '', from: 'none' };
}

// الشريحة اللي العميل وصلها: آخر شريحة اتحققت، باسمها ونسبتها.
export function reachedTier(tiers, net) {
    const list = (Array.isArray(tiers) ? tiers : [])
        .map((tier) => ({ v: parseNum(tier && tier.v), p: parseNum(tier && tier.p) }))
        .filter((tier) => tier.v !== null && tier.p !== null && tier.v > 0)
        .sort((a, b) => a.v - b.v);
    let hit = null;
    list.forEach((tier, index) => {
        if (net !== null && net !== undefined && net >= tier.v) {
            hit = { name: TIER_NAMES[index] || String(index + 1), p: tier.p };
        }
    });
    return hit;
}

// سطر خصم الديل: المبلغ، وبعده الشريحة اللي خدها العميل ونسبتها.
export function dealLine(data, bold = false) {
    const deal = data.deal === null || data.deal === undefined ? 0 : data.deal;
    const amount = bold ? `*${fmt(deal)}*` : fmt(deal);
    const tier = reachedTier(data.tiers, data.net);
    const hasTiers = (Array.isArray(data.tiers) ? data.tiers : [])
        .some((t) => parseNum(t && t.v) !== null && parseNum(t && t.p) !== null);
    const tail = tier ? ` — الشريحة ${tier.name} (${tier.p}%)` : (hasTiers ? ' — أقل من أول شريحة' : '');
    return `خصم الديل ${amount}${tail}`;
}

// سطور تفاصيل المطالبة والسداد، بنفس الشكل اللي بيتبعت للعميل.
export function detailsLines(data, bold = false) {
    const lines = [];
    const b = (text) => (bold ? `*${text}*` : text);
    const { claim, due } = data;
    if (claim === null || claim === undefined) return lines;

    lines.push('اجمالى المطالبة');
    lines.push(b(fmt(claim)));
    lines.push(dealLine(data, bold));
    if (due !== null && due !== undefined) lines.push(`المطلوب سداده ${b(fmt(due))}`);

    const payments = (Array.isArray(data.payments) ? data.payments : [])
        .map((value) => parseNum(value))
        .filter((value) => value !== null && value > 0);
    lines.push('تم سداد');
    if (payments.length) payments.forEach((value) => lines.push(b(fmt(value))));
    else lines.push('لا توجد دفعات مسجلة حتى الآن');

    const remaining = data.remaining === null || data.remaining === undefined
        ? (due === null || due === undefined ? null : due)
        : data.remaining;
    if (remaining !== null) {
        lines.push('المتبقي');
        lines.push(b(fmt(remaining)));
    }
    return lines;
}

function tierInline(tier, index, net) {
    const name = TIER_NAMES[index] || String(index + 1);
    const value = parseNum(tier && tier.v);
    if (value === null) return '';
    if (net !== null && net >= value) return `وعدّينا الشريحة ${name} بـ ${fmt(net)}`;
    const left = net === null ? value : value - net;
    return `وتبقى لتحقيق الشريحة ${name} ${fmt(left)}`;
}

// الرسالة النهائية: القالب، وبعده الأرقام، وبعده الشكر.
export function buildMessage(data) {
    const template = data.template && String(data.template).trim() ? String(data.template) : DEFAULT_TEMPLATE;
    const client = data.client || {};
    const name = String(client.name || '').trim() || 'الصيدلية';
    const net = data.net === null || data.net === undefined ? null : data.net;
    const tiers = Array.isArray(data.tiers) ? data.tiers : [];

    const inlineNumbers = NUMBER_KEYS.some((key) => template.includes(key));
    const cut = template.indexOf('[الشكر]');
    let body = cut >= 0 ? template.slice(0, cut) : template;
    const tail = cut >= 0 ? template.slice(cut + '[الشكر]'.length) : '';

    body = body
        .replace(/\[التحية\]/g, greeting(data.now || new Date()))
        .replace(/\[الصيدلية\]/g, name)
        .replace(/\[المطلوب\]/g, data.due === null || data.due === undefined ? '' : fmt(data.due))
        .replace(/\[الخصم\]/g, dealLine(data))
        .replace(/\[الدفعات\]/g, (Array.isArray(data.payments) ? data.payments : [])
            .map((value) => parseNum(value))
            .filter((value) => value !== null && value > 0)
            .map((value) => fmt(value))
            .join('\n'))
        .replace(/\[المتبقي\]/g, data.remaining === null || data.remaining === undefined
            ? (data.due === null || data.due === undefined ? '' : fmt(data.due))
            : fmt(data.remaining));

    tiers.slice(0, 3).forEach((tier, index) => {
        body = body.replace(new RegExp(`\\[الشريحة${index + 1}\\]`, 'g'), tierInline(tier, index, net));
    });

    const account = String(data.account || '').trim();
    const accountLine = data.online && account ? `التحويل على حساب الشركة: ${account}` : '';
    const usesAccount = template.includes('[الحساب]');
    if (usesAccount) body = body.replace(/\[الحساب\]/g, accountLine);

    const details = inlineNumbers ? [] : detailsLines(data, true);
    const parts = [
        body.trim(),
        details.join('\n'),
        usesAccount ? '' : accountLine,
        SIGN_OFF,
        tail.trim(),
    ];
    return parts.filter((part) => part).join('\n\n');
}

// نفس السطور من غير علامات واتساب، لكارت الصورة.
export function cardLines(data) {
    return detailsLines(data, false);
}

export function waLink(phone, text) {
    const number = normPhone(phone);
    return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
