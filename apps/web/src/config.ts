/**
 * Public calc-worker endpoint (Render). Not a secret: the worker is public and protected by CORS,
 * per-IP rate limits and queue caps. Override at build time with VITE_CALC_API_URL.
 */
export const CALC_API_URL: string = (
  (import.meta.env.VITE_CALC_API_URL as string | undefined) || 'https://poe2-intelligence-calc-worker-5y7p.onrender.com'
).replace(/\/+$/, '');
