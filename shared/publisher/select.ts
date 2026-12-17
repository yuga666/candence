import { createPublisher, mockPublisher, type Publisher, type PublisherEnv } from './adapter';

/**
 * Picks the publisher for one user's run.
 * SOCIAL_PROVIDER: direct (default; official APIs with the user's own OAuth tokens) | webhook | ayrshare | mock
 */
export function selectPublisher(o: { mock: boolean; env: PublisherEnv; direct: () => Publisher; fetch?: typeof fetch }): Publisher {
  if (o.mock) return mockPublisher();
  const provider = (o.env.SOCIAL_PROVIDER || 'direct').toLowerCase();
  if (provider === 'direct') return o.direct();
  return createPublisher(o.env, o.fetch);
}
