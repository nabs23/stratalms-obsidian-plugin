import { Component, ItemView, type ViewStateResult } from 'obsidian';
import MindElixir, { SIDE } from 'mind-elixir';
import type { NodeObj } from 'mind-elixir';
import { readLocalMindmap } from '../study/local';
import { matchingMindmapNodes, type MindmapNode } from '../study/mindmap';
import { showError } from '../storage/vault';
import { markdownLabel } from '../converters/markdown';
import { exportNoteAsPdf } from '../markdown/pdf-export';
import { renderMindmapPng } from './mindmap-export';

export const MINDMAP_VIEW = 'stratalms-mindmap';

function toMindElixirNode(node: MindmapNode, doc: Document, query: string, matches: Map<MindmapNode, boolean>): NodeObj {
	const topic = doc.createElement('span');
	topic.textContent = node.label;
	return {
		id: node.id,
		topic: topic.innerHTML,
		expanded: true,
		children: node.children.filter(child => !query || matches.get(child)).map(child => toMindElixirNode(child, doc, query, matches)),
	};
}

export class MindmapView extends ItemView {
	private controls?: Component;
	getViewType(): string { return MINDMAP_VIEW; }
	getDisplayText(): string { return 'Mindmap'; }
	getIcon(): string { return 'git-fork'; }

	async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		if (this.controls) this.removeChild(this.controls);
		const controls = this.addChild(new Component());
		this.controls = controls;
		const root = this.contentEl;
		root.empty();
		const sourcePath = typeof state.sourcePath === 'string' ? state.sourcePath : '';
		const map = await readLocalMindmap(this.app, sourcePath).catch(error => { showError(error); return undefined; });
		if (this.controls !== controls) return;
		if (!map) { root.createEl('p', { text: 'No local mindmap is available.' }); return; }
		root.createEl('h2', { text: map.title });
		const toolbar = root.createDiv({ cls: 'stratalms-mindmap-toolbar' });
		const search = toolbar.createEl('input', { type: 'search', placeholder: 'Find a concept' });
		const fit = toolbar.createEl('button', { text: 'Fit map' });
		const exportButton = toolbar.createEl('button', { text: 'Export mindmap as PDF' });
		exportButton.disabled = true;
		const viewport = root.createDiv({ cls: 'stratalms-mindmap-viewport' });
		let mind: MindElixir | undefined;
		try {
			if (this.controls !== controls) return;
			mind = new MindElixir({
				el: viewport,
				direction: SIDE,
				editable: false,
				contextMenu: false,
				toolBar: false,
				keypress: false,
				compact: true,
			});
			controls.register(() => mind?.destroy());
			const matches = matchingMindmapNodes(map.tree, '');
			const initError = await mind.init({ nodeData: toMindElixirNode(map.tree, root.ownerDocument, '', matches), direction: SIDE });
			if (initError) throw initError;
			mind.scaleFit();
		} catch (error) {
			if (this.controls === controls) {
				root.createEl('p', { text: `Could not render mindmap with Mind Elixir: ${error instanceof Error ? error.message : 'unknown error'}` });
			}
			return;
		}
		if (this.controls !== controls) return;
		exportButton.disabled = false;
		controls.registerDomEvent(exportButton, 'click', () => {
			exportButton.disabled = true;
			exportButton.setText('Opening PDF export…');
			void (async () => {
				const png = await renderMindmapPng(root.ownerDocument, map.tree);
				const imageName = `Mindmap-${map.activityId}-${crypto.randomUUID()}.png`;
				const imagePath = `${map.dataFolder}/${imageName}`;
				const image = await this.app.vault.createBinary(imagePath, png);
				try {
					if (this.controls !== controls) return;
					const markdown = `# ${markdownLabel(map.title)}\n\n![[${image.name}]]\n`;
					await exportNoteAsPdf(this.app, map.dataFolder, `StrataLMS mindmap ${map.activityId}`, markdown);
				} finally {
					if (this.app.vault.getAbstractFileByPath(image.path) === image) await this.app.vault.delete(image);
				}
			})().catch(showError).finally(() => {
				exportButton.disabled = false;
				exportButton.setText('Export mindmap as PDF');
			});
		});
		controls.registerDomEvent(fit, 'click', () => mind?.scaleFit());
		controls.registerDomEvent(search, 'input', async () => {
			const query = search.value.trim();
			const matches = matchingMindmapNodes(map.tree, query);
			if (!mind) return;
			mind.refresh({ nodeData: toMindElixirNode(map.tree, root.ownerDocument, query, matches), direction: SIDE });
			mind.scaleFit();
		});
	}

	async onClose(): Promise<void> {
		if (this.controls) this.removeChild(this.controls);
		this.controls = undefined;
	}
}
