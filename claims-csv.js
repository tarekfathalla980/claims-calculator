// تحويل صفوف المطالبات لملف CSV بنفس عناوين الاستيراد. مفيش قراءة بالصورة هنا.

export const CSV_HEADER = [
    'name', 'code', 'claim', 'local',
    'amount_online_before', 'amount_cash_before', 'amount_cheque_before',
    'amount_online_after', 'amount_cash_after', 'amount_cheque_after',
    'date',
];

export function rowsToCsv(rows) {
    const lines = [CSV_HEADER.join(',')];
    rows.forEach((row) => {
        const cells = [
            row.name || '',
            row.code || '',
            row.claim || '',
            row.local || '',
            row.amounts ? row.amounts['online-before'] || '' : '',
            row.amounts ? row.amounts['cash-before'] || '' : '',
            row.amounts ? row.amounts['cheque-before'] || '' : '',
            row.amounts ? row.amounts['online-after'] || '' : '',
            row.amounts ? row.amounts['cash-after'] || '' : '',
            row.amounts ? row.amounts['cheque-after'] || '' : '',
            row.date || '',
        ];
        lines.push(cells.map((cell) => {
            const text = String(cell);
            return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        }).join(','));
    });
    return lines.join('\r\n');
}
