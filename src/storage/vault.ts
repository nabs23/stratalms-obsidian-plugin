import { safeName } from './paths';
import { normalizePath, Notice, type FileManager, TFile, Vault } from 'obsidian';

export class VaultStore {
	constructor(readonly vault: Vault, private readonly fileManager: FileManager) {}

	private vaultPath(path: string): string {
		const normalized = normalizePath(path);
		const config = normalizePath(this.vault.configDir).toLowerCase();
		const target = normalized.toLowerCase();
		if (target === config || target.startsWith(config + '/')) {
			throw new Error('Choose a backup directory outside the vault configuration folder.');
		}
		return normalized;
	}

	async ensureFolder(path: string): Promise<void> {
		const normalized = this.vaultPath(path).replace(/\/$/, '');
		if (!normalized) return;
		const parts = normalized.split('/');
		let current = '';
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (!this.vault.getAbstractFileByPath(current)) await this.vault.createFolder(current);
		}
	}

	async write(path: string, content: string): Promise<void> {
		const normalized = this.vaultPath(path);
		const slash = normalized.lastIndexOf('/');
		if (slash > 0) await this.ensureFolder(normalized.slice(0, slash));
		const existing = this.vault.getAbstractFileByPath(normalized);
		if (existing instanceof TFile) await this.vault.modify(existing, content);
		else await this.vault.create(normalized, content);
	}

	async read(path: string): Promise<string | null> {
		const file = this.vault.getAbstractFileByPath(this.vaultPath(path));
		return file instanceof TFile ? this.vault.read(file) : null;
	}

	async create(path: string, content: string): Promise<void> {
		const normalized = this.vaultPath(path);
		const slash = normalized.lastIndexOf('/');
		if (slash > 0) await this.ensureFolder(normalized.slice(0, slash));
		await this.vault.create(normalized, content);
	}

	async exists(path: string): Promise<boolean> {
		return this.vault.getAbstractFileByPath(this.vaultPath(path)) instanceof TFile;
	}

	async hasEntry(path: string): Promise<boolean> {
		return this.vault.getAbstractFileByPath(this.vaultPath(path)) !== null;
	}

	async move(from: string, to: string): Promise<void> {
		const file = this.vault.getAbstractFileByPath(this.vaultPath(from));
		if (!(file instanceof TFile)) return;
		const normalized = this.vaultPath(to);
		const slash = normalized.lastIndexOf('/');
		if (slash > 0) await this.ensureFolder(normalized.slice(0, slash));
		await this.fileManager.renameFile(file, normalized);
	}

	async process(path: string, transform: (content: string) => string): Promise<void> {
		const file = this.vault.getAbstractFileByPath(this.vaultPath(path));
		if (!(file instanceof TFile)) throw new Error(`Cannot update missing vault file: ${path}`);
		await this.vault.process(file, transform);
	}

	async trash(path: string): Promise<boolean> {
		const file = this.vault.getAbstractFileByPath(this.vaultPath(path));
		if (!(file instanceof TFile)) return false;
		await this.fileManager.trashFile(file);
		return true;
	}
}

export function instanceFolder(instanceUrl: string): string {
	try {
		const url = new URL(instanceUrl);
		const path = url.pathname.replace(/\/+$/, '') || '/';
		const identity = `${url.protocol}//${url.host}${path}`;
		if (url.protocol === 'https:' && !url.port && path === '/') return safeName(url.hostname, 'instance');
		let hash = 2166136261;
		for (const character of identity) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
		return `${safeName(url.hostname, 'instance')}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
	} catch {
		return safeName(instanceUrl.replace(/^https?:\/\//, ''), 'instance');
	}
}

export function showError(error: unknown): void {
	new Notice(error instanceof Error ? error.message : 'StrataLMS operation failed.');
}
