// Admin hub: one sign-in for the admin of every site that shares this
// Supabase project. After sign-in it lists the sites this account can manage
// (public.hub_my_sites) and opens each one already signed in:
//  - a site on this same domain (the portfolio admin) shares this session;
//  - a site elsewhere gets a one-time sign-in code from the admin-hub-handoff
//    Edge Function, which it swaps for its own session.
// Opened as /hub/?site=<key>, it goes straight to that site after sign-in.
import { createClient, type Session } from '@supabase/supabase-js';
import '../admin/admin.css';
import { h } from '../admin/dom';
import { mfaChallenge } from '../admin/security';

type Site = { key: string; name: string; admin_url: string; description: string; single_sign_on: boolean };

const app = document.getElementById('app') as HTMLElement;
const cfg = app.dataset as { url?: string; key?: string };
if (!cfg.url || !cfg.key) {
  app.replaceChildren(h('div', { class: 'auth-card' }, h('h1', {}, 'Admin sign-in is not connected yet')));
  throw new Error('Supabase is not configured');
}

// Same storage as the portfolio admin, so signing in here also signs in there.
const sb = createClient(cfg.url, cfg.key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
});

const wanted = new URLSearchParams(location.search).get('site');
let recovering = location.hash.includes('type=recovery');
let autoOpened = false;

const card = (...children: any[]) => h('div', { class: 'auth-card' }, ...children);
const status = (text = '') => h('p', { class: 'form-note', role: 'status' }, text);

function hubAddress(): string {
  return `${location.origin}${location.pathname}${location.search}`;
}

function renderLogin(note?: string) {
  const email = h('input', { id: 'email', type: 'email', autocomplete: 'username', required: true });
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const note_ = status(note);
  const submit = h('button', { class: 'btn', type: 'submit' }, 'Sign in');
  app.replaceChildren(
    h(
      'form',
      {
        class: 'auth-card',
        onsubmit: async (e: Event) => {
          e.preventDefault();
          submit.disabled = true;
          note_.textContent = 'Signing in…';
          const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
          submit.disabled = false;
          if (error) note_.textContent = `Sign-in failed: ${error.message}`;
          else route();
        },
      },
      h('h1', {}, 'Admin sign-in'),
      h('p', { class: 'muted' }, 'One sign-in for all your sites.'),
      h('div', { class: 'field' }, h('label', { for: 'email' }, 'Email'), email),
      h('div', { class: 'field' }, h('label', { for: 'password' }, 'Password'), password),
      submit,
      h(
        'button',
        {
          type: 'button',
          class: 'link-btn',
          onclick: async () => {
            if (!email.value.trim()) {
              note_.textContent = 'Enter your email first, then choose "Forgot password" again.';
              email.focus();
              return;
            }
            const { error } = await sb.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: hubAddress() });
            note_.textContent = error
              ? `Could not send the reset email: ${error.message}`
              : 'Check your inbox for a link to set a new password.';
          },
        },
        'Forgot password?'
      ),
      note_
    )
  );
  email.focus();
}

function renderSetPassword() {
  recovering = true;
  const pw = h('input', { id: 'newpw', type: 'password', autocomplete: 'new-password', minlength: 10, required: true });
  const note = status();
  app.replaceChildren(
    h(
      'form',
      {
        class: 'auth-card',
        onsubmit: async (e: Event) => {
          e.preventDefault();
          if (pw.value.length < 10) {
            note.textContent = 'Use at least 10 characters.';
            return;
          }
          const { error } = await sb.auth.updateUser({ password: pw.value });
          if (error) note.textContent = `Could not save the password: ${error.message}`;
          else {
            recovering = false;
            history.replaceState(null, '', hubAddress());
            route();
          }
        },
      },
      h('h1', {}, 'Set a new password'),
      h('div', { class: 'field' }, h('label', { for: 'newpw' }, 'New password'), pw),
      h('button', { class: 'btn', type: 'submit' }, 'Save password'),
      note
    )
  );
  pw.focus();
}

async function openSite(site: Site, note: HTMLElement) {
  const target = new URL(site.admin_url);
  // Same domain as this page (or a site with its own login): just go there.
  if (target.origin === location.origin || !site.single_sign_on) {
    location.href = site.admin_url;
    return;
  }
  note.textContent = `Opening ${site.name}…`;
  const { data, error } = await sb.functions.invoke('admin-hub-handoff', { body: { site: site.key } });
  const next = (data as { url?: string } | null)?.url;
  if (error || !next || new URL(next).origin !== target.origin) {
    let message = error?.message ?? 'Could not open that site.';
    try {
      message = (await (error as any)?.context?.json())?.error ?? message;
    } catch {}
    note.textContent = message;
    return;
  }
  location.href = next;
}

async function signOut(everywhere: boolean) {
  await sb.auth.signOut({ scope: everywhere ? 'global' : 'local' });
  renderLogin(everywhere ? 'Signed out of every site on every device.' : 'Signed out.');
}

function renderSites(session: Session, sites: Site[]) {
  const note = status();
  const list = h(
    'ul',
    { class: 'hub-sites' },
    sites.map((s) =>
      h(
        'li',
        {},
        h(
          'button',
          { type: 'button', class: 'hub-site', onclick: () => openSite(s, note) },
          h('strong', {}, s.name),
          s.description ? h('span', { class: 'muted' }, s.description) : null,
          !s.single_sign_on ? h('span', { class: 'muted' }, 'Has its own sign-in.') : null
        )
      )
    )
  );
  app.replaceChildren(
    card(
      h('h1', {}, 'Your sites'),
      h('p', { class: 'muted' }, `Signed in as ${session.user.email}.`),
      sites.length ? list : h('p', {}, 'This account is not an admin of any site yet.'),
      note,
      h(
        'p',
        { class: 'hub-actions' },
        h('button', { type: 'button', class: 'link-btn', onclick: () => signOut(false) }, 'Sign out'),
        ' · ',
        h('button', { type: 'button', class: 'link-btn', onclick: () => signOut(true) }, 'Sign out of every site')
      )
    )
  );
  if (wanted && !autoOpened) {
    autoOpened = true;
    const site = sites.find((s) => s.key === wanted);
    if (site) openSite(site, note);
    else note.textContent = 'This account is not an admin of the site you came from.';
  }
}

async function route() {
  if (recovering) return;
  const { data } = await sb.auth.getSession();
  const session = data.session;
  if (!session) return renderLogin();

  try {
    const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
      return mfaChallenge(sb, app, () => route(), () => signOut(false));
    }
  } catch {}

  app.replaceChildren(card(h('p', { class: 'muted' }, 'Loading your sites…')));
  const { data: sites, error } = await sb.rpc('hub_my_sites');
  if (error) return renderLogin(`Could not load your sites: ${error.message}`);
  renderSites(session, (sites ?? []) as Site[]);
}

sb.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') renderSetPassword();
});

if (!recovering) route();
