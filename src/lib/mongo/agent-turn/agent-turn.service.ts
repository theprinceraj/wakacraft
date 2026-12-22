import { MongoBaseService } from '../MongoBaseService';
import { registerModel } from '../connection';
import { AgentTurnSchema, AgentTurnSchemaName } from '../schemas/agent-turn.schema';

import type { IAgentTurnZodSchema, IAgentTurnZodSchemaInput } from '../zod';

export class MongoAgentTurnService extends MongoBaseService<IAgentTurnZodSchemaInput, IAgentTurnZodSchema> {
	public readonly model = registerModel<IAgentTurnZodSchemaInput, IAgentTurnZodSchema>(
		AgentTurnSchemaName,
		AgentTurnSchema,
	);

	/** Turns overlapping `[start, end)`, with only the fields that totals need. */
	public async findOverlapping(userId: string, start: number, end: number, project?: string) {
		return this.find({ userId, startTime: { $lt: end }, endTime: { $gt: start }, ...(project ? { project } : {}) }, [
			'project',
			'segments',
		]);
	}

	/** When each project's first agent turn began and its last one ended, in epoch seconds. */
	public async projectWindows(userId: string): Promise<{ name: string; first: number; last: number }[]> {
		return this.aggregate([
			{ $match: { userId, project: { $type: 'string', $ne: '' } } },
			// eslint-disable-next-line no-restricted-syntax -- $group's grouping key must be named _id
			{ $group: { _id: '$project', first: { $min: '$startTime' }, last: { $max: '$endTime' } } },
			{ $project: { name: '$_id', first: 1, last: 1 } },
		]);
	}
}

export const mongoAgentTurnService = new MongoAgentTurnService();
