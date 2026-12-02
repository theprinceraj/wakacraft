'use client';

import Link from 'next/link';
import Script from 'next/script';

import { useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { inFrame, readConsent, setConsent, subscribeConsent } from '@/lib/analytics';

const noop = () => () => undefined;

/** gtag.js, loaded only in a top-level window: never inside the X player frame, whose viewers can't see the banner. */
export function AnalyticsScript({ id }: { id: string }) {
	const topLevel = useSyncExternalStore(
		noop,
		() => !inFrame(),
		() => false,
	);
	return topLevel ? (
		<Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="afterInteractive" />
	) : null;
}

/**
 * Asks once whether Google Analytics may use cookies. Hidden on the server and through hydration (the choice lives
 * in localStorage), and inside frames: the GitHub Wrapped skyline plays inside X posts, where a banner would be noise.
 */
export function ConsentBanner() {
	const open = useSyncExternalStore(
		subscribeConsent,
		() => !inFrame() && readConsent() === null,
		() => false,
	);
	if (!open) return null;

	return (
		<div
			role="region"
			aria-labelledby="consent-title"
			className="fixed inset-x-3 bottom-3 z-50 rounded-2xl bg-card p-4 text-sm shadow-[0_12px_40px_-12px_rgb(0_0_0/0.35),inset_0_0_0_1px_var(--border)] sm:right-auto sm:left-4 sm:max-w-sm"
		>
			<h2 id="consent-title" className="font-semibold">
				Analytics cookies
			</h2>
			<p className="mt-1 leading-relaxed text-muted-foreground">
				May we use Google Analytics cookies to see which pages people visit? No ads, and nothing is shared for
				advertising.{' '}
				<Link href="/privacy#analytics" className="font-medium text-foreground underline underline-offset-4">
					Privacy
				</Link>
			</p>
			<div className="mt-3 flex justify-end gap-2">
				<Button variant="outline" size="sm" onClick={() => setConsent('denied')}>
					No thanks
				</Button>
				<Button size="sm" onClick={() => setConsent('granted')}>
					Allow
				</Button>
			</div>
		</div>
	);
}

/** On the privacy page: shows the current choice and lets the visitor change it. */
export function ConsentChoice() {
	const consent = useSyncExternalStore(subscribeConsent, readConsent, () => null);
	const label = consent === 'granted' ? 'allowed' : consent === 'denied' ? 'declined' : 'not chosen yet';

	return (
		<span className="inline-flex flex-wrap items-center gap-2">
			Your choice in this browser: <b className="font-semibold">{label}</b>.
			<Button variant="outline" size="sm" onClick={() => setConsent(consent === 'granted' ? 'denied' : 'granted')}>
				{consent === 'granted' ? 'Turn off analytics cookies' : 'Allow analytics cookies'}
			</Button>
		</span>
	);
}
