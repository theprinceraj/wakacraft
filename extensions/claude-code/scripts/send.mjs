/** Started by `hook.mjs`, detached: sends new and grown turns, then lets wakatime-cli send tokens and line changes. */
import { connection, postTurns } from './api.mjs';
import { syncActivity } from './cli.mjs';
import { due, log, markSent, pendingSessions, readEvents, signature, withLock } from './store.mjs';
import { turnsFromEvents } from './turns.mjs';

const SYNC_EVERY_SECONDS = 120;
/** Hooks that fired just before this one may still be writing their events. */
const SETTLE_MS = 1500;

try {
	const server = connection({ fromHook: true });
	if (!server) {
		if (due('no-key', 3600)) log('No API key yet. Set one with /plugin, under wakacraft.');
	} else {
		await withLock('send', 60_000, async () => {
			await new Promise((done) => setTimeout(done, SETTLE_MS));
			for (const { session, sent } of pendingSessions()) {
				const { size, events } = readEvents(session);
				const turns = turnsFromEvents(session, events);
				const signatures = Object.fromEntries(turns.map((turn) => [turn.turn_id, signature(turn)]));
				await postTurns(
					server,
					turns.filter((turn) => sent[turn.turn_id] !== signatures[turn.turn_id]),
				);
				markSent(session, size, signatures);
			}
		}).catch((error) => log(`Turns are kept and will be sent later: ${error.message}`));

		if (due('sync', SYNC_EVERY_SECONDS)) await syncActivity(server, process.argv[2]);
	}
} catch (error) {
	log(`send: ${error?.stack ?? error}`);
}
