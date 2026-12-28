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
	await waitForPdfExportCompletion(doc, modal);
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

function waitForPdfExportCompletion(doc: Document, modal: HTMLElement): Promise<void> {
	return new Promise((resolve, reject) => {
		const existingNotices = new Set(Array.from(doc.querySelectorAll<HTMLElement>('.notice')));
		const view = doc.defaultView;
		let saveRequested = false;
		let timeout: number | undefined;
		let finished = false;
		const observer = new MutationObserver(check);
		const finish = (error?: Error) => {
			if (finished) return;
			finished = true;
			if (timeout !== undefined) view?.clearTimeout(timeout);
			observer.disconnect();
			modal.removeEventListener('click', onClick, true);
			doc.removeEventListener('keydown', onKeydown, true);
			if (error) reject(error); else resolve();
		};
		const onClick = (event: MouseEvent) => {
			const target = event.target instanceof Element ? event.target : undefined;
			const button = target?.closest('button');
			if (!button || !modal.contains(button)) return;
			if (button.classList.contains('mod-cta')) {
				saveRequested = true;
				return;
			}
			if (button.classList.contains('modal-close-button') || /cancel|close/i.test(button.textContent ?? '')) finish();
		};
		const onKeydown = (event: KeyboardEvent) => {
			if (event.key === 'Escape' && modal.isConnected) finish();
		};
		function check() {
			const notice = Array.from(doc.querySelectorAll<HTMLElement>('.notice')).find(item => !existingNotices.has(item));
			const message = notice?.textContent?.trim() ?? '';
			if (message.startsWith('PDF Saved to ')) { finish(); return; }
			if (message === 'Failed to save PDF.') { finish(new Error('Obsidian failed to save the mindmap PDF.')); return; }
			if (!modal.isConnected) {
				if (!saveRequested) { finish(); return; }
				if (timeout === undefined) timeout = view?.setTimeout(() => finish(new Error('Timed out waiting for Obsidian to finish saving the PDF.')), 120000);
			}
		}
		modal.addEventListener('click', onClick, true);
		doc.addEventListener('keydown', onKeydown, true);
		observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
		check();
	});
}
