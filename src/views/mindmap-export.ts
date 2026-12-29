import type { IPureNode } from 'markmap-common';
import type { MindmapNode } from '../study/mindmap';

function expandedNode(node: MindmapNode, doc: Document): IPureNode {
	const label = doc.createElement('span');
	label.textContent = node.label;
	return { content: label.innerHTML, children: node.children.map(child => expandedNode(child, doc)) };
}

export async function renderMindmapImage(doc: Document, tree: MindmapNode): Promise<string> {
	const renderWindow = doc.defaultView;
	if (!renderWindow) throw new Error('The mindmap window is unavailable.');
	const { Markmap } = await import('markmap-view');
	const svg = doc.body.createSvg('svg', { cls: 'stratalms-markmap-export' });
	try {
		const markmap = Markmap.create(svg, { duration: 0, zoom: false, pan: false, maxWidth: 260 });
		try {
			await markmap.setData(expandedNode(tree, doc));
			// Markmap applies the final positions on the next animation frame.
			await new Promise<void>(resolve => renderWindow.requestAnimationFrame(() => resolve()));
			const { x1, y1, x2, y2 } = markmap.state.rect;
			const padding = 12;
			const width = x2 - x1 + padding * 2;
			const height = y2 - y1 + padding * 2;
			const scale = Math.min(1, 640 / width, 480 / height);
			svg.setAttribute('viewBox', `${x1 - padding} ${y1 - padding} ${width} ${height}`);
			svg.setAttribute('width', String(width * scale));
			svg.setAttribute('height', String(height * scale));
			svg.removeClass('stratalms-markmap-export');
			const diagram = new XMLSerializer().serializeToString(svg);
			// The print view loads after the dialog closes, so keep the diagram in the note itself.
			return `<img alt="Mindmap" src="data:image/svg+xml,${encodeURIComponent(diagram)}">`;
		} finally {
			markmap.destroy();
		}
	} finally {
		svg.remove();
	}
}
