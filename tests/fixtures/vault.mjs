import { DOMParser as LinkeDOMParser } from 'linkedom';

globalThis.DOMParser ??= LinkeDOMParser;

export const normalizePath = (path) => path.replace(/\/+$/, '');
export class TFolder {
	constructor(path, children = []) {
		this.path = path;
		this.name = path.split('/').pop();
		this.children = children;
	}
}
export class TFile {
	constructor(path) { this.path = path; this.basename = path.split('/').pop().replace(/\.[^.]+$/, ''); }
}
export class Notice { constructor(message) { fixtureState.notice = message; } }
export class Component {
	addChild(child) { return child; }
	removeChild() {}
	register() {}
	registerDomEvent(element, type, callback) {
		this.domEvents ??= [];
		this.domEvents.push({ element, type, callback });
	}
	registerInterval() {}
}
export class Plugin extends Component {}
export class ItemView extends Component {
	async setState(state) { this.state = state; }
}
export class Modal extends Component {
	static instances = [];
	constructor(app) { super(); this.app = app; Modal.instances.push(this); }
	open() { this.isOpen = true; }
}
export class PluginSettingTab extends Component {}
export class Setting {}
export function setIcon(element, icon) { element.icon = icon; }
export class MarkdownRenderChild extends Component {
	constructor(containerEl) { super(); this.containerEl = containerEl; }
}
export const Platform = { isDesktopApp: true };
export const fixtureState = { requestCalls: 0, requestHandler: undefined };
export async function requestUrl(options) {
	fixtureState.requestCalls++;
	if (fixtureState.requestHandler) return fixtureState.requestHandler(options);
	throw new Error('No network available in the test fixture.');
}
