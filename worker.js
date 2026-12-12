// Level Up Prep: static site + members-area API on one Cloudflare Worker.
import { handleApi } from './api/index.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/v1/') || url.pathname === '/api/prep/inquiries') return handleApi(request, env);
    return env.ASSETS.fetch(request);
  },
};
