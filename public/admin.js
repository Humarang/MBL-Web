(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const statuses = ['Pending review', 'Confirmed', 'Waitlisted', 'Declined'];
  let registrations = [], loading = false, haveSnapshot = false;
  const text = (id, value) => { if ($(id)) $(id).textContent = value; };
  const node = (tag, content, className) => { const element = document.createElement(tag); if (content !== undefined) element.textContent = content; if (className) element.className = className; return element; };
  const date = value => { const instant = new Date(value); return Number.isNaN(instant.getTime()) ? 'Date unavailable' : new Intl.DateTimeFormat('en-NZ', {timeZone: 'Pacific/Auckland', dateStyle: 'medium', timeStyle: 'short'}).format(instant); };
  function notice(message, error = false) { text('adminStatus', message); if ($('adminStatus')) $('adminStatus').className = error ? 'error' : ''; }
  async function api(path, options = {}) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 90000);
    try {
      const response = await fetch(path, {cache: 'no-store', credentials: 'same-origin', ...options, signal: controller.signal});
      let data; try { data = await response.json(); } catch { throw new Error('The service returned an unreadable response. Please refresh.'); }
      if (!response.ok) throw new Error(data.error || 'The request could not be completed.');
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('The database took too long to respond. Please refresh before making another change.');
      if (error instanceof TypeError) throw new Error('Cannot reach the registration service. Check your connection.');
      throw error;
    } finally { clearTimeout(timer); }
  }
  function showEmailAutomation(metadata) {
    const valid = metadata && typeof metadata === 'object' && ['configured', 'retriesInstalled', 'canSend'].every(key => typeof metadata[key] === 'boolean');
    const quota = valid && Number.isInteger(metadata.remainingDailyQuota) && metadata.remainingDailyQuota >= 0 ? metadata.remainingDailyQuota : null;
    let label = 'Email automation not verified';
    let explanation = 'Database access and email sending are checked separately. Verify the email setup before expecting automatic messages.';
    let ready = false;
    if (valid) {
      if (!metadata.configured) {
        label = 'Email setup needed';
        explanation = 'The script owner needs to complete the email queue setup and authorization.';
      } else if (!metadata.retriesInstalled) {
        label = 'Automatic email retries need setup';
        explanation = 'A scheduled retry trigger has not been verified. The script owner should complete email setup.';
      } else if (quota === 0) {
        label = 'Daily email allowance used';
        explanation = 'Messages remain queued until Google provides sending allowance again.';
      } else if (!metadata.canSend || quota === null) {
        label = 'Email sending not verified';
        explanation = 'Email authorization or the current sending allowance could not be verified. The database can still accept registrations.';
      } else {
        label = 'Email automation ready';
        explanation = 'Email authorization, sending allowance and scheduled retries were verified at this check. Individual send results appear on each team.';
        ready = true;
      }
    }
    text('emailAutomationStatus', label);
    text('emailAutomationMessage', `${explanation}${quota !== null ? ` Remaining daily recipient allowance: ${quota}.` : ''}`);
    if ($('emailAutomationStatus')) $('emailAutomationStatus').dataset.state = ready ? 'connected' : 'unavailable';
  }
  async function connection() {
    const button = $('checkConnection') || $('testConnection');
    const link = $('openDatabase') || $('sheetLink');
    if (button) button.disabled = true;
    text('connectionStatus', 'Checking connection'); text('connectionMessage', 'Verifying access to the Google Sheets database…');
    text('emailAutomationStatus', 'Checking email automation'); text('emailAutomationMessage', 'Verifying email setup and current sending allowance…');
    if ($('emailAutomationStatus')) $('emailAutomationStatus').dataset.state = 'unavailable';
    if (link) { link.hidden = true; link.removeAttribute('href'); }
    try {
      const result = await api('/api/admin/connection');
      if (typeof result.configured !== 'boolean' || typeof result.connected !== 'boolean') throw new Error('Connection status could not be verified.');
      text('connectionStatus', result.connected ? 'Google Sheets connected' : result.configured ? 'Connection unavailable' : 'Google Sheets needs setup');
      text('connectionMessage', result.message || (result.connected ? 'Database access verified.' : 'Complete the account setup before accepting registrations.'));
      if ($('connectionStatus')) $('connectionStatus').dataset.state = result.connected ? 'connected' : 'unavailable';
      showEmailAutomation(result.connected ? result.emailAutomation : null);
      if (result.connected && link && typeof result.sheetUrl === 'string' && /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]+(?:\/edit)?$/.test(result.sheetUrl)) {
        link.href = result.sheetUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.hidden = false;
      }
      return result;
    } catch (error) {
      text('connectionStatus', 'Connection not verified'); text('connectionMessage', error.message);
      showEmailAutomation(null);
      if ($('connectionStatus')) $('connectionStatus').dataset.state = 'unavailable';
      return {configured: false, connected: false, message: error.message};
    } finally { if (button) button.disabled = false; }
  }
  function emailDetails(metadata, expectedEmail) {
    const known = new Set(['sent', 'queued', 'unknown', 'cancelled', 'not_queued', 'not_configured']);
    const recipient = String(expectedEmail || '').trim();
    const verified = metadata && typeof metadata === 'object' && known.has(metadata.status) && typeof metadata.to === 'string' && metadata.to.trim().toLowerCase() === recipient.toLowerCase();
    const status = verified ? metadata.status : 'unavailable';
    const labels = {sent: 'Sent', queued: 'Queued for sending', unknown: 'Send result needs review', cancelled: 'Cancelled', not_queued: 'Not queued', not_configured: 'Email setup incomplete', unavailable: 'Email status unavailable'};
    const explanations = {
      sent: 'Google accepted the send. Inbox delivery is not verified.',
      queued: 'Waiting for the email queue to run. Check the owner’s trigger setup if this does not progress.',
      unknown: 'A send may have occurred. Review this result and check with the captain before sending a duplicate.',
      cancelled: 'This queued email was cancelled. Review the current team status before any follow-up.',
      not_queued: 'No email has been queued for this notification.',
      not_configured: 'The script owner needs to complete email authorization and setup.',
      unavailable: 'This response contains no verified email state for the captain. Do not assume an email was sent.'
    };
    return {status, label: labels[status], to: recipient, explanation: explanations[status],
      sentAt: verified && typeof metadata.sentAt === 'string' && !Number.isNaN(Date.parse(metadata.sentAt)) ? metadata.sentAt : '',
      attempts: verified && Number.isInteger(metadata.attempts) && metadata.attempts >= 0 ? metadata.attempts : null,
      lastError: verified && typeof metadata.lastError === 'string' ? metadata.lastError : ''};
  }
  function renderEmailSection(record) {
    const section = node('section', undefined, 'email-review');
    section.append(node('h3', 'Captain emails'));
    const list = node('dl', undefined, 'details-grid');
    for (const [kind, title] of [['receipt', 'Registration received'], ['confirmation', 'Team approved']]) {
      const state = emailDetails(record.email?.[kind], record.captainEmail);
      const row = node('div'), description = node('dd');
      const label = node('strong', state.label); label.dataset.emailState = state.status;
      description.append(label, node('p', `To: ${state.to}`, 'email-metadata'), node('p', state.explanation, 'email-metadata'));
      if (state.sentAt) description.append(node('p', `Send recorded: ${date(state.sentAt)} NZ`, 'email-metadata'));
      if (state.attempts !== null) description.append(node('p', `Attempts: ${state.attempts}`, 'email-metadata'));
      if (state.lastError) description.append(node('p', `Review note: ${state.lastError}`, 'email-metadata'));
      if (kind === 'confirmation' && state.status === 'not_queued' && record.status !== 'Confirmed') description.append(node('p', 'This email is requested when the organiser confirms the team.', 'email-metadata'));
      row.append(node('dt', title), description); list.append(row);
    }
    section.append(list);
    return section;
  }
  function emailSummary() {
    let queued = 0, review = 0;
    for (const record of registrations) {
      for (const kind of ['receipt', 'confirmation']) {
        const state = emailDetails(record.email?.[kind], record.captainEmail);
        if (kind === 'confirmation' && record.status !== 'Confirmed' && ['not_queued', 'unavailable'].includes(state.status)) continue;
        if (state.status === 'queued') queued++;
        if (['unknown', 'not_configured', 'unavailable', 'not_queued'].includes(state.status)) review++;
      }
    }
    text('emailSummary', `${queued} email${queued === 1 ? '' : 's'} queued · ${review} notification${review === 1 ? ' needs' : 's need'} organiser review. A recorded send does not verify inbox delivery.`);
  }
  function renderTeams() {
    const target = $('teamList'); if (!target) return;
    const query = ($('search')?.value || '').trim().toLocaleLowerCase('en-NZ');
    const filter = $('filter')?.value || '';
    const openReferences = new Set([...target.querySelectorAll('details[open]')].map(detail => detail.dataset.reference));
    const filtered = registrations.filter(record => (!filter || record.status === filter) && (!query || [record.teamName, record.captainName, record.captainEmail, record.registrationId, record.contactNumber, ...[1, 2, 3, 4, 5].map(i => record[`player${i}`])].some(value => String(value || '').toLocaleLowerCase('en-NZ').includes(query))));
    target.replaceChildren(); text('resultCount', `${filtered.length} ${filtered.length === 1 ? 'team' : 'teams'}`);
    if (!filtered.length) {
      const empty = node('div', undefined, 'empty-state');
      empty.append(node('h3', registrations.length ? 'No teams match your search' : 'Your first registration will appear here'), node('p', registrations.length ? 'Try another team name, captain, player or reference.' : 'Submitted entries appear after Google Sheets confirms they were saved.'));
      target.append(empty); return;
    }
    for (const record of filtered) {
      const detail = node('details', undefined, 'team-item'); detail.dataset.reference = record.registrationId; detail.open = openReferences.has(record.registrationId);
      const summary = node('summary'), title = node('span'), captain = node('span', undefined, 'captain');
      title.append(node('strong', record.teamName), node('small', `${date(record.receivedAt)} NZ`));
      captain.append(node('span', record.captainName), node('small', record.captainEmail));
      summary.append(title, captain, node('span', record.status, `team-status ${String(record.status).toLowerCase().replaceAll(' ', '-')}`));
      const body = node('div', undefined, 'team-body'), data = node('dl', undefined, 'details-grid');
      const pairs = [['Reference', record.registrationId], ['Contact number', record.contactNumber], ['Captain MLBB ID', record.captainMlbbId], ['Player 1 / captain', record.player1], ['Player 2', record.player2], ['Player 3', record.player3], ['Player 4', record.player4], ['Player 5', record.player5], ['Substitute 1', record.sub1], ['Substitute 2', record.sub2], ['Coach', record.coachName], ['Estimated fee', `NZ$${(5 + Number(!!record.sub1) + Number(!!record.sub2)) * 30}`], ['Declarations', ['paymentConfirmed', 'ageConfirmed', 'rulesAccepted', 'privacyAccepted'].every(key => record[key] === true) ? 'Payment, eligibility, rules and privacy accepted' : 'Review declarations in Google Sheets'], ['Payment image', record.proofName], ['Last updated', `${date(record.updatedAt)} NZ`]];
      pairs.forEach(([label, value]) => { const pair = node('div'); pair.append(node('dt', label), node('dd', value || '—')); data.append(pair); });
      const controls = node('div', undefined, 'review-tools');
      const proof = node('a', 'Download payment proof', 'btn secondary'); proof.href = `/api/admin/registrations/${encodeURIComponent(record.registrationId)}/proof`;
      const label = node('label', 'Review status'), select = node('select'); select.setAttribute('aria-label', `Review status for ${record.teamName}`);
      statuses.forEach(status => { const option = node('option', status); option.value = status; option.selected = status === record.status; select.append(option); }); label.append(select);
      const save = node('button', 'Save status', 'btn primary'); save.type = 'button'; save.disabled = true;
      const statusMessage = node('p', '', 'review-feedback'); statusMessage.setAttribute('role', 'status');
      select.addEventListener('change', () => { save.disabled = select.value === record.status; });
      save.addEventListener('click', async () => {
        save.disabled = true; select.disabled = true; statusMessage.className = 'review-feedback'; statusMessage.textContent = 'Saving review status…';
        try {
          const result = await api(`/api/admin/registrations/${encodeURIComponent(record.registrationId)}/status`, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-MBL-Admin': '1'}, body: JSON.stringify({status: select.value})});
          if (result.registrationId !== record.registrationId || result.status !== select.value) throw new Error('The update was not verified. Refresh before retrying.');
          record.status = result.status;
          if (result.email && typeof result.email === 'object') record.email = result.email;
          statusMessage.className = 'review-feedback success'; statusMessage.textContent = `Saved: ${result.status}.`;
          const refreshed = await load(false);
          if (refreshed) notice(`${record.teamName}: review status saved as ${result.status}.`);
          else notice(`${record.teamName}: status saved as ${result.status}, but the remaining records could not be refreshed.`, true);
        } catch (error) { statusMessage.className = 'review-feedback error'; statusMessage.textContent = error.message; notice(error.message, true); }
        finally { select.disabled = false; save.disabled = select.value === record.status; }
      });
      const followUp = node('a', 'Email captain', 'btn secondary');
      const subject = `MBL Season 1 — registration ${record.registrationId}`;
      const draft = `Hi ${record.captainName},\n\nI’m following up on your MBL registration for ${record.teamName}.\nReference: ${record.registrationId}\nCurrent review status: ${record.status}\n\n[Add your message here.]\n\nMBL Organising Committee`;
      followUp.href = `mailto:${encodeURIComponent(String(record.captainEmail || '')).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(draft)}`;
      followUp.title = 'Open your email application to review and send a follow-up';
      controls.append(proof, label, save, followUp); body.append(data, renderEmailSection(record), controls, statusMessage); detail.append(summary, body); target.append(detail);
    }
  }
  function renderInquiries(inquiries) {
    const target = $('inquiries'); if (!target) return;
    target.replaceChildren();
    if (!inquiries.length) { target.append(node('p', 'No enquiries have been received yet.', 'empty')); return; }
    inquiries.forEach(message => {
      const article = node('article', undefined, 'inquiry');
      const sender = node('p', `${message.name} · ${date(message.received_at)} NZ · `);
      const email = node('a', message.email); email.href = `mailto:${encodeURIComponent(message.email).replace('%40', '@')}`; sender.append(email);
      article.append(node('h3', message.subject), sender, node('p', message.message)); target.append(article);
    });
  }
  async function load(check = true) {
    if (loading) return false;
    loading = true; if ($('refresh')) $('refresh').disabled = true;
    notice('Loading registration records…');
    try {
      if (check) { const state = await connection(); if (!state.connected) throw new Error(state.message || 'Connect the Google Sheets database to load registrations.'); }
      const [teams, contacts] = await Promise.all([api('/api/admin/registrations'), api('/api/admin/inquiries')]);
      if (!Array.isArray(teams.registrations) || !Array.isArray(contacts.inquiries)) throw new Error('The database returned an unexpected record format.');
      registrations = teams.registrations; haveSnapshot = true;
      text('total', registrations.length); text('pending', registrations.filter(record => record.status === 'Pending review').length);
      text('confirmed', registrations.filter(record => record.status === 'Confirmed').length); text('inquiryCount', contacts.inquiries.length);
      text('available', Math.max(0, 16 - registrations.filter(record => record.status === 'Confirmed').length));
      renderTeams(); renderInquiries(contacts.inquiries); emailSummary();
      notice(`${registrations.length} ${registrations.length === 1 ? 'registration' : 'registrations'} · Updated ${date(new Date().toISOString())} NZ`);
      return true;
    } catch (error) {
      notice(`${error.message}${haveSnapshot ? ' Displayed records are from the last successful refresh.' : ''}`, true);
      if (!haveSnapshot) {
        ['total', 'pending', 'confirmed', 'inquiryCount', 'available'].forEach(id => text(id, '—'));
        text('emailSummary', 'Email states will appear when registration records can be loaded.');
        $('teamList')?.replaceChildren(node('p', 'Registration records will appear once the database connection is verified.', 'empty'));
        $('inquiries')?.replaceChildren(node('p', 'The enquiry inbox is unavailable until the database is connected.', 'empty'));
      }
      return false;
    } finally { loading = false; if ($('refresh')) $('refresh').disabled = false; }
  }
  $('search')?.addEventListener('input', renderTeams); $('filter')?.addEventListener('change', renderTeams);
  $('refresh')?.addEventListener('click', () => load());
  ($('checkConnection') || $('testConnection'))?.addEventListener('click', async () => { if (loading) return; const state = await connection(); if (state.connected) await load(false); });
  load();
})();
