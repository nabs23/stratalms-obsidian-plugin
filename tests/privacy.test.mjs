import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const { sanitizeAssessmentForStorage, sanitizeForStorage } = await createJiti(import.meta.url).import('../src/storage/privacy.ts');

test('redacts credential fields and signed URL query values in saved activity data', () => {
	const clean = sanitizeForStorage({
		token: 'session-secret',
		image_url: 'https://user:password@cdn.example/photo.png?X-Amz-Signature=signature-secret&size=large',
		google_url: 'https://storage.example/photo.png?X-Goog-Credential=service-account-secret&X-Goog-Signature=google-signature-secret&X-Goog-Expires=900',
		cloudfront_url: 'https://cdn.example/photo.png?Policy=cloudfront-policy-secret&Signature=cloudfront-signature-secret&Key-Pair-Id=public-id',
		credential_url: 'https://api.example/resource?client_secret=client-secret&private_key=private-key-secret&jwt_token=jwt-secret',
		encoded_url: 'https://cdn.example/photo.png?%61ccess%5Ftoken=encoded-access-secret&%73ignature=encoded-signature-secret&refresh_token=url-refresh-secret&sessionToken=url-session-secret',
		fragment_url: 'https://auth.example/callback#access_token=fragment-access-secret&state=public-state',
		content: '<img src="/photo.png?access_token=asset-secret"> <img src="/chart.png?size=small&amp;token=html-secret"> <a href="/encoded?%74oken=encoded-html-secret">link</a>',
		credentials: { refresh_token: 'refresh-secret', sessionToken: 'session-secret', csrf_token: 'csrf-secret', cookie: 'cookie-secret' },
		api_secret: 'api-secret', private_key: 'private-key-secret', service_credentials: 'credentials-secret', jwt: 'jwt-field-secret', jwt_token: 'jwt-token-field-secret',
		items: [{ client_secret: 'another-secret' }],
	});
	assert.deepEqual(clean, {
		token: '[redacted]',
		image_url: 'https://cdn.example/photo.png?X-Amz-Signature=REDACTED&size=large',
		google_url: 'https://storage.example/photo.png?X-Goog-Credential=REDACTED&X-Goog-Signature=REDACTED&X-Goog-Expires=900',
		cloudfront_url: 'https://cdn.example/photo.png?Policy=REDACTED&Signature=REDACTED&Key-Pair-Id=public-id',
		credential_url: 'https://api.example/resource?client_secret=REDACTED&private_key=REDACTED&jwt_token=REDACTED',
		encoded_url: 'https://cdn.example/photo.png?%61ccess%5Ftoken=REDACTED&%73ignature=REDACTED&refresh_token=REDACTED&sessionToken=REDACTED',
		fragment_url: 'https://auth.example/callback#access_token=REDACTED&state=public-state',
		content: '<img src="/photo.png?access_token=REDACTED"> <img src="/chart.png?size=small&amp;token=REDACTED"> <a href="/encoded?%74oken=REDACTED">link</a>',
		credentials: '[redacted]',
		api_secret: '[redacted]', private_key: '[redacted]', service_credentials: '[redacted]', jwt: '[redacted]', jwt_token: '[redacted]',
		items: [{ client_secret: '[redacted]' }],
	});
	assert.doesNotMatch(JSON.stringify(clean), /session-secret|password|signature-secret|google-signature-secret|service-account-secret|cloudfront-policy-secret|cloudfront-signature-secret|client-secret|private-key-secret|jwt-secret|api-secret|credentials-secret|jwt-field-secret|jwt-token-field-secret|asset-secret|html-secret|encoded-access-secret|encoded-signature-secret|url-refresh-secret|url-session-secret|encoded-html-secret|fragment-access-secret|refresh-secret|csrf-secret|cookie-secret|another-secret/);
});

test('removes answer-key fields recursively from assessment backups while retaining question text', () => {
	const clean = sanitizeAssessmentForStorage({
		id: 4,
		questions: [{
			text: 'Choose one', correct_option_ids: ['b'], answer_key: 'private',
			options: [{ text: 'First', is_correct: false }, { text: 'Second', isCorrect: true }],
		}],
	});
	assert.deepEqual(clean, { id: 4, questions: [{ text: 'Choose one', options: [{ text: 'First' }, { text: 'Second' }] }] });
});
