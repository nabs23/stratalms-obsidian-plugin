export function normalizePath(path) { return path.replace(/\/+$/, ''); }
export function requestUrl() { throw new Error('No network request expected in settings tests.'); }

export class App {}

export class PluginSettingTab {
	constructor() {
		this.containerEl = {
			settings: [],
			empty() { this.settings = []; },
		};
	}
}

class TextComponent {
	constructor() {
		this.value = '';
		this.inputEl = { type: 'text', setCustomValidity() {}, reportValidity() {} };
	}
	setDisabled(value) { this.disabled = value; return this; }
	setPlaceholder(value) { this.placeholder = value; return this; }
	setValue(value) { this.value = value; return this; }
	onChange(callback) { this.change = callback; return this; }
}

class ToggleComponent {
	setDisabled(value) { this.disabled = value; return this; }
	setValue(value) { this.value = value; return this; }
	onChange(callback) { this.change = callback; return this; }
}

class SliderComponent extends ToggleComponent {
	setLimits() { return this; }
	setDynamicTooltip() { return this; }
}

export class Setting {
	constructor(container) {
		this.container = container;
	container.settings.push(this);
	}
	setName(value) { this.name = value; return this; }
	setDesc(value) { this.description = value; return this; }
	setHeading() { return this; }
	addText(callback) { this.component = new TextComponent(); callback(this.component); return this; }
	addToggle(callback) { this.component = new ToggleComponent(); callback(this.component); return this; }
	addSlider(callback) { this.component = new SliderComponent(); callback(this.component); return this; }
}
