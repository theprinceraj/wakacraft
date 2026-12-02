import type { WrappedDay } from '@/server/github-wrapped/derive';

/**
 * Pure geometry for the GitHub Wrapped skyline: one building per week, taller for busier weeks, lit windows for
 * activity. Shared by the share image (drawn by next/og) and the interactive embed, so both show the same city.
 * Randomness is seeded from the login, so a user's skyline looks the same every time it's drawn.
 */

const DAY = 86_400_000;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export const SKYLINE_COLORS = {
	skyTop: '#070b1f',
	skyMid: '#131a44',
	skyLow: '#3b2547',
	horizon: '#7a3620',
	buildingTop: '#1d2650',
	buildingBottom: '#0c1129',
	peakTop: '#ff9a3d',
	peakBottom: '#b84c00',
	far: '#241c3e',
	ground: '#080b1c',
	groundText: '#5d6585',
	windowWarm: '#ffc27a',
	windowEmber: '#ff9a3d',
	windowPeak: '#fff3e0',
	label: '#ffd9b0',
	ember: '#ff9a3d',
	cream: '#fefdf7',
	mist: '#a9aec0',
	quiet: '#8a91ad',
} as const;

export interface SkylineWeek {
	/** The week's Monday, which for the first week may fall in the previous year. */
	start: string;
	total: number;
	activeDays: number;
	best: { date: string; count: number } | null;
	/** None of the week's days in the year has happened yet. */
	future: boolean;
}

export interface SkylineWindow {
	x: number;
	y: number;
	width: number;
	height: number;
	color: string;
	opacity: number;
}

export interface SkylineBuilding {
	x: number;
	y: number;
	width: number;
	height: number;
	peak: boolean;
	future: boolean;
	windows: SkylineWindow[];
}

export interface SkylineScene {
	width: number;
	height: number;
	/** Top edge of the ground strip; buildings stand on it. */
	groundY: number;
	/** Horizontal space per week, building plus gap. */
	step: number;
	buildings: SkylineBuilding[];
	/** Index of the busiest week, or -1 for a year without contributions. */
	peak: number;
	/** SVG path of the hazy skyline behind the weeks, for depth. */
	far: string;
	months: { label: string; x: number }[];
}

export interface SkylineStar {
	x: number;
	y: number;
	r: number;
	opacity: number;
}

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

/** FNV-1a, so a login always seeds the same city. */
export function skylineSeed(text: string) {
	let hash = 2166136261;
	for (let index = 0; index < text.length; index += 1) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return hash >>> 0;
}

/** mulberry32: small, fast and good enough for window patterns. */
function random(seed: number) {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * The year in Monday-first weeks, from the week holding January 1 to the one holding December 31. `days` are the
 * wrapped's days (they stop at the last day that has happened); days of other years are left out of the totals.
 */
export function skylineWeeks(days: WrappedDay[], year: number): SkylineWeek[] {
	const jan1 = Date.UTC(year, 0, 1);
	const dec31 = Date.UTC(year, 11, 31);
	const firstMonday = jan1 - ((new Date(jan1).getUTCDay() + 6) % 7) * DAY;
	const counts = new Map(days.map((day) => [day.date, day.count]));
	const through = days.at(-1)?.date ?? '';

	const weeks: SkylineWeek[] = [];
	for (let start = firstMonday; start <= dec31; start += 7 * DAY) {
		let total = 0;
		let activeDays = 0;
		let best: SkylineWeek['best'] = null;
		let future = true;
		for (let time = Math.max(start, jan1); time < start + 7 * DAY && time <= dec31; time += DAY) {
			const date = iso(time);
			if (date <= through) future = false;
			const count = counts.get(date) ?? 0;
			total += count;
			if (count > 0) {
				activeDays += 1;
				if (!best || count > best.count) best = { date, count };
			}
		}
		weeks.push({ start: iso(start), total, activeDays, best, future });
	}
	return weeks;
}

/**
 * Lays the weeks out as buildings in a `width` × `height` box whose bottom `ground` pixels are the street. The
 * busiest week reaches `maxBuilding`; others scale by a softened curve so quiet weeks still read as buildings.
 */
export function skylineScene(
	weeks: SkylineWeek[],
	{
		width,
		height,
		maxBuilding,
		ground,
		seed,
	}: { width: number; height: number; maxBuilding: number; ground: number; seed: number },
): SkylineScene {
	const next = random(seed);
	const max = Math.max(1, ...weeks.map((week) => week.total));
	const peak = weeks.some((week) => week.total > 0)
		? weeks.reduce((top, week, index) => (week.total > weeks[top].total ? index : top), 0)
		: -1;
	const step = width / weeks.length;
	const gap = Math.min(3, step * 0.15);
	const buildingWidth = step - gap;
	const groundY = height - ground;

	let far = `M0 ${groundY}`;
	for (let x = 0; x < width; x += 26) {
		const top = groundY - (36 + next() * 60);
		far += ` L${x} ${top.toFixed(1)} L${Math.min(width, x + 26)} ${top.toFixed(1)}`;
	}
	far += ` L${width} ${groundY} Z`;

	const buildings = weeks.map((week, index): SkylineBuilding => {
		const isPeak = index === peak;
		const buildingHeight = week.future ? 6 : Math.max(10, Math.pow(week.total / max, 0.62) * maxBuilding);
		const x = index * step + gap / 2;
		const y = groundY - buildingHeight;
		const windows: SkylineWindow[] = [];
		if (!week.future) {
			const lit = week.total / max;
			const windowWidth = Math.max(1, buildingWidth / 2 - 6);
			for (let row = y + 8; row < groundY - 8; row += 11) {
				for (let column = 0; column < 2; column += 1) {
					const on = next() < 0.12 + lit * 0.7;
					const tone = next();
					const glow = next();
					if (!on) continue;
					windows.push({
						x: x + 4 + column * (buildingWidth / 2 - 1),
						y: row,
						width: windowWidth,
						height: 5,
						color: isPeak
							? SKYLINE_COLORS.windowPeak
							: tone < 0.25
								? SKYLINE_COLORS.windowEmber
								: SKYLINE_COLORS.windowWarm,
						opacity: isPeak ? 0.9 : 0.55 + glow * 0.4,
					});
				}
			}
		}
		return { x, y, width: buildingWidth, height: buildingHeight, peak: isPeak, future: week.future, windows };
	});

	const firstMonday = weeks.length ? Date.parse(`${weeks[0].start}T00:00:00Z`) : 0;
	const year = weeks.length ? new Date(firstMonday + 6 * DAY).getUTCFullYear() : 0;
	const months = MONTHS.map((label, month) => ({
		label,
		x: Math.floor((Date.UTC(year, month, 1) - firstMonday) / (7 * DAY)) * step + 4,
	}));

	return { width, height, groundY, step, buildings, peak, far, months };
}

/** Stars scattered over the top `height` pixels of the sky. */
export function skylineStars(seed: number, width: number, height: number, count: number): SkylineStar[] {
	const next = random(seed ^ 0x9e3779b9);
	return Array.from({ length: count }, () => {
		const big = next() < 0.15;
		return { x: next() * width, y: next() * height, r: big ? 1.5 : 1, opacity: 0.25 + next() * 0.6 };
	});
}
