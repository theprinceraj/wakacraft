const PALETTE_SIZE = 6;

/**
 * Series colors follow the validated chart tokens in order; `--chart-8` (muted) is reserved for "Other". Six hues are
 * the most that stay distinct for colour-blind readers, so callers should fold longer lists into "Other".
 */
export function seriesColor(index: number, name?: string): string {
	if (name === 'Other') return 'var(--chart-8)';
	return `var(--chart-${(index % PALETTE_SIZE) + 1})`;
}

/** A project's own color when the user picked one, else its slot in the palette. */
export function projectColor(name: string, index: number, colors: Record<string, string | null>): string {
	return colors[name] ?? seriesColor(index, name);
}

/**
 * Colors for a second chart of projects next to a first one: projects in both keep the color they have in `shown`, and
 * the others take the palette slots that are left.
 */
export function colorsAlongside(
	names: string[],
	shown: string[],
	colors: Record<string, string | null>,
): Record<string, string | null> {
	const result = { ...colors };
	shown.forEach((name, index) => (result[name] = projectColor(name, index, colors)));
	const free = Array.from({ length: PALETTE_SIZE }, (_, index) => seriesColor(index)).filter(
		(color) => !names.some((name) => shown.includes(name) && result[name] === color),
	);
	for (const name of names) if (!shown.includes(name) && name !== 'Other') result[name] ??= free.shift() ?? null;
	return result;
}
