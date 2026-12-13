import { normalizePath, Notice, TFile, Vault } from 'obsidian';

export class VaultStore {
	constructor(private readonly vault: Vault) {}

	async ensureFolder(path: string): Promise<void> {
		const normalized = normalizePath(path).replace(/\/$/, '');
		if (!normalized) return;
		const parts = normalized.split('/');
		let current = '';
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (!this.vault.getAbstractFileByPath(current)) await this.vault.createFolder(current);
		}
	}

	async write(path: string, content: string): Promise<void> {
		const normalized = normalizePath(path);
		const slash = normalized.lastIndexOf('/');
		if (slash > 0) await this.ensureFolder(normalized.slice(0, slash));
		const existing = this.vault.getAbstractFileByPath(normalized);
		if (existing instanceof TFile) await this.vault.modify(existing, content);
		else await this.vault.create(normalized, content);
	}

	async read(path: string): Promise<string | null> {
		const file = this.vault.getAbstractFileByPath(normalizePath(path));
		return file instanceof TFile ? this.vault.read(file) : null;
	}

	async exists(path: string): Promise<boolean> {
		return this.vault.getAbstractFileByPath(normalizePath(path)) instanceof TFile;
	}

	async move(from: string, to: string): Promise<void> {
		const file = this.vault.getAbstractFileByPath(normalizePath(from));
		if (!(file instanceof TFile)) return;
		const normalized = normalizePath(to);
		const slash = normalized.lastIndexOf('/');
		if (slash > 0) await this.ensureFolder(normalized.slice(0, slash));
		await this.vault.rename(file, normalized);
	}
}

export function safeName(value: string, fallback: string): string {
	const cleaned = value.trim().replace(/[\\/:*?"<>|#^[\]]/g, '').replace(/\s+/g, ' ');
	return cleaned || fallback;
}

export function instanceFolder(instanceUrl: string): string {
	try {
		return safeName(new URL(instanceUrl).hostname, 'instance');
	} catch {
		return safeName(instanceUrl.replace(/^https?:\/\//, ''), 'instance');
	}
}

export function showError(error: unknown): void {
	new Notice(error instanceof Error ? error.message : 'StrataLMS operation failed.');
}
