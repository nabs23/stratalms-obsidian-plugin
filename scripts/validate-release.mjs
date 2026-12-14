import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const readJson = (path) => JSON.parse(fs.readFileSync(path, 'utf8'));
const manifest = readJson('manifest.json');
const versions = readJson('versions.json');
const packageMetadata = readJson('package.json');
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const errors = [];
const sampleVaultFiles = new Set([
	'sample-vault/Welcome.md',
	'sample-vault/.obsidian/app.json',
	'sample-vault/.obsidian/appearance.json',
	'sample-vault/.obsidian/community-plugins.json',
	'sample-vault/.obsidian/core-plugins.json',
	'sample-vault/.obsidian/workspace.json',
]);

let trackedFiles = [];
try {
	trackedFiles = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
} catch {
	try {
		const index = fs.readFileSync('.git/index');
		const signature = index.toString('ascii', 0, 4);
		const version = index.readUInt32BE(4);
		if (signature !== 'DIRC' || (version !== 2 && version !== 3)) throw new Error('Unsupported Git index format.');
		let offset = 12;
		const entries = index.readUInt32BE(8);
		for (let entry = 0; entry < entries; entry++) {
			const start = offset;
			const flags = index.readUInt16BE(start + 60);
			offset = start + 62 + ((version === 3 && flags & 0x4000) ? 2 : 0);
			let end = offset;
			while (end < index.length && index[end] !== 0) end++;
			if (end === index.length) throw new Error('Malformed Git index path.');
			trackedFiles.push(index.toString('utf8', offset, end));
			offset = start + ((end + 1 - start + 7) & ~7);
		}
	} catch {
		errors.push('Could not inspect Git tracked files for generated release artifacts.');
	}
}

if (manifest.id !== 'stratalms') errors.push('manifest.json must use the stable plugin ID "stratalms".');
if (typeof manifest.version !== 'string' || !semver.test(manifest.version)) errors.push('manifest.json version must be valid SemVer.');
if (typeof manifest.minAppVersion !== 'string' || !semver.test(manifest.minAppVersion)) errors.push('manifest.json minAppVersion must be valid SemVer.');
if (packageMetadata.version !== manifest.version) errors.push('package.json and manifest.json versions must match.');
if (versions[manifest.version] !== manifest.minAppVersion) errors.push('versions.json must map the manifest version to minAppVersion.');
if (!fs.existsSync('main.js')) errors.push('Production build did not create root main.js.');
if (!fs.existsSync('manifest.json')) errors.push('Root manifest.json is missing.');
if (fs.existsSync('styles.css') && !fs.statSync('styles.css').isFile()) errors.push('Root styles.css must be a file.');
for (const path of trackedFiles) {
	if (path.startsWith('sample-vault/') && !sampleVaultFiles.has(path)) {
		errors.push(`Unexpected vault content must not be tracked: ${path}.`);
	}
	if (path === 'main.js' || path.endsWith('/main.js') || path.startsWith('node_modules/') || path.includes('/node_modules/') || path.startsWith('dist/')) {
		errors.push(`Generated output must not be tracked: ${path}.`);
	}
	if (/(?:^|\/)(?:\.env(?:\..*)?|id_(?:rsa|ed25519)|credentials\.json)$/i.test(path)
		|| /\.(?:pem|p12|pfx)$/i.test(path)) {
		errors.push(`Credential or private-key file must not be tracked: ${path}.`);
	}
	try {
		const content = fs.readFileSync(path, 'utf8');
		const credentialPatterns = [
			/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
			/\bAKIA[0-9A-Z]{16}\b/,
			/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b/,
			/\bxox[baprs]-[A-Za-z0-9-]{20,}\b/,
		];
		if (credentialPatterns.some(pattern => pattern.test(content))) {
			errors.push(`A high-confidence credential pattern was found in tracked file ${path}.`);
		}
		if (/\.(?:json|ya?ml|md)$/i.test(path)
			&& /["']?(?:password|passwd|access_token|refresh_token|api_key)["']?\s*:\s*["'](?!["'])(?!REDACTED|example|your[-_ ]|user[-_ ]entered|placeholder|change[-_ ]me)[^"'\s]{8,}["']/i.test(content)) {
			errors.push(`A populated credential field was found in tracked data file ${path}.`);
		}
	} catch {
		errors.push(`Could not read tracked file during credential audit: ${path}.`);
	}
}

const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined;
if (tag && (tag.startsWith('v') || tag !== manifest.version)) {
	errors.push(`Release tag "${tag}" must exactly match manifest version "${manifest.version}" without a leading v.`);
}

if (errors.length) {
	process.stderr.write('Release validation failed:\n');
	for (const error of errors) process.stderr.write(`- ${error}\n`);
	process.exitCode = 1;
} else {
	process.stdout.write(`Release metadata and root artifacts are valid for ${manifest.id} ${manifest.version}.\n`);
}
