async function catalogOpenWithSource(record) {
  if (!record?.supplierVersion) return record;
  const source = await staffRPC('apex_owner_catalog_source', {
    p_action: 'read', p_sku: record.id, p_version: record.supplierVersion
  });
  return { ...record, ...source };
}

async function catalogApplyPrivateSource(record) {
  const version = crypto.randomUUID();
  await staffRPC('apex_owner_catalog_source', {
    p_action: 'save', p_sku: record.id, p_version: version,
    p_data: { url: record.sourceUrl, cost: record.neweggPrice, extra: record.extraCostUSD }
  });
  record.supplierVersion = version;
}

function catalogPublicRecord(record) {
  if (!record.supplierVersion) return record;
  const { sourceUrl, neweggPrice, extraCostUSD, ...publicRecord } = record;
  return publicRecord;
}

function catalogOwnerKeywords(prefix, record) {
  return `<label class="field">Additional search keywords<input id="${prefix}_keywords" maxlength="300"
    placeholder="graphics card, GPU, NVIDIA upgrade" value="${esc((Array.isArray(record.keywords) ? record.keywords : []).join(', '))}"></label>`;
}

async function catalogSaveOwnerRecord(section, record, prefix, submissionId) {
  const dialog = editDlg;
  const button = dialog.querySelector('[data-catalog-save]');
  if (button.disabled) return;
  button.disabled = true;
  try {
    record.keywords = [...new Set(document.getElementById(prefix + '_keywords').value.split(',')
      .map(keyword => keyword.trim()).filter(Boolean))];
    await catalogApplyPrivateSource(record);
    if (!isOwner || !staffSecurity.verified || editDlg !== dialog) return;
    upsertCatalogRecord(section, record);
    // Every public record with this ID must use the same private cost revision.
    for (const key of ['products', 'parts']) {
      S[key] = S[key].map(row => row.id === record.id ? catalogPublicRecord(row) : row);
    }
    if (submissionId) {
      if (!await pushToGithub()) throw Error('GitHub did not confirm the save. The submission is still pending.');
      await staffRPC('apex_review_part_submissions', {p_published: submissionId});
      void catalogLoadPartSubmissions();
    } else {
      save();
    }
    if (editDlg === dialog) dialog.close();
    render();
    toast(record.active ? 'Catalog entry saved.' : 'Saved inactive. Verify the supplier before listing.');
  } catch (error) {
    toast('Could not save the catalog entry. ' + error.message);
  } finally {
    button.disabled = false;
  }
}

let partSubmissionQueue = {epoch: -1, items: null, error: ''};

async function catalogLoadPartSubmissions() {
  const queue = partSubmissionQueue = {epoch: staffEpoch, items: null, error: ''};
  try {
    queue.items = await staffRPC('apex_review_part_submissions');
  } catch (error) {
    queue.error = error.message;
  }
  if (queue === partSubmissionQueue && queue.epoch === staffEpoch && route() === '/inventory') render();
}

function catalogPartSubmissionPanel() {
  if (partSubmissionQueue.epoch !== staffEpoch) void catalogLoadPartSubmissions();
  const {items, error} = partSubmissionQueue;
  return `<section class="panel"><div class="row"><h3>Submitted parts</h3>
    <button class="btn sm ghost" onclick="catalogLoadPartSubmissions()">Refresh</button></div>
    ${error ? `<p role="alert">${esc(error)}</p>` : items === null ? '<p role="status">Loading…</p>' :
    items.map(({id, part}) => `<div class="row"><span>${esc(part.name)} · ${esc(part.category)}</span>
      <button class="btn sm ghost" data-submission="${esc(id)}" onclick="editPart(null,null,this.dataset.submission)">Review part</button></div>`).join('') || '<p>No parts awaiting review.</p>'}
  </section>`;
}

function catalogPartImageURL(value) {
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function catalogPreviewPartImage(value) {
  const preview = document.getElementById('q_img_preview');
  preview.replaceChildren();
  const src = catalogPartImageURL(value);
  if (!src) return;
  const image = document.createElement('img');
  image.alt = '';
  image.style.maxHeight = '130px';
  image.src = src;
  preview.append(image);
}

async function catalogSubmitPart(record) {
  const dialog = editDlg;
  const button = dialog.querySelector('[data-catalog-save]');
  const epoch = staffEpoch;
  if (button.disabled) return;
  button.disabled = true;
  try {
    const keywords = document.getElementById('q_keywords').value.split(',').map(word => word.trim()).filter(Boolean);
    await staffRPC('apex_submit_part', {p_id: record.id, p_part: {...record, keywords}});
    if (epoch !== staffEpoch || dialog !== editDlg) return;
    dialog.close();
    toast('Part added to Manage parts for owner review.');
  } catch (error) {
    if (epoch === staffEpoch) toast('Could not add the part. ' + error.message);
  } finally {
    button.disabled = false;
  }
}
