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
    { key: '[الحساب]', text: 'سطر رقم حساب الأونلاين (للعملاء اللي بيدفعوا أونلاين بس)' },
    { key: '[الشريحة1]', text: 'حالة الشريحة الأولى (وكذلك [الشريحة2] و[الشريحة3])' },
];

const TIER_NAMES = ['الأولى', 'الثانية', 'الثالثة'];

const NUMBER_KEYS = ['[المطلوب]', '[الشريحة1]', '[الشريحة2]', '[الشريحة3]'];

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

function pct(rate) {
    return rate === null || rate === undefined ? '0%' : `${rate}%`;
}

function tierDealText(tier) {
    const percent = parseNum(tier && tier.p);
    return percent === null ? 'ديل مش مذكور في الملف' : `ديل ${percent}%`;
}

// سطور الشرائح: الشريحة اتحققت ولا لسه، وباقي كام.
export function tierLines(tiers, net) {
    const list = (Array.isArray(tiers) ? tiers : [])
        .map((tier) => ({ v: parseNum(tier && tier.v), p: parseNum(tier && tier.p) }))
        .filter((tier) => tier.v !== null && tier.v > 0)
        .sort((a, b) => a.v - b.v);

    if (!list.length) return ['مفيش شرائح أو تارجت للعميل ده في الملف'];

    return list.map((tier, index) => {
        const name = TIER_NAMES[index] || String(index + 1);
        const head = `الشريحة ${name}: تارجت ${fmt(tier.v)} — ${tierDealText({ p: tier.p })}`;
        if (net !== null && net >= tier.v) return `${head} — ✅ اتحققت (وصلناها بـ ${fmt(net)})`;
        const left = net === null ? tier.v : tier.v - net;
        return `${head} — ❌ لم تحقق حتى الآن — متبقي ${fmt(left)}`;
    });
}

// سطور أرقام المطالبة، بنفس ترتيب شاشة الحاسبة.
export function numbersLines(data) {
    const lines = [];
    const { claim, methodAmount, settle, local, rate, deal, due, paid, remaining } = data;

    if (claim !== null && claim !== undefined) lines.push(`إجمالي المطالبة: ${fmt(claim)}`);
    if (methodAmount !== null && methodAmount !== undefined) {
        lines.push(`مبلغ السداد: ${fmt(methodAmount)}${settle === null || settle === undefined ? '' : ` — خصم السداد: ${fmt(settle)}`}`);
    }
    if (local !== null && local !== undefined && local > 0) {
        lines.push(`المحلي: ${fmt(local)} — ديل ${pct(rate)}: ${fmt(deal === null || deal === undefined ? 0 : deal)}`);
    }
    if (due !== null && due !== undefined) {
        lines.push(`المطلوب سداده: ${fmt(due)}`);
        if ((paid !== null && paid !== undefined && paid > 0) || remaining !== null) {
            lines.push(`المسدد: ${fmt(paid || 0)} — المتبقي: ${fmt(remaining === null || remaining === undefined ? due : remaining)}`);
        }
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
        .replace(/\[المطلوب\]/g, data.due === null || data.due === undefined ? '' : fmt(data.due));

    tiers.slice(0, 3).forEach((tier, index) => {
        body = body.replace(new RegExp(`\\[الشريحة${index + 1}\\]`, 'g'), tierInline(tier, index, net));
    });

    const account = String(data.account || '').trim();
    const accountLine = data.online && account ? `التحويل على حساب: ${account}` : '';
    const usesAccount = template.includes('[الحساب]');
    if (usesAccount) body = body.replace(/\[الحساب\]/g, accountLine);

    const numbers = inlineNumbers ? [] : numbersLines(data).concat(tierLines(tiers, net));
    const parts = [
        body.trim(),
        numbers.map((line) => `*${line}*`).join('\n'),
        usesAccount ? '' : accountLine,
        SIGN_OFF,
        tail.trim(),
    ];
    return parts.filter((part) => part).join('\n\n');
}

// نفس السطور من غير علامات واتساب، لكارت الصورة.
export function cardLines(data) {
    return numbersLines(data)
        .concat(tierLines(data.tiers, data.net))
        .map((line) => line.replace(' — ✅', '\n✅').replace(' — ❌', '\n❌'));
}

export function waLink(phone, text) {
    const number = normPhone(phone);
    return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
