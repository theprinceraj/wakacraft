/* THIS FILE WAS GENERATED AUTOMATICALLY BY wakacraft. */
/* DO NOT MODIFY IT BECAUSE IT COULD BE REWRITTEN AT ANY TIME. */
/* TO REGENERATE RUN: `bun run sync` */

import { z, type infer as TypeOf } from 'zod';

export const AgentTurnZodSchema = z.object({
	id: z.string(),
	userId: z.string(),
	turnId: z.string().max(256),
	sessionId: z.string().max(256),
	startTime: z.number(),
	endTime: z.number(),
	segments: z.array(z.object({ start: z.number(), end: z.number() })),
	project: z.string().max(512).nullish(),
	branch: z.string().max(512).nullish(),
	editor: z.string().nullish(),
	operatingSystem: z.string().nullish(),
	machine: z.string().nullish(),
	createdAt: z
		.union([z.date(), z.iso.datetime({ offset: true })])
		.pipe(z.coerce.date())
		.meta({ type: 'string', format: 'date-time' }),
	updatedAt: z
		.union([z.date(), z.iso.datetime({ offset: true })])
		.pipe(z.coerce.date())
		.meta({ type: 'string', format: 'date-time' }),
});
export const PartialAgentTurnZodSchema = AgentTurnZodSchema.partial();

export type IAgentTurnZodSchema = TypeOf<typeof AgentTurnZodSchema>;
export type IAgentTurnZodSchemaInput = Omit<z.input<typeof AgentTurnZodSchema>, 'createdAt' | 'updatedAt'> &
	Partial<Pick<z.input<typeof AgentTurnZodSchema>, 'createdAt' | 'updatedAt'>>;
export type IPartialAgentTurnZodSchema = TypeOf<typeof PartialAgentTurnZodSchema>;
