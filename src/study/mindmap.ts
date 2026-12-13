export interface MindmapNode { id: string; label: string; children: MindmapNode[] }

export function fitMindmapZoom(viewWidth: number, viewHeight: number, contentWidth: number, contentHeight: number): number {
	if (![viewWidth, viewHeight, contentWidth, contentHeight].every(Number.isFinite)
		|| viewWidth <= 0 || viewHeight <= 0 || contentWidth <= 0 || contentHeight <= 0) return 1;
	return Math.max(0.1, Math.min(1, (viewWidth - 24) / contentWidth, (viewHeight - 24) / contentHeight));
}

export function matchingMindmapNodes(root: MindmapNode, query: string): Map<MindmapNode, boolean> {
	const normalizedQuery = query.trim().toLocaleLowerCase();
	const matches = new Map<MindmapNode, boolean>();
	const pending: { node: MindmapNode; visited: boolean }[] = [{ node: root, visited: false }];
	while (pending.length) {
		const current = pending.pop();
		if (!current) continue;
		if (current.visited) {
			matches.set(current.node, !normalizedQuery
				|| current.node.label.toLocaleLowerCase().includes(normalizedQuery)
				|| current.node.children.some(child => matches.get(child) === true));
			continue;
		}
		pending.push({ node: current.node, visited: true });
		for (const child of current.node.children) pending.push({ node: child, visited: false });
	}
	return matches;
}

export function normalizeMindmap(value: unknown): MindmapNode | undefined {
	let root: MindmapNode | undefined;
	let sequence = 0;
	const visit = (item: unknown, depth: number): MindmapNode | undefined => {
		if (depth > 30 || !item || typeof item !== 'object' || Array.isArray(item)) return;
		const record = item as Record<string, unknown>;
		const rawLabel = record.name ?? record.label ?? record.text ?? record.title;
		if (typeof rawLabel !== 'string' || !rawLabel.trim()) return;
		const node = { id: (typeof record.id === 'string' || typeof record.id === 'number' ? String(record.id) : String(++sequence)), label: rawLabel.trim(), children: [] as MindmapNode[] };
		const children = Array.isArray(record.children) ? record.children : [];
		node.children = children.flatMap(child => {
			const normalized = visit(child, depth + 1);
			return normalized ? [normalized] : [];
		});
		return node;
	};
	if (value && typeof value === 'object' && !Array.isArray(value)) {
		const record = value as Record<string, unknown>;
		if (Array.isArray(record.nodes)) {
			const candidates = record.nodes.flatMap(item => {
				const normalized = visit(item, 0);
				return normalized ? [normalized] : [];
			});
			const seenIds = new Set<string>();
			const nodes = candidates.filter(node => {
				if (seenIds.has(node.id)) return false;
				seenIds.add(node.id);
				return true;
			});
			const ids = new Map(nodes.map(node => [node.id, node]));
			const linked = new Set<string>();
			const parents = new Map(nodes.map(node => [node.id, node.id]));
			const ranks = new Map(nodes.map(node => [node.id, 0]));
			const find = (id: string): string => {
				const parent = parents.get(id) ?? id;
				if (parent === id) return id;
				const root = find(parent);
				parents.set(id, root);
				return root;
			};
			const join = (left: string, right: string): boolean => {
				const leftRoot = find(left);
				const rightRoot = find(right);
				if (leftRoot === rightRoot) return false;
				const leftRank = ranks.get(leftRoot) ?? 0;
				const rightRank = ranks.get(rightRoot) ?? 0;
				if (leftRank < rightRank) parents.set(leftRoot, rightRoot);
				else {
					parents.set(rightRoot, leftRoot);
					if (leftRank === rightRank) ranks.set(leftRoot, leftRank + 1);
				}
				return true;
			};
			if (Array.isArray(record.edges)) for (const edge of record.edges) {
				if (!edge || typeof edge !== 'object') continue;
				const link = edge as Record<string, unknown>;
				const edgeId = (id: unknown) => typeof id === 'string' || typeof id === 'number' ? String(id) : '';
				const parent = ids.get(edgeId(link.source ?? link.from));
				const child = ids.get(edgeId(link.target ?? link.to));
				if (parent && child && parent !== child && !linked.has(child.id) && join(parent.id, child.id)) {
					parent.children.push(child);
					linked.add(child.id);
				}
			}
			const roots = nodes.filter(node => !linked.has(node.id));
			if (roots.length === 1) return roots[0];
			if (roots.length > 1) {
				const rawLabel = record.name ?? record.label ?? record.title;
				return {
					id: '__stratalms_mindmap_root__',
					label: typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim() : 'Mindmap',
					children: roots,
				};
			}
			root = nodes[0];
			if (root) return root;
			return undefined;
		}
		return visit(value, 0);
	}
	return root;
}
