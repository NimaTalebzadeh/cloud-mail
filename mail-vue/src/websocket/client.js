const HEARTBEAT_MS = 25_000;
const RECONNECT_MAX_MS = 30_000;
const PULL_DEBOUNCE_MS = 150;
const CLOSE_UNAUTHORIZED = 4401;

export function isAutoRefreshEnabled(value) {
	return Number(value) !== 1;
}

export function createWsClient(scope) {
	let options = null;
	let socket = null;
	let heartbeatTimer = null;
	let reconnectTimer = null;
	let pullTimer = null;
	let connected = false;
	let hasConnected = false;
	let listenersBound = false;
	let sessionToken = '';
	let authRejected = false;
	let reconnectAttempt = 0;

	function start(opts) {
		options = opts;
		hasConnected = false;
		authRejected = false;
		reconnectAttempt = 0;
		sessionToken = getToken();
		if (!listenersBound) {
			bindListeners();
			listenersBound = true;
		}
		sync();
	}

	function stop() {
		options = null;
		clearPullTimer();
		disconnect();
	}

	function sync() {
		if (shouldConnect()) {
			connect();
			return;
		}
		disconnect();
	}

	function shouldConnect() {
		return Boolean(options && getToken() && options.isEnabled?.() && !authRejected);
	}

	function getToken() {
		return localStorage.getItem('token') || '';
	}

	function getWsUrl() {
		const token = getToken();
		if (!token) {
			return '';
		}
		const base = import.meta.env.VITE_BASE_URL || '/api';
		const httpUrl = new URL(base, window.location.origin);
		const protocol = httpUrl.protocol === 'https:' ? 'wss:' : 'ws:';
		const wsUrl = new URL(`${protocol}//${httpUrl.host}/realtime`);
		wsUrl.searchParams.set('token', token);
		if (scope && scope !== 'inbox') {
			wsUrl.searchParams.set('scope', scope);
		}
		return wsUrl.toString();
	}

	function bindListeners() {
		window.addEventListener('storage', onStorageChange);
		document.addEventListener('visibilitychange', onVisibilityChange);
	}

	function onStorageChange() {
		if (sessionToken === getToken()) {
			return;
		}
		sessionToken = getToken();
		authRejected = false;
		reconnectAttempt = 0;
		disconnect();
		sync();
	}

	function onVisibilityChange() {
		if (document.visibilityState !== 'visible') {
			return;
		}
		if (!shouldConnect()) {
			return;
		}
		if (connected) {
			return;
		}
		connect();
	}

	function connect() {
		if (!shouldConnect() || (socket && socket.readyState !== WebSocket.CLOSED)) {
			return;
		}

		const url = getWsUrl();
		if (!url) {
			return;
		}

		clearReconnectTimer();
		try {
			socket = new WebSocket(url);
		} catch (e) {
			console.error(e);
			scheduleReconnect();
			return;
		}

		socket.onopen = () => {
			reconnectAttempt = 0;
			setConnected(true);
			sendHeartbeat();
			heartbeatTimer = window.setInterval(sendHeartbeat, HEARTBEAT_MS);
			if (hasConnected) {
				schedulePull();
			}
			hasConnected = true;
		};

		socket.onmessage = (event) => {
			if (event.data === 'pong' || typeof event.data !== 'string') {
				return;
			}
			let payload;
			try {
				payload = JSON.parse(event.data);
			} catch {
				return;
			}
			if (payload?.type === 'error') {
				authRejected = true;
				setConnected(false);
				clearHeartbeat();
				return;
			}
			if (payload?.type !== 'new_message') {
				return;
			}
			options?.onMessage?.(payload);
		};

		socket.onerror = () => {
			socket?.close();
		};

		socket.onclose = (event) => {
			clearHeartbeat();
			socket = null;
			setConnected(false);
			if (event.code === CLOSE_UNAUTHORIZED || authRejected) {
				authRejected = true;
				return;
			}
			scheduleReconnect();
		};
	}

	function disconnect() {
		clearHeartbeat();
		clearReconnectTimer();
		if (socket) {
			socket.onclose = null;
			socket.close(1000, 'client closed');
			socket = null;
		}
		setConnected(false);
	}

	function scheduleReconnect() {
		if (!shouldConnect() || reconnectTimer) {
			return;
		}
		const delay = Math.min(1_000 * 2 ** reconnectAttempt, RECONNECT_MAX_MS);
		reconnectAttempt += 1;
		reconnectTimer = window.setTimeout(() => {
			reconnectTimer = null;
			connect();
		}, delay);
	}

	function sendHeartbeat() {
		if (socket?.readyState === WebSocket.OPEN) {
			socket.send(JSON.stringify({ type: 'ping' }));
		}
	}

	function setConnected(value) {
		connected = value;
	}

	function schedulePull() {
		if (!options?.onReconnect) {
			return;
		}
		clearPullTimer();
		pullTimer = window.setTimeout(() => {
			pullTimer = null;
			options?.onReconnect?.();
		}, PULL_DEBOUNCE_MS);
	}

	function clearHeartbeat() {
		if (heartbeatTimer) {
			window.clearInterval(heartbeatTimer);
			heartbeatTimer = null;
		}
	}

	function clearReconnectTimer() {
		if (reconnectTimer) {
			window.clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
	}

	function clearPullTimer() {
		if (pullTimer) {
			window.clearTimeout(pullTimer);
			pullTimer = null;
		}
	}

	function retryNow() {
		reconnectAttempt = 0;
		if (!shouldConnect() || connected) {
			return;
		}
		if (socket && socket.readyState !== WebSocket.CLOSED) {
			return;
		}
		clearReconnectTimer();
		connect();
	}

	return { start, stop, sync, retryNow };
}

export const inboxWs = createWsClient('inbox');
export const allEmailWs = createWsClient('all-email');
