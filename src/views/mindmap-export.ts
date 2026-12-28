import MindElixir, { SIDE } from 'mind-elixir';
import type { NodeObj } from 'mind-elixir';
import type { MindmapNode } from '../study/mindmap';


function toMindElixirNode(node: MindmapNode, doc: Document): NodeObj {
	const topic = doc.createElement('span');
	topic.textContent = node.label;
	return { id: node.id, topic: topic.innerHTML, expanded: true, children: node.children.map(child => toMindElixirNode(child, doc)) };
}


function renderPng(doc: Document, map: HTMLElement, tree: MindmapNode): ArrayBuffer {
	const view = doc.defaultView;
	if (!view) throw new Error('The mindmap window is unavailable.');
	const mapCanvas = map.querySelector<HTMLElement>('.map-canvas');
	const transform = mapCanvas ? view.getComputedStyle(mapCanvas).transform : 'none';
	const matrix = transform.match(/^matrix\(([-\d.e]+),\s*([-\d.e]+)/i);
	const layoutScale = matrix ? Math.hypot(Number(matrix[1]), Number(matrix[2])) : 1;
	const unscale = layoutScale > 0 ? layoutScale : 1;
	const mapRect = map.getBoundingClientRect();
	const nodeElements = new Map(Array.from(map.querySelectorAll<HTMLElement>('.me-tpc[data-nodeid]')).map(el => [el.dataset.nodeid ?? '', el]));
	type PositionedNode = { node: MindmapNode; element: HTMLElement; x: number; y: number; width: number; height: number; children: PositionedNode[] };
	const position = (node: MindmapNode): PositionedNode => {
		const element = nodeElements.get('me' + node.id);
		if (!element) throw new Error('Mind Elixir did not render every mindmap topic.');
		const rect = element.getBoundingClientRect();
		return {
			node,
			element,
			x: (rect.left - mapRect.left) / unscale,
			y: (rect.top - mapRect.top) / unscale,
			width: rect.width / unscale,
			height: rect.height / unscale,
			children: node.children.map(position),
		};
	};
	const root = position(tree);
	const all: PositionedNode[] = [];
	const visit = (node: PositionedNode) => { all.push(node); node.children.forEach(visit); };
	visit(root);
	const minX = Math.min(...all.map(node => node.x));
	const minY = Math.min(...all.map(node => node.y));
	const maxX = Math.max(...all.map(node => node.x + node.width));
	const maxY = Math.max(...all.map(node => node.y + node.height));
	const width = 1800;
	const height = 1200;
	const padding = 72;
	const scale = Math.min((width - padding * 2) / Math.max(1, maxX - minX), (height - padding * 2) / Math.max(1, maxY - minY));
	const canvas = doc.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (!context) throw new Error('Could not prepare the mindmap image for PDF export.');
	context.fillStyle = '#ffffff';
	context.fillRect(0, 0, width, height);
	const xOf = (node: PositionedNode) => padding + (node.x - minX) * scale;
	const yOf = (node: PositionedNode) => padding + (node.y - minY) * scale;
	const centerY = (node: PositionedNode) => yOf(node) + node.height * scale / 2;
	const connect = (parent: PositionedNode, child: PositionedNode, branchColor: string) => {
		const parentOnLeft = xOf(parent) < xOf(child);
		const startX = parentOnLeft ? xOf(parent) + parent.width * scale : xOf(parent);
		const endX = parentOnLeft ? xOf(child) : xOf(child) + child.width * scale;
		const midX = (startX + endX) / 2;
		context.beginPath();
		context.moveTo(startX, centerY(parent));
		context.bezierCurveTo(midX, centerY(parent), midX, centerY(child), endX, centerY(child));
		context.strokeStyle = branchColor;
		context.lineWidth = Math.max(2, 3 * scale);
		context.stroke();
	};
	const draw = (node: PositionedNode, branchColor = '#536dfe', depth = 0) => {
		const style = view.getComputedStyle(node.element);
		const x = xOf(node);
		const y = yOf(node);
		const nodeWidth = node.width * scale;
		const nodeHeight = node.height * scale;
		const color = depth === 0 ? '#ffffff' : style.color || '#243247';
		const stroke = depth <= 1 && style.borderTopColor && style.borderTopColor !== 'rgba(0, 0, 0, 0)' ? style.borderTopColor : branchColor;
		context.beginPath();
		context.roundRect(x, y, nodeWidth, nodeHeight, depth === 0 ? 16 : 9);
		context.fillStyle = depth === 0 ? '#334e68' : (style.backgroundColor && style.backgroundColor !== 'rgba(0, 0, 0, 0)' ? style.backgroundColor : '#f8fafc');
		context.fill();
		context.strokeStyle = depth === 0 ? '#334e68' : stroke;
		context.lineWidth = depth === 0 ? 0 : Math.max(1.5, 2 * scale);
		context.stroke();
		const fontSize = Number.parseFloat(style.fontSize) || 16;
		context.font = (style.fontWeight || '400') + ' ' + Math.max(11, fontSize * scale) + 'px ' + style.fontFamily;
		context.fillStyle = color;
		context.textAlign = 'center';
		context.textBaseline = 'middle';
		const label = node.node.label;
		const maxTextWidth = Math.max(1, nodeWidth - 28 * scale);
		const words = label.split(/\s+/);
		const lines: string[] = [];
		let line = '';
		for (const word of words) {
			const candidate = line ? line + ' ' + word : word;
			if (line && context.measureText(candidate).width > maxTextWidth) { lines.push(line); line = word; }
			else line = candidate;
		}
		if (line) lines.push(line);
		const lineHeight = Math.max(14, fontSize * scale * 1.35);
		const textY = y + nodeHeight / 2 - ((lines.length - 1) * lineHeight) / 2;
		lines.forEach((text, index) => context.fillText(text, x + nodeWidth / 2, textY + index * lineHeight, maxTextWidth));
		for (const child of node.children) {
			const childBranchColor = depth === 0 ? (view.getComputedStyle(child.element).borderTopColor || '#536dfe') : branchColor;
			connect(node, child, childBranchColor);
			draw(child, childBranchColor, depth + 1);
		}
	};
	draw(root);
	const encoded = canvas.toDataURL('image/png').split(',')[1];
	if (!encoded) throw new Error('Could not encode the mindmap image for PDF export.');
	const binary = view.atob(encoded);
	const png = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) png[index] = binary.charCodeAt(index);
	return png.buffer;
}

export async function renderMindmapPng(doc: Document, tree: MindmapNode): Promise<ArrayBuffer> {
	if (!doc.defaultView) throw new Error('The mindmap window is unavailable.');
	const host = doc.createElement('div');
	host.className = 'stratalms-mindmap-export';
	doc.body.appendChild(host);
	try {
		const mind = new MindElixir({
			el: host,
			direction: SIDE,
			editable: false,
			contextMenu: false,
			toolBar: false,
			keypress: false,
			compact: true,
		});
		try {
			const initError = await mind.init({ nodeData: toMindElixirNode(tree, doc), direction: SIDE });
			if (initError) throw initError;
			mind.scaleFit();
			const map = host.querySelector<HTMLElement>('.map-container');
			if (!map) throw new Error('Mind Elixir did not render the mindmap.');
			return renderPng(doc, map, tree);
		} finally {
			mind.destroy();
		}
	} finally {
		host.remove();
	}
}
