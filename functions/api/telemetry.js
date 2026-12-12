/**
 * Cloudflare Pages Function: /api/telemetry
 *
 * Receives anonymized educational research metrics from 3DGLAcademy Study Mode
 * with zero secrets or API keys exposed in frontend JavaScript.
 *
 * Supported optional Cloudflare Pages bindings / environment variables (server-side only):
 * - env.TELEMETRY_DB             (Cloudflare D1 database binding; see ./schema.sql)
 * - env.TELEMETRY_KV             (Cloudflare KV namespace binding)
 * - env.TELEMETRY_WEBHOOK_URL    (Optional server-side webhook URL, e.g. Apps Script / Supabase)
 * - env.TELEMETRY_WEBHOOK_SECRET (Optional shared secret sent via X-Telemetry-Secret header)
 * - env.ALLOWED_ORIGINS          (Optional comma-separated extra CORS origins)
 *
 * Privacy guarantee:
 * - Rejects email addresses / obvious PII in anonymous_student_id
 * - Never records client IP addresses, cookies, or personal identifiers
 */

const DEFAULT_ALLOWED_ORIGINS = [
    'https://www.3dgeologylab.com',
    'https://academy.3dgeologylab.com',
    'http://localhost:8080',
    'http://127.0.0.1:8080'
];

const MAX_BODY_BYTES = 65536; // 64 KB cap per session submission
const MAX_CLICKSTREAM_EVENTS = 250;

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

function toFiniteNumber(value, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    if (typeof min === 'number' && n < min) return null;
    if (typeof max === 'number' && n > max) return null;
    return n;
}

function sanitizeToken(value, maxLen) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim().slice(0, maxLen || 48);
    // Reject email-like or whitespace-heavy strings to prevent accidental PII
    if (trimmed.includes('@') || /\s/.test(trimmed)) return '';
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) return '';
    return trimmed;
}

function sanitizeChallenges(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 30).map(item => ({
        challenge_id: sanitizeToken(String(item && item.challenge_id || 'challenge'), 40) || 'challenge',
        delta_theta_deg: toFiniteNumber(item && item.delta_theta_deg, 0, 180),
        delta_z_m: toFiniteNumber(item && item.delta_z_m, 0, 100000),
        passed: Boolean(item && item.passed),
        attempts: toFiniteNumber(item && item.attempts, 0, 500)
    }));
}

function sanitizeClickstream(events) {
    if (!Array.isArray(events)) return [];
    return events.slice(0, MAX_CLICKSTREAM_EVENTS).map(ev => ({
        t: toFiniteNumber(ev && ev.t, 0, 86400000),
        type: sanitizeToken(String(ev && ev.type || 'event'), 40) || 'event',
        detail: sanitizeToken(String(ev && ev.detail || ''), 64)
    }));
}

function validateAndSanitizePayload(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { error: 'JSON object payload expected.' };
    }

    const anonymousStudentId = sanitizeToken(raw.anonymous_student_id, 48);
    if (!anonymousStudentId || anonymousStudentId.length < 3) {
        return {
            error: 'Invalid anonymous_student_id. Use 3-48 alphanumeric/dash characters with no email or PII.'
        };
    }

    const sessionId = sanitizeToken(raw.session_id, 64) || crypto.randomUUID();
    const mode = raw.mode === 'sandbox' ? 'sandbox' : 'study';
    const lang = raw.lang === 'en' ? 'en' : 'ro';
    const appVersion = sanitizeToken(raw.app_version || '4.1.0', 24) || '4.1.0';

    const activeTimeMs = toFiniteNumber(raw.active_time_on_task_ms, 0, 86400000);
    const activeTimeS = activeTimeMs !== null
        ? Number((activeTimeMs / 1000).toFixed(2))
        : toFiniteNumber(raw.active_time_on_task_s, 0, 86400);

    const switchCount = toFiniteNumber(raw.view_switch_2d_3d_count, 0, 100000);

    const geomRaw = raw.geometric_error && typeof raw.geometric_error === 'object' ? raw.geometric_error : {};
    const deltaThetaDeg = toFiniteNumber(geomRaw.delta_theta_deg, 0, 180);
    const deltaZM = toFiniteNumber(geomRaw.delta_z_m, 0, 100000);
    const challenges = sanitizeChallenges(geomRaw.challenges);

    const susScore = toFiniteNumber(raw.sus_score, 0, 100);
    const susResponses = Array.isArray(raw.sus_responses)
        ? raw.sus_responses
            .slice(0, 10)
            .map(v => toFiniteNumber(v, 1, 5))
            .filter(v => v !== null && Number.isInteger(v))
        : [];

    const stagesRaw = raw.stages && typeof raw.stages === 'object' ? raw.stages : {};
    const stages = {
        onboarding_completed: Boolean(stagesRaw.onboarding_completed),
        tour_completed: Boolean(stagesRaw.tour_completed),
        tour_duration_ms: toFiniteNumber(stagesRaw.tour_duration_ms, 0, 3600000),
        challenge_completed: Boolean(stagesRaw.challenge_completed),
        sus_completed: Boolean(stagesRaw.sus_completed),
        sandbox_unlocked: Boolean(stagesRaw.sandbox_unlocked)
    };

    const receivedAt = new Date().toISOString();

    return {
        record: {
            schema_version: '1.0',
            app_name: '3DGLAcademy',
            app_version: appVersion,
            anonymous_student_id: anonymousStudentId,
            session_id: sessionId,
            mode: mode,
            lang: lang,
            research_gate_enabled: Boolean(raw.research_gate_enabled),
            active_time_on_task_ms: activeTimeMs !== null ? Math.round(activeTimeMs) : (activeTimeS !== null ? Math.round(activeTimeS * 1000) : 0),
            active_time_on_task_s: activeTimeS !== null ? activeTimeS : 0,
            view_switch_2d_3d_count: switchCount !== null ? Math.round(switchCount) : 0,
            geometric_error: {
                delta_theta_deg: deltaThetaDeg,
                delta_z_m: deltaZM,
                challenges: challenges
            },
            sus_score: susScore,
            sus_responses: susResponses,
            stages: stages,
            clickstream_events: sanitizeClickstream(raw.clickstream_events),
            client_timestamp: typeof raw.client_timestamp === 'string' ? raw.client_timestamp.slice(0, 40) : null,
            received_at: receivedAt
        }
    };
}

