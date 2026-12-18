// Product labels for the till.
//
// The office designs a label once (label_templates: size in mm, font size, logo, which fields show) and this file
// lays that design out as pages, one label per page, so the app can send it straight to a label printer with no
// dialog. The QR and the Code 128 are drawn here as images because the print window has no script of its own.
window.LABELS = (function () {
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const DEFAULTS = { width_mm: 50, height_mm: 30, font_size: 8, logo_url: null, show: { name: true, code: true, size: true, color: true, price: false, qr: true, barcode: true } };

  function showOf(template) {
    return Object.assign({}, DEFAULTS.show, (template && template.show) || {});
  }

  /** The SKU is what the label carries: it is unique per size and colour and always present. */
  function qrImage(code) {
    if (typeof qrcode !== 'function') return null;
    try {
      const qr = qrcode(0, 'M');
      qr.addData(code);
      qr.make();
      return qr.createDataURL(6, 0);
    } catch { return null; }
  }

  function barcodeImage(code) {
    if (typeof JsBarcode !== 'function') return null;
    try {
      const canvas = document.createElement('canvas');
      JsBarcode(canvas, code, { format: 'CODE128', displayValue: false, margin: 0, width: 2, height: 60, lineColor: '#14251d', background: '#ffffff' });
      return canvas.toDataURL('image/png');
    } catch { return null; }
  }

  function money(minor) {
    const value = Number(minor || 0);
    if (!value) return '';
    return `${(value / 100).toFixed(2)}`;
  }

  function labelHtml(item, template, company) {
    const show = showOf(template);
    const size = Number(template && template.font_size) || DEFAULTS.font_size;
    const name = item.product_name || item.name || company || 'BIGGEST';
    const code = item.sku || '';
    const qr = show.qr !== false ? qrImage(code) : null;
    const barcode = show.barcode !== false ? barcodeImage(code) : null;
    const details = [item.color, item.size].filter(Boolean).join(' · ');
    const price = money(item.price_minor);
    const logo = template && template.logo_url
      ? `<img class="logo" src="${esc(template.logo_url)}" alt=""/>`
      : `<b class="brand">${esc(company || 'BIGGEST')}</b>`;
    return `<article class="label" style="font-size:${size}pt">
      <div class="copy">
        ${logo}
        ${show.name !== false ? `<strong class="name">${esc(name)}</strong>` : ''}
        ${show.size !== false && details ? `<small class="detail">${esc(details)}</small>` : ''}
        ${show.price !== false && price ? `<small class="price">${esc(price)}</small>` : ''}
        ${barcode ? `<img class="barcode" src="${barcode}" alt=""/>` : ''}
        ${show.code !== false ? `<code class="sku">${esc(code)}</code>` : ''}
      </div>
      ${qr ? `<div class="qr"><img src="${qr}" alt="QR ${esc(code)}"/></div>` : ''}
    </article>`;
  }

  /** A whole document, one label per page: the print call sets the page size to the template's millimetres. */
  function labelDocument(input) {
    const template = Object.assign({}, DEFAULTS, (input && input.template) || {});
    const width = Number(template.width_mm) || DEFAULTS.width_mm;
    const height = Number(template.height_mm) || DEFAULTS.height_mm;
    const items = (input && input.items) || [];
    const body = items.map((item) => labelHtml(item, template, input && input.company)).join('');
    return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"/>
<title>labels</title>
<style>
  @page { size: ${width}mm ${height}mm; margin: 0 }
  * { box-sizing: border-box }
  html, body { margin: 0; padding: 0; overflow: hidden; background: #fff; color: #14251d; font-family: Arial, Helvetica, sans-serif }
  .label { width: ${width}mm; height: ${height}mm; padding: 2.2mm; display: grid; grid-template-columns: minmax(0,1fr) 14mm; gap: 1.2mm; align-items: center; overflow: hidden; break-after: page; page-break-after: always }
  .label:last-child { break-after: auto; page-break-after: auto }
  .copy { min-width: 0; max-width: 100%; display: grid; gap: 0.6mm; align-content: center; overflow: hidden }
  .logo { max-height: 6mm; max-width: 100%; object-fit: contain; display: block }
  .brand { font-size: 1.1em; letter-spacing: 0.5mm; font-weight: 800 }
  .name { font-size: 1em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  .detail { font-size: 0.85em; color: #4a5a50 }
  .price { font-size: 0.95em; font-weight: 700 }
  .barcode { width: 100%; max-width: 100%; min-width: 0; height: 6mm; object-fit: fill; display: block }
  .sku { font-family: "Courier New", monospace; font-weight: 700; font-size: 0.8em; direction: ltr; text-align: left; white-space: nowrap; overflow: hidden }
  .qr { display: grid; place-items: center }
  .qr img { width: 13mm; max-width: 100%; height: 13mm; image-rendering: pixelated }
</style></head><body>${body}</body></html>`;
  }

  function errorText(code) {
    return {
      LABEL_PRINTER_REQUIRED: 'اختَر طابعة الملصقات واحفظها الأول — الطباعة الصامتة مش بتفتح نافذة.',
      INVALID_LABEL_SIZE: 'مقاس الملصق غير صحيح — راجع تصميم الملصق عند الإدارة.',
      INVALID_DOCUMENT: 'الملصقات اتكوّنت بشكل غير صحيح — جرّب تاني.',
      UNTRUSTED_RENDERER: 'الطلب جاي من شاشة غير موثوقة — اقفل البرنامج وافتحه تاني.',
    }[code] || 'تعذر إرسال الملصقات للطابعة.';
  }

  // Exported as `document` for the screens, but the local name must not shadow the page's own document.
  return { document: labelDocument, errorText, labelHtml };
})();
