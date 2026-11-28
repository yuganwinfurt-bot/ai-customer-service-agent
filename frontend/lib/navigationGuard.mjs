// Shared by the existing Vue customer router and the support workbench.
export function safeBackTarget(candidate, { origin, currentPath, allowsPath }) {
  if (typeof candidate !== 'string' || !candidate.startsWith('/') || candidate.startsWith('//') || candidate.includes('\\')) return null;
  try {
    if (/[\\\u0000-\u001f]/.test(decodeURIComponent(candidate))) return null;
    const target = new URL(candidate, origin);
    const current = new URL(currentPath, origin);
    if (target.origin !== origin || ['\/login', '/register', '/switch-user'].includes(target.pathname)) return null;
    if (target.pathname.endsWith('/login') || target.pathname.endsWith('/register')) return null;
    if (target.pathname === '/mini-store' && target.searchParams.get('tab') === 'login') return null;
    if (target.pathname + target.search === current.pathname + current.search) return null;
    if (!allowsPath(target.pathname)) return null;
    return target.pathname + target.search + target.hash;
  } catch { return null; }
}
