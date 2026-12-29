(function () {
  'use strict';

  // Run in the document head, before other scripts or user interaction.
  function readToken() {
    const fragment = new URLSearchParams(location.hash.slice(1));
    if (!fragment.has('token')) return null;
    history.replaceState(null, '', location.pathname);
    return fragment.get('token');
  }

  let token = readToken();
  document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('letter-form');
    const openButton = document.getElementById('open-letters');
    const invitation = document.getElementById('invitation');
    const expense = document.getElementById('expense');
    const fullName = document.getElementById('participant-name');
    const affiliation = document.getElementById('participant-affiliation');
    let inFlight;

    function show(id, focus = true) {
      for (const step of document.querySelectorAll('.letter-step')) {
        step.hidden = step.id !== id;
      }
      if (focus) document.querySelector('#' + id + ' h2').focus();
    }

    function clearLetters() {
      inFlight?.abort();
      token = null;
      for (const link of [invitation, expense]) {
        if (link.hasAttribute('href')) URL.revokeObjectURL(link.href);
        link.removeAttribute('href');
      }
      fullName.textContent = '';
      affiliation.textContent = '';
      form.reset();
    }

    async function showEntry() {
      show('checking', false);
      const controller = new AbortController();
      inFlight = controller;
      const timeout = setTimeout(() => controller.abort(), 8000);
      let ready = false;
      try {
        const response = await fetch('/api/letters/status', {
          cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal,
        });
        ready = response.ok && (await response.json()).ready === true;
      } catch {
        // The Secretariat remains available when the service cannot be reached.
      } finally {
        clearTimeout(timeout);
      }
      if (inFlight !== controller) return;
      if (!ready) return show('unavailable', false);
      if (token === null) show('request', false);
      else if (/^[A-Za-z0-9_-]+$/.test(token)) show('redeem', false);
      else show('expired', false);
    }

    function pdfBlob(value) {
      const bytes = atob(value);
      if (!bytes.startsWith('%PDF-')) throw new Error('Invalid PDF');
      return new Blob([Uint8Array.from(bytes, c => c.charCodeAt(0))], { type: 'application/pdf' });
    }

    function displayLetters(data) {
      const invitationFile = pdfBlob(data.invitation);
      const expenseFile = pdfBlob(data.expense);
      invitation.href = URL.createObjectURL(invitationFile);
      expense.href = URL.createObjectURL(expenseFile);
      fullName.textContent = data.fullName;
      affiliation.textContent = data.affiliation;
      token = null;
      show('downloads');
    }

    async function submit(action, payload, button) {
      if (button.disabled) return;
      const error = button.parentNode.querySelector('.letter-error');
      const label = button.textContent;
      error.textContent = '';
      button.disabled = true;
      button.textContent = action === 'request' ? 'Submitting…' : 'Opening…';
      const controller = new AbortController();
      inFlight = controller;
      const timeout = setTimeout(() => controller.abort(), 45000);
      try {
        const response = await fetch('/api/letters/' + action, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal,
          body: JSON.stringify(payload),
        });
        if (response.status === 429) {
          error.textContent = 'Too many attempts. Please wait a few minutes and try again.';
          return;
        }
        if (action === 'redeem' && response.status === 410) {
          token = null;
          show('expired');
          return;
        }
        if (!response.ok) throw new Error('Request failed');
        const data = await response.json();
        if (!data.ok) throw new Error('Unexpected response');
        if (action === 'request') {
          form.reset();
          show('received');
        } else {
          displayLetters(data);
        }
      } catch {
        error.textContent = 'We could not complete your request. Please try again. If the problem continues, contact secretariat@pbast10.org.';
      } finally {
        clearTimeout(timeout);
        button.textContent = label;
        button.disabled = false;
      }
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      submit('request', {
        submissionId: document.getElementById('submission-id').value.trim(),
        lastName: document.getElementById('last-name').value.trim(),
      }, form.querySelector('button'));
    });
    openButton.addEventListener('click', () => {
      if (token) submit('redeem', { token }, openButton);
    });

    document.getElementById('check-again').addEventListener('click', showEntry);
    window.addEventListener('pagehide', clearLetters);
    window.addEventListener('pageshow', event => {
      if (event.persisted) showEntry();
    });
    window.addEventListener('hashchange', () => {
      const incoming = readToken();
      if (incoming === null) return;
      clearLetters();
      token = incoming;
      showEntry();
    });
    showEntry();
  });
})();
