import type { AssessmentQuestion } from '../types';

function isWritten(question: AssessmentQuestion): boolean {
	return question.type === 'short_answer' || question.type === 'essay';
}

function htmlText(text: string): string {
	return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
		.replace(/\r\n?|\n/g, '&#10;');
}

function quantity(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

function renderQuestion(question: AssessmentQuestion, index: number): string {
	const response = isWritten(question)
		? '<div aria-hidden="true" style="height:1.65em;border-bottom:1px solid #a6b5c2;break-inside:avoid"></div>'
			.repeat(question.type === 'essay' ? 6 : 3)
		: `<ol type="A" style="list-style-type:upper-alpha;margin:.45em 0 0;padding-left:2em">${question.options.map(option =>
			`<li style="padding:.18em 0 .18em .35em;break-inside:avoid"><span aria-hidden="true" style="display:inline-block;width:.8em;height:.8em;border:1px solid #60758a;margin-right:.6em"></span>${htmlText(option.text)}</li>`,
		).join('')}</ol>`;
	return `<section style="margin:0 0 1.2em;padding:.7em 0 .35em;border-top:1px solid #a6b5c2;break-inside:avoid">
<p style="margin:0 0 .35em;color:#285778;font-size:.8em;font-weight:700">Question ${index + 1} · ${quantity(question.points, 'point')}</p>
<p style="margin:0;font-weight:600;white-space:pre-wrap;overflow-wrap:anywhere">${htmlText(question.text)}</p>
${response}
</section>`;
}

export function assessmentPdfMarkdown(assessment: {
	title: string;
	questions: AssessmentQuestion[];
	timeLimit?: number;
}): string {
	const { title, questions, timeLimit } = assessment;
	const points = questions.reduce((sum, question) => sum + question.points, 0);
	const stats = [quantity(questions.length, 'question'), quantity(points, 'point')];
	if (timeLimit) stats.push(quantity(timeLimit, 'minute'));
	const instructions = [
		questions.some(question => !isWritten(question)) ? 'Mark one option for each choice question.' : '',
		questions.some(isWritten) ? 'Write your answers on the lines provided.' : '',
	].filter(Boolean).join(' ');
	return `<div style="color:#182a3a;font-family:system-ui,sans-serif;font-size:11pt;line-height:1.45;overflow-wrap:anywhere">
<header style="border-top:5px solid #285778;padding:.8em 0 1em;break-inside:avoid">
<p style="margin:0;color:#285778;font-size:.78em;font-weight:700;letter-spacing:.15em;text-transform:uppercase">Assessment</p>
<h1 style="margin:.16em 0 .25em;color:#182a3a;font-size:2.25em;line-height:1.12">${htmlText(title)}</h1>
<p style="margin:0;color:#285778;font-weight:600">${stats.join(' &nbsp;·&nbsp; ')}</p>
<div style="display:flex;gap:1.5em;margin:1.3em 0 .85em"><span style="flex:2;border-bottom:1px solid #60758a">Name</span><span style="flex:1;border-bottom:1px solid #60758a">Date</span></div>
<p style="margin:0">${instructions}</p>
</header>
${questions.map(renderQuestion).join('\n')}
</div>\n`;
}
