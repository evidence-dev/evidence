import DOMPurify from 'dompurify';

// Only _blank targets survive: _top/_parent could navigate a page embedding the report.
export function sanitizeHtmlCell(value: unknown): string {
	if (!DOMPurify.isSupported) return '';
	const body = DOMPurify.sanitize(String(value ?? ''), {
		ADD_ATTR: ['target'],
		RETURN_DOM: true
	});
	if (!body) return '';
	for (const el of body.querySelectorAll('[target]')) {
		if (el.getAttribute('target')?.trim().toLowerCase() !== '_blank') {
			el.removeAttribute('target');
			continue;
		}
		el.setAttribute('target', '_blank');
		const rel = new Set((el.getAttribute('rel') ?? '').split(/\s+/).filter(Boolean));
		rel.add('noopener');
		el.setAttribute('rel', [...rel].join(' '));
	}
	return body.innerHTML;
}
