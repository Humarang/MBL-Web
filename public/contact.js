(() => {
  'use strict';
  const form = document.getElementById('contactForm');
  if (!form) return;
  const status = document.getElementById('contactStatus');
  const submit = document.getElementById('contactSubmit');
  let busy = false, contactId = null, lastSnapshot = '', uncertain = false;
  function uuid() {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  form.addEventListener('input', event => {
    if (event.target.matches('input, textarea')) { event.target.setCustomValidity(''); event.target.removeAttribute('aria-invalid'); }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const data = {};
    for (const name of ['name', 'email', 'subject', 'message']) {
      const control = form.elements.namedItem(name);
      data[name] = control.value.trim();
      control.setCustomValidity(data[name] ? '' : 'Please complete this field.');
    }
    if (!form.reportValidity()) return;
    data.website = (form.elements.namedItem('website')?.value || '').trim();
    if (data.website) return;
    const snapshot = JSON.stringify(data);
    try {
      if (!contactId || (!uncertain && snapshot !== lastSnapshot)) contactId = uuid();
    } catch {
      status.className = 'contact-status error'; status.textContent = 'A secure reference could not be created. Please use the official HTTPS site or email mbl@bagsiclaw.co.nz.'; return;
    }
    data.contactId = contactId; lastSnapshot = snapshot;
    const controls = [...form.querySelectorAll('input, textarea, button')].map(control => [control, control.disabled]);
    controls.forEach(([control]) => { control.disabled = true; });
    busy = true; form.setAttribute('aria-busy', 'true');
    submit.textContent = 'Sending…'; status.className = 'contact-status'; status.textContent = 'Sending your enquiry…';
    const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 90000);
    try {
      uncertain = true;
      const response = await fetch('/api/contact', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data), signal: controller.signal});
      let result;
      try { result = await response.json(); } catch { throw new Error('The service did not return a receipt. Please retry the same message.'); }
      if (!response.ok) {
        if ([400, 413, 415].includes(response.status)) uncertain = false;
        throw new Error(result.error || 'Your message has not been confirmed. Please retry.');
      }
      if (result.id !== contactId || result.saved !== true) throw new Error('The service did not confirm your message. Please retry the same message.');
      status.className = 'contact-status success';
      status.textContent = `Enquiry received. Reference: ${contactId}. The organising team can review it in their inbox. For urgent questions, email mbl@bagsiclaw.co.nz.`;
      form.reset(); contactId = null; lastSnapshot = ''; uncertain = false;
    } catch (error) {
      status.className = 'contact-status error';
      const message = error.name === 'AbortError' ? 'The request timed out before a receipt arrived. Your message is still in the form; retry it with the same reference.' : error instanceof TypeError ? 'Cannot reach the enquiry service. Your message is still in the form.' : error.message;
      status.textContent = `${message} You can also email mbl@bagsiclaw.co.nz.`;
    } finally {
      clearTimeout(timeout); busy = false; form.setAttribute('aria-busy', 'false');
      controls.forEach(([control, wasDisabled]) => { control.disabled = wasDisabled; });
      submit.textContent = 'Send enquiry';
    }
  });
})();
