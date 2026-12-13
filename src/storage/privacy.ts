const secretField = /^(?:(?:(?:access|refresh|id|session|bearer|api|oauth|user|remember|csrf|jwt)[_-]?)?token|auth(?:orization)?|bearer|password|(?:(?:client|api|app|consumer|shared)[_-]?)?secret(?:[_-]?key)?|private[_-]?key|(?:api|client|consumer)[_-]?key|(?:(?:service|user|database|db)[_-]?)?credentials?|jwt|signature|set[_-]?cookie|cookie)$/i;
const secretQuery = /([?&#](?:amp;|#0*38;|#x0*26;)?)([^=&#\s"'<>)]*)=([^&#\s"'<>)]*)/gi;
const secretQueryNames = new Set([
	'accesstoken', 'refreshtoken', 'idtoken', 'sessiontoken', 'bearertoken', 'apitoken', 'oauthtoken', 'usertoken', 'remembertoken', 'csrftoken',
	'auth', 'authorization', 'token', 'password', 'clientsecret', 'apisecret', 'appsecret', 'consumersecret', 'sharedsecret',
	'apikey', 'clientkey', 'consumerkey', 'privatekey', 'credential', 'credentials', 'jwt', 'jwttoken', 'setcookie', 'cookie',
	'signature', 'sig', 'policy', 'googleaccessid', 'xamzsignature', 'xamzcredential', 'xamzsecuritytoken',
	'xgoogsignature', 'xgoogcredential',
]);

export function redactSensitiveText(value: string): string {
	return value.replace(secretQuery, (match, separator: string, rawName: string) => {
		let name = rawName;
		try { name = decodeURIComponent(rawName.replaceAll('+', ' ')); } catch { /* Compare malformed keys as written. */ }
		if (!secretQueryNames.has(name.toLowerCase().replace(/[_-]/g, ''))) return match;
		return `${separator}${rawName}=REDACTED`;
	}).replace(/(https?:\/\/)[^/@\s]+@/gi, '$1');
}

export function sanitizeForStorage(value: unknown): unknown {
	if (typeof value === 'string') return redactSensitiveText(value);
	if (Array.isArray(value)) return value.map(sanitizeForStorage);
	if (value && typeof value === 'object') {
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [
			key, secretField.test(key) ? '[redacted]' : sanitizeForStorage(item),
		]));
	}
	return value;
}

export function sanitizeAssessmentForStorage(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sanitizeAssessmentForStorage);
	if (!value || typeof value !== 'object') return sanitizeForStorage(value);
	return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
		const normalized = key.replace(/[_-]/g, '').toLowerCase();
		const answerRevealField = normalized === 'correct' || normalized.startsWith('correct')
			|| normalized.startsWith('answer') || normalized === 'iscorrect'
			|| ['solution', 'rationale', 'feedback', 'explanation', 'markingguide'].some(prefix => normalized.startsWith(prefix));
		if (answerRevealField) return [];
		return [[key, sanitizeAssessmentForStorage(item)]];
	}));
}
