import { requireSelf, route, UserParamSchema } from '@/lib/http/route';
import { BulkAgentTurnsSchema } from '@/server/agent-turn/agent-turn.request.dto';
import { agentTurnService } from '@/server/agent-turn/agent-turn.service';
import { rateLimitService } from '@/server/rate-limit/rate-limit.service';

/** A wakacraft extension to the API: turns of coding agents. Per-item results, like the heartbeats bulk endpoint. */
export const POST = route(
	{ auth: 'required', params: UserParamSchema, body: BulkAgentTurnsSchema, status: 202 },
	async ({ request, caller, params, body }) => {
		const userId = await requireSelf(params.user, caller);
		await rateLimitService.consume(caller.userId, 'agent_turns', body.length);
		return {
			responses: await agentTurnService.upsertMany(userId, body, {
				userAgent: request.headers.get('user-agent'),
				machineName: request.headers.get('x-machine-name'),
			}),
		};
	},
);
