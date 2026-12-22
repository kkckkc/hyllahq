import sharp from 'sharp';

/** A small PDF with the lines as its text, or blank pages without any; for tests. */
export const testPdf = (lines: readonly string[], pageCount = 1): Uint8Array => {
  const escapeText = (line: string) => line.replace(/[\\()]/g, '\\$&');
  const content = lines.length
    ? `BT /F1 12 Tf 14 TL 40 780 Td ${lines.map(line => `(${escapeText(line)}) Tj T*`).join(' ')} ET`
    : '';
  const page =
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>';
  const extraPages = Array.from({ length: pageCount - 1 }, () => page);
  return pdfOf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [3 0 R ${extraPages.map((_, i) => `${i + 6} 0 R`).join(' ')}] /Count ${pageCount} >>`,
    page,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...extraPages
  ]);
};

/** A document whose only content is a raster image of a product label. */
export const testScannedPdf = async (): Promise<Uint8Array> => {
  const image = await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="white"/><text x="10" y="60" font-size="28">Brand: Nordkap</text></svg>'
    )
  )
    .jpeg()
    .toBuffer();
  const data = `${image.toString('hex')}>`;
  const content = 'q 400 0 0 100 0 0 cm /Scan Do Q';
  return pdfOf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 100] /Contents 4 0 R /Resources << /XObject << /Scan 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width 400 /Height 100 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ${data.length} >>\nstream\n${data}\nendstream`
  ]);
};

const pdfOf = (objects: string[]): Uint8Array => {
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  const entry = (offset: number) => `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(entry).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
};
