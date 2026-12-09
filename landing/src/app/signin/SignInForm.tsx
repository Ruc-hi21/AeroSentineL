'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Eye, EyeSlash, WarningCircle } from '@phosphor-icons/react';
import { DASHBOARD_URL } from '@/lib/site';

// Basic format validation requiring non-whitespace local/domain parts and >=2-char TLD
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Client-side sign-in form with inline validation, local session persistence, and console redirect. */
export default function SignInForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false); // toggles password visibility
  const [touched, setTouched] = useState({ email: false, password: false });
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);

  // Derive field validation messages and reveal them only after blur or submit attempt
  const emailError = !email ? 'Enter your work email.' : !EMAIL.test(email) ? 'That email address is missing something. Check the part after the @.' : '';
  const passwordError = !password ? 'Enter your password.' : password.length < 8 ? 'Passwords are at least 8 characters.' : '';
  const showEmailError = (touched.email || submitted) && emailError;
  const showPasswordError = (touched.password || submitted) && passwordError;

  // Validate inputs, store email locally for console greeting, and redirect after 900ms progress animation
  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (emailError || passwordError) return;
    setLoading(true);
    try {
      localStorage.setItem('aerosentinel.user', JSON.stringify({ email, at: Date.now() }));
    } catch {
      /* storage can be unavailable in private windows; sign in still works */
    }
    window.setTimeout(() => window.location.assign(DASHBOARD_URL), 900);
  }

  // Shared Tailwind class string for text inputs
  const field =
    'body-3 w-full rounded-lg border bg-base px-3 py-3 text-ink placeholder:text-faint transition-[border-color,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus:outline-none focus:ring-2 focus:ring-accent/40';

  return (
    <form noValidate onSubmit={onSubmit} className="mt-8 space-y-6" aria-describedby="signin-note">
      {/* Work email field */}
      <div>
        <label htmlFor="email" className="title-4 text-ink">Work email</label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="name@airline.example"
          value={email}
          onChange={(e) => setEmail(e.target.value.trim())}
          onBlur={() => setTouched((t) => ({ ...t, email: true }))}
          aria-invalid={!!showEmailError}
          aria-describedby={showEmailError ? 'email-error' : undefined}
          className={`${field} mt-2 ${showEmailError ? 'border-critical' : 'border-line-strong focus:border-accent'}`}
        />
        {showEmailError && (
          <p id="email-error" className="caption-2 mt-2 flex items-center gap-2 text-critical">
            <WarningCircle size={16} aria-hidden="true" /> {emailError}
          </p>
        )}
      </div>

      {/* Password field with show/hide toggle */}
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor="password" className="title-4 text-ink">Password</label>
        </div>
        <div className="relative mt-2">
          <input
            id="password"
            type={show ? 'text' : 'password'}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, password: true }))}
            aria-invalid={!!showPasswordError}
            aria-describedby={showPasswordError ? 'password-error' : undefined}
            className={`${field} pr-12 ${showPasswordError ? 'border-critical' : 'border-line-strong focus:border-accent'}`}
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? 'Hide password' : 'Show password'}
            className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-faint transition-colors duration-300 hover:text-ink"
          >
            {show ? <EyeSlash size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {showPasswordError && (
          <p id="password-error" className="caption-2 mt-2 flex items-center gap-2 text-critical">
            <WarningCircle size={16} aria-hidden="true" /> {passwordError}
          </p>
        )}
      </div>

      {/* Submit button with bottom progress bar while redirecting */}
      <button type="submit" disabled={loading} className="btn btn-primary btn-lg button-md relative w-full overflow-hidden disabled:cursor-progress">
        {loading ? 'Opening your console' : 'Sign in'}
        {loading && <span className="signin-progress absolute inset-x-0 bottom-0 h-0.5 bg-white/50" aria-hidden="true" />}
      </button>

      {/* Pilot notice clarifying current shared-console behavior */}
      <p id="signin-note" className="caption-2 rounded-lg border border-line bg-surface p-3 text-muted">
        Team accounts are being set up for pilot teams. Until then, signing in opens the shared console with sample data.
      </p>

      {/* Direct shortcut to the unauthenticated live demo */}
      <p className="body-6 text-center text-muted">
        Just looking?{' '}
        <Link href="/demo/" className="text-accent underline-offset-4 hover:underline">
          Try the live demo without an account
        </Link>
      </p>
    </form>
  );
}
