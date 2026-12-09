export function splitForTranslation(text: string): string[] {
  return text.split(/(\n+)/).flatMap((paragraph) => {
    if (paragraph.length <= 750 || /^\s+$/.test(paragraph)) return [paragraph];
    const out: string[] = [];
    let remaining = paragraph;
    while (remaining.length > 750) {
      const window = remaining.slice(0, 750);
      const breaks = [...window.matchAll(/[.!?][”"']?\s+|\s+/g)];
      const sentence = breaks.findLast((m) => /^[.!?]/.test(m[0]) && m.index >= 250);
      const breakpoint = sentence ?? breaks.at(-1);
      const n =
        breakpoint && breakpoint.index >= 1
          ? breakpoint.index + breakpoint[0].trimEnd().length
          : /[\uD800-\uDBFF]/.test(window.at(-1) ?? '')
            ? 749
            : 750;
      out.push(remaining.slice(0, n));
      remaining = remaining.slice(n);
      const space = remaining.match(/^\s+/)?.[0];
      if (space) {
        out.push(space);
        remaining = remaining.slice(space.length);
      }
    }
    if (remaining) out.push(remaining);
    return out;
  });
}

export async function translateFields(
  { title, summary, body }: { title: string; summary: string; body: string },
  translate: (parts: string[]) => Promise<string[]>,
) {
  const inputs: string[] = [];
  const fields = [title, summary, body === summary ? '' : body].map((field) =>
    splitForTranslation(field).map((part) => {
      if (!part.trim()) return () => part;
      const before = part.match(/^\s*/)?.[0] ?? '';
      const after = part.match(/\s*$/)?.[0] ?? '';
      const index = inputs.push(part.trim()) - 1;
      return (output: string[]) => before + output[index].trim() + after;
    }),
  );
  const output = inputs.length ? await translate(inputs) : [];
  if (output.length !== inputs.length || output.some((text) => !text?.trim())) {
    throw new Error('Could not translate the whole story. Try again.');
  }
  const [newTitle, newSummary, newBody] = fields.map((parts) =>
    parts.map((part) => part(output)).join(''),
  );
  return { title: newTitle, summary: newSummary, body: body === summary ? newSummary : newBody };
}
