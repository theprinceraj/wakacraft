import { z } from 'zod';

import { round, toHumanDuration } from '@/lib/util/Time';

import type { AgentTotals } from '@/server/stats/engine';

const AgentTotalSchema = z.object({ total_seconds: z.number(), text: z.string() });
const AgentTotalsSchema = z.object({
	grand_total: AgentTotalSchema,
	projects: z.array(AgentTotalSchema.extend({ name: z.string() })),
});

/** `GET agent_summaries`: agent time per local day, and for the whole range. */
export const AgentSummariesResponseSchema = AgentTotalsSchema.extend({
	data: z.array(AgentTotalsSchema.extend({ date: z.iso.date() })),
	timezone: z.string(),
});
export type AgentSummariesResponse = z.output<typeof AgentSummariesResponseSchema>;

const toTotal = (seconds: number) => ({ total_seconds: round(seconds), text: toHumanDuration(seconds).text });

export const toAgentTotals = (totals: AgentTotals): z.output<typeof AgentTotalsSchema> => ({
	grand_total: toTotal(totals.totalSeconds),
	projects: totals.projects.map((project) => ({ name: project.name, ...toTotal(project.totalSeconds) })),
});
