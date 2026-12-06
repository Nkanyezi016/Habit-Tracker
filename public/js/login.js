// Sign-in and account creation. Buddies are not chosen here: each one comes with a habit category.
(function () {
  'use strict';

  const HH = window.HH;
  const MIN_PASSWORD = 8;

  const el = {
    accountStep: document.getElementById('account-step'),
    tabs: document.querySelectorAll('[role="tab"][data-mode]'),
    form: document.getElementById('auth-form'),
    submit: document.getElementById('auth-submit'),
    message: document.getElementById('auth-message'),
    summary: document.getElementById('form-summary'),
    headingLead: document.querySelector('[data-heading-lead]'),
    headingWord: document.querySelector('[data-heading-word]'),
    modeCopy: document.querySelector('[data-mode-copy]'),
    registerOnly: document.querySelectorAll('[data-register-only]'),
    fields: {
      name: document.getElementById('field-name'),
      email: document.getElementById('field-email'),
      password: document.getElementById('field-password')
    },
    errors: {
      name: document.getElementById('error-name'),
      email: document.getElementById('error-email'),
      password: document.getElementById('error-password')
    },
    passwordToggle: document.getElementById('password-toggle'),
    pickGrid: document.getElementById('pick-grid'),
    pickNames: document.getElementById('pick-names'),
  };

  let mode = 'login';

  function goToTracker() {
    window.location.replace('index.html');
  }

  // ---------- Errors ----------

  // Shows one field's error (or clears it) and links it to its input for screen readers.
  function setFieldError(name, message) {
    const field = el.fields[name];
    const error = el.errors[name];
    error.textContent = message || '';
    field.setAttribute('aria-invalid', message ? 'true' : 'false');
  }

  function clearErrors() {
    ['name', 'email', 'password'].forEach((name) => setFieldError(name, ''));
    el.summary.textContent = '';
    el.message.textContent = '';
    el.message.classList.remove('is-ok');
  }

  function showSummary(message) {
    el.summary.textContent = message;
    el.message.textContent = '';
  }

  function validate(values) {
    const errors = {};
    if (mode === 'register' && !values.name) errors.name = 'Tell us your name.';
    if (!values.email) {
      errors.email = 'Add your email address.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
      errors.email = 'That email does not look quite right.';
    }
    if (!values.password) {
      errors.password = 'Add your password.';
    } else if (mode === 'register' && values.password.length < MIN_PASSWORD) {
      errors.password = `Use at least ${MIN_PASSWORD} characters for your password.`;
    }
    return errors;
  }

  // Server messages mention the field they are about, so they can sit next to it.
  function routeServerError(message) {
    const text = String(message || '');
    // A message about both fields (such as a wrong email or password pair) belongs in the summary.
    if (/email/i.test(text) && /password/i.test(text)) showSummary(text);
    else if (/email/i.test(text)) setFieldError('email', text);
    else if (/password/i.test(text)) setFieldError('password', text);
    else if (/name/i.test(text)) setFieldError('name', text);
    else showSummary(text || 'Something went wrong. Please try again.');
  }

  // ---------- Account step ----------

  function setMode(next) {
    mode = next;
    el.tabs.forEach((tab) => {
      const on = tab.dataset.mode === mode;
      tab.setAttribute('aria-selected', String(on));
      tab.classList.toggle('is-on', on);
      tab.tabIndex = on ? 0 : -1;
    });
    el.registerOnly.forEach((node) => { node.hidden = mode !== 'register'; });

    const registering = mode === 'register';
    el.submit.textContent = registering ? 'Create my account' : 'Sign in';
    el.headingLead.textContent = registering ? 'Welcome to' : 'Welcome';
    el.headingWord.textContent = registering ? 'Flourish' : 'back';
    el.modeCopy.textContent = registering
      ? 'Create an account, then choose the buddies who will cheer you on.'
      : "Sign in to see your buddies and today's habits.";
    el.fields.password.autocomplete = registering ? 'new-password' : 'current-password';
    el.fields.password.setAttribute('aria-describedby', registering ? 'hint-password error-password' : 'error-password');
    clearErrors();
  }

  el.tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      setMode(tab.dataset.mode);
      const url = new URL(window.location.href);
      url.searchParams.set('mode', mode);
      window.history.replaceState(null, '', url);
    });
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const next = tab.dataset.mode === 'login' ? 'register' : 'login';
      setMode(next);
      document.getElementById(`tab-${next}`).focus();
    });
  });

  el.passwordToggle.addEventListener('click', () => {
    const showing = el.fields.password.type === 'text';
    el.fields.password.type = showing ? 'password' : 'text';
    el.passwordToggle.textContent = showing ? 'Show' : 'Hide';
    el.passwordToggle.setAttribute('aria-pressed', String(!showing));
    el.passwordToggle.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    el.fields.password.focus();
  });

  el.form.addEventListener('submit', (event) => {
    event.preventDefault();
    clearErrors();

    const values = {
      name: String(el.fields.name.value || '').trim(),
      email: String(el.fields.email.value || '').trim(),
      password: String(el.fields.password.value || '')
    };
    const errors = validate(values);
    const firstProblem = Object.keys(errors)[0];
    if (firstProblem) {
      Object.entries(errors).forEach(([name, message]) => setFieldError(name, message));
      showSummary('Please fix the highlighted fields.');
      el.fields[firstProblem].focus();
      return;
    }

    HH.busy(el.submit, async () => {
      el.submit.textContent = mode === 'register' ? 'Creating your account…' : 'Signing you in…';
      try {
        const result = mode === 'register'
          ? await HH.api('POST', '/api/auth/register', { name: values.name, email: values.email, password: values.password })
          : await HH.api('POST', '/api/auth/login', { email: values.email, password: values.password });

        goToTracker();
      } catch (error) {
        routeServerError(error.message);
      } finally {
        el.submit.textContent = mode === 'register' ? 'Create my account' : 'Sign in';
      }
    });
  });

  // ---------- Start ----------

  async function init() {
    const requested = new URLSearchParams(window.location.search).get('mode');
    setMode(requested === 'register' ? 'register' : 'login');
    el.accountStep.hidden = false;

    try {
      const session = await HH.session();
      if (session.user) goToTracker();
    } catch (error) {
      showSummary('Could not reach the server. Check your connection and try again.');
    }
  }

  init();
})();
