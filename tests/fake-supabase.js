// A fake Supabase backend for tests. Behaviour is set from the test through window.__fake.
// It records every call in window.__fake.calls so tests can check what the app sent.
(function () {
  const F = window.__fake = window.__fake || {};
  F.calls = []; F.rows = F.rows || {}; F.goodPassword = F.goodPassword || 'GoodPass1!'; F.usernameFree = F.usernameFree !== false;
  const rec = (what, arg) => { let a = arg; try { a = JSON.parse(JSON.stringify(arg)); } catch (e) {} F.calls.push({ what, arg: a }); }; // snapshot, so later edits to the app's state can't change history
  function chain(table) {
    const c = {};
    ['select', 'eq', 'order', 'limit', 'in', 'gte', 'lte', 'neq', 'is'].forEach(m => c[m] = () => c);
    ['insert', 'upsert', 'update', 'delete'].forEach(m => c[m] = arg => { if (navigator.onLine) rec(table + '.' + m, arg); return c; }); // offline: the request never leaves the device
    const NET = { data: null, error: { message: 'Failed to fetch' } };
    c.maybeSingle = c.single = async () => navigator.onLine ? ({ data: (F.rows[table] || null), error: null }) : NET;
    c.then = (ok, bad) => Promise.resolve(navigator.onLine ? { data: F.rows[table] || [], error: null } : NET).then(ok, bad);
    return c;
  }
  const session = { user: { id: 'user-1', email: 'x@users.threadwell.invalid' }, access_token: 't' };
  window.supabase = { createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: F.session ? session : null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      getUser: async () => ({ data: { user: session.user } }),
      signUp: async arg => { rec('signUp', arg); return F.signUpError ? { data: {}, error: { message: F.signUpError } } : { data: { user: { id: 'user-1' }, session }, error: null }; },
      signInWithPassword: async arg => { rec('signIn', arg); return arg.password === F.goodPassword ? { data: { user: session.user, session }, error: null } : { data: {}, error: { message: 'Invalid login credentials' } }; },
      signOut: async () => ({ error: null }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { nextLevel: 'aal1', currentLevel: 'aal1' } }), listFactors: async () => ({ data: { totp: [] } }) },
    },
    from: chain,
    rpc: async (name, arg) => {
      rec('rpc:' + name, arg);
      if (name === 'username_available') return { data: F.usernameFree, error: null };
      if (name === 'get_email_for_username') return { data: F.knownUser ? 'x@users.threadwell.invalid' : null, error: null };
      if (name === 'list_errors') return { data: [{ kind: 'push', message: 'test failure', at: new Date().toISOString(), username: 'tester', ua: 'UA' }], error: null };
      if (name === 'generate_recovery_codes') return { data: ['AAAA-1111', 'BBBB-2222', 'CCCC-3333', 'DDDD-4444'], error: null };
      return { data: null, error: null };
    },
    functions: { invoke: async () => ({ data: null }) },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null }), upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
  }) };
})();
