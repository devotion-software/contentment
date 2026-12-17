// Signing in: shown when nobody is signed in.
import { guard, input, notice, toast } from './base.js';
import { passkey } from './passkeys.js';
import { brand, gate, me, methods, pwHint, pwMin, siteName } from './session.js';
import { api } from '../shared/api.js';
import { BASE } from '../shared/env.js';
import { button, el, field } from '../shared/ui.js';

/** The screens before signing in: the site's own login, a password reset link, or the sign-in form. */
export async function signIn() {
  if (!me.user && me.external) {
    gate(
      'Sign in required',
      'Sign in to the website with an account that can edit content.',
      me.loginUrl
        ? el('div', { className: 'card' }, el('a', { className: 'button primary', href: me.loginUrl, textContent: 'Go to sign in' }))
        : null,
    );
    return;
  }
  const resetToken = /^#reset=([\w-]+)$/.exec(location.hash)?.[1];
  if (!me.user && resetToken) {
    const next = input({ type: 'password', autocomplete: 'new-password', required: true, minLength: pwMin });
    const form = el(
      'form',
      { className: 'card' },
      field(`New password (${pwHint})`, next),
      el('button', { className: 'primary', textContent: 'Set password' }),
      notice,
    );
    form.onsubmit = guard(async () => {
      await api('/password/reset', { method: 'POST', body: { token: resetToken, password: next.value } });
      location.hash = '';
      location.reload();
    });
    gate('Choose a new password', `For ${siteName}`, form);
    next.focus();
    return;
  }
  if (!me.user) {
    const usePasskeys = methods.has('passkey') && passkey.supported;
    const usePassword = methods.has('password');
    const useCode = methods.has('email');
    // "webauthn" lets the browser offer saved passkeys right in the email box.
    const email = input({ type: 'email', autocomplete: usePasskeys ? 'username webauthn' : 'username', required: true });
    const password = input({ type: 'password', autocomplete: 'current-password', required: true });
    // Passkeys: the browser checks the person (fingerprint, face or device PIN), so no email or password is typed.
    let quiet = null;
    const passkeySignIn = async (extra = {}) => {
      const options = await api('/login/passkey/options', { method: 'POST', body: {} });
      const response = await passkey.get(options, extra);
      if (!response) return;
      await api('/login/passkey', { method: 'POST', body: { response }, busy: 'Signing in' });
      location.reload();
    };
    const passkeyButton = usePasskeys
      ? button(
          'Sign in with a passkey',
          guard(async () => {
            quiet?.abort();
            try {
              await passkeySignIn();
            } catch (e) {
              // Closing the browser's own window is not an error worth showing.
              if (e.name === 'NotAllowedError' || e.name === 'AbortError') return;
              throw e;
            }
          }),
        )
      : null;
    const sendCode = async () => {
      if (!email.checkValidity()) {
        email.focus();
        throw new Error('Type your email address first');
      }
      await api('/login/code', { method: 'POST', body: { email: email.value }, busy: 'Sending' });
      codeStep(email.value);
    };
    const form = el(
      'form',
      { className: 'card' },
      ...(me.sso
        ? [
            el('a', { className: 'button', href: `${BASE}/api/sso/start`, textContent: `Sign in with ${me.sso.label}` }),
            el('div', { className: 'or', textContent: 'or' }),
          ]
        : []),
      ...(passkeyButton ? [passkeyButton, el('div', { className: 'or', textContent: 'or' })] : []),
      field('Email', email),
      usePassword ? field('Password', password) : null,
      el('button', { className: 'primary', textContent: usePassword ? 'Sign in' : 'Email me a sign-in code' }),
      usePassword && useCode ? button('Email me a code instead', guard(sendCode)) : null,
      notice,
    );
    const codeStep = (address) => {
      const code = input({ autocomplete: 'one-time-code', inputMode: 'numeric', required: true, maxLength: 12, pattern: '[0-9 ]*' });
      const step = el(
        'form',
        { className: 'card' },
        field('Code', code),
        el('button', { className: 'primary', textContent: 'Continue' }),
        notice,
      );
      step.onsubmit = guard(async () => {
        const r = await api('/login/code/check', { method: 'POST', body: { email: address, code: code.value }, busy: 'Checking' });
        if (!r.needs2fa) return location.reload();
        twoStep(r.ticket);
      });
      const again = el(
        'div',
        { className: 'below' },
        button(
          'Send a new code',
          guard(async () => {
            await api('/login/code', { method: 'POST', body: { email: address } });
            toast('A new code is on its way.');
          }),
        ),
        button('Use another address', () => location.reload()),
      );
      gate('Check your email', `If ${address} has an account, we sent it a 6-digit code. It works for 10 minutes.`, step, again);
      code.focus();
    };
    const twoStep = (ticket) => {
      const code = input({ autocomplete: 'one-time-code', inputMode: 'numeric', required: true, maxLength: 40 });
      const second = el(
        'form',
        { className: 'card' },
        field('Code', code),
        el('button', { className: 'primary', textContent: 'Continue' }),
        notice,
      );
      second.onsubmit = guard(async () => {
        await api('/login/2fa', { method: 'POST', body: { ticket, code: code.value } });
        location.reload();
      });
      gate('Two-step check', 'Enter the 6-digit code from your authenticator app, or a recovery code.', second);
      code.focus();
    };
    form.onsubmit = guard(async () => {
      if (!usePassword) return sendCode();
      const r = await api('/login', { method: 'POST', body: { email: email.value, password: password.value } });
      if (!r.needs2fa) return location.reload();
      twoStep(r.ticket);
    });
    // Single sign-on passed, but this account also uses two-step sign-in.
    const ssoTicket = /^#sso-2fa=([\w.-]+)$/.exec(location.hash)?.[1];
    if (ssoTicket) {
      window.history.replaceState(null, '', location.pathname + location.search);
      twoStep(ssoTicket);
      return;
    }
    const below = el('div', { className: 'below' });
    if (me.canReset) {
      below.append(
        button(
          'Forgot password?',
          guard(async () => {
            if (!email.value) {
              email.focus();
              throw new Error('Type your email above first');
            }
            await api('/password/forgot', { method: 'POST', body: { email: email.value } });
            toast('If that address has an account, an email is on its way.');
          }),
        ),
      );
    }
    const problem = /^#sso-error=([\w-]+)$/.exec(location.hash)?.[1];
    if (problem)
      notice.textContent =
        {
          state: 'That sign-in link was not valid or had already been used. Try again.',
          expired: 'That sign-in took too long. Try again.',
          denied: 'Sign-in was cancelled.',
          failed: 'The sign-in provider could not confirm who you are.',
          mismatch: 'This account is linked to a different sign-in with that provider.',
          unverified: 'Your email address is not verified with the provider.',
          email: 'The provider did not share an email address.',
          'no-account': 'There is no account for you here. Ask an admin to add you.',
          disabled: 'Your account is switched off.',
          admin: 'Admins sign in here with their email and password, not single sign-on.',
        }[problem] ?? 'Sign-in failed.';
    gate(`Sign in to ${siteName}`, brand.message || 'Edit your site’s content.', form, below);
    email.focus();
    // Offer saved passkeys in the email box's suggestions, where the browser can.
    if (usePasskeys && (await PublicKeyCredential.isConditionalMediationAvailable?.())) {
      quiet = new AbortController();
      passkeySignIn({ mediation: 'conditional', signal: quiet.signal }).catch((e) => {
        if (e.name !== 'AbortError' && e.name !== 'NotAllowedError') notice.textContent = e.message;
      });
    }
    return;
  }
}
