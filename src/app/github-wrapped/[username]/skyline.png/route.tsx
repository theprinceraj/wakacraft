import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { headers } from 'next/headers';
import { ImageResponse } from 'next/og';
import { connection } from 'next/server';

import {
	SKYLINE_COLORS as S,
	skylineScene,
	skylineSeed,
	skylineStars,
	skylineWeeks,
} from '@/components/github-wrapped/skyline';
import { clientIp } from '@/lib/http/client-ip';
import { connectMongo } from '@/lib/mongo/connection';
import { PUBLIC_HOST } from '@/lib/public-origin';
import { loginFromSegment, yearFromQuery } from '@/server/github-wrapped/github-wrapped.request.dto';
import { githubWrappedService } from '@/server/github-wrapped/github-wrapped.service';

import type { GithubWrapped } from '@/server/github-wrapped/derive';

/** The share image: link previews, the player card's fallback, and the page's Download image button. */
const WIDTH = 1200;
const HEIGHT = 630;
const CITY_HEIGHT = 360;

// Hex equivalents of the light theme tokens in globals.css (ImageResponse can't read CSS variables).
const CREAM = '#fefdf7';
const INK = '#131b34';
const MUTED = '#515869';
const EMBER = '#ea6300';

// Geist, as on the site; next/og only bundles a regular weight. Read once: fonts don't depend on the request.
// Literal paths, so the build's file tracing ships the fonts with this route.
const [geistMedium, geistBold, geistExtraBold] = await Promise.all([
	readFile(join(process.cwd(), 'src/assets/fonts/Geist-500.ttf')),
	readFile(join(process.cwd(), 'src/assets/fonts/Geist-700.ttf')),
	readFile(join(process.cwd(), 'src/assets/fonts/Geist-800.ttf')),
]);
const FONTS = [
	{ name: 'Geist', data: geistMedium, weight: 400 as const, style: 'normal' as const },
	{ name: 'Geist', data: geistBold, weight: 700 as const, style: 'normal' as const },
	{ name: 'Geist', data: geistExtraBold, weight: 800 as const, style: 'normal' as const },
];

/**
 * The avatar as a data URL, fetched here rather than by next/og mid-render, where a slow or failed avatar would
 * fail the whole image. Null when it can't be had: the moon is then just glow.
 */
async function avatarData(url: string): Promise<string | null> {
	try {
		// 208px is twice the drawn size: sharp, and far smaller than GitHub's default.
		const sized = new URL(url);
		sized.searchParams.set('s', '208');
		const response = await fetch(sized, { signal: AbortSignal.timeout(3000) });
		const type = response.headers.get('content-type') ?? '';
		// An error page served with 200 would fail the render, so only images get through.
		if (!response.ok || !type.startsWith('image/')) return null;
		const body = await response.arrayBuffer();
		return body.byteLength > 1_000_000 ? null : `data:${type};base64,${Buffer.from(body).toString('base64')}`;
	} catch {
		return null;
	}
}

/** The wrapped, or null for a missing user or any error, so an image always renders. */
async function load(segment: string, year: string | null): Promise<GithubWrapped | null> {
	try {
		const login = loginFromSegment(segment);
		if (!login) return null;
		await Promise.all([connection(), connectMongo()]);
		// Counted like the page: an uncached image spends GitHub quota just the same.
		await githubWrappedService.consumeRateLimit(clientIp(await headers()));
		const result = await githubWrappedService.get(login, yearFromQuery(year));
		return result.status === 'ok' ? result.wrapped : null;
	} catch {
		return null;
	}
}

const shortDay = (date: string) =>
	new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Shrinks text that would run past `maxChars` at `base` px, so long logins still fit. */
const fit = (text: string, base: number, maxChars: number) =>
	text.length <= maxChars ? base : Math.max(Math.round(base * 0.55), Math.round((base * maxChars) / text.length));

