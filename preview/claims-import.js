// استيراد مطالبات جاهزة من ملف (JSON أو CSV): صف لكل مطالبة.
// الملف ده بيتعمل من برة (مثلاً من قراءة صورة سكانر)، والتطبيق بيعرض كل صف في كارت مراجعة قبل الحفظ.

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function toEnglishDigits(text) {
    let out = '';
    for (const ch of String(text === null || text === undefined ? '' : text)) {
        const a = AR_DIGITS.indexOf(ch);
        const f = FA_DIGITS.indexOf(ch);
        if (a >= 0) out += String(a);
        else if (f >= 0) out += String(f);
        else out += ch;
    }
    return out;
}

export function normKey(text) {
    return toEnglishDigits(text)
        .normalize('NFKC')
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/[\s_\-.:/\\]+/g, '')
        .toLowerCase();
}

export function parseMoney(raw) {
    if (raw === null || raw === undefined) return null;
    const clean = toEnglishDigits(raw).replace(/[٬,\s]/g, '').replace(/[^\d.\-]/g, '');
    if (!clean || clean === '-' || clean === '.') return null;
    const value = Number(clean);
    return Number.isFinite(value) ? value : null;
}

export function parseDate(raw) {
    const text = toEnglishDigits(raw).trim();
    if (!text) return null;
    let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (match) {
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }
    match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (match) {
        const day = Number(match[1]);
        const month = Number(match[2]);
        const rawYear = Number(match[3]);
        const year = rawYear < 100 ? 2000 + rawYear : rawYear;
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }
    return null;
}

export function methodKeyFrom(text, fallback) {
    const clean = normKey(text);
    if (!clean) return fallback || null;
    let base = null;
    if (clean.includes('نقدي') || clean.includes('كاش') || clean.includes('cash')) base = 'cash';
    else if (clean.includes('شيك') || clean.includes('cheque') || clean.includes('check')) base = 'cheque';
    else if (clean.includes('اونلاين') || clean.includes('انلاين') || clean.includes('تحويل') || clean.includes('فيزا') || clean.includes('online')) base = 'online';
    if (!base) return fallback || null;
    const when = clean.includes('بعد') || clean.includes('after') ? 'after' : 'before';
    return `${base}-${when}`;
}

const HEADERS = {
    name: ['اسم', 'الاسم', 'اسم العميل', 'اسم الصيدليه', 'العميل', 'الصيدليه', 'name', 'client', 'pharmacy'],
    code: ['كود', 'الكود', 'كود العميل', 'كود الصيدليه', 'code', 'clientcode'],
    claim: ['اجمالي', 'الاجمالي', 'اجمالي المطالبه', 'اجمالي الفاتوره', 'المطالبه', 'قيمه المطالبه', 'صافي المطالبه', 'صافي', 'net', 'netclaim', 'total', 'claim', 'totalamount'],
    local: ['محلي', 'المحلي', 'محلي الاصناف', 'local', 'localamount'],
    method: ['طريقه السداد', 'طريقة السداد', 'الطريقه', 'طريقه الدفع', 'method', 'paymentmethod', 'payment'],
    amount: ['مبلغ الطريقه', 'مبلغ السداد', 'مبلغ الدفع', 'المبلغ', 'المدفوع', 'methodamount', 'paidamount', 'paymentamount', 'paid', 'amount'],
    date: ['التاريخ', 'تاريخ السداد', 'تاريخ المطالبه', 'date', 'paymentdate'],
    amountOnlineBefore: ['مبلغ اونلاين قبل 25', 'مبلغ أونلاين قبل 25', 'اونلاين قبل 25', 'amount_online_before', 'onlinebefore'],
    amountCashBefore: ['مبلغ نقدي قبل 25', 'نقدي قبل 25', 'amount_cash_before', 'cashbefore'],
    amountChequeBefore: ['مبلغ شيك قبل 25', 'شيك قبل 25', 'amount_cheque_before', 'chequebefore'],
    amountOnlineAfter: ['مبلغ اونلاين بعد 25', 'مبلغ أونلاين بعد 25', 'اونلاين بعد 25', 'amount_online_after', 'onlineafter'],
    amountCashAfter: ['مبلغ نقدي بعد 25', 'نقدي بعد 25', 'amount_cash_after', 'cashafter'],
    amountChequeAfter: ['مبلغ شيك بعد 25', 'شيك بعد 25', 'amount_cheque_after', 'chequeafter'],
};

const AMOUNT_FIELDS = {
    'online-before': 'amountOnlineBefore',
    'cash-before': 'amountCashBefore',
    'cheque-before': 'amountChequeBefore',
    'online-after': 'amountOnlineAfter',
    'cash-after': 'amountCashAfter',
    'cheque-after': 'amountChequeAfter',
};

