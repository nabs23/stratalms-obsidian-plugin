import { Component, ItemView, type ViewStateResult } from 'obsidian';
import { localCourseMarkdownFiles, readLocalMindmap } from '../study/local';
import { fitMindmapZoom, matchingMindmapNodes, type MindmapNode } from '../study/mindmap';
import { showError } from '../storage/vault';

export const MINDMAP_VIEW = 'stratalms-mindmap';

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
		const map = await readLocalMindmap(this.app, typeof state.sourcePath === 'string' ? state.sourcePath : '').catch(showError);
		if (this.controls !== controls) return;
		if (!map) { root.createEl('p', { text: 'No local mindmap is available.' }); return; }
		root.createEl('h2', { text: map.title });
		const search = root.createEl('input', { type: 'search', placeholder: 'Find a concept' });
		const viewport = root.createDiv({ cls: 'stratalms-mindmap-viewport' });
		const tree = viewport.createDiv({ cls: 'stratalms-mindmap' });
		let renderedControls = controls.addChild(new Component());
		let zoom = 1;
		const setZoom = (value: number) => {
			zoom = Math.max(0.1, Math.min(2, value));
			tree.style.setProperty('--mindmap-zoom', String(zoom));
		};
		const zoomOut = root.createEl('button', { text: 'Zoom out' });
		controls.registerDomEvent(zoomOut, 'click', () => setZoom(zoom - 0.1));
		const zoomIn = root.createEl('button', { text: 'Zoom in' });
		controls.registerDomEvent(zoomIn, 'click', () => setZoom(zoom + 0.1));
		const fit = root.createEl('button', { text: 'Fit' });
		controls.registerDomEvent(fit, 'click', () => {
			tree.querySelectorAll('details').forEach(details => { details.open = details.parentElement?.parentElement === tree; });
			setZoom(fitMindmapZoom(viewport.clientWidth, viewport.clientHeight, tree.scrollWidth, tree.scrollHeight));
			viewport.scrollTo({ top: 0, left: 0 });
		});
		let pointerId: number | undefined;
		let dragStartX = 0;
		let dragStartY = 0;
		let scrollStartLeft = 0;
		let scrollStartTop = 0;
		let dragged = false;
		controls.registerDomEvent(viewport, 'pointerdown', event => {
			if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button, summary'))) return;
			pointerId = event.pointerId;
			dragStartX = event.clientX;
			dragStartY = event.clientY;
			scrollStartLeft = viewport.scrollLeft;
			scrollStartTop = viewport.scrollTop;
			dragged = false;
			viewport.setPointerCapture(event.pointerId);
		});
		controls.registerDomEvent(viewport, 'pointermove', event => {
			if (event.pointerId !== pointerId) return;
			const dx = event.clientX - dragStartX;
			const dy = event.clientY - dragStartY;
			if (!dragged && Math.hypot(dx, dy) < 4) return;
			dragged = true;
			viewport.scrollLeft = scrollStartLeft - dx;
			viewport.scrollTop = scrollStartTop - dy;
		});
		const endPan = (event: PointerEvent) => {
			if (event.pointerId !== pointerId) return;
			if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
			pointerId = undefined;
		};
		controls.registerDomEvent(viewport, 'pointerup', endPan);
		controls.registerDomEvent(viewport, 'pointercancel', endPan);
		controls.registerDomEvent(viewport, 'click', event => {
			if (!dragged) return;
			event.preventDefault();
			event.stopPropagation();
			dragged = false;
		});
		const notes = new Map<string, string[]>();
		for (const file of localCourseMarkdownFiles(this.app, typeof state.sourcePath === 'string' ? state.sourcePath : '')) {
			const key = file.basename.trim().toLocaleLowerCase();
			const matches = notes.get(key) ?? [];
			matches.push(file.path);
			notes.set(key, matches);
		}
		const render = (query = '') => {
			controls.removeChild(renderedControls);
			renderedControls = controls.addChild(new Component());
			tree.empty();
			const queryMatches = matchingMindmapNodes(map.tree, query);
			const pending: { node: MindmapNode; parent: HTMLElement; depth: number }[] = [{ node: map.tree, parent: tree, depth: 0 }];
			while (pending.length) {
				const current = pending.pop();
				if (!current || queryMatches.get(current.node) !== true) continue;
				const { node, parent, depth } = current;
				const match = !query || node.label.toLocaleLowerCase().includes(query.toLocaleLowerCase());
				const row = parent.createDiv({ cls: 'stratalms-mindmap-node' });
				row.dataset.label = node.label.toLocaleLowerCase();
				row.style.setProperty('--mindmap-depth', String(depth));
				const related = notes.get(node.label.toLocaleLowerCase()) ?? [];
				if (related.length === 1) {
					const open = row.createEl('button', { text: node.label, cls: match ? '' : 'stratalms-mindmap-muted' });
						renderedControls.registerDomEvent(open, 'click', () => {
						void this.app.workspace.openLinkText(related[0] ?? '', state.sourcePath as string, false).catch(showError);
					});
				} else row.createSpan({ text: node.label, cls: match ? '' : 'stratalms-mindmap-muted' });
				if (node.children.length) {
					const details = row.createEl('details');
					details.open = !!query || depth < 2;
					details.createEl('summary', { text: `${node.children.length} concepts` });
					const children = details.createDiv();
					for (let index = node.children.length - 1; index >= 0; index--) {
						const child = node.children[index];
						if (child) pending.push({ node: child, parent: children, depth: depth + 1 });
					}
				}
			}
		};
		controls.registerDomEvent(search, 'input', () => {
			const query = search.value.trim();
			render(query);
			if (query) tree.querySelector('.stratalms-mindmap-node:not(.stratalms-mindmap-muted)')?.scrollIntoView({ block: 'nearest' });
		});
		const expand = root.createEl('button', { text: 'Expand all' });
		controls.registerDomEvent(expand, 'click', () => tree.querySelectorAll('details').forEach(details => { details.open = true; }));
		const collapse = root.createEl('button', { text: 'Collapse all' });
		controls.registerDomEvent(collapse, 'click', () => tree.querySelectorAll('details').forEach(details => { details.open = false; }));
		render();
	}
}
