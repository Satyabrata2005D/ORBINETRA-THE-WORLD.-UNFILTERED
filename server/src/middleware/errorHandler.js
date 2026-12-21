export function notFound(req, res) {
  const safePath = String(req.originalUrl || req.url || '/').split('?')[0];
  return res.status(404).json({ message: `Route not found: ${req.method} ${safePath}` });
}

function redactSensitive(text) {
  return String(text || '')
    .replace(/([?&](?:apikey|api_key|api-key|access_key|token|key|password|secret)=)[^&\s"'<>]+/gi, '$1<REDACTED>')
    .replace(/\b(sk-[a-zA-Z0-9_-]{12,}|AIza[a-zA-Z0-9_-]{20,}|AQ\.[a-zA-Z0-9_.-]{20,})\b/g, '<REDACTED>');
}

export function errorHandler(error, req, res, next) { // eslint-disable-line no-unused-vars
  const isExpectedClientError = error.name === 'ZodError'
    || error.name === 'CastError'
    || error.name === 'MulterError'
    || error.code === 11000
    || (error.statusCode && error.statusCode < 500);
  if (process.env.NODE_ENV !== 'test' || !isExpectedClientError) {
    console.error(`[${req.id || 'no-req-id'}]`, redactSensitive(error?.stack || error?.message || error));
  }
  if (error.name === 'MulterError') {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ message: 'Profile photograph must be 5 MB or smaller.' });
    }
    return res.status(400).json({ message: error.message || 'Invalid file upload.' });
  }
  if (error.name === 'ZodError') {
    const firstIssue = error.issues?.[0];
    return res.status(400).json({
      message: firstIssue?.message || 'Some values are invalid.',
      issues: error.flatten()
    });
  }
  if (error.code === 11000) {
    const duplicateField = Object.keys(error.keyPattern || {})[0];
    const message = duplicateField === 'email'
      ? 'That email is already registered.'
      : duplicateField === 'userId'
        ? 'A user ID collision occurred. Please retry.'
        : 'A record with those details already exists.';
    return res.status(409).json({ message });
  }
  if (error.name === 'CastError') return res.status(400).json({ message: 'Invalid resource identifier.' });

  const status = error.statusCode || 500;
  const payload = { message: status === 500 ? 'Something went wrong on our side.' : error.message };
  if (error.code && typeof error.code === 'string') payload.code = error.code;
  return res.status(status).json(payload);
}