function Skyline({ w, avatar }: { w: GithubWrapped; avatar: string | null }) {
	const seed = skylineSeed(w.login.toLowerCase());
	const weeks = skylineWeeks(w.days, w.year);
	const scene = skylineScene(weeks, {
		width: WIDTH,
		height: CITY_HEIGHT,
		maxBuilding: 230,
		ground: 22,
		seed,
	});
	const peak = scene.peak >= 0 ? scene.buildings[scene.peak] : null;
	const peakWeek = scene.peak >= 0 ? weeks[scene.peak] : null;
	const peakX = peak ? peak.x + peak.width / 2 : 0;
	const flip = peakX > WIDTH - 260;
	const handle = `@${w.login}`;
	const cityTop = HEIGHT - CITY_HEIGHT;

	return (
		<div
			style={{
				width: '100%',
				height: '100%',
				display: 'flex',
				position: 'relative',
				fontFamily: 'Geist',
				color: CREAM,
				background: `linear-gradient(180deg, ${S.skyTop} 0%, ${S.skyMid} 48%, ${S.skyLow} 78%, ${S.horizon} 100%)`,
			}}
		>
			<svg
				width={WIDTH}
				height={HEIGHT}
				viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
				style={{ position: 'absolute', left: 0, top: 0 }}
			>
				<defs>
					<linearGradient id="building" x1="0" y1="0" x2="0" y2="1">
						<stop offset="0" stopColor={S.buildingTop} />
						<stop offset="1" stopColor={S.buildingBottom} />
					</linearGradient>
					<linearGradient id="peak" x1="0" y1="0" x2="0" y2="1">
						<stop offset="0" stopColor={S.peakTop} />
						<stop offset="1" stopColor={S.peakBottom} />
					</linearGradient>
				</defs>
				{skylineStars(seed, WIDTH, 300, 70).map((star, index) => (
					<circle key={index} cx={star.x} cy={star.y} r={star.r} fill="#ffffff" opacity={star.opacity} />
				))}
				<g transform={`translate(0 ${cityTop})`}>
					<path d={scene.far} fill={S.far} opacity={0.55} />
					{scene.buildings.map((building, index) => (
						<g key={index}>
							<rect
								x={building.x}
								y={building.y}
								width={building.width}
								height={building.height}
								fill={building.peak ? 'url(#peak)' : 'url(#building)'}
								opacity={building.future ? 0.5 : 1}
							/>
							{building.windows.map((window, windowIndex) => (
								<rect
									key={windowIndex}
									x={window.x}
									y={window.y}
									width={window.width}
									height={window.height}
									fill={window.color}
									opacity={window.opacity}
								/>
							))}
						</g>
					))}
					{peak ? (
						<g>
							<rect x={peakX - 1} y={peak.y - 26} width={2} height={26} fill={S.ember} />
							<circle cx={peakX} cy={peak.y - 28} r={14} fill={S.ember} opacity={0.35} />
							<circle cx={peakX} cy={peak.y - 28} r={4} fill="#ffffff" />
						</g>
					) : null}
					<rect x={0} y={scene.groundY} width={WIDTH} height={CITY_HEIGHT - scene.groundY} fill={S.ground} />
				</g>
			</svg>

			{avatar ? (
				// eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img
				<img
					src={avatar}
					width={104}
					height={104}
					alt=""
					style={{
						position: 'absolute',
						right: 86,
						top: 58,
						borderRadius: 52,
						boxShadow: '0 0 0 6px rgba(255,236,210,0.12), 0 0 70px 18px rgba(255,190,130,0.28)',
					}}
				/>
			) : (
				<div
					style={{
						position: 'absolute',
						right: 86,
						top: 58,
						width: 104,
						height: 104,
						borderRadius: 52,
						background: 'rgba(255,236,210,0.85)',
						boxShadow: '0 0 0 6px rgba(255,236,210,0.12), 0 0 70px 18px rgba(255,190,130,0.28)',
					}}
				/>
			)}
			<div
				style={{
					position: 'absolute',
					right: 64,
					top: 196,
					display: 'flex',
					flexDirection: 'column',
					alignItems: 'flex-end',
					fontSize: 18,
					lineHeight: 1.5,
					color: S.quiet,
				}}
			>
				<div style={{ display: 'flex' }}>{w.archetype.title}</div>
				<div style={{ display: 'flex' }}>{`${w.longestStreak?.days ?? 0}-day streak`}</div>
				<div style={{ display: 'flex' }}>{PUBLIC_HOST}</div>
			</div>

			<div style={{ position: 'absolute', left: 64, top: 52, display: 'flex', flexDirection: 'column' }}>
				<div style={{ display: 'flex', fontSize: 20, fontWeight: 700, letterSpacing: 3, color: S.ember }}>
					{`GITHUB WRAPPED ${w.year}`}
				</div>
				<div
					style={{ display: 'flex', fontSize: fit(handle, 32, 22), fontWeight: 700, marginTop: 12, color: '#d9dcea' }}
				>
					{`${handle} built`}
				</div>
				<div style={{ display: 'flex', alignItems: 'flex-end', marginTop: 4 }}>
					<div style={{ display: 'flex', fontSize: 124, fontWeight: 800, letterSpacing: -6, lineHeight: 1 }}>
						{w.total.toLocaleString('en-US')}
					</div>
					<div
						style={{
							display: 'flex',
							flexDirection: 'column',
							fontSize: 26,
							lineHeight: 1.25,
							color: S.mist,
							marginLeft: 20,
							marginBottom: 14,
						}}
					>
						<div style={{ display: 'flex' }}>{w.total === 1 ? 'contribution,' : 'contributions,'}</div>
						<div style={{ display: 'flex' }}>one floor at a time.</div>
					</div>
				</div>
			</div>

			{peak && peakWeek ? (
				<div
					style={{
						position: 'absolute',
						left: flip ? peakX - 238 : peakX + 18,
						top: cityTop + peak.y - 38,
						width: 220,
						display: 'flex',
						justifyContent: flip ? 'flex-end' : 'flex-start',
						fontSize: 14,
						fontWeight: 700,
						letterSpacing: 1.2,
						color: S.label,
					}}
				>
					{`PEAK WEEK · ${shortDay(peakWeek.start).toUpperCase()} · ${peakWeek.total.toLocaleString('en-US')}`}
				</div>
			) : null}

			<div
				style={{
					position: 'absolute',
					left: 0,
					right: 0,
					bottom: 4,
					display: 'flex',
					fontSize: 11,
					color: S.groundText,
				}}
			>
				{scene.months.map((month) => (
					<div key={month.label} style={{ position: 'absolute', left: month.x + 10, bottom: 0, display: 'flex' }}>
						{month.label}
					</div>
				))}
			</div>
		</div>
	);
}

