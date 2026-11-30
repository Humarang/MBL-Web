/* MBL registration: progressive steps, explicit offline storage, verified receipts. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('registrationForm');
  if (!form) return;
  const fields = ['teamName', 'captainEmail', 'contactNumber', 'captainName', 'captainMlbbId', 'player1', 'player2', 'player3', 'player4', 'player5', 'sub1', 'sub2', 'coachName'];
  const checks = ['paymentConfirmed', 'ageConfirmed', 'rulesAccepted', 'privacyAccepted'];
  const optional = new Set(['sub1', 'sub2', 'coachName']);
  const statuses = new Set(['Pending review', 'Confirmed', 'Waitlisted', 'Declined']);
  const fileInput = $('paymentScreenshot');
  const panels = [...form.querySelectorAll('section[data-step]')].sort((a, b) => Number(a.dataset.step) - Number(b.dataset.step));
  const guided = panels.length === 4 && panels.every((panel, i) => Number(panel.dataset.step) === i + 1);
  const titles = ['Team & captain', 'Player line-up', 'Payment proof', 'Review & submit'];
  const captions = ['Tell us who will represent your squad.', 'Add five main players and any substitutes.', 'Upload a clear image of your completed payment.', 'Check your entry and confirm the declarations.'];
  let currentStep = 1;
  let lastPayload = null;
  let lastSnapshot = '';
  let lastFile = null;
  let uncertain = false;
  let busy = false;
  let previewURL = null;
  let receipt = null;
  let dirty = false;
  let offlineReady = true;
  let disabledStates = new Map();
  const text = (id, value) => { if ($(id)) $(id).textContent = value; };
  const value = name => (form.elements.namedItem(name)?.value || '').trim();
  const uuid = () => {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    if (!globalThis.crypto?.getRandomValues) throw new Error('This browser cannot create a secure reference. Open the official HTTPS website in a current browser.');
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const el = (tag, content, className) => {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = content;
    if (className) node.className = className;
    return node;
  };
  const displayTime = iso => new Intl.DateTimeFormat('en-NZ', {timeZone: 'Pacific/Auckland', dateStyle: 'medium', timeStyle: 'short'}).format(new Date(iso));
  function announce(message, kind = '', focus = false) {
    const status = $('status');
    if (!status) return;
    status.className = `reg-status ${kind}`.trim();
    status.textContent = message;
    if (focus && message) { status.tabIndex = -1; status.focus({preventScroll: true}); status.scrollIntoView({block: 'nearest', behavior: 'smooth'}); }
  }
  function setBusy(next) {
    busy = next;
    form.setAttribute('aria-busy', String(next));
    if (next) {
      disabledStates = new Map();
      const controls = new Set([...form.querySelectorAll('input, textarea, select, button'), ...document.querySelectorAll('[data-step-goto]'), ...[$('syncBtn'), $('newRegistration')].filter(Boolean)]);
      controls.forEach(control => { disabledStates.set(control, control.disabled); control.disabled = true; });
      text('submitBtn', 'Submitting…');
    } else {
      disabledStates.forEach((wasDisabled, control) => { control.disabled = wasDisabled; });
      disabledStates.clear();
      text('submitBtn', 'Submit registration');
      if ($('saveOffline')) $('saveOffline').disabled = !offlineReady;
    }
  }
  // Public payment details are supplied by the tournament organiser.
  // Team names always enter the DOM as text, never HTML.
  function updateBankReference() {
    const team = value('teamName');
    const label = $('bankTeamReference');
    if (label) label.textContent = team || '[YOUR TEAM NAME]';
    const button = document.querySelector?.('[data-bank-copy="bankTeamReference"]');
    if (button) button.disabled = !team;
  }
  async function copyBankDetail(button) {
    const target = document.getElementById(button.dataset.bankCopy || '');
    if (!target || button.disabled) return;
    const content = target.textContent.trim();
    const status = $('paymentCopyStatus');
    if (!content || content === '[YOUR TEAM NAME]') {
      if (status) status.textContent = 'Enter your team name in Step 1 before copying your payment reference.';
      return;
    }
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(content);
      } else {
        const temporary = document.createElement('textarea');
        temporary.value = content;
        temporary.style.position = 'fixed';
        temporary.style.opacity = '0';
        document.body.append(temporary);
        temporary.focus(); temporary.select();
        const worked = document.execCommand('copy');
        temporary.remove();
        if (!worked) throw new Error('Clipboard unavailable');
      }
      if (status) status.textContent = `${target.closest('.bank-detail-row')?.querySelector('dt')?.textContent || 'Detail'} copied.`;
      button.textContent = 'Copied';
      // The label resets when another copy button is used or the form changes.
      document.querySelectorAll('[data-bank-copy]').forEach(other => { if (other !== button) other.textContent = 'Copy'; });
    } catch {
      if (status) status.textContent = 'Copy is unavailable in this browser. Select and copy the value manually.';
    }
  }
  document.querySelectorAll('[data-bank-copy]').forEach(button => {
    button.addEventListener('click', () => { void copyBankDetail(button); });
  });
  function updateFee() {
    updateBankReference();
    const count = 5 + ['sub1', 'sub2'].filter(name => value(name)).length;
    const total = `NZ$${count * 30}`;
    text('feeTotal', total);
    text('sidebarFee', total);
    text('feeDetail', `${count} players × NZ$30. Use the bank details below. Confirm any coach fee with the organiser.`);
    text('playerCount', `${count} players`);
  }
  function renderReview() {
    const target = $('reviewSummary');
    if (!target) return;
    const list = el('dl', undefined, 'review-grid');
    const file = fileInput.files?.[0];
    const pairs = [
      ['Team', value('teamName') || 'Not entered'], ['Captain', value('captainName') || 'Not entered'],
      ['Email', value('captainEmail') || 'Not entered'], ['Phone', value('contactNumber') || 'Not entered'],
      ['Captain MLBB ID', value('captainMlbbId') || 'Not entered'],
      ['Main players', [1, 2, 3, 4, 5].map(i => value(`player${i}`) || `Player ${i} missing`).join(', ')],
      ['Substitutes', ['sub1', 'sub2'].map(value).filter(Boolean).join(', ') || 'None'],
      ['Coach', value('coachName') || 'None'],
      ['Estimated team fee', `NZ$${(5 + ['sub1', 'sub2'].filter(name => value(name)).length) * 30}`],
      ['Payment image', file?.name || 'Not attached']
    ];
    pairs.forEach(([label, content]) => { const row = el('div'); row.append(el('dt', label), el('dd', content)); list.append(row); });
    target.replaceChildren(list);
  }
  function goToStep(step, focus = true) {
    if (!guided) return;
    currentStep = Math.max(1, Math.min(4, step));
    panels.forEach(panel => { panel.hidden = Number(panel.dataset.step) !== currentStep; });
    document.querySelectorAll('[data-step-goto]').forEach(button => {
      const index = Number(button.dataset.stepGoto);
      button.classList.toggle('active', index === currentStep);
      button.classList.toggle('complete', index < currentStep);
      if (index === currentStep) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    text('stepTitle', titles[currentStep - 1]);
    text('stepCaption', captions[currentStep - 1]);
    text('stepProgress', `Step ${currentStep} of 4`);
    form.dataset.currentStep = String(currentStep);
    if (currentStep === 4) renderReview();
    if (focus) {
      const heading = panels[currentStep - 1].querySelector('h2, h3');
      if (heading) { heading.tabIndex = -1; heading.focus({preventScroll: true}); }
      ($('registrationSteps') || panels[currentStep - 1]).scrollIntoView({block: 'start', behavior: 'smooth'});
    }
  }
  function setFileError(message) {
    fileInput.setCustomValidity(message);
    if (message) fileInput.setAttribute('aria-invalid', 'true');
    else fileInput.removeAttribute('aria-invalid');
    text('paymentError', message);
    if ($('paymentError')) $('paymentError').hidden = !message;
  }
  function fileError(file) {
    if (!file) return 'Attach your payment screenshot to continue.';
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return 'Choose a PNG, JPG/JPEG or WebP image.';
    if (!file.size || file.size > 8 * 1024 * 1024) return 'Choose a non-empty payment image no larger than 8 MB.';
    return '';
  }
  function checkControl(control) {
    if (fields.includes(control.name)) control.setCustomValidity(!optional.has(control.name) && !control.value.trim() ? 'Please complete this field.' : '');
    if (control === fileInput) setFileError(fileError(fileInput.files?.[0]));
    const valid = control.checkValidity();
    if (valid) control.removeAttribute('aria-invalid');
    return valid;
  }
  function validate(scope = form) {
    const controls = [...scope.querySelectorAll('input, select, textarea')];
    const invalid = controls.find(control => !control.disabled && !checkControl(control));
    if (!invalid) return true;
    const step = invalid.closest('[data-step]');
    if (guided && step) goToStep(Number(step.dataset.step), false);
    invalid.setAttribute('aria-invalid', 'true');
    invalid.reportValidity();
    invalid.focus();
    return false;
  }
  function navigate(step) {
    if (busy) return;
    if (step > currentStep) {
      for (let i = 0; i < step - 1; i++) if (!validate(panels[i])) return;
    }
    announce('');
    goToStep(step);
  }
  if (guided) {
    form.noValidate = true;
    if ($('registrationSteps')) $('registrationSteps').hidden = false;
    form.querySelectorAll('.wizard-controls, [data-step-next], [data-step-prev]').forEach(control => { control.hidden = false; });
    document.querySelectorAll('[data-step-goto]').forEach(button => button.addEventListener('click', () => navigate(Number(button.dataset.stepGoto))));
    form.querySelectorAll('[data-step-next]').forEach(button => button.addEventListener('click', () => navigate(currentStep + 1)));
    form.querySelectorAll('[data-step-prev]').forEach(button => button.addEventListener('click', () => navigate(currentStep - 1)));
    goToStep(1, false);
  }
  form.addEventListener('input', event => {
    if (busy) return;
    dirty = true;
    const target = event.target;
    if (fields.includes(target.name)) { target.setCustomValidity(''); target.removeAttribute('aria-invalid'); }
    updateFee();
  });
  function clearPreview() {
    if (previewURL) URL.revokeObjectURL(previewURL);
    previewURL = null;
    if ($('paymentPreview')) { $('paymentPreview').hidden = true; $('paymentPreview').replaceChildren(); }
  }
  fileInput.addEventListener('change', () => {
    dirty = true;
    clearPreview();
    const file = fileInput.files?.[0];
    const error = fileError(file);
    setFileError(error);
    text('paymentFilename', file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(2)} MB` : 'No image selected');
    if (error) return;
    const image = el('img'); image.alt = 'Your uploaded payment screenshot';
    previewURL = URL.createObjectURL(file); image.src = previewURL;
    if ($('paymentPreview')) { $('paymentPreview').append(image); $('paymentPreview').hidden = false; }
    announce('');
  });
  function readFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => { const result = String(reader.result); const comma = result.indexOf(','); if (comma < 0) reject(new Error('Could not read the payment image.')); else resolve(result.slice(comma + 1)); };
      reader.onerror = () => reject(new Error('Could not read the payment image. Select the file again.'));
      reader.onabort = () => reject(new Error('Reading the payment image was interrupted.'));
      reader.readAsDataURL(file);
    });
  }
  function capture() {
    if (value('website')) throw new Error('Unable to accept this submission. Contact the organiser.');
    const payload = {website: ''};
    fields.forEach(name => { payload[name] = value(name); });
    checks.forEach(name => { payload[name] = form.elements.namedItem(name).checked; });
    const file = fileInput.files?.[0];
    const error = fileError(file);
    if (error) throw new Error(error);
    payload.paymentScreenshotFileName = file.name;
    payload.paymentScreenshotContentType = file.type;
    return {payload, file, snapshot: JSON.stringify(payload)};
  }
  async function collect(captured) {
    const {payload, file, snapshot} = captured;
    if (lastPayload && lastSnapshot === snapshot && lastFile === file) return lastPayload;
    // Keep one reference after an ambiguous response. A changed retry must be
    // rejected server-side, not silently become a second registration.
    const registrationId = uncertain && lastPayload ? lastPayload.registrationId : uuid();
    const result = {...payload, registrationId, paymentScreenshotBase64: await readFile(file)};
    lastPayload = result; lastSnapshot = snapshot; lastFile = file;
    return result;
  }
  async function send(payload) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90000);
    let response;
    try {
      response = await fetch('/api/registrations', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload), signal: controller.signal});
      let data;
      try { data = await response.json(); } catch { throw new Error('A receipt was not returned. Retry this same reference or save the entry offline.'); }
      if (!response.ok) {
        const error = new Error(data.error || 'The registration has not been confirmed. Retry the same reference.');
        error.definite = [400, 413, 415].includes(response.status);
        if (response.status === 409) error.message += ' Keep this reference and contact mbl@bagsiclaw.co.nz before starting another entry.';
        throw error;
      }
      if (data.registrationId !== payload.registrationId || !statuses.has(data.status) || !data.receivedAt || Number.isNaN(Date.parse(data.receivedAt))) {
        throw new Error('The server did not return a valid receipt. Retry the same reference; do not start a second entry.');
      }
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('The connection timed out before a receipt arrived. Retry the same reference or save it offline.');
      if (error instanceof TypeError) throw new Error('Cannot reach the registration service. Your form is still here. Save it offline to keep it on this device.');
      throw error;
    } finally { clearTimeout(timeout); }
  }
  function resetForm() {
    form.reset();
    fields.forEach(name => { const control = form.elements.namedItem(name); control.setCustomValidity(''); control.removeAttribute('aria-invalid'); });
    checks.forEach(name => form.elements.namedItem(name).removeAttribute('aria-invalid'));
    lastPayload = null; lastSnapshot = ''; lastFile = null; uncertain = false; dirty = false;
    clearPreview(); setFileError(''); text('paymentFilename', 'No image selected'); updateFee(); goToStep(1, false);
  }
  function receiptEmail(metadata, captainEmail) {
    const recipient = String(captainEmail || '').trim();
    const states = new Set(['sent', 'queued', 'unknown', 'cancelled', 'not_queued', 'not_configured']);
    const verified = metadata && typeof metadata === 'object' && states.has(metadata.status) && typeof metadata.to === 'string' && metadata.to.trim().toLowerCase() === recipient.toLowerCase();
    const status = verified ? metadata.status : 'unavailable';
    const labels = {sent: 'Sent', queued: 'Queued for sending', unknown: 'Send result needs review', cancelled: 'Email cancelled', not_queued: 'Not queued', not_configured: 'Email setup incomplete', unavailable: 'Email status unavailable'};
    const notes = {
      sent: `A registration receipt was sent to ${recipient}. Check your inbox and junk folder. Inbox delivery is not verified.`,
      queued: `Your registration is saved. The receipt email to ${recipient} is queued for sending; keep the reference shown here.`,
      unknown: `Your registration is saved. The send result for ${recipient} could not be verified and needs organiser review. Keep this reference; do not submit another registration just to request an email.`,
      cancelled: 'Your registration is saved, but its receipt email was cancelled. Keep this reference and contact the organiser if you need a copy.',
      not_queued: 'Your registration is saved, but no receipt email has been queued. Keep this reference and contact the organiser if you need a copy.',
      not_configured: 'Your registration is saved. The organiser still needs to complete email setup; keep this reference as your receipt.',
      unavailable: 'Your registration is saved. Email status could not be verified for the captain’s address; keep this reference as your receipt.'
    };
    return {status, to: recipient, label: labels[status], note: notes[status], sentAt: verified && typeof metadata.sentAt === 'string' && !Number.isNaN(Date.parse(metadata.sentAt)) ? metadata.sentAt : ''};
  }
  function showReceipt(payload, result) {
    receipt = {team: payload.teamName, reference: result.registrationId, status: result.status, receivedAt: result.receivedAt, email: receiptEmail(result.email?.receipt, payload.captainEmail)};
    text('receiptReference', receipt.reference); text('receiptTeam', receipt.team); text('receiptStatus', receipt.status);
    text('receiptReceivedAt', `${displayTime(receipt.receivedAt)} NZ time`);
    text('receiptEmailAddress', receipt.email.to); text('receiptEmailStatus', receipt.email.label); text('receiptEmailNote', receipt.email.note);
    if ($('receiptEmailStatus')) $('receiptEmailStatus').dataset.state = receipt.email.status;
    if ($('receipt')) {
      $('receipt').hidden = false; $('receipt').tabIndex = -1;
      form.hidden = true; if ($('registrationSteps')) $('registrationSteps').hidden = true;
      $('receipt').focus({preventScroll: true}); $('receipt').scrollIntoView({block: 'start', behavior: 'smooth'});
    } else announce(`Registration received. Reference: ${receipt.reference}\nStatus: ${receipt.status}. Your payment and place are subject to organiser review.\n${receipt.email.note}`, 'success', true);
  }
  $('newRegistration')?.addEventListener('click', () => {
    if (busy) return;
    if ($('receipt')) $('receipt').hidden = true;
    form.hidden = false; if (guided && $('registrationSteps')) $('registrationSteps').hidden = false;
    receipt = null; announce(''); goToStep(1);
  });
  // Create a branded PNG from the server-acknowledged receipt data.
  // This is a receipt of submission, not a confirmation of a tournament place.
  const receiptFont = 'Arial, Helvetica, sans-serif';
  function drawWrapped(ctx, content, x, y, width, lineHeight, maxLines = 3) {
    const words = String(content || '—').split(/\s+/);
    const lines = [];
    let line = '';
    for (const word of words) {
      const proposed = line ? `${line} ${word}` : word;
      if (ctx.measureText(proposed).width <= width) { line = proposed; continue; }
      if (line) { lines.push(line); line = word; }
      else { // Account for unusually long unbroken text (such as a reference).
        let part = '';
        for (const char of word) {
          if (ctx.measureText(part + char).width > width && part) { lines.push(part); part = ''; }
          part += char;
        }
        line = part;
      }
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      while (ctx.measureText(lines[maxLines - 1] + '…').width > width) lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1);
      lines[maxLines - 1] += '…';
    }
    lines.forEach((part, index) => ctx.fillText(part, x, y + index * lineHeight));
    return lines.length;
  }
  function loadReceiptLogo() {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = 'assets/crest.png';
    });
  }
  async function downloadReceiptImage(details) {
    const canvas = document.createElement('canvas');
    canvas.width = 1080; canvas.height = 1420;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Your browser cannot generate an image receipt. Try an updated browser.');
    const W = canvas.width, H = canvas.height;
    const gradient = ctx.createLinearGradient(0, 0, W, H);
    gradient.addColorStop(0, '#101725'); gradient.addColorStop(0.5, '#080d15'); gradient.addColorStop(1, '#171d2c');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#426eab'; ctx.fillRect(0, 0, 22, H);
    ctx.fillStyle = '#ff525e'; ctx.fillRect(W - 22, 0, 22, H);
    ctx.strokeStyle = 'rgba(117,146,191,.24)'; ctx.lineWidth = 2;
    for (let i = 0; i < 7; i++) {
      ctx.beginPath(); ctx.moveTo(-160 + i * 170, 0); ctx.lineTo(260 + i * 170, H); ctx.stroke();
    }
    ctx.fillStyle = '#131d2b'; ctx.fillRect(65, 70, W - 130, H - 140);
    ctx.strokeStyle = '#51617a'; ctx.lineWidth = 3; ctx.strokeRect(65, 70, W - 130, H - 140);
    const logo = await loadReceiptLogo();
    if (logo) {
      const ratio = Math.min(200 / logo.width, 156 / logo.height);
      const w = logo.width * ratio, h = logo.height * ratio;
      ctx.drawImage(logo, (W - w) / 2, 107 + (156 - h) / 2, w, h);
    }
    ctx.textAlign = 'center';
    ctx.font = `bold 52px ${receiptFont}`; ctx.fillStyle = '#f6f9ff';
    ctx.fillText('MBL SEASON 1', W / 2, 324);
    ctx.font = `bold 25px ${receiptFont}`; ctx.fillStyle = '#ff8288';
    ctx.fillText('OFFICIAL REGISTRATION RECEIPT', W / 2, 368);
    ctx.fillStyle = '#d83b4f'; ctx.fillRect(155, 411, W - 310, 90);
    ctx.font = `bold 32px ${receiptFont}`; ctx.fillStyle = '#ffffff';
    ctx.fillText('REGISTRATION RECEIVED', W / 2, 467);
    ctx.font = `20px ${receiptFont}`; ctx.fillStyle = '#c8d5ea';
    ctx.fillText('Awaiting organiser review · Not a confirmed team place', W / 2, 542);
    ctx.textAlign = 'left';
    const rows = [
      ['TEAM NAME', details.team],
      ['REGISTRATION REFERENCE', details.reference],
      ['RECEIVED (NZ TIME)', `${displayTime(details.receivedAt)} NZ time`],
      ['REVIEW STATUS', details.status],
      ['CAPTAIN EMAIL', details.email.to],
      ['RECEIPT EMAIL', details.email.label]
    ];
    let top = 602;
    for (const [label, content] of rows) {
      ctx.fillStyle = '#b6bfce'; ctx.font = `bold 19px ${receiptFont}`;
      ctx.fillText(label, 127, top);
      ctx.fillStyle = '#ffffff'; ctx.font = `bold 29px ${receiptFont}`;
      const count = drawWrapped(ctx, content, 127, top + 39, 827, 36, 2);
      top += count > 1 ? 116 : 95;
      ctx.fillStyle = 'rgba(165,177,196,.22)'; ctx.fillRect(127, top - 21, 826, 1);
    }
    const bottomTop = Math.max(top + 16, 1195);
    ctx.fillStyle = '#dcecff'; ctx.font = `bold 21px ${receiptFont}`;
    ctx.fillText('EVENT: 12 DECEMBER 2026 · AUCKLAND', 127, bottomTop);
    ctx.fillStyle = '#b6c8e0'; ctx.font = `20px ${receiptFont}`;
    drawWrapped(ctx, 'Payment verification and a place among the 16 teams require separate organiser approval.', 127, bottomTop + 40, 820, 28, 2);
    ctx.fillStyle = '#ff838a'; ctx.font = `bold 20px ${receiptFont}`;
    ctx.fillText('mbl@bagsiclaw.co.nz', 127, H - 123);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Unable to create receipt image. Please try again.');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url;
    link.download = `MBL-receipt-${String(details.reference).replace(/[^a-zA-Z0-9_-]/g, '-')}.png`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  $('downloadReceipt')?.addEventListener('click', async () => {
    if (!receipt) return;
    const button = $('downloadReceipt');
    button.disabled = true;
    try { await downloadReceiptImage(receipt); }
    catch (error) { alert(error.message || 'Could not download your receipt image.'); }
    finally { button.disabled = false; }
  });
  function openDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('Offline storage is not available in this browser.')); return; }
      let request;
      try { request = indexedDB.open('mbl-offline-v1', 1); } catch { reject(new Error('This browser is blocking offline storage.')); return; }
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('pending')) request.result.createObjectStore('pending', {keyPath: 'registrationId'}); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('Offline storage could not be opened. Keep this page open and try another trusted browser.'));
      request.onblocked = () => reject(new Error('Close other MBL tabs and try saving offline again.'));
    });
  }
  async function dbOp(mode, operation) {
    const db = await openDB();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('pending', mode);
        const request = operation(tx.objectStore('pending'));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(new Error('The device could not save this entry. Your form has been kept; free some browser storage or submit when connected.'));
      });
    } finally { db.close(); }
  }
  const all = () => dbOp('readonly', store => store.getAll());
  const put = payload => dbOp('readwrite', store => store.put(payload));
  const remove = id => dbOp('readwrite', store => store.delete(id));
  async function refreshQueue() {
    const entries = await all();
    offlineReady = true;
    if ($('queuePanel')) $('queuePanel').hidden = !entries.length;
    if ($('queueList')) $('queueList').replaceChildren();
    text('queueSummary', `${entries.length} ${entries.length === 1 ? 'entry needs' : 'entries need'} a server receipt. Keep this browser data until sync succeeds.`);
    entries.forEach(payload => {
      const row = el('div', undefined, 'queue-row');
      const detail = el('div'); detail.append(el('strong', String(payload.teamName || 'Saved team')), el('small', String(payload.registrationId || 'Reference unavailable')));
      const button = el('button', 'Delete local copy', 'btn secondary'); button.type = 'button';
      button.addEventListener('click', async () => {
        if (busy || !confirm(`Delete the saved copy for ${payload.teamName}? An entry without a server receipt may be lost permanently.`)) return;
        try { await remove(payload.registrationId); await refreshQueue(); text('queueStatus', 'Local copy deleted.'); } catch (error) { text('queueStatus', error.message); }
      });
      row.append(detail, button); $('queueList')?.append(row);
    });
    return entries;
  }
  function connectivity() {
    text('offlineStatus', navigator.onLine ? 'Online submissions require a receipt from the registration service.' : 'You appear to be offline. Save your completed entry on this device, then sync when connected.');
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    if (guided && currentStep < 4) { navigate(currentStep + 1); return; }
    if (!validate()) return;
    let captured;
    try { captured = capture(); } catch (error) { announce(error.message, 'error', true); return; }
    setBusy(true); announce('Sending your registration and payment proof. Please keep this page open.');
    try {
      const payload = await collect(captured);
      uncertain = true;
      const result = await send(payload);
      let cleanup = '';
      try { await remove(payload.registrationId); await refreshQueue(); } catch { cleanup = 'Your entry was received. A local copy could not be cleared; syncing it again safely reuses the same reference.'; }
      resetForm(); announce(cleanup, cleanup ? 'success' : ''); showReceipt(payload, result);
    } catch (error) {
      if (error.definite) uncertain = false;
      announce(error.message, 'error', true);
    } finally { setBusy(false); }
  });
  $('saveOffline')?.addEventListener('click', async () => {
    if (busy || !validate()) return;
    if (!confirm('Save your team contact details and payment screenshot in this browser? Use a trusted device. This is not submitted until you sync and receive a receipt.')) return;
    let captured;
    try { captured = capture(); } catch (error) { announce(error.message, 'error', true); return; }
    setBusy(true); announce('Saving on this device…');
    try {
      const payload = await collect(captured);
      await put(payload);
      resetForm();
      try { await refreshQueue(); } catch { if ($('queuePanel')) $('queuePanel').hidden = false; }
      announce(`Saved on this device. Reference: ${payload.registrationId}\nA server receipt is still needed. No email is sent from an offline-only entry. Select Sync saved registrations when connected.`, 'success', true);
      $('queuePanel')?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
    } catch (error) { announce(error.message || 'Offline save failed. Keep this page open.', 'error', true); }
    finally { setBusy(false); }
  });
  $('syncBtn')?.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true); text('queueStatus', 'Syncing saved entries. Please keep this page open.');
    const received = [], pending = [], retained = [], emailUpdates = [];
    try {
      const entries = await all();
      for (const payload of entries) {
        try {
          const result = await send(payload);
          received.push(`${payload.teamName} (${result.registrationId})`);
          const email = receiptEmail(result.email?.receipt, payload.captainEmail);
          emailUpdates.push(`${payload.teamName}: ${email.label.toLowerCase()} for ${email.to}.`);
          try { await remove(payload.registrationId); } catch { retained.push(payload.teamName); }
        } catch (error) { pending.push(`${payload.teamName}: ${error.message}`); }
      }
      await refreshQueue();
      const parts = [received.length ? `${received.length} ${received.length === 1 ? 'registration received' : 'registrations received'}: ${received.join('; ')}.` : 'No new receipts received.'];
      if (emailUpdates.length) parts.push(`Receipt email status: ${emailUpdates.join(' ')}`);
      if (pending.length) parts.push(`Still saved locally: ${pending.join(' | ')}`);
      if (retained.length) parts.push(`Received, but local copies could not be removed: ${retained.join(', ')}. A retry safely reuses their references.`);
      const message = parts.join('\n');
      text('queueStatus', message); announce(message, pending.length ? 'error' : 'success', true);
    } catch (error) { text('queueStatus', error.message); announce(error.message, 'error', true); }
    finally { setBusy(false); }
  });
  window.addEventListener('online', () => { connectivity(); if ($('queuePanel') && !$('queuePanel').hidden) text('queueStatus', 'Connection restored. Select Sync saved registrations to request receipts.'); });
  window.addEventListener('offline', connectivity);
  window.addEventListener('beforeunload', event => { if (busy || dirty) { event.preventDefault(); event.returnValue = ''; } });
  updateFee(); connectivity();
  refreshQueue().catch(() => {
    offlineReady = false;
    if ($('saveOffline')) $('saveOffline').disabled = true;
    text('offlineStatus', 'This browser cannot access offline storage. Keep the form open and submit when connected, or use a trusted browser that permits local storage.');
  });
})();
