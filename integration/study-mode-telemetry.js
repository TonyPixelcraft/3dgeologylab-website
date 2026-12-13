/**
 * 3DGLAcademy v4.3.0 Study Mode, Dual-Cohort Gate & Pseudonymous Telemetry Client
 *
 * Supports:
 *  - Cohort A1: UAIC Inginerie Geologică Anul 2 (`uaic_ig2`, IG2-2601..IG2-2643)
 *  - Cohort A2: UAIC Inginerie Geologică Anul 3 (`uaic_ig3`, IG3-2601..IG3-2636)
 *  - Cohort B : Open / External Participants (`open_guest`, role-tagged, optional full test or fast-track)
 *
 * v4.3.0 Upgrades:
 *  - Q1-grade 18-item isometric Pre-Test & Post-Test (6 constructs C1..C6 × 3 items)
 *  - Per-construct scores (`c1_pre..c6_pre`, `c1_post..c6_post`, each 0..3) & item-level RTs (`item_responses_json`)
 *  - 5-step multi-module guided intervention tracking (Erosion, Orthogonal Sections, Atlas, Symbols, 2× 3D Tasks)
 *  - 3D Task 1 (Fault + Eroded Dipping Strata: `task_dip_error_deg`, `task_depth_error_m`) & Task 2 (Eroded Fold: Anticline vs. Syncline)
 *  - Standard Brooke (1996) SUS calculator + normalized learning gain g = (post - pre) / (max - pre)
 *  - LocalStorage auto-checkpointing & crash recovery (`3dglacademy_study_session_v3`)
 */
