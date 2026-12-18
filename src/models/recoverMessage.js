// The words to show a rider when a password reset request fails.
//
// The sign-in service answers 403, 429 or 503 with a plain English message. English riders see it as sent.
// Spanish riders see a translation of the two answers we know, and the app's own words for anything else.

// Words the app or the browser make up when the service sent none.
const PLACEHOLDERS = /^(unknown error|unknown error resetting password|failed to fetch|load failed|network request failed)$/i;

export const recoverMessage = (t, language, e, step) => {
  const fallback = t(step === 'reset' ? 'errors.reset' : 'errors.recover');
  const status = e?.status;
  const message = typeof e?.message === 'string' ? e.message.trim() : '';
  const fromService = status === 503 || (status >= 400 && status < 500);
  if (!fromService || !message || PLACEHOLDERS.test(message)) return fallback;
  if (language !== 'es') return message;
  if (/only by email/i.test(message)) return t('errors.recoverEmailOnly');
  if (status === 429) return t('errors.recoverTooMany');
  return fallback;
};
