'use client';

import { Check, Download, Link2, Share2 } from 'lucide-react';

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { useCopy } from '@/components/app/use-copy';
import { track } from '@/lib/analytics';

const noop = () => () => undefined;

/** GA4's recommended share event, one per button. */
const shared = (method: string) => track('share', { method, content_type: 'github_wrapped' });

const button =
	'inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none';

/**
 * Copy, native share and one-tap posts to X and LinkedIn for a wrapped page, plus the share image itself: share
 * intents only unfurl the link, so downloading (or, on phones, sharing) the image is how it gets attached to a post.
 */
export function ShareActions({
	url,
	text,
	imageUrl,
	imageName,
}: {
	url: string;
	text: string;
	imageUrl: string;
	imageName: string;
}) {
	const { copied, copy } = useCopy();
	// False on the server and through hydration, so the markup matches; the button appears where the browser can share.
	const canShare = useSyncExternalStore(
		noop,
		() => 'share' in navigator,
		() => false,
	);
	// Fetched ahead of the tap: the share sheet must open straight from the click, and browsers (Safari especially)
	// refuse navigator.share() after an awaited download. Touch devices that can share files fetch it up front, since a
	// tap gives no warning; elsewhere it's fetched when the pointer or focus reaches the button, well before the click.
	const image = useRef<Promise<File | null> | null>(null);
	const file = useRef<File | null>(null);
	const prefetch = useCallback(() => {
		image.current ??= fetch(imageUrl)
			.then((response) => (response.ok ? response.blob() : null))
			.then((blob) => (file.current = blob ? new File([blob], imageName, { type: 'image/png' }) : null))
			.catch(() => null);
	}, [imageUrl, imageName]);
	useEffect(() => {
		const probe = new File([], imageName, { type: 'image/png' });
		if (canShare && matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [probe] })) prefetch();
	}, [canShare, imageName, prefetch]);

	const share = () => {
		const ready = file.current;
		const withImage = ready && navigator.canShare?.({ files: [ready] });
		navigator
			// Some share targets drop `url` when files are attached, so the link rides in the text too.
			.share(
				withImage
					? { title: 'GitHub Wrapped', text: `${text} ${url}`, files: [ready] }
					: { title: 'GitHub Wrapped', text, url },
			)
			// Counted once it went through, not when the sheet was dismissed.
			.then(() => shared('native'))
			.catch((error: unknown) => {
				// Dismissing the sheet is an AbortError; anything else (blocked, unsupported target) copies the link instead.
				if (!(error instanceof DOMException && error.name === 'AbortError')) copy(url);
			});
	};
	const x = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
	const linkedin = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`;

	return (
		<div className="flex flex-wrap items-center gap-3">
			<button
				type="button"
				onClick={() => {
					shared('copy_link');
					copy(url);
				}}
				className={`${button} bg-primary text-primary-foreground hover:bg-primary/90`}
			>
				{copied ? <Check className="size-4" /> : <Link2 className="size-4" />}
				{copied ? 'Link copied' : 'Copy link'}
			</button>
			<a
				href={x}
				onClick={() => shared('x')}
				target="_blank"
				rel="noreferrer"
				className={`${button} bg-foreground text-background hover:bg-foreground/85`}
			>
				Post on X
			</a>
			<a
				href={linkedin}
				onClick={() => shared('linkedin')}
				target="_blank"
				rel="noreferrer"
				className={`${button} shadow-[inset_0_0_0_1px_var(--input)] hover:bg-accent`}
			>
				Share on LinkedIn
			</a>
			<a
				href={imageUrl}
				download={imageName}
				onClick={() => shared('download_image')}
				className={`${button} shadow-[inset_0_0_0_1px_var(--input)] hover:bg-accent`}
			>
				<Download className="size-4" /> Download image
			</a>
			{canShare ? (
				<button
					type="button"
					onClick={share}
					onPointerEnter={prefetch}
					onFocus={prefetch}
					className={`${button} shadow-[inset_0_0_0_1px_var(--input)] hover:bg-accent`}
				>
					<Share2 className="size-4" /> More
				</button>
			) : null}
		</div>
	);
}
