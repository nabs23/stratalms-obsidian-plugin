import { Component, ItemView, type ViewStateResult } from 'obsidian';
import type { IPureNode } from 'markmap-common';
import { readLocalMindmap } from '../study/local';
import { matchingMindmapNodes, type MindmapNode } from '../study/mindmap';
import { showError } from '../storage/vault';
import { markdownLabel } from '../converters/markdown';
import { exportNoteAsPdf } from '../markdown/pdf-export';
import { renderMindmapImage } from './mindmap-export';

export const MINDMAP_VIEW = 'stratalms-mindmap';

function toMarkmap(node: MindmapNode, depth = 0): IPureNode {
	return { content: node.label, children: node.children.map(child => toMarkmap(child, depth + 1)), payload: { fold: depth >= 1 ? 1 : 0 } };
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
		const toolbar = root.createDiv({ cls: 'stratalms-markmap-toolbar' });
		const search = toolbar.createEl('input', { type: 'search', placeholder: 'Find a concept' });
		const fit = toolbar.createEl('button', { text: 'Fit map' });
		const exportButton = toolbar.createEl('button', { text: 'Export mindmap as PDF' });
		exportButton.disabled = true;
		const viewport = root.createDiv({ cls: 'stratalms-markmap-viewport' });
		const svg = viewport.createSvg('svg', { cls: 'stratalms-markmap' });
		let markmap: Awaited<ReturnType<typeof import('markmap-view').Markmap.create>> | undefined;
		try {
			const { Markmap } = await import('markmap-view');
			if (this.controls !== controls) return;
			markmap = Markmap.create(svg);
			const renderedMap = markmap;
			controls.register(() => renderedMap.destroy());
			const data = toMarkmap(map.tree);
			await markmap.setData(data);
			await markmap.fit();
		} catch (error) {
			if (this.controls === controls) {
				root.createEl('p', { text: `Could not render mindmap with Markmap: ${error instanceof Error ? error.message : 'unknown error'}` });
			}
			return;
		}
		if (this.controls !== controls) return;
		exportButton.disabled = false;
		controls.registerDomEvent(exportButton, 'click', () => {
			exportButton.disabled = true;
			exportButton.setText('Opening PDF export…');
			void (async () => {
				const diagram = await renderMindmapImage(root.ownerDocument, map.tree);
				if (this.controls !== controls) return;
				const markdown = `# ${markdownLabel(map.title)}\n\n${diagram}\n`;
				await exportNoteAsPdf(this.app, map.dataFolder, `StrataLMS mindmap ${map.activityId}`, markdown);
			})().catch(showError).finally(() => {
				exportButton.disabled = false;
				exportButton.setText('Export mindmap as PDF');
			});
		});
		controls.registerDomEvent(fit, 'click', () => markmap?.fit());
		controls.registerDomEvent(search, 'input', () => {
			const query = search.value.trim();
			const matches = matchingMindmapNodes(map.tree, query);
			const filtered = (node: MindmapNode): IPureNode => ({
				content: node.label,
				children: node.children.filter(child => matches.get(child)).map(child => filtered(child)),
				payload: { fold: 0 },
			});
			void markmap?.setData(query ? filtered(map.tree) : toMarkmap(map.tree)).then(() => markmap?.fit());
		});
	}

	async onClose(): Promise<void> {
		if (this.controls) this.removeChild(this.controls);
		this.controls = undefined;
	}
}
