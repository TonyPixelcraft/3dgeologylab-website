/**
 * Cloudflare Pages Function: /api/telemetry
 *
 * Receives anonymized/pseudonymized educational research metrics from 3DGLAcademy
 * Study Mode (v4.2.0+ schema 2.0 and backward-compatible schema 1.0) with zero
 * secrets or API keys exposed in frontend JavaScript.
 *
 * Supported optional Cloudflare Pages bindings / environment variables (server-side only):
 * - env.TELEMETRY_DB             (Cloudflare D1 database binding; see ./schema.sql)
 * - env.TELEMETRY_KV             (Cloudflare KV namespace binding)
 * - env.TELEMETRY_WEBHOOK_URL    (Optional server-side webhook URL)
 * - env.TELEMETRY_WEBHOOK_SECRET (Optional shared secret sent via X-Telemetry-Secret header)
 * - env.ALLOWED_ORIGINS          (Optional comma-separated extra CORS origins)
 */

const DEFAULT_ALLOWED_ORIGINS = [
    'https://www.3dgeologylab.com',
    'https://academy.3dgeologylab.com',
    'http://localhost:8080',
    'http://127.0.0.1:8080'
];

const MAX_BODY_BYTES = 131072; // 128 KB cap per session submission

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
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    if (typeof min === 'number' && n < min) return null;
    if (typeof max === 'number' && n > max) return null;
    return n;
}

function toIntFlag(value) {
    if (value === null || value === undefined) return null;
    return value ? 1 : 0;
}

function sanitizeToken(value, maxLen) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim().slice(0, maxLen || 48);
    if (trimmed.includes('@') || /\s/.test(trimmed)) return '';
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) return '';
    return trimmed;
}

function extractConstructScore(raw, assessmentRaw, idx, phase) {
    const flatKey = `c${idx}_${phase}`;
    const cLower = `c${idx}`;
    const cUpper = `C${idx}`;
    const constructs = assessmentRaw && assessmentRaw.constructs && typeof assessmentRaw.constructs === 'object'
        ? assessmentRaw.constructs
        : null;
    const constructScores = assessmentRaw && assessmentRaw.construct_scores && typeof assessmentRaw.construct_scores === 'object'
        ? assessmentRaw.construct_scores
        : null;
    const phaseMap = assessmentRaw && assessmentRaw[`${phase}_constructs`] && typeof assessmentRaw[`${phase}_constructs`] === 'object'
        ? assessmentRaw[`${phase}_constructs`]
        : null;

    const candidates = [
        raw[flatKey],
        assessmentRaw[flatKey],
        constructScores && constructScores[flatKey],
        constructs && constructs[cLower] && constructs[cLower][phase],
        constructs && constructs[cUpper] && constructs[cUpper][phase],
        phaseMap && phaseMap[cLower],
        phaseMap && phaseMap[cUpper]
    ];
    for (const val of candidates) {
        const n = toFiniteNumber(val, 0, 10);
        if (n !== null) return n;
    }
    return null;
}

