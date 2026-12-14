// قفل التطبيق: كود يضبطه صاحب التطبيق على جهازه، ومفيش أي كود مكتوب في الملفات.

const KEY = 'hc.gate.v1';
const ITERATIONS = 150000;

function toB64(bytes) {
    let out = '';
    const view = new Uint8Array(bytes);
    for (let i = 0; i < view.length; i += 1) out += String.fromCharCode(view[i]);
    return btoa(out);
}

function fromB64(text) {
    const raw = atob(text);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
}

async function derive(code, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, base, 256);
    return toB64(new Uint8Array(bits));
}

export function readGate() {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && parsed.hash && parsed.salt ? parsed : null;
    } catch (error) {
        return null;
    }
}

export async function setCode(code) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derive(code, salt);
    localStorage.setItem(KEY, JSON.stringify({ v: 1, salt: toB64(salt), hash, at: Date.now() }));
}

export async function checkCode(code) {
    const gate = readGate();
    if (!gate) return false;
    const hash = await derive(code, fromB64(gate.salt));
    if (hash.length !== gate.hash.length) return false;
    let diff = 0;
    for (let i = 0; i < hash.length; i += 1) diff |= hash.charCodeAt(i) ^ gate.hash.charCodeAt(i);
    return diff === 0;
}

export function clearGate() {
    localStorage.removeItem(KEY);
}

export function gateAge() {
    const gate = readGate();
    return gate && gate.at ? gate.at : null;
}
