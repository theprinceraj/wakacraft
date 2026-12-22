import { z } from 'zod';

import { AgentTurnZodSchema } from '@/lib/mongo/zod';
import { MAX_AGENT_TURNS_PER_BULK, MAX_HEARTBEAT_AGE_DAYS } from '@/lib/util/Constants';
import { dateParam, MAX_SUMMARY_DAYS } from '@/server/stats/stats.request.dto';

const MAX_SPAN_SECONDS = 7 * 86_400;
const optionalName = z.string().trim().max(512).nullish();

/** One agent turn on the wire. `segments` are `[start, end]` pairs in epoch seconds, in order and not overlapping. */
export const AgentTurnRequestSchema = z
	.object({
		turn_id: AgentTurnZodSchema.shape.turnId.min(1),
		session_id: AgentTurnZodSchema.shape.sessionId.min(1),
		project: optionalName,
		branch: optionalName,
		segments: z
			.array(z.tuple([z.number().positive(), z.number().positive()]))
			.min(1)
			.max(1000),
	})
	.refine(
		({ segments }) =>
			segments.every(([start, end], index) => end > start && (index === 0 || start >= segments[index - 1][1])),
		{ message: 'segments must be in order, not overlap, and end after they start', path: ['segments'] },
	)
	.refine(({ segments }) => segments.at(-1)![1] - segments[0][0] <= MAX_SPAN_SECONDS, {
		message: 'A turn can span at most 7 days',
		path: ['segments'],
	})
	.refine(({ segments }) => segments.at(-1)![1] <= Date.now() / 1000 + 86_400, {
		message: 'The turn is in the future',
		path: ['segments'],
	})
	.refine(({ segments }) => segments[0][0] >= Date.now() / 1000 - MAX_HEARTBEAT_AGE_DAYS * 86_400, {
		message: `Turns older than ${MAX_HEARTBEAT_AGE_DAYS} days are not accepted`,
		path: ['segments'],
	})
	.transform((turn) => ({
		turnId: turn.turn_id,
		sessionId: turn.session_id,
		project: turn.project || undefined,
		branch: turn.branch || undefined,
		startTime: turn.segments[0][0],
		endTime: turn.segments.at(-1)![1],
		segments: turn.segments.map(([start, end]) => ({ start, end })),
	}));

/** Only the envelope is checked here; each turn is validated on its own by the service. */
export const BulkAgentTurnsSchema = z.array(z.unknown()).min(1).max(MAX_AGENT_TURNS_PER_BULK);

export const AgentSummariesQuerySchema = z
	.object({ start: dateParam, end: dateParam, project: z.string().min(1).optional() })
	.refine((query) => query.start <= query.end, { message: 'start must not be after end', path: ['end'] })
	.refine((query) => (Date.parse(query.end) - Date.parse(query.start)) / 86_400_000 < MAX_SUMMARY_DAYS, {
		message: `A request can span at most ${MAX_SUMMARY_DAYS} days`,
		path: ['end'],
	});

export type AgentSummariesQuery = z.output<typeof AgentSummariesQuerySchema>;
