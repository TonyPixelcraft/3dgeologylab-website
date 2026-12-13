/**
 * Cloudflare Pages Function: GET /api/telemetry/export
 *
 * Read-only academic telemetry export endpoint protected by `env.TELEMETRY_EXPORT_KEY`.
 *
 * Query parameters:
 * - key=<secret>     (Required; must match Cloudflare Pages secret env.TELEMETRY_EXPORT_KEY)
 * - format=csv|json  (Optional; defaults to csv)
 * - exclude_qa=1     (Optional; filters out cohort = 'qa_test')
 */

function constantTimeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const len = Math.max(a.length, b.length);
    let diff = a.length ^ b.length;
    for (let i = 0; i < len; i++) {
        diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    }
    return diff === 0;
}

function csvEscape(v) {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const CSV_COLUMNS = [
    'id',
    'received_at',
    'session_id',
    'anonymous_student_id',
    'cohort',
    'user_role',
    'path_taken',
    'variant_seed',
    'mode',
    'lang',
    'app_version',
    'research_gate_enabled',
    'active_time_on_task_ms',
    'view_switch_2d_3d_count',
    'pre_score',
    'post_score',
    'delta_score',
    'normalized_gain',
    'c1_pre',
    'c1_post',
    'c2_pre',
    'c2_post',
    'c3_pre',
    'c3_post',
    'c4_pre',
    'c4_post',
    'c5_pre',
    'c5_post',
    'c6_pre',
    'c6_post',
    'delta_theta_deg',
    'delta_z_m',
    'sus_score',
    'gdpr_lab_research',
    'gdpr_open_publish',
    'resume_count'
];

export async function onRequestGet(context) {
    const { request, env } = context;
    const baseHeaders = { 'Cache-Control': 'no-store' };

    if (!env || !env.TELEMETRY_DB) {
        return new Response(JSON.stringify({ ok: false, error: 'TELEMETRY_DB binding not configured.' }), {
            status: 503,
            headers: { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' }
        });
    }

    if (!env.TELEMETRY_EXPORT_KEY) {
        return new Response(JSON.stringify({
            ok: false,
            error: 'TELEMETRY_EXPORT_KEY secret is not configured in Cloudflare Pages Environment Variables.'
        }), {
            status: 503,
            headers: { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' }
        });
    }

    const url = new URL(request.url);
    const providedKey = url.searchParams.get('key') || '';
    if (!providedKey || !constantTimeEqual(providedKey, String(env.TELEMETRY_EXPORT_KEY))) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized.' }), {
            status: 401,
            headers: { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' }
        });
    }

    const format = (url.searchParams.get('format') || 'csv').toLowerCase() === 'json' ? 'json' : 'csv';
    const excludeQaParam = (url.searchParams.get('exclude_qa') || '').toLowerCase();
    const excludeQa = excludeQaParam === '1' || excludeQaParam === 'true';

    // Select dedicated columns with COALESCE fallback to payload_json so older rows export cleanly too
    const whereClause = excludeQa
        ? `WHERE COALESCE(cohort, json_extract(payload_json, '$.cohort'), '') != 'qa_test'`
        : '';

    const sql = `
        SELECT
            id,
            received_at,
            session_id,
            anonymous_student_id,
            COALESCE(cohort, json_extract(payload_json, '$.cohort')) AS cohort,
            COALESCE(user_role, json_extract(payload_json, '$.user_role')) AS user_role,
            COALESCE(path_taken, json_extract(payload_json, '$.path_taken')) AS path_taken,
            COALESCE(variant_seed, json_extract(payload_json, '$.variant_seed')) AS variant_seed,
            mode,
            lang,
            app_version,
            research_gate_enabled,
            active_time_on_task_ms,
            view_switch_2d_3d_count,
            COALESCE(pre_score, json_extract(payload_json, '$.assessment.pre_score')) AS pre_score,
            COALESCE(post_score, json_extract(payload_json, '$.assessment.post_score')) AS post_score,
            COALESCE(delta_score, json_extract(payload_json, '$.assessment.delta_score')) AS delta_score,
            COALESCE(normalized_gain, json_extract(payload_json, '$.assessment.normalized_gain')) AS normalized_gain,
            COALESCE(c1_pre, json_extract(payload_json, '$.c1_pre'), json_extract(payload_json, '$.assessment.c1_pre'), json_extract(payload_json, '$.assessment.constructs.c1.pre')) AS c1_pre,
            COALESCE(c1_post, json_extract(payload_json, '$.c1_post'), json_extract(payload_json, '$.assessment.c1_post'), json_extract(payload_json, '$.assessment.constructs.c1.post')) AS c1_post,
            COALESCE(c2_pre, json_extract(payload_json, '$.c2_pre'), json_extract(payload_json, '$.assessment.c2_pre'), json_extract(payload_json, '$.assessment.constructs.c2.pre')) AS c2_pre,
            COALESCE(c2_post, json_extract(payload_json, '$.c2_post'), json_extract(payload_json, '$.assessment.c2_post'), json_extract(payload_json, '$.assessment.constructs.c2.post')) AS c2_post,
            COALESCE(c3_pre, json_extract(payload_json, '$.c3_pre'), json_extract(payload_json, '$.assessment.c3_pre'), json_extract(payload_json, '$.assessment.constructs.c3.pre')) AS c3_pre,
            COALESCE(c3_post, json_extract(payload_json, '$.c3_post'), json_extract(payload_json, '$.assessment.c3_post'), json_extract(payload_json, '$.assessment.constructs.c3.post')) AS c3_post,
            COALESCE(c4_pre, json_extract(payload_json, '$.c4_pre'), json_extract(payload_json, '$.assessment.c4_pre'), json_extract(payload_json, '$.assessment.constructs.c4.pre')) AS c4_pre,
            COALESCE(c4_post, json_extract(payload_json, '$.c4_post'), json_extract(payload_json, '$.assessment.c4_post'), json_extract(payload_json, '$.assessment.constructs.c4.post')) AS c4_post,
            COALESCE(c5_pre, json_extract(payload_json, '$.c5_pre'), json_extract(payload_json, '$.assessment.c5_pre'), json_extract(payload_json, '$.assessment.constructs.c5.pre')) AS c5_pre,
            COALESCE(c5_post, json_extract(payload_json, '$.c5_post'), json_extract(payload_json, '$.assessment.c5_post'), json_extract(payload_json, '$.assessment.constructs.c5.post')) AS c5_post,
            COALESCE(c6_pre, json_extract(payload_json, '$.c6_pre'), json_extract(payload_json, '$.assessment.c6_pre'), json_extract(payload_json, '$.assessment.constructs.c6.pre')) AS c6_pre,
            COALESCE(c6_post, json_extract(payload_json, '$.c6_post'), json_extract(payload_json, '$.assessment.c6_post'), json_extract(payload_json, '$.assessment.constructs.c6.post')) AS c6_post,
            delta_theta_deg,
            delta_z_m,
            sus_score,
            COALESCE(gdpr_lab_research, json_extract(payload_json, '$.gdpr_consent.lab_and_research'), json_extract(payload_json, '$.gdpr_consent.lab_research')) AS gdpr_lab_research,
            COALESCE(gdpr_open_publish, json_extract(payload_json, '$.gdpr_consent.open_science_publish'), json_extract(payload_json, '$.gdpr_consent.open_publish')) AS gdpr_open_publish,
            COALESCE(resume_count, json_extract(payload_json, '$.resume_count'), 0) AS resume_count,
            payload_json
        FROM telemetry_sessions
        ${whereClause}
        ORDER BY id ASC
    `;

    let rows;
    try {
        const result = await env.TELEMETRY_DB.prepare(sql).all();
        rows = (result && Array.isArray(result.results)) ? result.results : [];
    } catch (err) {
        // Fallback query if ALTER TABLE columns haven't been added yet (extracts purely from payload_json)
        try {
            const fallbackWhere = excludeQa
                ? `WHERE COALESCE(json_extract(payload_json, '$.cohort'), '') != 'qa_test'`
                : '';
            const fallbackSql = `
                SELECT
                    id,
                    received_at,
                    session_id,
                    anonymous_student_id,
                    json_extract(payload_json, '$.cohort') AS cohort,
                    json_extract(payload_json, '$.user_role') AS user_role,
                    json_extract(payload_json, '$.path_taken') AS path_taken,
                    json_extract(payload_json, '$.variant_seed') AS variant_seed,
                    mode,
                    lang,
                    app_version,
                    research_gate_enabled,
                    active_time_on_task_ms,
                    view_switch_2d_3d_count,
                    json_extract(payload_json, '$.assessment.pre_score') AS pre_score,
                    json_extract(payload_json, '$.assessment.post_score') AS post_score,
                    json_extract(payload_json, '$.assessment.delta_score') AS delta_score,
                    json_extract(payload_json, '$.assessment.normalized_gain') AS normalized_gain,
                    COALESCE(json_extract(payload_json, '$.c1_pre'), json_extract(payload_json, '$.assessment.c1_pre'), json_extract(payload_json, '$.assessment.constructs.c1.pre')) AS c1_pre,
                    COALESCE(json_extract(payload_json, '$.c1_post'), json_extract(payload_json, '$.assessment.c1_post'), json_extract(payload_json, '$.assessment.constructs.c1.post')) AS c1_post,
                    COALESCE(json_extract(payload_json, '$.c2_pre'), json_extract(payload_json, '$.assessment.c2_pre'), json_extract(payload_json, '$.assessment.constructs.c2.pre')) AS c2_pre,
                    COALESCE(json_extract(payload_json, '$.c2_post'), json_extract(payload_json, '$.assessment.c2_post'), json_extract(payload_json, '$.assessment.constructs.c2.post')) AS c2_post,
                    COALESCE(json_extract(payload_json, '$.c3_pre'), json_extract(payload_json, '$.assessment.c3_pre'), json_extract(payload_json, '$.assessment.constructs.c3.pre')) AS c3_pre,
                    COALESCE(json_extract(payload_json, '$.c3_post'), json_extract(payload_json, '$.assessment.c3_post'), json_extract(payload_json, '$.assessment.constructs.c3.post')) AS c3_post,
                    COALESCE(json_extract(payload_json, '$.c4_pre'), json_extract(payload_json, '$.assessment.c4_pre'), json_extract(payload_json, '$.assessment.constructs.c4.pre')) AS c4_pre,
                    COALESCE(json_extract(payload_json, '$.c4_post'), json_extract(payload_json, '$.assessment.c4_post'), json_extract(payload_json, '$.assessment.constructs.c4.post')) AS c4_post,
                    COALESCE(json_extract(payload_json, '$.c5_pre'), json_extract(payload_json, '$.assessment.c5_pre'), json_extract(payload_json, '$.assessment.constructs.c5.pre')) AS c5_pre,
                    COALESCE(json_extract(payload_json, '$.c5_post'), json_extract(payload_json, '$.assessment.c5_post'), json_extract(payload_json, '$.assessment.constructs.c5.post')) AS c5_post,
                    COALESCE(json_extract(payload_json, '$.c6_pre'), json_extract(payload_json, '$.assessment.c6_pre'), json_extract(payload_json, '$.assessment.constructs.c6.pre')) AS c6_pre,
                    COALESCE(json_extract(payload_json, '$.c6_post'), json_extract(payload_json, '$.assessment.c6_post'), json_extract(payload_json, '$.assessment.constructs.c6.post')) AS c6_post,
                    delta_theta_deg,
                    delta_z_m,
                    sus_score,
                    COALESCE(json_extract(payload_json, '$.gdpr_consent.lab_and_research'), json_extract(payload_json, '$.gdpr_consent.lab_research')) AS gdpr_lab_research,
                    COALESCE(json_extract(payload_json, '$.gdpr_consent.open_science_publish'), json_extract(payload_json, '$.gdpr_consent.open_publish')) AS gdpr_open_publish,
                    COALESCE(json_extract(payload_json, '$.resume_count'), 0) AS resume_count,
                    payload_json
                FROM telemetry_sessions
                ${fallbackWhere}
                ORDER BY id ASC
            `;
            const res2 = await env.TELEMETRY_DB.prepare(fallbackSql).all();
            rows = (res2 && Array.isArray(res2.results)) ? res2.results : [];
        } catch (err2) {
            return new Response(JSON.stringify({ ok: false, error: 'Database export query failed.' }), {
                status: 500,
                headers: { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' }
            });
        }
    }

    if (format === 'json') {
        const parsedRows = rows.map(r => {
            let parsedPayload = null;
            try { parsedPayload = JSON.parse(r.payload_json); } catch (e) {}
            const copy = Object.assign({}, r);
            delete copy.payload_json;
            copy.payload = parsedPayload;
            return copy;
        });
        return new Response(JSON.stringify({
            ok: true,
            exported_at: new Date().toISOString(),
            exclude_qa: excludeQa,
            count: parsedRows.length,
            rows: parsedRows
        }, null, 2), {
            status: 200,
            headers: {
                ...baseHeaders,
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Disposition': 'attachment; filename="3dgl-telemetry-export.json"'
            }
        });
    }

    const lines = [CSV_COLUMNS.join(',')];
    for (const r of rows) {
        lines.push(CSV_COLUMNS.map(col => csvEscape(r[col])).join(','));
    }

    return new Response(lines.join('\n') + '\n', {
        status: 200,
        headers: {
            ...baseHeaders,
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="3dgl-telemetry-export.csv"'
        }
    });
}
