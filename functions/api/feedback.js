/**
 * Cloudflare Pages Function: /api/feedback
 *
 * Receives user feedback, bug reports, and feature suggestions from 3DGLAcademy
 * and stores them in Cloudflare D1 using the exact same binding as telemetry.js:
 * - env.TELEMETRY_DB  (Cloudflare D1 database binding; see ./schema.sql)
 * - env.ALLOWED_ORIGINS (Optional comma-separated extra CORS origins)
 */

const DEFAULT_ALLOWED_ORIGINS = [
    'https://www.3dgeologylab.com',
    'https://academy.3dgeologylab.com',
    'http://localhost:8080',
    'http://127.0.0.1:8080'
];

// 2 MB cap to accommodate optional compressed screenshot_data_url
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SCREENSHOT_CHARS = 1800000;

function getAllowedOrigins(env) {
    const list = new Set(DEFAULT_ALLOWED_ORIGINS);
    if (env && typeof env.ALLOWED_ORIGINS === 'string') {
        env.ALLOWED_ORIGINS.split(',')
            .map(s => s.trim())
            .filter(Boolean)
            .forEach(origin => list.add(origin));
    }
    return list;
}

function buildCorsHeaders(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = getAllowedOrigins(env);
    const headers = {
        'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        'Cache-Control': 'no-store',
        'Vary': 'Origin',
        'Content-Type': 'application/json; charset=utf-8'
    };
    if (origin && allowed.has(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
    }
    return headers;
}

function jsonResponse(body, status, headers) {
    return new Response(JSON.stringify(body), { status, headers });
}

function cleanText(value, maxLen) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    return trimmed.slice(0, maxLen || 1000);
}

function serializeChips(chips) {
    if (Array.isArray(chips)) {
        const cleaned = chips
            .map(c => (typeof c === 'string' ? c.trim().slice(0, 80) : ''))
            .filter(Boolean)
            .slice(0, 20);
        return cleaned.length ? JSON.stringify(cleaned) : null;
    }
    if (typeof chips === 'string') {
        const trimmed = chips.trim();
        return trimmed ? trimmed.slice(0, 1000) : null;
    }
    return null;
}

function serializeStateJson(stateVal) {
    if (stateVal === null || stateVal === undefined) return null;
    if (typeof stateVal === 'string') {
        return stateVal.trim().slice(0, 32768) || null;
    }
    if (typeof stateVal === 'object') {
        try {
            return JSON.stringify(stateVal).slice(0, 32768);
        } catch (e) {
            return null;
        }
    }
    return null;
}

function validateAndSanitizeFeedback(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { error: 'JSON object payload expected.' };
    }

    const tab = cleanText(raw.tab, 64) || 'general';
    const chips = serializeChips(raw.chips);
    const message = cleanText(raw.message, 5000);

    let rating = null;
    if (raw.rating !== null && raw.rating !== undefined && raw.rating !== '') {
        const n = Number(raw.rating);
        if (!Number.isInteger(n) || n < 1 || n > 5) {
            return { error: 'Invalid rating. Expected an integer between 1 and 5.' };
        }
        rating = n;
    }

    if (!message && !chips && rating === null) {
        return { error: 'Feedback must include at least a message, chips, or rating.' };
    }

    const contributorName = cleanText(raw.contributor_name, 120);
    const contributorRole = cleanText(raw.contributor_role, 120);
    const creditConsent = raw.credit_consent ? 1 : 0;
    const activeModule = cleanText(raw.active_module, 80);
    const lang = raw.lang === 'en' ? 'en' : (raw.lang === 'ro' ? 'ro' : cleanText(raw.lang, 16));
    const stateJson = serializeStateJson(raw.state_json !== undefined ? raw.state_json : raw.state);

    let screenshotDataUrl = null;
    if (typeof raw.screenshot_data_url === 'string' && raw.screenshot_data_url.trim()) {
        const s = raw.screenshot_data_url.trim();
        if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
            return { error: 'Invalid screenshot_data_url format. Expected a base64 PNG/JPEG/WebP data URL.' };
        }
        if (s.length > MAX_SCREENSHOT_CHARS) {
            return { error: 'Screenshot exceeds maximum allowed size.' };
        }
        screenshotDataUrl = s;
    }

    return {
        record: {
            tab,
            chips,
            message,
            rating,
            contributor_name: contributorName,
            contributor_role: contributorRole,
            credit_consent: creditConsent,
            active_module: activeModule,
            lang,
            state_json: stateJson,
            screenshot_data_url: screenshotDataUrl
        }
    };
}

