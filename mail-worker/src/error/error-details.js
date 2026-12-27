import { DrizzleQueryError } from 'drizzle-orm/errors';

function safeMessage(error) {
	const message = typeof error === 'string' ? error : error?.message;
	if (typeof message !== 'string') return undefined;
	return message.split(/[\r\n]/, 1)[0]
		.replace(/\b(?:params?|authorization|cookie|password|token|secret|api[_-]?key|subject|body|content|\u9a8c\u8bc1\u7801)\s*[:=].*/i, '[redacted]')
		.replace(/https?:\/\/\S+|\S+@\S+|Bearer\s+\S+|[\w-]{32,}/gi, '[redacted]')
		.replace(/'(?:''|[^'])*'/g, "'?'")
		.slice(0, 1024);
}

export function errorDetails(error) {
	const stack = typeof error?.stack === 'string' ? error.stack.split('\n')
		.filter(line => /^\s*at (?:async )?(?:[\w.$<>]+ \()?(?:[\w./-]+\.m?js:\d+:\d+\)?|Promise\.all \(index \d+\))\s*$/.test(line))
		.slice(0, 20).join('\n') : undefined;
	return {
		name: error instanceof DrizzleQueryError ? 'DrizzleQueryError' : error?.name || 'Error',
		message: safeMessage(error) || 'Unknown error',
		cause: safeMessage(error?.cause),
		rootCause: safeMessage(error?.cause?.cause),
		stack
	};
}
