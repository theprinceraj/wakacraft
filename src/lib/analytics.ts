/**
 * Google Analytics 4 with Consent Mode v2. Off unless NEXT_PUBLIC_GA_MEASUREMENT_ID is set, so self-hosted copies
 * and local development send nothing. Until a visitor accepts, every consent signal is denied: gtag stores nothing on
 * the device and sends only cookieless pings. Ads signals and Google Signals are never on; wakacraft runs no ads.
 * Nothing loads inside frames: the GitHub Wrapped skyline plays inside X posts, whose viewers never see the banner.
 */

declare global {
	interface Window {
		dataLayer?: unknown[];
		gtag?: (...args: unknown[]) => void;
	}
}

const configuredId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim();
/** Validated, since it's written into an inline script and a URL. */
export const GA_MEASUREMENT_ID = configuredId && /^G-[A-Z0-9]+$/.test(configuredId) ? configuredId : null;

/** localStorage key holding the visitor's choice: 'granted' or 'denied'. Absent until they choose. */
export const CONSENT_KEY = 'analytics-consent';
const CONSENT_EVENT = 'analytics-consent-change';

export type Consent = 'granted' | 'denied';

/**
 * Runs in <head> before gtag.js loads (rendered by the root layout), so the consent defaults are queued ahead of
 * the first hit. A visitor who accepted earlier starts granted.
 */
export const gaBootstrapScript = (id: string) => `(() => {
	if (window.self !== window.top) return;
	window.dataLayer = window.dataLayer || [];
	window.gtag = function gtag() { window.dataLayer.push(arguments); };
	let stored = null;
	try { stored = localStorage.getItem('${CONSENT_KEY}'); } catch {}
	gtag('consent', 'default', {
		ad_storage: 'denied',
		ad_user_data: 'denied',
		ad_personalization: 'denied',
		analytics_storage: stored === 'granted' ? 'granted' : 'denied',
	});
	gtag('js', new Date());
	gtag('config', '${id}', { allow_google_signals: false, allow_ad_personalization_signals: false });
	// A choice made in another tab applies here too, so withdrawing consent there stops this tab writing cookies.
	window.addEventListener('storage', (event) => {
		if (event.key !== '${CONSENT_KEY}') return;
		gtag('consent', 'update', { analytics_storage: event.newValue === 'granted' ? 'granted' : 'denied' });
	});
})();`;

/** The choice when storage is blocked, so it still holds (and the banner closes) for the rest of the visit. */
let memoryConsent: Consent | null = null;

/** The stored choice, or null before the visitor has made one. */
export function readConsent(): Consent | null {
	try {
		const value = localStorage.getItem(CONSENT_KEY);
		return value === 'granted' || value === 'denied' ? value : memoryConsent;
	} catch {
		return memoryConsent;
	}
}

/** Records the choice (null forgets it, so the banner asks again) and tells gtag straight away. */
export function setConsent(consent: Consent | null) {
	memoryConsent = consent;
	try {
		if (consent) localStorage.setItem(CONSENT_KEY, consent);
		else localStorage.removeItem(CONSENT_KEY);
	} catch {
		// Storage blocked: memoryConsent keeps the choice for this visit.
	}
	window.gtag?.('consent', 'update', { analytics_storage: consent === 'granted' ? 'granted' : 'denied' });
	if (consent !== 'granted') clearAnalyticsCookies();
	window.dispatchEvent(new Event(CONSENT_EVENT));
}

/** Withdrawing consent also removes the cookies gtag set while it was granted (_ga, _ga_<id>). */
function clearAnalyticsCookies() {
	const host = location.hostname;
	// gtag writes them on the top-most domain it can (e.g. .wakacraft.tech), so try each level.
	const domains = host.split('.').map((_, index, parts) => parts.slice(index).join('.'));
	for (const cookie of document.cookie.split('; ')) {
		const name = cookie.split('=')[0];
		if (name !== '_ga' && !name.startsWith('_ga_')) continue;
		for (const domain of ['', ...domains]) {
			document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ''}`;
		}
	}
}

/** For useSyncExternalStore: fires when the choice changes in this tab or another. */
export function subscribeConsent(onChange: () => void) {
	window.addEventListener(CONSENT_EVENT, onChange);
	window.addEventListener('storage', onChange);
	return () => {
		window.removeEventListener(CONSENT_EVENT, onChange);
		window.removeEventListener('storage', onChange);
	};
}

/** True inside an iframe (e.g. the skyline player in an X post), where analytics stays off. */
export const inFrame = () => window.self !== window.top;

/** A GA4 event; a no-op when analytics is off. */
export function track(event: string, params?: Record<string, string | number>) {
	window.gtag?.('event', event, params);
}
