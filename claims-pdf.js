// قراءة ملفات المطالبات (PDF) في المتصفح: نص كل صفحة، وطريقة سداد، وأرقام.
// القاعدة: مفيش تخمين. أي حقل مش واضح بيرجع فاضي ومعاه سبب.

import * as pdfjs from './vendor/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

const LABELS = {
    claim: ['اجمالي المطالبه', 'اجمالي الفاتوره', 'اجمالي القيمه', 'قيمه المطالبه', 'الاجمالي', 'اجمالي'],
    local: ['محلي الاصناف', 'قيمه المحلي', 'المحلي', 'محلي'],
    cash: ['نقدي'],
    cheque: ['شيكات', 'شيك'],
    online: ['اونلاين', 'ان لاين', 'تحويل بنكي', 'تحويل', 'فيزا', 'فيزا كارد'],
    code: ['كود العميل', 'كود الصيدليه', 'كود'],
    date: ['تاريخ المطالبه', 'التاريخ', 'تاريخ'],
};

const KEYWORDS = [
    'اجمالي', 'المطالبه', 'مطالبه', 'محلي', 'نقدي', 'شيك', 'اونلاين', 'كود', 'اسم',
    'الصيدليه', 'تاريخ', 'تارجت', 'شريحه', 'ديل', 'خصم', 'صافي', 'الفاتوره', 'قيمه',
];

function normalizeDigits(text) {
    let out = '';
    for (const ch of String(text)) {
        const a = AR_DIGITS.indexOf(ch);
        const f = FA_DIGITS.indexOf(ch);
        if (a >= 0) out += String(a);
        else if (f >= 0) out += String(f);
        else out += ch;
    }
    return out;
}

// تطبيع عربي: نفس الحروف، من غير تشكيل ولا تطويل، عشان البحث يمسك كل الأشكال.
export function norm(text) {
    return normalizeDigits(text)
        .normalize('NFKC')
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/[،]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function keywordScore(text) {
    const clean = norm(text);
    let score = 0;
    KEYWORDS.forEach((word) => {
        if (clean.includes(word)) score += 1;
    });
    return score;
}

// بعض ملفات PDF بتخزن العربي معكوس (بترتيب الرسم). بنقلبه وبنرجّع الأرقام زي ما هي.
export function reverseVisual(text) {
    const flipped = Array.from(text).reverse().join('');
    return flipped.replace(/[0-9][0-9.,:%]*/g, (match) => Array.from(match).reverse().join(''));
}

export function orientLine(text) {
    const line = String(text || '').replace(/\s+/g, ' ').trim();
    if (!line) return '';
    const flipped = reverseVisual(line);
    return keywordScore(flipped) > keywordScore(line) ? flipped : line;
}

function numberFrom(token) {
    const clean = normalizeDigits(token).replace(/[٬,]/g, '').replace(/[^\d.\-]/g, '');
    if (!clean || clean === '-' || clean === '.') return null;
    const value = Number(clean);
    return Number.isFinite(value) ? value : null;
}

function numberAfterLabel(clean, label) {
    const at = clean.indexOf(label);
    if (at < 0) return null;
    const rest = clean.slice(at + label.length, at + label.length + 26);
    const match = rest.match(/(\d[\d.,٬]*)/);
    if (!match) return null;
    const value = numberFrom(match[1]);
    return value === null || value <= 0 ? null : value;
}

// بندور على العنوان في السطر زي ما هو، وبعدين من غير مسافات (بعض الملفات بتفصل حروف الكلمة).
function firstNumberAfter(text, label) {
    const clean = norm(text);
    const direct = numberAfterLabel(clean, label);
    if (direct !== null) return direct;
    return numberAfterLabel(clean.replace(/\s+/g, ''), label.replace(/\s+/g, ''));
}

function labelValue(line, keys) {
    for (const key of keys) {
        const value = firstNumberAfter(line, key);
        if (value !== null) return { key, value };
    }
    return null;
}

export function linesFromItems(items) {
    const rows = [];
    (items || []).forEach((item) => {
        const text = String(item.str || '');
        if (!text) return;
        const transform = item.transform || [1, 0, 0, 1, 0, 0];
        const x = transform[4];
        const y = transform[5];
        const size = Math.abs(transform[3]) || 10;
        let row = rows.find((candidate) => Math.abs(candidate.y - y) <= Math.max(2, size * 0.45));
        if (!row) {
            row = { y, parts: [] };
            rows.push(row);
        }
        row.parts.push({ x, text, width: Number(item.width) || 0, size });
    });
    rows.sort((a, b) => b.y - a.y);
    return rows
        .map((row) => {
            const parts = row.parts.sort((a, b) => b.x - a.x);
            let line = '';
            let previous = null;
            parts.forEach((part) => {
                if (previous) {
                    const gap = previous.x - (part.x + part.width);
                    const limit = Math.max(1.5, Math.min(previous.size, part.size) * 0.28);
                    if (gap > limit && !/\s$/.test(line) && !/^\s/.test(part.text)) line += ' ';
                }
                line += part.text;
                previous = part;
            });
            return orientLine(line);
        })
        .filter((line) => line && line.trim());
}

export async function readPdf(file) {
    const buffer = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: buffer, isEvalSupported: false }).promise;
    const pages = [];
    for (let index = 1; index <= doc.numPages; index += 1) {
        const page = await doc.getPage(index);
        const content = await page.getTextContent();
        pages.push({ page: index, lines: linesFromItems(content.items) });
    }
    const total = doc.numPages;
    await doc.destroy();
    return { pages, numPages: total };
}