export async function onRequestOptions(context) {
    const headers = buildCorsHeaders(context.request, context.env);
    return new Response(null, { status: 204, headers });
}

export async function onRequestGet(context) {
    const { request, env } = context;
    const headers = buildCorsHeaders(request, env);
    return jsonResponse({
        service: '3dgeologylab-telemetry',
        app: '3DGLAcademy',
        status: 'ok',
        privacy: 'anonymized-only',
        backends: {
            d1: Boolean(env && env.TELEMETRY_DB),
            kv: Boolean(env && env.TELEMETRY_KV),
            webhook: Boolean(env && env.TELEMETRY_WEBHOOK_URL)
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
        return jsonResponse({ ok: false, error: 'Payload exceeds 64 KB limit.' }, 413, headers);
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

    const validation = validateAndSanitizePayload(parsed);
    if (validation.error) {
        return jsonResponse({ ok: false, error: validation.error }, 400, headers);
    }

    const record = validation.record;
    const persisted = [];
    const errors = [];

    // 1. Optional Cloudflare D1 database storage
    if (env && env.TELEMETRY_DB) {
        try {
            await env.TELEMETRY_DB.prepare(
                `INSERT INTO telemetry_sessions (
                    session_id,
                    anonymous_student_id,
                    mode,
                    lang,
                    app_version,
                    research_gate_enabled,
                    active_time_on_task_ms,
                    view_switch_2d_3d_count,
                    delta_theta_deg,
                    delta_z_m,
                    sus_score,
                    received_at,
                    payload_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
                record.session_id,
                record.anonymous_student_id,
                record.mode,
                record.lang,
                record.app_version,
                record.research_gate_enabled ? 1 : 0,
                record.active_time_on_task_ms,
                record.view_switch_2d_3d_count,
                record.geometric_error.delta_theta_deg,
                record.geometric_error.delta_z_m,
                record.sus_score,
                record.received_at,
                JSON.stringify(record)
            ).run();
            persisted.push('d1');
        } catch (err) {
            errors.push('d1_write_failed');
        }
    }

    // 2. Optional Cloudflare KV namespace storage
    if (env && env.TELEMETRY_KV) {
        try {
            const datePrefix = record.received_at.slice(0, 10);
            const kvKey = `telemetry:${datePrefix}:${record.anonymous_student_id}:${record.session_id}`;
            await env.TELEMETRY_KV.put(kvKey, JSON.stringify(record));
            persisted.push('kv');
        } catch (err) {
            errors.push('kv_write_failed');
        }
    }

    // 3. Optional server-side webhook forwarding (secrets stay strictly in Cloudflare env)
    if (env && env.TELEMETRY_WEBHOOK_URL) {
        try {
            const forwardHeaders = { 'Content-Type': 'application/json' };
            if (env.TELEMETRY_WEBHOOK_SECRET) {
                forwardHeaders['X-Telemetry-Secret'] = env.TELEMETRY_WEBHOOK_SECRET;
            }
            const res = await fetch(env.TELEMETRY_WEBHOOK_URL, {
                method: 'POST',
                headers: forwardHeaders,
                body: JSON.stringify(record)
            });
            if (res.ok) {
                persisted.push('webhook');
            } else {
                errors.push('webhook_http_' + res.status);
            }
        } catch (err) {
            errors.push('webhook_network_failed');
        }
    }

    const configuredAny = Boolean(
        (env && env.TELEMETRY_DB) ||
        (env && env.TELEMETRY_KV) ||
        (env && env.TELEMETRY_WEBHOOK_URL)
    );

    if (configuredAny && persisted.length === 0) {
        return jsonResponse({
            ok: false,
            error: 'Telemetry storage temporarily unavailable. Use local JSON/CSV fallback download.',
            fallback_recommended: true,
            session_id: record.session_id,
            diagnostics: errors
        }, 502, headers);
    }

    return jsonResponse({
        ok: true,
        session_id: record.session_id,
        received_at: record.received_at,
        persisted: persisted,
        fallback_recommended: persisted.length === 0
    }, persisted.length > 0 ? 201 : 202, headers);
}
