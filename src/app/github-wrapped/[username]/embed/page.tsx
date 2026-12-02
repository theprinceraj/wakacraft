import { headers } from 'next/headers';
import { connection } from 'next/server';
import { Suspense } from 'react';

import { SKYLINE_COLORS as S } from '@/components/github-wrapped/skyline';
import { SkylineEmbed } from '@/components/github-wrapped/skyline-embed';
import { clientIp } from '@/lib/http/client-ip';
import { connectMongo } from '@/lib/mongo/connection';
import { PUBLIC_ORIGIN } from '@/lib/public-origin';
import { loginFromSegment, yearFromQuery } from '@/server/github-wrapped/github-wrapped.request.dto';
import { githubWrappedService } from '@/server/github-wrapped/github-wrapped.service';

import type { Metadata } from 'next';

/**
 * The interactive skyline that X's player card frames inside a post (see the wrapped page's metadata). Kept to the
 * scene alone: no site chrome, nothing to scroll. next.config.ts lets x.com frame this route.
 */

export const metadata: Metadata = { title: 'GitHub Wrapped skyline', robots: { index: false } };

type Props = PageProps<'/github-wrapped/[username]/embed'>;

export default function SkylineEmbedPage({ params, searchParams }: Props) {
	return (
		<main
			className="relative h-dvh w-full overflow-hidden"
			// Above the scene when the frame is taller than 16:9; the scene draws its own sky and street to the sides.
			style={{ background: S.skyTop }}
		>
			<Suspense fallback={null}>
				<Embed params={params} searchParams={searchParams} />
			</Suspense>
		</main>
	);
}

function Message({ children, href }: { children: React.ReactNode; href: string }) {
	return (
		<div className="flex size-full flex-col items-center justify-center gap-4 p-6 text-center text-[#d9dcea]">
			<p className="max-w-sm text-lg">{children}</p>
			<a
				href={href}
				target="_blank"
				rel="noreferrer"
				className="rounded-full bg-[#ff9a3d] px-5 py-2.5 text-sm font-semibold text-[#1a1206] hover:bg-[#ffb066]"
			>
				Open GitHub Wrapped ↗
			</a>
		</div>
	);
}

async function Embed({ params, searchParams }: Pick<Props, 'params' | 'searchParams'>) {
	const login = loginFromSegment((await params).username);
	const fallback = `${PUBLIC_ORIGIN}/github-wrapped`;
	if (!login) return <Message href={fallback}>That isn&apos;t a GitHub username.</Message>;
	await connection();
	const year = githubWrappedService.clampYear(yearFromQuery((await searchParams).year));
	const pageUrlFor = (name: string) =>
		`${PUBLIC_ORIGIN}/github-wrapped/${name}${year === githubWrappedService.currentYear() ? '' : `?year=${year}`}`;

	let result;
	try {
		await connectMongo();
		// Counted like the page: every view of a post loads this from the viewer's own IP.
		await githubWrappedService.consumeRateLimit(clientIp(await headers()));
		result = await githubWrappedService.get(login, year);
	} catch {
		return (
			<Message href={pageUrlFor(login)}>This skyline is taking a breather. Open the full Wrapped instead.</Message>
		);
	}
	if (result.status === 'not_found') return <Message href={fallback}>No GitHub user called @{login}.</Message>;

	const w = result.wrapped;
	return (
		<SkylineEmbed
			login={w.login}
			year={w.year}
			total={w.total}
			avatarUrl={w.avatarUrl}
			archetype={w.archetype.title}
			streak={w.longestStreak?.days ?? 0}
			days={w.days}
			pageUrl={pageUrlFor(w.login)}
		/>
	);
}