function matchClient(page, clients) {
    const text = norm(page.lines.join(' '));
    const codeLines = page.lines.filter((line) => norm(line).includes('كود'));

    for (const line of codeLines) {
        const numbers = (norm(line).match(/\d[\d]*/g) || []).map((value) => String(Number(value)));
        for (const client of clients) {
            const code = String(client.code || '').trim();
            if (code && numbers.includes(String(Number(code)))) {
                return { client, how: 'code' };
            }
        }
    }

    let best = null;
    clients.forEach((client) => {
        const name = norm(client.name || '');
        if (name.length < 4) return;
        if (!text.includes(name)) return;
        if (!best || name.length > norm(best.client.name).length) best = { client, how: 'name' };
    });
    if (best) return best;

    for (const client of clients) {
        const code = String(client.code || '').trim();
        if (!code) continue;
        if (new RegExp(`(^|\\D)${code}(\\D|$)`).test(text)) return { client, how: 'code-loose' };
    }
    return null;
}

// الحقول: بنجمع كل الأرقام اللي لقيناها لكل حقل، ولو أكتر من رقم مختلف بنعتبره مش واضح.
export function readPageFields(page) {
    const found = {};
    page.lines.forEach((line) => {
        Object.keys(LABELS).forEach((key) => {
            if (key === 'code' || key === 'date') return;
            const hit = labelValue(line, LABELS[key]);
            if (!hit) return;
            if (!found[key]) found[key] = [];
            found[key].push({ value: hit.value, page: page.page, line });
        });
    });

    const result = {};
    Object.keys(found).forEach((key) => {
        const rows = found[key];
        const unique = [];
        rows.forEach((row) => {
            if (!unique.some((item) => item.value === row.value)) unique.push(row);
        });
        result[key] = {
            value: unique.length === 1 ? unique[0].value : null,
            candidates: unique.map((item) => item.value),
            page: unique.length === 1 ? unique[0].page : rows[0].page,
            line: unique.length === 1 ? unique[0].line : '',
            ambiguous: unique.length > 1,
        };
    });

    const asYearFirst = /(?<!\d)(\d{4})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?!\d)/;
    const asDayFirst = /(?<!\d)(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})(?!\d)/;
    for (const line of page.lines) {
        const text = norm(line);
        let year = null;
        let month = null;
        let day = null;
        const first = text.match(asYearFirst);
        const second = first ? null : text.match(asDayFirst);
        if (first) {
            year = Number(first[1]);
            month = Number(first[2]);
            day = Number(first[3]);
        } else if (second) {
            day = Number(second[1]);
            month = Number(second[2]);
            year = Number(second[3]);
        }
        if (year && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            result.date = { value: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, page: page.page, ambiguous: false };
            break;
        }
    }
    return result;
}

const METHOD_FIELD = { cash: 'cash', cheque: 'cheque', online: 'online' };

export function analyze(fileName, pages, clients) {
    const textLength = pages.reduce((sum, page) => sum + page.lines.join(' ').length, 0);
    if (textLength < 30) {
        return { fileName, scanned: true, cards: [] };
    }
    const cards = [];
    pages.forEach((page) => {
        if (!page.lines.length) return;
        const fields = readPageFields(page);
        const hasNumbers = ['claim', 'local', 'cash', 'cheque', 'online'].some((key) => fields[key]);
        if (!hasNumbers) return;
        const match = matchClient(page, clients);
        const client = match ? match.client : null;
        const methodKey = client && client.methodKey ? client.methodKey : null;
        const methodField = methodKey ? METHOD_FIELD[methodKey.split('-')[0]] : null;
        const method = methodField ? fields[methodField] : null;
        cards.push({
            id: `${fileName}-${page.page}`,
            fileName,
            page: page.page,
            clientId: client ? client.id : null,
            clientHow: match ? match.how : null,
            claim: fields.claim || null,
            local: fields.local || null,
            methodAmount: method || null,
            methodKey,
            otherMethods: ['cash', 'cheque', 'online']
                .filter((key) => key !== methodField && fields[key])
                .map((key) => ({ key, value: fields[key].value, candidates: fields[key].candidates, page: fields[key].page })),
            date: fields.date || null,
            lines: page.lines.slice(0, 12),
        });
    });
    return { fileName, scanned: false, cards };
}
