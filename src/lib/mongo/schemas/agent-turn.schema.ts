import { Schema, SchemaTypes } from 'mongoose';

import { createSubSchema } from '../../util/Constants';
import { generateFlake } from '../../util/Snowflake';

import type { IAgentTurnZodSchema } from '../zod';

export const AgentTurnSchemaName = 'AgentTurn';

/**
 * One turn of a coding agent: from the user's prompt until the agent stops. Kept apart from heartbeats because agents
 * run in parallel: every session counts in full here, while coding time credits each moment only once. `turnId` is the
 * client's own id, so a turn that is still running is re-sent as it grows and updates in place.
 */
export const AgentTurnSchema = new Schema<IAgentTurnZodSchema>(
	{
		id: { type: SchemaTypes.String, default: generateFlake, required: true, unique: true, immutable: true },
		userId: { type: SchemaTypes.String, required: true },
		turnId: { type: SchemaTypes.String, required: true, maxLength: 256 },
		sessionId: { type: SchemaTypes.String, required: true, maxLength: 256 },
		/** Epoch seconds. */
		startTime: { type: SchemaTypes.Number, required: true },
		endTime: { type: SchemaTypes.Number, required: true },
		/** The stretches in which the agent worked, in order; the gaps are time spent waiting for the user. */
		segments: {
			type: [
				createSubSchema({
					start: { type: SchemaTypes.Number, required: true },
					end: { type: SchemaTypes.Number, required: true },
				}),
			],
			required: true,
		},
		/** Named like the heartbeat fields, so that custom rules apply to both. */
		project: { type: SchemaTypes.String, required: false, maxLength: 512 },
		branch: { type: SchemaTypes.String, required: false, maxLength: 512 },
		editor: { type: SchemaTypes.String, required: false },
		operatingSystem: { type: SchemaTypes.String, required: false },
		machine: { type: SchemaTypes.String, required: false },
	},
	{ timestamps: true, versionKey: false },
);

AgentTurnSchema.index({ userId: 1, turnId: 1 }, { unique: true });
AgentTurnSchema.index({ userId: 1, startTime: 1, endTime: 1 });
