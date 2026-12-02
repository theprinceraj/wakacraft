import { describe, expect, it } from 'vitest';

import { skylineScene, skylineSeed, skylineWeeks } from './skyline';

import type { WrappedDay } from '@/server/github-wrapped/derive';

/** `counts` laid out day by day from January 1 of `year`. */
function days(year: number, counts: number[]): WrappedDay[] {
	const first = Date.UTC(year, 0, 1);
	return counts.map((count, index) => ({
		date: new Date(first + index * 86_400_000).toISOString().slice(0, 10),
		count,
		level: count ? 4 : 0,
	}));
}

describe('skylineWeeks', () => {
	it('splits the year into Monday-first weeks, starting with the week holding January 1', () => {
		// 2026 starts on a Thursday, so week one runs Monday 2025-12-29 to Sunday 2026-01-04 with 4 days in the year.
		const weeks = skylineWeeks(days(2026, [1, 2, 3, 4, 5]), 2026);

		expect(weeks[0]).toMatchObject({ start: '2025-12-29', total: 10, activeDays: 4, future: false });
		expect(weeks[0].best).toEqual({ date: '2026-01-04', count: 4 });
		expect(weeks[1]).toMatchObject({ start: '2026-01-05', total: 5, activeDays: 1 });
		expect(weeks).toHaveLength(53);
		expect(weeks.at(-1)?.start).toBe('2026-12-28');
	});

	it('counts every contribution exactly once', () => {
		const counts = Array.from({ length: 365 }, (_, index) => (index * 7) % 5);
		const weeks = skylineWeeks(days(2025, counts), 2025);

		expect(weeks.reduce((sum, week) => sum + week.total, 0)).toBe(counts.reduce((sum, count) => sum + count, 0));
	});

	it('marks weeks after the last day that has happened as future', () => {
		// Through Wednesday 2026-01-14: the week of the 12th has begun, the week of the 19th hasn't.
		const weeks = skylineWeeks(days(2026, Array(14).fill(0)), 2026);

		expect(weeks[2]).toMatchObject({ start: '2026-01-12', future: false });
		expect(weeks[3]).toMatchObject({ start: '2026-01-19', future: true });
	});
});

describe('skylineScene', () => {
	const weeks = skylineWeeks(days(2026, [0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 30, 1, 1]), 2026);
	const options = { width: 1200, height: 360, maxBuilding: 230, ground: 22, seed: skylineSeed('octocat') };

	it('makes the busiest week the tallest, peak-flagged building', () => {
		const scene = skylineScene(weeks, options);

		// 30 contributions on 2026-01-12 put the week of the 12th (index 2) on top.
		expect(scene.peak).toBe(2);
		expect(scene.buildings[2]).toMatchObject({ peak: true, height: 230, y: 360 - 22 - 230 });
		expect(scene.buildings.filter((building) => building.peak)).toHaveLength(1);
		expect(scene.buildings.every((building) => building.y + building.height === scene.groundY)).toBe(true);
	});

	it('draws the same city for the same login', () => {
		expect(skylineScene(weeks, options)).toEqual(skylineScene(weeks, options));
		expect(skylineScene(weeks, { ...options, seed: skylineSeed('someone-else') }).buildings[1].windows).not.toEqual(
			skylineScene(weeks, options).buildings[1].windows,
		);
	});

	it('has no peak in a year without contributions', () => {
		const scene = skylineScene(skylineWeeks(days(2026, [0, 0, 0]), 2026), options);

		expect(scene.peak).toBe(-1);
		expect(scene.buildings.some((building) => building.peak)).toBe(false);
	});

	it('puts each month label at the week holding its first day', () => {
		const scene = skylineScene(weeks, options);

		expect(scene.months[0]).toEqual({ label: 'JAN', x: 4 });
		// 2026-02-01 is a Sunday in the week starting 2026-01-26, the fifth week.
		expect(scene.months[1].x).toBeCloseTo(4 * scene.step + 4);
	});
});
