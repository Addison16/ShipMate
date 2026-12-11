/** Read the text layer in physical page order. Blank pages still count. Work on one
 * page at a time so a request for page 400 need not decode the first 399 pages. */
export async function* pdfPages(data: Uint8Array, start = 1) {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(data);
  try {
    if (!Number.isInteger(start) || start < 1 || start > pdf.numPages)
      throw new Error(`Choose a PDF page from 1 to ${pdf.numPages}.`);
    const deadline = Date.now() + 30_000;
    let remaining = 2_000_000;
    for (let page = start; page <= pdf.numPages; page++) {
      if (page - start >= 2500 || Date.now() > deadline)
        throw new Error(`PDF reading limit reached. Continue at page ${page}.`);
      const current = await pdf.getPage(page);
      const { items } = await current.getTextContent();
      const text = items
        .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : ""))
        .join("")
        .replaceAll("\u0000", "")
        .trim()
        .slice(0, remaining);
      current.cleanup();
      yield { page, pages: pdf.numPages, text };
      remaining -= text.length;
      if (!remaining) break;
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
}

export async function readPdf(data: Uint8Array): Promise<string[]> {
  const pages = [];
  for await (const { text } of pdfPages(data)) pages.push(text);
  return pages;
}

export function pageLabel(page: number, text: string) {
  return `[PDF page ${page}]\n${text}`;
}
