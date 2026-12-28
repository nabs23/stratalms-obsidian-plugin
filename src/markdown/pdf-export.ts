import type { App, TFile, WorkspaceLeaf } from 'obsidian';

const activeExports = new WeakSet<App>();

export async function exportNoteAsPdf(
	app: App,
	folder: string,
	name: string,
	markdown: string,
): Promise<void> {
	if (activeExports.has(app)) throw new Error('Close the current PDF export before starting another.');
	const path = `${folder}/${name} ${crypto.randomUUID()}`;
	const previousLeaf = app.workspace.getMostRecentLeaf();
	let exportLeaf: WorkspaceLeaf | undefined;
	let note: TFile | undefined;
	activeExports.add(app);
	try {
		note = await app.vault.create(`${path}.md`, markdown);
		exportLeaf = app.workspace.getLeaf('tab');
		await exportLeaf.openFile(note);
		// Obsidian reads the note from its cache after closing the export dialog.
		await app.vault.cachedRead(note);
		app.workspace.setActiveLeaf(exportLeaf, { focus: true });
		await launchBuiltInPdfExport(app, exportLeaf.view.containerEl.ownerDocument);
	} finally {
		try {
			exportLeaf?.detach();
			if (exportLeaf && previousLeaf) app.workspace.setActiveLeaf(previousLeaf, { focus: true });
		} finally {
			activeExports.delete(app);
			if (note && app.vault.getAbstractFileByPath(note.path) === note) await app.vault.delete(note);
		}
	}
}

async function launchBuiltInPdfExport(app: App, doc: Document): Promise<void> {
	const existing = new Set(Array.from(doc.querySelectorAll<HTMLElement>('.modal')));
	const commandManager = (app as unknown as { commands?: { executeCommandById?: (id: string) => boolean | void } }).commands;
	if (!commandManager?.executeCommandById || commandManager.executeCommandById('workspace:export-pdf') === false) {
		throw new Error('Obsidian’s built-in PDF export command is unavailable. Update Obsidian and try again.');
	}
	const modal = await waitForExportModal(doc, existing);
	await waitForModalClose(doc, modal);
}

function waitForExportModal(doc: Document, existing: ReadonlySet<HTMLElement>): Promise<HTMLElement> {
	return new Promise((resolve, reject) => {
		const findModal = () => Array.from(doc.querySelectorAll<HTMLElement>('.modal')).find(modal => !existing.has(modal));
		const alreadyOpen = findModal();
		if (alreadyOpen) { resolve(alreadyOpen); return; }
		const observer = new MutationObserver(() => {
			const modal = findModal();
			if (!modal) return;
			window.clearTimeout(timeout);
			observer.disconnect();
			resolve(modal);
		});
		const timeout = window.setTimeout(() => {
			observer.disconnect();
			reject(new Error('Obsidian’s PDF export dialog did not open.'));
		}, 5000);
		observer.observe(doc.body, { childList: true, subtree: true });
	});
}

function waitForModalClose(doc: Document, modal: HTMLElement): Promise<void> {
	if (!modal.isConnected) return Promise.resolve();
	return new Promise(resolve => {
		const observer = new MutationObserver(() => {
			if (modal.isConnected) return;
			observer.disconnect();
			resolve();
		});
		observer.observe(doc.body, { childList: true, subtree: true });
	});
}
