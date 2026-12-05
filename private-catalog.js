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
      await staffRPC('apex_part_submission_decide', {p_id: submissionId, p_active: !!record.active});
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
    queue.items = await staffRPC('apex_part_submission_inbox');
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
    items.map(item=>{
      const pending = !item.published_at && !item.returned_at;
      const status = item.published_at ? (item.catalog_active===false?'Saved inactive':'Published') : item.returned_at?'Needs corrections':'Pending review';
      return `<article class="panel">
        <strong>${esc(item.name)}</strong> <small>${esc(item.category)} · ${status}</small>
        ${item.review_note?`<p class="staff-prewrap">${esc(item.review_note)}</p>`:''}
        ${isOwner&&pending?`<div class="row"><button class="btn sm gold" data-submission="${esc(item.id)}" onclick="editPart(null,null,this.dataset.submission)">Review part</button>
        <button class="btn sm ghost" data-submission="${esc(item.id)}" onclick="catalogReturnPart(this.dataset.submission)">Request corrections</button></div>`:''}
        ${!isOwner&&item.returned_at?`<button class="btn sm gold" data-submission="${esc(item.id)}" onclick="editPart(null,null,this.dataset.submission)">Correct and resubmit</button>`:''}
      </article>`;
    }).join('') || '<p>No submissions yet.</p>'}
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

function catalogReturnPart(id) {
  if (!isOwner || !staffSecurity.verified) return;
  openDlg(`<div class="dlg"><h2>Request corrections</h2>
    <form data-id="${esc(id)}" onsubmit="catalogSendPartFeedback(event)">
      <label class="field">What needs to change?<textarea name="note" required maxlength="1000"></textarea></label>
      <button class="btn gold">Send feedback</button>
      <button class="btn ghost" type="button" onclick="editDlg.close()">Cancel</button>
    </form></div>`);
}

async function catalogSendPartFeedback(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const dialog = editDlg;
  const epoch = staffEpoch;
  const note = form.elements.note.value.trim();
  if (!note || !isOwner || !staffSecurity.verified) return;
  button.disabled = true;
  try {
    await staffRPC('apex_part_submission_decide', {p_id:form.dataset.id,p_note:note});
    if (epoch!==staffEpoch) return;
    if (editDlg===dialog) dialog.close();
    await catalogLoadPartSubmissions();
    toast('Part returned for corrections.');
  } catch (error) {
    if (epoch===staffEpoch) toast(error.message);
  } finally { button.disabled=false; }
}

async function catalogSubmitPart(record, resubmitting = false) {
  const dialog = editDlg;
  const button = dialog.querySelector('[data-catalog-save]');
  const epoch = staffEpoch;
  if (button.disabled) return;
  button.disabled = true;
  try {
    const keywords = document.getElementById('q_keywords').value.split(',').map(word => word.trim()).filter(Boolean);
    await staffRPC(resubmitting ? 'apex_resubmit_part' : 'apex_submit_part', {p_id: record.id, p_part: {...record, keywords}});
    if (epoch !== staffEpoch || dialog !== editDlg) return;
    dialog.close();
    void catalogLoadPartSubmissions();
    toast(resubmitting ? 'Part resubmitted for review.' : 'Part added to Manage parts for owner review.');
  } catch (error) {
    if (epoch === staffEpoch) toast('Could not add the part. ' + error.message);
  } finally {
    button.disabled = false;
  }
}