function validateAndExtractPayload(raw) {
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
    const appVersion = sanitizeToken(String(raw.app_version || '4.2.0'), 24) || '4.2.0';

    const activeTimeMs = toFiniteNumber(raw.active_time_on_task_ms, 0, 86400000);
    const activeTimeS = activeTimeMs !== null
        ? Number((activeTimeMs / 1000).toFixed(2))
        : toFiniteNumber(raw.active_time_on_task_s, 0, 86400);

    const switchCount = toFiniteNumber(raw.view_switch_2d_3d_count, 0, 100000);

    const geomRaw = raw.geometric_error && typeof raw.geometric_error === 'object' ? raw.geometric_error : {};
    const deltaThetaDeg = toFiniteNumber(geomRaw.delta_theta_deg, 0, 180);
    const deltaZM = toFiniteNumber(geomRaw.delta_z_m, 0, 100000);
    const susScore = toFiniteNumber(raw.sus_score, 0, 100);

    // v4.2.0 analytical columns
    const cohort = sanitizeToken(raw.cohort, 48) || null;
    const userRole = sanitizeToken(raw.user_role, 48) || null;
    const pathTaken = sanitizeToken(raw.path_taken, 48) || null;
    const variantSeedRaw = toFiniteNumber(raw.variant_seed, -2147483648, 2147483647);
    const variantSeed = variantSeedRaw !== null ? Math.round(variantSeedRaw) : null;

    const assessmentRaw = raw.assessment && typeof raw.assessment === 'object' ? raw.assessment : {};
    const preScore = toFiniteNumber(assessmentRaw.pre_score, 0, 100);
    const postScore = toFiniteNumber(assessmentRaw.post_score, 0, 100);
    const deltaScore = toFiniteNumber(assessmentRaw.delta_score, -100, 100);
    const normalizedGain = toFiniteNumber(assessmentRaw.normalized_gain, -10, 10);

    // v4.3.0 construct-level scores (6 constructs x 3 items: 0..3 each, nullable for older clients)
    const c1Pre = extractConstructScore(raw, assessmentRaw, 1, 'pre');
    const c1Post = extractConstructScore(raw, assessmentRaw, 1, 'post');
    const c2Pre = extractConstructScore(raw, assessmentRaw, 2, 'pre');
    const c2Post = extractConstructScore(raw, assessmentRaw, 2, 'post');
    const c3Pre = extractConstructScore(raw, assessmentRaw, 3, 'pre');
    const c3Post = extractConstructScore(raw, assessmentRaw, 3, 'post');
    const c4Pre = extractConstructScore(raw, assessmentRaw, 4, 'pre');
    const c4Post = extractConstructScore(raw, assessmentRaw, 4, 'post');
    const c5Pre = extractConstructScore(raw, assessmentRaw, 5, 'pre');
    const c5Post = extractConstructScore(raw, assessmentRaw, 5, 'post');
    const c6Pre = extractConstructScore(raw, assessmentRaw, 6, 'pre');
    const c6Post = extractConstructScore(raw, assessmentRaw, 6, 'post');

    const gdprRaw = raw.gdpr_consent && typeof raw.gdpr_consent === 'object' ? raw.gdpr_consent : {};
    const gdprLabVal = gdprRaw.lab_and_research !== undefined ? gdprRaw.lab_and_research : gdprRaw.lab_research;
    const gdprPubVal = gdprRaw.open_science_publish !== undefined ? gdprRaw.open_science_publish : gdprRaw.open_publish;
    const gdprLabResearch = toIntFlag(gdprLabVal);
    const gdprOpenPublish = toIntFlag(gdprPubVal);

    const resumeCountRaw = toFiniteNumber(raw.resume_count, 0, 10000);
    const resumeCount = resumeCountRaw !== null ? Math.round(resumeCountRaw) : 0;

    const receivedAt = new Date().toISOString();

    // Preserve the COMPLETE incoming payload (including schema_version, cohort, user_role,
    // path_taken, variant_seed, gdpr_consent, resume_count, assessment, geometric_error,
    // sus_score, sus_responses, stages, clickstream_events, client_timestamp) + received_at
    const fullRecord = Object.assign({}, raw, {
        anonymous_student_id: anonymousStudentId,
        session_id: sessionId,
        mode: mode,
        lang: lang,
        app_version: appVersion,
        received_at: receivedAt
    });

    return {
        columns: {
            session_id: sessionId,
            anonymous_student_id: anonymousStudentId,
            mode: mode,
            lang: lang,
            app_version: appVersion,
            research_gate_enabled: raw.research_gate_enabled ? 1 : 0,
            active_time_on_task_ms: activeTimeMs !== null ? Math.round(activeTimeMs) : (activeTimeS !== null ? Math.round(activeTimeS * 1000) : 0),
            view_switch_2d_3d_count: switchCount !== null ? Math.round(switchCount) : 0,
            delta_theta_deg: deltaThetaDeg,
            delta_z_m: deltaZM,
            sus_score: susScore,
            received_at: receivedAt,
            cohort: cohort,
            user_role: userRole,
            path_taken: pathTaken,
            variant_seed: variantSeed,
            pre_score: preScore,
            post_score: postScore,
            delta_score: deltaScore,
            normalized_gain: normalizedGain,
            c1_pre: c1Pre,
            c1_post: c1Post,
            c2_pre: c2Pre,
            c2_post: c2Post,
            c3_pre: c3Pre,
            c3_post: c3Post,
            c4_pre: c4Pre,
            c4_post: c4Post,
            c5_pre: c5Pre,
            c5_post: c5Post,
            c6_pre: c6Pre,
            c6_post: c6Post,
            gdpr_lab_research: gdprLabResearch,
            gdpr_open_publish: gdprOpenPublish,
            resume_count: resumeCount
        },
        record: fullRecord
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
        schema_support: '2.1',
        status: 'ok',
        privacy: 'anonymized-only',
        backends: {
            d1: Boolean(env && env.TELEMETRY_DB),
            kv: Boolean(env && env.TELEMETRY_KV),
            webhook: Boolean(env && env.TELEMETRY_WEBHOOK_URL),
            export_key_configured: Boolean(env && env.TELEMETRY_EXPORT_KEY)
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
        return jsonResponse({ ok: false, error: 'Payload exceeds 128 KB limit.' }, 413, headers);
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

    const validation = validateAndExtractPayload(parsed);
    if (validation.error) {
        return jsonResponse({ ok: false, error: validation.error }, 400, headers);
    }

    const c = validation.columns;
    const record = validation.record;
    const payloadJson = JSON.stringify(record);
    const persisted = [];
    const errors = [];

    // 1. Optional Cloudflare D1 database storage (v4.3.0 full 36 columns with v4.2.0 / legacy fallbacks)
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
                    payload_json,
                    cohort,
                    user_role,
                    path_taken,
                    variant_seed,
                    pre_score,
                    post_score,
                    delta_score,
                    normalized_gain,
                    c1_pre,
                    c1_post,
                    c2_pre,
                    c2_post,
                    c3_pre,
                    c3_post,
                    c4_pre,
                    c4_post,
                    c5_pre,
                    c5_post,
                    c6_pre,
                    c6_post,
                    gdpr_lab_research,
                    gdpr_open_publish,
                    resume_count
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
                c.session_id,
                c.anonymous_student_id,
                c.mode,
                c.lang,
                c.app_version,
                c.research_gate_enabled,
                c.active_time_on_task_ms,
                c.view_switch_2d_3d_count,
                c.delta_theta_deg,
                c.delta_z_m,
                c.sus_score,
                c.received_at,
                payloadJson,
                c.cohort,
                c.user_role,
                c.path_taken,
                c.variant_seed,
                c.pre_score,
                c.post_score,
                c.delta_score,
                c.normalized_gain,
                c.c1_pre,
                c.c1_post,
                c.c2_pre,
                c.c2_post,
                c.c3_pre,
                c.c3_post,
                c.c4_pre,
                c.c4_post,
                c.c5_pre,
                c.c5_post,
                c.c6_pre,
                c.c6_post,
                c.gdpr_lab_research,
                c.gdpr_open_publish,
                c.resume_count
            ).run();
            persisted.push('d1');
        } catch (err) {
            // Fallback to v4.2.0 24-column insert if v4.3.0 ALTER TABLE hasn't been executed yet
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
                        payload_json,
                        cohort,
                        user_role,
                        path_taken,
                        variant_seed,
                        pre_score,
                        post_score,
                        delta_score,
                        normalized_gain,
                        gdpr_lab_research,
                        gdpr_open_publish,
                        resume_count
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                ).bind(
                    c.session_id,
                    c.anonymous_student_id,
                    c.mode,
                    c.lang,
                    c.app_version,
                    c.research_gate_enabled,
                    c.active_time_on_task_ms,
                    c.view_switch_2d_3d_count,
                    c.delta_theta_deg,
                    c.delta_z_m,
                    c.sus_score,
                    c.received_at,
                    payloadJson,
                    c.cohort,
                    c.user_role,
                    c.path_taken,
                    c.variant_seed,
                    c.pre_score,
                    c.post_score,
                    c.delta_score,
                    c.normalized_gain,
                    c.gdpr_lab_research,
                    c.gdpr_open_publish,
                    c.resume_count
                ).run();
                persisted.push('d1_v4_2_columns');
            } catch (err2) {
                errors.push('d1_write_failed');
            }
        }
    }

    // 2. Optional Cloudflare KV namespace storage
    if (env && env.TELEMETRY_KV) {
        try {
            const datePrefix = c.received_at.slice(0, 10);
            const kvKey = `telemetry:${datePrefix}:${c.anonymous_student_id}:${c.session_id}`;
            await env.TELEMETRY_KV.put(kvKey, payloadJson);
            persisted.push('kv');
        } catch (err) {
            errors.push('kv_write_failed');
        }
    }

    // 3. Optional server-side webhook forwarding
    if (env && env.TELEMETRY_WEBHOOK_URL) {
        try {
            const forwardHeaders = { 'Content-Type': 'application/json' };
            if (env.TELEMETRY_WEBHOOK_SECRET) {
                forwardHeaders['X-Telemetry-Secret'] = env.TELEMETRY_WEBHOOK_SECRET;
            }
            const res = await fetch(env.TELEMETRY_WEBHOOK_URL, {
                method: 'POST',
                headers: forwardHeaders,
                body: payloadJson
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
            session_id: c.session_id,
            diagnostics: errors
        }, 502, headers);
    }

    return jsonResponse({
        ok: true,
        session_id: c.session_id,
        received_at: c.received_at,
        persisted: persisted,
        fallback_recommended: persisted.length === 0
    }, persisted.length > 0 ? 201 : 202, headers);
}
