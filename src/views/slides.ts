import {
	Component,
	ItemView,
	MarkdownRenderer,
	type ViewStateResult,
} from 'obsidian';
import { readLocalSlides } from '../study/local';
import { htmlToMarkdown } from '../converters/markdown';

export const SLIDES_VIEW = 'stratalms-slides';

export class SlidesView extends ItemView {
	private controls?: Component;
	getViewType(): string {
		return SLIDES_VIEW;
	}
	getDisplayText(): string {
		return 'Slides';
	}
	getIcon(): string {
		return 'presentation';
	}

	async setState(
		state: Record<string, unknown>,
		result: ViewStateResult,
	): Promise<void> {
		await super.setState(state, result);
		if (this.controls) this.removeChild(this.controls);
		const controls = this.addChild(new Component());
		this.controls = controls;
		const root = this.contentEl;
		root.empty();
		let slides: Awaited<ReturnType<typeof readLocalSlides>>;
		try {
			slides = await readLocalSlides(
				this.app,
				typeof state.sourcePath === 'string' ? state.sourcePath : '',
			);
		} catch (error) {
			root.createEl('p', {
				text:
					error instanceof Error
						? error.message
						: 'Could not load saved slides.',
			});
			return;
		}
		if (this.controls !== controls) return;
		let index = 0;
		root.createEl('h2', { text: 'Slides' });
		const progress = root.createEl('p', {
			cls: 'stratalms-slides-progress',
		});
		const stage = root.createDiv({ cls: 'stratalms-slide-stage' });
		const footer = root.createDiv({ cls: 'stratalms-slides-controls' });
		const previous = footer.createEl('button', { text: 'Previous' });
		const next = footer.createEl('button', { text: 'Next' });
		controls.registerDomEvent(previous, 'click', () => {
			index = Math.max(0, index - 1);
			render();
		});
		controls.registerDomEvent(next, 'click', () => {
			index = Math.min(slides.length - 1, index + 1);
			render();
		});
		const render = () => {
			const slide = slides[index];
			if (!slide) return;
			stage.empty();
			const kind = firstString(slide.type, slide.slide_type).toUpperCase();
			const title = firstString(
				slide.title,
				slide.title_card_title,
				slide.text_and_image_title,
				slide.summary_title,
			) || `Slide ${index + 1}`;
			const subtitle =
				typeof slide.subtitle === 'string' ? slide.subtitle : '';
			stage.createEl('h3', { text: title });
			if (subtitle) stage.createEl('p', { text: subtitle });
			const text =
				typeof slide.content === 'string'
					? slide.content
					: typeof slide.html === 'string'
						? htmlToMarkdown(slide.html, 'https://localhost')
						: '';
			if (text) {
				const markdown = stage.createDiv({
					cls: 'stratalms-slide-content',
				});
				void MarkdownRenderer.render(
					this.app,
					text,
					markdown,
					(this.leaf.getViewState().state?.sourcePath as string) ??
						'',
					controls,
				);
			}
			if (Array.isArray(slide.summary_points)) {
				const list = stage.createEl('ul');
				for (const point of slide.summary_points)
					if (typeof point === 'string')
						list.createEl('li', { text: point });
			}
			if (typeof slide.image_url === 'string' && slide.image_url)
				stage.createEl('img', {
					attr: { src: slide.image_url, alt: title },
					cls: 'stratalms-slide-image',
				});
			if (typeof slide.audio_url === 'string' && slide.audio_url)
				stage.createEl('audio', {
					attr: { src: slide.audio_url, controls: true },
				});
			progress.setText(
				`${index + 1} of ${slides.length}${kind ? ` · ${kind.replaceAll('_', ' ').toLowerCase()}` : ''}`,
			);
			previous.disabled = index === 0;
			next.disabled = index === slides.length - 1;
		};
		render();
	}
}

function firstString(...values: unknown[]): string {
	return values.find((value): value is string => typeof value === 'string' && !!value.trim())?.trim() ?? '';
}
