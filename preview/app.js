import { SEED_CLIENTS, METHODS } from './clients.js';
import { parseNum, fmt, pctText, formatDate, cutoffDate, whenFor, groupOf, targetsFor, othersNetFor, compute } from './calc.js';
import { readGate, setCode, checkCode, clearGate } from './gate.js';
import { entriesFor, totalFor, lastDateFor, dealFor } from './withdrawals.js';
import { DEFAULT_TEMPLATE, DEFAULT_ACCOUNT, PLACEHOLDERS, buildMessage, cardLines, findPhone, normPhone, normName, clientKey, waLink } from './message.js';
import { readPdf, analyze } from './claims-pdf.js';
import { parseClaimsFile, rowToCard, methodKeyFrom } from './claims-import.js';
import { rowsToCsv } from './claims-csv.js';

const KEYS = {
    clients: 'hc.clients.v1',
    ledger: 'hc.ledger.v1',
    claims: 'hc.claims.v2',
    migrated: 'hc.claims.migrated',
    cycle: 'hc.cycle.v1',
    withdrawals: 'hc.withdrawals.v1',
    wd: 'hc.wd.v1',
    msgTpl: 'hc.msg.tpl.v1',
    msgAccount: 'hc.msg.account.v1',
    msgPhones: 'hc.msg.phones.v1',
    msgContacts: 'hc.msg.contacts.v1',
};
const BUILD = 'preview-v22 · 2026-12-21';
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function load(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return parsed === null ? fallback : parsed;
    } catch (error) {
        return fallback;
    }
}

function save(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
        /* التخزين مش متاح */
    }
}

function todayISO() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function seedClients() {
    return SEED_CLIENTS.map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        merge: c.merge,
        cycle: c.cycle,
        methodText: c.methodText,
        methodKey: c.methodKey,
        t: c.t.map((x) => ({ v: x.v, p: x.p })),
    }));
}

const state = {
    clients: [],
    claims: {},
    cycle: '2026-12',
    tab: 'calc',
    filter: '',
    openId: null,
    calc: { clientId: null, claimId: null, method: 'cash-before', date: todayISO(), methodAmount: '', local: '', claim: '', amount: '', amounts: {} },
    withdrawals: {},
    wd: { clientId: null, filter: '', amount: '', date: todayISO(), total: '', setOpen: false },
    unlocked: false,
    saveTimer: null,
    template: '',
    account: DEFAULT_ACCOUNT,
    phones: {},
    contacts: [],
    msg: { edited: false, phone: '', generated: '', from: 'none', note: '' },
    pdf: { items: [], notes: [], file: null, fileName: '', csv: '' },
    wipeArmed: false,
};

const app = document.getElementById('app');

/* ---------- أدوات عرض ---------- */

