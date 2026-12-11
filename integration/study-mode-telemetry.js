/**
 * 3DGLAcademy Study Mode, Research Gate & Anonymized Telemetry Client
 *
 * Designed for relative-path (./) deployment on:
 * - https://academy.3dgeologylab.com
 * - https://www.3dgeologylab.com/academy
 * - GitHub Pages (https://<user>.github.io/3dgl-academy/)
 *
 * Load after ./config.js:
 *   <script src="./config.js"></script>
 *   <script src="./integration/study-mode-telemetry.js"></script>
 *
 * Zero secrets or API keys in frontend JavaScript.
 */
(function (global) {
    'use strict';

    const STORAGE_KEY_GATE = '3dglacademy_study_completed_v1';
    const STORAGE_KEY_ANON_ID = '3dglacademy_anon_student_id';

    function getConfig() {
        const cfg = global.GEOLOGYLAB_CONFIG || {};
        const gateFlag = typeof global.RESEARCH_GATE_ENABLED === 'boolean'
            ? global.RESEARCH_GATE_ENABLED
            : (typeof cfg.RESEARCH_GATE_ENABLED === 'boolean' ? cfg.RESEARCH_GATE_ENABLED : true);

        return {
            RESEARCH_GATE_ENABLED: gateFlag,
            TELEMETRY_ENDPOINT: cfg.TELEMETRY_ENDPOINT || 'https://www.3dgeologylab.com/api/telemetry',
            TELEMETRY_LOCAL_FALLBACK: cfg.TELEMETRY_LOCAL_FALLBACK !== false,
            APP_VERSION: cfg.APP_VERSION || '4.1.0'
        };
    }

    function parseUrlRoute() {
        const params = new URLSearchParams(global.location ? global.location.search : '');
        const modeParam = (params.get('mode') || '').trim().toLowerCase();
        const langParam = (params.get('lang') || '').trim().toLowerCase();
        const hash = (global.location ? global.location.hash : '').toLowerCase();

        const isStudyMode = modeParam === 'study' || hash === '#study';
        return {
            mode: isStudyMode ? 'study' : 'sandbox',
            isStudyMode: isStudyMode,
            lang: langParam === 'en' ? 'en' : (langParam === 'ro' ? 'ro' : null)
        };
    }

    function generateAnonymousId(prefix) {
        const cleanPrefix = String(prefix || 'UAIC').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8) || 'STD';
        const year = new Date().getFullYear();
        const bytes = new Uint8Array(3);
        if (global.crypto && global.crypto.getRandomValues) {
            global.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
        return `${cleanPrefix}-${year}-${hex}`;
    }

    function sanitizeAnonymousId(input) {
        const trimmed = String(input || '').trim();
        if (!trimmed || trimmed.includes('@') || /\s/.test(trimmed)) return null;
        if (!/^[A-Za-z0-9._-]{3,48}$/.test(trimmed)) return null;
        return trimmed;
    }

    /**
     * Standard Brooke (1996) System Usability Scale (SUS) score calculator.
     * Expects 10 integer responses on a 1..5 Likert scale; returns 0..100.
     */
    function computeSusScore(responses) {
        if (!Array.isArray(responses) || responses.length !== 10) return null;
        let sum = 0;
        for (let i = 0; i < 10; i++) {
            const val = Number(responses[i]);
            if (!Number.isInteger(val) || val < 1 || val > 5) return null;
            sum += (i % 2 === 0) ? (val - 1) : (5 - val);
        }
        return Number((sum * 2.5).toFixed(1));
    }

    function createSessionManager() {
        const route = parseUrlRoute();
        let activeMs = 0;
        let lastActiveStart = null;
        let visibilityBound = false;

        const state = {
            schema_version: '1.0',
            app_name: '3DGLAcademy',
            app_version: getConfig().APP_VERSION,
            session_id: (global.crypto && global.crypto.randomUUID)
                ? global.crypto.randomUUID()
                : 'sess-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
            anonymous_student_id: null,
            mode: route.mode,
            lang: route.lang || 'ro',
            research_gate_enabled: getConfig().RESEARCH_GATE_ENABLED,
            view_switch_2d_3d_count: 0,
            challenges: [],
            sus_responses: [],
            sus_score: null,
            stages: {
                onboarding_completed: false,
                tour_completed: false,
                tour_duration_ms: 0,
                challenge_completed: false,
                sus_completed: false,
                sandbox_unlocked: !getConfig().RESEARCH_GATE_ENABLED
            },
            clickstream_events: [],
            started_at: Date.now()
        };

        try {
            const savedId = global.sessionStorage && global.sessionStorage.getItem(STORAGE_KEY_ANON_ID);
            if (savedId && sanitizeAnonymousId(savedId)) state.anonymous_student_id = savedId;
            if (global.localStorage && global.localStorage.getItem(STORAGE_KEY_GATE) === '1') {
                state.stages.sandbox_unlocked = true;
            }
        } catch (e) {}

        function pauseTimer() {
            if (lastActiveStart !== null) {
                activeMs += Math.max(0, Date.now() - lastActiveStart);
                lastActiveStart = null;
            }
        }

        function resumeTimer() {
            if (lastActiveStart === null && (!global.document || !global.document.hidden)) {
                lastActiveStart = Date.now();
            }
        }

        function bindVisibilityListeners() {
            if (visibilityBound || !global.document) return;
            visibilityBound = true;
            global.document.addEventListener('visibilitychange', () => {
                if (global.document.hidden) pauseTimer();
                else resumeTimer();
            });
            global.addEventListener('blur', pauseTimer);
            global.addEventListener('focus', resumeTimer);
        }

        function getActiveTimeMs() {
            const liveDelta = lastActiveStart !== null ? Math.max(0, Date.now() - lastActiveStart) : 0;
            return Math.round(activeMs + liveDelta);
        }

        function logEvent(type, detail) {
            if (state.clickstream_events.length >= 250) return;
            state.clickstream_events.push({
                t: Date.now() - state.started_at,
                type: String(type || 'event').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40),
                detail: String(detail || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64)
            });
        }

        function startOnboarding(anonymousId, opts) {
            const cleanId = sanitizeAnonymousId(anonymousId) || generateAnonymousId();
            state.anonymous_student_id = cleanId;
            if (opts && (opts.lang === 'ro' || opts.lang === 'en')) state.lang = opts.lang;
            if (opts && opts.appVersion) state.app_version = String(opts.appVersion);
            state.stages.onboarding_completed = true;
            try { global.sessionStorage && global.sessionStorage.setItem(STORAGE_KEY_ANON_ID, cleanId); } catch (e) {}
            bindVisibilityListeners();
            resumeTimer();
            logEvent('onboarding_complete', state.mode);
            return cleanId;
        }

        function completeGuidedTour(durationMs) {
            state.stages.tour_completed = true;
            state.stages.tour_duration_ms = Math.max(0, Math.round(Number(durationMs) || 0));
            logEvent('guided_tour_complete', String(Math.round(state.stages.tour_duration_ms / 1000)) + 's');
        }

        function recordViewSwitch(fromView, toView) {
            state.view_switch_2d_3d_count += 1;
            logEvent('view_switch', `${fromView || '2d'}_to_${toView || '3d'}`);
            return state.view_switch_2d_3d_count;
        }

        function recordChallengeResult(result) {
            const entry = {
                challenge_id: String(result && result.challengeId || 'section-check-' + (state.challenges.length + 1)),
                delta_theta_deg: Number.isFinite(Number(result && result.deltaThetaDeg))
                    ? Number(Math.abs(Number(result.deltaThetaDeg)).toFixed(2))
                    : null,
                delta_z_m: Number.isFinite(Number(result && result.deltaZM))
                    ? Number(Math.abs(Number(result.deltaZM)).toFixed(2))
                    : null,
                passed: Boolean(result && result.passed),
                attempts: Math.max(1, Math.round(Number(result && result.attempts) || 1))
            };
            state.challenges.push(entry);
            state.stages.challenge_completed = true;
            logEvent('challenge_submit', entry.challenge_id);
            return entry;
        }

        function completeSusAndUnlock(responses) {
            const score = computeSusScore(responses);
            if (score !== null) {
                state.sus_responses = responses.map(Number);
                state.sus_score = score;
                state.stages.sus_completed = true;
            }
            state.stages.sandbox_unlocked = true;
            try { global.localStorage && global.localStorage.setItem(STORAGE_KEY_GATE, '1'); } catch (e) {}
            logEvent('sus_complete_unlock', score !== null ? String(score) : 'skipped');
            return score;
        }

        function isSandboxUnlocked() {
            if (!getConfig().RESEARCH_GATE_ENABLED) return true;
            return Boolean(state.stages.sandbox_unlocked);
        }

        function getMeanMetric(key) {
            const vals = state.challenges.map(c => c[key]).filter(v => typeof v === 'number' && Number.isFinite(v));
            if (!vals.length) return null;
            return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
        }

        function buildPayload() {
            const activeTimeMs = getActiveTimeMs();
            return {
                schema_version: state.schema_version,
                app_name: state.app_name,
                app_version: state.app_version,
                anonymous_student_id: state.anonymous_student_id || generateAnonymousId(),
                session_id: state.session_id,
                mode: state.mode,
                lang: state.lang,
                research_gate_enabled: getConfig().RESEARCH_GATE_ENABLED,
                active_time_on_task_ms: activeTimeMs,
                active_time_on_task_s: Number((activeTimeMs / 1000).toFixed(2)),
                view_switch_2d_3d_count: state.view_switch_2d_3d_count,
                geometric_error: {
                    delta_theta_deg: getMeanMetric('delta_theta_deg'),
                    delta_z_m: getMeanMetric('delta_z_m'),
                    challenges: state.challenges.slice()
                },
                sus_score: state.sus_score,
                sus_responses: state.sus_responses.slice(),
                stages: Object.assign({}, state.stages),
                clickstream_events: state.clickstream_events.slice(),
                client_timestamp: new Date().toISOString()
            };
        }

        async function submitTelemetry(customEndpoint) {
            const cfg = getConfig();
            const endpoint = customEndpoint || cfg.TELEMETRY_ENDPOINT;
            const payload = buildPayload();

            try {
                const res = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                    keepalive: true
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                    return { ok: false, fallback_recommended: true, status: res.status, data, payload };
                }
                return {
                    ok: true,
                    fallback_recommended: Boolean(data.fallback_recommended),
                    status: res.status,
                    data,
                    payload
                };
            } catch (err) {
                return {
                    ok: false,
                    fallback_recommended: true,
                    error: 'network_error',
                    payload
                };
            }
        }

        function triggerDownload(filename, content, mimeType) {
            if (!global.document) return;
            const blob = new Blob([content], { type: mimeType });
            const url = URL.createObjectURL(blob);
            const a = global.document.createElement('a');
            a.href = url;
            a.download = filename;
            global.document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }

        function downloadTelemetryJSON() {
            const payload = buildPayload();
            const fname = `3dgl-academy-telemetry-${payload.anonymous_student_id}.json`;
            triggerDownload(fname, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
            return payload;
        }

        function csvEscape(v) {
            const s = v === null || v === undefined ? '' : String(v);
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        }

        function downloadTelemetryCSV() {
            const p = buildPayload();
            const headers = [
                'session_id',
                'anonymous_student_id',
                'mode',
                'lang',
                'app_version',
                'research_gate_enabled',
                'active_time_on_task_s',
                'view_switch_2d_3d_count',
                'delta_theta_deg',
                'delta_z_m',
                'sus_score',
                'tour_completed',
                'challenge_completed',
                'sus_completed',
                'sandbox_unlocked',
                'client_timestamp'
            ];
            const values = [
                p.session_id,
                p.anonymous_student_id,
                p.mode,
                p.lang,
                p.app_version,
                p.research_gate_enabled,
                p.active_time_on_task_s,
                p.view_switch_2d_3d_count,
                p.geometric_error.delta_theta_deg,
                p.geometric_error.delta_z_m,
                p.sus_score,
                p.stages.tour_completed,
                p.stages.challenge_completed,
                p.stages.sus_completed,
                p.stages.sandbox_unlocked,
                p.client_timestamp
            ];
            const csv = headers.join(',') + '\n' + values.map(csvEscape).join(',') + '\n';
            const fname = `3dgl-academy-telemetry-${p.anonymous_student_id}.csv`;
            triggerDownload(fname, csv, 'text/csv;charset=utf-8');
            return csv;
        }

        return {
            route: route,
            isStudyModeRoute: () => route.isStudyMode,
            isResearchGateEnabled: () => getConfig().RESEARCH_GATE_ENABLED,
            isSandboxUnlocked: isSandboxUnlocked,
            generateAnonymousId: generateAnonymousId,
            sanitizeAnonymousId: sanitizeAnonymousId,
            computeSusScore: computeSusScore,
            startOnboarding: startOnboarding,
            completeGuidedTour: completeGuidedTour,
            recordViewSwitch: recordViewSwitch,
            recordChallengeResult: recordChallengeResult,
            completeSusAndUnlock: completeSusAndUnlock,
            logEvent: logEvent,
            getActiveTimeMs: getActiveTimeMs,
            buildPayload: buildPayload,
            submitTelemetry: submitTelemetry,
            downloadTelemetryJSON: downloadTelemetryJSON,
            downloadTelemetryCSV: downloadTelemetryCSV
        };
    }

    global.StudyModeTelemetry = createSessionManager();
})(typeof window !== 'undefined' ? window : globalThis);
