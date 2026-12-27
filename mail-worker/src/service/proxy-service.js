import { scanTags, renderTags } from '../utils/html-tags';
import { and, eq, or, sql } from 'drizzle-orm';
import orm from '../entity/orm';
import email from '../entity/email';
import settingService from './setting-service';

const ATTRS = ['src', 'poster', 'background', 'data-src', 'data-original', 'data-lazy-src'];

const PROXY_BLOCKED_MEDIA_TYPES = new Set([
	'image/svg+xml', 'text/html', 'text/css',
	'application/pdf',
	'application/javascript', 'application/x-javascript', 'application/ecmascript', 'application/x-ecmascript',
	'text/javascript', 'text/ecmascript', 'text/xml', 'application/xml'
]);

const PROXY_IMAGE_EXTENSIONS = new Map([
	['avif', 'image/avif'], ['bmp', 'image/bmp'], ['gif', 'image/gif'],
	['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['jpe', 'image/jpeg'], ['jfif', 'image/jpeg'],
	['pjpeg', 'image/pjpeg'], ['png', 'image/png'], ['webp', 'image/webp'],
	['apng', 'image/apng'], ['ico', 'image/x-icon']
]);

const PROXY_IP_PLACEHOLDER = '192.0.2.1';
const PROXY_MAX_REDIRECTS = 20;
const PROXY_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const proxyService = {

	async rewriteHtml(c, html, emailId) {
		if (!html || !emailId) {
			return html;
		}
		const { r2Domain } = await settingService.query(c);
		return this.applyRewrite(html, this.rewriter(emailId, r2Domain), r2Domain);
	},

	restoreHtml(html) {
		if (!html) {
			return html;
		}
		return this.applyRestore(html);
	},

	async fetchImage(c, params) {
		const rawUrl = params.get('url');
		const emailId = params.get('emailId');
		if (!rawUrl || !/^[1-9]\d{0,12}$/.test(emailId || '')) return new Response(null, { status: 403 });
		try {
			const target = this.proxyTarget(rawUrl);
			if (!target) return new Response(null, { status: 400 });
			const sourceForms = [rawUrl, rawUrl.replace(/&/g, '&amp;'), rawUrl.replace(/^https:/i, '')];
			const match = await orm(c).select({ emailId: email.emailId }).from(email)
				.where(and(
					eq(email.emailId, Number(emailId)),
					or(...sourceForms.map(source => sql`instr(${email.content}, ${source}) > 0`))
				))
				.limit(1)
				.get();
			if (!match) return new Response(null, { status: 403 });

			return this.fetchValidatedImage(target);
		} catch {
			return new Response(null, { status: 502 });
		}
	},

	async fetchValidatedImage(initialTarget) {
		try {
			let target = initialTarget;

			const requestOptions = {
				redirect: 'manual',
				headers: {
					'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
					'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/jxl,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
					'Accept-Encoding': 'gzip, deflate, br, zstd',
					'X-Real-IP': PROXY_IP_PLACEHOLDER,
					'CF-Connecting-IP': PROXY_IP_PLACEHOLDER
				}
			};

			let res = await fetch(target.href, requestOptions);

			for (let redirects = 0; PROXY_REDIRECT_STATUSES.has(res.status); redirects++) {
				const location = res.headers.get('Location');
				await res.body?.cancel();
				if (redirects >= PROXY_MAX_REDIRECTS) {
					return new Response(null, { status: 502 });
				}
				target = this.proxyTarget(location, target);
				if (!target) {
					return new Response(null, { status: 502 });
				}
				res = await fetch(target.href, requestOptions);
			}

			if (!res.ok) {
				return res;
			}

			let type = res.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();

			if (!type || type === 'application/octet-stream') {
				const urlWithoutQuery = target.href.split(/[?#]/, 1)[0];
				const extension = urlWithoutQuery.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
				type = PROXY_IMAGE_EXTENSIONS.get(extension) || 'application/octet-stream';
			}

			if (!res.body || (type !== 'image/svg+xml' && (PROXY_BLOCKED_MEDIA_TYPES.has(type) || type.endsWith('+xml')))) {
				await res.body?.cancel();
				return new Response(null, { status: 415 });
			}

			if (type === 'image/svg+xml') {
				const svg = await this.sanitizeSvg(await res.text());
				if (!svg) return new Response(null, { status: 415 });
				return new Response(svg, {
					status: res.status,
					headers: new Headers({
						'Content-Type': 'image/svg+xml',
						'X-Content-Type-Options': 'nosniff',
						'Content-Security-Policy': "sandbox; default-src 'none'",
						'Referrer-Policy': 'no-referrer',
						'Cache-Control': 'public, max-age=3600'
					})
				});
			}

			const headers = new Headers({
				'Content-Type': type,
				'X-Content-Type-Options': 'nosniff',
				'Content-Security-Policy': "sandbox; default-src 'none'",
				'Referrer-Policy': 'no-referrer',
				'Cache-Control': 'public, max-age=3600'
			});

			const disposition = res.headers.get('Content-Disposition');
			if (disposition) {
				headers.set('Content-Disposition', disposition);
			}

			let body = res.body;
			const length = res.headers.get('Content-Length');
			const encoding = res.headers.get('Content-Encoding')?.toLowerCase();

			if (length && /^\d+$/.test(length) && Number.isSafeInteger(Number(length)) && (!encoding || encoding === 'identity')) {
				const { readable, writable } = new FixedLengthStream(Number(length));
				body.pipeTo(writable).catch(() => {});
				body = readable;
			}

			return new Response(body, { status: res.status, headers });
		} catch {
			return new Response(null, { status: 502 });
		}
	},

	sanitizeSvg(source) {
		let svg = String(source || '').match(/<svg\b[\s\S]*<\/svg\s*>/i)?.[0];
		if (!svg) return '';

		svg = svg.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, '');
		svg = svg.replace(/<(script|iframe|object|embed|foreignObject|audio|video|image|use|style|link|meta|animate|animateMotion|animateTransform|set|feImage)\b[^>]*>[\s\S]*?<\/\1\s*>|<(?:script|iframe|object|embed|foreignObject|audio|video|image|use|style|link|meta|animate|animateMotion|animateTransform|set|feImage)\b[^>]*\/?>/gi, '');
		svg = svg.replace(/\s+(?:on[a-z0-9_:-]*|style|srcdoc|xml:base)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
		svg = svg.replace(/\s+((?:xlink:)?href)\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+)/gi, (attribute, name, quotedValue, doubleQuotedValue, singleQuotedValue) => {
			const value = doubleQuotedValue ?? singleQuotedValue ?? quotedValue;
			return value.startsWith('#') ? attribute : '';
		});
		svg = svg.replace(/\s+([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (attribute, name) => {
			return /url\s*\(/i.test(attribute) ? '' : attribute;
		});

		return svg;
	},


	rewriter(emailId, r2Domain) {
		return raw => {
			const restored = this.fromProxyPath(raw);
			const url = restored || (this.shouldProxyUrl(raw, r2Domain) ? this.absoluteUrl(raw) : null);
			if (!url) return null;
			return '/proxy?' + new URLSearchParams({ url, emailId: String(emailId) });
		};
	},

	proxyTarget(rawUrl, base) {
		if (!rawUrl?.trim()) {
			return null;
		}
		try {
			const url = new URL(rawUrl, base);
			const host = url.hostname.replace(/\.$/, '');
			if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
				return null;
			}
			if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host) ||
				/\.(localhost|local|internal)$/.test(host)) {
				return null;
			}
			return url;
		} catch {
			return null;
		}
	},

	mediaTags(html) {
		return scanTags(html, (name, tail, closing) => name === 'picture' || (!closing &&
			(/^(img|source|video|audio|track|input|style)$/.test(name) || /\s(?:style|background)\s*=/i.test(tail))));
	},

	removeTrackingImages(tags, r2Domain) {
		const external = url => this.fromProxyPath(url) || this.shouldProxyUrl(url, r2Domain);
		const hasExternal = tag => ATTRS.some(key => external(tag.attrs.get(key))) ||
			tag.attrs.get('srcset')?.split(',').some(part => external(part.trim().split(/\s+/, 1)[0]));
		const tiny = tag => {
			const width = this.imageDimension(tag, 'width');
			const height = this.imageDimension(tag, 'height');
			return width === 0 || height === 0 || (width === 1 && height === 1);
		};

		let picture;
		for (const tag of tags) {
			if (tag.name === 'picture') {
				if (!tag.closing) {
					picture = { start: tag, external: false, tiny: false };
				} else {
					if (picture?.tiny && picture.external) {
						picture.start.remove = true;
						picture.start.end = tag.end;
					}
					picture = null;
				}
			} else if (tag.name === 'source' && picture && hasExternal(tag)) {
				picture.external = true;
			} else if (tag.name === 'img' && tiny(tag)) {
				if (picture) picture.tiny = true;
				if (hasExternal(tag)) {
					tag.remove = true;
					if (picture) picture.external = true;
				}
			}
		}
	},

	imageDimension(img, name) {
		const style = img.attrs.get('style') || '';
		const dimension = style.split(';').reverse().find(rule => rule.split(':', 1)[0].trim().toLowerCase() === name);
		const value = (dimension?.split(':')[1] || img.attrs.get(name) || '').replace(/\s*!important$/i, '').trim();
		if (/^(?:0+(?:\.0+)?|\.0+)(?:px|%)?$/i.test(value)) {
			return 0;
		}
		if (/^0*1(?:\.0+)?(?:px)?$/i.test(value)) {
			return 1;
		}
	},

	async applyRewrite(html, rewriteUrl, r2Domain) {
		const tags = this.mediaTags(html);
		this.removeTrackingImages(tags, r2Domain);
		const updates = [];
		for (const tag of tags) {
			if (tag.remove || tag.closing) continue;
			const { attrs } = tag;
			for (const key of ATTRS) {
				if (!attrs.has(key)) continue;
				updates.push(Promise.resolve(rewriteUrl(attrs.get(key))).then(path => {
					if (path) attrs.set(key, path);
				}));
			}
			if (attrs.has('srcset')) {
				updates.push(this.rewriteSrcset(attrs.get('srcset'), rewriteUrl).then(value => attrs.set('srcset', value)));
			}
			if (attrs.has('style')) {
				updates.push(this.rewriteCssUrls(attrs.get('style'), rewriteUrl).then(value => attrs.set('style', value)));
			}
			if (tag.name === 'style') {
				updates.push(this.rewriteCssUrls(tag.body, rewriteUrl).then(value => { tag.body = value; }));
			}
		}
		await Promise.all(updates);
		return renderTags(html, tags);
	},

	applyRestore(html) {
		const tags = this.mediaTags(html);
		for (const tag of tags) {
			const { attrs } = tag;
			for (const key of ATTRS) {
				const original = this.fromProxyPath(attrs.get(key));
				if (original) attrs.set(key, original);
			}
			if (attrs.has('srcset')) attrs.set('srcset', this.restoreSrcset(attrs.get('srcset')));
			if (attrs.has('style')) attrs.set('style', this.restoreCssUrls(attrs.get('style')));
			if (tag.name === 'style') tag.body = this.restoreCssUrls(tag.body);
		}
		return renderTags(html, tags);
	},

	fromProxyPath(raw) {
		if (!raw || !String(raw).includes('proxy?')) {
			return null;
		}
		try {
			const path = new URL(raw, 'https://proxy.invalid/');
			if (path.pathname !== '/proxy') {
				return null;
			}
			const original = path.searchParams.get('url');
			return /^https?:\/\//i.test(original || '') ? original : null;
		} catch {
			return null;
		}
	},

	absoluteUrl(value) {
		const trimmed = String(value).trim();
		if (trimmed.startsWith('//')) {
			return 'https:' + trimmed;
		}
		return trimmed;
	},

	shouldProxyUrl(raw, r2Domain) {
		if (!raw) {
			return false;
		}
		const value = String(raw).trim();
		if (!value || value.startsWith('{{domain}}') || /^(data:|blob:|cid:)/i.test(value)) {
			return false;
		}
		if (value.includes('proxy?url=')) {
			return false;
		}
		if (value.startsWith('//')) {
			return this.shouldProxyUrl('https:' + value, r2Domain);
		}
		if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) {
			return false;
		}

		let parsed;
		try {
			parsed = new URL(value);
		} catch {
			return false;
		}
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			return false;
		}
		const origin = this.r2Origin(r2Domain);
		return !(origin && parsed.origin === origin);
	},

	async rewriteSrcset(srcset, rewriteUrl) {
		const parts = await Promise.all(String(srcset).split(',').map(async part => {
			const bits = part.trim().split(/\s+/);
			const path = await rewriteUrl(bits[0]);
			if (path) {
				bits[0] = path;
			}
			return bits.join(' ');
		}));
		return parts.join(', ');
	},

	restoreSrcset(srcset) {
		return String(srcset).split(',').map(part => {
			const bits = part.trim().split(/\s+/);
			const original = this.fromProxyPath(bits[0]);
			if (original) {
				bits[0] = original;
			}
			return bits.join(' ');
		}).join(', ');
	},

	async rewriteCssUrls(css, rewriteUrl) {
		if (!css) {
			return css;
		}
		const pattern = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
		const paths = await Promise.all(Array.from(css.matchAll(pattern), match => rewriteUrl(match[2])));
		let index = 0;
		return css.replace(pattern, (match, quote) => {
			const path = paths[index++];
			return path ? 'url(' + quote + path + quote + ')' : match;
		});
	},

	restoreCssUrls(css) {
		if (!css) {
			return css;
		}
		return String(css).replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (match, quote, url) => {
			const original = this.fromProxyPath(url);
			if (!original) {
				return match;
			}
			return `url(${quote}${original}${quote})`;
		});
	},

	r2Origin(r2Domain) {
		if (!r2Domain) {
			return '';
		}
		try {
			const withScheme = /^https?:\/\//i.test(r2Domain) ? r2Domain : `https://${r2Domain}`;
			return new URL(withScheme).origin;
		} catch {
			return '';
		}
	}
};

export default proxyService;
