'use client';

import { useMemo, useState } from 'react';

import {
	SKYLINE_COLORS as S,
	skylineScene,
	skylineSeed,
	skylineStars,
	skylineWeeks,
	type SkylineWeek,
} from './skyline';

import type { WrappedDay } from '@/server/github-wrapped/derive';

/**
 * The scene is drawn in a 1200 × 675 viewBox but shown about 560px wide in an X post (roughly 0.47×), so type sizes
 * here are about twice what they'll read as: 26 units is about 12px on screen.
 */
const WIDTH = 1200;
const HEIGHT = 675;
const CITY_HEIGHT = 400;
const CITY_TOP = HEIGHT - CITY_HEIGHT;
const SANS = 'var(--font-geist-sans), system-ui, sans-serif';
const MONO = 'var(--font-geist-mono), ui-monospace, monospace';
const MOON = { x: 1078, y: 102, r: 54 };

const nf = (value: number) => value.toLocaleString('en-US');
const day = (date: string, weekday = false) =>
	new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
		weekday: weekday ? 'short' : undefined,
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC',
	});

/** Shrinks text that would run past `maxChars` at `base` units, so long logins still fit. */
const fit = (text: string, base: number, maxChars: number) =>
	text.length <= maxChars ? base : Math.max(Math.round(base * 0.55), Math.round((base * maxChars) / text.length));

/** One line about a week, for the detail panel and screen readers. */
function weekLine(week: SkylineWeek) {
	if (week.future) return 'Still to come';
	if (week.total === 0) return 'A quiet week';
	const count = `${nf(week.total)} ${week.total === 1 ? 'contribution' : 'contributions'}`;
	const days = `${week.activeDays} active ${week.activeDays === 1 ? 'day' : 'days'}`;
	return week.best
		? `${count} · ${days} · best ${day(week.best.date, true)} (${nf(week.best.count)})`
		: `${count} · ${days}`;
}

export interface SkylineEmbedProps {
	login: string;
	year: number;
	total: number;
	avatarUrl: string;
	archetype: string;
	streak: number;
	days: WrappedDay[];
	/** The full wrapped page, opened in a new tab. */
	pageUrl: string;
}

/**
 * The GitHub Wrapped skyline as a live scene for X's player card iframe: buildings rise in, and hovering (or
 * arrowing through) a building shows that week. One SVG with a fixed viewBox, so it scales to any frame size.
 */
