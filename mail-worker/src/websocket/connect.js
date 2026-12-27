import { canWatchAllEmail, getWsUser, hasValidWsOrigin } from './auth';
import { ALL_EMAIL_HUB } from './notify';
import constant from '../const/constant';

const CLOSE_UNAUTHORIZED = 4401;

export async function handleWsUpgrade(request, env) {
	if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
		return new Response('Expected WebSocket upgrade', { status: 426 });
	}

	if (!env.ws) {
		return new Response('WebSocket unavailable', { status: 503 });
	}

	const url = new URL(request.url);
	const token = url.searchParams.get('token') || request.headers.get(constant.TOKEN_HEADER);
	const user = await getWsUser(env, token);
	const scope = url.searchParams.get('scope') || 'inbox';

	if (!hasValidWsOrigin(request) || !user?.userId) {
		return rejectUnauthorized();
	}
	if (scope === 'all-email' && !await canWatchAllEmail(env, user)) {
		return rejectUnauthorized();
	}

	const hubName = scope === 'all-email' ? ALL_EMAIL_HUB : String(user.userId);
	const stub = env.ws.getByName(hubName);
	return stub.fetch(new Request('https://mail-ws/connect', request));
}

function rejectUnauthorized() {
	const pair = new WebSocketPair();
	const client = pair[0];
	const server = pair[1];
	server.accept();
	try {
		server.send(JSON.stringify({ type: 'error', code: 401 }));
	} catch {
		// ignore
	}
	server.close(CLOSE_UNAUTHORIZED, 'Unauthorized');
	return new Response(null, { status: 101, webSocket: client });
}
