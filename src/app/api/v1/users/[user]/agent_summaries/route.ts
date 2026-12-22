import { requireSelf, route, UserParamSchema } from '@/lib/http/route';
import { AgentSummariesQuerySchema } from '@/server/agent-turn/agent-turn.request.dto';
import { agentTurnService } from '@/server/agent-turn/agent-turn.service';

/** Agent time per day and project. Separate from `summaries`, whose totals stay comparable with WakaTime. */
export const GET = route(
	{ auth: 'required', rateLimit: 'aggregate', params: UserParamSchema, query: AgentSummariesQuerySchema },
	async ({ caller, params, query }) => agentTurnService.getSummaries(await requireSelf(params.user, caller), query),
);