export function SkylineEmbed({ login, year, total, avatarUrl, archetype, streak, days, pageUrl }: SkylineEmbedProps) {
	const seed = skylineSeed(login.toLowerCase());
	const weeks = useMemo(() => skylineWeeks(days, year), [days, year]);
	const scene = useMemo(
		() => skylineScene(weeks, { width: WIDTH, height: CITY_HEIGHT, maxBuilding: 230, ground: 30, seed }),
		[weeks, seed],
	);
	const stars = useMemo(() => skylineStars(seed, WIDTH, 360, 80), [seed]);
	const [selected, setSelected] = useState<number | null>(null);

	const handle = `@${login}`;
	const peak = scene.peak >= 0 ? scene.buildings[scene.peak] : null;
	const active = selected === null ? null : scene.buildings[selected];

	const move = (by: number) =>
		setSelected((current) => {
			const from = current ?? (scene.peak >= 0 ? scene.peak : 0);
			return Math.min(weeks.length - 1, Math.max(0, from + (current === null ? 0 : by)));
		});

	return (
		<div className="relative size-full">
			<svg
				viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
				preserveAspectRatio="xMidYMid meet"
				className="block size-full overflow-visible outline-none select-none focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-[#ff9a3d]"
				role="group"
				aria-label={`${handle}'s ${year} GitHub skyline: ${nf(total)} contributions, one building per week. Use the arrow keys to read each week.`}
				tabIndex={0}
				// Touch has no hover: a finger lifting fires pointerleave, which would undo the tap that selected a week.
				onPointerLeave={(event) => {
					if (event.pointerType !== 'touch') setSelected(null);
				}}
				onBlur={() => setSelected(null)}
				onKeyDown={(event) => {
					if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
						event.preventDefault();
						move(event.key === 'ArrowRight' ? 1 : -1);
					} else if (event.key === 'Escape') setSelected(null);
				}}
				style={{ fontFamily: SANS }}
			>
				<style>{`
					@keyframes wk-rise { from { transform: scaleY(0); } to { transform: scaleY(1); } }
					@keyframes wk-twinkle { 50% { opacity: 0.15; } }
					@keyframes wk-pulse { from { transform: scale(0.4); opacity: 0.7; } to { transform: scale(1.8); opacity: 0; } }
					@keyframes wk-fade { from { opacity: 0; } to { opacity: 1; } }
					.wk-building { transform-box: fill-box; transform-origin: 50% 100%; animation: wk-rise 0.9s cubic-bezier(0.2, 0.8, 0.2, 1) both; transition: opacity 0.15s; }
					.wk-star { animation: wk-twinkle 4s ease-in-out infinite; }
					.wk-pulse { transform-box: fill-box; transform-origin: center; animation: wk-pulse 2.2s ease-out infinite; }
					.wk-fade { animation: wk-fade 0.5s 0.9s ease-out both; }
					.wk-cta rect { transition: fill 0.15s; }
					.wk-cta:hover rect, .wk-cta:focus-visible rect { fill: #ffb066; }
					@media (prefers-reduced-motion: reduce) {
						.wk-building, .wk-star, .wk-pulse, .wk-fade { animation: none; }
					}
				`}</style>
				<defs>
					<linearGradient id="wk-sky" x1="0" y1="0" x2="0" y2="1">
						<stop offset="0" stopColor={S.skyTop} />
						<stop offset="0.48" stopColor={S.skyMid} />
						<stop offset="0.78" stopColor={S.skyLow} />
						<stop offset="1" stopColor={S.horizon} />
					</linearGradient>
					<linearGradient id="wk-building" x1="0" y1="0" x2="0" y2="1">
						<stop offset="0" stopColor={S.buildingTop} />
						<stop offset="1" stopColor={S.buildingBottom} />
					</linearGradient>
					<linearGradient id="wk-hover" x1="0" y1="0" x2="0" y2="1">
						<stop offset="0" stopColor="#3a4a8f" />
						<stop offset="1" stopColor="#18204a" />
					</linearGradient>
					<linearGradient id="wk-peak" x1="0" y1="0" x2="0" y2="1">
						<stop offset="0" stopColor={S.peakTop} />
						<stop offset="1" stopColor={S.peakBottom} />
					</linearGradient>
					<radialGradient id="wk-glow">
						<stop offset="0" stopColor="rgb(255 190 130 / 0.35)" />
						<stop offset="1" stopColor="rgb(255 190 130 / 0)" />
					</radialGradient>
					<clipPath id="wk-moon">
						<circle cx={MOON.x} cy={MOON.y} r={MOON.r} />
					</clipPath>
				</defs>

				{/* Sky and street run past the viewBox (overflow is visible), so a letterboxed frame shows no seams. */}
				<rect x={-WIDTH} width={WIDTH * 3} height={HEIGHT} fill="url(#wk-sky)" />
				{stars.map((star, index) => (
					<circle
						key={index}
						className="wk-star"
						cx={star.x}
						cy={star.y}
						r={star.r * 1.4}
						fill="#ffffff"
						opacity={star.opacity}
						style={{ animationDelay: `${(index % 9) * 0.45}s` }}
					/>
				))}

				{/* The avatar is the moon. */}
				<circle cx={MOON.x} cy={MOON.y} r={MOON.r * 2.4} fill="url(#wk-glow)" />
				<circle cx={MOON.x} cy={MOON.y} r={MOON.r + 6} fill="rgb(255 236 210 / 0.12)" />
				<image
					href={avatarUrl}
					x={MOON.x - MOON.r}
					y={MOON.y - MOON.r}
					width={MOON.r * 2}
					height={MOON.r * 2}
					clipPath="url(#wk-moon)"
					preserveAspectRatio="xMidYMid slice"
				/>
				<g fontFamily={MONO} fontSize={22} fill={S.quiet} textAnchor="end">
					<text x={1136} y={194}>
						{archetype}
					</text>
					<text x={1136} y={222}>{`${streak}-day streak`}</text>
				</g>

				<text x={64} y={72} fontFamily={MONO} fontSize={24} fontWeight={700} letterSpacing={3} fill={S.ember}>
					{`GITHUB WRAPPED ${year}`}
				</text>
				<text x={64} y={124} fontSize={fit(handle, 38, 22)} fontWeight={700} fill="#d9dcea">
					{`${handle} built`}
				</text>
				<text x={56} y={244} fontSize={128} fontWeight={800} letterSpacing={-6} fill={S.cream}>
					{nf(total)}
				</text>
				<text x={64} y={290} fontSize={30} fill={S.mist}>
					{total === 1 ? 'contribution, one floor at a time.' : 'contributions, one floor at a time.'}
				</text>

				{/* What's under the pointer, in a fixed spot so it never covers the city or the button. */}
				{selected === null ? (
					<text className="wk-fade" x={64} y={344} fontSize={24} fill={S.quiet}>
						Hover the city: every building is a week.
					</text>
				) : (
					<g pointerEvents="none">
						<text x={64} y={336} fontFamily={MONO} fontSize={22} fontWeight={700} letterSpacing={2} fill={S.ember}>
							{`WEEK OF ${day(weeks[selected].start).toUpperCase()}`}
						</text>
						<text x={64} y={372} fontSize={28} fontWeight={600} fill={S.cream}>
							{weekLine(weeks[selected])}
						</text>
					</g>
				)}

				<g transform={`translate(0 ${CITY_TOP})`}>
					<path d={scene.far} fill={S.far} opacity={0.55} />
					{scene.buildings.map((building, index) => {
						const isActive = index === selected;
						return (
							<g
								key={index}
								className="wk-building"
								style={{ animationDelay: `${index * 14}ms`, opacity: selected === null || isActive ? 1 : 0.55 }}
							>
								<rect
									x={building.x}
									y={building.y}
									width={building.width}
									height={building.height}
									fill={building.peak ? 'url(#wk-peak)' : isActive ? 'url(#wk-hover)' : 'url(#wk-building)'}
									opacity={building.future ? 0.5 : 1}
									stroke={isActive ? S.label : 'none'}
									strokeWidth={2}
								/>
								{building.windows.map((window, windowIndex) => (
									<rect
										key={windowIndex}
										x={window.x}
										y={window.y}
										width={window.width}
										height={window.height}
										fill={window.color}
										opacity={isActive ? 1 : window.opacity}
									/>
								))}
							</g>
						);
					})}
					{peak ? (
						<g pointerEvents="none">
							<rect x={peak.x + peak.width / 2 - 1.5} y={peak.y - 28} width={3} height={28} fill={S.ember} />
							<circle className="wk-pulse" cx={peak.x + peak.width / 2} cy={peak.y - 30} r={14} fill={S.ember} />
							<circle cx={peak.x + peak.width / 2} cy={peak.y - 30} r={5} fill="#ffffff" />
							{selected === null ? (
								<PeakLabel
									x={peak.x + peak.width / 2}
									y={peak.y - 22}
									start={weeks[scene.peak].start}
									total={weeks[scene.peak].total}
								/>
							) : null}
						</g>
					) : null}
					{active && !active.peak ? (
						<path
							d={`M${active.x + active.width / 2 - 9} ${active.y - 22} h18 l-9 12 z`}
							fill={S.label}
							pointerEvents="none"
						/>
					) : null}
					<rect
						x={-WIDTH}
						y={scene.groundY}
						width={WIDTH * 3}
						height={CITY_HEIGHT - scene.groundY + HEIGHT}
						fill={S.ground}
					/>
					{scene.months.map((month) => (
						<text
							key={month.label}
							x={month.x + 8}
							y={CITY_HEIGHT - 9}
							fontFamily={MONO}
							fontSize={16}
							fill={S.groundText}
						>
							{month.label}
						</text>
					))}

					{/* Full-height hit areas, so thin and short buildings are as easy to hover as tall ones. */}
					{scene.buildings.map((_, index) => (
						<rect
							key={index}
							x={index * scene.step}
							y={0}
							width={scene.step}
							height={scene.groundY}
							fill="transparent"
							onPointerEnter={() => setSelected(index)}
							onPointerDown={() => setSelected(index)}
						/>
					))}
				</g>
				{/* Last, so it sits above the city's hit areas, which reach up under it. */}
				<a href={pageUrl} target="_blank" rel="noreferrer" className="wk-cta">
					<rect x={856} y={240} width={280} height={52} rx={26} fill={S.ember} />
					<text x={996} y={273} textAnchor="middle" fontSize={22} fontWeight={600} fill="#1a1206">
						Open the full Wrapped ↗
					</text>
				</a>
			</svg>
			<p className="sr-only" aria-live="polite">
				{selected === null ? '' : `Week of ${day(weeks[selected].start)}: ${weekLine(weeks[selected])}`}
			</p>
		</div>
	);
}

function PeakLabel({ x, y, start, total }: { x: number; y: number; start: string; total: number }) {
	const flip = x > WIDTH - 320;
	return (
		<text
			x={flip ? x - 22 : x + 22}
			y={y}
			textAnchor={flip ? 'end' : 'start'}
			fontFamily={MONO}
			fontSize={20}
			fontWeight={700}
			letterSpacing={1.4}
			fill={S.label}
		>
			{`PEAK WEEK · ${day(start).toUpperCase()} · ${nf(total)}`}
		</text>
	);
}