export async function onRequestOptions(context) {
    const headers = buildCorsHeaders(context.request, context.env);
    return new Response(null, { status: 204, headers });
}

function detectD1BindingKey(env) {
    if (!env || typeof env !== 'object') return null;
    if (env.TELEMETRY_DB && typeof env.TELEMETRY_DB.prepare === 'function') {
        return 'TELEMETRY_DB';
    }
    for (const key of Object.keys(env)) {
        const val = env[key];
        if (val && typeof val === 'object' && typeof val.prepare === 'function') {
            return key;
        }
    }
    return null;
}

export async function onRequestGet(context) {
    const { request, env } = context;
    const headers = buildCorsHeaders(request, env);
    const detectedBinding = detectD1BindingKey(env);
    return jsonResponse({
        service: '3dgeologylab-feedback',
        app: '3DGLAcademy',
        status: 'ok',
        expected_d1_binding: 'TELEMETRY_DB',
        detected_d1_binding: detectedBinding,
        backends: {
            d1: Boolean(env && env.TELEMETRY_DB)
        }
    }, 200, headers);
}

export async function onRequestPost(context) {
    const { request, env } = context;
    const headers = buildCorsHeaders(request, env);

    const origin = request.headers.get('Origin');
    if (origin && !getAllowedOrigins(env).has(origin)) {
        return jsonResponse({ ok: false, error: 'Origin not allowed.' }, 403, headers);
    }

    const contentLength = Number(request.headers.get('Content-Length') || '0');
    if (contentLength > MAX_BODY_BYTES) {
        return jsonResponse({ ok: false, error: 'Payload exceeds 2 MB limit.' }, 413, headers);
    }

    let rawText;
    try {
        rawText = await request.text();
    } catch (e) {
        return jsonResponse({ ok: false, error: 'Unable to read request body.' }, 400, headers);
    }

    if (!rawText || rawText.length > MAX_BODY_BYTES) {
        return jsonResponse({ ok: false, error: 'Empty or oversized payload.' }, 413, headers);
    }

    let parsed;
    try {
        parsed = JSON.parse(rawText);
    } catch (e) {
        return jsonResponse({ ok: false, error: 'Invalid JSON payload.' }, 400, headers);
    }

    const validation = validateAndSanitizeFeedback(parsed);
    if (validation.error) {
        return jsonResponse({ ok: false, error: validation.error }, 400, headers);
    }

    if (!env || !env.TELEMETRY_DB) {
        return jsonResponse({
            ok: false,
            error: 'D1 database binding TELEMETRY_DB is not configured.'
        }, 503, headers);
    }

    const r = validation.record;
    try {
        const result = await env.TELEMETRY_DB.prepare(
            `INSERT INTO feedback_reports (
                tab,
                chips,
                message,
                rating,
                contributor_name,
                contributor_role,
                credit_consent,
                active_module,
                lang,
                state_json,
                screenshot_data_url
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
            r.tab,
            r.chips,
            r.message,
            r.rating,
            r.contributor_name,
            r.contributor_role,
            r.credit_consent,
            r.active_module,
            r.lang,
            r.state_json,
            r.screenshot_data_url
        ).run();

        const insertedId = result && result.meta && result.meta.last_row_id !== undefined
            ? result.meta.last_row_id
            : null;

        return jsonResponse({
            ok: true,
            id: insertedId,
            received_at: new Date().toISOString()
        }, 201, headers);
    } catch (err) {
        return jsonResponse({
            ok: false,
            error: 'Failed to store feedback report in D1 database.'
        }, 502, headers);
    }
}