function esc(text) {
    return String(text === null || text === undefined ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function field(label, id, value, opts = {}) {
    const type = opts.type || 'text';
    const mode = opts.inputmode ? ` inputmode="${opts.inputmode}"` : '';
    const dir = opts.ltr ? ' dir="ltr" class="hc-input hc-ltr"' : ' class="hc-input"';
    return `<label class="hc-field" for="${id}">
        <span class="hc-label">${esc(label)}</span>
        <input id="${id}" type="${type}" value="${esc(value)}"${mode}${dir} autocomplete="off" />
    </label>`;
}

/* ---------- القفل ---------- */

function renderGateSetup(message) {
    app.innerHTML = `
        <div class="hc-gate">
            <div class="hc-gate-card">
                <h1 class="hc-gate-title">حاسبة المطالبات</h1>
                <p class="hc-gate-text">أول مرة تفتح التطبيق، اعمل كود دخول خاص بك. الكود بيتحفظ على الجهاز ده بس، ومحدش يعرفو غيرك، ومفيش أي كود جاهز في التطبيق.</p>
                <p class="hc-notice hc-notice-compact">بياناتك بتتحفظ على الموبايل ده بس. مسح بيانات المتصفح أو شيل التطبيق بيمسحها معاهم.</p>
                ${message ? `<p class="hc-gate-error">${esc(message)}</p>` : ''}
                <label class="hc-field" for="gate-new">
                    <span class="hc-label">الكود الجديد</span>
                    <input id="gate-new" type="password" class="hc-input hc-ltr" inputmode="numeric" autocomplete="new-password" />
                </label>
                <label class="hc-field" for="gate-confirm">
                    <span class="hc-label">تأكيد الكود</span>
                    <input id="gate-confirm" type="password" class="hc-input hc-ltr" inputmode="numeric" autocomplete="new-password" />
                </label>
                <p class="hc-hint">٤ أرقام أو حروف على الأقل. لو نسيت الكود بعد كده، الحل الوحيد إنك تمسح الكود وتعيد الضبط، والمسح بيمسح المطالبات المسجلة على الجهاز.</p>
                <button type="button" class="hc-btn hc-btn-primary" id="gate-save">احفظ الكود وافتح</button>
            </div>
        </div>`;

    const submit = async () => {
        const first = document.getElementById('gate-new').value.trim();
        const second = document.getElementById('gate-confirm').value.trim();
        if (first.length < 4) return renderGateSetup('الكود لازم ٤ خانات على الأقل.');
        if (first !== second) return renderGateSetup('الكود والتأكيد مش زي بعض.');
        await setCode(first);
        unlock();
    };

    document.getElementById('gate-save').addEventListener('click', submit);
    document.getElementById('gate-confirm').addEventListener('keydown', (event) => {
        if (event.key === 'Enter') submit();
    });
    document.getElementById('gate-new').focus();
}

function renderGateUnlock(message, locked) {
    app.innerHTML = `
        <div class="hc-gate">
            <div class="hc-gate-card">
                <h1 class="hc-gate-title">حاسبة المطالبات</h1>
                <p class="hc-gate-text">اكتب كود الدخول بتاعك.</p>
                ${message ? `<p class="hc-gate-error">${esc(message)}</p>` : ''}
                <label class="hc-field" for="gate-code">
                    <span class="hc-label">الكود</span>
                    <input id="gate-code" type="password" class="hc-input hc-ltr" inputmode="numeric" autocomplete="current-password" ${locked ? 'disabled' : ''} />
                </label>
                <button type="button" class="hc-btn hc-btn-primary" id="gate-open" ${locked ? 'disabled' : ''}>افتح</button>
                <button type="button" class="hc-btn hc-btn-ghost" id="gate-reset">نسيت الكود</button>
                <p class="hc-hint">الكود محفوظ على الجهاز ده. لو مش فاكره، الضغط على «نسيت الكود» بيمسح الكود والمطالبات المسجلة على الجهاز (الأسماء والشرائح بتفضل زي ما هي).</p>
            </div>
        </div>`;

    if (locked) return;

    let tries = 0;
    const submit = async () => {
        const code = document.getElementById('gate-code').value.trim();
        if (!code) return;
        const ok = await checkCode(code);
        if (ok) return unlock();
        tries += 1;
        if (tries >= 5) {
            renderGateUnlock('محاولات كتير غلط. استنى ٣٠ ثانية وجرب تاني.', true);
            setTimeout(() => renderGateUnlock('جرب الكود تاني.', false), 30000);
            return;
        }
        renderGateUnlock('الكود غلط، جرب تاني.', false);
    };

    document.getElementById('gate-open').addEventListener('click', submit);
    document.getElementById('gate-code').addEventListener('keydown', (event) => {
        if (event.key === 'Enter') submit();
    });
    document.getElementById('gate-reset').addEventListener('click', () => {
        const answer = window.prompt('المسح بيمسح الكود وكل المطالبات المسجلة على الجهاز. اكتب «مسح» للمتابعة.');
        if (answer !== null && answer.trim() === 'مسح') {
            clearGate();
            state.claims = {};
            save(KEYS.ledger, {});
            renderGateSetup('الكود اتشال. اعمل كود جديد.');
        }
    });
    document.getElementById('gate-code').focus();
}

function unlock() {
    state.unlocked = true;
    state.clients = load(KEYS.clients, null) || seedClients();
    state.cycle = load(KEYS.cycle, '2026-12');
    migrateClaims();
    state.claims = load(KEYS.claims, {}) || {};
    state.withdrawals = load(KEYS.withdrawals, {}) || {};
    state.template = load(KEYS.msgTpl, DEFAULT_TEMPLATE) || DEFAULT_TEMPLATE;
    state.account = load(KEYS.msgAccount, DEFAULT_ACCOUNT) || DEFAULT_ACCOUNT;
    state.phones = load(KEYS.msgPhones, {}) || {};
    state.contacts = load(KEYS.msgContacts, []) || [];
    state.msg = { edited: false, phone: '', generated: '', from: 'none', clientId: null, payload: null };
    state.tab = 'calc';
    const lastWd = load(KEYS.wd, null);
    state.wd = {
        clientId: lastWd && lastWd.last && state.clients.some((c) => c.id === lastWd.last) ? lastWd.last : null,
        filter: '',
        amount: '',
        date: todayISO(),
        total: '',
        setOpen: false,
    };
    const first = state.clients[0];
    state.calc = { clientId: first ? first.id : null, claimId: null, method: 'cash-before', date: todayISO(), methodAmount: '', local: '', claim: '', amount: '', amounts: {} };
    if (first) state.calc = Object.assign(state.calc, entryFor(first));
    renderShell();
}

function lock() {
    flushEntry();
    state.unlocked = false;
    state.clients = [];
    state.claims = {};
    state.withdrawals = {};
    state.wd = { clientId: null, filter: '', amount: '', date: todayISO(), total: '', setOpen: false };
    renderGateUnlock();
}

/* ---------- الهيكل ---------- */

function updateFact() {
    const el = document.querySelector('.hc-fact');
    if (el) el.textContent = state.clients.length ? `${state.clients.length} عميل` : 'مفيش عملاء بعد';
}

/* ---------- الثيم ---------- */

function themePref() {
    try {
        return localStorage.getItem('hc.theme.v1') || 'light';
    } catch (error) {
        return 'light';
    }
}

function themeIcon() {
    if (themePref() === 'dark') {
        return '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M20 14.6A8.6 8.6 0 0 1 9.4 4a8.6 8.6 0 1 0 10.6 10.6z"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg>';
}

function applyTheme() {
    document.documentElement.setAttribute('data-theme', themePref());
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', themePref() === 'dark' ? '#0f1319' : '#33373a');
}

function toggleTheme() {
    const next = themePref() === 'dark' ? 'light' : 'dark';
    try {
        localStorage.setItem('hc.theme.v1', next);
    } catch (error) {
        /* التخزين مش متاح */
    }
    applyTheme();
    const button = document.getElementById('hv-theme');
    if (button) button.innerHTML = themeIcon();
}

function renderShell() {
    app.innerHTML = `
        <header class="hv-head">
            <div class="hv-head-actions">
                <button type="button" class="hv-icon-btn" id="hv-theme" aria-label="تبديل الوضع الليلي والنهاري">${themeIcon()}</button>
                <span class="hv-avatar" aria-hidden="true">T</span>
            </div>
            <div class="hv-logo">حاسبة المطالبات</div>
        </header>
        <div class="hv-wrap">
            <div id="hc-hero-slot"></div>
            <nav class="hv-tabs">
                <button type="button" data-tab="calc" class="hv-tab"><span class="hv-tab-ic">🧮</span>الحساب</button>
                <button type="button" data-tab="clients" class="hv-tab"><span class="hv-tab-ic">👥</span>العملاء</button>
            </nav>
            <div class="hv-subnav">
                <button type="button" data-tab="wd" class="hv-subtab">مسحوبات</button>
                <button type="button" data-tab="settings" class="hv-subtab">الإعدادات</button>
            </div>
            <div id="hc-ticker-slot"></div>
            <main id="hc-main"></main>
        </div>`;

    const themeButton = document.getElementById('hv-theme');
    if (themeButton) themeButton.addEventListener('click', toggleTheme);

    app.querySelectorAll('[data-tab]').forEach((button) => {
        button.addEventListener('click', () => {
            if (state.tab === 'calc') flushEntry();
            state.tab = button.dataset.tab;
            state.editing = null;
            renderTab();
            try {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            } catch (error) {
                window.scrollTo(0, 0);
            }
        });
    });

    renderTab();
}

function renderHero() {
    const slot = document.getElementById('hc-hero-slot');
    if (!slot) return;
    if (state.tab !== 'calc') {
        slot.innerHTML = '';
        return;
    }
    const count = state.clients.length;
    slot.innerHTML = `
        <section class="hv-card hv-hero">
            <div class="hv-hero-top">
                <div class="hv-hero-ic">🧾</div>
                <div>
                    <h1 class="hv-hero-title">حاسبة المطالبات</h1>
                    <p class="hv-hero-sub">طارق عبد الفتاح · حساب العميل والخصم والسداد</p>
                </div>
            </div>
            <p class="hv-hero-note">${count ? `${count} عميل على الجهاز` : 'مفيش عملاء بعد'} · كل اللي بتكتبه بيتحفظ على الموبايل ده بس، ومحدش تاني بيشوفه.</p>
        </section>`;
}

function clearFlash() {
    const box = document.getElementById('hc-flash');
    if (box) box.remove();
}

function flash(kind, html) {
    clearFlash();
    const main = document.getElementById('hc-main');
    if (!main) return;
    const box = document.createElement('div');
    box.id = 'hc-flash';
    box.className = `hc-banner ${kind === 'ok' ? 'hc-banner-ok' : 'hc-banner-err'}`;
    box.setAttribute('role', kind === 'ok' ? 'status' : 'alert');
    box.innerHTML = html;
    const slot = document.getElementById('hc-ticker-slot');
    if (slot && slot.parentNode === main.parentNode) main.parentNode.insertBefore(box, slot);
    else main.parentNode.insertBefore(box, main);
    try {
        box.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } catch (error) {
        box.scrollIntoView();
    }
}

function renderTab() {
    clearFlash();
    renderTicker();
    renderHero();
    app.querySelectorAll('[data-tab]').forEach((button) => {
        const on = button.dataset.tab === state.tab || (button.dataset.tab === 'clients' && state.tab === 'pdf');
        button.setAttribute('aria-current', on ? 'page' : 'false');
    });
    if (state.tab === 'calc') {
        if (!state.calc.claimId && !state.calc.freshNew) {
            const client = currentClient();
            if (client) {
                const saved = entryFor(client);
                if (saved && saved.claimId) Object.assign(state.calc, saved);
            }
        }
        renderCalc();
    }
    else if (state.tab === 'wd') renderWithdrawals();
    else if (state.tab === 'pdf' || state.tab === 'clients') {
        if (state.editing) renderClientForm();
        else renderClients();
    } else renderSettings();
}

function claimsLabel(count) {
    if (!count) return 'مفيش مطالبات';
    if (count === 1) return 'مطالبة واحدة';
    if (count === 2) return 'مطالبتين';
    if (count <= 10) return `${count} مطالبات`;
    return `${count} مطالبة`;
}

function tickerRows() {
    return state.clients
        .map((client) => {
            const stats = claimStats(claimsFor(client.id));
            return { id: client.id, name: client.name, count: stats.count, total: stats.total, paid: stats.paid, open: stats.open, has: stats.count > 0 || stats.paid > 0 };
        })
        .filter((row) => row.has);
}

function renderTicker() {
    const slot = document.getElementById('hc-ticker-slot');
    if (!slot) return;
    if (state.tab !== 'calc' || !state.unlocked) {
        slot.innerHTML = '';
        slot.dataset.sig = '';
        return;
    }
    const rows = tickerRows();
    const sig = JSON.stringify([state.clients.length, rows.map((r) => [r.id, r.count, r.total, r.paid, r.open])]);
    if (slot.dataset.sig === sig) return;
    slot.dataset.sig = sig;

    if (!state.clients.length) {
        slot.innerHTML = '<div class="hc-ticker hc-ticker-empty"><span class="hc-ticker-note">مفيش عملاء لسه، فمفيش مطالبات تتلخص.</span></div>';
        return;
    }
    if (!rows.length) {
        slot.innerHTML = '<div class="hc-ticker hc-ticker-empty"><span class="hc-ticker-note">مفيش مطالبات مسجلة لسه. أول ما تحسب مطالبة لعميل هتلاقيها هنا.</span></div>';
        return;
    }

    slot.innerHTML = `<div class="hc-ticker" aria-label="ملخص مطالبات العملاء">
        ${rows.map((row) => `<button type="button" class="hc-ticker-chip" data-tick="${esc(row.id)}">
            <span>${esc(row.name)}</span>
            <bdi>${fmt(row.open)}</bdi>
        </button>`).join('')}
    </div>`;

    slot.querySelectorAll('[data-tick]').forEach((button) => {
        button.addEventListener('click', () => {
            const client = state.clients.find((c) => c.id === button.dataset.tick);
            if (!client) return;
            state.calc.clientId = client.id;
            if (client.methodKey) state.calc.method = client.methodKey;
            state.tab = 'calc';
            renderTab();
            try {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            } catch (error) {
                window.scrollTo(0, 0);
            }
        });
    });
}

/* ---------- أدوات عرض الحساب ---------- */

function methodIcon(key) {
    if (String(key).indexOf('online') === 0) return '💻';
    if (String(key).indexOf('cheque') === 0) return '📝';
    return '💵';
}

const TIER_NAMES = ['الشريحة الأولى', 'الشريحة التانية', 'الشريحة التالتة'];

function tiersChipsHtml(client) {
    const targets = targetsFor(client, state.clients);
    const chips = targets
        .map((t, index) => {
            const value = parseNum(t.v);
            const percent = parseNum(t.p);
            if (value === null && percent === null) return '';
            const name = TIER_NAMES[index] || `شريحة ${index + 1}`;
            return `<span class="hv-chip">${name}: ${value === null ? '—' : fmt(value)} ← ${percent === null ? '—' : `${percent}%`}</span>`;
        })
        .filter(Boolean);
    return chips.length ? chips.join('') : '<span class="hv-chip">بدون شرائح خصم</span>';
}

function phoneChipHtml(client, long) {
    const found = findPhone(client, state.phones, state.contacts);
    if (found && String(found.phone || '').trim()) return `<span class="hv-chip">${esc(found.phone)}</span>`;
    return `<span class="hv-chip hv-chip-warn">${long ? 'بدون رقم موبايل' : 'بدون رقم'}</span>`;
}

function clientResultsHtml(needle) {
    const text = String(needle || '').trim().toLowerCase();
    if (!text) return '';
    const found = state.clients
        .filter((c) => c.name.toLowerCase().includes(text) || String(c.code).includes(text))
        .slice(0, 6);
    if (!found.length) return '<div class="hv-results"><div class="hv-result"><span class="hv-result-name">مفيش عميل بالكود أو الاسم ده</span></div></div>';
    return `<div class="hv-results">${found
        .map((c) => `<button type="button" class="hv-result" data-pick="${esc(c.id)}">
            <span class="hv-result-name">${esc(c.name)}</span>
            <span class="hv-result-code">${c.code ? esc(c.code) : 'بدون كود'}</span>
        </button>`)
        .join('')}</div>`;
}

function currentClient() {
    return state.clients.find((c) => c.id === state.calc.clientId) || state.clients[0] || null;
}

function cycleLabel(cycle) {
    const text = String(cycle || '');
    if (!/^\d{4}-\d{2}$/.test(text)) return text || '—';
    const year = text.slice(0, 4);
    const month = Number(text.slice(5, 7));
    return `${MONTHS[month - 1] || text.slice(5, 7)} ${year}`;
}

function claimsFor(id) {
    const list = state.claims[id];
    return Array.isArray(list) ? list : [];
}

function setClaims(id, list) {
    const next = Object.assign({}, state.claims);
    if (Array.isArray(list) && list.length) next[id] = list;
    else delete next[id];
    state.claims = next;
    save(KEYS.claims, state.claims);
    renderTicker();
}

function claimStats(list) {
    const claims = Array.isArray(list) ? list : [];
    const total = claims.reduce((sum, claim) => sum + (parseNum(claim.claim) || 0), 0);
    const paid = claims.reduce(
        (sum, claim) => sum + (Array.isArray(claim.payments) ? claim.payments : []).reduce((inner, p) => inner + (parseNum(p.amount) || 0), 0),
        0
    );
    return { count: claims.length, total, paid, open: Math.max(total - paid, 0) };
}

function claimById(clientId, claimId) {
    return claimsFor(clientId).find((claim) => claim.id === claimId) || null;
}

function claimForCycle(clientId, cycle) {
    const list = claimsFor(clientId);
    const same = list.filter((claim) => claim.cycle === cycle);
    if (same.length) return same[same.length - 1];
    return list.length ? list[list.length - 1] : null;
}

function pickClaim(client) {
    const list = claimsFor(client.id);
    if (state.calc.newClaim) return null;
    if (state.calc.claimId) {
        const found = list.find((claim) => claim.id === state.calc.claimId);
        if (found) return found;
    }
    const sameCycle = list.filter((claim) => claim.cycle === state.cycle);
    return sameCycle.length ? sameCycle[sameCycle.length - 1] : null;
}

function entryFor(client) {
    const claim = pickClaim(client);
    if (!claim) return {};
    return {
        claimId: claim.id,
        method: claim.method || client.methodKey || 'cash-before',
        date: claim.date || todayISO(),
        amounts: claim.amounts && typeof claim.amounts === 'object' ? claim.amounts : {},
        methodAmount: claim.methodAmount || '',
        local: claim.local || '',
        claim: claim.claim || '',
    };
}

function refreshClaimPicker(client) {
    const select = document.getElementById('hc-claim-pick');
    if (!select || !client) return;
    const active = pickClaim(client);
    const list = claimsFor(client.id);
    select.innerHTML =
        `<option value="__new__"${active ? '' : ' selected'}>مطالبة جديدة${state.cycle ? ` (${esc(cycleLabel(state.cycle))})` : ''}</option>` +
        list
            .map((claim) => `<option value="${esc(claim.id)}"${active && active.id === claim.id ? ' selected' : ''}>${esc(cycleLabel(claim.cycle))} — ${esc(formatDate(claim.date))} — ${claim.due === null || claim.due === undefined ? '—' : fmt(claim.due)}</option>`)
            .join('');
}

function migrateClaims() {
    try {
        if (localStorage.getItem(KEYS.migrated) === '1') return;
        let old = {};
        try {
            old = JSON.parse(localStorage.getItem(KEYS.ledger) || '{}') || {};
        } catch (error) {
            old = {};
        }
        const next = {};
        Object.keys(old).forEach((clientId) => {
            const row = old[clientId] || {};
            const payments = Array.isArray(row.payments) ? row.payments.slice() : [];
            const entry = row.entry || null;
            if (!entry && !payments.length) return;
            const client = state.clients.find((c) => c.id === clientId) || null;
            const date = (entry && entry.date) || (payments[0] && payments[0].date) || todayISO();
            const month = String(date).slice(0, 7);
            next[clientId] = [
                {
                    id: `claim-${clientId}-migrated`,
                    cycle: /^\d{4}-\d{2}$/.test(month) ? month : state.cycle,
                    date,
                    methodAmount: entry ? String(entry.methodAmount || '') : '',
                    local: entry ? String(entry.local || '') : '',
                    claim: entry ? String(entry.claim || '') : '',
                    method: (entry && entry.method) || (client && client.methodKey) || 'cash-before',
                    due: entry && entry.due !== undefined && entry.due !== null ? entry.due : null,
                    payments,
                    migrated: true,
                },
            ];
        });
        localStorage.setItem(KEYS.claims, JSON.stringify(next));
        localStorage.setItem(KEYS.migrated, '1');
        state.claims = next;
    } catch (error) {
        /* التخزين مش متاح */
    }
}

function renderCalc() {
    const client = currentClient();
    const main = document.getElementById('hc-main');
    const storedMethodAmount = String(((state.calc.amounts || {})[state.calc.method]) || '').trim();
    state.calc.methodAmount = storedMethodAmount;
    if (!client) {
        main.innerHTML = `
            <section class="hv-card">
                <h2 class="hv-card-title">ابدأ بأول عميل</h2>
                <p class="hv-hint">ضيف عميل واكتب اسمه وكوده وكود الضم وطريقة السداد، وبعدها شرايح الديل: مبلغ كل شريحة ونسبتها. تقدر تسيب شريحة أو اتنين فاضيين وتكمّلهم بعدين.</p>
                <button type="button" class="hv-btn hv-btn-primary" id="hc-first-client">ضيف أول عميل</button>
                <label class="hv-btn hv-btn-ghost hc-file">
                    استيراد ملف العملاء
                    <input type="file" id="hc-import-first" />
                </label>
                <div id="hc-import-first-status"></div>
            </section>`;
        document.getElementById('hc-first-client').addEventListener('click', () => {
            state.editing = 'new';
            state.tab = 'clients';
            renderTab();
        });
        document.getElementById('hc-import-first').addEventListener('change', async (event) => {
            const input = event.target;
            const file = input.files && input.files[0];
            if (!file) return;
            const status = document.getElementById('hc-import-first-status');
            if (status) status.innerHTML = '<p class="hv-hint">بستورد الملف…</p>';
            const result = await importClientsFile(file);
            input.value = '';
            if (result.error) {
                if (status) status.innerHTML = '';
                flash('err', `<div>مفيش استيراد</div><div class="hc-banner-sub">${esc(result.error)}</div>`);
                return;
            }
            state.tab = 'clients';
            state.editing = null;
            renderTab();
            flash('ok', `<div>تم استيراد ${result.total} عميل من الملف</div><div class="hc-banner-sub">اضغط على أي عميل تعدّله، أو افتح تبويب الحساب تحسب مطالبة.</div>`);
        });
        return;
    }

    const targets = targetsFor(client, state.clients);
    const when = whenFor(state.calc.date, state.cycle);
    const activeClaim = pickClaim(client);
    const amounts = state.calc.amounts || {};
    const othersNet = othersNetFor(client, state.clients, state.claims, state.cycle);

    main.innerHTML = `
        <section class="hv-card">
            <div class="hv-card-head">
                <h2 class="hv-card-title">اختار العميل</h2>
                <span class="hc-count">${state.clients.length} عميل</span>
            </div>
            <input id="hc-client-search" class="hc-input" type="search" placeholder="اكتب الكود أو الاسم" value="${esc(state.calc.search || '')}" autocomplete="off" />
            <div id="hc-client-results">${clientResultsHtml(state.calc.search || '')}</div>

            <div class="hv-pick">
                <div class="hv-pick-top">
                    <span class="hv-pick-name">${esc(client.name)}</span>
                    <span class="hv-chip">${client.code ? esc(client.code) : 'بدون كود'}</span>
                </div>
                <div class="hv-chips">
                    ${phoneChipHtml(client, true)}
                    ${client.merge.trim() ? `<span class="hv-chip">ضم ${esc(client.merge)}</span>` : ''}
                </div>
                <div class="hv-chips">${tiersChipsHtml(client)}</div>
            </div>

            <p class="hv-label" style="margin-top:14px">أو افتح مطالبة مرفوعة</p>
            <div class="hv-row-inline">
                <select id="hc-claim-pick" class="hc-input hc-select">
                    <option value="__new__"${activeClaim ? '' : ' selected'}>مطالبة جديدة${state.cycle ? ` (${esc(cycleLabel(state.cycle))})` : ''}</option>
                    ${claimsFor(client.id).map((claim) => `<option value="${esc(claim.id)}"${activeClaim && activeClaim.id === claim.id ? ' selected' : ''}>${esc(cycleLabel(claim.cycle))} — ${esc(formatDate(claim.date))} — ${claim.due === null || claim.due === undefined ? '—' : fmt(claim.due)}</option>`).join('')}
                </select>
                <button type="button" class="hv-btn hv-btn-ghost hv-btn-sm" id="hc-claim-open">افتح</button>
            </div>
            <div id="hc-merge"></div>
        </section>

        <section class="hv-card">
            <div class="hv-card-head">
                <h2 class="hv-card-title">أرقام المطالبة</h2>
                <button type="button" class="hv-pill-btn" id="hc-new-claim">ابدأ مطالبة جديدة</button>
            </div>
            <p class="hv-hint">قارن الأرقام دي بالورقة المطبوعة قبل ما تبعتها.</p>
            <label class="hv-field">
                <span class="hv-label">اسم العميل</span>
                <div class="hv-readonly"><span>${esc(client.name)}</span><span class="hv-chip">${client.code ? esc(client.code) : 'بدون كود'}</span></div>
            </label>
            <div class="hv-grid2">
                ${field('صافي المطالبة (بعد المرتجعات)', 'hc-claim', state.calc.claim, { inputmode: 'decimal', ltr: true })}
                ${field('محلي أصناف (سعر أساسي قبل الضريبة)', 'hc-local', state.calc.local, { inputmode: 'decimal', ltr: true })}
            </div>
            <p class="hv-subtitle">المبالغ حسب طريقة السداد</p>
            <div class="hv-amounts">
                ${METHODS.map((m) => {
                    const raw = String(amounts[m.key] || '').trim();
                    const value = parseNum(raw);
                    return `<div class="hv-amount${state.calc.method === m.key ? ' hv-amount-on' : ''}">
                        <span class="hv-amount-label">${esc(m.label)}</span>
                        <span class="hv-amount-value">${value === null ? '—' : fmt(value)}</span>
                    </div>`;
                }).join('')}
            </div>
            <label class="hv-field" for="hc-date">
                <span class="hv-label">تاريخ السداد</span>
                <input id="hc-date" type="date" class="hc-input hc-ltr" value="${esc(state.calc.date)}" />
            </label>
            <p class="hv-hint" id="hc-date-hint">السداد ${when === 'before' ? 'قبل 25' : 'بعد 25'} · آخر يوم لقبل 25 <bdi>${formatDate(cutoffDate(state.cycle))}</bdi></p>
            <div id="hc-method-amount-slot" hidden></div>
        </section>

        <section class="hv-card">
            <div class="hv-card-head">
                <h2 class="hv-card-title">طريقة السداد</h2>
            </div>
            <p class="hv-hint">اختار الطريقة، والصافي بيتحسب تحت كل طريقة.</p>
            <div class="hv-methods">
                ${METHODS.map((m) => {
                    const amount = parseNum(String(amounts[m.key] || '').trim());
                    const per = compute(
                        { methodAmount: amount, local: parseNum(state.calc.local), claim: parseNum(state.calc.claim), otherNet: othersNet },
                        client,
                        state.clients
                    );
                    const net = amount === null ? null : per.dueRounded;
                    return `<button type="button" class="hv-method" data-method="${m.key}" aria-pressed="${state.calc.method === m.key}">
                        <span class="hv-method-ic">${methodIcon(m.key)}</span>
                        <span class="hv-method-name">${esc(m.label)}</span>
                        <span class="hv-method-net">الصافي ${net === null ? '—' : fmt(net)}</span>
                    </button>`;
                }).join('')}
            </div>
        </section>

        <div id="hc-calc-notes"></div>

        <section class="hv-dark">
            <div class="hv-dark-head">
                <p class="hv-dark-label">الصافي المطلوب من العميل</p>
                <p class="hv-dark-total" id="hc-due-total">—</p>
                <p class="hv-dark-sub" id="hc-due-sub">—</p>
            </div>
            <div class="hv-dark-rows" id="hc-result"></div>
            <div class="hv-dark-rest" id="hc-rest"></div>
        </section>

        <div id="hc-calc-hints"></div>

        <section class="hv-card">
            <div class="hv-card-head">
                <h2 class="hv-card-title">دفعات العميل</h2>
            </div>
            <div id="hc-payments"></div>
        </section>

        <section class="hv-card">
            <div class="hv-card-head">
                <h2 class="hv-card-title">رسالة للعميل</h2>
            </div>
            <div id="hc-msg">
                <label class="hv-field" for="hc-msg-phone">
                    <span class="hv-label">رقم موبايل العميل</span>
                    <input id="hc-msg-phone" type="tel" class="hc-input hc-ltr" dir="ltr" inputmode="tel" placeholder="01xxxxxxxxx" autocomplete="off" />
                </label>
                <p class="hv-hint" id="hc-msg-phone-hint"></p>
                <label class="hv-field" for="hc-msg-text">
                    <span class="hv-label">نص الرسالة</span>
                    <textarea id="hc-msg-text" class="hc-input hc-textarea" rows="12" spellcheck="false"></textarea>
                </label>
                <button type="button" class="hv-btn hv-btn-primary" id="hc-msg-wa">إرسال على واتساب</button>
                <button type="button" class="hv-btn hv-btn-ghost" id="hc-msg-img">إرسال كصورة</button>
                <button type="button" class="hv-btn hv-btn-ghost" id="hc-msg-copy">نسخ الرسالة</button>
                <button type="button" class="hv-link" id="hc-msg-reset" hidden>رجّع النص الأصلي</button>
                <p class="hv-hint" id="hc-msg-note">واتساب بيفتح والرسالة مكتوبة جاهزة، وانت اللي بتدوس إرسال. مفيش حاجة بتتبعت لوحدها.</p>
            </div>
        </section>`;

    const search = document.getElementById('hc-client-search');
    search.addEventListener('input', (event) => {
        state.calc.search = event.target.value;
        const box = document.getElementById('hc-client-results');
        if (box) box.innerHTML = clientResultsHtml(state.calc.search);
    });

    main.onclick = (event) => {
        const pick = event.target.closest('[data-pick]');
        if (!pick) return;
        const next = state.clients.find((c) => c.id === pick.dataset.pick);
        if (!next) return;
        flushEntry();
        cancelSave();
        state.calc = Object.assign(
            { clientId: next.id, claimId: null, newClaim: false, method: next.methodKey || 'cash-before', date: todayISO(), methodAmount: '', local: '', claim: '', amount: '', amounts: {}, freshNew: false, search: '' },
            entryFor(next)
        );
        renderCalc();
    };

    const openChoice = (value) => {
        flushEntry();
        if (value === '__new__') {
            cancelSave();
            state.calc.newClaim = true;
            state.calc.claimId = null;
            state.calc.method = client.methodKey || 'cash-before';
            state.calc.date = todayISO();
            state.calc.methodAmount = '';
            state.calc.local = '';
            state.calc.claim = '';
            state.calc.amount = '';
            state.calc.amounts = {};
            state.calc.freshNew = true;
            renderCalc();
            return;
        }
        const claim = claimById(client.id, value);
        if (!claim) return;
        state.calc.freshNew = false;
        state.calc.newClaim = false;
        const savedAmounts = claim.amounts && typeof claim.amounts === 'object' ? claim.amounts : {};
        const pickedMethod = claim.method || client.methodKey || 'cash-before';
        state.calc = Object.assign(
            { clientId: client.id, claimId: claim.id, amount: '' },
            {
                method: pickedMethod,
                date: claim.date || todayISO(),
                methodAmount: String(savedAmounts[pickedMethod] || '').trim() || claim.methodAmount || '',
                local: claim.local || '',
                claim: claim.claim || '',
                amounts: savedAmounts,
            }
        );
        renderCalc();
    };

    // مربوط على الحاوية نفسها، فمش بيتأثر لو الخانة اتعملها render تاني
    main.onchange = (event) => {
        if (!event.target || event.target.id !== 'hc-claim-pick') return;
        openChoice(event.target.value);
    };

    document.getElementById('hc-claim-open').addEventListener('click', () => {
        const select = document.getElementById('hc-claim-pick');
        if (select) openChoice(select.value);
    });

    document.getElementById('hc-new-claim').addEventListener('click', () => openChoice('__new__'));

    main.querySelectorAll('[data-method]').forEach((button) => {
        button.addEventListener('click', () => {
            state.calc.method = button.dataset.method;
            state.calc.methodAmount = String((state.calc.amounts || {})[state.calc.method] || '').trim();
            renderCalc();
            scheduleSave();
        });
    });

    document.getElementById('hc-date').addEventListener('change', (event) => {
        state.calc.date = event.target.value;
        const when2 = whenFor(state.calc.date, state.cycle);
        const hint = document.getElementById('hc-date-hint');
        if (hint) hint.innerHTML = `السداد ${when2 === 'before' ? 'قبل 25' : 'بعد 25'} · آخر يوم لقبل 25 <bdi>${formatDate(cutoffDate(state.cycle))}</bdi>`;
        updateCalc();
    });

    ['hc-claim', 'hc-local'].forEach((id) => {
        document.getElementById(id).addEventListener('input', (event) => {
            if (id === 'hc-claim') state.calc.claim = event.target.value;
            if (id === 'hc-local') state.calc.local = event.target.value;
            updateCalc();
            scheduleSave();
        });
    });
    bindMessage(client);
    updateCalc();
}

function updateCalc() {
    const client = currentClient();
    if (!client) return;
    // المدفوعات تخص المطالبة المفتوحة بس. مطالبة جديدة ملهاش دفعات من مطالبة قديمة.
    const activeClaim = state.calc.claimId
        ? claimsFor(client.id).find((claim) => claim.id === state.calc.claimId) || null
        : null;
    const group = groupOf(client, state.clients);
    const targets = targetsFor(client, state.clients);
    const othersNet = othersNetFor(client, state.clients, state.claims, state.cycle);
    const result = compute(
        {
            methodAmount: parseNum(state.calc.methodAmount),
            local: parseNum(state.calc.local),
            claim: parseNum(state.calc.claim),
            otherNet: othersNet,
        },
        client,
        state.clients
    );

    const filled = targets.filter((t) => parseNum(t.v) !== null && parseNum(t.p) !== null).length;
    const pctOnly = targets.filter((t) => parseNum(t.v) === null && parseNum(t.p) !== null).length;
    const started = parseNum(state.calc.methodAmount) !== null;

    let notes = '';
    if (filled === 0 && pctOnly === 0) {
        notes += '<div class="hv-info">مفيش أهداف مسجلة للعميل ده، فالديل صفر. اكتب الأهداف من تبويب العملاء.</div>';
    } else if (filled === 0 && pctOnly > 0) {
        notes += '<div class="hv-info">مسجل نسبة الشريحة بس من غير قيمتها، فالديل صفر لحد ما تكتب قيم الأهداف من تبويب العملاء.</div>';
    } else if (filled > 0 && filled < 3) {
        notes += `<div class="hv-info">مسجل ${filled} من 3 شرائح كاملة للعميل ده. كمّل الباقي من تبويب العملاء.</div>`;
    }
    if (!started) {
        notes += '<div class="hv-info">مفيش مبلغ مخزّن للطريقة دي في المطالبة، فمفيش حساب. استورد ملف المطالبات اللي فيه مبالغ الطرق الست.</div>';
    }
    const notesBox = document.getElementById('hc-calc-notes');
    if (notesBox) notesBox.innerHTML = notes;

    const activePayments = activeClaim && Array.isArray(activeClaim.payments) ? activeClaim.payments : [];
    const paid = activePayments.reduce((sum, p) => sum + (parseNum(p.amount) || 0), 0);
    const remaining = result.dueRounded === null ? null : result.dueRounded - paid;

    const totalBox = document.getElementById('hc-due-total');
    if (totalBox) totalBox.textContent = started && result.dueRounded !== null ? fmt(result.dueRounded) : '—';
    const subBox = document.getElementById('hc-due-sub');
    if (subBox) subBox.textContent = started ? `بعد طريقة: ${methodLabel(state.calc.method)}` : 'اختار طريقة السداد';

    let tierText = 'أقل من أول شريحة';
    if (result.rate !== null) {
        const sorted = targets
            .map((t) => ({ v: parseNum(t.v), p: parseNum(t.p) }))
            .filter((t) => t.v !== null && t.p !== null && t.v > 0)
            .sort((a, b) => a.v - b.v);
        const index = sorted.findIndex((t) => t.v === result.tierValue);
        tierText = `${(TIER_NAMES[index] || `الشريحة ${index + 1}`).replace('الشريحة ', '')} — هدف ${fmt(result.tierValue)}`;
    }

    const rowsBox = document.getElementById('hc-result');
    if (rowsBox) {
        rowsBox.innerHTML = `
            <div class="hv-dark-row"><dt>صافي المطالبة</dt><dd>${result.claim === null || result.claim === undefined ? 'اكتبها' : fmt(result.claim)}</dd></div>
            <div class="hv-dark-row"><dt>الشريحة اللي وصلها</dt><dd>${tierText}</dd></div>
            <div class="hv-dark-row"><dt>نسبة الخصم</dt><dd>${pctText(result.rate)}</dd></div>
            <div class="hv-dark-row"><dt>خصم الديل</dt><dd>${fmt(result.deal)}</dd></div>
            <div class="hv-dark-row"><dt>مبلغ طريقة السداد</dt><dd>${started ? fmt(result.methodAmount) : '—'}</dd></div>
            <div class="hv-dark-row"><dt>مجموع الدفعات</dt><dd>${fmt(paid)}</dd></div>`;
    }

    const restBox = document.getElementById('hc-rest');
    if (restBox) {
        if (remaining === null) {
            restBox.innerHTML = '<p class="hv-dark-rest-label">المتبقي</p><p class="hv-dark-rest-value">—</p><p class="hv-dark-rest-note">لسه مفيش حساب للطريقة دي.</p>';
        } else if (remaining <= 0) {
            restBox.innerHTML = '<p class="hv-dark-rest-label">المتبقي</p><p class="hv-dark-rest-value">0</p><p class="hv-dark-rest-note">مسدد بالكامل.</p>';
        } else {
            restBox.innerHTML = `<p class="hv-dark-rest-label">المتبقي</p><p class="hv-dark-rest-value">${fmt(remaining)}</p><p class="hv-dark-rest-note">لسه فاضل على العميل.</p>`;
        }
    }

    const hints = [];
    if (result.due !== null && result.dueRounded !== null && Math.abs(result.due - result.dueRounded) > 0.0001) {
        hints.push(`المحسوب قبل التقريب لأقرب رقم صحيح: ${fmt(result.due)}`);
    }
    if (result.settle !== null) {
        hints.push(`الخصم النقدي لـ ${esc(methodLabel(state.calc.method))} (للمعرفة بس): ${fmt(Math.round(result.settle))}`);
    }
    if (result.nextValue !== null) {
        hints.push(`باقي ${fmt(result.remaining)} للشريحة الجاية (${pctText(result.nextPct)} عند ${fmt(result.nextValue)})`);
    }
    const hintsBox = document.getElementById('hc-calc-hints');
    if (hintsBox) hintsBox.innerHTML = hints.length ? `<p class="hv-hint">${hints.join(' · ')}</p>` : '';

    const mergeBox = document.getElementById('hc-merge');
    if (mergeBox) {
        if (group.length > 1) {
            const others = group.filter((c) => c.id !== client.id);
            mergeBox.innerHTML = `
                <p class="hv-hint">باقي حسابات الضم (${others.length} حساب) بيتحسبوا مع بعض في الشريحة: <bdi>${fmt(othersNet)}</bdi></p>
                <div class="hv-chips">
                    ${others.map((other) => {
                        const siblingClaim = claimForCycle(other.id, state.cycle);
                        const amount = siblingClaim ? parseNum(siblingClaim.methodAmount) : null;
                        return `<span class="hv-chip">${esc(other.name)}${other.code ? ` · ${esc(other.code)}` : ''}: ${amount !== null && amount > 0 ? fmt(amount) : 'من غير مطالبة'}</span>`;
                    }).join('')}
                </div>`;
        } else {
            mergeBox.innerHTML = '';
        }
    }

    const paymentsBox = document.getElementById('hc-payments');
    if (paymentsBox) {
        paymentsBox.innerHTML = `
            ${field('المبلغ المدفوع', 'hc-pay-amount', state.calc.amount, { inputmode: 'decimal', ltr: true })}
            <p class="hv-hint">سيبها فاضية لو دفع المتبقي كله، والسداد بيتسجل بتاريخ السداد اللي فوق.</p>
            <button type="button" class="hv-btn hv-btn-primary" id="hc-add-pay">سجّل السداد</button>
            <ul class="hv-payments">
                ${activePayments.map((p) => `<li><span>${esc(formatDate(p.date))}</span><bdi>${fmt(parseNum(p.amount) || 0)}</bdi><button type="button" class="hv-link" data-del-pay="${esc(p.id)}">امسح</button></li>`).join('')}
            </ul>
            ${activePayments.length ? '' : '<p class="hv-hint">مفيش دفعات مسجلة على المطالبة دي.</p>'}`;
    }

    document.getElementById('hc-pay-amount').addEventListener('input', (event) => {
        state.calc.amount = event.target.value;
    });
    document.getElementById('hc-add-pay').addEventListener('click', () => {
        const typed = parseNum(state.calc.amount);
        const amount = typed !== null ? typed : (remaining !== null && remaining > 0 ? remaining : null);
        if (amount === null || amount <= 0) return;
        const list = claimsFor(client.id).slice();
        let index = list.findIndex((claim) => claim.id === state.calc.claimId);
        if (index < 0) {
            const created = {
                id: `claim-${Date.now()}`,
                cycle: state.cycle,
                date: state.calc.date || todayISO(),
                methodAmount: state.calc.methodAmount || '',
                local: state.calc.local || '',
                claim: state.calc.claim || '',
                method: state.calc.method,
                due: result.dueRounded,
                payments: [],
            };
            list.push(created);
            index = list.length - 1;
            state.calc.claimId = created.id;
        }
        const payment = { id: `pay-${Date.now()}`, date: state.calc.date || todayISO(), amount: String(amount) };
        list[index] = Object.assign({}, list[index], { payments: [...(Array.isArray(list[index].payments) ? list[index].payments : []), payment] });
        setClaims(client.id, list);
        state.calc.amount = '';
        renderCalc();
    });
    document.getElementById('hc-payments').querySelectorAll('[data-del-pay]').forEach((button) => {
        button.addEventListener('click', () => {
            const list = claimsFor(client.id).slice();
            const index = list.findIndex((claim) => claim.id === state.calc.claimId);
            if (index >= 0) {
                list[index] = Object.assign({}, list[index], {
                    payments: (Array.isArray(list[index].payments) ? list[index].payments : []).filter((p) => p.id !== button.dataset.delPay),
                });
                setClaims(client.id, list);
            }
            renderCalc();
        });
    });

    paintMessage(client, {
        tiers: targets,
        net: result.netForTier,
        claim: parseNum(state.calc.claim),
        methodAmount: parseNum(state.calc.methodAmount),
        settle: result.settle,
        local: parseNum(state.calc.local),
        rate: result.rate,
        deal: result.deal,
        due: result.dueRounded,
        paid,
        remaining,
        payments: activePayments.map((p) => parseNum(p.amount)),
    });
}

function autosizeTextarea(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 24, 1400)}px`;
}

function phoneSourceText(from, phone) {
    if (from === 'saved' && phone) return 'الرقم ده محفوظ على الجهاز للعميل ده، وتقدر تغيّره في أي وقت.';
    if (from === 'client') return 'الرقم جاي مع بيانات العميل المحفوظة على الجهاز.';
    if (from === 'code') return 'الرقم جاي من ملف أرقام العملاء بكود العميل.';
    if (from === 'name') return 'الرقم جاي من ملف أرقام العملاء بالاسم.';
    return 'مفيش رقم محفوظ للعميل ده. لو سيبته فاضي، واتساب هيفتح وانت تختار العميل.';
}

function paintMessage(client, data) {
    const box = document.getElementById('hc-msg');
    if (!box) return;
    const textarea = document.getElementById('hc-msg-text');
    const phoneInput = document.getElementById('hc-msg-phone');
    const reset = document.getElementById('hc-msg-reset');
    const hint = document.getElementById('hc-msg-phone-hint');
    if (!textarea || !phoneInput || !reset) return;

    if (state.msg.clientId !== client.id) {
        const found = findPhone(client, state.phones, state.contacts);
        state.msg = { clientId: client.id, edited: false, phone: found.phone, from: found.from, generated: '', payload: null };
    }

    const method = state.calc.method || (client && client.methodKey) || '';
    const payload = Object.assign({}, data, {
        client,
        template: state.template,
        account: state.account,
        online: String(method).startsWith('online'),
    });
    state.msg.payload = payload;
    state.msg.generated = buildMessage(payload);
    if (!state.msg.edited) textarea.value = state.msg.generated;
    reset.hidden = !state.msg.edited;
    autosizeTextarea(textarea);

    const note = document.getElementById('hc-msg-note');
    if (note) {
        note.textContent =
            data.methodAmount === null || data.methodAmount === undefined
                ? 'لسه مفيش أرقام مطالبة متسجلة للعميل ده، فالرسالة فيها الكلام بس من غير تفاصيل المطالبة. اكتب مبلغ الطريقة في الحاسبة فوق عشان التفاصيل تدخل الرسالة.'
                : 'واتساب بيفتح والرسالة مكتوبة جاهزة، وانت اللي بتدوس إرسال. مفيش حاجة بتتبعت لوحدها.';
    }

    if (document.activeElement !== phoneInput) phoneInput.value = state.msg.phone;
    if (hint) hint.textContent = phoneSourceText(state.msg.from, state.msg.phone);
}

function savePhone(client, value) {
    const key = clientKey(client);
    if (!key) return;
    const next = Object.assign({}, state.phones);
    const clean = String(value || '').trim();
    if (clean) next[key] = clean;
    else delete next[key];
    state.phones = next;
    save(KEYS.msgPhones, state.phones);
}

function bindMessage(client) {
    const textarea = document.getElementById('hc-msg-text');
    const phoneInput = document.getElementById('hc-msg-phone');
    const reset = document.getElementById('hc-msg-reset');
    if (!textarea || !phoneInput || !reset) return;

    textarea.addEventListener('input', () => {
        state.msg.edited = textarea.value !== state.msg.generated;
        reset.hidden = !state.msg.edited;
        autosizeTextarea(textarea);
    });

    phoneInput.addEventListener('input', () => {
        state.msg.phone = phoneInput.value;
        state.msg.from = phoneInput.value.trim() ? 'saved' : 'none';
        savePhone(client, phoneInput.value);
        const hint = document.getElementById('hc-msg-phone-hint');
        if (hint) hint.textContent = phoneSourceText(state.msg.from, state.msg.phone);
    });

    document.getElementById('hc-msg-wa').addEventListener('click', () => {
        window.open(waLink(state.msg.phone, textarea.value), '_blank', 'noopener');
        flash('ok', '<div>واتساب فتح بالرسالة جاهزة</div><div class="hc-banner-sub">دوس إرسال جوه واتساب عشان الرسالة تتبعت.</div>');
    });

    document.getElementById('hc-msg-img').addEventListener('click', () => {
        sendMessageImage(client, textarea.value);
    });

    document.getElementById('hc-msg-copy').addEventListener('click', () => {
        copyText(textarea.value);
    });

    reset.addEventListener('click', () => {
        state.msg.edited = false;
        textarea.value = state.msg.generated;
        reset.hidden = true;
        autosizeTextarea(textarea);
    });
}

function wrapCanvasText(ctx, text, maxWidth) {
    return String(text)
        .split('\n')
        .reduce((all, part) => all.concat(wrapCanvasLine(ctx, part, maxWidth)), []);
}

function wrapCanvasLine(ctx, text, maxWidth) {
    const words = String(text).split(' ');
    const lines = [];
    let line = '';
    words.forEach((word) => {
        const next = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(next).width > maxWidth) {
            lines.push(line);
            line = word;
        } else {
            line = next;
        }
    });
    if (line) lines.push(line);
    return lines;
}

function messageImageBlob(payload) {
    return new Promise((resolve, reject) => {
        try {
            const W = 1080;
            const PAD = 64;
            const INNER = W - PAD * 2;
            const BODY = '32px "Segoe UI", "Noto Naskh Arabic", Tahoma, sans-serif';
            const NAME = 'bold 46px "Segoe UI", "Noto Naskh Arabic", Tahoma, sans-serif';
            const TITLE = '28px "Segoe UI", "Noto Naskh Arabic", Tahoma, sans-serif';
            const META = '26px "Segoe UI", "Noto Naskh Arabic", Tahoma, sans-serif';
            const LINE_H = 52;
            const GAP = 16;

            const client = payload.client || {};
            const name = String(client.name || '').trim() || 'الصيدلية';
            const meta = [client.code ? `كود ${client.code}` : '', formatDate(todayISO())].filter(Boolean).join(' · ');

            const measure = document.createElement('canvas').getContext('2d');
            measure.font = BODY;
            const entries = cardLines(payload).map((line) => wrapCanvasText(measure, line, INNER));
            const bodyLines = entries.reduce((sum, entry) => sum + entry.length, 0);
            const bodyH = bodyLines * LINE_H + Math.max(0, entries.length - 1) * GAP;
            const topH = 30 + 40 + 66 + 40;
            const H = 56 + topH + 26 + bodyH + 34 + 46 + 56;

            const scale = 2;
            const canvas = document.createElement('canvas');
            canvas.width = W * scale;
            canvas.height = Math.round(H * scale);
            const ctx = canvas.getContext('2d');
            ctx.scale(scale, scale);
            ctx.direction = 'rtl';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'alphabetic';

            ctx.fillStyle = '#f7f4ee';
            ctx.fillRect(0, 0, W, H);

            const radius = 28;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.moveTo(16 + radius, 16);
            ctx.lineTo(W - 16 - radius, 16);
            ctx.quadraticCurveTo(W - 16, 16, W - 16, 16 + radius);
            ctx.lineTo(W - 16, H - 16 - radius);
            ctx.quadraticCurveTo(W - 16, H - 16, W - 16 - radius, H - 16);
            ctx.lineTo(16 + radius, H - 16);
            ctx.quadraticCurveTo(16, H - 16, 16, H - 16 - radius);
            ctx.lineTo(16, 16 + radius);
            ctx.quadraticCurveTo(16, 16, 16 + radius, 16);
            ctx.closePath();
            ctx.fill();

            ctx.fillStyle = '#0f6b5f';
            ctx.fillRect(W - PAD - 96, 46, 96, 8);

            let y = 56 + 34;
            ctx.font = TITLE;
            ctx.fillStyle = '#6e6459';
            ctx.fillText('حاسبة المطالبات', W - PAD, y);

            y += 66;
            ctx.font = NAME;
            ctx.fillStyle = '#2b2521';
            ctx.fillText(name, W - PAD, y);

            y += 40;
            ctx.font = META;
            ctx.fillStyle = '#6e6459';
            ctx.fillText(meta, W - PAD, y);

            y += 26;
            ctx.strokeStyle = '#e6dfd4';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(PAD, y);
            ctx.lineTo(W - PAD, y);
            ctx.stroke();

            y += 34;
            ctx.font = BODY;
            ctx.fillStyle = '#2b2521';
            entries.forEach((entry) => {
                entry.forEach((line) => {
                    ctx.fillText(line, W - PAD, y);
                    y += LINE_H;
                });
                y += GAP;
            });

            y += 14;
            ctx.font = META;
            ctx.fillStyle = '#6e6459';
            ctx.fillText('مع جزيل الشكر', W - PAD, y);

            canvas.toBlob((blob) => {
                if (blob) resolve(blob);
                else reject(new Error('png'));
            }, 'image/png');
        } catch (error) {
            reject(error);
        }
    });
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function copyText(text) {
    let done = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            done = true;
        } catch (error) {
            done = false;
        }
    }
    if (!done) {
        try {
            const area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            done = document.execCommand('copy');
            area.remove();
        } catch (error) {
            done = false;
        }
    }
    if (done) {
        flash('ok', '<div>اتنسخت الرسالة</div><div class="hc-banner-sub">الصقها في واتساب أو أي مكان.</div>');
        return true;
    }
    flash('err', '<div>مش قادر أنسخ لوحدي</div><div class="hc-banner-sub">حدد النص من الخانة وانسخه بإيدك.</div>');
    return false;
}

async function sendMessageImage(client, text) {
    try {
        const blob = await messageImageBlob(state.msg.payload || { client });
        const filename = `message-${client.code || client.id || 'client'}.png`;
        const file = new File([blob], filename, { type: 'image/png' });
        if (navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], text });
            flash('ok', '<div>الصورة جاهزة في قائمة المشاركة</div><div class="hc-banner-sub">اختار واتساب وابعت الصورة.</div>');
            return;
        }
        downloadBlob(blob, filename);
        await copyText(text);
        flash('ok', '<div>اتنزلت صورة الرسالة على الجهاز</div><div class="hc-banner-sub">ارفقها من معرض الصور في واتساب. النص كمان اتنسخ.</div>');
    } catch (error) {
        flash('err', '<div>مش قادر أجهز الصورة</div><div class="hc-banner-sub">جرّب «نسخ الرسالة» وابعت النص.</div>');
    }
}

function methodAmountHtml() {
    const stored = String(((state.calc.amounts || {})[state.calc.method]) || '').trim();
    if (stored) {
        return `<label class="hc-field" for="hc-method-amount">
                <span class="hc-label">مبلغ الطريقة المستخدم (من جدول المطالبة)</span>
                <input id="hc-method-amount" class="hc-input hc-ltr hc-input-locked" dir="ltr" value="${esc(stored)}" readonly />
            </label>
            <p class="hc-hint">مخزنة مع المطالبة من جدول الشيت — بتتغير لوحدها لما تغيّر طريقة السداد.</p>`;
    }
    return `<div class="hc-notice hc-notice-danger">
            <p class="hc-notice-title">مفيش مبلغ للطريقة دي</p>
            <p class="hc-notice-text">المطالبة دي مش مستوردة أو مالهاش مبلغ مخزّن لـ ${esc(methodLabel(state.calc.method) || 'الطريقة دي')}. استورد ملف المطالبات اللي فيه مبالغ الطرق الست، وبعدها المبلغ بيظهر لوحده مع كل طريقة.</p>
        </div>`;
}

function renderMethodAmountSlot() {
    const slot = document.getElementById('hc-method-amount-slot');
    if (slot) slot.innerHTML = methodAmountHtml();
}

function currentEntry(result) {
    return {
        amounts: state.calc.amounts || {},
        methodAmount: state.calc.methodAmount,
        local: state.calc.local,
        claim: state.calc.claim,
        method: state.calc.method,
        date: state.calc.date,
        due: result ? result.dueRounded : null,
    };
}



function cancelSave() {
    if (state.saveTimer) {
        clearTimeout(state.saveTimer);
        state.saveTimer = null;
    }
}

function scheduleSave() {
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(flushEntry, 600);
}

function flushEntry() {
    if (state.saveTimer) {
        clearTimeout(state.saveTimer);
        state.saveTimer = null;
    }
    const client = currentClient();
    if (!client || !state.unlocked) return;
    const result = compute(
        {
            methodAmount: parseNum(state.calc.methodAmount),
            local: parseNum(state.calc.local),
            claim: parseNum(state.calc.claim),
            otherNet: othersNetFor(client, state.clients, state.claims, state.cycle),
        },
        client,
        state.clients
    );
    const values = currentEntry(result);
    const hasAmounts = Object.keys(values.amounts || {}).some((key) => String(values.amounts[key] || '').trim());
    const blank = !hasAmounts && !String(values.methodAmount).trim() && !String(values.local).trim() && !String(values.claim).trim();
    const list = claimsFor(client.id).slice();
    if (!state.calc.claimId) {
        if (blank) return;
        const created = Object.assign({ id: `claim-${Date.now()}`, cycle: state.cycle, payments: [] }, values);
        list.push(created);
        state.calc.claimId = created.id;
        state.calc.newClaim = false;
        setClaims(client.id, list);
        refreshClaimPicker(client);
        return;
    }
    const index = list.findIndex((claim) => claim.id === state.calc.claimId);
    if (index < 0) {
        if (blank) return;
        const created = Object.assign({ id: state.calc.claimId, cycle: state.cycle, payments: [] }, values);
        list.push(created);
        setClaims(client.id, list);
        return;
    }
    const nextClaim = Object.assign({}, list[index], values);
    if (JSON.stringify(list[index]) === JSON.stringify(nextClaim)) return;
    list[index] = nextClaim;
    setClaims(client.id, list);
    refreshClaimPicker(client);
}

/* ---------- مسحوبات العميل ---------- */

function withdrawalsFor(id) {
    return entriesFor(state.withdrawals, id);
}

function setWithdrawals(id, list) {
    const next = Object.assign({}, state.withdrawals);
    if (Array.isArray(list) && list.length) next[id] = list;
    else delete next[id];
    state.withdrawals = next;
    save(KEYS.withdrawals, state.withdrawals);
}

function wdClient() {
    return state.clients.find((c) => c.id === state.wd.clientId) || null;
}

function chooseWdClient(id) {
    state.wd.clientId = id;
    state.wd.filter = '';
    state.wd.amount = '';
    state.wd.total = '';
    state.wd.setOpen = false;
    save(KEYS.wd, { last: id });
    renderWithdrawals();
}

function tierRowsHtml(tiers, hitValue) {
    return tiers
        .map((tier, index) => {
            const hit = hitValue !== null && tier.v === hitValue;
            return `<li${hit ? ' class="hc-target-hit"' : ''}><span class="hc-target-label">هدف ${index + 1}</span><bdi>${fmt(tier.v)}</bdi><bdi>${pctText(tier.p)}</bdi></li>`;
        })
        .join('');
}

function renderWithdrawals() {
    const main = document.getElementById('hc-main');
    if (!state.clients.length) {
        main.innerHTML = `
            <section class="hc-group">
                <h2 class="hc-group-title">مسحوبات العميل</h2>
                <p class="hc-hint">الشاشة دي بتحسب للعميل إجمالي مسحوباته، والشريحة اللي وصلها، ونسبة الديل، وحقّق الديل ولا لأ. لازم يكون فيه عميل مسجل الأول.</p>
                <button type="button" class="hc-btn hc-btn-primary" id="hc-wd-add-client">ضيف أول عميل</button>
                <label class="hc-btn hc-btn-ghost hc-file">
                    استيراد ملف العملاء
                    <input type="file" id="hc-wd-import" />
                </label>
            </section>`;
        document.getElementById('hc-wd-add-client').addEventListener('click', () => {
            state.editing = 'new';
            state.tab = 'clients';
            renderTab();
        });
        document.getElementById('hc-wd-import').addEventListener('change', async (event) => {
            const input = event.target;
            const file = input.files && input.files[0];
            if (!file) return;
            const result = await importClientsFile(file);
            input.value = '';
            if (result.error) {
                flash('err', `<div>مفيش استيراد</div><div class="hc-banner-sub">${esc(result.error)}</div>`);
                return;
            }
            renderWithdrawals();
            flash('ok', `<div>تم استيراد ${result.total} عميل من الملف</div><div class="hc-banner-sub">اختار العميل من القايمة.</div>`);
        });
        return;
    }

    const client = wdClient();

    if (!client) {
        const needle = state.wd.filter.trim().toLowerCase();
        const shown = state.clients.filter((c) => {
            if (!needle) return true;
            return c.name.toLowerCase().includes(needle) || String(c.code).includes(needle);
        });
        main.innerHTML = `
            <section class="hc-group">
                <h2 class="hc-group-title">مسحوبات العميل</h2>
                <p class="hc-hint">اختار العميل، وبعدها سجّل مسحوباته — الشاشة تحسب الشريحة اللي وصلها ونسبة الديل ومبلغه، وحقّق الديل ولا لأ.</p>
                ${field('دور على عميل', 'hc-wd-filter', state.wd.filter)}
                <p class="hc-count">${shown.length} من ${state.clients.length} عميل</p>
                <div class="hc-pick-list">
                    ${shown.map((c) => {
                        const total = totalFor(withdrawalsFor(c.id));
                        return `<button type="button" class="hc-pick" data-wd-pick="${esc(c.id)}">
                            <span class="hc-pick-name">${esc(c.name)}</span>
                            <span class="hc-pick-meta">${total > 0 ? `مسحوبات <bdi>${fmt(total)}</bdi>` : (c.code ? `كود ${esc(c.code)}` : 'من غير كود')}</span>
                        </button>`;
                    }).join('')}
                </div>
            </section>`;

        const filterInput = document.getElementById('hc-wd-filter');
        filterInput.addEventListener('input', (event) => {
            state.wd.filter = event.target.value;
            const pos = event.target.selectionStart;
            renderWithdrawals();
            const next = document.getElementById('hc-wd-filter');
            next.focus();
            next.setSelectionRange(pos, pos);
        });
        main.querySelectorAll('[data-wd-pick]').forEach((button) => {
            button.addEventListener('click', () => chooseWdClient(button.dataset.wdPick));
        });
        return;
    }

    const entries = withdrawalsFor(client.id);
    const result = dealFor(client, state.clients, state.withdrawals);
    const lastDate = lastDateFor(entries);
    const tierHit = result.tierValue;

    main.innerHTML = `
        <section class="hc-group">
            <div class="hc-form-head">
                <h2 class="hc-group-title">مسحوبات العميل</h2>
                <button type="button" class="hc-link" id="hc-wd-change">تغيير العميل</button>
            </div>
            <p class="hc-wd-name">${esc(client.name)}${client.code ? ` · كود ${esc(client.code)}` : ''}${client.merge.trim() ? ` · ضم ${esc(client.merge)}` : ''}</p>
            ${result.tiers.length
                ? `<ul class="hc-targets">${tierRowsHtml(result.tiers, tierHit)}</ul>`
                : '<p class="hc-note hc-note-warn">مفيش شرايح مسجلة للعميل ده، فالديل هيطلع صفر. اكتب الشرايح من تبويب العملاء.</p>'}
            <button type="button" class="hc-link" id="hc-wd-edit">عدّل الشرايح من تبويب العملاء</button>
        </section>

        <section class="hc-group">
            <h2 class="hc-group-title">تسجيل المسحوبات</h2>
            <div class="hc-wd-total">
                <span class="hc-wd-total-label">إجمالي المسحوبات</span>
                <span class="hc-wd-total-value"><bdi>${fmt(result.own)}</bdi></span>
            </div>
            <p class="hc-hint">${entries.length
                ? `آخر تحديث ${formatDate(lastDate)} · ${entries.length === 1 ? 'تسجيل واحد' : `${entries.length} تسجيل`}`
                : 'مفيش مسحوبات مسجلة للعميل ده لسه.'}</p>
            <div class="hc-pair">
                ${field('المسحوب الجديد', 'hc-wd-amount', state.wd.amount, { inputmode: 'decimal', ltr: true })}
                <label class="hc-field" for="hc-wd-date">
                    <span class="hc-label">تاريخ المسحوب</span>
                    <input id="hc-wd-date" type="date" class="hc-input hc-ltr" value="${esc(state.wd.date)}" />
                </label>
            </div>
            <button type="button" class="hc-btn hc-btn-primary" id="hc-wd-add">ضيف المسحوب</button>
            <button type="button" class="hc-btn hc-btn-ghost" id="hc-wd-set-toggle">اكتب الإجمالي بإيدك</button>
            <div id="hc-wd-set-box"></div>
            <ul class="hc-payments">
                ${entries.slice().reverse().map((entry) => {
                    const amount = parseNum(entry.amount) || 0;
                    return `<li>
                        <span>${esc(formatDate(entry.date))}</span>
                        <bdi${amount < 0 ? ' class="hc-wd-minus"' : ''}>${fmt(amount)}</bdi>
                        ${entry.note ? `<span class="hc-wd-note">${esc(entry.note)}</span>` : ''}
                        <button type="button" class="hc-link" data-del-wd="${esc(entry.id)}">امسح</button>
                    </li>`;
                }).join('')}
            </ul>
        </section>

        <section class="hc-group">
            <h2 class="hc-group-title">النتيجة</h2>
            <dl class="hc-result">
                <div class="hc-row"><dt>مسحوبات العميل النهائية</dt><dd><bdi>${fmt(result.own)}</bdi></dd></div>
                <div class="hc-row"><dt>الشريحة المحققة</dt><dd>${result.rate === null
                    ? 'أقل من أول شريحة'
                    : `<bdi>${fmt(result.tierValue)}</bdi> بنسبة <bdi>${pctText(result.rate)}</bdi>`}</dd></div>
                <div class="hc-row"><dt>نسبة الديل</dt><dd>${result.rate === null ? 'صفر' : pctText(result.rate)}</dd></div>
                <div class="hc-row hc-row-total"><dt>مبلغ الديل</dt><dd><bdi>${fmt(result.deal)}</bdi></dd></div>
            </dl>
            <p class="hc-wd-status ${result.achieved ? 'hc-wd-ok' : 'hc-wd-no'}">
                <span class="hc-wd-status-main">${result.achieved ? 'الديل محقق' : 'الديل مش محقق لسه'}</span>
                <span class="hc-wd-status-sub">${result.achieved
                    ? `نسبة ${pctText(result.rate)} على مسحوبات ${fmt(result.own)}`
                    : result.tiers.length
                        ? `أول شريحة عند ${fmt(result.tiers[0].v)} بنسبة ${pctText(result.tiers[0].p)}`
                        : 'مفيش شرايح مسجلة'}</span>
            </p>
            ${result.tiers.length === 0
                ? ''
                : result.nextValue !== null
                    ? `<p class="hc-hint">باقي <bdi>${fmt(result.remaining)}</bdi> للشريحة الجاية (<bdi>${pctText(result.nextPct)}</bdi> عند <bdi>${fmt(result.nextValue)}</bdi>)</p>`
                    : result.atTop
                        ? '<p class="hc-hint">وصل لآخر شريحة، مفيش شريحة أعلى منها.</p>'
                        : ''}
            <p class="hc-hint">مبلغ الديل = نسبة الشريحة × مسحوبات العميل.</p>
            ${result.others > 0
                ? `<p class="hc-hint">فيه حسابات ضم بتتحسب معاه في الشريحة: مجموع مسحوباتهم <bdi>${fmt(result.others)}</bdi>، والمجموع اللي الشريحة بتتحسب عليه <bdi>${fmt(result.groupTotal)}</bdi>.</p>`
                : ''}
        </section>`;

    document.getElementById('hc-wd-change').addEventListener('click', () => {
        state.wd.clientId = null;
        state.wd.filter = '';
        renderWithdrawals();
    });
    document.getElementById('hc-wd-edit').addEventListener('click', () => {
        state.editing = client.id;
        state.tab = 'clients';
        renderTab();
    });

    document.getElementById('hc-wd-amount').addEventListener('input', (event) => {
        state.wd.amount = event.target.value;
    });
    document.getElementById('hc-wd-date').addEventListener('change', (event) => {
        state.wd.date = event.target.value;
    });

    document.getElementById('hc-wd-add').addEventListener('click', () => {
        const amount = parseNum(state.wd.amount);
        if (amount === null || amount <= 0) {
            flash('err', '<div>اكتب مبلغ المسحوب الأول</div><div class="hc-banner-sub">المبلغ لازم يكون رقم أكبر من صفر.</div>');
            return;
        }
        const date = state.wd.date || todayISO();
        const list = withdrawalsFor(client.id).slice();
        list.push({ id: `wd-${Date.now()}`, date, amount: String(amount) });
        setWithdrawals(client.id, list);
        state.wd.amount = '';
        renderWithdrawals();
        flash('ok', `<div>اتسجل مسحوب <bdi>${fmt(amount)}</bdi> بتاريخ ${formatDate(date)}</div><div class="hc-banner-sub">إجمالي مسحوبات ${esc(client.name)} بقى <bdi>${fmt(totalFor(withdrawalsFor(client.id)))}</bdi></div>`);
    });

    document.getElementById('hc-wd-set-toggle').addEventListener('click', () => {
        state.wd.setOpen = !state.wd.setOpen;
        state.wd.total = state.wd.setOpen ? String(totalFor(withdrawalsFor(client.id))) : '';
        renderWithdrawals();
        const box = document.getElementById('hc-wd-total-input');
        if (box) {
            box.focus();
            box.select();
        }
    });

    if (state.wd.setOpen) {
        document.getElementById('hc-wd-set-box').innerHTML = `
            ${field('الإجمالي اللي انت عارفه', 'hc-wd-total-input', state.wd.total, { inputmode: 'decimal', ltr: true })}
            <button type="button" class="hc-btn hc-btn-primary" id="hc-wd-total-save">احفظ الإجمالي</button>
            <p class="hc-hint">لو الرقم مختلف عن المسجل، التطبيق بيسجل سطر «تعديل» بالفرق، والإجمالي يبقى زي ما كتبته.</p>`;
        document.getElementById('hc-wd-total-input').addEventListener('input', (event) => {
            state.wd.total = event.target.value;
        });
        document.getElementById('hc-wd-total-save').addEventListener('click', () => {
            const target = parseNum(state.wd.total);
            if (target === null || target < 0) {
                flash('err', '<div>الإجمالي مش رقم صحيح</div>');
                return;
            }
            const current = totalFor(withdrawalsFor(client.id));
            const diff = target - current;
            if (Math.abs(diff) < 0.0001) {
                state.wd.setOpen = false;
                state.wd.total = '';
                renderWithdrawals();
                return;
            }
            const list = withdrawalsFor(client.id).slice();
            list.push({ id: `wd-${Date.now()}`, date: todayISO(), amount: String(diff), note: 'تعديل' });
            setWithdrawals(client.id, list);
            state.wd.setOpen = false;
            state.wd.total = '';
            renderWithdrawals();
            flash('ok', `<div>الإجمالي بقى <bdi>${fmt(target)}</bdi></div><div class="hc-banner-sub">اتسجل سطر تعديل بالفرق <bdi>${fmt(diff)}</bdi>.</div>`);
        });
    }

    main.querySelectorAll('[data-del-wd]').forEach((button) => {
        button.addEventListener('click', () => {
            const list = withdrawalsFor(client.id).slice();
            const found = list.find((entry) => entry.id === button.dataset.delWd);
            setWithdrawals(client.id, list.filter((entry) => entry.id !== button.dataset.delWd));
            renderWithdrawals();
            flash('ok', `<div>اتشال تسجيل مسحوب <bdi>${fmt(found ? parseNum(found.amount) || 0 : 0)}</bdi></div><div class="hc-banner-sub">إجمالي مسحوبات ${esc(client.name)} بقى <bdi>${fmt(totalFor(withdrawalsFor(client.id)))}</bdi></div>`);
        });
    });
}

/* ---------- العملاء ---------- */

function methodLabel(key) {
    const found = METHODS.find((m) => m.key === key);
    return found ? found.label : null;
}

function savedClaimsHtml() {
    const rows = [];
    state.clients.forEach((client) => {
        claimsFor(client.id).forEach((claim) => rows.push({ client, claim }));
    });
    rows.sort((a, b) => String(b.claim.date || '').localeCompare(String(a.claim.date || '')));
    if (!rows.length) {
        return `<section class="hv-card">
            <h2 class="hv-card-title">المطالبات المحفوظة</h2>
            <p class="hv-hint">لسه مفيش مطالبات محفوظة. ارفع ملف مطالبات فوق، أو ابدأ مطالبة جديدة من تبويب الحساب.</p>
        </section>`;
    }
    const shown = rows.slice(0, 12);
    return `<section class="hv-card">
        <div class="hv-card-head">
            <h2 class="hv-card-title">المطالبات المحفوظة</h2>
            <span class="hc-count">${rows.length} مطالبة</span>
        </div>
        <ul class="hv-payments">
            ${shown.map(({ client, claim }) => {
                const due = claim.due === null || claim.due === undefined ? null : parseNum(claim.due);
                const paid = (Array.isArray(claim.payments) ? claim.payments : []).reduce((sum, p) => sum + (parseNum(p.amount) || 0), 0);
                const open = due === null ? null : Math.max(due - paid, 0);
                return `<li>
                    <span>
                        <span class="hv-client-name">${esc(client.name)}</span><br>
                        <span class="hc-pdf-state">${esc(cycleLabel(claim.cycle))} · ${esc(formatDate(claim.date))}</span>
                    </span>
                    <span class="hv-chip">${open === null ? '—' : fmt(open)}</span>
                    <button type="button" class="hv-link" data-open-claim="${esc(client.id)}::${esc(claim.id)}">افتح</button>
                </li>`;
            }).join('')}
        </ul>
        ${rows.length > shown.length ? `<p class="hv-hint">باقي ${rows.length - shown.length} مطالبة أقدم مش ظاهرة هنا.</p>` : ''}
    </section>`;
}

function clientRowHtml(client) {
    const stats = claimStats(claimsFor(client.id));
    let stateText = '';
    if (stats.count) {
        stateText = stats.open <= 0 ? 'مسدد بالكامل' : `${claimsLabel(stats.count)} · متبقي ${fmt(stats.open)}`;
    }
    return `<div class="hv-client">
        <div class="hv-client-top">
            <button type="button" class="hv-client-row" data-edit="${esc(client.id)}">
                <span class="hv-chip">${client.code ? esc(client.code) : 'بدون كود'}</span>
                <span class="hv-client-name">${esc(client.name)}</span>
            </button>
            <div class="hv-client-actions">
                <button type="button" class="hv-icon-action" data-edit="${esc(client.id)}" aria-label="تعديل ${esc(client.name)}">✏️</button>
                <button type="button" class="hv-icon-action" data-del="${esc(client.id)}" aria-label="حذف ${esc(client.name)}">🗑️</button>
            </div>
        </div>
        <div class="hv-chips">${phoneChipHtml(client, false)}</div>
        <div class="hv-chips">${tiersChipsHtml(client)}</div>
        ${stateText ? `<p class="hc-client-state${stats.open <= 0 ? ' hc-client-state-done' : ''}">${esc(stateText)}</p>` : ''}
    </div>`;
}

function pdfSectionHtml() {
    return `<section class="hv-card">
        <div class="hv-card-head">
            <h2 class="hv-card-title">رفع المطالبات (PDF)</h2>
        </div>
        <label class="hv-btn hv-btn-primary hc-file">
            📄 رفع المطالبات (PDF)
            <input type="file" id="hc-pdf-input" accept="application/pdf,.pdf" multiple />
        </label>
        <p class="hv-hint">كل صفحة مطالبة. الأرقام بتتقرا أوتوماتيك، بس لازم تراجعها على الورقة المطبوعة قبل ما تعتمد عليها.</p>
        <div class="hv-actionrow">
            <button type="button" class="hv-pill-btn" id="hc-pdf-csv">تحويل PDF نصي لـ CSV</button>
            <button type="button" class="hv-pill-btn" id="hc-pdf-csv-download"${state.pdf.csv ? '' : ' hidden'}>نزّل ملف CSV</button>
            <label class="hv-pill-btn hc-file">
                استيراد مطالبات من ملف
                <input type="file" id="hc-claims-input" accept=".json,.csv,.txt,application/json,text/csv" />
            </label>
            <button type="button" class="hv-pill-btn" id="hc-claims-sample">نموذج ملف الاستيراد</button>
        </div>
        <p class="hv-hint" id="hc-pdf-csv-status">التحويل بياخد الكود والتاريخ اللي اتقروا بوضوح، والمبالغ بتفضل فاضية لحد ما تراجعها.</p>
        <p class="hv-hint">ملف الاستيراد: JSON أو CSV، صف لكل مطالبة — كود العميل أو اسمه، صافي المطالبة، سعر الأساسي (المحلي)، طريقة السداد، مبلغ الطريقة، والتاريخ. ده للصفحات اللي مش بتتقرأ كنص (سكانر مثلاً).</p>
        <div id="hc-pdf-status">
            ${(state.pdf.notes || []).map((note) => `<p class="hc-pdf-note ${note.kind === 'ok' ? 'hc-pdf-note-ok' : 'hc-pdf-note-err'}">${note.text}</p>`).join('')}
        </div>
        <div id="hc-pdf-summary"></div>
        ${state.pdf.items.length ? '<button type="button" class="hv-btn hv-btn-ghost" id="hc-pdf-clear">امسح القايمة</button>' : ''}
        <p class="hc-notice hc-notice-compact">القراءة بتحصل على الجهاز ده. الملف مش بيتبعت لأي مكان.</p>
    </section>
    <div id="hc-pdf-cards"></div>`;
}

function bindPdf() {
    const input = document.getElementById('hc-pdf-input');
    if (input) input.addEventListener('change', handlePdfFiles);
    const csv = document.getElementById('hc-pdf-csv');
    if (csv) csv.addEventListener('click', runCsvConversion);
    const csvDownload = document.getElementById('hc-pdf-csv-download');
    if (csvDownload) csvDownload.addEventListener('click', downloadCsv);
    const claimsInput = document.getElementById('hc-claims-input');
    if (claimsInput) claimsInput.addEventListener('change', handleClaimsFile);
    const sample = document.getElementById('hc-claims-sample');
    if (sample) sample.addEventListener('click', downloadClaimsSample);
    const clear = document.getElementById('hc-pdf-clear');
    if (clear) {
        clear.addEventListener('click', () => {
            state.pdf = { items: [], notes: [] };
            renderClients();
        });
    }
}

function renderClients() {
    const main = document.getElementById('hc-main');
    const needle = state.filter.trim().toLowerCase();
    const shown = state.clients.filter((c) => {
        if (!needle) return true;
        return c.name.toLowerCase().includes(needle) || String(c.code).includes(needle);
    });

    main.innerHTML = `
        ${pdfSectionHtml()}
        ${savedClaimsHtml()}
        <section class="hv-card">
            <div class="hv-card-head">
                <h2 class="hv-card-title">العملاء</h2>
                <button type="button" class="hv-pill-btn" id="hc-add-client">+ عميل</button>
            </div>
            <input id="hc-filter" class="hc-input" type="search" placeholder="ابحث بالكود أو الاسم" value="${esc(state.filter)}" autocomplete="off" />
            <p class="hv-hint">كود الضم: اكتب نفس الرقم في كل حسابات العميل الواحد، والأهداف بتتحسب على مجموع صافيها.</p>
            ${state.clients.length === 0 ? '<p class="hc-note">مفيش عملاء على الجهاز. اضغط «+ عميل» واكتب بياناته وشرايحه، أو استورد ملف العملاء من الإعدادات.</p>' : ''}
            <p class="hc-count">${shown.length} من ${state.clients.length} عميل</p>
            <div class="hc-list">
                ${shown.map((c) => clientRowHtml(c)).join('')}
            </div>
        </section>`;

    bindPdf();
    renderPdfCards();

    const filterInput = document.getElementById('hc-filter');
    if (filterInput) {
        filterInput.addEventListener('input', (event) => {
            state.filter = event.target.value;
            const pos = event.target.selectionStart;
            renderClients();
            const next = document.getElementById('hc-filter');
            next.focus();
            next.setSelectionRange(pos, pos);
        });
    }

    main.querySelectorAll('[data-edit]').forEach((button) => {
        button.addEventListener('click', () => {
            state.editing = button.dataset.edit;
            renderClientForm();
        });
    });

    main.querySelectorAll('[data-del]').forEach((button) => {
        button.addEventListener('click', () => {
            const client = state.clients.find((c) => c.id === button.dataset.del);
            if (!client) return;
            const list = claimsFor(client.id);
            const answer = window.confirm(
                `هتحذف العميل «${client.name}»${client.code ? ` (كود ${client.code})` : ''}${list.length ? ` ومعاه ${list.length} مطالبة مسجلة` : ''} من على الجهاز. مفيش رجوع في الحذف. متأكد؟`
            );
            if (answer) deleteClient(client.id);
        });
    });

    main.querySelectorAll('[data-open-claim]').forEach((button) => {
        button.addEventListener('click', () => {
            const parts = String(button.dataset.openClaim || '').split('::');
            const client = state.clients.find((c) => c.id === parts[0]);
            const claim = client ? claimById(client.id, parts[1]) : null;
            if (!client || !claim) return;
            const savedAmounts = claim.amounts && typeof claim.amounts === 'object' ? claim.amounts : {};
            const pickedMethod = claim.method || client.methodKey || 'cash-before';
            state.calc = Object.assign(
                { clientId: client.id, claimId: claim.id, amount: '', newClaim: false, freshNew: false, search: '' },
                {
                    method: pickedMethod,
                    date: claim.date || todayISO(),
                    methodAmount: String(savedAmounts[pickedMethod] || '').trim() || claim.methodAmount || '',
                    local: claim.local || '',
                    claim: claim.claim || '',
                    amounts: savedAmounts,
                }
            );
            state.editing = null;
            state.tab = 'calc';
            renderTab();
            try {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            } catch (error) {
                window.scrollTo(0, 0);
            }
        });
    });

    document.getElementById('hc-add-client').addEventListener('click', () => {
        state.editing = 'new';
        renderClientForm();
    });
}

function renderClientForm() {
    const main = document.getElementById('hc-main');
    const isNew = state.editing === 'new';
    const client = isNew ? null : state.clients.find((c) => c.id === state.editing);
    if (!isNew && !client) {
        state.editing = null;
        return renderClients();
    }
    const draft = client
        ? { name: client.name, code: client.code, merge: client.merge, methodKey: client.methodKey, t: client.t.map((x) => ({ v: x.v, p: x.p })) }
        : { name: '', code: '', merge: '', methodKey: null, t: [{ v: '', p: '' }, { v: '', p: '' }, { v: '', p: '' }] };

    main.innerHTML = `
        <section class="hc-group">
            <div class="hc-form-head">
                <h2 class="hc-group-title">${isNew ? 'عميل جديد' : 'تعديل العميل'}</h2>
                <button type="button" class="hc-link" id="hc-form-back">رجوع</button>
            </div>
            <div id="hc-form-error"></div>
            <label class="hc-field" for="f-name">
                <span class="hc-label">الاسم</span>
                <input id="f-name" class="hc-input" value="${esc(draft.name)}" autocomplete="off" />
            </label>
            <div class="hc-pair">
                <label class="hc-field" for="f-code">
                    <span class="hc-label">الكود</span>
                    <input id="f-code" class="hc-input hc-ltr" dir="ltr" inputmode="numeric" value="${esc(draft.code)}" autocomplete="off" />
                </label>
                <label class="hc-field" for="f-merge">
                    <span class="hc-label">كود الضم</span>
                    <input id="f-merge" class="hc-input hc-ltr" dir="ltr" value="${esc(draft.merge)}" autocomplete="off" />
                </label>
            </div>
            <label class="hc-field" for="f-method">
                <span class="hc-label">طريقة السداد في مطالبته</span>
                <select id="f-method" class="hc-input hc-select">
                    <option value="">من غير تحديد</option>
                    ${METHODS.map((m) => `<option value="${m.key}"${draft.methodKey === m.key ? ' selected' : ''}>${m.label}</option>`).join('')}
                </select>
            </label>
            <p class="hc-label hc-label-spaced">شرايح الديل</p>
            <p class="hc-hint">اكتب مبلغ الشريحة ونسبتها. سيب أي شريحة فاضية لو مش موجودة، وتقدر ترجع تكمّلها بعدين.</p>
            ${[0, 1, 2].map((index) => `<div class="hc-tier">
                <div class="hc-pair">
                    <label class="hc-field" for="f-v${index}">
                        <span class="hc-label">هدف ${index + 1} (المبلغ)</span>
                        <input id="f-v${index}" class="hc-input hc-ltr" dir="ltr" inputmode="decimal" value="${esc(draft.t[index].v)}" autocomplete="off" />
                    </label>
                    <label class="hc-field" for="f-p${index}">
                        <span class="hc-label">نسبة ${index + 1} %</span>
                        <input id="f-p${index}" class="hc-input hc-ltr" dir="ltr" inputmode="decimal" value="${esc(draft.t[index].p)}" autocomplete="off" />
                    </label>
                </div>
                <button type="button" class="hc-link" data-clear-tier="${index}">امسح الشريحة</button>
            </div>`).join('')}
            <button type="button" class="hc-btn hc-btn-primary" id="hc-form-save">${isNew ? 'ضيف العميل' : 'احفظ التعديل'}</button>
            ${isNew ? '' : claimsSectionHtml(client)}
            ${isNew ? '' : `<div class="hc-danger">
                <p class="hc-label hc-label-spaced">حذف العميل</p>
                <p class="hc-hint">بيشيل العميل من على الجهاز هو ومطالباته المسجلة. باقي العملاء وأرقامهم مش بيتأثروا.</p>
                <button type="button" class="hc-btn hc-btn-danger" id="hc-form-delete">حذف العميل</button>
                <div id="hc-delete-confirm"></div>
            </div>`}
        </section>`;

    main.querySelectorAll('[data-clear-tier]').forEach((button) => {
        button.addEventListener('click', () => {
            const index = button.dataset.clearTier;
            document.getElementById(`f-v${index}`).value = '';
            document.getElementById(`f-p${index}`).value = '';
        });
    });

    document.getElementById('hc-form-back').addEventListener('click', () => {
        state.editing = null;
        renderTab();
    });

    document.getElementById('hc-form-save').addEventListener('click', () => {
        const name = document.getElementById('f-name').value.trim();
        const error = document.getElementById('hc-form-error');
        if (!name) {
            error.innerHTML = '<p class="hc-note hc-note-warn">اكتب اسم العميل الأول.</p>';
            return;
        }
        const code = document.getElementById('f-code').value.trim();
        const merge = document.getElementById('f-merge').value.trim();
        const methodKey = document.getElementById('f-method').value || null;
        const tiers = [0, 1, 2].map((index) => ({
            v: document.getElementById(`f-v${index}`).value.trim(),
            p: document.getElementById(`f-p${index}`).value.trim(),
        }));
        for (let index = 0; index < 3; index += 1) {
            if (tiers[index].v && parseNum(tiers[index].v) === null) {
                error.innerHTML = `<p class="hc-note hc-note-warn">مبلغ هدف ${index + 1} مش رقم صحيح.</p>`;
                return;
            }
            if (tiers[index].p && parseNum(tiers[index].p) === null) {
                error.innerHTML = `<p class="hc-note hc-note-warn">نسبة هدف ${index + 1} مش رقم صحيح.</p>`;
                return;
            }
        }

        if (isNew) {
            const id = code || `c-${Date.now()}`;
            if (state.clients.some((c) => c.id === id)) {
                error.innerHTML = `<p class="hc-note hc-note-warn">في عميل مسجل بالكود ${esc(id)} بالفعل. افتحه من القائمة وعدّله بدل ما تضيف واحد جديد.</p>`;
                return;
            }
            const wasEmpty = state.clients.length === 0;
            const created = { id, name, code, merge, cycle: state.cycle, methodText: methodLabel(methodKey), methodKey, t: tiers };
            state.clients.push(created);
            save(KEYS.clients, state.clients);
            updateFact();
            state.editing = null;
            state.calc = Object.assign(
                { clientId: created.id, method: created.methodKey || 'cash-before', date: todayISO(), methodAmount: '', local: '', claim: '', amount: '', amounts: {} },
                {}
            );
            state.tab = wasEmpty ? 'calc' : 'clients';
            renderTab();
            return;
        }

        Object.assign(client, { name, code, merge, methodText: methodLabel(methodKey), methodKey, t: tiers });
        save(KEYS.clients, state.clients);
        state.editing = null;
        if (state.calc.clientId === client.id && client.methodKey) state.calc.method = client.methodKey;
        renderTab();
    });

    main.querySelectorAll('[data-open-claim]').forEach((button) => {
        button.addEventListener('click', () => {
            const claim = claimById(client.id, button.dataset.openClaim);
            if (!claim) return;
            state.calc = Object.assign(
                { clientId: client.id, claimId: claim.id, amount: '' },
                {
                    method: claim.method || client.methodKey || 'cash-before',
                    date: claim.date || todayISO(),
                    methodAmount: claim.methodAmount || '',
                    local: claim.local || '',
                    claim: claim.claim || '',
                }
            );
            state.editing = null;
            state.tab = 'calc';
            renderTab();
        });
    });

    const deleteButton = document.getElementById('hc-form-delete');
    if (deleteButton) {
        deleteButton.addEventListener('click', () => {
            const box = document.getElementById('hc-delete-confirm');
            if (!box) return;
            if (box.dataset.open === '1') {
                box.innerHTML = '';
                box.dataset.open = '0';
                return;
            }
            const list = claimsFor(client.id);
            const paymentsCount = list.reduce((sum, claim) => sum + (Array.isArray(claim.payments) ? claim.payments.length : 0), 0);
            const parts = [];
            if (list.length) parts.push(list.length === 1 ? 'المطالبة المسجلة' : `${list.length} مطالبة مسجلة`);
            if (paymentsCount) parts.push(`${paymentsCount} دفعة مسجلة`);
            const what = parts.length ? `هو و${parts.join(' و')}` : 'من على الجهاز (ومفيش مطالبات مسجلة عليه)';
            box.dataset.open = '1';
            box.innerHTML = `<div class="hc-confirm">
                <p class="hc-confirm-title">تأكيد الحذف</p>
                <p class="hc-confirm-text">هتحذف العميل «${esc(client.name)}»${client.code ? ` (كود ${esc(client.code)})` : ''} ${what}. الحذف مفيش رجوع فيه، وباقي العملاء وشرايحهم وأرقامهم مش هتتأثر.</p>
                <button type="button" class="hc-btn hc-btn-danger" id="hc-delete-yes">أيوه، امسح العميل</button>
                <button type="button" class="hc-btn hc-btn-ghost" id="hc-delete-no">لأ، رجوع</button>
            </div>`;
            document.getElementById('hc-delete-no').addEventListener('click', () => {
                box.innerHTML = '';
                box.dataset.open = '0';
                document.getElementById('hc-form-delete').focus();
            });
            document.getElementById('hc-delete-yes').addEventListener('click', () => deleteClient(client.id));
            box.scrollIntoView({ block: 'center' });
        });
    }
}

function deleteClient(id) {
    const client = state.clients.find((c) => c.id === id);
    if (!client) return;
    const name = client.name;
    state.clients = state.clients.filter((c) => c.id !== id);
    save(KEYS.clients, state.clients);
    const nextClaims = Object.assign({}, state.claims);
    delete nextClaims[id];
    state.claims = nextClaims;
    save(KEYS.claims, state.claims);
    const nextWd = Object.assign({}, state.withdrawals);
    delete nextWd[id];
    state.withdrawals = nextWd;
    save(KEYS.withdrawals, state.withdrawals);
    if (state.wd.clientId === id) state.wd.clientId = null;
    if (state.calc.clientId === id || !state.clients.some((c) => c.id === state.calc.clientId)) {
        const next = state.clients[0] || null;
        state.calc.clientId = next ? next.id : null;
        state.calc.method = next && next.methodKey ? next.methodKey : state.calc.method;
        state.calc.claimId = null;
        state.calc.methodAmount = '';
        state.calc.local = '';
        state.calc.claim = '';
        state.calc.amount = '';
    }
    state.editing = null;
    state.tab = 'clients';
    updateFact();
    renderTab();
    flash('ok', `<div>تم حذف العميل «${esc(name)}»</div><div class="hc-banner-sub">اتشال من على الجهاز هو ومطالباته. باقي العملاء زي ما هم، والعدد الحالي ${state.clients.length} عميل.</div>`);
}

function claimsSectionHtml(client) {
    const list = claimsFor(client.id);
    const stats = claimStats(list);
    if (!list.length) {
        return `<div class="hc-claims">
            <p class="hc-label hc-label-spaced">مطالبات العميل</p>
            <p class="hc-hint">مفيش مطالبات مسجلة للعميل ده لسه. سجّلها من تبويب الحساب.</p>
        </div>`;
    }
    return `<div class="hc-claims">
        <p class="hc-label hc-label-spaced">مطالبات العميل (${stats.count})</p>
        <p class="hc-hint">الإجمالي <bdi>${fmt(stats.total)}</bdi> · المسدد <bdi>${fmt(stats.paid)}</bdi> · المفتوح <bdi>${fmt(stats.open)}</bdi></p>
        <ul class="hc-claims-list">
            ${list.map((claim) => {
                const paid = (Array.isArray(claim.payments) ? claim.payments : []).reduce((sum, p) => sum + (parseNum(p.amount) || 0), 0);
                const due = claim.due === null || claim.due === undefined ? null : claim.due;
                return `<li>
                    <div class="hc-claim-line">
                        <span class="hc-claim-month">${esc(cycleLabel(claim.cycle))}</span>
                        <span class="hc-claim-date">${esc(formatDate(claim.date))}</span>
                    </div>
                    <div class="hc-claim-nums">
                        <span>المطلوب سداده <bdi>${due === null ? '—' : fmt(due)}</bdi></span>
                        <span>المدفوع <bdi>${fmt(paid)}</bdi></span>
                    </div>
                    <button type="button" class="hc-link" data-open-claim="${esc(claim.id)}">افتح في الحاسبة</button>
                </li>`;
            }).join('')}
        </ul>
    </div>`;
}

/* ---------- استيراد العملاء ---------- */

function cleanTiers(raw) {
    const tiers = Array.isArray(raw) ? raw.slice(0, 3) : [];
    while (tiers.length < 3) tiers.push({ v: '', p: '' });
    return tiers.map((t) => ({
        v: t && t.v !== undefined && t.v !== null ? String(t.v) : '',
        p: t && t.p !== undefined && t.p !== null ? String(t.p) : '',
    }));
}

function readFileText(file) {
    if (file && typeof file.text === 'function') {
        try {
            return Promise.resolve(file.text()).catch(() => readWithReader(file));
        } catch (error) {
            /* نكمل بالقراءة القديمة */
        }
    }
    return readWithReader(file);
}

function readWithReader(file) {
    return new Promise((resolve, reject) => {
        try {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => reject(reader.error || new Error('read'));
            reader.readAsText(file, 'utf-8');
        } catch (error) {
            reject(error);
        }
    });
}

async function importClientsFile(file) {
    let text;
    try {
        text = await readFileText(file);
    } catch (error) {
        return { error: 'مش قادر أقرا الملف اللي اخترته. جرّب تختاره من تطبيق «الملفات» على الموبايل، أو ابعت الملف لنفسك على واتساب وافتحه من هناك.' };
    }
    text = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!text) {
        return { error: 'الملف فاضي. اتأكد إنك بتبعت ملف العملاء نفسه (hc-clients.json) مش ملف تاني.' };
    }
    let doc;
    try {
        doc = JSON.parse(text);
    } catch (error) {
        const looksHtml = /^\s*</.test(text);
        const hint = looksHtml
            ? ' الملف اللي وصل شكله صفحة ويب محفوظة، يعني التحميل نزّل صفحة بدل الملف.'
            : '';
        return { error: `الملف اللي اخترته مش JSON صالح.${hint} اتأكد إنه ملف hc-clients.json اللي جالك على واتساب (بينتهي بـ .json وحجمه حوالي 15 كيلو)، مش صورة ولا ملف .zip ولا نسخة اتغير اسمها لـ .txt.` };
    }
    const list = Array.isArray(doc) ? doc : doc && Array.isArray(doc.clients) ? doc.clients : null;
    if (!list) return { error: 'الملف مش ملف عملاء للحاسبة.' };

    let added = 0;
    let updated = 0;
    let skipped = 0;
    for (const raw of list) {
        if (!raw || typeof raw !== 'object') {
            skipped += 1;
            continue;
        }
        const id = String(raw.id || raw.code || '').trim();
        const name = String(raw.name || '').trim();
        if (!id || !name) {
            skipped += 1;
            continue;
        }
        const phone = String(raw.phone || raw.mobile || raw['موبايل'] || raw['رقم'] || '').trim();
        const clean = {
            id,
            name,
            code: String(raw.code || '').trim(),
            merge: String(raw.merge || '').trim(),
            cycle: state.cycle,
            methodText: raw.methodText ? String(raw.methodText) : null,
            methodKey: raw.methodKey ? String(raw.methodKey) : null,
            t: cleanTiers(raw.t),
        };
        if (phone) clean.phone = phone;
        const existing = state.clients.find((c) => c.id === clean.id);
        if (existing) {
            Object.assign(existing, clean);
            updated += 1;
        } else {
            state.clients.push(clean);
            added += 1;
        }
    }
    save(KEYS.clients, state.clients);
    updateFact();
    if (!state.calc.clientId && state.clients[0]) {
        state.calc.clientId = state.clients[0].id;
        state.calc = Object.assign(state.calc, entryFor(state.clients[0]));
    }
    return { added, updated, skipped, total: state.clients.length };
}

/* ---------- أرقام موبايل العملاء ---------- */

function parseContacts(text) {
    const clean = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!clean) return { error: 'الملف فاضي.' };
    const pick = (row) => ({
        name: String(row.name || row['الاسم'] || row.client || row['العميل'] || '').trim(),
        code: String(row.code || row['الكود'] || row['كود'] || '').trim(),
        phone: String(row.phone || row.mobile || row.tel || row['موبايل'] || row['الموبايل'] || row['رقم'] || row['التليفون'] || '').trim(),
    });

    if (/^[[{]/.test(clean)) {
        let doc;
        try {
            doc = JSON.parse(clean);
        } catch (error) {
            return { error: 'الملف JSON مش مظبوط. اتأكد إنه ملف أرقام العملاء نفسه.' };
        }
        const list = Array.isArray(doc) ? doc : doc && (doc.contacts || doc.clients || doc.phones);
        if (!Array.isArray(list)) return { error: 'الملف مش ملف أرقام عملاء.' };
        return { rows: list.map(pick).filter((row) => row.phone) };
    }

    const rows = [];
    clean.split(/\r?\n/).forEach((line) => {
        if (!line.trim()) return;
        const cells = line.split(/[,;\t]/).map((cell) => cell.trim()).filter(Boolean);
        if (!cells.length) return;
        let phone = '';
        let code = '';
        const rest = [];
        cells.forEach((cell) => {
            const digits = cell.replace(/[^\d]/g, '');
            if (!phone && digits.length >= 8) {
                phone = cell;
                return;
            }
            if (!code && digits.length >= 1 && digits.length <= 6 && digits === cell.replace(/\s/g, '')) {
                code = digits;
                return;
            }
            rest.push(cell);
        });
        if (phone) rows.push({ name: rest.join(' ').trim(), code, phone });
    });
    return { rows };
}

async function importPhonesFile(file) {
    let text;
    try {
        text = await readFileText(file);
    } catch (error) {
        return { error: 'مش قادر أقرا الملف اللي اخترته.' };
    }
    const parsed = parseContacts(text);
    if (parsed.error) return parsed;
    if (!parsed.rows.length) return { error: 'مفيش أرقام في الملف. لازم يكون فيه رقم موبايل لكل عميل.' };

    const next = state.contacts.slice();
    let added = 0;
    let updated = 0;
    parsed.rows.forEach((row) => {
        const phone = normPhone(row.phone);
        if (!phone) return;
        const entry = { name: row.name, code: row.code, phone };
        const index = next.findIndex((current) => (entry.code && String(current.code || '') === entry.code) || (normName(current.name) && normName(current.name) === normName(entry.name)));
        if (index >= 0) {
            next[index] = Object.assign({}, next[index], entry);
            updated += 1;
        } else {
            next.push(entry);
            added += 1;
        }
    });
    state.contacts = next;
    save(KEYS.msgContacts, state.contacts);
    return { total: added + updated, added, updated };
}

/* ---------- رفع المطالبات (PDF) ---------- */

let toastTimer = null;

function toast(text, kind) {
    let box = document.getElementById('hc-toast');
    if (!box) {
        box = document.createElement('div');
        box.id = 'hc-toast';
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');
        document.body.appendChild(box);
    }
    box.textContent = text;
    box.className = `hc-toast hc-toast-show${kind === 'error' ? ' hc-toast-err' : ''}`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        box.className = 'hc-toast';
    }, kind === 'error' ? 3400 : 2000);
}

function updatePdfSummary() {
    const slot = document.getElementById('hc-pdf-summary');
    if (!slot) return;
    const total = state.pdf.items.length;
    if (!total) {
        slot.innerHTML = '';
        return;
    }
    const saved = state.pdf.items.filter((item) => item.saved).length;
    slot.innerHTML = `<p class="hc-pdf-summary"><span class="hc-pdf-state hc-pdf-state-saved">✓ ${fmt(saved)} محفوظة</span><span class="hc-pdf-state hc-pdf-state-open">✕ ${fmt(total - saved)} لسه</span></p>`;
}

function pagesLabel(count) {
    if (!count) return 'مفيش صفحات';
    if (count === 1) return 'صفحة واحدة';
    if (count === 2) return 'صفحتين';
    return `${count} صفحات`;
}

function pdfFieldValue(field) {
    if (!field) return '';
    if (field.value === null || field.value === undefined) return '';
    return String(field.value);
}

function pdfFieldSource(field, unit) {
    const where = unit || 'صفحة';
    if (!field) return 'مش موجود في الملف';
    if (field.value !== null && field.value !== undefined) return `من ${where} ${fmt(field.page)}`;
    if (field.ambiguous) return 'مش مقروء — راجعه';
    return 'مش موجود في الملف';
}

function pdfClientBadge(item) {
    if (!item.clientId) return { text: 'مش عارف أطابقه — اختار العميل', cls: 'hc-pdf-badge hc-pdf-badge-warn' };
    if (item.clientHow === 'code') return { text: 'متطابق بالكود', cls: 'hc-pdf-badge hc-pdf-badge-ok' };
    if (item.clientHow === 'name') return { text: 'متطابق بالاسم', cls: 'hc-pdf-badge hc-pdf-badge-ok' };
    return { text: 'غالبًا بالكود — راجعه', cls: 'hc-pdf-badge hc-pdf-badge-warn' };
}

function pdfCardHtml(item, index) {
    const client = state.clients.find((c) => c.id === item.clientId) || null;
    const badge = pdfClientBadge(item);
    const claimValue = pdfFieldValue(item.claim);
    const methodValue = String(item.methodAmountInput || '').trim() || pdfFieldValue(item.methodAmount);
    const localValue = pdfFieldValue(item.local);
    const dateValue = item.date && item.date.value ? item.date.value : '';
    const candidates = (field) => {
        if (!field || !field.ambiguous) return '';
        if (field.candidates && field.candidates.length) {
            return `<p class="hc-pdf-cand">الملف فيه أكتر من رقم (${field.candidates.map((value) => fmt(value)).join(' · ')}) — اكتب الصح</p>`;
        }
        if (field.raw) return `<p class="hc-pdf-cand">اللي في الملف: <bdi>${esc(field.raw)}</bdi> — مش رقم مفهوم، اكتبه بإيدك</p>`;
        return '';
    };
    const others = item.otherMethods && item.otherMethods.length
        ? `<p class="hc-pdf-cand">لقيت كمان في نفس الصفحة: ${item.otherMethods.map((row) => `${row.key === 'cash' ? 'نقدي' : row.key === 'cheque' ? 'شيك' : 'أونلاين'} ${row.candidates && row.candidates.length ? row.candidates.map((value) => fmt(value)).join(' / ') : fmt(row.value)}`).join(' · ')}</p>`
        : '';

    return `<div class="hc-pdf-card" data-card="${index}">
        ${item.thumb ? `<img class="hc-pdf-thumb" src="${item.thumb}" alt="صفحة ${fmt(item.page)}" />` : ''}
        <div class="hc-pdf-head">
            <div>
                <p class="hc-pdf-file">${esc(item.fileName)} — ${esc(item.unit || 'صفحة')} ${fmt(item.page)}</p>
                ${item.rowName || item.rowCode ? `<p class="hc-pdf-file">في الملف: ${esc(item.rowName || 'من غير اسم')}${item.rowCode ? ` · كود ${esc(item.rowCode)}` : ''}</p>` : ''}
                <p class="${badge.cls}">${esc(badge.text)}</p>
            </div>
            <span class="hc-pdf-state ${item.saved ? 'hc-pdf-state-saved' : 'hc-pdf-state-open'}">${item.saved ? '✓ اتحفظت' : '✕ لسه مش محفوظة'}</span>
        </div>
        <label class="hc-field" for="pdf-client-${index}">
            <span class="hc-label">العميل</span>
            <select id="pdf-client-${index}" class="hc-input hc-select" data-pdf-client="${index}">
                <option value=""${client ? '' : ' selected'}>اختار العميل</option>
                ${state.clients.map((c) => `<option value="${esc(c.id)}"${client && c.id === client.id ? ' selected' : ''}>${esc(c.name)}${c.code ? ` (${esc(c.code)})` : ''}</option>`).join('')}
            </select>
        </label>
        <div class="hc-pdf-grid">
            <label class="hc-field" for="pdf-claim-${index}">
                <span class="hc-label">صافي المطالبة</span>
                <input id="pdf-claim-${index}" class="hc-input hc-ltr" dir="ltr" inputmode="decimal" value="${esc(claimValue)}" data-pdf-field="claim" data-pdf-index="${index}" />
                <span class="hc-pdf-src${item.claim && item.claim.value ? '' : ' hc-pdf-src-warn'}">${esc(pdfFieldSource(item.claim, item.unit))}</span>
                ${candidates(item.claim)}
            </label>
            <label class="hc-field" for="pdf-method-${index}">
                <span class="hc-label">مبلغ الطريقة (من الجدول)</span>
                <input id="pdf-method-${index}" class="hc-input hc-ltr" dir="ltr" inputmode="decimal" value="${esc(methodValue)}" data-pdf-field="methodAmount" data-pdf-index="${index}" />
                <span class="hc-pdf-src${item.methodAmount && item.methodAmount.value ? '' : ' hc-pdf-src-warn'}">${esc(pdfFieldSource(item.methodAmount, item.unit))}</span>
                ${candidates(item.methodAmount)}
            </label>
            <label class="hc-field" for="pdf-local-${index}">
                <span class="hc-label">سعر أساسي (محلي أصناف)</span>
                <input id="pdf-local-${index}" class="hc-input hc-ltr" dir="ltr" inputmode="decimal" value="${esc(localValue)}" data-pdf-field="local" data-pdf-index="${index}" />
                <span class="hc-pdf-src${item.local && item.local.value ? '' : ' hc-pdf-src-warn'}">${esc(pdfFieldSource(item.local, item.unit))}</span>
                ${candidates(item.local)}
            </label>
            <label class="hc-field" for="pdf-date-${index}">
                <span class="hc-label">تاريخ السداد</span>
                <input id="pdf-date-${index}" type="date" class="hc-input hc-ltr" value="${esc(dateValue)}" data-pdf-field="date" data-pdf-index="${index}" />
                <span class="hc-pdf-src${dateValue ? '' : ' hc-pdf-src-warn'}">${dateValue ? `من ${esc(item.unit || 'صفحة')} ${fmt(item.date.page)}` : 'مش موجود — هنستخدم تاريخ النهارده'}</span>
            </label>
        </div>
        <label class="hc-field" for="pdf-methodkey-${index}">
            <span class="hc-label">طريقة السداد</span>
            <select id="pdf-methodkey-${index}" class="hc-input hc-select" data-pdf-method="${index}">
                ${METHODS.map((m) => `<option value="${m.key}"${(item.methodKey || (client && client.methodKey) || 'cash-before') === m.key ? ' selected' : ''}>${m.label}</option>`).join('')}
            </select>
        </label>
        ${others}
        <div class="hc-pdf-result" id="pdf-result-${index}"></div>
        ${item.duplicate ? '<p class="hc-note hc-note-warn">العميل ده عنده مطالبة مسجلة في نفس الشهر بنفس الإجمالي. لو متأكد إنها مطالبة تانية، دوس «احفظ برضه».</p>' : ''}
        <button type="button" class="hc-btn ${item.duplicate ? 'hc-btn-ghost' : 'hc-btn-primary'}" data-pdf-save="${index}"${item.saved ? ' disabled' : ''}>${item.duplicate ? 'احفظ برضه' : 'احفظ المطالبة'}</button>
    </div>`;
}

function pdfPreview(index) {
    const item = state.pdf.items[index];
    if (!item) return;
    const client = state.clients.find((c) => c.id === item.clientId);
    const box = document.getElementById(`pdf-result-${index}`);
    if (!box) return;
    if (!client) {
        box.innerHTML = '';
        return;
    }
    const claim = parseNum(item.claimInput);
    const cardAmounts = item.amounts && typeof item.amounts === 'object' ? item.amounts : {};
    const cardMethod = item.methodKey || client.methodKey || 'cash-before';
    const methodAmount = parseNum(String(cardAmounts[cardMethod] || '').trim() || item.methodAmountInput);
    const local = parseNum(item.localInput);
    if (claim === null || methodAmount === null) {
        box.innerHTML = '<p class="hc-hint">اكتب الإجمالي ومبلغ الطريقة عشان الحساب يظهر.</p>';
        return;
    }
    const result = compute({ methodAmount, local, claim, otherNet: othersNetFor(client, state.clients, state.claims, state.cycle) }, client, state.clients);
    box.innerHTML = `<dl class="hc-result">
        <div class="hc-row"><dt>خصم السداد</dt><dd><bdi>${fmt(result.settle === null ? 0 : result.settle)}</bdi></dd></div>
        <div class="hc-row"><dt>الشريحة المحققة</dt><dd>${result.rate === null ? 'أقل من أول شريحة' : `<bdi>${fmt(result.tierValue)}</bdi> بنسبة <bdi>${pctText(result.rate)}</bdi>`}</dd></div>
        <div class="hc-row"><dt>الديل على المحلي</dt><dd><bdi>${fmt(result.deal)}</bdi></dd></div>
        <div class="hc-row hc-row-total"><dt>المطلوب سداده</dt><dd><bdi>${fmt(result.dueRounded === null ? 0 : result.dueRounded)}</bdi></dd></div>
    </dl>`;
}

function bindPdfCards() {
    const box = document.getElementById('hc-pdf-cards');
    if (!box) return;
    box.querySelectorAll('[data-pdf-field]').forEach((input) => {
        input.addEventListener('input', () => {
            const index = Number(input.dataset.pdfIndex);
            const item = state.pdf.items[index];
            if (!item) return;
            if (input.dataset.pdfField === 'claim') item.claimInput = input.value;
            if (input.dataset.pdfField === 'methodAmount') item.methodAmountInput = input.value;
            if (input.dataset.pdfField === 'local') item.localInput = input.value;
            if (input.dataset.pdfField === 'date') item.dateInput = input.value;
            pdfPreview(index);
        });
        pdfPreview(Number(input.dataset.pdfIndex));
    });
    box.querySelectorAll('[data-pdf-client]').forEach((select) => {
        select.addEventListener('change', () => {
            const index = Number(select.dataset.pdfClient);
            const item = state.pdf.items[index];
            if (!item) return;
            item.clientId = select.value || null;
            const client = state.clients.find((c) => c.id === item.clientId);
            if (client && client.methodKey) item.methodKey = client.methodKey;
            item.duplicate = false;
            renderPdfCards();
        });
    });
    box.querySelectorAll('[data-pdf-method]').forEach((select) => {
        select.addEventListener('change', () => {
            const item = state.pdf.items[Number(select.dataset.pdfMethod)];
            if (item) item.methodKey = select.value;
        });
    });
    box.querySelectorAll('[data-pdf-save]').forEach((button) => {
        button.addEventListener('click', () => savePdfCard(Number(button.dataset.pdfSave)));
    });
}

function renderPdfCards() {
    const box = document.getElementById('hc-pdf-cards');
    if (!box) return;
    box.innerHTML = state.pdf.items.map((item, index) => pdfCardHtml(item, index)).join('');
    bindPdfCards();
    updatePdfSummary();
}

function savePdfCard(index) {
    const item = state.pdf.items[index];
    if (!item) return;
    const client = state.clients.find((c) => c.id === item.clientId);
    if (!client) {
        toast('اختار العميل الأول عشان أقدر أحفظ', 'error');
        return;
    }
    const claim = parseNum(item.claimInput);
    const cardAmounts = item.amounts && typeof item.amounts === 'object' ? item.amounts : {};
    const cardMethod = item.methodKey || client.methodKey || 'cash-before';
    const methodAmount = parseNum(String(cardAmounts[cardMethod] || '').trim() || item.methodAmountInput);
    const local = parseNum(item.localInput);
    if (claim === null || claim <= 0 || methodAmount === null || methodAmount <= 0) {
        toast('الإجمالي ومبلغ الطريقة مطلوبين قبل الحفظ', 'error');
        return;
    }
    const list = claimsFor(client.id).slice();
    const sameTotal = list.some((claimRow) => claimRow.cycle === state.cycle && parseNum(claimRow.claim) === claim);
    if (sameTotal && !item.duplicate) {
        item.duplicate = true;
        renderPdfCards();
        return;
    }
    const result = compute({ methodAmount, local, claim, otherNet: othersNetFor(client, state.clients, state.claims, state.cycle) }, client, state.clients);
    const date = item.dateInput || (item.date && item.date.value) || todayISO();
    list.push({
        id: `claim-${Date.now()}`,
        cycle: state.cycle,
        date,
        methodAmount: String(methodAmount),
        local: local === null ? '' : String(local),
        claim: String(claim),
        method: cardMethod,
        amounts: cardAmounts,
        due: result.dueRounded,
        payments: [],
        source: { file: item.fileName, page: item.page },
    });
    setClaims(client.id, list);
    item.saved = true;
    item.duplicate = false;
    renderPdfCards();
    updatePdfSummary();
    toast(`تم الحفظ · ${client.name}`);
}

async function handlePdfFiles(event) {
    const input = event.target;
    const files = Array.from(input.files || []);
    if (!files.length) return;
    state.pdf.file = files[0];
    state.pdf.fileName = files[0].name;
    state.pdf.csv = '';
    const status = document.getElementById('hc-pdf-status');
    if (status) status.innerHTML = '<p class="hc-hint">بقرا الملفات…</p>';
    const notes = [];
    for (const file of files) {
        try {
            const read = await readPdf(file);
            const analysis = analyze(file.name, read.pages, state.clients);
            if (analysis.scanned) {
                notes.push({ kind: 'err', text: `<bdi>${esc(file.name)}</bdi> — الملف ده صور مش نص، فمفيش بيانات أقراها. صوّر المطالبة PDF فيه نص أو سجّلها بإيدك من الحاسبة.` });
                continue;
            }
            if (!analysis.cards.length) {
                notes.push({ kind: 'err', text: `<bdi>${esc(file.name)}</bdi> — اتقرأ ${pagesLabel(read.numPages)}، بس مفيش فيها أرقام مطالبة واضحة.` });
                continue;
            }
            analysis.cards.forEach((card) => {
                state.pdf.items.push(Object.assign({}, card, {
                    claimInput: pdfFieldValue(card.claim),
                    methodAmountInput: pdfFieldValue(card.methodAmount),
                    localInput: pdfFieldValue(card.local),
                    dateInput: card.date && card.date.value ? card.date.value : '',
                    saved: false,
                    duplicate: false,
                }));
            });
            notes.push({ kind: 'ok', text: `<bdi>${esc(file.name)}</bdi> — ${pagesLabel(read.numPages)}، ${claimsLabel(analysis.cards.length)}.` });
        } catch (error) {
            notes.push({ kind: 'err', text: `<bdi>${esc(file.name)}</bdi> — مش قادر أفتح الملف (${esc(error && error.message ? error.message : 'خطأ')}).` });
        }
    }
    input.value = '';
    state.pdf.notes = notes;
    renderPdf();
}

function matchRowClient(row) {
    const code = String(row.rowCode || '').trim();
    if (code) {
        const byCode = state.clients.find((client) => String(client.code || '').trim() === code || String(client.id) === code);
        if (byCode) return { client: byCode, how: 'code' };
    }
    const name = normName(row.rowName || '');
    if (name.length >= 4) {
        const byName = state.clients.find((client) => normName(client.name) === name);
        if (byName) return { client: byName, how: 'name' };
        const loose = state.clients.find((client) => normName(client.name).includes(name) || name.includes(normName(client.name)));
        if (loose) return { client: loose, how: 'name' };
    }
    return null;
}

async function handleClaimsFile(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;
    const status = document.getElementById('hc-pdf-status');
    if (status) status.innerHTML = '<p class="hc-hint">بقرا الملف…</p>';
    let text = '';
    try {
        text = await readFileText(file);
    } catch (error) {
        state.pdf.notes = [{ kind: 'err', text: `<bdi>${esc(file.name)}</bdi> — مش قادر أقرا الملف.` }];
        input.value = '';
        renderPdf();
        return;
    }
    const parsed = parseClaimsFile(text);
    input.value = '';
    if (parsed.error) {
        state.pdf.notes = [{ kind: 'err', text: `<bdi>${esc(file.name)}</bdi> — ${esc(parsed.error)}` }];
        renderPdf();
        return;
    }
    let matched = 0;
    parsed.rows.forEach((row) => {
        const card = rowToCard(row, file.name);
        const found = matchRowClient(card);
        card.clientId = found ? found.client.id : null;
        card.clientHow = found ? found.how : null;
        const client = found ? found.client : null;
        card.methodKey = methodKeyFrom(card.methodText, client && client.methodKey ? client.methodKey : null);
        card.otherMethods = [];
        card.claimInput = pdfFieldValue(card.claim);
        const methodFromFile = card.amounts && card.amounts[card.methodKey] ? String(card.amounts[card.methodKey]).trim() : '';
        card.methodAmountInput = methodFromFile || pdfFieldValue(card.methodAmount);
        card.localInput = pdfFieldValue(card.local);
        card.dateInput = card.date && card.date.value ? card.date.value : '';
        card.saved = false;
        card.duplicate = false;
        if (found) matched += 1;
        state.pdf.items.push(card);
    });
    state.pdf.notes = [{ kind: 'ok', text: `<bdi>${esc(file.name)}</bdi> — ${fmt(parsed.rows.length)} صف، ${fmt(matched)} منهم اتطابقوا مع عملاء على الجهاز.` }];
    renderPdf();
}

function downloadClaimsSample() {
    const rows = [
        'name,code,claim,local,method,amount,date,amount_online_before,amount_cash_before,amount_cheque_before,amount_online_after,amount_cash_after,amount_cheque_after',
        'صيدلية النور,1024,125480,60000,نقدي قبل 25,100000,2026-12-20,99700,100000,100500,99500,99800,100200',
        'صيدلية الشفاء,2087,48200,20000,شيك قبل 25,40000,2026-12-19,,,,,,',
    ];
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, 'claims-sample.csv');
}

function itemsToCsvRows() {
    return state.pdf.items.map((item) => {
        const client = state.clients.find((c) => c.id === item.clientId) || null;
        const amounts = item.amounts && typeof item.amounts === 'object' ? item.amounts : {};
        const methodKey = item.methodKey || (client && client.methodKey) || '';
        const usedAmount = item.methodAmountInput !== undefined ? item.methodAmountInput : (item.methodAmount && item.methodAmount.value);
        if (methodKey && String(usedAmount || '').trim()) amounts[methodKey] = String(usedAmount).trim();
        return {
            name: item.rowName || (client && client.name) || '',
            code: item.rowCode || (client && client.code) || '',
            claim: item.claimInput !== undefined ? item.claimInput : (item.claim && item.claim.value) || '',
            local: item.localInput !== undefined ? item.localInput : (item.local && item.local.value) || '',
            amounts,
            date: item.dateInput || (item.date && item.date.value) || '',
        };
    });
}

async function runCsvConversion() {
    const status = document.getElementById('hc-pdf-csv-status');
    const download = document.getElementById('hc-pdf-csv-download');
    if (!state.pdf.file) {
        if (status) status.textContent = 'اختار ملف PDF الأول من الزرار اللي فوق، وبعدها اضغط تحويل.';
        return;
    }
    const button = document.getElementById('hc-pdf-csv');
    if (button) button.disabled = true;
    if (status) status.textContent = 'بقرا الملف…';
    try {
        const read = await readPdf(state.pdf.file);
        const analysis = analyze(state.pdf.fileName, read.pages, state.clients);
        if (analysis.scanned) {
            state.pdf.csv = '';
            state.pdf.items = [];
            renderPdf();
            const scanStatus = document.getElementById('hc-pdf-csv-status');
            if (scanStatus) {
                scanStatus.textContent = 'الملف ده سكانر (صور مش نص)، فمفيش تحويل أوتوماتيك مضمون للأرقام. الحل: ابعت الملف وأنا أرجعهولك ملف CSV مضبوط، أو سجّل المطالبة بإيدك من الحاسبة.';
            }
            const scanDownload = document.getElementById('hc-pdf-csv-download');
            if (scanDownload) scanDownload.hidden = true;
            return;
        }
        if (!analysis.cards.length) {
            if (status) status.textContent = 'الملف فيه نص، بس مفيهوش أرقام مطالبة واضحة أعرف أحوّلها.';
            if (download) download.hidden = true;
            return;
        }
        state.pdf.items = analysis.cards.map((card) => Object.assign({}, card, {
            claimInput: pdfFieldValue(card.claim),
            methodAmountInput: pdfFieldValue(card.methodAmount),
            localInput: pdfFieldValue(card.local),
            dateInput: card.date && card.date.value ? card.date.value : '',
            saved: false,
            duplicate: false,
        }));
        state.pdf.csv = rowsToCsv(itemsToCsvRows());
        state.pdf.notes = [{ kind: 'ok', text: `<bdi>${esc(state.pdf.fileName)}</bdi> — ${pagesLabel(read.numPages)}، اتحولت ${fmt(state.pdf.items.length)} صف. راجع الأرقام قبل ما تنزّل الملف.` }];
        renderPdf();
        const fresh = document.getElementById('hc-pdf-csv-download');
        if (fresh) fresh.hidden = false;
        const freshStatus = document.getElementById('hc-pdf-csv-status');
        if (freshStatus) freshStatus.textContent = 'التحويل تم. راجع الصفوف اللي تحت، وبعدها نزّل ملف CSV.';
    } catch (error) {
        if (status) status.textContent = `مش قادر أحوّل الملف: ${error && error.message ? error.message : 'خطأ غير متوقع'}`;
    } finally {
        if (button) button.disabled = false;
    }
}

function downloadCsv() {
    if (!state.pdf.csv) return;
    const blob = new Blob(['\uFEFF' + state.pdf.csv], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `claims-${(state.pdf.fileName || 'import').replace(/\.pdf$/i, '')}.csv`);
}

function renderPdf() {
    renderClients();
}

function wipeCounts() {
    let claims = 0;
    let payments = 0;
    let withdrawals = 0;
    Object.keys(state.claims || {}).forEach((id) => {
        const list = state.claims[id];
        if (!Array.isArray(list)) return;
        claims += list.length;
        list.forEach((claim) => {
            payments += Array.isArray(claim.payments) ? claim.payments.length : 0;
        });
    });
    Object.keys(state.withdrawals || {}).forEach((id) => {
        const list = state.withdrawals[id];
        if (Array.isArray(list)) withdrawals += list.length;
    });
    return { claims, payments, withdrawals };
}

function renderWipeBox() {
    const box = document.getElementById('hc-wipe-box');
    if (!box) return;
    const counts = wipeCounts();
    if (!state.wipeArmed) {
        box.innerHTML = `
            <button type="button" class="hc-btn hc-btn-danger" id="hc-wipe-arm">مسح كل البيانات</button>
            <p class="hc-hint">${counts.claims || counts.withdrawals
                ? `على الجهاز دلوقتي: <bdi>${fmt(counts.claims)}</bdi> مطالبة، و<bdi>${fmt(counts.payments)}</bdi> دفعة، و<bdi>${fmt(counts.withdrawals)}</bdi> مسحوب.`
                : 'مفيش مطالبات ولا مسحوبات محفوظة على الجهاز دلوقتي.'}</p>`;
        document.getElementById('hc-wipe-arm').addEventListener('click', () => {
            state.wipeArmed = true;
            renderWipeBox();
        });
        return;
    }
    box.innerHTML = `
        <div class="hc-notice hc-notice-danger">
            <p class="hc-notice-title">هيتمسح نهائيًا</p>
            <p class="hc-notice-text"><bdi>${fmt(counts.claims)}</bdi> مطالبة، و<bdi>${fmt(counts.payments)}</bdi> دفعة، و<bdi>${fmt(counts.withdrawals)}</bdi> مسحوب.</p>
            <p class="hc-notice-text">هيفضل زي ما هو: <bdi>${fmt(state.clients.length)}</bdi> عميل بشرائحهم وطرق السداد، وأرقام الموبايل، وحساب الشركة، وقالب الرسالة.</p>
        </div>
        <label class="hc-field" for="hc-wipe-typed">
            <span class="hc-label">اكتب «مسح» للتأكيد</span>
            <input id="hc-wipe-typed" class="hc-input" autocomplete="off" />
        </label>
        <button type="button" class="hc-btn hc-btn-danger" id="hc-wipe-yes" disabled>أيوه، امسح</button>
        <button type="button" class="hc-btn hc-btn-ghost" id="hc-wipe-no">إلغاء</button>`;
    const typed = document.getElementById('hc-wipe-typed');
    const yes = document.getElementById('hc-wipe-yes');
    typed.addEventListener('input', () => {
        yes.disabled = typed.value.trim() !== 'مسح';
    });
    document.getElementById('hc-wipe-no').addEventListener('click', () => {
        state.wipeArmed = false;
        renderWipeBox();
    });
    yes.addEventListener('click', () => {
        if (typed.value.trim() !== 'مسح') return;
        wipeAllData();
    });
    typed.focus();
}

function wipeAllData() {
    const counts = wipeCounts();
    state.claims = {};
    save(KEYS.claims, state.claims);
    save(KEYS.ledger, {});
    state.withdrawals = {};
    save(KEYS.withdrawals, state.withdrawals);
    state.pdf = { items: [], notes: [] };
    state.wipeArmed = false;
    state.calc.claimId = null;
    state.calc.methodAmount = '';
    state.calc.local = '';
    state.calc.claim = '';
    state.calc.amount = '';
    state.msg = { edited: false, phone: '', generated: '', from: 'none', clientId: null, payload: null };
    renderSettings();
    renderTicker();
    flash('ok', `<div>تم مسح البيانات</div><div class="hc-banner-sub">اتمسح ${fmt(counts.claims)} مطالبة و${fmt(counts.payments)} دفعة و${fmt(counts.withdrawals)} مسحوب. العملاء وأرقامهم وإعدادات الرسالة زي ما هم.</div>`);
}

function renderSettings() {
    const main = document.getElementById('hc-main');
    const gate = readGate();
    main.innerHTML = `
        <section class="hc-group">
            <h2 class="hc-group-title">الإعدادات</h2>
            ${field('شهر المطالبة (سنة-شهر، مثال 2026-12)', 'hc-cycle', state.cycle, { ltr: true })}
            <p class="hc-hint">آخر يوم بيعد قبل 25 هو <bdi>${formatDate(cutoffDate(state.cycle))}</bdi>. غيّر الشهر مع كل مطالبة جديدة.</p>
        </section>
        <section class="hc-group">
            <h2 class="hc-group-title">استيراد العملاء</h2>
            <p class="hc-hint">اختار ملف العملاء اللي جالك (بينتهي بـ .json)، والتطبيق بيضيف العملاء بكودهم وكود الضم وطريقة السداد والشرائح الثلاثة. استيراد نفس الملف تاني بيحدّث البيانات من غير ما يكرر العملاء ولا يمسح المطالبات المسجلة.</p>
            <label class="hc-btn hc-btn-ghost hc-file">
                استيراد العملاء
                <input type="file" id="hc-import" />
            </label>
            <div id="hc-import-status"></div>
            <p class="hc-hint">عدد العملاء على الجهاز: <bdi>${state.clients.length}</bdi></p>
        </section>
        <section class="hc-group">
            <h2 class="hc-group-title">رسالة العميل</h2>
            <p class="hc-hint">ده القالب اللي بيتكتب في خانة «رسالة للعميل» جوه تبويب الحساب. عدّله زي ما تحب، وبيتحفظ على الجهاز ده بس.</p>
            <label class="hc-field" for="hc-account">
                <span class="hc-label">حساب الشركة</span>
                <input id="hc-account" class="hc-input hc-ltr" dir="ltr" inputmode="numeric" value="${esc(state.account)}" autocomplete="off" />
            </label>
            <p class="hc-hint">رقم حساب الشركة اللي بيتكتب في رسالة العملاء اللي طريقة سدادهم أونلاين بس (أونلاين قبل 25 أو أونلاين بعد 25). النقدي والشيك مش بياخدوه.</p>
            <label class="hc-field" for="hc-tpl">
                <span class="hc-label">قالب الرسالة</span>
                <textarea id="hc-tpl" class="hc-input hc-textarea" rows="8" spellcheck="false">${esc(state.template || DEFAULT_TEMPLATE)}</textarea>
            </label>
            <p class="hc-hint">المتغيرات اللي بتتبدل لوحدها: ${PLACEHOLDERS.map((p) => `<bdi>${esc(p.key)}</bdi> ${esc(p.text)}`).join(' · ')}</p>
            <button type="button" class="hc-btn hc-btn-ghost" id="hc-tpl-reset">رجّع القالب الأصلي</button>
            <div id="hc-tpl-status"></div>
        </section>
        <section class="hc-group">
            <h2 class="hc-group-title">أرقام موبايل العملاء</h2>
            <p class="hc-hint">ملف أرقام العملاء (JSON أو CSV): اسم، كود، ورقم موبايل. الأرقام دي بتتقرا لما تفتح «رسالة للعميل»، وبتتحفظ على الجهاز.</p>
            <label class="hc-btn hc-btn-ghost hc-file">
                استيراد أرقام العملاء
                <input type="file" id="hc-phone-import" accept=".json,.csv,.txt" />
            </label>
            <div id="hc-phone-status"></div>
            <p class="hc-hint">عدد الأرقام على الجهاز: <bdi>${state.contacts.length}</bdi></p>
        </section>
        <section class="hc-group">
            <h2 class="hc-group-title">مسح البيانات</h2>
            <p class="hc-hint">بيمسح المطالبات والدفعات والمسحوبات المحفوظة على الجهاز، ويسيب العملاء بكودهم وشرائحهم وطريقة السداد، وأرقام الموبايل، وحساب الشركة، وقالب الرسالة زي ما هم. مش بيرجع بعد المسح.</p>
            <div id="hc-wipe-box"></div>
        </section>
        <section class="hc-group">
            <h2 class="hc-group-title">القفل والبيانات</h2>
            <div class="hc-notice">
                <p class="hc-notice-title">بياناتك محفوظة على الجهاز ده بس</p>
                <p class="hc-notice-text">كل العملاء والمطالبات اللي بتكتبها بتتخزن على الموبايل ده، ومحدش تاني بيشوفها، ومفيش حاجة بتتبعت لأي مكان. لو مسحت بيانات المتصفح أو شلت التطبيق، البيانات دي بتتمسح معاهم.</p>
            </div>
            <p class="hc-hint">نسخة التطبيق: <bdi>${esc(BUILD)}</bdi></p>
            <p class="hc-hint">التطبيق مقفول بكود انت اللي عملته${gate && gate.at ? ` في ${formatDate(new Date(gate.at).toISOString().slice(0, 10))}` : ''}.</p>
            <button type="button" class="hc-btn hc-btn-primary" id="hc-lock">اقفل التطبيق</button>
            <p class="hc-hint">لو نسيت الكود، امسحه من شاشة القفل واعمل كود جديد. المسح بيمسح المطالبات المسجلة على الجهاز.</p>
        </section>`;

    document.getElementById('hc-import').addEventListener('change', async (event) => {
        const input = event.target;
        const file = input.files && input.files[0];
        if (!file) return;
        const status = document.getElementById('hc-import-status');
        if (status) status.innerHTML = '<p class="hc-hint">بستورد الملف…</p>';
        const result = await importClientsFile(file);
        input.value = '';
        if (result.error) {
            if (status) status.innerHTML = '';
            flash('err', `<div>مفيش استيراد</div><div class="hc-banner-sub">${esc(result.error)}</div>`);
            return;
        }
        renderSettings();
        flash('ok', `<div>تم الاستيراد: اتضاف ${result.added} عميل، واتحدّث ${result.updated}${result.skipped ? `، و${result.skipped} صف مش مفهوم اتجاهل` : ''}</div><div class="hc-banner-sub">الإجمالي على الجهاز ${result.total} عميل.</div>`);
    });

    document.getElementById('hc-cycle').addEventListener('change', (event) => {
        const value = event.target.value.trim();
        state.cycle = value;
        save(KEYS.cycle, value);
        state.calc.claimId = null;
        state.calc.methodAmount = '';
        state.calc.local = '';
        state.calc.claim = '';
        state.calc.amount = '';
        renderSettings();
    });
    document.getElementById('hc-account').addEventListener('input', (event) => {
        state.account = event.target.value;
        save(KEYS.msgAccount, state.account);
    });

    document.getElementById('hc-tpl').addEventListener('input', (event) => {
        state.template = event.target.value;
        save(KEYS.msgTpl, state.template);
        const status = document.getElementById('hc-tpl-status');
        if (status) status.innerHTML = '<p class="hc-hint">اتحفظ على الجهاز.</p>';
    });

    document.getElementById('hc-tpl-reset').addEventListener('click', () => {
        state.template = DEFAULT_TEMPLATE;
        save(KEYS.msgTpl, state.template);
        renderSettings();
        flash('ok', '<div>رجع القالب الأصلي</div><div class="hc-banner-sub">الرسايل الجديدة هتتكتب بالقالب الأصلي.</div>');
    });

    document.getElementById('hc-phone-import').addEventListener('change', async (event) => {
        const input = event.target;
        const file = input.files && input.files[0];
        if (!file) return;
        const status = document.getElementById('hc-phone-status');
        if (status) status.innerHTML = '<p class="hc-hint">بقرا الملف…</p>';
        const result = await importPhonesFile(file);
        input.value = '';
        if (result.error) {
            if (status) status.innerHTML = '';
            flash('err', `<div>مفيش استيراد</div><div class="hc-banner-sub">${esc(result.error)}</div>`);
            return;
        }
        renderSettings();
        flash('ok', `<div>تم استيراد ${result.total} رقم</div><div class="hc-banner-sub">${result.updated ? `اتحدّث ${result.updated} رقم موجود. ` : ''}الأرقام بتظهر لوحدها في خانة «رسالة للعميل».</div>`);
    });

    document.getElementById('hc-lock').addEventListener('click', lock);
    renderWipeBox();
}

/* ---------- بدء التشغيل ---------- */

function boot() {
    applyTheme();
    const gate = readGate();
    if (!gate) renderGateSetup();
    else renderGateUnlock();
}

boot();

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').then((registration) => registration.update()).catch(() => {});
    });
                                                   }
