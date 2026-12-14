import { Component, ItemView, type ViewStateResult } from 'obsidian';
import { readLocalHtmlSlides } from '../study/local';

export const HTML_SLIDES_VIEW = 'stratalms-html-slides';

export class HtmlSlidesView extends ItemView {
	private controls?: Component;
	getViewType(): string { return HTML_SLIDES_VIEW; }
	getDisplayText(): string { return 'HTML slides'; }
	getIcon(): string { return 'presentation'; }

	async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		if (this.controls) this.removeChild(this.controls);
		const controls = this.addChild(new Component());
		this.controls = controls;
		const root = this.contentEl;
		root.empty();
		let slides: Awaited<ReturnType<typeof readLocalHtmlSlides>>;
		try { slides = await readLocalHtmlSlides(this.app, typeof state.sourcePath === 'string' ? state.sourcePath : ''); }
		catch (error) { root.createEl('p', { text: error instanceof Error ? error.message : 'Could not load HTML slides.' }); return; }
		if (this.controls !== controls) return;
		let index = 0;
		let autoplay = false;
		root.addClass('stratalms-html-slides-view');
		const header = root.createDiv({ cls: 'stratalms-html-slides-header' });
		const count = header.createSpan();
		const stop = header.createEl('button', { text: 'Stop autoplay' });
		const stage = root.createDiv({ cls: 'stratalms-html-slides-stage' });
		const footer = root.createDiv({ cls: 'stratalms-html-slides-controls' });
		const previous = footer.createEl('button', { text: 'Previous' });
		const audioControls = footer.createDiv({ cls: 'stratalms-html-slides-audio' });
		const next = footer.createEl('button', { text: 'Next' });
		const render = () => {
			const slide = slides[index];
			if (!slide) return;
			stage.empty();
			const frame = stage.createEl('iframe', { attr: { title: typeof slide.title === 'string' ? slide.title : `Slide ${index + 1}`, sandbox: 'allow-scripts', referrerpolicy: 'no-referrer', srcdoc: srcDoc(typeof slide.html === 'string' ? slide.html : '') } });
			frame.addClass('stratalms-html-slide-frame');
			audioControls.empty();
			if (typeof slide.audio_url === 'string' && slide.audio_url) audioControls.createEl('audio', { attr: { src: slide.audio_url, controls: true, autoplay: autoplay } });
			count.setText(`Slide ${index + 1} of ${slides.length}`);
			stop.disabled = !slides.some(item => typeof item.audio_url === 'string' && !!item.audio_url);
			stop.setText(autoplay ? 'Stop autoplay' : 'Play all audio');
			previous.disabled = index === 0;
			next.disabled = index === slides.length - 1;
		};
		controls.registerDomEvent(previous, 'click', () => { index = Math.max(0, index - 1); render(); });
		controls.registerDomEvent(next, 'click', () => { index = Math.min(slides.length - 1, index + 1); render(); });
		controls.registerDomEvent(stop, 'click', () => { autoplay = !autoplay; render(); });
		controls.registerDomEvent(root, 'keydown', event => {
			if (event.key === 'ArrowLeft') { index = Math.max(0, index - 1); render(); }
			else if (event.key === 'ArrowRight') { index = Math.min(slides.length - 1, index + 1); render(); }
		});
		render();
	}
}

function srcDoc(html: string): string {
	return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{width:100%;min-height:100%;margin:0}body>:not(style):not(script){box-sizing:border-box;width:100%;min-height:100vh}</style></head><body>${html}</body></html>`;
}