(function (global) {
    'use strict';

    const STORAGE_KEY_GATE = '3dglacademy_study_completed_v3';
    const STORAGE_KEY_SESSION = '3dglacademy_study_session_v3';
    const CONSTRUCT_IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];

    function getConfig() {
        const cfg = global.GEOLOGYLAB_CONFIG || {};
        const gateFlag = typeof global.RESEARCH_GATE_ENABLED === 'boolean'
            ? global.RESEARCH_GATE_ENABLED
            : (typeof cfg.RESEARCH_GATE_ENABLED === 'boolean' ? cfg.RESEARCH_GATE_ENABLED : true);

        return {
            RESEARCH_GATE_ENABLED: gateFlag,
            TELEMETRY_ENDPOINT: cfg.STUDY_SESSION_ENDPOINT || cfg.TELEMETRY_ENDPOINT || 'https://www.3dgeologylab.com/api/study-session',
            TELEMETRY_LOCAL_FALLBACK: cfg.TELEMETRY_LOCAL_FALLBACK !== false,
            APP_VERSION: 'v4.3.0'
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

    function fnv1aHash(str) {
        let h = 0x811c9dc5;
        const s = String(str || '');
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 0x01000193);
        }
        return h >>> 0;
    }

    function createSeededRng(seedStr) {
        let a = fnv1aHash(seedStr) || 0x9e3779b9;
        return function () {
            a |= 0;
            a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    function generateGuestId() {
        const year = new Date().getFullYear();
        const bytes = new Uint8Array(3);
        if (global.crypto && global.crypto.getRandomValues) {
            global.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
        return `EXT-${year}-${hex}`;
    }

    function sanitizeAnonymousId(input) {
        const trimmed = String(input || '').trim().toUpperCase();
        if (!trimmed || trimmed.includes('@') || /\s/.test(trimmed)) return null;
        if (!/^[A-Z0-9._-]{3,48}$/.test(trimmed)) return null;
        return trimmed;
    }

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

    function emptyConstructScores() {
        return { C1: null, C2: null, C3: null, C4: null, C5: null, C6: null };
    }

    function createSessionManager() {
        const route = parseUrlRoute();
        let activeMs = 0;
        let lastActiveStart = null;
        let visibilityBound = false;

        const defaultState = () => ({
            schema_version: '3.0',
            app_name: '3DGLAcademy',
            app_version: 'v4.3.0',
            session_id: (global.crypto && global.crypto.randomUUID)
                ? global.crypto.randomUUID()
                : 'sess-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
            anonymous_student_id: null,
            cohort: 'open_guest',
            user_role: 'general_user',
            path_taken: 'full_test',
            variant_seed: null,
            gdpr_consent: {
                lab_and_research: false,
                open_science_publish: false
            },
            resume_count: 0,
            current_stage: 'onboarding',
            mode: route.mode,
            lang: route.lang || 'ro',
            research_gate_enabled: getConfig().RESEARCH_GATE_ENABLED,
            view_switch_2d_3d_count: 0,
            tutorial_steps: {
                step1_erosion: false,
                step2_sections: false,
                step3_stratigraphy: false,
                step4_symbols: false,
                step5_tasks: false
            },
            pre_test: {
                score: null,
                max_score: 18,
                constructs: emptyConstructScores(),
                answers: {},
                items: []
            },
            post_test: {
                score: null,
                max_score: 18,
                constructs: emptyConstructScores(),
                answers: {},
                items: []
            },
            task1: null, // Faulted & Eroded Dipping Strata
            task2: null, // Eroded Fold (Anticline vs. Syncline)
            challenges: [],
            sus_responses: [],
            sus_score: null,
            stages: {
                onboarding_completed: false,
                pretest_completed: false,
                tour_completed: false,
                tour_duration_ms: 0,
                challenge_completed: false,
                posttest_completed: false,
                sus_completed: false,
                sandbox_unlocked: !getConfig().RESEARCH_GATE_ENABLED
            },
            clickstream_events: [],
            started_at: Date.now()
        });

        let state = defaultState();

        function persistCheckpoint() {
            try {
                if (!global.localStorage) return;
                const snap = Object.assign({}, state, {
                    saved_active_ms: getActiveTimeMs()
                });
                global.localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify(snap));
            } catch (e) {}
        }

        function restoreCheckpoint() {
            try {
                if (!global.localStorage) return false;
                if (global.localStorage.getItem(STORAGE_KEY_GATE) === '1') {
                    state.stages.sandbox_unlocked = true;
                }
                const raw = global.localStorage.getItem(STORAGE_KEY_SESSION);
                if (!raw) return false;
                const parsed = JSON.parse(raw);
                if (!parsed || !parsed.anonymous_student_id || !parsed.stages || !parsed.stages.onboarding_completed) {
                    return false;
                }
                const def = defaultState();
                state = Object.assign(def, parsed);
                state.app_version = 'v4.3.0';
                state.tutorial_steps = Object.assign(def.tutorial_steps, parsed.tutorial_steps || {});
                state.pre_test = Object.assign(def.pre_test, parsed.pre_test || {});
                state.post_test = Object.assign(def.post_test, parsed.post_test || {});
                activeMs = Math.max(0, Number(parsed.saved_active_ms) || 0);
                state.resume_count = (Number(parsed.resume_count) || 0) + 1;
                if (route.lang) state.lang = route.lang;
                logEvent('session_resumed', `stage_${state.current_stage}_r${state.resume_count}`);
                persistCheckpoint();
                return true;
            } catch (e) {
                return false;
            }
        }

        function resetSession() {
            try {
                if (global.localStorage) {
                    global.localStorage.removeItem(STORAGE_KEY_SESSION);
                    global.localStorage.removeItem(STORAGE_KEY_GATE);
                }
            } catch (e) {}
            activeMs = 0;
            lastActiveStart = null;
            state = defaultState();
            return state;
        }

        function pauseTimer() {
            if (lastActiveStart !== null) {
                activeMs += Math.max(0, Date.now() - lastActiveStart);
                lastActiveStart = null;
                persistCheckpoint();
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
            global.addEventListener('pagehide', pauseTimer);
        }

        function getActiveTimeMs() {
            const liveDelta = lastActiveStart !== null ? Math.max(0, Date.now() - lastActiveStart) : 0;
            return Math.round(activeMs + liveDelta);
        }

        function logEvent(type, detail) {
            if (state.clickstream_events.length >= 400) return;
            state.clickstream_events.push({
                t: Date.now() - state.started_at,
                type: String(type || 'event').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40),
                detail: String(detail || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64)
            });
        }

        function startSession(opts) {
            const o = opts || {};
            const cleanId = sanitizeAnonymousId(o.anonymousId) || generateGuestId();
            const isReturningSameUser = (state.anonymous_student_id === cleanId && state.stages.onboarding_completed);

            if (!isReturningSameUser) {
                state.anonymous_student_id = cleanId;
                state.cohort = o.cohort || 'open_guest';
                state.user_role = o.userRole || (state.cohort === 'open_guest' ? 'general_user' : 'uaic_student');
                state.path_taken = o.pathTaken || 'full_test';
                state.variant_seed = fnv1aHash(`${cleanId}:${o.seedSalt || '3dgl-2026-v43'}`);
                state.gdpr_consent = {
                    lab_and_research: Boolean(o.consentLab),
                    open_science_publish: Boolean(o.consentPublish)
                };
                state.stages.onboarding_completed = true;
                state.current_stage = (state.path_taken === 'fast_track') ? 'lab_hud' : 'pretest';
            }
            if (o.lang === 'ro' || o.lang === 'en') state.lang = o.lang;

            bindVisibilityListeners();
            resumeTimer();
            logEvent('onboarding_complete', `${state.cohort}_${state.user_role}_${state.path_taken}`);
            persistCheckpoint();
            return state;
        }

        function setStage(stageName) {
            state.current_stage = stageName;
            persistCheckpoint();
        }

        function normalizeConstructs(constructScores) {
            const out = emptyConstructScores();
            CONSTRUCT_IDS.forEach(cid => {
                const v = constructScores && constructScores[cid];
                out[cid] = (typeof v === 'number' && Number.isFinite(v)) ? v : null;
            });
            return out;
        }

        function recordPreTest(score, maxScore, answers, constructScores, itemResponses) {
            state.pre_test = {
                score: Number(score),
                max_score: Number(maxScore) || 18,
                constructs: normalizeConstructs(constructScores),
                answers: Object.assign({}, answers || {}),
                items: Array.isArray(itemResponses) ? itemResponses.slice() : []
            };
            state.stages.pretest_completed = true;
            state.current_stage = 'lab_hud';
            logEvent('pretest_complete', `${score}_of_${maxScore || 18}`);
            persistCheckpoint();
        }

        function markTutorialStep(stepKey) {
            if (!state.tutorial_steps || !(stepKey in state.tutorial_steps)) return false;
            if (!state.tutorial_steps[stepKey]) {
                state.tutorial_steps[stepKey] = true;
                logEvent('tutorial_step', stepKey);
                persistCheckpoint();
                return true;
            }
            return false;
        }

        function completeGuidedTour(durationMs) {
            state.stages.tour_completed = true;
            state.stages.tour_duration_ms = Math.max(0, Math.round(Number(durationMs) || 0));
            logEvent('guided_tour_complete', String(Math.round(state.stages.tour_duration_ms / 1000)) + 's');
            persistCheckpoint();
        }

        function recordViewSwitch(fromView, toView) {
            state.view_switch_2d_3d_count += 1;
            logEvent('view_switch', `${fromView || '2d'}_to_${toView || '3d'}`);
            persistCheckpoint();
            return state.view_switch_2d_3d_count;
        }

        function recordChallengeResult(result) {
            const r = result || {};
            const entry = {
                challenge_id: String(r.challengeId || 'obs-3d-' + (state.challenges.length + 1)),
                regime_selected: r.regimeSelected ? String(r.regimeSelected) : null,
                regime_true: r.regimeTrue ? String(r.regimeTrue) : null,
                regime_correct: Boolean(r.regimeCorrect),
                dip_entered_deg: Number.isFinite(Number(r.dipEnteredDeg)) ? Number(r.dipEnteredDeg) : null,
                dip_true_deg: Number.isFinite(Number(r.dipTrueDeg)) ? Number(r.dipTrueDeg) : null,
                delta_theta_deg: Number.isFinite(Number(r.deltaThetaDeg))
                    ? Number(Math.abs(Number(r.deltaThetaDeg)).toFixed(2))
                    : null,
                depth_entered_m: Number.isFinite(Number(r.depthEnteredM)) ? Number(r.depthEnteredM) : null,
                depth_true_m: Number.isFinite(Number(r.depthTrueM)) ? Number(r.depthTrueM) : null,
                delta_z_m: Number.isFinite(Number(r.deltaZM))
                    ? Number(Math.abs(Number(r.deltaZM)).toFixed(2))
                    : null,
                fold_selected: r.foldSelected ? String(r.foldSelected) : null,
                fold_true: r.foldTrue ? String(r.foldTrue) : null,
                fold_correct: typeof r.foldCorrect === 'boolean' ? r.foldCorrect : null,
                fold_side: r.foldSide ? String(r.foldSide) : null,
                passed: Boolean(r.passed),
                attempts: Math.max(1, Math.round(Number(r.attempts) || 1))
            };
            state.task1 = {
                regime_selected: entry.regime_selected,
                regime_true: entry.regime_true,
                regime_correct: entry.regime_correct,
                dip_entered_deg: entry.dip_entered_deg,
                dip_true_deg: entry.dip_true_deg,
                task_dip_error_deg: entry.delta_theta_deg,
                depth_entered_m: entry.depth_entered_m,
                depth_true_m: entry.depth_true_m,
                task_depth_error_m: entry.delta_z_m
            };
            state.task2 = {
                fold_selected: entry.fold_selected,
                fold_true: entry.fold_true,
                fold_correct: entry.fold_correct,
                fold_side: entry.fold_side
            };
            state.challenges.push(entry);
            state.tutorial_steps.step5_tasks = true;
            state.stages.challenge_completed = true;
            state.current_stage = (state.path_taken === 'fast_track') ? 'sus' : 'posttest';
            logEvent('challenge_submit', `${entry.challenge_id}_dT${entry.delta_theta_deg}_dZ${entry.delta_z_m}_fold_${entry.fold_correct}`);
            persistCheckpoint();
            return entry;
        }

        function recordPostTest(score, maxScore, answers, constructScores, itemResponses) {
            state.post_test = {
                score: Number(score),
                max_score: Number(maxScore) || 18,
                constructs: normalizeConstructs(constructScores),
                answers: Object.assign({}, answers || {}),
                items: Array.isArray(itemResponses) ? itemResponses.slice() : []
            };
            state.stages.posttest_completed = true;
            state.current_stage = 'sus';
            logEvent('posttest_complete', `${score}_of_${maxScore || 18}`);
            persistCheckpoint();
        }

        function completeSusAndUnlock(responses) {
            const score = computeSusScore(responses);
            if (score !== null) {
                state.sus_responses = responses.map(Number);
                state.sus_score = score;
                state.stages.sus_completed = true;
            }
            state.stages.sandbox_unlocked = true;
            state.current_stage = 'done';
            try { global.localStorage && global.localStorage.setItem(STORAGE_KEY_GATE, '1'); } catch (e) {}
            logEvent('sus_complete_unlock', score !== null ? String(score) : 'skipped');
            persistCheckpoint();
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

        function computeLearningGain() {
            const pre = state.pre_test && state.pre_test.score;
            const post = state.post_test && state.post_test.score;
            const maxS = (state.pre_test && state.pre_test.max_score) || 18;
            if (typeof pre !== 'number' || typeof post !== 'number') {
                return { delta_score: null, normalized_gain: null };
            }
            const delta = Number((post - pre).toFixed(2));
            const denom = maxS - pre;
            const normGain = denom > 0 ? Number(((post - pre) / denom).toFixed(3)) : null;
            return { delta_score: delta, normalized_gain: normGain };
        }

        function buildPayload() {
            const activeTimeMs = getActiveTimeMs();
            const gain = computeLearningGain();
            const cPre = (state.pre_test && state.pre_test.constructs) || emptyConstructScores();
            const cPost = (state.post_test && state.post_test.constructs) || emptyConstructScores();
            const itemResponsesObj = {
                pre: (state.pre_test && Array.isArray(state.pre_test.items)) ? state.pre_test.items : [],
                post: (state.post_test && Array.isArray(state.post_test.items)) ? state.post_test.items : []
            };
            const lastDipErr = state.task1 && typeof state.task1.task_dip_error_deg === 'number'
                ? state.task1.task_dip_error_deg
                : getMeanMetric('delta_theta_deg');
            const lastDepthErr = state.task1 && typeof state.task1.task_depth_error_m === 'number'
                ? state.task1.task_depth_error_m
                : getMeanMetric('delta_z_m');

            return {
                schema_version: state.schema_version,
                app_name: state.app_name,
                app_version: 'v4.3.0',
                anonymous_student_id: state.anonymous_student_id || generateGuestId(),
                session_id: state.session_id,
                cohort: state.cohort,
                user_role: state.user_role,
                path_taken: state.path_taken,
                variant_seed: state.variant_seed,
                gdpr_consent: Object.assign({}, state.gdpr_consent),
                resume_count: state.resume_count,
                mode: state.mode,
                lang: state.lang,
                research_gate_enabled: getConfig().RESEARCH_GATE_ENABLED,
                active_time_on_task_ms: activeTimeMs,
                active_time_on_task_s: Number((activeTimeMs / 1000).toFixed(2)),
                view_switch_2d_3d_count: state.view_switch_2d_3d_count,

                // Top-level v4.3.0 Q1 psychometric & 3D task fields (ready for POST /api/study-session & D1)
                pre_score: state.pre_test.score,
                post_score: state.post_test.score,
                max_score: 18,
                delta_score: gain.delta_score,
                normalized_gain: gain.normalized_gain,
                c1_pre: cPre.C1,
                c2_pre: cPre.C2,
                c3_pre: cPre.C3,
                c4_pre: cPre.C4,
                c5_pre: cPre.C5,
                c6_pre: cPre.C6,
                c1_post: cPost.C1,
                c2_post: cPost.C2,
                c3_post: cPost.C3,
                c4_post: cPost.C4,
                c5_post: cPost.C5,
                c6_post: cPost.C6,
                item_responses_json: JSON.stringify(itemResponsesObj),
                task_dip_error_deg: lastDipErr,
                task_depth_error_m: lastDepthErr,
                task1_fault_correct: state.task1 ? state.task1.regime_correct : null,
                task2_fold_correct: state.task2 ? state.task2.fold_correct : null,
                task2_fold_selected: state.task2 ? state.task2.fold_selected : null,
                task2_fold_true: state.task2 ? state.task2.fold_true : null,

                // Structured nested blocks (backward-compatible with v4.2.0 consumers)
                assessment: {
                    pre_score: state.pre_test.score,
                    post_score: state.post_test.score,
                    max_score: 18,
                    delta_score: gain.delta_score,
                    normalized_gain: gain.normalized_gain,
                    constructs_pre: Object.assign({}, cPre),
                    constructs_post: Object.assign({}, cPost),
                    pre_answers: Object.assign({}, state.pre_test.answers),
                    post_answers: Object.assign({}, state.post_test.answers),
                    item_responses: itemResponsesObj,
                    tutorial_steps: Object.assign({}, state.tutorial_steps)
                },
                geometric_error: {
                    task_dip_error_deg: lastDipErr,
                    task_depth_error_m: lastDepthErr,
                    delta_theta_deg: lastDipErr,
                    delta_z_m: lastDepthErr,
                    task1: state.task1 ? Object.assign({}, state.task1) : null,
                    task2: state.task2 ? Object.assign({}, state.task2) : null,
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
            const fname = `3dgl-academy-v430-telemetry-${payload.anonymous_student_id}.json`;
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
                'cohort',
                'user_role',
                'path_taken',
                'variant_seed',
                'gdpr_lab_research',
                'gdpr_open_publish',
                'resume_count',
                'mode',
                'lang',
                'app_version',
                'active_time_on_task_s',
                'view_switch_2d_3d_count',
                'pre_score',
                'post_score',
                'max_score',
                'delta_score',
                'normalized_gain',
                'c1_pre', 'c2_pre', 'c3_pre', 'c4_pre', 'c5_pre', 'c6_pre',
                'c1_post', 'c2_post', 'c3_post', 'c4_post', 'c5_post', 'c6_post',
                'task_dip_error_deg',
                'task_depth_error_m',
                'task1_fault_correct',
                'task2_fold_correct',
                'task2_fold_selected',
                'task2_fold_true',
                'sus_score',
                'tour_completed',
                'challenge_completed',
                'sus_completed',
                'item_responses_json',
                'client_timestamp'
            ];
            const values = [
                p.session_id,
                p.anonymous_student_id,
                p.cohort,
                p.user_role,
                p.path_taken,
                p.variant_seed,
                p.gdpr_consent.lab_and_research,
                p.gdpr_consent.open_science_publish,
                p.resume_count,
                p.mode,
                p.lang,
                p.app_version,
                p.active_time_on_task_s,
                p.view_switch_2d_3d_count,
                p.pre_score,
                p.post_score,
                p.max_score,
                p.delta_score,
                p.normalized_gain,
                p.c1_pre, p.c2_pre, p.c3_pre, p.c4_pre, p.c5_pre, p.c6_pre,
                p.c1_post, p.c2_post, p.c3_post, p.c4_post, p.c5_post, p.c6_post,
                p.task_dip_error_deg,
                p.task_depth_error_m,
                p.task1_fault_correct,
                p.task2_fold_correct,
                p.task2_fold_selected,
                p.task2_fold_true,
                p.sus_score,
                p.stages.tour_completed,
                p.stages.challenge_completed,
                p.stages.sus_completed,
                p.item_responses_json,
                p.client_timestamp
            ];
            const csv = headers.join(',') + '\n' + values.map(csvEscape).join(',') + '\n';
            const fname = `3dgl-academy-v430-telemetry-${p.anonymous_student_id}.csv`;
            triggerDownload(fname, csv, 'text/csv;charset=utf-8');
            return csv;
        }

        const wasRestored = restoreCheckpoint();
        if (wasRestored) {
            bindVisibilityListeners();
            resumeTimer();
        }

        return {
            route: route,
            CONSTRUCT_IDS: CONSTRUCT_IDS,
            wasRestored: () => wasRestored,
            getState: () => state,
            isStudyModeRoute: () => route.isStudyMode,
            isResearchGateEnabled: () => getConfig().RESEARCH_GATE_ENABLED,
            isSandboxUnlocked: isSandboxUnlocked,
            fnv1aHash: fnv1aHash,
            createSeededRng: createSeededRng,
            generateGuestId: generateGuestId,
            sanitizeAnonymousId: sanitizeAnonymousId,
            computeSusScore: computeSusScore,
            startSession: startSession,
            setStage: setStage,
            recordPreTest: recordPreTest,
            markTutorialStep: markTutorialStep,
            completeGuidedTour: completeGuidedTour,
            recordViewSwitch: recordViewSwitch,
            recordChallengeResult: recordChallengeResult,
            recordPostTest: recordPostTest,
            completeSusAndUnlock: completeSusAndUnlock,
            resetSession: resetSession,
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
