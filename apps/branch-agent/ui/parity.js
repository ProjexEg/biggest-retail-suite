/* The screens the warehouse and the branch do their work on, named and ordered exactly as the website names them.
 *
 * He asked for one thing in both places: what the website gives an account, the program gives the same account, with
 * the same name, the same icon and in the same order. This file is the program's side of that: نظرة عامة, المنتجات
 * والصور, إدخال البضائع and المشتريات والتوريدات. Nothing here invents a second way of writing a delivery: إدخال
 * البضائع posts the same /v1/stock/receipt the counter's stock dialog posts, and المشتريات والتوريدات posts the same
 * supplier return and the same count. The difference is where a person finds them.
 */
window.PARITY = (function () {
  const $ = (id) => document.getElementById(id);
  const P = window.POS || {};
  const esc = P.esc || ((value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])));
  const money = (minor) => (P.fmt ? P.fmt(Number(minor || 0)) : (Number(minor || 0) / 100).toFixed(2) + ' ج.م');
  // One date on every screen: dd/mm/yyyy, the way the invoices and the lists already read. A raw ISO day beside a
  // dd/mm/yyyy day in the same program is the same day written two ways, and a person has to work out which is which.
  const day = (value) => { if (!value) return '—'; const at = new Date(value); return Number.isNaN(at.getTime()) ? String(value).slice(0, 10) : at.toLocaleDateString('en-GB'); };
  const num = (value) => Number(value || 0);
  const go = (view) => { const button = document.querySelector(`[data-view="${view}"]`); if (button) button.click(); };

  function hint(node, text, bad) {
    if (!node) return;
    node.style.display = text ? 'block' : 'none';
    node.className = 'notice' + (bad ? ' error' : '');
    node.textContent = text || '';
  }

  /**
   * The saved product is read back before the screen says «تم».
   *
   * This form writes prices, and a «تم حفظ المنتج» over a price that never changed is the worst thing this screen can
   * say: the office believes the shelf is repriced when it is not. The read is the office's own GET - the same call the
   * editor opened with - and `diffs` names every field that did not take the value that was sent.
   */
  async function readModel(id) {
    const answer = await request(`/v1/catalog/models/${encodeURIComponent(id)}`);
    return answer?.model || null;
  }
  function modelDiffs(row, want) {
    if (!row) return ['المنتج مش موجود في الموقع'];
    const diffs = [];
    if (want.name !== undefined && String(row.name || '') !== want.name) diffs.push('الاسم');
    if (want.price !== undefined && Number(row.base_price_minor || 0) !== Number(want.price)) diffs.push('السعر');
    if (want.compare !== undefined && (row.compare_at_minor == null ? null : Number(row.compare_at_minor)) !== want.compare) diffs.push('السعر قبل الخصم');
    for (const size of want.sizes || []) {
      const found = (row.variants || []).filter((variant) => String(variant.size || '') === size.size && variant.active !== false);
      if (!found.length) { diffs.push(`مقاس ${size.size}`); continue; }
      if (!found.some((variant) => Number(variant.price_minor || 0) === Number(size.price))) diffs.push(`سعر مقاس ${size.size}`);
    }
    return diffs;
  }

  // ---- نظرة عامة ------------------------------------------------------------------------------
  // What is waiting for this account, in one screen - the first screen the website opens on.
  //
  // One rule decides everything here: a number is never labelled with a connection state. The numbers come from the
  // device and from the copy of the office's data it already holds, and the one line under them says how old that copy
  // is. The connection itself is reported once, in the header, and this screen does not argue with it.
  async function loadOverview() {
    const box = $('overviewMetrics');
    const work = $('overviewWork');
    const meta = $('overviewMeta');
    if (!box) return;
    box.innerHTML = '<div class="metric"><span>جارٍ التحميل…</span><b>—</b></div>';
    let summary = {};
    try { summary = await request('/v1/summary'); } catch { summary = {}; }
    // The same mirrored reads the other screens use, so the numbers and the freshness line agree with them by
    // construction rather than by coincidence.
    const mirrored = async (path) => { try { const answer = await request(path); return { rows: answer.rows || [], fetchedAt: answer.fetchedAt || null, stale: answer.stale !== false, offline: answer.offline === true }; } catch { return null; } };
    const live = async (path) => { try { const rows = await request(path); return Array.isArray(rows) ? rows : (rows.rows || []); } catch { return null; } };
    if (!window.__ownLocationId) {
      try { const context = await request('/v1/cloud/context'); window.__ownLocationId = context?.location?.id || null; } catch { window.__ownLocationId = null; }
    }
    const own = window.__ownLocationId || null;
    const [transfers, orders, purchases] = await Promise.all([
      mirrored('/v1/cloud/transfers'), mirrored('/v1/cloud/orders'), live('/v1/cloud/purchases'),
    ]);
    const mine = (row) => !own || !row.to?.id || row.to.id === own;
    const incoming = transfers ? transfers.rows.filter((row) => ['in_transit', 'partially_received'].includes(row.status) && mine(row)).length : null;
    const openOrders = orders ? orders.rows.filter((row) => !['delivered', 'cancelled', 'returned'].includes(String(row.status || ''))).length : null;
    const card = (label, value) => `<div class="metric"><span>${esc(label)}</span><b>${value === null ? '—' : esc(String(value))}</b></div>`;
    box.innerHTML = [
      card('أصناف محمّلة على الجهاز', summary.products ?? null),
      card('تحويلات واردة للاستلام', incoming),
      card('طلبات إلكترونية مفتوحة', openOrders),
      card('مستندات مشتريات مسجلة', purchases ? purchases.length : null),
      card('في انتظار المزامنة', summary.pending ?? 0),
    ].join('');

    // One line owns the age of the numbers. Nothing else on this screen mentions the connection.
    const stamps = [transfers?.fetchedAt, orders?.fetchedAt].filter(Boolean).sort().pop();
    const stale = !stamps || transfers?.stale === true || orders?.stale === true;
    if (meta) {
      meta.textContent = stamps
        ? (stale ? `الأرقام دي من آخر مزامنة مع الموقع: ${new Date(stamps).toLocaleString('ar-EG')}` : 'محدّثة من الموقع دلوقتي')
        : 'لسه محصلش مزامنة مع الموقع — الأرقام اللي فوق من الجهاز بس';
    }

    // What to do about it, each with the button that does it.
    const rows = [];
    if (incoming) rows.push({ text: `${incoming} تحويل داخل الطريق لفرعك`, view: 'transfers', action: 'افتح التحويلات' });
    if (openOrders) rows.push({ text: `${openOrders} طلب إلكتروني لسه مفتوح`, view: 'orders', action: 'افتح الطلبات' });
    if (summary.syncIssues && summary.syncIssues.length) rows.push({ text: `${summary.syncIssues.length} حركة واقفة في المزامنة — سببها في الشريط فوق`, view: null });
    if (summary.quotaWarning) rows.push({ text: summary.quotaWarning, view: null });
    if (work) {
      work.innerHTML = rows.length
        ? rows.map((row) => `<div class="notice" style="display:flex;align-items:center;justify-content:space-between;gap:10px"><span>${esc(row.text)}</span>${row.view ? `<button class="btn small" data-open="${row.view}">${esc(row.action)}</button>` : ''}</div>`).join('')
        : '<div class="notice">مفيش حاجة مستنية منك دلوقتي.</div>';
      work.querySelectorAll('[data-open]').forEach((button) => { button.onclick = () => go(button.dataset.open); });
    }
  }

  // ---- المنتجات والصور -------------------------------------------------------------------------
  // The catalogue with its pictures. Each picture is fetched by this machine the first time it is looked at and kept
  // inside a fixed budget, so the screen shows the product rather than a line pointing at the website. When a picture
  // cannot be had - no internet, no address, no room on the disk, too big - the card says which of those it is.
  const catalogue = { page: 1, models: [], hasMore: false, cache: null, note: '' };

  function mediaUrl(key) {
    const base = window.branchConfig?.apiBase || '';
    if (!base) return '';
    return `${base}/v1/media?key=${encodeURIComponent(key)}`;
  }

  function humanBytes(bytes) {
    const value = Number(bytes || 0);
    if (value > 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(1) + ' جيجا';
    if (value > 1024 * 1024) return (value / (1024 * 1024)).toFixed(0) + ' ميجا';
    return (value / 1024).toFixed(0) + ' كيلو';
  }

  async function loadModels(page) {
    const grid = $('modelsGrid');
    const meta = $('modelsMeta');
    if (!grid) return;
    if (page) catalogue.page = page;
    grid.innerHTML = '<div class="empty"><b>جارٍ تحميل الكتالوج…</b></div>';
    const text = ($('modelsSearch')?.value || '').trim();
    try {
      const answer = await request(`/v1/catalog/models?page=${catalogue.page}${text ? '&q=' + encodeURIComponent(text) : ''}`);
      // An answer without a list is not an empty catalogue: saying «مفيش منتجات» over a broken answer tells the
      // branch the shelf is empty when nobody asked it. Say the read failed, and keep the retry.
      if (!answer || !Array.isArray(answer.models)) throw new Error('تعذر قراءة قائمة المنتجات من السيرفر — جرّب تحديث الصفحة.');
      catalogue.models = answer.models;
      catalogue.hasMore = answer.hasMore === true;
      catalogue.cache = answer.cache || null;
      catalogue.note = '';
    } catch (error) {
      // Offline is a state, not a failure to hide: say which one it is and what still works.
      catalogue.models = [];
      catalogue.note = error.message || 'تعذر تحميل المنتجات.';
      grid.innerHTML = `<div class="empty"><b>${esc(catalogue.note)}</b>الصور والكتالوج بيتقروا من الموقع، ولازم تكون متصل مرة على الأقل.</div>`;
      if (meta) meta.textContent = '';
      return;
    }
    if (!catalogue.models.length) {
      grid.innerHTML = `<div class="empty"><b>مفيش منتجات${text ? ' بالبحث ده' : ''}</b></div>`;
    } else {
      grid.innerHTML = catalogue.models.map((model, index) => {
        const cover = (model.images || [])[0];
        const extra = Math.max(0, (model.images || []).length - 1);
        const price = window.__warehouseAccount ? '' : money(model.price_minor);
        const picture = cover
          ? `<img class="model-pic" data-pic="${index}" alt="${esc(model.name)}" loading="lazy" src="${esc(mediaUrl(cover.key))}"/>`
          : '<div class="model-pic model-pic-empty">مفيش صورة</div>';
        return `<div class="card model-card" style="margin:0">
          ${picture}
          <div class="card-body"><div style="display:grid;grid-template-columns:auto 1fr;gap:5px 10px;font-size:12.5px">
            <span style="color:#7b897f">الكود</span><span dir="ltr" style="text-align:start">${esc(model.code || '')}</span>
            ${price ? `<span style="color:#7b897f">السعر</span><span style="text-align:start">${esc(price)}</span>` : ''}
            <span style="color:#7b897f">المقاسات</span><span dir="ltr" style="text-align:start">${esc((model.sizes || []).join(' · ') || '—')}</span>
            ${extra ? `<span style="color:#7b897f">صور إضافية</span><span style="text-align:start">${extra}</span>` : ''}
          </div>
          <div class="clamp" title="${esc(model.name)}" style="margin-top:8px;font-weight:700">${esc(model.name)}</div>
          <div class="row-actions" style="margin-top:8px"><button class="btn small" data-edit="${index}">تعديل</button></div></div>
        </div>`;
      }).join('');
      grid.querySelectorAll('[data-edit]').forEach((button) => { button.onclick = () => void openEditor(catalogue.models[Number(button.dataset.edit)]); });
      grid.querySelectorAll('[data-pic]').forEach((image) => {
        image.onerror = () => {
          const model = catalogue.models[Number(image.dataset.pic)];
          const box = document.createElement('div');
          box.className = 'model-pic model-pic-empty';
          box.textContent = 'الصورة مش متاحة دلوقتي';
          box.title = 'هتتنزّل لما تكون متصل وتفتح المنتج تاني';
          image.replaceWith(box);
          if (model) catalogue.note = 'بعض الصور مش متاحة — محتاجة إنترنت أو مساحة على القرص.';
        };
      });
    }
    const pager = $('modelsPager');
    if (pager) {
      pager.innerHTML = `${catalogue.page > 1 ? '<button class="btn small" id="modelsPrev">السابق</button>' : ''}${catalogue.hasMore ? '<button class="btn small" id="modelsNext">التالي</button>' : ''}`;
      const prev = $('modelsPrev'), next = $('modelsNext');
      if (prev) prev.onclick = () => void loadModels(catalogue.page - 1);
      if (next) next.onclick = () => void loadModels(catalogue.page + 1);
    }
    if (meta) {
      const cache = catalogue.cache;
      const parts = [`صفحة ${catalogue.page}`, `${catalogue.models.length} منتج`];
      if (cache) parts.push(`صور محفوظة: ${humanBytes(cache.bytes)} من ${humanBytes(cache.ceilingBytes)}`);
      if (cache && cache.freeBytes < 500 * 1024 * 1024) parts.push('مساحة القرص قليلة — الصور الجديدة مش هتتنزّل');
      if (catalogue.note) parts.push(catalogue.note);
      meta.textContent = parts.join(' · ');
    }
  }

  // ---- تعديل المنتج ---------------------------------------------------------------------------
  // One form, the same fields the office's editor writes, and one save. The screen sends the version it loaded; if the
  // product moved on since, nothing is written and the person is shown what it is now - a save is never a blind
  // overwrite, and a refusal is never silent.
  let editing = null;

  function setCreateMode(on) {
    ['mdCodeRow', 'mdSizesRow', 'mdColorsRow'].forEach((id) => { const row = $(id); if (row) row.classList.toggle('hidden', !on); });
    const del = $('mdDelete'); if (del) del.classList.toggle('hidden', on);
  }

  async function openCreate() {
    editing = { id: null, loaded: null, create: true };
    $('modelDialogTitle').textContent = 'منتج جديد';
    $('mdName').value = '';
    $('mdPrice').value = '';
    $('mdCompare').value = '';
    $('mdDescription').value = '';
    $('mdPublished').value = '1';
    $('mdCode').value = '';
    $('mdSizesInput').value = '';
    $('mdColorsInput').value = '';
    $('mdSizes').innerHTML = '';
    hint($('mdHint'), '');
    setCreateMode(true);
    ['mdPrice', 'mdCompare'].forEach((id) => { const field = $(id); if (field) field.closest('.field')?.classList.remove('hidden'); });
    document.getElementById('modelDialog').classList.add('open');
  }

  async function saveCreate() {
    const box = $('mdHint');
    const code = ($('mdCode').value || '').trim().toUpperCase();
    const name = ($('mdName').value || '').trim();
    const price = Math.round((Number(String($('mdPrice').value).replace(',', '.')) || 0) * 100);
    const sizes = ($('mdSizesInput').value || '').split(',').map((value) => value.trim()).filter(Boolean);
    const colors = ($('mdColorsInput').value || '').split(',').map((value) => value.trim()).filter(Boolean);
    if (code.length < 2 || name.length < 2) return hint(box, 'اكتب كود الموديل واسمه.', true);
    if (!price) return hint(box, 'اكتب سعر المنتج.', true);
    if (!sizes.length || !colors.length) return hint(box, 'اكتب مقاسًا ولونًا واحدًا على الأقل.', true);
    const button = $('mdSave');
    button.disabled = true;
    try {
      const answer = await request('/v1/catalog/models', { method: 'POST', body: JSON.stringify({ code, name, price_minor: price, description: $('mdDescription').value, sizes, colors }) });
      // The function answers {modelId}, not {id}: the row is read by the id it actually returns.
      const createdId = answer?.model?.modelId || answer?.model?.id || null;
      if (!createdId) return hint(box, 'المنتج اتبعت، لكن السيرفر ما رجّعش رقمه — اضغط تحديث وابحث عنه بالكود ' + code + '.', true);
      const diffs = modelDiffs(await readModel(createdId), { name, price });
      if (diffs.length) { await loadModels(); return hint(box, `المنتج اتحفظ، لكن ${diffs.join(' و ')} في الموقع مش زي اللي بعتّه — افتحه من القايمة وراجع.`, true); }
      closeEditor();
      message('اتضاف المنتج ' + code + '.');
      await loadModels();
    } catch (error) { hint(box, error.message || 'تعذر إضافة المنتج.', true); }
    finally { button.disabled = false; }
  }

  async function openEditor(model) {
    if (!model) return;
    editing = { id: model.id, loaded: null, create: false };
    setCreateMode(false);
    $('modelDialogTitle').textContent = model.name || 'تعديل المنتج';
    $('mdName').value = model.name || '';
    $('mdPrice').value = (Number(model.price_minor || 0) / 100).toFixed(2);
    // Money is not this account's to see or to set; the field is not on the form at all.
    const moneyFields = ['mdPrice', 'mdCompare'];
    moneyFields.forEach((id) => { const field = $(id); if (field) field.closest('.field')?.classList.toggle('hidden', window.__warehouseAccount === true); });
    $('mdCompare').value = '';
    $('mdDescription').value = '';
    $('mdPublished').value = '1';
    $('mdSizes').innerHTML = '';
    hint($('mdHint'), '');
    document.getElementById('modelDialog').classList.add('open');
    try {
      const answer = await request(`/v1/catalog/models/${encodeURIComponent(model.id)}`);
      const row = answer.model;
      editing.loaded = row;
      $('mdName').value = row.name || '';
      $('mdPrice').value = (Number(row.base_price_minor || 0) / 100).toFixed(2);
      $('mdCompare').value = row.compare_at_minor == null ? '' : (Number(row.compare_at_minor) / 100).toFixed(2);
      $('mdDescription').value = row.description || '';
      $('mdPublished').value = row.published ? '1' : '0';
      // A size price is money: the warehouse account does not see the field at all.
      const sizes = window.__warehouseAccount ? [] : [...new Set((row.variants || []).filter((variant) => variant.active !== false).map((variant) => String(variant.size || '')).filter(Boolean))];
      $('mdSizes').innerHTML = sizes.length
        ? `<div class="field"><span>سعر مقاس مختلف (اختياري)</span>${sizes.map((size) => `<label class="field" style="margin-top:6px"><span>${esc(size)}</span><input data-size-price="${esc(size)}" inputmode="decimal" placeholder="سعر المنتج"/></label>`).join('')}</div>`
        : '';
    } catch (error) {
      hint($('mdHint'), error.message || 'تعذر تحميل بيانات المنتج.', true);
    }
  }

  function closeEditor() {
    document.getElementById('modelDialog').classList.remove('open');
    setCreateMode(false);
    editing = null;
  }

  async function saveEditor() {
    if (editing?.create) return saveCreate();
    if (!editing?.loaded) return;
    const button = $('mdSave');
    const box = $('mdHint');
    const name = ($('mdName').value || '').trim();
    const price = Math.round((Number(String($('mdPrice').value).replace(',', '.')) || 0) * 100);
    const compareRaw = String($('mdCompare').value || '').trim();
    const compare = compareRaw ? Math.round((Number(compareRaw.replace(',', '.')) || 0) * 100) : null;
    if (name.length < 2) return hint(box, 'اسم المنتج قصير.', true);
    if (!price) return hint(box, 'السعر لازم يكون أكبر من صفر.', true);
    if (compare !== null && compare < price) return hint(box, 'السعر قبل الخصم ما ينفعش يقل عن سعر البيع.', true);
    button.disabled = true;
    try {
      await request(`/v1/catalog/models/${encodeURIComponent(editing.id)}/save`, {
        method: 'POST',
        body: JSON.stringify({
          expectedUpdatedAt: editing.loaded.updated_at,
          name,
          base_price_minor: price,
          compare_at_minor: compare,
          description: $('mdDescription').value,
          published: $('mdPublished').value === '1',
        }),
      });
      // A size with its own price is its own call, exactly as the website makes it.
      const sizeInputs = [...document.querySelectorAll('[data-size-price]')];
      const sizeWrites = [];
      for (const input of sizeInputs) {
        const raw = String(input.value || '').trim();
        if (!raw) continue;
        const sizePrice = Math.round((Number(raw.replace(',', '.')) || 0) * 100);
        await request('/v1/catalog/size-price', { method: 'POST', body: JSON.stringify({ modelId: editing.id, size: input.dataset.sizePrice, price_minor: sizePrice }) });
        sizeWrites.push({ size: input.dataset.sizePrice, price: sizePrice });
      }
      // Every price that was just sent is read back from the office's row before the screen calls it saved.
      const diffs = modelDiffs(await readModel(editing.id), { name, price, compare, sizes: sizeWrites });
      if (diffs.length) {
        await loadModels();
        return hint(box, `الحفظ اتبعت، لكن ${diffs.join(' و ')} في الموقع لسه مش زي اللي كتبته — افتح المنتج تاني وراجع.`, true);
      }
      closeEditor();
      message('تم حفظ المنتج.');
      await loadModels();
    } catch (error) {
      if (error.code === 'CATALOG_CONFLICT') {
        // Someone else changed it. Show theirs, keep the person's words on screen, and say what to do.
        hint(box, 'المنتج اتغيّر من مكان تاني بعد ما فتحته. اللي على الشاشة دلوقتي هو اللي محفوظ — راجع الفرق واحفظ تاني لو لسه عايز تعدّلك.', true);
        try {
          const fresh = await request(`/v1/catalog/models/${encodeURIComponent(editing.id)}`);
          editing.loaded = fresh.model;
          $('mdName').value = fresh.model.name || '';
          $('mdPrice').value = (Number(fresh.model.base_price_minor || 0) / 100).toFixed(2);
          $('mdDescription').value = fresh.model.description || '';
          $('mdPublished').value = fresh.model.published ? '1' : '0';
        } catch { /* the message already says what happened */ }
      } else hint(box, error.message || 'تعذر حفظ المنتج.', true);
    } finally { button.disabled = false; }
  }

  // Pictures: the shell picks the files and hands them over; the office stores them; the screen reloads.
  async function uploadImages() {
    if (!editing?.id) return;
    const box = $('mdHint');
    if (!window.branchConfig?.uploadProductImages) return hint(box, 'رفع الصور مش متاح في النسخة دي.', true);
    hint(box, 'اختار الصور من النافذة اللي فتحت…');
    const answer = await window.branchConfig.uploadProductImages(editing.id);
    if (answer?.canceled) return hint(box, '');
    if (!answer?.ok && !(answer?.saved || []).length) return hint(box, answer?.message || 'تعذر رفع الصور.', true);
    const saved = (answer.saved || []).length;
    const failed = answer.failed || [];
    hint(box, failed.length ? `اترفعت ${saved} صورة، و${failed.length} فشلت: ${failed.map((item) => item.name + ' — ' + item.message).join(' · ')}` : `اترفعت ${saved} صورة.`);
    await loadModels();
  }

  async function deleteEditor() {
    if (!editing?.loaded) return;
    const name = editing.loaded.name || '';
    if (!window.confirm(`حذف «${name}» من الكتالوج؟`)) return;
    try {
      const id = editing.id;
      await request(`/v1/catalog/models/${encodeURIComponent(id)}/delete`, { method: 'POST' });
      // Deleted means the office's own GET no longer returns it. A row that is still there is a product the shop thinks
      // it removed and did not.
      const still = await readModel(id).catch((error) => (error?.status === 404 || error?.code === 'MODEL_NOT_FOUND' ? null : Promise.reject(error)));
      if (still) { await loadModels(); return hint($('mdHint'), 'الحذف اتبعت، لكن المنتج لسه موجود في الموقع — راجع مع المكتب.', true); }
      closeEditor();
      message('تم حذف المنتج.');
      await loadModels();
    } catch (error) { hint($('mdHint'), error.message || 'تعذر حذف المنتج.', true); }
  }

  // ---- إدخال البضائع ---------------------------------------------------------------------------
  // A delivery against a supplier document, with the unit cost of each line. Same document, same endpoint and same
  // rules as the counter's stock dialog: a document number, at least one line, and the cost decides the average cost.
  const intake = { lines: [] };

  function drawIntake() {
    const host = $('intakeHost');
    if (!host) return;
    host.innerHTML = `
      <div class="form">
        <label class="field"><span>المورد</span><input id="inSupplier" placeholder="اسم المورد" autocomplete="off"/></label>
        <label class="field"><span>رقم مستند الاستلام (مطلوب)</span><input id="inDoc" dir="ltr" placeholder="SUP-1001"/></label>
        <label class="field"><span>امسح الباركود أو ابحث بالاسم لإضافة صنف</span><input id="inSearch" placeholder="باركود / كود / اسم"/></label>
        <div id="inResults"></div>
        <div id="inLines"></div>
        ${window.__warehouseAccount ? '' : '<div class="total-line"><span>إجمالي التكلفة</span><b id="inTotal">0.00 ج.م</b></div>'}
      </div>`;
    $('inSearch').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); searchIntake($('inSearch').value.trim()); } });
    drawIntakeLines();
  }

  async function searchIntake(text) {
    const box = $('inResults');
    if (!text) return;
    try {
      const rows = await request('/v1/stock/shelf?q=' + encodeURIComponent(text));
      if (!rows.length) { box.innerHTML = '<div class="notice error">مفيش صنف بالكود أو الاسم ده في كتالوج الفرع.</div>'; return; }
      box.innerHTML = `<div class="table-wrap"><table class="grid"><thead><tr><th>الصنف</th><th>SKU</th><th>الرصيد</th><th></th></tr></thead><tbody>${
        rows.slice(0, 8).map((row, index) => `<tr><td class="clamp">${esc(row.name)}</td><td dir="ltr">${esc(row.sku)}</td><td class="num">${num(row.on_hand)}</td><td><button class="btn small" data-in-add="${index}">إضافة</button></td></tr>`).join('')
      }</tbody></table></div>`;
      box.querySelectorAll('[data-in-add]').forEach((button) => {
        button.onclick = () => {
          const row = rows[Number(button.dataset.inAdd)];
          if (!intake.lines.some((line) => line.variantId === row.variant_id)) {
            intake.lines.push({ variantId: row.variant_id, sku: row.sku, name: row.name, quantity: 1, unitCostMinor: num(row.avg_cost_minor) });
          }
          box.innerHTML = '';
          $('inSearch').value = '';
          drawIntakeLines();
        };
      });
    } catch (error) { box.innerHTML = `<div class="notice error">${esc(error.message || 'تعذر البحث.')}</div>`; }
  }

  function drawIntakeLines() {
    const box = $('inLines');
    if (!box) return;
    if (!intake.lines.length) {
      box.innerHTML = '<div class="notice">لسه مفيش أصناف. امسح صنف أو ابحث عنه.</div>';
      if ($('inTotal')) $('inTotal').textContent = money(0);
      return;
    }
    // The warehouse types what it paid, one plain field per line, and sees nothing computed from it: no line total,
    // no document total. The cost is recorded because the office's average cost depends on it, not because it is
    // this account's business to look at.
    const showsMoney = window.__warehouseAccount !== true;
    box.innerHTML = `<div class="table-wrap"><table class="grid"><thead><tr><th>الصنف</th><th>الكمية</th><th>تكلفة الوحدة</th>${showsMoney ? '<th>الإجمالي</th>' : ''}<th></th></tr></thead><tbody>${
      intake.lines.map((line, index) => `<tr>
        <td class="clamp" title="${esc(line.name)}">${esc(line.name)}<br><small dir="ltr">${esc(line.sku)}</small></td>
        <td><input class="num" style="width:80px" inputmode="numeric" value="${line.quantity}" data-in-q="${index}"/></td>
        <td><input class="num" style="width:100px" inputmode="decimal" value="${(line.unitCostMinor / 100).toFixed(2)}" data-in-c="${index}"/></td>
        ${showsMoney ? `<td class="num">${money(line.quantity * line.unitCostMinor)}</td>` : ''}
        <td><button class="btn small danger" data-in-x="${index}">حذف</button></td>
      </tr>`).join('')
    }</tbody></table></div>`;
    box.querySelectorAll('[data-in-q]').forEach((input) => { input.oninput = () => { intake.lines[Number(input.dataset.inQ)].quantity = Math.max(1, Math.round(num(input.value) || 1)); drawIntakeLines(); }; });
    box.querySelectorAll('[data-in-c]').forEach((input) => { input.oninput = () => { intake.lines[Number(input.dataset.inC)].unitCostMinor = Math.round((Number(String(input.value).replace(',', '.')) || 0) * 100); }; });
    box.querySelectorAll('[data-in-x]').forEach((button) => { button.onclick = () => { intake.lines.splice(Number(button.dataset.inX), 1); drawIntakeLines(); }; });
    if ($('inTotal')) $('inTotal').textContent = money(intake.lines.reduce((sum, line) => sum + line.quantity * line.unitCostMinor, 0));
  }

  async function saveIntake() {
    const button = $('intakeSave');
    const box = $('intakeHint');
    const doc = ($('inDoc')?.value || '').trim();
    const supplier = ($('inSupplier')?.value || '').trim();
    if (doc.length < 3) return hint(box, 'رقم مستند الاستلام مطلوب (3 حروف على الأقل).', true);
    if (!intake.lines.length) return hint(box, 'ضيف صنف واحد على الأقل.', true);
    if (button) button.disabled = true;
    try {
      const result = await request('/v1/stock/receipt', {
        method: 'POST',
        body: JSON.stringify({ documentNo: doc, supplier: supplier || undefined, lines: intake.lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity, unitCostMinor: line.unitCostMinor })) }),
      });
      const mismatch = await shelfMismatch(result.lines.map((line) => ({ sku: line.sku, variantId: line.variantId, want: line.onHandAfter })));
      intake.lines = [];
      drawIntake();
      if (mismatch) hint(box, `الاستلام ${result.documentNo} اتسجل، لكن ${mismatch} — اضغط تحديث وراجع المخزون.`, true);
      else { hint(box, `تم تسجيل الاستلام ${result.documentNo} — ${result.lines.length} صنف.`); message('تم تسجيل الاستلام ' + result.documentNo + '.'); }
    } catch (error) { hint(box, error.message || 'تعذر حفظ الاستلام.', true); }
    finally { if (button) button.disabled = false; }
  }

  /**
   * The shelf is read again after a stock document: the quantity the document says it left behind has to be the
   * quantity the shelf holds. `want` comes from the document's own answer, so this compares the server's two views of
   * the same fact rather than the screen's opinion of it.
   */
  async function shelfMismatch(lines) {
    for (const line of lines || []) {
      if (!Number.isFinite(Number(line.want))) continue;
      const rows = await request('/v1/stock/shelf?q=' + encodeURIComponent(line.sku || '')).catch(() => null);
      if (!rows) continue; // the shelf read itself failed; the document already landed, and guessing is worse than silence
      const found = (rows || []).find((row) => row.variant_id === line.variantId);
      if (!found) return `${line.sku || 'الصنف'} مش في كشف المخزون بعد`;
      if (Number(found.on_hand) !== Number(line.want)) return `${line.sku || 'الصنف'}: المخزون ${Number(found.on_hand)} مش ${Number(line.want)}`;
    }
    return null;
  }

  // ---- المشتريات والتوريدات --------------------------------------------------------------------
  // The three documents the office's purchasing screen shows: what came back to a supplier, and a count that compares
  // the shelf with the system. Both post the same endpoints the stock dialog posts.
  const purchasing = { tab: 'intake', lines: [], pick: null };

  function drawPurchasing() {
    const host = $('purchasingHost');
    if (!host) return;
    document.querySelectorAll('[data-purch-tab]').forEach((button) => button.classList.toggle('primary', button.dataset.purchTab === purchasing.tab));
    // The delivery form is the first tab of this screen: it used to be a nav entry of its own, and the habit lives
    // here now. The documents list below stays visible whichever tab is open.
    const intakePanel = $('purchIntakePanel'), purchasingPanel = $('purchasingPanel');
    if (intakePanel) intakePanel.classList.toggle('hidden', purchasing.tab !== 'intake');
    if (purchasingPanel) purchasingPanel.classList.toggle('hidden', purchasing.tab === 'intake');
    // The card's own title follows the tab, so the screen never says «مرتجع» over a count form.
    const title = $('purchasingTitle');
    if (title) title.textContent = purchasing.tab === 'count' ? 'جرد المخزون' : 'مرتجع للمورد';
    if (purchasing.tab === 'intake') { drawIntake(); void loadPurchaseDocuments(); return; }
    if (purchasing.tab === 'return') {
      host.innerHTML = `
        <label class="field"><span>رقم مستند الإرجاع (مطلوب)</span><input id="puDoc" dir="ltr" placeholder="RET-1001"/></label>
        <label class="field"><span>السبب (مطلوب)</span><input id="puReason" placeholder="مثال: عيوب تصنيع"/></label>
        <label class="field"><span>المورد اللي رجعت له البضاعة</span><input id="puSupplier" list="puSupplierList" placeholder="اكتب اسم المورد أو اختاره"/><datalist id="puSupplierList"></datalist></label>
        <label class="field"><span>امسح الباركود أو ابحث عن الصنف لإضافته للمستند</span><input id="puSearch" placeholder="باركود / كود / اسم"/></label>
        <div id="puResults"></div>
        <div id="puLines"></div>
        <div class="total-line"><span>إجمالي القطع المرتجعة</span><b id="puTotal">0</b></div>`;
      $('puSearch').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); searchPurchasing($('puSearch').value.trim()); } });
      request('/v1/stock/suppliers').then((result) => {
        const list = $('puSupplierList');
        if (list) list.innerHTML = (result.suppliers || []).map((supplier) => `<option value="${esc(supplier.name)}"></option>`).join('');
      }).catch(() => {});
      drawPurchasingLines();
    } else {
      host.innerHTML = `
        <label class="field"><span>سبب الجرد (مطلوب)</span><input id="puCountReason" placeholder="مثال: جرد أسبوعي"/></label>
        <label class="field"><span>ابحث عن صنف لتسجيله في الجرد</span><input id="puSearch" placeholder="باركود / كود / اسم"/></label>
        <div id="puResults"></div>
        <div id="puLines"></div>`;
      $('puSearch').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); searchPurchasing($('puSearch').value.trim()); } });
      drawPurchasingLines();
    }
    void loadPurchaseDocuments();
  }

  async function searchPurchasing(text) {
    const box = $('puResults');
    if (!text) return;
    try {
      const rows = await request('/v1/stock/shelf?q=' + encodeURIComponent(text));
      if (!rows.length) { box.innerHTML = '<div class="notice error">مفيش صنف بالكود أو الاسم ده في كتالوج الفرع.</div>'; return; }
      box.innerHTML = `<div class="table-wrap"><table class="grid"><thead><tr><th>الصنف</th><th>SKU</th><th>الرصيد</th><th></th></tr></thead><tbody>${
        rows.slice(0, 8).map((row, index) => `<tr><td class="clamp">${esc(row.name)}</td><td dir="ltr">${esc(row.sku)}</td><td class="num">${num(row.on_hand)}</td><td><button class="btn small" data-pu-add="${index}">إضافة</button></td></tr>`).join('')
      }</tbody></table></div>`;
      box.querySelectorAll('[data-pu-add]').forEach((button) => {
        button.onclick = () => {
          const row = rows[Number(button.dataset.puAdd)];
          if (!purchasing.lines.some((line) => line.variantId === row.variant_id)) {
            purchasing.lines.push(purchasing.tab === 'return'
              ? { variantId: row.variant_id, sku: row.sku, name: row.name, quantity: 1, onHand: num(row.on_hand) }
              : { variantId: row.variant_id, sku: row.sku, name: row.name, expected: num(row.on_hand), counted: num(row.on_hand) });
          }
          box.innerHTML = '';
          $('puSearch').value = '';
          drawPurchasingLines();
        };
      });
    } catch (error) { box.innerHTML = `<div class="notice error">${esc(error.message || 'تعذر البحث.')}</div>`; }
  }

  function drawPurchasingLines() {
    const box = $('puLines');
    if (!box) return;
    if (!purchasing.lines.length) { box.innerHTML = '<div class="notice">لسه مفيش أصناف في المستند.</div>'; const total = $('puTotal'); if (total) total.textContent = '0'; return; }
    if (purchasing.tab === 'return') {
      box.innerHTML = `<div class="table-wrap"><table class="grid"><thead><tr><th>الصنف</th><th>المتاح</th><th>الكمية</th><th></th></tr></thead><tbody>${
        purchasing.lines.map((line, index) => `<tr>
          <td class="clamp" title="${esc(line.name)}">${esc(line.name)}<br><small dir="ltr">${esc(line.sku)}</small></td>
          <td class="num">${line.onHand}</td>
          <td><input class="num" style="width:80px" inputmode="numeric" value="${line.quantity}" data-pu-q="${index}"/></td>
          <td><button class="btn small danger" data-pu-x="${index}">حذف</button></td>
        </tr>`).join('')
      }</tbody></table></div>`;
      box.querySelectorAll('[data-pu-q]').forEach((input) => { input.oninput = () => { purchasing.lines[Number(input.dataset.puQ)].quantity = Math.max(1, Math.round(num(input.value) || 1)); drawPurchasingLines(); }; });
      const total = $('puTotal');
      if (total) total.textContent = String(purchasing.lines.reduce((sum, line) => sum + line.quantity, 0));
    } else {
      box.innerHTML = `<div class="table-wrap"><table class="grid"><thead><tr><th>الصنف</th><th>رصيد النظام</th><th>اللي عدّيته</th><th>الفرق</th><th></th></tr></thead><tbody>${
        purchasing.lines.map((line, index) => `<tr>
          <td class="clamp" title="${esc(line.name)}">${esc(line.name)}<br><small dir="ltr">${esc(line.sku)}</small></td>
          <td class="num">${line.expected}</td>
          <td><input class="num" style="width:80px" inputmode="numeric" value="${line.counted}" data-pu-c="${index}"/></td>
          <td class="num">${line.counted - line.expected}</td>
          <td><button class="btn small danger" data-pu-x="${index}">حذف</button></td>
        </tr>`).join('')
      }</tbody></table></div>`;
      box.querySelectorAll('[data-pu-c]').forEach((input) => { input.oninput = () => { purchasing.lines[Number(input.dataset.puC)].counted = Math.max(0, Math.round(num(input.value) || 0)); drawPurchasingLines(); }; });
    }
    box.querySelectorAll('[data-pu-x]').forEach((button) => { button.onclick = () => { purchasing.lines.splice(Number(button.dataset.puX), 1); drawPurchasingLines(); }; });
  }

  async function savePurchasing() {
    const button = $('purchasingSave');
    const box = $('purchasingHint');
    if (!purchasing.lines.length) return hint(box, 'ضيف صنف واحد على الأقل.', true);
    if (button) button.disabled = true;
    try {
      if (purchasing.tab === 'return') {
        const doc = ($('puDoc')?.value || '').trim();
        const reason = ($('puReason')?.value || '').trim();
        const supplierName = ($('puSupplier')?.value || '').trim();
        if (doc.length < 3) return hint(box, 'رقم مستند الإرجاع مطلوب (3 حروف على الأقل).', true);
        if (reason.length < 2) return hint(box, 'السبب مطلوب.', true);
        const over = purchasing.lines.find((line) => line.quantity > line.onHand);
        if (over) return hint(box, `الكمية أكبر من المتاح في ${over.name} — المتاح ${over.onHand}.`, true);
        const result = await request('/v1/stock/supplier-return', {
          method: 'POST',
          body: JSON.stringify({ documentNo: doc, reason, supplierName: supplierName || undefined, lines: purchasing.lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity })) }),
        });
        const mismatch = await shelfMismatch(result.lines.map((line, index) => ({ sku: purchasing.lines[index]?.sku, variantId: line.variantId, want: line.onHandAfter })));
        if (mismatch) hint(box, `الإرجاع ${result.documentNo} اتسجل، لكن ${mismatch} — اضغط تحديث وراجع المخزون.`, true);
        else { hint(box, `تم تسجيل الإرجاع ${result.documentNo} — ${result.lines.length} صنف.`); message('تم تسجيل الإرجاع ' + result.documentNo + '.'); }
      } else {
        const reason = ($('puCountReason')?.value || '').trim();
        if (reason.length < 2) return hint(box, 'سبب الجرد مطلوب.', true);
        const result = await request('/v1/stock/count', {
          method: 'POST',
          body: JSON.stringify({ reason, lines: purchasing.lines.map((line) => ({ variantId: line.variantId, countedQuantity: line.counted })) }),
        });
        const differences = result.lines.filter((line) => line.delta !== 0).length;
        const mismatch = await shelfMismatch(result.lines.map((line, index) => ({ sku: purchasing.lines[index]?.sku, variantId: line.variantId, want: line.counted })));
        if (mismatch) hint(box, `الجرد اتسجل، لكن ${mismatch} — اضغط تحديث وراجع المخزون.`, true);
        else { hint(box, `تم تسجيل الجرد — ${differences} صنف بفرق.`); message('تم تسجيل الجرد — ' + differences + ' صنف بفرق.'); }
      }
      purchasing.lines = [];
      drawPurchasing();
    } catch (error) { hint(box, error.message || 'تعذر حفظ المستند.', true); }
    finally { if (button) button.disabled = false; }
  }

  // The documents the office already holds, so the person who wrote one can see it landed. Read from the website's
  // own tables through the same token the rest of the screen uses; offline the table says so instead of pretending.
  async function loadPurchaseDocuments() {
    const body = $('purchasesList');
    if (!body) return;
    body.innerHTML = '<tr><td colspan="5">جارٍ التحميل…</td></tr>';
    const read = async (path) => { try { const rows = await request(path); return Array.isArray(rows) ? rows : (rows.rows || []); } catch { return null; } };
    const [purchases, returns, counts] = await Promise.all([
      read('/v1/cloud/purchases'), read('/v1/cloud/supplier-returns'), read('/v1/cloud/stock-counts'),
    ]);
    if (purchases === null && returns === null && counts === null) {
      body.innerHTML = '<tr><td colspan="5"><div class="empty"><b>الشاشة دي تحتاج إنترنت</b>المستندات المسجلة بتتقري من الموقع.</div></td></tr>';
      return;
    }
    const rows = [
      ...(purchases || []).map((row) => ({ kind: 'توريد', doc: row.document_no || row.doc_no || row.id, supplier: row.supplier || row.supplier_name || '—', pieces: row.pieces ?? row.quantity ?? '', at: row.received_at || row.created_at })),
      ...(returns || []).map((row) => ({ kind: 'مرتجع للمورد', doc: row.document_no || row.doc_no || row.id, supplier: row.supplier_name || row.supplier || '—', pieces: row.pieces ?? row.quantity ?? '', at: row.created_at })),
      ...(counts || []).map((row) => ({ kind: 'جرد', doc: row.document_no || row.id, supplier: row.reason || '—', pieces: row.pieces ?? '', at: row.counted_at || row.created_at })),
    ].filter((row) => row.doc).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    // No silent cap at forty: the list pages like every other table, and the count says how many there are.
    window.OFFICE.renderPaged('purchasesList', rows, (row) => `<tr><td><b class="code">${esc(String(row.doc).slice(0, 40))}</b></td><td>${esc(row.kind)}</td><td class="clamp">${esc(row.supplier)}</td><td class="num">${esc(String(row.pieces))}</td><td>${esc(day(row.at))}</td></tr>`, '<tr><td colspan="5"><div class="empty"><b>مفيش مستندات لسه</b>أول مستند تكتبه هنا هيظهر في الجدول ده.</div></td></tr>', () => loadPurchaseDocuments());
  }

  function wire() {
    const saveModel = $('mdSave');
    if (saveModel && !saveModel.dataset.wired) { saveModel.dataset.wired = '1'; saveModel.onclick = () => void saveEditor(); }
    const deleteModel = $('mdDelete');
    if (deleteModel && !deleteModel.dataset.wired) { deleteModel.dataset.wired = '1'; deleteModel.onclick = () => void deleteEditor(); }
    const uploadModel = $('mdUpload');
    if (uploadModel && !uploadModel.dataset.wired) { uploadModel.dataset.wired = '1'; uploadModel.onclick = () => void uploadImages(); }
    const saveIntakeButton = $('intakeSave');
    if (saveIntakeButton && !saveIntakeButton.dataset.wired) { saveIntakeButton.dataset.wired = '1'; saveIntakeButton.onclick = () => void saveIntake(); }
    const savePurchasingButton = $('purchasingSave');
    if (savePurchasingButton && !savePurchasingButton.dataset.wired) { savePurchasingButton.dataset.wired = '1'; savePurchasingButton.onclick = () => void savePurchasing(); }
    document.querySelectorAll('[data-purch-tab]').forEach((button) => {
      if (button.dataset.wired) return;
      button.dataset.wired = '1';
      button.onclick = () => { purchasing.tab = button.dataset.purchTab; purchasing.lines = []; drawPurchasing(); };
    });
    const reloadPurchases = $('purchasesReload');
    if (reloadPurchases && !reloadPurchases.dataset.wired) { reloadPurchases.dataset.wired = '1'; reloadPurchases.onclick = () => void loadPurchaseDocuments(); }
    const overviewReload = $('overviewReload');
    if (overviewReload && !overviewReload.dataset.wired) { overviewReload.dataset.wired = '1'; overviewReload.onclick = () => void loadOverview(); }
    const modelsNew = $('modelsNew');
    if (modelsNew && !modelsNew.dataset.wired) { modelsNew.dataset.wired = '1'; modelsNew.onclick = () => void openCreate(); }
    const modelsReload = $('modelsReload');
    if (modelsReload && !modelsReload.dataset.wired) { modelsReload.dataset.wired = '1'; modelsReload.onclick = () => void loadModels(); }
    const modelsSearch = $('modelsSearch');
    if (modelsSearch && !modelsSearch.dataset.wired) {
      modelsSearch.dataset.wired = '1';
      modelsSearch.onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); void loadModels(); } };
    }
  }

  return {
    load(name) {
      wire();
      if (name === 'overview') return loadOverview();
      if (name === 'models') return loadModels();
      if (name === 'intake') { drawIntake(); return Promise.resolve(); }
      if (name === 'purchasing') { drawPurchasing(); return Promise.resolve(); }
      return Promise.resolve();
    },
  };
})();
