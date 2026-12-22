import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';

export function AuthModal({ isOpen, onClose }) {
  const { login, signup } = useAuth();
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const emailRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    const focusTimer = setTimeout(() => emailRef.current?.focus(), 30);

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        onCloseRef.current?.();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login({ email: email.trim(), password });
      } else {
        await signup({ email: email.trim(), password, name: name.trim() });
      }
      onClose?.();
    } catch (err) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A16]/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="w-full max-w-sm rounded-xl border border-[#E6E8E3] bg-white p-5 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 id="auth-modal-title" className="text-[16px] font-extrabold text-[#0B1A16]">
            {mode === 'login' ? 'Sign in' : 'Create account'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="rounded-full p-1 text-[#64748B] hover:bg-[#F5F6F3] hover:text-[#0B1A16]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 rounded-lg bg-[#F5F6F3] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
            }}
            className={`rounded-md py-1.5 text-[12px] font-semibold transition-colors ${
              mode === 'login' ? 'bg-white text-[#0B1A16] shadow-xs' : 'text-[#64748B]'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError('');
            }}
            className={`rounded-md py-1.5 text-[12px] font-semibold transition-colors ${
              mode === 'signup' ? 'bg-white text-[#0B1A16] shadow-xs' : 'text-[#64748B]'
            }`}
          >
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-name" className="block text-[12px] font-semibold text-[#475569]">
                Name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your display name"
                className="mt-1 h-10 w-full rounded-lg border border-[#E6E8E3] bg-[#F5F6F3] px-3 text-[13px] text-[#18221F]"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-[12px] font-semibold text-[#475569]">
              Email
            </label>
            <input
              ref={emailRef}
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="mt-1 h-10 w-full rounded-lg border border-[#E6E8E3] bg-[#F5F6F3] px-3 text-[13px] text-[#18221F]"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-[12px] font-semibold text-[#475569]">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="mt-1 h-10 w-full rounded-lg border border-[#E6E8E3] bg-[#F5F6F3] px-3 text-[13px] text-[#18221F]"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-md bg-[#FEF2F2] px-3 py-2 text-[12px] font-medium text-[#B91C1C]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="h-10 w-full rounded-lg bg-[#0B1A16] text-[13px] font-semibold text-white transition-colors hover:bg-[#132C25] disabled:opacity-60"
          >
            {submitting
              ? 'Please wait...'
              : mode === 'login'
                ? 'Sign in'
                : 'Create account'}
          </button>
        </form>
      </div>
    </div>
  );
}
