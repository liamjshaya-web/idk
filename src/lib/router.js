/** Tiny pattern router. Patterns use :name segments, e.g. "/p/:id". */
export function createRouter() {
  const routes = [];

  function add(method, pattern, handler) {
    const names = [];
    const regex = new RegExp(
      '^' +
        pattern
          .split('/')
          .map((segment) => {
            if (!segment.startsWith(':')) {
              return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            }
            names.push(segment.slice(1));
            return '([^/]+)';
          })
          .join('/') +
        '/?$'
    );
    routes.push({ method, regex, names, handler });
  }

  return {
    get: (pattern, handler) => add('GET', pattern, handler),
    post: (pattern, handler) => add('POST', pattern, handler),
    put: (pattern, handler) => add('PUT', pattern, handler),
    match(method, pathname) {
      for (const route of routes) {
        if (route.method !== method) continue;
        const found = route.regex.exec(pathname);
        if (!found) continue;
        const params = {};
        route.names.forEach((name, i) => {
          params[name] = decodeURIComponent(found[i + 1]);
        });
        return { handler: route.handler, params };
      }
      return null;
    },
  };
}

/** Read a request body, capped so a large upload cannot exhaust memory. */
export function readBody(req, limitBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Parse a urlencoded body.
 *
 * Returns a plain object for single-valued fields, but repeated keys (checkbox
 * groups, multi-selects) would be silently collapsed to their last value by
 * Object.fromEntries -- so the raw URLSearchParams comes back too, and callers
 * that expect a group use `params.getAll(name)`.
 */
export async function readForm(req) {
  const body = await readBody(req);
  const params = new URLSearchParams(body.toString('utf8'));
  const fields = Object.fromEntries(params);
  Object.defineProperty(fields, '$params', { value: params, enumerable: false });
  return fields;
}

/** All values for a repeated field, e.g. a checkbox group. */
export function fieldList(form, name) {
  return form?.$params ? form.$params.getAll(name) : [];
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}