function headerField(cell) {
    const key = normKey(cell);
    if (!key) return null;
    for (const field of Object.keys(HEADERS)) {
        if (HEADERS[field].some((label) => normKey(label) === key)) return field;
    }
    return null;
}

function splitCsvLine(line, separator) {
    const cells = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
        const ch = line[index];
        if (quoted) {
            if (ch === '"' && line[index + 1] === '"') {
                current += '"';
                index += 1;
            } else if (ch === '"') {
                quoted = false;
            } else {
                current += ch;
            }
        } else if (ch === '"') {
            quoted = true;
        } else if (ch === separator) {
            cells.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    cells.push(current);
    return cells.map((cell) => cell.trim());
}

function rowFromObject(raw, line) {
    const map = {};
    Object.keys(raw || {}).forEach((key) => {
        const field = headerField(key);
        if (field && map[field] === undefined) map[field] = raw[key];
    });
    const amounts = {};
    Object.keys(AMOUNT_FIELDS).forEach((key) => {
        const value = map[AMOUNT_FIELDS[key]];
        if (value !== undefined && value !== null && String(value).trim() !== '') amounts[key] = String(value).trim();
    });
    return {
        line,
        amounts,
        name: map.name === undefined ? '' : String(map.name).trim(),
        code: map.code === undefined ? '' : String(map.code).trim(),
        claim: map.claim === undefined ? '' : String(map.claim).trim(),
        local: map.local === undefined ? '' : String(map.local).trim(),
        methodText: map.method === undefined ? '' : String(map.method).trim(),
        amount: map.amount === undefined ? '' : String(map.amount).trim(),
        date: map.date === undefined ? '' : String(map.date).trim(),
    };
}

export function parseClaimsFile(text) {
    const clean = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!clean) return { error: 'الملف فاضي.' };

    if (/^[[{]/.test(clean)) {
        let doc;
        try {
            doc = JSON.parse(clean);
        } catch (error) {
            return { error: 'الملف JSON مش مظبوط. اتأكد إنه ملف المطالبات نفسه.' };
        }
        const list = Array.isArray(doc) ? doc : doc && (doc.claims || doc.rows || doc.items);
        if (!Array.isArray(list)) return { error: 'الملف مفيهوش قايمة مطالبات.' };
        const rows = list
            .map((raw, index) => rowFromObject(raw, index + 1))
            .filter((row) => row.name || row.code || row.claim);
        if (!rows.length) return { error: 'مفيش صفوف فيها بيانات في الملف.' };
        return { rows };
    }

    const lines = clean.split(/\r?\n/).filter((line) => line.trim());
    if (!lines.length) return { error: 'الملف فاضي.' };
    const separator = (lines[0].match(/\t/g) || []).length ? '\t' : (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';
    const first = splitCsvLine(lines[0], separator);
    const hasHeader = first.filter((cell) => headerField(cell)).length >= 2;
    const rows = [];
    const body = hasHeader ? lines.slice(1) : lines;
    body.forEach((line, index) => {
        const cells = splitCsvLine(line, separator);
        if (!cells.filter(Boolean).length) return;
        if (hasHeader) {
            const raw = {};
            first.forEach((header, position) => {
                raw[header] = cells[position] === undefined ? '' : cells[position];
            });
            rows.push(rowFromObject(raw, index + (hasHeader ? 2 : 1)));
        } else {
            rows.push({
                line: index + 1,
                name: cells[0] || '',
                code: cells[1] || '',
                claim: cells[2] || '',
                local: cells[3] || '',
                methodText: cells[4] || '',
                amount: cells[5] || '',
                date: cells[6] || '',
            });
        }
    });
    const useful = rows.filter((row) => row.name || row.code || row.claim);
    if (!useful.length) return { error: 'مفيش صفوف فيها بيانات في الملف.' };
    return { rows: useful };
}

export function rowToCard(row, fileName) {
    const claim = parseMoney(row.claim);
    const local = parseMoney(row.local);
    const amount = parseMoney(row.amount);
    return {
        id: `${fileName}-${row.line}`,
        fileName,
        unit: 'صف',
        page: row.line,
        rowName: row.name,
        rowCode: row.code,
        rowMethod: row.methodText,
        claim: row.claim === '' ? null : { value: claim, page: row.line, ambiguous: claim === null, raw: row.claim },
        local: row.local === '' ? null : { value: local, page: row.line, ambiguous: local === null, raw: row.local },
        methodAmount: row.amount === '' ? null : { value: amount, page: row.line, ambiguous: amount === null, raw: row.amount },
        date: parseDate(row.date) ? { value: parseDate(row.date), page: row.line, ambiguous: false } : null,
        dateRaw: row.date,
        methodText: row.methodText,
        amounts: row.amounts && typeof row.amounts === 'object' ? row.amounts : {},
    };
}
