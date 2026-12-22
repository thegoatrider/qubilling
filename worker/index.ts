const SUPABASE_ORIGIN = 'https://ndqaaabjomsouvjmwbjr.supabase.co';

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/sb')) {
      const upstreamPath = url.pathname.replace(/^\/api\/sb/, '') || '/';
      const upstreamUrl = new URL(upstreamPath + url.search, SUPABASE_ORIGIN);

      const headers = new Headers(request.headers);
      headers.delete('host');

      const init: RequestInit = {
        method: request.method,
        headers,
        redirect: 'manual',
      };

      if (request.method !== 'GET' && request.method !== 'HEAD') {
        init.body = request.body;
      }

      return fetch(upstreamUrl.toString(), init);
    }

    return new Response('Not Found', { status: 404 });
  },
};
