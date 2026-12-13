/**
 * Shared site & 3DGLAcademy integration configuration for www.3dgeologylab.com
 *
 * Naming convention:
 * - UI headers, titles, page copy, citations: "3DGLAcademy" (CamelCase)
 * - Visual logo lockup (./3dgl-academy-logo.svg): "3DGL Academy"
 * - All URLs, folder paths, and repo slugs: strictly lowercase
 *   (e.g. 3dgl-academy, /academy, academy.3dgeologylab.com)
 *
 * Zero secrets or API keys belong in this file.
 */
(function (global) {
    'use strict';

    // Global research gate toggle for university lab trials vs. public open access:
    // - true  => require Study Mode completion before unlocking Free Sandbox Mode
    // - false => open public access to Free Sandbox Mode immediately
    const RESEARCH_GATE_ENABLED = true;

    const CANONICAL_ORIGIN = 'https://www.3dgeologylab.com';

    // Switch between 'subdomain' (academy.3dgeologylab.com) and 'subpath' (./academy/)
    // without editing HTML links or simulator asset paths.
    const ACADEMY_MOUNT_MODE = 'subdomain';
    const ACADEMY_SUBDOMAIN_URL = 'https://academy.3dgeologylab.com';
    const ACADEMY_SUBPATH_URL = './academy/';
    const ACADEMY_CANONICAL_PATH = 'https://www.3dgeologylab.com/academy';

    function resolveAcademyBaseUrl() {
        return ACADEMY_MOUNT_MODE === 'subpath'
            ? ACADEMY_SUBPATH_URL
            : ACADEMY_SUBDOMAIN_URL;
    }

    function resolveTelemetryEndpoint() {
        try {
            const origin = global.location && global.location.origin;
            if (origin === CANONICAL_ORIGIN || origin === 'http://localhost:8788' || origin === 'http://127.0.0.1:8788') {
                return '/api/telemetry';
            }
        } catch (e) {}
        return CANONICAL_ORIGIN + '/api/telemetry';
    }

    function getAcademyUrl(options) {
        const opts = options || {};
        const base = resolveAcademyBaseUrl().replace(/\/+$/, '');
        const params = new URLSearchParams();
        if (opts.mode) params.set('mode', String(opts.mode).toLowerCase());
        if (opts.lang === 'ro' || opts.lang === 'en') params.set('lang', opts.lang);
        if (opts.module) params.set('module', String(opts.module).toLowerCase());
        const qs = params.toString();
        return base + '/' + (qs ? '?' + qs : '');
    }

    const config = Object.freeze({
        APP_NAME: '3DGLAcademy',
        APP_VERSION: 'v4.3.0',
        VISUAL_LOGO_LABEL: '3DGL Academy',
        REPO_SLUG: '3dgl-academy',
        CANONICAL_ORIGIN: CANONICAL_ORIGIN,
        ACADEMY_MOUNT_MODE: ACADEMY_MOUNT_MODE,
        ACADEMY_SUBDOMAIN_URL: ACADEMY_SUBDOMAIN_URL,
        ACADEMY_SUBPATH_URL: ACADEMY_SUBPATH_URL,
        ACADEMY_CANONICAL_PATH: ACADEMY_CANONICAL_PATH,
        ACADEMY_URL: resolveAcademyBaseUrl(),
        STUDY_MODE_PATH: '/academy/?mode=study',
        RESEARCH_GATE_ENABLED: RESEARCH_GATE_ENABLED,
        TELEMETRY_ENDPOINT: resolveTelemetryEndpoint(),
        TELEMETRY_LOCAL_FALLBACK: true,
        getAcademyUrl: getAcademyUrl
    });

    // Expose both structured config and top-level flag requested for simulator scripts
    global.GEOLOGYLAB_CONFIG = config;
    global.RESEARCH_GATE_ENABLED = RESEARCH_GATE_ENABLED;
})(typeof window !== 'undefined' ? window : globalThis);
