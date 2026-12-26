import type { Instrumentation } from 'next';

/** Server-side errors (API routes, page rendering) go to the error log too. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { recordError } = await import('./server/errorLog');
  const e = err instanceof Error ? err : new Error(String(err));
  await recordError({
    source: 'server',
    message: `${context.routeType} ${context.routePath}: ${e.message}`,
    stack: e.stack ?? null,
    url: request.path,
    digest: typeof err === 'object' && err !== null && 'digest' in err ? String((err as { digest: unknown }).digest) : null,
    userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null,
  });
};