function Fallback() {
	return (
		<div
			style={{
				width: '100%',
				height: '100%',
				display: 'flex',
				flexDirection: 'column',
				justifyContent: 'space-between',
				background: CREAM,
				color: INK,
				fontFamily: 'Geist',
				padding: 72,
			}}
		>
			<div style={{ display: 'flex', fontSize: 40, fontWeight: 700, letterSpacing: -1 }}>
				wakacraft<span style={{ color: EMBER }}>.</span>
			</div>
			<div style={{ display: 'flex', fontSize: 92, fontWeight: 700, letterSpacing: -3, lineHeight: 1 }}>
				Your year on GitHub, wrapped<span style={{ color: EMBER }}>.</span>
			</div>
			<div style={{ display: 'flex', fontSize: 30, color: MUTED }}>{`${PUBLIC_HOST}/github-wrapped`}</div>
		</div>
	);
}

export async function GET(request: Request, { params }: RouteContext<'/github-wrapped/[username]/skyline.png'>) {
	const w = await load((await params).username, new URL(request.url).searchParams.get('year'));
	const avatar = w ? await avatarData(w.avatarUrl) : null;

	return new ImageResponse(w ? <Skyline w={w} avatar={avatar} /> : <Fallback />, {
		width: WIDTH,
		height: HEIGHT,
		fonts: FONTS,
		// Only a real image is cached: a fallback from a rate limit or GitHub blip must not stick in link previews.
		headers: {
			'Cache-Control': w ? 'public, s-maxage=3600, stale-while-revalidate=86400' : 'no-store',
		},
	});
}
