const supabaseClient = window.supabase.createClient(
  'https://xebaboioiydakvjbqvhq.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhlYmFib2lvaXlkYWt2amJxdmhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg2MzA1ODksImV4cCI6MjEwNDIwNjU4OX0.FAQR9v748qziV3SvnYDb0g5M-mEm2zeG6rv6L9uKQUQ'
);
let currentUserId = null; // Supabase auth.users.id for the active session

async function checkSupabaseConnectivity(){
  try{
    await supabaseClient.auth.getSession(); // lightweight call, no credentials needed
  }catch(e){
    const banner = document.createElement('div');
    banner.style.cssText = 'background:var(--berry-light);border:1px solid #E3C7CE;color:var(--berry);font-size:12.5px;line-height:1.6;padding:12px 16px;text-align:center;position:relative;z-index:60;';
    banner.innerHTML = '⚠ Can\'t reach the database from here. This preview environment likely blocks outbound network requests — try opening this HTML file directly in a regular browser tab (not this in-chat preview), or host it on a static site (e.g. Netlify Drop) and open it from there.';
    document.body.insertBefore(banner, document.body.firstChild);
    console.error('Supabase connectivity check failed:', e);
  }
}
function storageGet(key){ try{ return localStorage.getItem(key); }catch(e){ return null; } }
function storageSet(key, val){ try{ localStorage.setItem(key, val); }catch(e){} }
function initTheme(){
  const pref = storageGet('threadwell-theme') || ((window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light');
  applyTheme(pref);
}
function applyTheme(pref){
  document.documentElement.setAttribute('data-theme', pref);
  document.querySelectorAll('.theme-toggle[aria-label*="mode" i]').forEach(btn => { btn.textContent = pref === 'dark' ? '☀ Light' : '☾ Dark'; });
  const settingsToggle = document.getElementById('settingsThemeToggle');
  if(settingsToggle){
    settingsToggle.setAttribute('aria-checked', String(pref === 'dark'));
    settingsToggle.classList.toggle('on', pref === 'dark');
  }
  applyAccent();
}
function toggleTheme(){
  const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  const next = cur === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  storageSet('threadwell-theme', next);
  if(document.getElementById('view-trends') && document.getElementById('view-trends').classList.contains('active')) renderTrends();
}
function openEmergency(){ document.getElementById('emergencyOverlay').classList.remove('hidden'); }
function closeEmergency(){ document.getElementById('emergencyOverlay').classList.add('hidden'); }
function hideLoadingScreen(){
  const el = document.getElementById('loadingScreen');
  if(el) el.classList.add('hidden');
}

/* ================= AUTH ================= */
let authMode = 'login';
let currentUser = null;
let pending2FACode = null;
let pendingLoginUsername = null;

function dbRowToProfile(row){
  if(!row) return null;
  return {
    username: row.username || '',
    email: row.email || '', contactEmail: row.contact_email || '', fullName: row.full_name || '', dob: row.dob || '', gender: row.gender || '',
    phone: row.phone || '',
    address: { street: row.street || '', city: row.city || '', state: row.state || '', zip: row.zip || '' },
    emergencyContact: { name: row.emergency_name || '', phone: row.emergency_phone || '' },
    pcp: { name: row.pcp_name || '', phone: row.pcp_phone || '' },
    hipaaConsentAt: row.hipaa_consent_at, tosAgreedAt: row.tos_agreed_at
  };
}
// Only these columns are editable by users (the database blocks is_admin / username changes).
async function saveProfile(profile){
  if(!currentUserId) return false;
  const { error } = await supabaseClient.from('profiles').update({
    contact_email: profile.contactEmail || null, full_name: profile.fullName, dob: profile.dob || null, gender: profile.gender, phone: profile.phone,
    street: profile.address && profile.address.street, city: profile.address && profile.address.city,
    state: profile.address && profile.address.state, zip: profile.address && profile.address.zip,
    emergency_name: profile.emergencyContact && profile.emergencyContact.name,
    emergency_phone: profile.emergencyContact && profile.emergencyContact.phone,
    pcp_name: profile.pcp && profile.pcp.name, pcp_phone: profile.pcp && profile.pcp.phone
  }).eq('id', currentUserId);
  if(error){ console.error(error); return false; }
  return true;
}
async function getProfile(){
  if(!currentUserId) return null;
  const { data, error } = await supabaseClient.from('profiles').select('*').eq('id', currentUserId).maybeSingle();
  if(error){ console.error(error); return null; }
  const profile = dbRowToProfile(data);
  if(profile){
    const { data: authUser } = await supabaseClient.auth.getUser();
    profile.email = (authUser && authUser.user && authUser.user.email) || '';
  }
  return profile;
}

function setAuthMode(mode){
  authMode = mode;
  document.getElementById('tab-login').classList.toggle('on', mode==='login');
  document.getElementById('tab-signup').classList.toggle('on', mode==='signup');
  document.getElementById('signupFields').style.display = mode==='signup' ? 'block' : 'none';
  document.getElementById('pwStrengthHints').style.display = mode==='signup' ? 'block' : 'none';
  document.getElementById('authPassword').autocomplete = mode==='signup' ? 'new-password' : 'current-password';
  document.getElementById('authSubtitle').textContent = mode==='login' ? 'Sign in to continue.' : 'It takes about two minutes.';
  const h = document.getElementById('authHeading'); if(h) h.textContent = mode==='login' ? 'Welcome back' : 'Create your account';
  const fg = document.getElementById('authForgot'); if(fg) fg.style.visibility = mode==='login' ? 'visible' : 'hidden';
  document.getElementById('authSubmitBtn').textContent = mode==='login' ? 'Log in' : 'Create account';
  document.getElementById('authError').textContent = '';
}
function togglePasswordVisibility(){
  const inp = document.getElementById('authPassword');
  const btn = document.getElementById('pwToggleBtn');
  const showing = inp.type === 'text';
  inp.type = showing ? 'password' : 'text';
  btn.innerHTML = showing ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>' : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
}
function passwordChecks(v){
  return { len: v.length>=8, upper: /[A-Z]/.test(v), num: /[0-9]/.test(v), special: /[^A-Za-z0-9]/.test(v) };
}
function passwordStrengthOk(v){ const c = passwordChecks(v); return c.len && c.upper && c.num && c.special; }
function updatePasswordHints(v){
  const c = passwordChecks(v);
  Object.keys(c).forEach(k=>{
    const el = document.getElementById('pwHint-'+k);
    if(!el) return;
    el.classList.toggle('met', c[k]);
    el.textContent = (c[k] ? '✓ ' : '○ ') + el.dataset.label;
  });
}

let _authBusy = false;
async function submitAuth(){
  if(_authBusy) return; // a double-tap must not start two sign-ups at once
  _authBusy = true;
  const errEl = document.getElementById('authError');
  try{
    await submitAuthInner();
  }catch(e){
    console.error(e);
    if(/failed to fetch|networkerror|load failed/i.test(String(e && e.message))){
      errEl.textContent = "Can't reach the database — this preview may be blocking network access. Try opening this file in a regular browser tab instead of Claude's in-chat preview.";
    } else {
      errEl.textContent = 'Something went wrong: ' + (e && e.message ? e.message : String(e));
    }
  } finally { _authBusy = false; }
}
/* login alias: the real email is optional and lives in the profile, not the login */
function loginEmailFor(username){ return username.toLowerCase() + '@users.threadwell.invalid'; }

async function submitAuthInner(){
  const username = document.getElementById('authUsername').value.trim();
  const password = document.getElementById('authPassword').value;
  const errEl = document.getElementById('authError');
  errEl.textContent = '';
  if(!username || !password){ errEl.textContent = 'Enter a username and password.'; return; }

  if(authMode === 'signup'){
    if(!/^[A-Za-z0-9_.-]{3,30}$/.test(username)){
      errEl.textContent = 'Usernames must be 3–30 characters: letters, numbers, dots, dashes, or underscores.';
      return;
    }
    const fields = {
      email: document.getElementById('suEmail').value.trim(),
      fullName: document.getElementById('suFullName').value.trim(),
      dob: document.getElementById('suDob').value,
      gender: document.getElementById('suGender').value,
      phone: document.getElementById('suPhone').value.trim(),
      street: document.getElementById('suStreet').value.trim(),
      city: document.getElementById('suCity').value.trim(),
      state: document.getElementById('suState').value.trim(),
      zip: document.getElementById('suZip').value.trim(),
      emergencyName: document.getElementById('suEmergName').value.trim(),
      emergencyPhone: document.getElementById('suEmergPhone').value.trim(),
      pcpName: document.getElementById('suPcpName').value.trim(),
      pcpPhone: document.getElementById('suPcpPhone').value.trim(),
      hipaa: document.getElementById('suHipaa').checked,
      tos: document.getElementById('suTos').checked
    };
    const missing = [];
    if(!passwordStrengthOk(password)) missing.push('a stronger password (8+ characters, 1 uppercase letter, 1 number, 1 special character)');
    if(!fields.fullName) missing.push('full legal name');
    if(!fields.dob) missing.push('date of birth');
    else { const b = new Date(fields.dob + 'T00:00:00'), t = new Date(); let age = t.getFullYear() - b.getFullYear(); if(t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) age--;
      if(!(age >= 18 && age < 120)){ errEl.textContent = age < 18 ? 'Beyond Today is for adults 18 and older.' : 'Please check your date of birth.'; return; } }
    if(!fields.gender) missing.push('gender/sex');
    if(!fields.emergencyName || !fields.emergencyPhone) missing.push('emergency contact');
    if(!fields.hipaa) missing.push('privacy notice acknowledgment');
    if(!fields.tos) missing.push('Terms of Service agreement');
    if(missing.length){ errEl.textContent = 'Missing: ' + missing.join(', ') + '.'; return; }

    if(await isPwned(password)){ errEl.textContent = 'That password has appeared in a known data breach. Please choose a different one.'; return; }

    // Check username availability (case-insensitive) before creating the auth account
    const { data: isFree, error: availError } = await supabaseClient.rpc('username_available', { uname: username });
    if(availError){ errEl.textContent = 'Could not check that username: ' + availError.message; return; }
    if(isFree !== true){ errEl.textContent = isFree === false ? 'That username is already taken.' : 'Could not check that username — try again.'; return; }

    const { data: signUpData, error: signUpError } = await supabaseClient.auth.signUp({
      email: loginEmailFor(username), password
    });
    if(signUpError){ errEl.textContent = signUpError.message; return; }
    if(!signUpData.user){ errEl.textContent = 'Signup did not return a user — try again.'; return; }
    if(!signUpData.session){
      errEl.textContent = 'Account created, but email confirmation is still required in your Supabase project — turn off "Confirm email" under Authentication → Providers → Email in your Supabase dashboard, then try again.';
      return;
    }

    const { error: profileError } = await supabaseClient.from('profiles').insert({
      id: signUpData.user.id, username,
      full_name: fields.fullName, dob: fields.dob, gender: fields.gender, phone: fields.phone,
      street: fields.street, city: fields.city, state: fields.state, zip: fields.zip,
      emergency_name: fields.emergencyName, emergency_phone: fields.emergencyPhone,
      pcp_name: fields.pcpName, pcp_phone: fields.pcpPhone,
      hipaa_consent_at: new Date().toISOString(), tos_agreed_at: new Date().toISOString(),
      contact_email: fields.email || null
    });
    if(profileError){
      // Don't leave a half-created login behind with no profile attached.
      try{ await supabaseClient.rpc('delete_my_account'); }catch(e){}
      try{ await supabaseClient.auth.signOut(); }catch(e){}
      errEl.textContent = /duplicate|unique/i.test(profileError.message)
        ? 'That username was just taken — pick another and try again.'
        : 'Could not finish creating your profile: ' + profileError.message;
      return;
    }

    currentUserId = signUpData.user.id;
    try{
      const { data: codes, error: codesError } = await supabaseClient.rpc('generate_recovery_codes');
      if(!codesError && codes) await showRecoveryCodes(codes);
    }catch(e){ console.error(e); }
    await completeLogin(username);
    return;
  }

  // login mode: resolve username -> login email via RPC, verify password, then real 2FA if enabled
  const { data: resolvedEmail, error: rpcError } = await supabaseClient.rpc('get_email_for_username', { uname: username });
  if(rpcError || !resolvedEmail){ errEl.textContent = 'Incorrect username or password.'; return; }

  const { data: signInData, error: signInError } = await supabaseClient.auth.signInWithPassword({
    email: resolvedEmail, password
  });
  if(signInError){ errEl.textContent = 'Incorrect username or password.'; return; }
  currentUserId = signInData.user.id;

  if(await mfaChallengeIfNeeded(username)) return;
  await completeLogin(username);
}

/* real authenticator-app 2FA at login */
let pendingMfaFactorId = null;

async function mfaChallengeIfNeeded(username){
  const { data: aal } = await supabaseClient.auth.mfa.getAuthenticatorAssuranceLevel();
  if(!(aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2')) return false;
  const { data: f } = await supabaseClient.auth.mfa.listFactors();
  const totp = f && f.totp && f.totp[0];
  if(!totp) return false;
  pendingMfaFactorId = totp.id;
  pendingLoginUsername = username;
  document.getElementById('twoFAUsername').textContent = username || 'your account';
  document.getElementById('twoFABanner').textContent = 'Open your authenticator app and enter the 6-digit code for Beyond Today.';
  document.getElementById('twoFACodeInput').value = '';
  document.getElementById('twoFAError').textContent = '';
  document.getElementById('authOverlay').classList.add('hidden');
  document.getElementById('twoFAOverlay').classList.remove('hidden');
  return true;
}

async function verify2FA(){
  const code = document.getElementById('twoFACodeInput').value.trim();
  const errEl = document.getElementById('twoFAError');
  try{
    const { data: ch, error: e1 } = await supabaseClient.auth.mfa.challenge({ factorId: pendingMfaFactorId });
    if(e1) throw e1;
    const { error: e2 } = await supabaseClient.auth.mfa.verify({ factorId: pendingMfaFactorId, challengeId: ch.id, code });
    if(e2) throw e2;
  }catch(e){ errEl.textContent = 'Incorrect code — try again.'; return; }
  document.getElementById('twoFAOverlay').classList.add('hidden');
  await completeLogin(pendingLoginUsername);
}

async function cancel2FA(){
  // The password was already accepted, so end that session instead of leaving it signed in.
  try{ await supabaseClient.auth.signOut(); }catch(e){}
  currentUserId = null;
  document.getElementById('twoFAOverlay').classList.add('hidden');
  document.getElementById('authOverlay').classList.remove('hidden');
  pendingLoginUsername = null; pending2FACode = null;
}

async function completeLogin(username){
  const profile = await getProfile();
  // Use the username as stored (login is case-insensitive, so the typed one may differ).
  currentUser = (profile && profile.username) || username;
  storageSet('threadwell-last-user', currentUser);
  if(!isDemo()) supabaseClient.rpc('touch_activity').then(()=>{},()=>{}); // marks the account as active (used by the 2-year cleanup)
  applyHiddenCards();
  if(lsGet('threadwell-opens','home') === 'log') switchView('log');
  if(!lsGet('threadwell-tour','') && window.__demoKind !== 'judge') setTimeout(showTour, 700);
  document.getElementById('authOverlay').classList.add('hidden');
  document.getElementById('app').style.display = 'flex';
  document.getElementById('whoami').textContent = (profile && profile.fullName) ? profile.fullName : currentUser;
  await loadUserState();
}

async function logOut(){
  clearTimeout(autosaveTimer);
  try{ await forgetDeviceToken(); }catch(e){}
  try{ await supabaseClient.auth.signOut(); }catch(e){}
  currentUser = null;
  currentUserId = null;
  state = emptyState();
  document.getElementById('app').style.display = 'none';
  document.getElementById('authOverlay').classList.remove('hidden');
  document.getElementById('authPassword').value = '';
  setAuthMode('login');
}

/* ---------- settings: patient info / preferences / account ---------- */
async function getAdmin(){
  try{
    const { data, error } = await supabaseClient.rpc('get_admin_username');
    if(error) throw error;
    return data ? { username: data } : null;
  }catch(e){ console.error(e); return null; }
}
async function claimDevAccess(){
  try{
    const { data: claimed, error } = await supabaseClient.rpc('claim_admin');
    if(error) throw error;
    if(!claimed){ alert('Developer access was already claimed by another account.'); await refreshDevToolsVisibility(); return; }
  }catch(e){ console.error(e); alert('Could not claim developer access: ' + (e.message||e)); return; }
  await refreshDevToolsVisibility();
}
async function refreshDevToolsVisibility(){
  const admin = await getAdmin();
  const isAdmin = !!admin && admin.username === currentUser;
  document.getElementById('devToolsSection').style.display = isAdmin ? 'block' : 'none';
  document.getElementById('devClaimRow').style.display = (!admin) ? 'block' : 'none';
  document.getElementById('setDevLink').style.display = (isAdmin || !admin) ? 'flex' : 'none';
}

async function fillPatientInfo(){
  const profile = await getProfile() || {};
  document.getElementById('setFullName').value = profile.fullName || '';
  document.getElementById('setDob').value = profile.dob || '';
  document.getElementById('setGender').value = profile.gender || '';
  document.getElementById('setEmail').value = profile.contactEmail || ((profile.email && !/\.invalid$/i.test(profile.email)) ? profile.email : '');
  document.getElementById('setPhone').value = profile.phone || '';
  document.getElementById('setStreet').value = (profile.address && profile.address.street) || '';
  document.getElementById('setCity').value = (profile.address && profile.address.city) || '';
  document.getElementById('setState').value = (profile.address && profile.address.state) || '';
  document.getElementById('setZip').value = (profile.address && profile.address.zip) || '';
  document.getElementById('setEmergName').value = (profile.emergencyContact && profile.emergencyContact.name) || '';
  document.getElementById('setEmergPhone').value = (profile.emergencyContact && profile.emergencyContact.phone) || '';
  document.getElementById('setPcpName').value = (profile.pcp && profile.pcp.name) || '';
  document.getElementById('setPcpPhone').value = (profile.pcp && profile.pcp.phone) || '';
  document.getElementById('settingsSaveMsg').textContent = '';
}
async function savePatientInfo(){
  const updated = {
    contactEmail: document.getElementById('setEmail').value.trim(),
    fullName: document.getElementById('setFullName').value.trim(),
    dob: document.getElementById('setDob').value,
    gender: document.getElementById('setGender').value,
    phone: document.getElementById('setPhone').value.trim(),
    address: {
      street: document.getElementById('setStreet').value.trim(),
      city: document.getElementById('setCity').value.trim(),
      state: document.getElementById('setState').value.trim(),
      zip: document.getElementById('setZip').value.trim()
    },
    emergencyContact: {
      name: document.getElementById('setEmergName').value.trim(),
      phone: document.getElementById('setEmergPhone').value.trim()
    },
    pcp: {
      name: document.getElementById('setPcpName').value.trim(),
      phone: document.getElementById('setPcpPhone').value.trim()
    }
  };
  const ok = await saveProfile(updated);
  document.getElementById('settingsSaveMsg').textContent = ok ? 'Saved ✓' : 'Could not save — try again.';
  if(ok) document.getElementById('whoami').textContent = updated.fullName || currentUser;
  setTimeout(()=>{ document.getElementById('settingsSaveMsg').textContent=''; }, 1800);
}
function closeAccount(){ document.getElementById('accountOverlay').classList.add('hidden'); lockInfo(); showSetPane('hub'); }
function downloadJson(obj, filename){
  const blob = new Blob([JSON.stringify(obj, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

/* ---------- debug: view accounts (admin only — usernames + admin flag, never personal data) ---------- */
async function openDebugDb(){
  let accounts = [];
  try{
    const { data, error } = await supabaseClient.rpc('list_usernames');
    if(error) throw error;
    accounts = data || [];
  }catch(e){ console.error(e); }
  const feedback = await getFeedback();
  const dump = {
    note: "Usernames, admin flag, and signup date only — never names, addresses, or other personal fields. Feedback is visible only to the person who sent it and the developer.",
    accounts,
    feedback
  };
  document.getElementById('debugDbBody').textContent = JSON.stringify(dump, null, 2);
  document.getElementById('debugDbOverlay').classList.remove('hidden');
}

async function exportFullBackup(){
  const feedback = await getFeedback();
  const myProfile = await getProfile();
  const payload = {
    exportedAt: new Date().toISOString(),
    note: "Portable backup of your own account. feedback here is only the feedback you sent; your_profile/your_tracking are private to this account.",
    feedback,
    your_username: currentUser,
    your_profile: myProfile,
    your_tracking: state
  };
  downloadJson(payload, `beyond-today-full-backup-${todayStr()}.json`);
}

async function exportData(){
  const profile = await getProfile();
  const payload = { username: currentUser, exportedAt: new Date().toISOString(), profile, tracking: state };
  downloadJson(payload, `beyond-today-export-${currentUser}-${todayStr()}.json`);
  logEvent('data_exported');
}
async function deleteAccount(){
  if(!(await confirmDialog('Delete your account and all tracked data? This can\'t be undone.', true))) return;
  if(!(await confirmDialog('This is permanent: your login, profile, feedback, and every logged entry for "'+currentUser+'" will be erased. Continue?', true))) return;
  await deleteAllMyPhotos();
  // Deletes the login itself on the server; every Beyond Today table cascades from it.
  try{
    const { error } = await supabaseClient.rpc('delete_my_account');
    if(error) throw error;
  }catch(e){
    console.error(e);
    alert('Could not delete your account: ' + (e.message || e));
    return;
  }
  closeAccount();
  logOut();
}

/* ---------- legal / about content ---------- */
const LEGAL_CONTENT = {
  privacy: "<div class=\"plain-box\"><h4 style=\"margin-top:0;\">The short version</h4><ul class=\"plain-list\">\n      <li><b>It's your data.</b> Other users can't see it. Database rules limit every account to its own entries.</li>\n      <li><b>The developer who runs the app can technically reach the database.</b> The app doesn't show your entries to anyone else, and your notes and photos are never sent to the AI service.</li>\n      <li><b>Nothing is sold, and there are no ads.</b></li>\n      <li><b>Outside services involved:</b> Supabase (stores your account and entries), Cloudflare (serves the app), an AI service (Help questions and \"Questions for your doctor\", summary numbers only), a weather service (only if you turn weather on, location rounded to about a mile), and a password-breach check that sees only a few characters of a scrambled copy of a new password, never the password itself.</li><li><b>Activity record and incidents:</b> We keep a short record of security-relevant actions on your account (for example connecting MyChart, exporting data, opening a share link), without the health details themselves, for 1 year. You can see yours under Settings → Security → Recent account activity. If a security incident exposes your information, we will tell you in the app and notify the FTC and any other authorities the law requires.</li>\n      <li><b>Backups:</b> a nightly copy of the database is kept for 14 days so mistakes can be undone. Save your own export from Settings too.</li>\n      <li><b>You can leave any time:</b> export everything, or delete your account and data in Settings.</li>\n      <li><b>Your login doesn’t use email,</b> so your account can't be recovered without your recovery codes. Keep them somewhere safe.</li>\n      <li><b>This is a personal tracking tool, not a medical device,</b> and not a replacement for your care team.</li></ul></div>\n    <h4>What we collect</h4><p>Symptoms, medications, notes, and photos you enter, plus account details you provide at signup (name, DOB, contact info) so your reports and reminders are accurate.</p>\n    <h4>How it's used</h4><p>Solely to power your own tracking, trends, and visit reports. It is not sold or used for advertising.</p>\n    <h4>AI features</h4><p>The Help assistant answers common questions from a built-in guide. For other questions, including general health questions, the App sends the text you type in that chat (please don’t include your name or other identifying details), together with the names of the conditions you track so answers can fit you, to an AI service provider to write a reply. These answers are general information, not medical advice. “Questions for your doctor” sends the service only summary numbers from your own tracker for the range you pick, such as average pain, energy, mood and sleep, number of days logged, share of medications ticked, number of rough moments, a few common trigger labels, the names of your tracked conditions, and whether a refill is due soon. It never sends your name, dates, notes, photos, medication names, patient-portal records or wearable data. The provider is used only to produce the reply to that request, and we do not use this to advertise to you. If you choose to scan a meal, the photo you take is shrunk on your device and sent to an AI service provider only to estimate the calories in that one request. We do not save the photo and it is not added to your records. Calorie estimates can be far off. If you choose to have a medical document read by AI, the text of that PDF (or a picture of the page, for scans and photos) is sent to an AI service provider only to list the lab results, medicines, conditions and allergies it contains, for that one request. We do not save the file. The AI can misread things, so nothing is added to your records until you check each item and tap Save, and dose changes still need your approval. If you ask a question about your own data, a summary of your last 60 days of entries (scores, symptoms, foods, where it hurt, medicines and doses, lab results and events, but not your name, notes or wearable data) is sent to an AI service provider only to answer that question, and it is not kept. Answers describe patterns in your entries and are not medical advice. We limit how many AI requests you can make each day.</p><h4>Family profiles</h4><p>If you add a profile for someone you care for, their entries are stored in your account with the same protections as your own, and you are responsible for having the right to track their health (for example as their parent or guardian, or with their permission). Removing a profile deletes its entries. Record and wearable connections and reminders work only on your own profile.</p><h4>Optional features</h4><p>If you turn on weather, the App asks for your approximate location from your device and sends it (rounded to about a mile) to a weather service to get local air pressure and temperature. We do not store your location, only the daily weather values. If you create a caregiver link, a 14-day summary of your scores, sleep and medicine names is stored under a private, hard-to-guess link that anyone who has it can view until it expires (7 days) or you turn it off. It contains no notes or photos. If you turn on reminders, your device's push address and time zone are stored so reminders can reach you when the app is closed. The reminder service reads your medicine names and whether you have logged today only to decide what to send. You can turn this off in Settings. If something in the app breaks while you are signed in, a short technical error message (for example, which file and line failed), your device type and the page are saved so problems can be found and fixed. It never includes your entries, notes or photos, and it is deleted after 30 days.</p><h4>How long we keep it</h4><p>We keep your data until you delete your account. If an account has no sign-in and no saved entries for 2 years, it is deleted automatically along with all of its data. Beyond Today doesn't send emails, so we can't warn you first. Opening the app and signing in is enough to keep your account, and you can export your data from Settings at any time.</p><h4>Where it's stored</h4><p>In a hosted Supabase database. Passwords are handled by Supabase Auth and are never stored in readable form. Database access rules mean only you can read or change your profile and health logs. Feedback you send is visible only to you and the developer.</p>\n    <h4>Apple Health and heart-rate entries</h4><p>If you import an Apple Health export, the file is read on your device only. We keep just the daily steps, resting heart rate, HRV and workout summaries from the last 90 days, and nothing else from the file. If you turn on automatic sync, an iPhone Shortcut sends those daily numbers, plus your sleep hours from Apple Watch or iPhone, to our server using a personal token (we store only a scrambled version of it). They wait in a temporary inbox until the app collects and removes them, and turning sync off deletes the token and anything still waiting. Heart-rate readings you type or count by hand are stored with your other entries. You can delete any of it at any time, and deleting your account removes it. We do not sell it or use it for advertising. If your health information is ever exposed or shared without your permission, we will tell you with a notice in the app, and by email if you have added a contact email, within 60 days of finding out, and notify the FTC as the Health Breach Notification Rule requires. Scores in this app are estimates and are not medical measurements.</p>\n    <h4>Patient-portal records (for example MyChart)</h4><p>If you choose to import a record file from your patient portal, or to connect your patient-portal account (Epic MyChart, Oracle Health, athenahealth, eClinicalWorks, Veradigm, VA or Medicare), we read your medication list, visit notes and visit history, and, where your health system allows it, lab results, conditions, allergies, immunizations or Medicare claims, only to show them in your own timeline and to update your medication list, and we never change your health record. Imported files are read on your device and only the notes and medicines are kept. You can disconnect at any time, and deleting your account removes the stored connection and everything imported. We do not sell this data or use it for advertising.</p><h4>Watches and wearables</h4><p>If you choose to connect Apple Health or Apple Watch (through a Shortcut you set up), Fitbit or Pixel Watch (through Google Health), an Oura Ring, or a Withings device, we read daily steps, resting heart rate, heart rate variability, sleep and workout summaries, and any check-ins you send from your watch, only to show them in your own charts and insights. If you turn on reminders, Android and Wear OS notifications can show buttons that save a check-in for you. Connections are read-only, connection keys are stored encrypted, and you can disconnect at any time. Wearable data is never sold, shared or sent to AI features.</p><h4>Research study</h4><p>A pilot study may be offered in the app once it has ethics (IRB) approval. Joining is optional and requires your consent, you can withdraw at any time, and study answers are kept separate from your daily logs.</p>\n    <h4>Your choices</h4><p>You can export everything you've logged at any time, or permanently delete your account — including your login and all associated data — from Settings.</p>",
  terms: "<p><small>Last updated: December 27, 2026</small></p>\n    <h4>1. Agreement</h4><p>By creating an account or using Beyond Today (the “App”), you agree to these Terms and the Privacy Policy. If you do not agree, do not use the App. You must be 18 or older.</p>\n    <h4>2. Not medical advice</h4><p>The App is a personal tracking and organization tool. It does not provide medical advice, diagnosis, or treatment, and it does not create a doctor–patient relationship. Condition guides, scores, summaries, trends, and Help assistant replies are general information and estimates based on what you enter. They can be incomplete or wrong. Always talk to a qualified healthcare professional about your health, medicines, and symptoms, and never ignore professional advice or delay care because of something in the App.</p>\n    <h4>3. Emergencies</h4><p>The App is not for emergencies and does not monitor you. If you think you may be having a medical emergency, call 911 (or your local emergency number) immediately. If you are thinking about harming yourself, call or text 988 in the US. The emergency button in the App only opens your phone’s dialer.</p><h4>Personal tool, not a medical service</h4><p>Beyond Today is a personal tracking tool that you control. It is not a healthcare provider, health plan or clearinghouse, and it is not a HIPAA-covered service. We do not sign business associate agreements, so please do not use it as the official record system of a clinic, practice, school or employer, and do not enter other people’s health information unless they have asked you to. You can export or delete your data at any time.</p><h4>Reminders, backups and availability</h4><p>Reminders, notifications and the effort ceiling depend on your phone, browser, network and settings, and they can arrive late or not at all. Never rely on them for a time-critical medicine. We keep short-term safety copies of your data, but this is a free service with no uptime or data-recovery guarantee, so export a backup from Settings now and then. The service may change or pause with notice where we can give it.</p>\n    <h4>4. Scores, estimates, and AI</h4><p>Effort, Readiness, and Sleep scores and effort suggestions are estimates calculated from your own entries. They are not medical measurements, are not scores from any wearable, and are not a substitute for clinical judgment. The AI features (the Help assistant’s AI answers, including general health information, and suggested questions for your doctor) use artificial intelligence, can make mistakes, and must not be relied on for medical, dosing, or treatment decisions. Suggested questions are drafts for you to review, not advice. Calorie numbers (typed or estimated from a photo) and the general eating tips are rough and informational. They are not dietary advice or a calorie target. Talk to a clinician or registered dietitian about your own needs, especially with diabetes, kidney disease, pregnancy, food allergies, or a history of disordered eating. Step counts and workout numbers are what you enter or import. Medication names and doses in the App are only what you record; the App does not check interactions or tell you what to take.</p>\n    <h4>5. Your account and security</h4><p>You are responsible for your password, PIN, recovery codes, and devices. Keep recovery codes somewhere safe; if you lose both your password and recovery codes we may be unable to restore access. Tell us promptly if you think your account was accessed without permission.</p>\n    <h4>6. Your information</h4><p>You own the information you enter. You give us permission to store and process it only to run the App for you, as described in the Privacy Policy. You are responsible for what you enter and should not enter anyone else’s health information without their permission. You can export or delete your data at any time from Settings. Inactive accounts may be deleted after two years without activity.</p>\n    <h4>7. Sharing reports</h4><p>When you print, share, or export a report, it leaves the App’s protections. You decide who receives it and are responsible for how it is stored and used afterward.</p>\n    <h4>8. Third-party services</h4><p>The App relies on third-party services, such as hosting, database, and AI providers, and optional connections you choose, such as a patient portal. Those services have their own terms and privacy practices. Importing wearable data is your choice, and you can disconnect at any time. We are not responsible for third-party outages, data errors, or changes.</p>\n    <h4>9. Acceptable use</h4><p>Do not misuse the App: no unlawful use, no impersonating others, no attempts to break, overload, or reverse-engineer it, no probing other users’ data, and no automated scraping. We may suspend or end accounts that break these rules.</p>\n    <h4>10. Availability and changes</h4><p>The App may be interrupted, change, or be discontinued. It may not work offline in every situation, and data entered offline syncs only when you reconnect. Keep your own backups (Settings → Data &amp; backup) of anything important.</p>\n    <h4>11. Disclaimer of warranties</h4><p>The App is provided “as is” and “as available,” without warranties of any kind, including accuracy, reliability, availability, or fitness for a particular purpose, to the extent allowed by law.</p>\n    <h4>12. Limitation of liability</h4><p>To the extent allowed by law, we are not liable for indirect, incidental, special, or consequential damages, or for any harm arising from reliance on the App’s content, scores, or AI replies, or from lost or delayed data. Nothing here limits liability that cannot legally be limited.</p>\n    <h4>13. Ending your use</h4><p>You can stop using the App and delete your account at any time. Some provisions, such as the disclaimers and limits above, continue after your account ends.</p>\n    <h4>14. Changes to these Terms</h4><p>We may update these Terms. If a change is significant we will tell you in the App. Continuing to use the App after a change means you accept it.</p>\n    <h4>15. Contact</h4><p>Questions, problems, or data requests: use Feedback in the App.</p>",
  about: "<p>Beyond Today is a personal tracking app for people living with chronic conditions. You log symptoms, sleep, mood and medications, see how they change over time in plain language, and create a summary to bring to your appointments.</p>\n<h4>What it does</h4><p>Tracks how you feel day to day, shows trends and patterns from your own entries, keeps your medication list and appointments, and builds visit reports you can share if you choose.</p>\n<h4>Connecting your records</h4><p>With your permission, the app can bring in your visit notes and medication changes from your patient portal (such as MyChart) so they appear in your own timeline. The app only reads your records and never changes them. You can disconnect or delete your data at any time.</p>\n<h4>Your data</h4><p>Your data is yours. It is not sold and not used for advertising. See the <a href=\"#privacy\">Privacy Policy</a> and <a href=\"#terms\">Terms and Conditions</a>.</p>\n<p class=\"soft\">Beyond Today is a tracking and organization tool. It does not give medical advice, diagnosis or treatment.</p>"
};
let legalTab = 'privacy';
function openLegal(tab){
  document.getElementById('legalOverlay').classList.remove('hidden');
  setLegalTab(tab || 'privacy');
}
function closeLegal(){ document.getElementById('legalOverlay').classList.add('hidden'); }
function setLegalTab(tab){
  legalTab = tab;
  ['privacy','terms','about'].forEach(t=> document.getElementById('ltab-'+t).classList.toggle('on', t===tab));
  document.getElementById('legalBody').innerHTML = LEGAL_CONTENT[tab];
}

function prefillLastUser(){
  const last = storageGet('threadwell-last-user');
  if(last) document.getElementById('authUsername').value = last;
}

/* ================= APP STATE ================= */
const RT_STYLES = ['No preference', 'Vegetarian', 'Vegan', 'Halal', 'Kosher', 'Gluten-free', 'Dairy-free', 'Pescatarian'];
const RT_LEVELS = ['Just starting out', 'Some regular activity', 'Already active'];
const RT_PLACES = ['At home, no equipment', 'Walking outdoors', 'At a gym'];
const RT_MINUTES = [10, 20, 30, 45, 60];
let state = { conditions: [], activeCondition: null, meds: [], logs: {}, quietHours: false };
let viewingDate = todayStr();

function todayStr(){ const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function toDs(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
const WD = ['S','M','T','W','T','F','S'];
function dateLabel(d){ return d.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}); }
function parseDate(ds){ const [y,m,d]=ds.split('-').map(Number); return new Date(y,m-1,d); }
function uid(){ return Math.random().toString(36).slice(2,9); }
// Native confirm()/prompt() are unreliable in this environment — use an in-app dialog instead.
function confirmDialog(message, danger){
  return new Promise(resolve => {
    const overlay = document.getElementById('confirmOverlay');
    const yesBtn = document.getElementById('confirmYesBtn');
    const noBtn = document.getElementById('confirmNoBtn');
    document.getElementById('confirmMessage').textContent = message;
    yesBtn.style.background = danger ? 'var(--berry)' : '';
    yesBtn.style.boxShadow = danger ? 'none' : '';
    overlay.classList.remove('hidden');
    function done(result){
      overlay.classList.add('hidden');
      yesBtn.removeEventListener('click', onYes);
      noBtn.removeEventListener('click', onNo);
      resolve(result);
    }
    function onYes(){ done(true); }
    function onNo(){ done(false); }
    yesBtn.addEventListener('click', onYes);
    noBtn.addEventListener('click', onNo);
  });
}
function escapeHtml(s){ return String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

const TEMPLATES = [
  {name:'Migraine', desc:'Aura, nausea, light sensitivity', symptoms:['Aura','Nausea','Light sensitivity','Neck pain']},
  {name:'Joint pain / arthritis', desc:'Stiffness, swelling, grip strength', symptoms:['Stiffness','Swelling','Reduced grip','Fatigue']},
  {name:'Digestive / IBS', desc:'Bloating, cramping, urgency', symptoms:['Bloating','Cramping','Nausea','Urgency']},
  {name:'Mood / anxiety', desc:'Sleep, racing thoughts, energy', symptoms:['Racing thoughts','Low motivation','Irritability']},
  {name:'Diabetes', desc:'Blood sugar swings, fatigue', symptoms:['Shakiness','Fatigue','Thirst','Blurred vision']},
  {name:'Fibromyalgia / chronic fatigue', desc:'Widespread pain, brain fog', symptoms:['Fatigue','Brain fog','Widespread pain','Unrefreshing sleep']},
  {name:'Asthma / breathing', desc:'Wheezing, cough, tightness', symptoms:['Wheezing','Cough','Chest tightness','Shortness of breath']},
  {name:'Period pain / endometriosis', desc:'Cramping, back pain, flow', symptoms:['Cramping','Back pain','Heavy flow','Nausea']},
  {name:'Blood pressure', desc:'Headache, dizziness, readings', symptoms:['Headache','Dizziness','Fatigue']},
  {name:'Allergies', desc:'Sneezing, itchy eyes, rash', symptoms:['Sneezing','Itchy eyes','Congestion','Rash']},
  {name:'Rheumatoid arthritis', desc:'Autoimmune · joint pain, morning stiffness, swelling', symptoms:['Joint pain','Morning stiffness','Swelling','Fatigue','Reduced grip']},
  {name:'Lupus (SLE)', desc:'Autoimmune · fatigue, joint pain, rash, sun sensitivity', symptoms:['Fatigue','Joint pain','Rash','Sun sensitivity','Mouth sores','Fever']},
  {name:'Crohn\'s disease', desc:'Autoimmune · belly pain, diarrhea, fatigue', symptoms:['Abdominal pain','Diarrhea','Urgency','Fatigue','Bloating']},
  {name:'Ulcerative colitis', desc:'Autoimmune · loose stools, urgency, bleeding', symptoms:['Loose stools','Urgency','Rectal bleeding','Abdominal cramps','Fatigue']},
  {name:'Celiac disease', desc:'Autoimmune · gut symptoms after gluten, fatigue', symptoms:['Bloating','Diarrhea','Abdominal pain','Fatigue','Brain fog']},
  {name:'Hashimoto\'s thyroiditis', desc:'Autoimmune · tiredness, cold, low mood', symptoms:['Fatigue','Feeling cold','Brain fog','Low mood','Dry skin']},
  {name:'Psoriasis / psoriatic arthritis', desc:'Autoimmune · skin patches, itch, joint pain', symptoms:['Skin patches','Itch','Joint pain','Morning stiffness','Nail changes']},
  {name:'Multiple sclerosis', desc:'Autoimmune · fatigue, numbness, balance', symptoms:['Fatigue','Numbness or tingling','Balance problems','Vision changes','Muscle stiffness']},
];
let onboardSelections = new Set();

function generateDemoData(){
  const conditions = [
    {id:'c1', name:'Migraine', symptoms:['Aura','Nausea','Light sensitivity','Neck pain']},
    {id:'c2', name:'Joint pain (RA)', symptoms:['Stiffness','Swelling','Reduced grip','Fatigue']}
  ];
  const meds = [{id:'m1', name:'Sumatriptan', time:'Morning'},{id:'m2', name:'Methotrexate', time:'Evening'},{id:'m3', name:'Folic acid', time:'Morning'}];
  const logs = {};
  let seed = 42;
  const rand = () => { seed = (seed*9301+49297)%233280; return seed/233280; };
  for(let i=20;i>=0;i--){
    const d = new Date(); d.setDate(d.getDate()-i);
    const ds = toDs(d);
    const dow = d.getDay();
    if(rand() < (dow===0||dow===6 ? 0.28 : 0.08)) continue;
    const sleep = Math.round((5 + rand()*4) * 10) / 10;
    const flare = (i>=4 && i<=6) ? 2.2 : 0;
    let pain = Math.round(Math.min(10, Math.max(0, (sleep < 6 ? 6.5 : 3.5) + flare + (rand()*2-1))));
    const energy = Math.round(Math.min(10, Math.max(0, 8 - pain*0.5 + (rand()*2-1))));
    const mood = Math.round(Math.min(10, Math.max(0, 7 - pain*0.35 + (rand()*2-1))));
    const s1 = conditions[0].symptoms.filter(()=> rand() < (pain>=6 ? 0.45 : 0.15));
    const s2 = conditions[1].symptoms.filter(()=> rand() < (pain>=6 ? 0.4 : 0.15));
    if(pain>=7 && !s1.includes('Aura') && rand()<0.5) s1.push('Aura');
    const medsOn = meds.filter(()=> rand() < (dow===0||dow===6 ? 0.7 : 0.92)).map(m=>m.id);
    // Sleep details so "Load demo data" also exercises the sleep card and quality chart
    const wakeMin = 360 + Math.floor(rand()*90);                     // 6:00-7:29
    const bedMin = (wakeMin - Math.round(sleep*60) + 1440) % 1440;
    const hm = m => String(Math.floor(m/60)).padStart(2,'0') + ':' + String(m%60).padStart(2,'0');
    const sleepQuality = Math.round(Math.min(10, Math.max(0, sleep*1.1 - pain*0.25 + (rand()*2-1))));
    const wokeUp = rand() < (sleep < 6 ? 0.6 : 0.2);
    logs[ds] = {pain, energy, mood, sleep, sleepLogged:true, bedtime:hm(bedMin), wakeTime:hm(wakeMin), sleepQuality, wokeUp,
                symptomsByCondition:{c1:s1, c2:s2}, medsOn, note:'', photos:[]};
  }
  const wx = {}; for(let i = 0; i < 40; i++){ const d = addDays(todayStr(), -i); wx[d] = { t: Math.round(62 + 12 * Math.sin(i / 5)), p: Math.round((1013 + 12 * Math.sin(i / 2.3)) * 10) / 10 }; }
  return {conditions, activeCondition:'c1', meds, logs, quietHours:false, opts:{ weather:true, cycle:false }, wx, visitQs:[{id:'q1',q:'Is it worth trying a different preventive medicine?',done:false},{id:'q2',q:'What should I do when a bad day starts?',done:false}]};
}

function emptyState(){ return { conditions: [], activeCondition: null, meds: [], logs: {}, quietHours: false }; }
async function loadUserState(){
  let isNew = false;
  try{
    const { data, error } = await supabaseClient.from('tracking_data').select('data').eq('user_id', currentUserId).maybeSingle();
    if(error) throw error;
    if(data && data.data && Object.keys(data.data).length) state = sanitizeState(data.data);
    else { state = emptyState(); isNew = true; }
  }catch(e){ console.error('load failed', e); state = emptyState(); isNew = true; }
  viewingDate = todayStr();
  render();
  if(isNew){ openOnboarding(); }
}
const clamp = (v, lo, hi, fallback) => {
  const n = Number(v);
  if(!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};
function sanitizeState(s){
  ['episodes','events','experiments'].forEach(k => { if(!Array.isArray(s[k])) s[k] = []; s[k] = s[k].slice(-500); });
  s.appointments = (Array.isArray(s.appointments) ? s.appointments : []).filter(a => a && typeof a.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date || '')).map(a => ({ id: a.id, date: a.date, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(a.time || '') ? a.time : '', title: String(a.title || 'Appointment').slice(0, 80), place: String(a.place || '').slice(0, 120), notes: String(a.notes || '').slice(0, 300) })).slice(-200);
  { const m = (s.medicalId && typeof s.medicalId === 'object' && !Array.isArray(s.medicalId)) ? s.medicalId : {}; const f = (k, n) => String(m[k] == null ? '' : m[k]).slice(0, n); s.medicalId = { name: f('name', 80), bloodType: f('bloodType', 10), allergies: f('allergies', 400), notes: f('notes', 600), contactName: f('contactName', 80), contactPhone: f('contactPhone', 30) }; }
  s.activities = (Array.isArray(s.activities) ? s.activities : []).filter(a => a && typeof a.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date || '')).map(a => ({ id: a.id, date: a.date, type: String(a.type || 'Other').slice(0, 30), min: Math.max(1, Math.min(1440, Math.round(Number(a.min) || 1))), effort: Math.max(1, Math.min(10, Math.round(Number(a.effort) || 1))), ...(typeof a.ex === 'string' && a.ex ? { ex: a.ex.slice(0, 40), sets: Math.max(1, Math.min(30, Math.round(Number(a.sets) || 1))), reps: Math.max(1, Math.min(200, Math.round(Number(a.reps) || 1))), ...(Number(a.wt) > 0 ? { wt: Math.min(2000, Math.round(Number(a.wt) * 10) / 10) } : {}) } : {}) })).slice(-3000);
  s.meals = (Array.isArray(s.meals) ? s.meals : []).filter(m => m && typeof m.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.date || '')).map(m => ({ id: String(m.id).slice(0, 60), date: m.date, type: ['Breakfast','Lunch','Dinner','Snack'].indexOf(m.type) >= 0 ? m.type : 'Snack', name: String(m.name || 'Meal').slice(0, 60), kcal: Math.max(0, Math.min(5000, Math.round(Number(m.kcal) || 0))), ...(m.src === 'photo' ? { src: 'photo' } : {}) })).slice(-4000);
  { const o = (s.opts && typeof s.opts === 'object' && !Array.isArray(s.opts)) ? s.opts : {}, r = (o.remind && typeof o.remind === 'object') ? o.remind : {}, tm = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || ''), mt = (r.mTimes && typeof r.mTimes === 'object') ? r.mTimes : {};
    s.opts = { weather: o.weather === true, cycle: o.cycle === true, spoons: o.spoons === true, remind: { on: r.on === true, meds: r.meds !== false, daily: tm(r.daily) ? r.daily : '20:00', mTimes: { Morning: tm(mt.Morning) ? mt.Morning : '08:00', Afternoon: tm(mt.Afternoon) ? mt.Afternoon : '13:00', Evening: tm(mt.Evening) ? mt.Evening : '20:00' } } }; }
  s.spoonBudget = Math.max(1, Math.min(50, Math.round(Number(s.spoonBudget) || 10)));
  s.visitQs = (Array.isArray(s.visitQs) ? s.visitQs : []).filter(q => q && typeof q.id === 'string' && typeof q.q === 'string' && q.q.trim()).map(q => ({ id: String(q.id).slice(0, 60), q: q.q.slice(0, 200), done: q.done === true })).slice(-60);
  { const w = (s.wx && typeof s.wx === 'object' && !Array.isArray(s.wx)) ? s.wx : {}, out = {}; Object.keys(w).sort().slice(-150).forEach(d => { const v = w[d], t = Number(v && v.t), p = Number(v && v.p); if(/^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(p) && p > 800 && p < 1100) out[d] = { t: isFinite(t) && t > -80 && t < 150 ? Math.round(t) : null, p: Math.round(p * 10) / 10 }; }); s.wx = out; }
  s.routine = sanitizeRoutine(s.routine);
  s.calGoal = Math.max(0, Math.min(10000, Math.round(Number(s.calGoal) || 0))) || 0;
  s.stepGoal = Math.max(0, Math.min(100000, Math.round(Number(s.stepGoal) || 0))) || 0;
  s.visitNotes = (Array.isArray(s.visitNotes) ? s.visitNotes : []).filter(v => v && typeof v.id === 'string').map(v => ({
    id: String(v.id).slice(0, 60), date: /^\d{4}-\d{2}-\d{2}$/.test(v.date || '') ? v.date : '', doctor: String(v.doctor || '').slice(0, 80), note: String(v.note || '').slice(0, 2000),
    seen: !!v.seen, undone: !!v.undone,
    changes: (Array.isArray(v.changes) ? v.changes : []).slice(0, 20).map(c => ({ medId: String((c && c.medId) || '').slice(0, 40), medName: String((c && c.medName) || '').slice(0, 60), from: String((c && c.from) || '').slice(0, 60), to: String((c && c.to) || '').slice(0, 60), reason: String((c && c.reason) || '').slice(0, 200), applied: !!(c && c.applied), undone: !!(c && c.undone), suggest: !!(c && c.suggest), pending: !!(c && c.pending) }))
  })).slice(-200);
  s.records = sanitizeRecords(s.records);
  s.importedDocs = (Array.isArray(s.importedDocs) ? s.importedDocs : []).filter(h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h)).slice(-500);
  s.dismissedChanges = (Array.isArray(s.dismissedChanges) ? s.dismissedChanges : []).filter(h => typeof h === 'string').map(h => h.slice(0, 120)).slice(-200);
  if(!Array.isArray(s.conditions)) s.conditions = [];
  if(!Array.isArray(s.meds)) s.meds = [];
  s.meds.forEach(m => { m.dose = typeof m.dose === 'string' ? m.dose.slice(0,60) : ''; m.refill = /^\d{4}-\d{2}-\d{2}$/.test(m.refill || '') ? m.refill : ''; const lf = (m.left === null || m.left === undefined || m.left === '') ? NaN : Number(m.left); m.left = isFinite(lf) ? Math.max(0, Math.min(9999, Math.round(lf))) : null; const pr = Number(m.per); m.per = isFinite(pr) && pr >= 1 ? Math.min(20, Math.round(pr)) : 1; });
  if(!s.logs || typeof s.logs !== 'object') s.logs = {};
  Object.keys(s.logs).forEach(ds => {
    const log = s.logs[ds];
    log.pain = clamp(log.pain, 0, 10, 5);
    log.energy = clamp(log.energy, 0, 10, 5);
    log.mood = clamp(log.mood, 0, 10, 5);
    log.sleep = clamp(log.sleep, 0, 24, 7);
    if(log.sleepSource !== undefined && log.sleepSource !== 'device') delete log.sleepSource;
    if(!log.measures || typeof log.measures !== 'object' || Array.isArray(log.measures)) log.measures = {};
    Object.keys(log.measures).forEach(k => { const v = Number(log.measures[k]); if(!isFinite(v) || v < 0 || v > (k === 'steps' ? 200000 : 10000) || !MEASURES.some(m => m.key === k)) delete log.measures[k]; else log.measures[k] = v; });
    if(!log.symptomSeverity || typeof log.symptomSeverity !== 'object' || Array.isArray(log.symptomSeverity)) log.symptomSeverity = {};
    Object.keys(log.symptomSeverity).forEach(k => { const v = parseInt(log.symptomSeverity[k], 10); if(k.length > 120 || !(v >= 1 && v <= 5)) delete log.symptomSeverity[k]; else log.symptomSeverity[k] = v; });
    if(log.touched !== undefined){ if(!log.touched || typeof log.touched !== 'object' || Array.isArray(log.touched)) log.touched = {}; ['pain','energy','mood'].forEach(k => { if(log.touched[k] !== true) delete log.touched[k]; }); }
    if(log.whoop !== undefined) delete log.whoop;
    log.triggers = Array.isArray(log.triggers) ? log.triggers.filter(t => typeof t === 'string').slice(0, 20) : [];
    if(log.foods !== undefined) log.foods = Array.isArray(log.foods) ? log.foods.filter(t => typeof t === 'string' && t.length <= 40).slice(0, 20) : [];
    const timeOk = t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
    if(!timeOk(log.bedtime)) log.bedtime = '';
    if(!timeOk(log.wakeTime)) log.wakeTime = '';
    if(log.hrReadings !== undefined){ log.hrReadings = Array.isArray(log.hrReadings) ? log.hrReadings.filter(r => r && Number(r.bpm) >= 30 && Number(r.bpm) <= 230).slice(-50).map(r => ({ t: timeOk(r.t) ? r.t : '', bpm: Math.round(Number(r.bpm)), kind: ['rest','active','other'].indexOf(r.kind) >= 0 ? r.kind : 'other' })) : []; if(!log.hrReadings.length) delete log.hrReadings; }
    log.sleepQuality = (log.sleepQuality === null || log.sleepQuality === undefined) ? null : clamp(log.sleepQuality, 0, 10, null);
    log.wokeUp = log.wokeUp === true;
    if(log.sleepLogged !== undefined && typeof log.sleepLogged !== 'boolean') delete log.sleepLogged;
    if(typeof log.note !== 'string') log.note = '';
    log.note = log.note.slice(0, 2000); // guard against runaway note length
    if(!Array.isArray(log.medsOn)) log.medsOn = [];
    if(!log.symptomsByCondition || typeof log.symptomsByCondition !== 'object') log.symptomsByCondition = {};
    if(!Array.isArray(log.photos)) log.photos = [];
    log.flare = log.flare === true;
    { const sp = Number(log.spent); if(isFinite(sp) && sp >= 0 && sp <= 99) log.spent = Math.round(sp * 2) / 2; else delete log.spent; }
    if(['spotting','light','medium','heavy'].indexOf(log.cycle) < 0) delete log.cycle;
    if(log.body !== undefined){ const b = {}; if(log.body && typeof log.body === 'object' && !Array.isArray(log.body)) Object.keys(log.body).forEach(k => { const v = parseInt(log.body[k], 10); if(/^[a-z_]{2,12}$/.test(k) && v >= 1 && v <= 3) b[k] = v; }); if(Object.keys(b).length) log.body = b; else delete log.body; }
  });
  if(s.pregnancy !== undefined){ const d = s.pregnancy && s.pregnancy.due; if(typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) s.pregnancy = { due: d }; else delete s.pregnancy; }
  return s;
}
async function persist(retries){
  retries = retries === undefined ? 2 : retries;
  if(!currentUserId) return false;
  sanitizeState(state);
  try{
    const { error } = await supabaseClient.from('tracking_data').upsert({
      user_id: currentUserId, data: state, updated_at: new Date().toISOString()
    });
    if(error) throw error;
    return true;
  }catch(e){
    console.error('save failed', e);
    const msg = String(e && e.message || e);
    const looksTransient = /failed to fetch|networkerror|timeout|rate.?limit|internal server error/i.test(msg);
    if(looksTransient && retries > 0){
      await new Promise(r => setTimeout(r, (3-retries) * 600));
      return persist(retries - 1);
    }
    if(/too large|payload|size/i.test(msg)){
      alert('Could not save — this entry is too large to store, likely from photos. Try removing one.');
    } else {
      alert('Could not save right now: ' + msg);
    }
    return false;
  }
}
async function loadDemo(){
  const hasExistingData = state.conditions.length > 0 || Object.keys(state.logs).length > 0;
  if(hasExistingData && !(await confirmDialog('Loading demo data replaces everything you\'ve tracked so far. This can\'t be undone. Continue?', true))) return;
  state = generateDemoData(); viewingDate = todayStr(); await persist(); render(); closeAccount(); switchView('log');
}

function openOnboarding(){
  onboardSelections = new Set();
  customTemplates = [];
  const el = document.getElementById('templateList');
  el.innerHTML = TEMPLATES.map((t,i)=>`<div class="template-item" id="tpl-${i}" role="button" tabindex="0" onclick="toggleTemplate(${i})"><div class="box"></div><div><div class="name">${escapeHtml(t.name)}</div><div class="desc">${escapeHtml(t.desc)}</div></div></div>`).join('');
  document.getElementById('onboardOverlay').classList.remove('hidden');
}
function closeOnboarding(){ document.getElementById('onboardOverlay').classList.add('hidden'); }
function toggleTemplate(i){
  const el = document.getElementById('tpl-'+i);
  if(onboardSelections.has(i)){ onboardSelections.delete(i); el.classList.remove('on'); el.querySelector('.box').textContent=''; }
  else { onboardSelections.add(i); el.classList.add('on'); el.querySelector('.box').textContent='✓'; }
}
let customTemplates = [];
function addCustomTemplate(){
  const inp = document.getElementById('customCondition');
  const v = inp.value.trim();
  if(!v) return;
  customTemplates.push({name:v, symptoms:[]});
  const el = document.getElementById('templateList');
  const idx = TEMPLATES.length + customTemplates.length - 1;
  el.insertAdjacentHTML('beforeend', `<div class="template-item on" id="tpl-${idx}" role="button" tabindex="0" onclick="toggleTemplate(${idx})"><div class="box">✓</div><div><div class="name">${escapeHtml(v)}</div><div class="desc">Custom condition</div></div></div>`);
  onboardSelections.add(idx);
  inp.value='';
}
async function finishOnboarding(){
  const all = TEMPLATES.concat(customTemplates);
  const chosen = [...onboardSelections].map(i=>all[i]).filter(Boolean);
  if(chosen.length===0){ alert('Pick at least one condition to track.'); return; }
  const hasExistingData = state.conditions.length > 0 || Object.keys(state.logs).length > 0;
  if(hasExistingData && !(await confirmDialog('This replaces your current tracking — every condition, log, and note you have — with a fresh setup. This can\'t be undone. Continue?', true))) return;
  const conditions = chosen.map(t => ({id:uid(), name:t.name, symptoms:[...t.symptoms]}));
  state = { conditions, activeCondition: conditions[0].id, meds: [], logs: {}, quietHours:false };
  viewingDate = todayStr();
  await persist();
  closeOnboarding();
  render();
  switchView('log');
}

function defaultLogShape(){
  const byCondition = {};
  state.conditions.forEach(c => byCondition[c.id] = []);
  // sleepLogged:false = hours not entered yet, so the placeholder 7 never counts as real data.
  // (Older logs have no sleepLogged field and are treated as logged.)
  return {pain:5,energy:5,mood:5,sleep:7,sleepLogged:false,bedtime:'',wakeTime:'',sleepQuality:null,wokeUp:false,
          symptomsByCondition:byCondition,medsOn:[],triggers:[],measures:{},symptomSeverity:{},touched:{},note:'',photos:[]};
}
function normalizeLog(log){
  if(!log.symptomsByCondition) log.symptomsByCondition = {};
  state.conditions.forEach(c => { if(!log.symptomsByCondition[c.id]) log.symptomsByCondition[c.id] = []; });
  if(!log.photos) log.photos = [];
  if(!log.symptomSeverity) log.symptomSeverity = {};
  if(!Array.isArray(log.triggers)) log.triggers = [];
  if(!log.measures || typeof log.measures !== 'object' || Array.isArray(log.measures)) log.measures = {};
  if(log.note===undefined) log.note = '';
  if(log.bedtime===undefined) log.bedtime = '';
  if(log.wakeTime===undefined) log.wakeTime = '';
  if(log.sleepQuality===undefined) log.sleepQuality = null;
  if(log.wokeUp===undefined) log.wokeUp = false;
  return log;
}
function hasSleep(log){ return !!log && log.sleepLogged !== false && typeof log.sleep === 'number'; }
// Read-only: for rendering/reports. Never writes to state.logs, so browsing past
// days doesn't fabricate entries the user never actually made.
function peekLog(ds){ return state.logs[ds] ? normalizeLog(state.logs[ds]) : defaultLogShape(); }
// Materializes a real record. Only call this from an actual edit action.
function ensureLog(ds){
  if(!state.logs[ds]) state.logs[ds] = defaultLogShape();
  return normalizeLog(state.logs[ds]);
}
function currentLog(){ return peekLog(viewingDate); }

let autosaveTimer = null;
let persistInFlight = false;
let persistQueued = false;
function scheduleAutosave(){
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(runAutosave, 900);
}
async function runAutosave(){
  if(persistInFlight){ persistQueued = true; return; }
  persistInFlight = true;
  await persist();
  persistInFlight = false;
  renderRibbon(); renderStatStrip();
  document.getElementById('deleteEntryBtn').style.display = state.logs[viewingDate] ? 'block' : 'none';
  if(persistQueued){ persistQueued = false; scheduleAutosave(); }
}
function shiftDay(delta){
  const d = parseDate(viewingDate);
  d.setDate(d.getDate()+delta);
  const ds = toDs(d);
  if(ds > todayStr()) return;
  viewingDate = ds;
  renderLogView();
  renderRibbon();
}

const SLIDERS = [
  {key:'pain', label:'Pain', max:10, icon:'●'},{key:'energy', label:'Energy', max:10, icon:'◆'},
  {key:'mood', label:'Mood', max:10, icon:'◐'}
];

/* ---------- sleep card: bedtime + wake time -> hours, quality, night wakings ---------- */
function computeSleepHours(bed, wake){
  if(!bed || !wake) return null;
  const [bh, bm] = bed.split(':').map(Number);
  const [wh, wm] = wake.split(':').map(Number);
  let mins = (wh*60 + wm) - (bh*60 + bm);
  if(mins < 0) mins += 24*60;     // crossed midnight, e.g. 23:30 -> 07:00
  if(mins === 0) return null;     // identical times are ambiguous, so don't guess
  return Math.round(mins/60*10)/10;
}
function renderSleepCard(){
  if(!document.getElementById('sleepCard')) return; // sleep is entered on Check in now
  const log = currentLog();
  const q = log.sleepQuality;
  const pct = q === null ? 50 : (q/10*100).toFixed(0);
  document.getElementById('sleepCard').innerHTML = `
    <div class="sleep-times">
      <div><label class="field-label" for="sleepBed">Bedtime</label><input type="time" id="sleepBed" class="sleep-input" value="${escapeHtml(log.bedtime)}" oninput="updateSleepTimes()" onchange="updateSleepTimes()"></div>
      <div><label class="field-label" for="sleepWake">Wake time</label><input type="time" id="sleepWake" class="sleep-input" value="${escapeHtml(log.wakeTime)}" oninput="updateSleepTimes()" onchange="updateSleepTimes()"></div>
    </div>
    <div class="sleep-hours"><span class="val" id="sleepHoursDisplay" style="min-width:0;">${hasSleep(log) ? (Math.round(log.sleep*10)/10) + ' hrs' : '—'}</span><span id="sleepHoursNote">${hasSleep(log) ? (log.bedtime && log.wakeTime ? 'calculated from your times' : 'earlier entry — set times to recalculate') : 'Enter bedtime and wake time'}</span></div>
    <div class="slider-block" style="margin-top:18px;">
      <div class="row"><label>Sleep quality</label><span style="display:flex;align-items:center;gap:8px;"><button type="button" class="reset-btn" id="sleepQualityClear" aria-label="Clear sleep quality rating" onclick="clearSleepQuality()" style="display:${q === null ? 'none' : 'inline'};">clear</button><span class="val" id="sleepQualityVal">${q === null ? '–' : q}</span></span></div>
      <input type="range" min="0" max="10" value="${q === null ? 5 : q}" aria-label="Sleep quality, 0 to 10"
        style="background:linear-gradient(to right, var(--juniper) ${pct}%, var(--line) ${pct}%)"
        oninput="updateSleepQuality(this.value, this)">
    </div>
    <div class="chip-row" style="margin-top:14px;">
      <div class="chip ${log.wokeUp ? 'on' : ''}" id="wokeChip" role="button" tabindex="0" aria-pressed="${log.wokeUp}" onclick="toggleWokeUp()">Woke up during the night</div>
    </div>`;
}
function updateSleepTimes(){
  const bed = document.getElementById('sleepBed').value;
  const wake = document.getElementById('sleepWake').value;
  const log = ensureLog(viewingDate);
  const hadTimes = !!(log.bedtime || log.wakeTime);
  log.bedtime = bed;
  log.wakeTime = wake;
  const hrs = computeSleepHours(bed, wake);
  if(hrs !== null){
    log.sleep = hrs;
    log.sleepLogged = true;
    delete log.sleepSource;
  } else if(hadTimes){
    // The times behind the old number no longer give a valid duration (cleared,
    // half-entered, or identical), so don't keep showing a stale value.
    log.sleep = 7;
    log.sleepLogged = false;
  }
  document.getElementById('sleepHoursDisplay').textContent = hasSleep(log) ? (Math.round(log.sleep*10)/10) + ' hrs' : '—';
  document.getElementById('sleepHoursNote').textContent = hasSleep(log) ? (log.bedtime && log.wakeTime ? 'calculated from your times' : 'earlier entry — set times to recalculate') : 'Enter bedtime and wake time';
  renderStatStrip();
  scheduleAutosave();
  refreshSleepChart();
}
function updateSleepQuality(value, el){
  const log = ensureLog(viewingDate);
  log.sleepQuality = Number(value);
  document.getElementById('sleepQualityVal').textContent = value;
  document.getElementById('sleepQualityClear').style.display = 'inline';
  const pct = (value/10*100).toFixed(0);
  el.style.background = `linear-gradient(to right, var(--juniper) ${pct}%, var(--line) ${pct}%)`;
  scheduleAutosave();
  refreshSleepChart();
}
function clearSleepQuality(){
  const log = ensureLog(viewingDate);
  log.sleepQuality = null;
  renderSleepCard();
  renderStatStrip();
  scheduleAutosave();
  refreshSleepChart();
}
function toggleWokeUp(){
  const log = ensureLog(viewingDate);
  log.wokeUp = !log.wokeUp;
  const chip = document.getElementById('wokeChip');
  chip.classList.toggle('on', log.wokeUp);
  chip.setAttribute('aria-pressed', String(log.wokeUp));
  scheduleAutosave();
  refreshSleepChart();
}
function renderSliders(){
  const log = currentLog();
  const el = document.getElementById('sliders'); if(!el) return;
  el.innerHTML = SLIDERS.map(s => {
    const pct = (log[s.key]/s.max*100).toFixed(0);
    return `<div class="slider-block"><div class="row"><label>${s.icon} ${s.label}</label><span class="val" id="val-${s.key}">${log[s.key]}</span></div><input type="range" min="0" max="${s.max}" value="${log[s.key]}" aria-label="${s.label}, 0 to ${s.max}" style="background:linear-gradient(to right, var(--juniper) ${pct}%, var(--line) ${pct}%)" oninput="updateSlider('${s.key}', this.value, this)"></div>`;
  }).join('');
}
function updateSlider(key, value, el){
  const lg = ensureLog(viewingDate); lg[key] = Number(value); if(lg.touched !== undefined) lg.touched[key] = true;
  document.getElementById('val-'+key).textContent = value;
  const spec = SLIDERS.find(s=>s.key===key);
  const pct = (value/spec.max*100).toFixed(0);
  if(el) el.style.background = `linear-gradient(to right, var(--juniper) ${pct}%, var(--line) ${pct}%)`;
  renderStatStrip();
  scheduleAutosave();
}

function renderCondTabs(){
  const el = document.getElementById('condTabs');
  el.innerHTML = state.conditions.map(c => `<div class="cond-tab ${c.id===state.activeCondition?'on':''}" role="button" tabindex="0" onclick="setActiveCondition('${c.id}')">${escapeHtml(c.name)}</div>`).join('') + `<div class="cond-tab add" role="button" tabindex="0" onclick="toggleAddCondRow()">+ condition</div>`;
}
function setActiveCondition(id){ state.activeCondition = id; renderCondTabs(); renderSymptomChips(); }
function toggleAddCondRow(){
  const row = document.getElementById('addCondRow');
  row.classList.toggle('hidden');
  if(!row.classList.contains('hidden')) document.getElementById('newConditionName').focus();
}
function confirmAddCondition(){
  const inp = document.getElementById('newConditionName');
  const name = inp.value.trim();
  if(!name) return;
  const c = {id:uid(), name, symptoms:[]};
  state.conditions.push(c);
  state.activeCondition = c.id;
  Object.keys(state.logs).forEach(ds=>{ if(!state.logs[ds].symptomsByCondition) state.logs[ds].symptomsByCondition={}; state.logs[ds].symptomsByCondition[c.id]=[]; });
  inp.value = '';
  document.getElementById('addCondRow').classList.add('hidden');
  renderCondTabs(); renderSymptomChips();
  scheduleAutosave();
}
const SYMPTOM_DESCRIPTIONS = {
  'aura': 'A visual or sensory disturbance — flashing lights, blind spots, or tingling — that can occur before or during a migraine.',
  'nausea': 'A queasy stomach feeling, often with an urge to vomit.',
  'light sensitivity': 'Discomfort or pain when exposed to bright light (photophobia).',
  'neck pain': 'Soreness or stiffness in the neck, often linked to tension or migraine.',
  'stiffness': 'Reduced ease of movement in a joint, often worse after rest or first thing in the morning.',
  'swelling': 'Visible puffiness or fluid buildup around a joint.',
  'reduced grip': 'Weaker or less steady grip strength than usual.',
  'fatigue': 'Persistent tiredness that isn\'t relieved by rest.',
  'bloating': 'A feeling of fullness or swelling in the abdomen.',
  'cramping': 'Sudden, tight muscle contractions, often in the abdomen.',
  'urgency': 'A sudden, strong need to use the bathroom.',
  'racing thoughts': 'Fast-moving, hard-to-control thoughts.',
  'low motivation': 'Reduced drive or interest in usual activities.',
  'irritability': 'Feeling easily annoyed or agitated.',
  'shakiness': 'Trembling, often linked to low blood sugar.',
  'thirst': 'Unusual or excessive thirst.',
  'blurred vision': 'Vision that\'s out of focus or hazy.'
};
function symptomTooltip(s){
  return SYMPTOM_DESCRIPTIONS[s.toLowerCase()] || 'Tap to mark this symptom present today.';
}
function renderSymptomChips(){
  const cond = state.conditions.find(c=>c.id===state.activeCondition);
  document.getElementById('symptomCondName').textContent = cond ? cond.name : '';
  const log = currentLog();
  const on = log.symptomsByCondition[state.activeCondition] || [];
  const el = document.getElementById('symptomChips');
  el.innerHTML = (cond ? cond.symptoms : []).map(s => `<div class="chip ${on.includes(s)?'on':''}" role="button" tabindex="0" data-symptom="${escapeHtml(s)}" title="${escapeHtml(symptomTooltip(s))}">${escapeHtml(s)}</div>`).join('') || '<span class="empty" style="padding:0;text-align:left;"><span class="empty-icon">🌱</span>Nothing added yet — tap below to start tracking what matters for this condition.</span>';
}
function toggleSymptom(s){
  if(!state.activeCondition) return;
  const log = ensureLog(viewingDate);
  const arr = log.symptomsByCondition[state.activeCondition];
  const i = arr.indexOf(s);
  if(i>-1) arr.splice(i,1); else arr.push(s);
  renderSymptomChips();
  scheduleAutosave();
}
function addSymptom(){
  const inp = document.getElementById('newSymptom');
  const v = inp.value.trim();
  const cond = state.conditions.find(c=>c.id===state.activeCondition);
  if(v && cond && !cond.symptoms.includes(v)){ cond.symptoms.push(v); inp.value=''; renderSymptomChips(); scheduleAutosave(); }
}

function renderMedGroups(){
  const log = currentLog();
  const el = document.getElementById('medGroups');
  try{ renderLogSummary(); }catch(e){}
  if(!el) return;
  const slots = ['Morning','Afternoon','Evening'];
  el.innerHTML = slots.map(slot => {
    const meds = state.meds.filter(m=>m.time===slot);
    if(meds.length===0) return '';
    return `<div class="med-group-label">${slot} · ${meds.length} item${meds.length===1?'':'s'}</div>` + meds.map(m => `<div class="med-item"><span>${escapeHtml(m.name)}</span><div style="display:flex;align-items:center;gap:10px;"><div class="check ${log.medsOn.includes(m.id)?'on':''}" role="button" tabindex="0" aria-label="Mark ${escapeHtml(m.name)} taken" onclick="toggleMed('${m.id}')">✓</div><span role="button" tabindex="0" aria-label="Remove ${escapeHtml(m.name)}" onclick="removeMed('${m.id}')" style="color:var(--ink-faint);cursor:pointer;font-size:15px;">✕</span></div></div>`).join('');
  }).join('') || '<span class="empty" style="padding:0;text-align:left;"><span class="empty-icon">💊</span>No medications yet — add one below whenever you\'re ready.</span>';
  const qt = document.getElementById('quietToggle'); if(qt){ qt.classList.toggle('on', !!state.quietHours); qt.setAttribute('aria-checked', String(!!state.quietHours)); }
}
function toggleMed(id){
  const log = ensureLog(viewingDate);
  const i = log.medsOn.indexOf(id);
  const md = state.meds.find(m => m.id === id);
  if(i>-1) log.medsOn.splice(i,1); else log.medsOn.push(id);
  if(md && md.left != null && viewingDate === todayStr()){ md.left = Math.max(0, md.left + (i>-1 ? 1 : -1) * (md.per || 1)); }   // pills left follows today's ticks
  renderMedGroups();
  renderStatStrip();
  scheduleAutosave();
}
async function removeMed(id){
  const med = state.meds.find(m=>m.id===id);
  if(!med) return;
  if(!(await confirmDialog(`Remove "${med.name}" from your medications? This won't delete past logged doses, just the med itself going forward.`, true))) return;
  state.meds = state.meds.filter(m=>m.id!==id);
  renderMedGroups();
  renderStatStrip();
  scheduleAutosave();
}
function addMed(nameId, timeId){
  const nameInp = document.getElementById(nameId || 'newMedName');
  const timeSel = document.getElementById(timeId || 'newMedTime');
  const v = nameInp.value.trim();
  if(!v) return;
  state.meds.push({id:uid(), name:v, time:timeSel.value, dose:'', refill:'', left:null, per:1});
  nameInp.value='';
  renderMedGroups();
  scheduleAutosave();
}
function toggleQuiet(){ state.quietHours = !state.quietHours; renderMedGroups(); scheduleAutosave(); }

function updateNote(v){ ensureLog(viewingDate).note = v; scheduleAutosave(); }
/* photos live in Supabase Storage (old inline photos still display) */
const photoUrlCache = {};
async function resolvePhotoUrl(ref){
  if(!ref.startsWith('sb:')) return ref;
  const path = ref.slice(3);
  const hit = photoUrlCache[path];
  if(hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await supabaseClient.storage.from('log-photos').createSignedUrl(path, 3600);
  if(error || !data) return '';
  photoUrlCache[path] = { url: data.signedUrl, exp: Date.now() + 3300 * 1000 };
  return data.signedUrl;
}
async function hydratePhotos(){
  for(const img of document.querySelectorAll('#photoRow img[data-ref]')){
    const url = await resolvePhotoUrl(img.dataset.ref);
    if(url) img.src = url;
  }
}
async function deleteAllMyPhotos(){
  try{
    const bucket = supabaseClient.storage.from('log-photos');
    const { data: files } = await bucket.list(currentUserId, { limit: 1000 });
    if(files && files.length) await bucket.remove(files.map(f => currentUserId + '/' + f.name));
  }catch(e){ console.error(e); }
}
function renderNotePhotos(){
  document.getElementById('noteField').value = currentLog().note || '';
  const el = document.getElementById('photoRow');
  const photos = currentLog().photos || [];
  el.innerHTML = photos.map((src,i)=>`<div class="photo-thumb-wrap"><img class="photo-thumb" data-ref="${escapeHtml(src)}" alt="Attached photo"><div class="photo-remove" role="button" tabindex="0" aria-label="Remove photo" onclick="removePhoto(${i})">✕</div></div>`).join('') + (photos.length<3 ? `<div class="photo-add" role="button" tabindex="0" aria-label="Add photo" onclick="document.getElementById('photoInput').click()">+</div>` : '');
  hydratePhotos();
  renderTriggers(); renderLogExtras();
}
async function removePhoto(i){
  const ref = ensureLog(viewingDate).photos.splice(i, 1)[0];
  renderNotePhotos(); scheduleAutosave();
  if(ref && ref.startsWith('sb:')){
    try{ await supabaseClient.storage.from('log-photos').remove([ref.slice(3)]); }catch(e){}
  }
}
function handlePhoto(ev){
  const file = ev.target.files[0];
  if(!file) return;
  const targetDate = viewingDate; // the day could change before the image finishes loading
  const img = new Image();
  const reader = new FileReader();
  reader.onload = e => {
    img.onload = () => {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = img.width * scale; canvas.height = img.height * scale;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(async blob => {
        if(!blob){ alert('Could not process that image.'); return; }
        const path = currentUserId + '/' + targetDate + '-' + uid() + '.jpg';
        const { error } = await supabaseClient.storage.from('log-photos').upload(path, blob, { contentType: 'image/jpeg' });
        if(error){ alert('Could not upload the photo: ' + error.message); return; }
        ensureLog(targetDate).photos.push('sb:' + path);
        renderNotePhotos(); scheduleAutosave();
      }, 'image/jpeg', 0.8);
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
  ev.target.value = '';
}

async function saveToday(btn){
  clearTimeout(autosaveTimer);
  const ok = await persist();
  renderRibbon(); renderStatStrip();
  if(ok){ switchView('home'); showToast('Saved ✓'); try{ checkStreakCelebration(); }catch(e){} return; }
  const original = btn.textContent;
  btn.textContent = "Save failed — try again";
  setTimeout(()=>{btn.textContent = original;}, 2500);
}
let toastTimer = null;
function showToast(msg){
  const t = document.getElementById('toast'); if(!t) return;
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>t.classList.remove('show'), 4000);
}

function lastNDays(n){
  const arr = [];
  for(let i=n-1;i>=0;i--){ const d=new Date(); d.setDate(d.getDate()-i); const ds=toDs(d); arr.push({ds, log: gateLog(state.logs[ds]), d}); }
  return arr;
}
function renderStatStrip(){
  const data = lastNDays(14).filter(d=>d.log);
  const el = document.getElementById('statStrip');
  if(data.length===0){ el.innerHTML=''; return; }
  const avgPain = (data.reduce((a,d)=>a+d.log.pain,0)/data.length).toFixed(1);
  const streak = streakNow();
  const dosesTaken = data.reduce((sum,d)=>sum+d.log.medsOn.filter(id=>state.meds.some(m=>m.id===id)).length, 0);
  const dosesScheduled = state.meds.length * data.length;
  const adherence = dosesScheduled ? Math.round(dosesTaken/dosesScheduled*100) : 0;
  el.innerHTML = `<div class="stat ${avgPain>=6?'warn':''}"><div class="num">${avgPain}</div><div class="lbl">avg pain (14d)</div></div><div class="stat"><div class="num">${streak}</div><div class="lbl">day streak</div></div><div class="stat"><div class="num">${dosesScheduled ? adherence+'%' : '—'}</div><div class="lbl">med adherence</div></div>`;
}

function dayScore(log){
  if(!log) return null;
  const on = k => log.touched === undefined || (log.touched && log.touched[k]);
  const parts = [];
  if(on('pain')) parts.push(10 - (+log.pain || 0)); if(on('energy')) parts.push(+log.energy || 0); if(on('mood')) parts.push(+log.mood || 0);
  return parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : null;
}
function dayBand(sc){ return sc === null ? 'e' : sc >= 6.5 ? 'g' : sc >= 4 ? 'm' : 'f'; }
function renderRibbon(){
  const el = document.getElementById('ribbon'); if(!el) return;
  const days = lastNDays(14), today = todayStr(), count = { g: 0, m: 0, f: 0 };
  const word = { g: 'good day', m: 'mixed day', f: 'flare', e: 'nothing logged' };
  el.innerHTML = days.map(({ds,log,d}, n) => {
    const sc = dayScore(log), band = dayBand(sc); if(band !== 'e') count[band]++;
    const parts = log && sc !== null ? ['pain','energy','mood'].filter(k => log.touched === undefined || log.touched[k]).map(k => k + ' ' + log[k]) : [];
    const tip = dateLabel(d) + ': ' + word[band] + (parts.length ? ' (' + parts.join(', ') + ')' : '');
    const h = sc === null ? 0 : Math.round(22 + sc * 7.8);
    return '<button type="button" class="col ' + (ds === viewingDate ? 'viewing ' : '') + (ds === today ? 'today' : '') + '" onclick="jumpToDay(\'' + ds + '\')" aria-label="' + escapeHtml(tip) + '" title="' + escapeHtml(tip) + '">'
      + '<span class="day ' + band + '">' + (sc === null ? '' : '<i style="height:' + h + '%;--n:' + n + '"></i>') + '</span><span class="wd" aria-hidden="true">' + WD[d.getDay()].slice(0, 1) + '</span></button>';
  }).join('');
  const f = document.getElementById('ribbonFoot');
  if(f){
    const tot = count.g + count.m + count.f;
    f.innerHTML = !tot ? 'Check in and each day fills in with a colour: green for good, amber for mixed, red for a flare.'
      : '<b>' + count.g + ' good</b>, ' + count.m + ' mixed and ' + count.f + ' flare day' + (count.f === 1 ? '' : 's') + ' in the last two weeks. Tap a day to see it.';
  }
}
function jumpToDay(ds){ viewingDate = ds; renderLogView(); renderRibbon(); switchView('log'); }

function lineChart(data, key, max, color){
  const pts = data.filter(d=>d.log);
  if(pts.length < 2) return '<div class="empty"><span class="empty-icon">📈</span>A few more days of logging and your trend line will show up here.</div>';
  const w=460,h=130,padL=26,padR=8,padT=10,padB=18;
  const innerW=w-padL-padR, innerH=h-padT-padB;
  const stepX = innerW/(data.length-1);
  const gridY=[0,0.5,1].map(f=>padT+innerH*(1-f));
  const gridLines = gridY.map(y=>`<line class="chart-grid" x1="${padL}" x2="${w-padR}" y1="${y}" y2="${y}"/>`).join('');
  const gridLabels = [0,Math.round(max/2),max].map((v,idx)=>`<text class="chart-axis" x="0" y="${gridY[idx]+3}">${v}</text>`).join('');
  const coords = data.map((d,i)=>({x:padL+i*stepX, v: d.log ? d.log[key] : null}));
  const known = coords.filter(c=>c.v!==null);
  const path = known.map((c,i)=>{ const y=padT+innerH-(c.v/max)*innerH; return (i===0?'M':'L')+c.x.toFixed(1)+','+y.toFixed(1); }).join(' ');
  const areaPath = path + ` L${known[known.length-1].x.toFixed(1)},${padT+innerH} L${known[0].x.toFixed(1)},${padT+innerH} Z`;
  const dots = known.map(c=>{ const y=padT+innerH-(c.v/max)*innerH; return `<circle cx="${c.x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2" fill="${color}"/>`; }).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}">${gridLines}${gridLabels}<path d="${areaPath}" fill="${color}" opacity="0.08"/><path d="${path}" fill="none" stroke="${color}" stroke-width="2.2"/>${dots}</svg>`;
}
function renderTrends(){
  const data = lastNDays(trendRange);
  const cs = getComputedStyle(document.documentElement);
  const berry = cs.getPropertyValue('--berry').trim() || '#8C4A5D';
  const juniper = cs.getPropertyValue('--juniper').trim() || '#2D6E68';
  const gold = cs.getPropertyValue('--gold').trim() || '#B8860B';
  // Only plot nights where sleep was actually entered (not the placeholder default)
  const sleepData = data.map(d => ({...d, log: hasSleep(d.log) ? d.log : null}));
  const sleepHrs = sleepData.filter(d=>d.log).map(d=>d.log.sleep);
  const sleepMax = Math.max(12, Math.ceil(Math.max.apply(null, sleepHrs.concat([0]))));
  const qualityData = data.map(d => ({...d, log: (d.log && d.log.sleepQuality !== null && d.log.sleepQuality !== undefined) ? d.log : null}));
  document.getElementById('severityChart').innerHTML = lineChart(data,'pain',10,berry);
  window.__sleepSets = { hours: lineChart(sleepData,'sleep',sleepMax,juniper), quality: lineChart(qualityData,'sleepQuality',10,gold) };
  drawSleepChart();
  document.getElementById('correlations').innerHTML = buildCorrelations(data);
  renderTriggerInsights(data); try{ renderRecordInsights(); }catch(e){} renderCalendar(); renderRangePills(); renderMeasureSummary(data); renderExperiments(); renderTimeline(); renderEffortCard(data); renderJournalCard();
}
function updateSleepDayLabel(){
  const el = document.getElementById('sleepDayLbl'); if(!el) return;
  el.textContent = viewingDate === todayStr() ? 'Today' : parseDate(viewingDate).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
function shiftSleepDay(n){
  const before = viewingDate; shiftDay(n);
  if(viewingDate !== before){ renderSleepCard(); updateSleepDayLabel(); renderTrends(); }
}
function refreshSleepChart(){ const v = document.getElementById('view-trends'); if(v && v.classList.contains('active')) renderTrends(); }
let sleepChartMode = 'hours';
function drawSleepChart(){
  const el = document.getElementById('sleepChart'); if(!el || !window.__sleepSets) return;
  el.innerHTML = window.__sleepSets[sleepChartMode];
  const sub = document.getElementById('sleepChartSub'); if(sub) sub.textContent = sleepChartMode === 'hours' ? 'hours per night (yours)' : sleepChartMode === 'quality' ? 'your own 0–10 rating' : 'hours per night (yours)';
  [['hours','sleepTabHours'],['quality','sleepTabQuality']].forEach(([m,id]) => { const b = document.getElementById(id); if(b){ b.classList.toggle('on', m === sleepChartMode); b.setAttribute('aria-selected', String(m === sleepChartMode)); } });
}
function setSleepChart(m){ sleepChartMode = m; drawSleepChart(); }
function buildCorrelations(data){
  const pts = data.filter(d=>d.log);
  if(pts.length < Math.min(10, Math.ceil(data.length*0.7))) return '<div class="empty"><span class="empty-icon">🔍</span>Keep logging — with this little data, any pattern shown would likely just be noise. Check back after a couple of weeks.</div>';
  const avg = arr => arr.reduce((a,b)=>a+b,0)/arr.length;
  const sleepPts = pts.filter(p=>hasSleep(p.log));
  const lowSleep = sleepPts.filter(p=>p.log.sleep<6).map(p=>p.log.pain);
  const highSleep = sleepPts.filter(p=>p.log.sleep>=6).map(p=>p.log.pain);
  let html='';
  let flagged = false;
  if(lowSleep.length>=4 && highSleep.length>=4){
    const diff = avg(lowSleep)-avg(highSleep);
    if(Math.abs(diff)>=2){
      flagged = true;
      html += `<div class="flag"><b>Sleep and pain often co-occur —</b> on nights under 6 hrs of sleep, pain averaged ${avg(lowSleep).toFixed(1)}/10, vs ${avg(highSleep).toFixed(1)}/10 on better-slept nights. This is a correlation, not a direction — pain can disrupt sleep just as easily as poor sleep can worsen pain. Worth raising with a provider, not treating as settled.</div>`;
    }
  }
  html += `<div class="good"><b>Logging streak —</b> <span class="streak">${pts.length} of the last ${data.length} days</span> logged. The more consistent this is, the more this section can actually tell you.</div>`;
  if(!flagged){
    html += sleepPts.length < 8
      ? `<div class="neutral">Add bedtime and wake time on more nights (${sleepPts.length} so far) and this will start comparing your sleep with your pain.</div>`
      : `<div class="neutral">No sleep/pain co-occurrence strong enough to flag yet — that's useful to know too.</div>`;
  }
  return html;
}

function renderReport(){
  const data = lastNDays(trendRange);
  renderRangePills();
  const qBox = document.getElementById('reportQuestions');
  if(qBox && document.activeElement !== qBox) qBox.value = state.reportQuestions || '';
  const pts = data.filter(d=>d.log);
  const el = document.getElementById('reportBody');
  document.getElementById('reportRange').textContent = pts.length ? `${dateLabel(data[0].d)} – ${dateLabel(data[data.length-1].d)}` : '';
  if(pts.length===0){ el.innerHTML = '<div class="empty"><span class="empty-icon">📋</span>Once you\'ve logged a few days, your visit report will be ready here.</div>'; return; }
  const avg = arr => (arr.reduce((a,b)=>a+b,0)/arr.length).toFixed(1);
  const sleepPts = pts.filter(p=>hasSleep(p.log));
  const painVals = pts.map(p=>p.log.pain), sleepVals = sleepPts.map(p=>p.log.sleep);
  const qualityVals = pts.filter(p=>p.log.sleepQuality !== null && p.log.sleepQuality !== undefined).map(p=>p.log.sleepQuality);
  const wokeNights = pts.filter(p=>p.log.wokeUp).length;
  const sleepParts = [];
  if(sleepVals.length) sleepParts.push(`Sleep averaged ${avg(sleepVals)} hrs across ${sleepVals.length} logged night${sleepVals.length===1?'':'s'}.`);
  if(qualityVals.length) sleepParts.push(`Self-rated sleep quality averaged ${avg(qualityVals)}/10.`);
  if(wokeNights) sleepParts.push(`Woke during the night on ${wokeNights} night${wokeNights===1?'':'s'}.`);
  const sleepSentence = sleepParts.length ? ' ' + sleepParts.join(' ') : '';
  const highPainDays = pts.filter(p=>p.log.pain>=7).length;
  const dosesTaken = pts.reduce((sum,p)=>sum+p.log.medsOn.filter(id=>state.meds.some(m=>m.id===id)).length, 0);
  const dosesScheduled = state.meds.length * pts.length;
  const medAdherencePct = dosesScheduled ? Math.round(dosesTaken/dosesScheduled*100) : 0;
  const symptomCounts = {};
  pts.forEach(p=> state.conditions.forEach(c => ((p.log.symptomsByCondition||{})[c.id]||[]).forEach(s=> symptomCounts[s]=(symptomCounts[s]||0)+1)));
  const topSymptoms = Object.entries(symptomCounts).sort((a,b)=>b[1]-a[1]).slice(0,3);
  const notesCount = pts.filter(p=>p.log.note && p.log.note.trim()).length;
  const worth = [];
  if(highPainDays>=3) worth.push(`Pain hit 7+ on ${highPainDays} separate days — worth flagging if that's new or worsening.`);
  const lowSleepPain = sleepPts.filter(p=>p.log.sleep<6);
  if(lowSleepPain.length>=3) worth.push(`Sleep dipped under 6 hrs on ${lowSleepPain.length} days — may be worth discussing whether it tracks with symptoms.`);
  if(state.meds.length && medAdherencePct < 80) worth.push(`Medication doses were only logged as taken ${medAdherencePct}% of scheduled times — worth mentioning any barriers to a consistent routine.`);
  const sevMap = {}; pts.forEach(p => Object.keys(p.log.symptomSeverity || {}).forEach(k => { const nm = k.split('|').slice(1).join('|'); (sevMap[nm] = sevMap[nm] || []).push(p.log.symptomSeverity[k]); }));
  const topSev = Object.entries(sevMap).map(([n,v]) => [n, v.reduce((a,b)=>a+b,0)/v.length, v.length]).sort((a,b)=>b[1]-a[1]).slice(0,4);
  const sevBlock = topSev.length ? '<div class="report-block"><h3>Symptom severity (1–5)</h3><p>' + topSev.map(([n,a,c]) => escapeHtml(n) + ' averaged ' + a.toFixed(1) + ' over ' + c + ' days').join('; ') + '.</p></div>' : '';
  const effDays = pts.map(p => effortScore(p.ds)), rdDays = pts.map(p => readiness(p.ds)).filter(x => x !== null), slDays = pts.map(p => sleepScoreOf(p.log)).filter(x => x !== null);
  const avgOf = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null;
  const scoreBlock = (rdDays.length || slDays.length || effDays.some(x => x)) ? '<div class="report-block"><h3>Effort, readiness and sleep (estimates, 0–100)</h3><p>' + [rdDays.length ? 'Average readiness ' + avgOf(rdDays) : '', slDays.length ? 'average sleep score ' + avgOf(slDays) : '', effDays.some(x => x) ? 'average effort on active days ' + avgOf(effDays.filter(x => x)) + ', highest ' + Math.max(...effDays) : ''].filter(Boolean).join('; ') + '.</p></div>' : '';
  const medBlock = state.meds.length ? '<div class="report-block"><h3>Medications</h3><p>' + state.meds.map(m => escapeHtml(m.name) + ' (' + escapeHtml(m.time) + '): taken on ' + pts.filter(p=>p.log.medsOn.includes(m.id)).length + ' of ' + pts.length + ' logged days').join('; ') + '.</p></div>' : '';
  const trigCounts = {}; pts.forEach(p => (p.log.triggers||[]).forEach(t => trigCounts[t] = (trigCounts[t]||0) + 1));
  const topTrig = Object.entries(trigCounts).sort((a,b)=>b[1]-a[1]).slice(0,4);
  const trigBlock = topTrig.length ? '<div class="report-block"><h3>Possible triggers noted</h3><p>' + topTrig.map(([t,c]) => escapeHtml(t) + ' (' + c + ' days)').join(', ') + '.</p></div>' : '';
  el.innerHTML = `
    <div class="report-block"><h3>Tracking</h3><p>${state.conditions.map(c=>escapeHtml(c.name)).join(', ') || 'No conditions set up yet'} · ${pts.length} of the last ${data.length} days logged${notesCount?`, with notes on ${notesCount} of them`:''}.</p></div>
    <div class="report-block"><h3>Summary</h3><p>Average pain ${avg(painVals)}/10. Pain reached 7+ on ${highPainDays} day${highPainDays===1?'':'s'}.${sleepSentence}${state.meds.length?` Medication doses were logged as taken ${medAdherencePct}% of scheduled times.`:''}</p></div>
    <div class="report-block"><h3>Most frequent symptoms</h3><p>${topSymptoms.length ? topSymptoms.map(([s,c])=>`${escapeHtml(s)} (${c} days)`).join(', ') : 'None logged this period.'}</p></div>
    ${medBlock}${recordReportBlock(data)}${trigBlock}${sevBlock}${scoreBlock}<div class="report-block"><h3>Worth discussing</h3><p>${worth.length ? worth.join(' ') : "Nothing stands out sharply this period — that itself is worth telling your provider."}</p></div>`;
}

// What the health record says, next to the patient's own tracking: allergies, conditions, labs, med changes and notes in this period.
function recordReportBlock(data){
  const r = state.records || {}, from = data.length ? data[0].ds : todayStr(), to = data.length ? data[data.length - 1].ds : todayStr();
  const parts = [];
  if((r.allergies || []).length) parts.push('<p><b>Allergies on file:</b> ' + r.allergies.map(a => escapeHtml(a.name) + (a.reaction ? ' (' + escapeHtml(a.reaction) + ')' : '')).join(', ') + '.</p>');
  const active = (r.conditions || []).filter(c => c.status === 'active');
  if(active.length) parts.push('<p><b>Conditions on file:</b> ' + active.map(c => escapeHtml(c.name)).join(', ') + '.</p>');
  // labs: every test with a result in the last 6 months, latest value, previous value, flag
  const sixMo = new Date(Date.now() - 183 * 86400000).toISOString().slice(0, 10);
  const recent = labGroups().filter(xs => xs[xs.length - 1].date >= sixMo).slice(0, 10);
  if(recent.length) parts.push('<p><b>Recent lab results:</b></p><ul class="report-labs">' + recent.map(xs => { const l = xs[xs.length - 1], p = xs.length > 1 ? xs[xs.length - 2] : null;
    return '<li>' + escapeHtml(l.name) + ': <b>' + escapeHtml(l.value) + (l.unit ? ' ' + escapeHtml(l.unit) : '') + '</b>' + (l.flag ? ' (' + l.flag + ')' : '') + ' on ' + fmtRecDate(l.date)
      + (p ? ', previously ' + escapeHtml(p.value) + (p.unit ? ' ' + escapeHtml(p.unit) : '') + ' on ' + fmtRecDate(p.date) : '') + (l.range ? ' · normal ' + escapeHtml(l.range) : '') + '</li>'; }).join('') + '</ul>');
  ensureExtras();
  const inRange = n => n.date && n.date >= from && n.date <= to && !n.undone;
  const medCh = []; state.visitNotes.filter(inRange).forEach(n => (n.changes || []).filter(c => c.applied && !c.undone).forEach(c => medCh.push(fmtRecDate(n.date) + ': ' + escapeHtml(c.medName) + (c.from ? ' ' + escapeHtml(c.from) + ' →' : '') + ' ' + escapeHtml(c.to))));
  if(medCh.length) parts.push('<p><b>Medication changes this period:</b> ' + medCh.slice(0, 8).join('; ') + '.</p>');
  const notes = state.visitNotes.filter(n => inRange(n) && /^(mc_|rec_|dn_)/.test(n.id) && n.note && !/^Medication list from/.test(n.note));
  if(notes.length) parts.push('<p><b>Visit notes this period:</b> ' + notes.slice(0, 6).map(n => fmtRecDate(n.date) + ' — ' + escapeHtml(n.note.split('\n')[0].slice(0, 70)) + ' (' + escapeHtml(n.doctor) + ')').join('; ') + '.</p>');
  return parts.length ? '<div class="report-block"><h3>From my health record</h3>' + parts.join('') + '<p class="report-src">Copied from my patient portal; please confirm anything that looks out of date.</p></div>' : '';
}

/* ---------- feedback (shared list, read via the list_feedback function) ---------- */
let fbRating = 0;
function renderStars(){ document.getElementById('fbStars').innerHTML = [1,2,3,4,5].map(n=>`<span class="star ${n<=fbRating?'on':''}" role="button" tabindex="0" aria-label="${n} star${n===1?'':'s'}" onclick="setRating(${n})">★</span>`).join(''); }
function setRating(n){ fbRating = n; renderStars(); }
async function getFeedback(){
  try{
    const { data, error } = await supabaseClient.rpc('list_feedback');
    if(error) throw error;
    return (data || []).map(row => ({ id: row.id, username: row.username || 'deleted user', rating: row.rating, text: row.text, date: row.created_at }));
  }catch(e){ console.error(e); return []; }
}
async function submitFeedback(){
  const text = document.getElementById('fbText').value.trim();
  if(!text){ alert('Write a note before submitting.'); return; }
  try{
    const { error } = await supabaseClient.from('feedback').insert({ user_id: currentUserId, rating: fbRating || null, text: text.slice(0, 2000) });
    if(error) throw error;
  }catch(e){ console.error(e); alert('Could not submit feedback right now: ' + (e.message||e)); return; }
  document.getElementById('fbText').value = '';
  fbRating = 0; renderStars();
  renderFeedbackList(await getFeedback());
}
function renderFeedbackList(list){
  const el = document.getElementById('fbList');
  if(!list.length){ el.innerHTML = '<div class="empty"><span class="empty-icon">💬</span>No feedback yet — share a thought any time.</div>'; return; }
  el.innerHTML = list.slice(0,25).map(f => `<div class="fb-entry"><div class="fb-head"><span class="fb-user">${escapeHtml(f.username)}</span><span class="fb-date">${new Date(f.date).toLocaleDateString()}</span></div>${f.rating ? `<div class="fb-stars">${'★'.repeat(f.rating)}${'☆'.repeat(5-f.rating)}</div>` : ''}<div class="fb-text">${escapeHtml(f.text)}</div></div>`).join('');
}
async function loadFeedback(){ renderFeedbackList(await getFeedback()); }

function switchView(name){
  if(name === 'meds') name = 'home';
  if(name === 'food' || name === 'exercise') fxTab = name;
  if(name === 'food' || name === 'exercise' || name === 'fitness') name = 'fitness';
  const navName = name;
  ['home','log','trends','insights','meds','appointments','library','report','feedback','fitness'].forEach(v=>{
    const sec = document.getElementById('view-'+v); if(sec) sec.classList.toggle('active', v===name);
    const nb = document.getElementById('nav-'+v); if(nb){ nb.classList.toggle('active', v===name); if(v===name) nb.setAttribute('aria-current','page'); else nb.removeAttribute('aria-current'); }
  });
  { const nt = document.getElementById('nav-trends'); if(nt && name === 'insights'){ nt.classList.add('active'); nt.setAttribute('aria-current','page'); } }
  document.body.dataset.view = name;
  document.querySelectorAll('.desk-nav[data-view]').forEach(btn=>{
    const active=btn.dataset.view===navName || (name==='insights' && btn.dataset.view==='trends'); btn.classList.toggle('active',active);
    if(active) btn.setAttribute('aria-current','page'); else btn.removeAttribute('aria-current');
  });
  window.scrollTo(0,0);
  if(['home','insights','meds','appointments'].indexOf(name)>=0){ renderHome(); renderDoctorUi(); pullDoctorNotes(name === 'appointments'); }
  if(name==='appointments'){ try{ renderRecordsCard(); }catch(e){} }
  if(name==='insights'){ try{ renderTrends(); }catch(e){} }
  if(name==='trends'){ renderSleepCard(); updateSleepDayLabel(); renderTrends(); }
  if(name==='fitness'){ setFxTab(fxTab); renderFitness(); }
  if(name==='report') renderReport();
  if(name==='library') renderLibrary();
  if(name==='feedback'){ renderStars(); loadFeedback(); }
}
function openMore(){ document.getElementById('moreOverlay').classList.remove('hidden'); }
function closeMore(){ document.getElementById('moreOverlay').classList.add('hidden'); }
function toggleSidebar(force){
  const on = typeof force === 'boolean' ? force : !document.body.classList.contains('sb-collapsed');
  document.body.classList.toggle('sb-collapsed', on);
  const b = document.getElementById('sbToggle'), ic = document.getElementById('sbToggleIc');
  if(b){ b.setAttribute('aria-expanded', String(!on)); b.setAttribute('aria-label', on ? 'Expand sidebar' : 'Collapse sidebar'); b.title = on ? 'Expand sidebar' : 'Collapse sidebar'; }
  if(ic) ic.textContent = on ? '»' : '«';
  try{ localStorage.setItem('sbCollapsed', on ? '1' : '0'); }catch(e){}
}
try{ if(localStorage.getItem('sbCollapsed') === '1') document.addEventListener('DOMContentLoaded', () => toggleSidebar(true)); }catch(e){}
window.addEventListener('error', ev => { try{ showToast('Something went wrong: ' + String(ev.message || '').slice(0, 80)); }catch(e){} });
function openTimelineSearch(){
  switchView('trends');
  const field=document.getElementById('tlSearch');
  if(field){ field.focus(); field.scrollIntoView({behavior:'smooth',block:'center'}); }
}

function renderLogView(){
  const isToday = viewingDate === todayStr();
  document.getElementById('viewingLabel').textContent = isToday ? 'Today' : dateLabel(parseDate(viewingDate));
  document.getElementById('nextDay').disabled = isToday;
  renderCondTabs(); renderLogSummary(); renderSleepCard(); renderSymptomChips(); renderMedGroups(); renderNotePhotos();
  document.getElementById('deleteEntryBtn').style.display = state.logs[viewingDate] ? 'block' : 'none';
}
async function deleteEntry(){
  if(!state.logs[viewingDate]) return;
  const label = viewingDate === todayStr() ? "today's entry" : `the entry for ${dateLabel(parseDate(viewingDate))}`;
  if(!(await confirmDialog(`Delete ${label}? This removes its symptoms, meds, note, and photos — can't be undone.`, true))) return;
  clearTimeout(autosaveTimer);
  delete state.logs[viewingDate];
  await persist();
  renderLogView();
  renderRibbon();
  renderStatStrip();
}
function render(){
  document.getElementById('dateLine').textContent = dateLabel(new Date());
  if(!state.activeCondition && state.conditions.length) state.activeCondition = state.conditions[0].id;
  renderLogView(); renderRibbon(); renderStatStrip(); renderHome();
}

/* ---------- recovery codes ---------- */
let recoveryResolve = null;
function showRecoveryCodes(codes){
  document.getElementById('recoveryCodesBody').textContent = codes.join('\n');
  document.getElementById('recoverySaved').checked = false;
  document.getElementById('recoveryConfirm').value = '';
  window.__recoveryFirst = String((codes && codes[0]) || '').replace(/[^A-Za-z0-9]/g, '').slice(-5).toUpperCase();
  document.getElementById('recoveryError').textContent = '';
  document.getElementById('recoveryOverlay').classList.remove('hidden');
  return new Promise(res => { recoveryResolve = res; });
}
function copyRecoveryCodes(){
  try{ navigator.clipboard.writeText(document.getElementById('recoveryCodesBody').textContent); }catch(e){}
}
function closeRecoveryCodes(){
  if(String(document.getElementById('recoveryConfirm').value || '').trim().toUpperCase() !== window.__recoveryFirst){
    document.getElementById('recoveryError').textContent = 'The characters do not match the first code. Check your saved copy.'; return;
  }
  if(!document.getElementById('recoverySaved').checked){
    document.getElementById('recoveryError').textContent = 'Tick the box once you have saved them.'; return;
  }
  document.getElementById('recoveryOverlay').classList.add('hidden');
  document.getElementById('recoveryCodesBody').textContent = '';
  if(recoveryResolve){ recoveryResolve(); recoveryResolve = null; }
}
async function regenRecoveryCodes(){
  if(!(await confirmDialog('Make new recovery codes? Your old codes will stop working.', true))) return;
  const { data, error } = await supabaseClient.rpc('generate_recovery_codes');
  if(error || !data){ alert('Could not make new codes: ' + (error ? error.message : 'try again')); return; }
  await showRecoveryCodes(data);
}

/* ---------- forgot password (recovery code) ---------- */
function openForgot(){
  ['forgotUsername','forgotCode','forgotNewPw'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('forgotUsername').value = document.getElementById('authUsername').value;
  document.getElementById('forgotError').textContent = '';
  document.getElementById('forgotOverlay').classList.remove('hidden');
}
function closeForgot(){ document.getElementById('forgotOverlay').classList.add('hidden'); }
async function isPwned(pw){
  try{
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(pw));
    const hex = Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
    const ctl = new AbortController(); const t = setTimeout(()=>ctl.abort(), 4000);
    const r = await fetch('https://api.pwnedpasswords.com/range/'+hex.slice(0,5), {signal: ctl.signal, headers:{'Add-Padding':'true'}});
    clearTimeout(t);
    if(!r.ok) return false;
    const txt = await r.text(); const suf = hex.slice(5);
    return txt.split('\n').some(l => { const [h,c] = l.trim().split(':'); return h===suf && parseInt(c,10) > 0; });
  }catch(e){ return false; }
}
async function submitForgot(){
  const u = document.getElementById('forgotUsername').value.trim();
  const code = document.getElementById('forgotCode').value.trim();
  const pw = document.getElementById('forgotNewPw').value;
  const errEl = document.getElementById('forgotError');
  errEl.textContent = '';
  if(!u || !code || !pw){ errEl.textContent = 'Fill in all three fields.'; return; }
  if(!passwordStrengthOk(pw)){ errEl.textContent = 'Password needs 8+ characters, an uppercase letter, a number and a special character.'; return; }
  if(await isPwned(pw)){ errEl.textContent = 'That password has appeared in a known data breach. Please choose a different one.'; return; }
  const { data, error } = await supabaseClient.rpc('reset_password_with_recovery_code', { uname: u, code, new_password: pw });
  if(error){ errEl.textContent = error.message; return; }
  if(data !== true){ errEl.textContent = 'That username and recovery code did not match.'; return; }
  closeForgot();
  document.getElementById('authUsername').value = u;
  document.getElementById('authPassword').value = '';
  document.getElementById('authError').textContent = 'Password changed. Log in with your new password.';
}

/* ---------- authenticator-app 2FA setup (Settings) ---------- */
let totpPendingId = null;
async function startTotpSetup(){
  document.getElementById('totpError').textContent = '';
  const { data: f } = await supabaseClient.auth.mfa.listFactors();
  const verified = f && f.totp && f.totp[0];
  if(verified){
    if(await confirmDialog('Authenticator-app 2FA is ON for this account. Turn it off?', true)){
      const { error } = await supabaseClient.auth.mfa.unenroll({ factorId: verified.id });
      alert(error ? 'Could not turn it off: ' + error.message : 'Authenticator-app 2FA is now off.');
    }
    return;
  }
  for(const x of ((f && f.all) || [])){
    if(x.status === 'unverified'){ try{ await supabaseClient.auth.mfa.unenroll({ factorId: x.id }); }catch(e){} }
  }
  const { data, error } = await supabaseClient.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Beyond Today ' + Date.now() });
  if(error || !data){ alert('Could not start setup: ' + (error ? error.message : 'try again')); return; }
  totpPendingId = data.id;
  document.getElementById('totpQr').src = data.totp.qr_code;
  document.getElementById('totpSecret').textContent = data.totp.secret;
  document.getElementById('totpCodeInput').value = '';
  document.getElementById('totpOverlay').classList.remove('hidden');
}
async function confirmTotpSetup(){
  const code = document.getElementById('totpCodeInput').value.trim();
  const errEl = document.getElementById('totpError');
  try{
    const { data: ch, error: e1 } = await supabaseClient.auth.mfa.challenge({ factorId: totpPendingId });
    if(e1) throw e1;
    const { error: e2 } = await supabaseClient.auth.mfa.verify({ factorId: totpPendingId, challengeId: ch.id, code });
    if(e2) throw e2;
  }catch(e){ errEl.textContent = 'That code did not match — check your app and try again.'; return; }
  totpPendingId = null;
  document.getElementById('totpOverlay').classList.add('hidden');
  alert('Authenticator-app 2FA is on. You\'ll be asked for a code each time you log in.');
}
async function cancelTotpSetup(){
  if(totpPendingId){ try{ await supabaseClient.auth.mfa.unenroll({ factorId: totpPendingId }); }catch(e){} totpPendingId = null; }
  document.getElementById('totpOverlay').classList.add('hidden');
}

/* ---------- triggers, range, calendar, report extras, CSV, display size ---------- */
const TRIGGERS = ['Poor sleep','Stress','Caffeine','Alcohol','Skipped meal','Exercise','Weather change','Travel','Cycle','Illness nearby','Screen time','Long day'];
const FOODS = ['Dairy','Gluten / wheat','Added sugar','Fried or fast food','Red or processed meat','Nightshades','Spicy food','Vegetables & fruit','Oily fish','Whole grains / fiber','Beans & lentils','Fermented foods'];
let trendRange = 14;
let calMonth = new Date(); calMonth.setDate(1);

function renderTriggers(){
  const el = document.getElementById('triggerChips'); if(!el) return;
  const on = currentLog().triggers || [];
  el.innerHTML = TRIGGERS.map(t => '<div class="chip ' + (on.includes(t)?'on':'') + '" role="button" tabindex="0" aria-pressed="' + on.includes(t) + '" data-t="' + t + '" onclick="toggleTrigger(this)">' + t + '</div>').join('');
}
function toggleTrigger(el){
  const log = ensureLog(viewingDate); const t = el.dataset.t;
  if(!Array.isArray(log.triggers)) log.triggers = [];
  const i = log.triggers.indexOf(t);
  if(i >= 0) log.triggers.splice(i,1); else log.triggers.push(t);
  scheduleAutosave(); renderTriggers();
}
function renderTriggerInsights(data){
  const el = document.getElementById('triggerInsights'); if(!el) return;
  const pts = data.filter(d => d.log); const found = [];
  const avg = a => a.reduce((x,p)=>x+p.log.pain,0)/a.length;
  TRIGGERS.forEach(t => {
    const w = pts.filter(p => (p.log.triggers||[]).includes(t));
    const wo = pts.filter(p => !(p.log.triggers||[]).includes(t));
    if(w.length >= 3 && wo.length >= 3 && avg(w) - avg(wo) >= 1) found.push({t, n:w.length, m:wo.length, a:avg(w), b:avg(wo)});
  });
  found.sort((x,y) => (y.a-y.b) - (x.a-x.b));
  el.innerHTML = found.length
    ? found.slice(0,3).map(f => { const lv = (f.n >= 12 && (f.a - f.b) >= 1.5) ? ['strong', 'Stronger pattern'] : f.n >= 6 ? ['mid', 'Building'] : ['low', 'Early signal']; return '<div class="flag"><b>' + f.t + ' —</b> pain averaged ' + f.a.toFixed(1) + '/10 on the ' + f.n + ' days you noted it, vs ' + f.b.toFixed(1) + '/10 on ' + f.m + ' days without. <span class="conf conf-' + lv[0] + '">' + lv[1] + ' · ' + f.n + ' days</span>' + (lv[0] === 'low' ? ' Too few days to rely on yet.' : '') + ' A pattern, not proof of cause.</div>'; }).join('') + '<div class="sub" style="margin-top:8px;">The label shows how many days a pattern rests on, not medical certainty.</div>'
    : '<div class="neutral">Tap triggers on the Log screen each day. After a few weeks, anything that lines up with higher pain will show up here.</div>';
}
function renderRangePills(){
  const html = [7,14,30,90].map(n => '<button class="pill ' + (n===trendRange?'on':'') + '" onclick="setRange(' + n + ')">' + n + ' days</button>').join('');
  ['rangePills','reportPills','insightPills'].forEach(id => { const e = document.getElementById(id); if(e) e.innerHTML = html; });
  document.querySelectorAll('.rng').forEach(e => e.textContent = trendRange);
}
function setRange(n){ trendRange = n; renderTrends(); renderReport(); try{ renderInsightsExtras(); }catch(e){} }
function shiftMonth(n){ calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth()+n, 1); renderCalendar(); }
function renderCalendar(){
  const el = document.getElementById('calendarBox'); if(!el) return;
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const first = (new Date(y,m,1).getDay() - readWeekStart() + 7) % 7, days = new Date(y,m+1,0).getDate();
  let h = '<div class="cal-head"><button class="cal-nav" onclick="shiftMonth(-1)" aria-label="Previous month">‹</button><b>' + calMonth.toLocaleDateString(undefined,{month:'long',year:'numeric'}) + '</b><button class="cal-nav" onclick="shiftMonth(1)" aria-label="Next month">›</button></div><div class="cal">' + WD.slice(readWeekStart()).concat(WD.slice(0, readWeekStart())).map(w => '<span class="cal-w">' + w + '</span>').join('');
  const winStart = addDays(todayStr(), -(trendRange - 1));
  const evDays = {}; (state.events || []).forEach(e => evDays[e.date] = 1);
  for(let i=0;i<first;i++) h += '<span></span>';
  for(let d=1; d<=days; d++){
    const ds = toDs(new Date(y,m,d)); const inWin = ds >= winStart && ds <= todayStr(); const l = inWin ? gateLog(state.logs[ds]) : undefined;
    const pct = l ? 12 + Math.round(l.pain*4.5) : 0;  // capped so the day number stays readable (WCAG contrast)
    h += '<div class="cal-d' + (inWin ? '' : ' out') + '" style="' + (l ? 'background:color-mix(in srgb,var(--berry) ' + pct + '%,transparent)' : '') + '" onclick="jumpToDay(\'' + ds + '\')">' + d + (l ? '<small>' + l.pain + '</small>' : '') + (evDays[ds] ? '<small>●</small>' : '') + '</div>';
  }
  el.innerHTML = h + '</div><div class="sub" style="margin-top:10px;">Last ' + trendRange + ' days. Darker means more pain; the small number is the pain score.</div>';
}
function saveQuestions(){ state.reportQuestions = document.getElementById('reportQuestions').value.slice(0,1000); scheduleAutosave(); }
async function shareReport(){
  const body = document.getElementById('reportBody').innerText;
  const q = (state.reportQuestions || '').trim();
  const text = 'Beyond Today visit report (' + document.getElementById('reportRange').textContent + ')\n\n' + body + (q ? '\n\nQuestions for my provider:\n' + q : '');
  try{ if(navigator.share){ await navigator.share({title:'Beyond Today visit report', text}); return; } }catch(e){ if(e && e.name === 'AbortError') return; }
  try{ await navigator.clipboard.writeText(text); alert('Report copied to your clipboard.'); }
  catch(e){ alert('Sharing is not available here — use Print or save as PDF instead.'); }
}
function exportCsv(){
  const esc = v => { let t = String(v==null?'':v).replace(/\r?\n/g,' '); if(/^[=+\-@]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g,'""') + '"'; };
  const rows = [['Date','Pain','Energy','Mood','Sleep hours','Sleep quality','Symptoms','Triggers','Medications taken','Measurements','Effort score','Readiness','Sleep score','Activities','Note']];
  Object.keys(state.logs).sort().forEach(ds => {
    const l = normalizeLog(state.logs[ds]); const syms = [];
    state.conditions.forEach(c => (l.symptomsByCondition[c.id]||[]).forEach(x => syms.push(x + (l.symptomSeverity && l.symptomSeverity[c.id + '|' + x] ? ' (' + l.symptomSeverity[c.id + '|' + x] + '/5)' : ''))));
    const meds = state.meds.filter(m => l.medsOn.includes(m.id)).map(m => m.name);
    rows.push([ds, l.pain, l.energy, l.mood, hasSleep(l)?l.sleep:'', l.sleepQuality==null?'':l.sleepQuality, syms.join('; '), (l.triggers||[]).join('; '), meds.join('; '), MEASURES.filter(m => l.measures && l.measures[m.key] != null).map(m => m.label + ' ' + l.measures[m.key] + ' ' + m.unit).join('; '), effortScore(ds), readiness(ds) === null ? '' : readiness(ds), sleepScoreOf(l) === null ? '' : sleepScoreOf(l), actsOn(ds).map(a => a.type + ' ' + a.min + 'min effort ' + a.effort).join('; '), l.note]);
  });
  const blob = new Blob(['\ufeff' + rows.map(r => r.map(esc).join(',')).join('\r\n')], {type:'text/csv'});
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = 'threadwell-' + currentUser + '-' + todayStr() + '.csv';
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
const ZOOMS = [1, 1.12, 1.25];
function readZoomIdx(){ try{ return parseInt(localStorage.getItem('threadwell-zoom') || '0', 10) || 0; }catch(e){ return 0; } }
function applyDisplaySize(){
  const i = readZoomIdx();
  document.documentElement.style.zoom = ZOOMS[i] || 1;
  const lab = document.getElementById('zoomLabel'); if(lab) lab.textContent = ['Normal','Large','Larger'][i] || 'Normal';
}
function cycleDisplaySize(){ storageSet('threadwell-zoom', String((readZoomIdx()+1) % ZOOMS.length)); applyDisplaySize(); }

/* ---------- opt-in pilot study (off until the developer opens it in Developer tools) ---------- */
const PILOT_QS = [
  ['q1', 'I feel prepared for my medical appointments.'],
  ['q2', 'I can clearly describe how my symptoms have changed over time.'],
  ['q3', 'I understand what seems to make my symptoms better or worse.'],
  ['q4', 'I take my medications the way they were prescribed.'],
  ['q5', 'Keeping track of my health feels like a burden.']
];
const PILOT_SCALE = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'];
let pilotState = null;
async function refreshStudy(){
  pilotState = null;
  if(OFF.demo || typeof supabaseClient === 'undefined' || !currentUserId) { renderStudyEntry(); return; }
  try{ const { data, error } = await supabaseClient.rpc('pilot_status'); if(!error && data && typeof data === 'object') pilotState = data; }catch(e){}
  renderStudyEntry();
}
function pilotWeek4Open(s){ return !!(s && s.enrolled && s.baseline_done && !s.week4_done && s.consented_at && Date.now() - Date.parse(s.consented_at) >= 21 * 86400000); }
function renderStudyEntry(){
  const s = pilotState, link = document.getElementById('setStudyLink'), card = document.getElementById('studyHomeCard');
  const show = !!(s && (s.enabled || s.enrolled));
  if(link) link.style.display = show ? 'flex' : 'none';
  if(!card) return;
  let msg = '';
  if(s && s.enabled && !s.enrolled && storageGet('bt-study-dismissed') !== '1') msg = '<b>Help improve Beyond Today.</b> Join a 4-week study: two 3-minute surveys, nothing else changes.';
  else if(s && s.enrolled && !s.baseline_done) msg = '<b>Study:</b> your first 3-minute survey is ready.';
  else if(pilotWeek4Open(s)) msg = '<b>Study:</b> your 4-week follow-up survey is ready.';
  card.innerHTML = msg ? '<div class="study-card" role="status"><span>' + msg + '</span><span class="study-acts"><button class="primary" onclick="openStudy()">Open</button>' + (s.enrolled ? '' : '<button class="ghost" onclick="dismissStudy()">Not now</button>') + '</span></div>' : '';
}
function dismissStudy(){ storageSet('bt-study-dismissed', '1'); renderStudyEntry(); }
async function openStudy(){ await openSettings(); showSetPane('study'); }
function pilotQuestionHtml(k, text){
  return '<fieldset class="pq"><legend>' + escapeHtml(text) + '</legend><div class="pq-opts">' + PILOT_SCALE.map((lab, i) =>
    '<label><input type="radio" name="pq-' + k + '" value="' + (i + 1) + '"><span>' + lab + '</span></label>').join('') + '</div></fieldset>';
}
function renderStudy(){
  const box = document.getElementById('studyBox'); if(!box) return;
  const s = pilotState;
  if(!s || (!s.enabled && !s.enrolled)){ box.innerHTML = '<p class="sub">There is no study open right now.</p>'; return; }
  const who = s.researcher ? escapeHtml(s.researcher) : 'the Beyond Today developer';
  const contact = s.contact ? ' Questions: ' + escapeHtml(s.contact) + '.' : '';
  if(!s.enrolled){
    box.innerHTML = '<p>This 4-week study, run by ' + who + ', asks whether Beyond Today helps people prepare for doctor visits and understand their symptoms.' + contact + '</p>'
      + '<ul class="study-list"><li><b>What you do:</b> answer 5 short questions now and about 9 questions in 4 weeks (about 3 minutes each). Use the app as you normally would.</li>'
      + '<li><b>What is collected:</b> your survey answers, how many days you log during the study, and whether you connected a health record. Only counts, never your logs, notes, names or records.</li>'
      + '<li><b>How results are shared:</b> only as group averages. No one is identified.</li>'
      + '<li><b>Your choice:</b> joining is voluntary and does not change how the app works for you. You can leave any time here, and your study answers are deleted.</li>'
      + '<li><b>Not medical care:</b> this study does not give medical advice or treatment.</li></ul>'
      + '<label class="study-check"><input type="checkbox" id="pilotAdult"> I am 18 or older, or my parent or guardian has read this and agrees.</label>'
      + '<label class="study-check"><input type="checkbox" id="pilotAgree"> I have read this and agree to take part.</label>'
      + '<button class="primary" onclick="joinStudy()">Join the study</button>';
    return;
  }
  if(!s.baseline_done){
    box.innerHTML = '<p class="sub">How much do you agree with each statement right now?</p>' + PILOT_QS.map(q => pilotQuestionHtml(q[0], q[1])).join('')
      + '<button class="primary" onclick="submitStudy(\'baseline\')">Submit survey</button>' + studyLeaveHtml();
    return;
  }
  if(pilotWeek4Open(s)){
    box.innerHTML = '<p class="sub">Thinking about the last 4 weeks, how much do you agree with each statement now?</p>' + PILOT_QS.map(q => pilotQuestionHtml(q[0], q[1])).join('')
      + '<fieldset class="pq"><legend>Did Beyond Today help you at a doctor visit in the last 4 weeks?</legend><div class="pq-opts">'
      + [['yes', 'Yes'], ['no', 'No'], ['novisit', 'I had no visit']].map(o => '<label><input type="radio" name="pq-helped" value="' + o[0] + '"><span>' + o[1] + '</span></label>').join('') + '</div></fieldset>'
      + '<fieldset class="pq"><legend>How likely are you to recommend Beyond Today to someone with a similar condition? (0 = not at all, 10 = extremely)</legend><div class="pq-opts pq-nps">'
      + Array.from({ length: 11 }, (_, i) => '<label><input type="radio" name="pq-nps" value="' + i + '"><span>' + i + '</span></label>').join('') + '</div></fieldset>'
      + '<label class="study-check" for="pqComment">What would make it more useful? (optional — please leave out names and personal details)</label><textarea id="pqComment" maxlength="500" rows="3"></textarea>'
      + '<button class="primary" onclick="submitStudy(\'week4\')">Submit follow-up</button>' + studyLeaveHtml();
    return;
  }
  const due = s.consented_at ? new Date(Date.parse(s.consented_at) + 28 * 86400000).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : '';
  box.innerHTML = s.week4_done ? '<p><b>Thank you — you have finished the study.</b> Your answers are counted only in group averages.</p>' + studyLeaveHtml()
    : '<p><b>Thanks for joining.</b> Your follow-up survey will be ready around ' + escapeHtml(due) + '. Keep using the app as usual.</p>' + studyLeaveHtml();
}
function studyLeaveHtml(){ return '<button class="ghost" style="margin-top:14px;" onclick="leaveStudy()">Leave the study and delete my answers</button>'; }
async function joinStudy(){
  if(!document.getElementById('pilotAdult').checked || !document.getElementById('pilotAgree').checked){ showToast('Tick both boxes to join'); return; }
  try{ const { error } = await supabaseClient.rpc('pilot_join', { p_adult_or_guardian: true }); if(error) throw error; }
  catch(e){ alert('Could not join right now: ' + (e.message || e)); return; }
  await refreshStudy(); renderStudy();
}
function collectStudyAnswers(kind){
  const a = {}; let missing = false;
  const pick = n => { const el = document.querySelector('input[name="pq-' + n + '"]:checked'); return el ? el.value : null; };
  PILOT_QS.forEach(q => { const v = pick(q[0]); if(v === null) missing = true; else a[q[0]] = parseInt(v, 10); });
  if(kind === 'week4'){
    const h = pick('helped'), n = pick('nps'); if(h === null || n === null) missing = true;
    a.helped = h; a.nps = n === null ? null : parseInt(n, 10);
    a.comment = String((document.getElementById('pqComment') || {}).value || '').trim().slice(0, 500);
  }
  return missing ? null : a;
}
async function submitStudy(kind){
  const a = collectStudyAnswers(kind); if(!a){ showToast('Please answer every question'); return; }
  try{ const { error } = await supabaseClient.rpc('pilot_submit', { p_kind: kind, p_answers: a }); if(error) throw error; }
  catch(e){ alert('Could not save your answers: ' + (e.message || e)); return; }
  showToast('Thank you — answers saved ✓'); await refreshStudy(); renderStudy();
}
async function leaveStudy(){
  if(!(await confirmDialog('Leave the study? Your study answers will be deleted. This cannot be undone. Your health log is not affected.', true))) return;
  try{ const { error } = await supabaseClient.rpc('pilot_withdraw'); if(error) throw error; }
  catch(e){ alert('Could not leave right now: ' + (e.message || e)); return; }
  storageSet('bt-study-dismissed', '1'); showToast('You have left the study'); await refreshStudy(); renderStudy();
}
// Developer tools: open/close the study and see anonymous group results.
async function openPilotAdmin(){
  const box = document.getElementById('pilotAdminBox'); if(!box) return;
  if(box.innerHTML){ box.innerHTML = ''; return; }
  box.innerHTML = '<p class="sub">Loading…</p>';
  try{
    const { data: r, error } = await supabaseClient.rpc('admin_pilot_results'); if(error) throw error;
    const c = r.config || {}, q = r.questions || {};
    const row = (k, label) => { const x = q[k] || {}; const d = (x.paired_after != null && x.paired_before != null) ? (x.paired_after - x.paired_before) : null;
      return '<tr><td>' + escapeHtml(label) + '</td><td>' + (x.baseline_mean ?? '–') + '</td><td>' + (x.paired_before ?? '–') + '</td><td>' + (x.paired_after ?? '–') + '</td><td>' + (d === null ? '–' : (d > 0 ? '+' : '') + d.toFixed(2)) + '</td></tr>'; };
    const h = r.helped || {};
    box.innerHTML = '<div class="pilot-admin">'
      + '<p><b>Study is ' + (c.enabled ? 'open' : 'closed') + '.</b> Only open it after your IRB/SRC approval.</p>'
      + '<div class="mi-field"><label for="pilotResearcher">Researcher name shown to participants</label><input id="pilotResearcher" maxlength="80" value="' + escapeHtml(c.researcher || '') + '"></div>'
      + '<div class="mi-field"><label for="pilotContact">Contact for questions</label><input id="pilotContact" maxlength="120" value="' + escapeHtml(c.contact || '') + '"></div>'
      + '<button class="' + (c.enabled ? 'ghost' : 'primary') + '" onclick="setPilot(' + (!c.enabled) + ')">' + (c.enabled ? 'Close the study' : 'Open the study') + '</button>'
      + '<p style="margin-top:14px;">Enrolled ' + (r.enrolled || 0) + ' · first survey ' + (r.baseline_n || 0) + ' · follow-up ' + (r.week4_n || 0) + ' · connected a health record ' + (r.connected_records || 0) + ' · average days logged during study ' + (r.avg_days_logged ?? 0) + '</p>'
      + '<table class="pilot-t"><thead><tr><th>Statement (1–5)</th><th>All first surveys</th><th>Before (paired)</th><th>After (paired)</th><th>Change</th></tr></thead><tbody>'
      + PILOT_QS.map(x => row(x[0], x[1])).join('') + '</tbody></table>'
      + '<p class="sub">Paired = people who answered both surveys. For the last statement, lower is better. With fewer than about 10 paired people, treat changes as early signals.</p>'
      + '<p>Helped at a visit: yes ' + (h.yes || 0) + ' · no ' + (h.no || 0) + ' · no visit ' + (h.novisit || 0) + ' · average recommend score ' + (r.nps_mean ?? '–') + '/10</p>'
      + ((r.comments || []).length ? '<details><summary>Comments (' + r.comments.length + ', shuffled)</summary><ul>' + r.comments.map(t => '<li>' + escapeHtml(t) + '</li>').join('') + '</ul></details>' : '')
      + '</div>';
  }catch(e){ box.innerHTML = '<p class="sub">Could not load study results: ' + escapeHtml(e.message || String(e)) + '</p>'; }
}
async function setPilot(on){
  try{
    const { error } = await supabaseClient.rpc('admin_set_pilot', { p_enabled: on, p_researcher: (document.getElementById('pilotResearcher').value || '').trim(), p_contact: (document.getElementById('pilotContact').value || '').trim() });
    if(error) throw error;
  }catch(e){ alert('Could not change the study: ' + (e.message || e)); return; }
  showToast(on ? 'Study opened' : 'Study closed'); const b = document.getElementById('pilotAdminBox'); b.innerHTML = ''; openPilotAdmin(); refreshStudy();
}

/* ---------- settings sections + password-protected personal info ---------- */
const SET_PANES = ['hub','reminders','general','security','data','manage','help','dev','info','medid','study','family'];
async function openSettings(){
  await refreshDevToolsVisibility();
  showSetPane('hub');
  document.getElementById('accountOverlay').classList.remove('hidden');
}
function showSetPane(name){
  SET_PANES.forEach(p => { const e = document.getElementById(p === 'hub' ? 'setHub' : 'pane-' + p); if(e) e.style.display = (p === name) ? 'block' : 'none'; });
  if(name === 'info') lockInfo();
  if(name === 'general'){ renderFontPicker(); renderAccentPicker(); renderPrefLabels(); renderCardToggles(); }
  if(name === 'security'){ renderPrefLabels(); const a = document.getElementById('activityBox'); if(a) a.style.display = 'none'; }
  if(name === 'manage') renderManage();
  if(name === 'study') renderStudy();
  if(name === 'family') renderFamily();
  if(name === 'reminders'){ renderMedGroups(); renderRemind(); }
  if(name === 'data') renderShareList();
  if(name === 'general') renderOptToggles();
  if(name === 'general') renderAiToggle();
  if(name === 'data') refreshEncStatus();
  if(name === 'medid') loadMedId();
  const sh = document.querySelector('#accountOverlay .sheet'); if(sh) sh.scrollTop = 0;
}
function lockInfo(){
  ['setFullName','setDob','setGender','setEmail','setPhone','setStreet','setCity','setState','setZip','setEmergName','setEmergPhone','setPcpName','setPcpPhone','infoPw'].forEach(id => { const e = document.getElementById(id); if(e) e.value = ''; });
  const lockEl = document.getElementById('infoLock'), openEl = document.getElementById('infoOpen');
  if(lockEl) lockEl.style.display = 'block';
  if(openEl) openEl.style.display = 'none';
  const err = document.getElementById('infoPwErr'); if(err) err.textContent = '';
}
async function unlockInfo(){
  const pw = document.getElementById('infoPw').value;
  const err = document.getElementById('infoPwErr');
  err.textContent = '';
  if(!pw){ err.textContent = 'Enter your password.'; return; }
  const { data, error } = await supabaseClient.rpc('check_my_password', { pw });
  if(error){ err.textContent = /too many/i.test(error.message) ? error.message : 'Could not check your password right now. Try again.'; return; }
  if(data !== true){ err.textContent = 'That password is not correct.'; return; }
  document.getElementById('infoPw').value = '';
  await fillPatientInfo();
  document.getElementById('infoLock').style.display = 'none';
  document.getElementById('infoOpen').style.display = 'block';
}

/* ---------- help assistant (answers from a built-in guide; nothing is sent anywhere) ---------- */
const HELP_KB = [
  {k:['dose','dosage','diagnose','diagnosis','side effect','interaction','should i take','prescription','treatment'], a:"I can't give medical advice. Your provider or pharmacist is the right person for that. The Report tab can help you prepare for the visit.", go:['Open Report',{t:'view',v:'report'}]},
  {k:['log pain','pain','energy','mood','check in','checkin','feel','slider','rate'], a:"Quickest: on the Log tab, the summary card at the top has pain, energy and mood faces. Tap one for any day.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['symptom','symptoms','headache','nausea','fatigue'], a:"On the Log tab, the Symptoms card shows tappable symptoms for the condition tab you picked. Add your own with the box under them.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['add condition','new condition','condition','conditions'], a:"On the Log tab, use the New condition name box near the condition tabs at the top.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['add medication','add med','new medication','medication','medications','medicine','pill','reminder','reminders'], a:"On the Log tab, the Reminders card lets you type a medication name, pick a time of day, and tap Add. To mark a dose as taken, tap its check circle on Home or in Log.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['taken','took my','mark dose','check off'], a:"On Home, under Today's medications, tap the circle next to the medication.", go:['Go to Home',{t:'view',v:'home'}]},
  {k:['trigger','triggers','stress','caffeine','cause'], a:"On the Log tab, tap anything under Possible triggers that applied today. After several days, patterns appear on Trends under Possible triggers.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['sleep','slept','hours'], a:"Sleep fills in by itself from your Apple Watch once automatic Apple Health sync is set up (Settings, Your data). It shows on Check in under the mood faces, and you can tap Enter by hand or Change to type it yourself. Your visit report shows your average sleep.", go:['Open Check in',{t:'view',v:'log'}]},
  {k:['note','notes','photo','photos','picture','journal'], a:"On the Log tab, the Notes & photos card lets you write a note and attach up to 3 photos per day.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['past day','yesterday','another day','edit day','earlier','previous day','calendar'], a:"Tap any day on the Trends calendar, or on the week strip on Home, to open that day in the Log tab and edit it.", go:['Open Trends',{t:'view',v:'trends'}]},
  {k:['chart','charts','graph','trend','trends','range','30 days','90 days','7 days'], a:"The Trends tab has the charts, a calendar shaded by pain, and 7 / 14 / 30 / 90-day buttons at the top.", go:['Open Trends',{t:'view',v:'trends'}]},
  {k:['report','doctor','provider','appointment','visit','print','pdf','share report'], a:"The Report tab builds a summary for a visit. Pick a date range, write your questions for the provider, then Share, or Print or save as PDF.", go:['Open Report',{t:'view',v:'report'}]},
  {k:['export','backup','download','csv','spreadsheet','my data','json'], a:"Go to More → Data & backup. You can export a JSON backup or a CSV for spreadsheets.", go:['Open Data & backup',{t:'set',pane:'data'}]},
  {k:['dark mode','light mode','dark','light','theme','night'], a:"Use the Light/Dark button at the top of the screen, or More → General.", go:['Open General',{t:'set',pane:'general'}]},
  {k:['font','typeface','text style'], a:"Go to More → General → Font and pick one.", go:['Open General',{t:'set',pane:'general'}]},
  {k:['color','colour','accent','theme color'], a:"Go to More → General → Accent color and tap a color.", go:['Open General',{t:'set',pane:'general'}]},
  {k:['bigger','larger','text size','display size','zoom','too small','hard to read'], a:"Go to More → General → Display size. It cycles through Normal, Large, and Larger. The Font option can also help readability.", go:['Open General',{t:'set',pane:'general'}]},
  {k:['2fa','two factor','two-factor','authenticator','extra security','verification'], a:"Go to More → Security → Authenticator-app 2FA. You scan a code with an authenticator app, and from then on logging in asks for a 6-digit code.", go:['Open Security',{t:'set',pane:'security'}]},
  {k:['recovery code','recovery codes','new codes'], a:"Go to More → Security → Make new recovery codes. Save them somewhere safe. Each one works once, and they're the only way to reset a forgotten password.", go:['Open Security',{t:'set',pane:'security'}]},
  {k:['forgot password','forgot my password','reset password','lost password','cant log in',"can't log in",'locked out'], a:"On the login screen, tap Forgot password?, then enter your username, one of your saved recovery codes, and a new password. I can't reset it for you, and without a saved code it can't be reset."},
  {k:['my information','profile','address','phone number','emergency contact','personal','name','birthday','date of birth'], a:"Go to More → My information. It's locked, so you'll enter your password first. Your name, contact details, emergency contact, and provider are there.", go:['Open My information',{t:'set',pane:'info'}]},
  {k:['delete account','delete my account','remove account','close account'], a:"Go to More → My information, enter your password, then tap Delete my account. It's permanent. Accounts with no activity for 2 years are also deleted automatically.", go:['Open My information',{t:'set',pane:'info'}]},
  {k:['log out','logout','sign out'], a:"Go to More and tap Log out at the bottom of the menu.", go:['Open More',{t:'set',pane:'hub'}]},
  {k:['settings','more','where is settings','menu'], a:"Settings is the More button at the far right of the bottom bar.", go:['Open More',{t:'set',pane:'hub'}]},
  {k:['feedback','suggestion','bug','problem with app','report a problem','idea'], a:"Go to More → Help & legal → Send feedback.", go:['Open feedback',{t:'view',v:'feedback'}]},
  {k:['privacy','terms','legal','about','who can see'], a:"More → Help & legal has the Privacy Policy, Terms of Service, and About. Your entries are only visible to your account.", go:['Open Help & legal',{t:'set',pane:'help'}]},
  {k:['appointment','appointments','calendar','reminder','visit date'], a:"On Home, the Appointments card lets you add a visit. Tap Calendar to get a file your phone's calendar opens, with reminders the day before and an hour before.", go:['Open Home',{t:'view',v:'home'}]},
  {k:['medical id','emergency','allergies','blood type'], a:"Go to More → Settings → Medical ID. It is saved with your data and works offline.", go:['Open Settings',{t:'view',v:'home'}]},
  {k:['sign out other','other devices','lost phone'], a:"Settings → Security → Sign out of all other devices ends every other session. Change your password too if a device was lost."},
  {k:['streak','days in a row','consecutive'], a:"Your streak shows on Home once you've logged on consecutive days."},
  {k:['save','saved','autosave','lost my entry'], a:"Entries save automatically a moment after you change them. You can also tap Save now at the bottom of the Log tab, which saves and takes you to Home."},
  {k:['measurement','measurements','blood sugar','glucose','blood pressure','heart rate','weight','temperature'], a:"On the Log tab, the Measurements card takes blood sugar, blood pressure, heart rate, weight, and temperature. Summaries are on Trends.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['flare','episode','migraine','attack'], a:"On the Log tab, the Flare / episode card records a start time, end time, and severity.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['event','events','experiment','experiments','try something'], a:"Events are on the Log tab. Experiments are on Trends and compare your pain before and after a change.", go:['Open Trends',{t:'view',v:'trends'}]},
  {k:['pin','passcode','app lock','lock the app'], a:"Go to More → Security → App lock PIN. It stays on this device and locks the app after you leave it for a minute.", go:['Open Security',{t:'set',pane:'security'}]},
  {k:['edit medication','change dose','refill','rename','remove condition','delete condition','manage'], a:"Go to More → Conditions & medications to rename or remove conditions, and edit a medication's name, dose, and refill date.", go:['Open it',{t:'set',pane:'manage'}]},
  {k:['tour','walkthrough','tutorial','how does this work'], a:"More → Help & legal → Show the tour again replays the short walkthrough."},
  {k:['hide card','hide cards','too cluttered','too much','remove card'], a:"Go to More → General → Log screen cards and untick the ones you don't use.", go:['Open General',{t:'set',pane:'general'}]},
  {k:['restore','import','backup file','upload backup'], a:"Go to More → Data & backup → Restore from a backup file, and choose a JSON file you exported earlier. It replaces what's currently in your account.", go:['Open Data & backup',{t:'set',pane:'data'}]},
  {k:['severity','how bad','rate symptom','symptom rating'], a:"On the Log tab, once you tap a symptom, rows of 1 to 5 appear under it so you can rate how severe it was.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['search','find old','timeline','old notes','past notes'], a:"The Trends tab has a Notes timeline with a search box for notes, events, and symptoms. Tap a result to open that day.", go:['Open Trends',{t:'view',v:'trends'}]},
  {k:['24 hour','24-hour','12 hour','12-hour','time format','military time'], a:"Go to More → General → Time format. The time pickers themselves follow your phone's own clock setting.", go:['Open General',{t:'set',pane:'general'}]},
  {k:['calorie','calories','kcal','meal','meals','food log','scan a meal','photo of food','steps','step goal','step count'], a:"Open Food & exercise. On a phone it is in More; on a computer it is in the sidebar. Food has calories, meals you scan or type, and eating tips for your conditions. Exercise has steps, activities and strength training.", go:['Open Food',{t:'view',v:'food'}]},
  {k:['strength','muscle','muscles','reps','sets','lift','lifting','gym','weights','muscle strain'], a:"Open Food & exercise, then the Exercise tab, and open Strength training. Pick an exercise, and enter sets, reps and effort. Strain for each muscle group shows right there and on Trends under Muscle strain.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['effort','strain','activity','workout','exercise','walk','steps'], a:"On the Log tab, the Activity card records the type, minutes, and how hard it felt (1 to 10). Effort is scored 0 to 100 for the day, and it shows on Home and Trends.", go:['Open Log',{t:'view',v:'log'}]},
  {k:['readiness','recovery','score','scores','ready','rings'], a:"Home shows Readiness, Effort, and Sleep out of 100, estimated from your own entries. Readiness uses sleep, energy, pain, mood, resting heart rate, and yesterday's effort. They are not medical measurements.", go:['Go to Home',{t:'view',v:'home'}]},
  {k:['pacing','pace','overdo','after hard day','crash'], a:"Trends has a Pacing pattern in the Effort & readiness card. It compares how you felt the day after high-effort days versus light days, once you have a few of each.", go:['Open Trends',{t:'view',v:'trends'}]},
  {k:['import wearable','wearable','apple health','apple watch','fitbit','garmin','oura','hrv','heart rate variability'], a:"Go to More → Data & backup → Import wearable data. Choose a CSV from your device's export, or Apple Health's unzipped export.xml. It fills in resting heart rate, HRV, and sleep only where those are missing. For Apple Watch steps, resting heart rate and workouts, use Log → Fitness → Watch & devices → Import from Apple Health.", go:['Open Data & backup',{t:'set',pane:'data'}]},
  {k:['ceiling','how hard today','limit today','how much should i do'], a:"Home shows a suggested effort ceiling under Today's scores. It comes from your readiness and your own day-after patterns. It's a gentle guide, not medical advice. You can turn it off in More → General.", go:['Go to Home',{t:'view',v:'home'}]},
  {k:['weekly review','this week','last week','week summary'], a:"Home has a Weekly review comparing this week with last week: pain, energy, mood, sleep, readiness, effort, medications, and triggers.", go:['Go to Home',{t:'view',v:'home'}]},
  {k:['what moves','moves readiness','what affects','what lowers','what helps readiness'], a:"Trends has a card called What moves your readiness. It compares your readiness on days you noted a trigger or took a medication with other days.", go:['Open Trends',{t:'view',v:'trends'}]},
  {k:['demo','sample data','try it','example'], a:"Add ?demo=1 to the app's web address to open a demo with sample data, or ?demo=autoimmune for a rheumatoid arthritis demo with food tracking. Nothing in demo mode is saved.", go:[]},
  {k:['emergency','emergency button','red button'], a:"The red SOS button at the top of every screen opens emergency help information. It's not a substitute for calling your local emergency number.", go:['Show it',{t:'emergency'}]}
];
const HELP_CHIPS = ['How do I log my pain?','Add a medication','Share a report with my doctor','Export my data','Turn on 2FA'];
const SAFETY_RE = /(chest pain|can'?t breathe|cannot breathe|stroke|overdose|suicid|kill myself|end my life|self.?harm|want to die|having a heart attack)/i;
function helpEsc(t){ return String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
const HELP_SPARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';
const HELP_SHIELD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>';
function helpFmt(t){
  const esc = helpEsc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const out = []; let list = [];
  const flush = () => { if(list.length){ out.push('<ul>' + list.map(x => '<li>' + x + '</li>').join('') + '</ul>'); list = []; } };
  esc.split(/\n+/).forEach(line => {
    const l = line.trim(); if(!l) return;
    const m = l.match(/^(?:[-*\u2022]|\d+[.)])\s+(.*)$/);
    if(m) list.push(m[1]); else { flush(); out.push('<p>' + l + '</p>'); }
  });
  flush(); return out.join('');
}
function helpAdd(who, html){
  const box = document.getElementById('helpMsgs');
  const w = box.querySelector('.help-welcome'); if(w && who === 'me'){ w.remove(); document.getElementById('helpChips').classList.remove('hide'); }
  const row = document.createElement('div'); row.className = 'hrow ' + who;
  const time = new Date().toLocaleTimeString([], {hour:'numeric', minute:'2-digit', hour12: lsGet('threadwell-24h','0') !== '1'});
  row.innerHTML = (who === 'bot' ? '<div class="hav">' + HELP_SPARK + '</div>' : '') + '<div class="hcol"><div class="hm ' + who + '">' + html + '</div><small class="ht">' + time + '</small></div>';
  box.appendChild(row); box.scrollTop = box.scrollHeight; return row;
}
function helpTyping(){ const r = helpAdd('bot', '<span class="dots"><i></i><i></i><i></i></span>'); r.classList.add('typing'); return r; }
let helpActs = [];
function helpBtn(label, act){ helpActs.push(act); return '<button onclick="helpDo(' + (helpActs.length-1) + ')">' + helpEsc(label) + '</button>'; }
function resetHelp(){
  const box = document.getElementById('helpMsgs'); box.innerHTML = ''; helpActs = []; helpHistory = [];
  const cn = (state.conditions[0] && state.conditions[0].name) || '';
  const cards = [['\u2795','Add a medication'],['\ud83d\udcdd','How do I log my pain?'],['\ud83d\udccb','Share a report with my doctor'],['\ud83d\udd12','Turn on 2FA']];
  if(cn){ cards.unshift(['\ud83e\ude7a','What can trigger ' + cn + '?']); cards[3] = ['\ud83d\udcac','When should I see a doctor about ' + cn + '?']; }
  const grid = cards.slice(0,4).map(c => '<button onclick="askHelp(this.dataset.q)" data-q="' + helpEsc(c[1]) + '"><i>' + c[0] + '</i>' + helpEsc(c[1]) + '</button>').join('');
  box.innerHTML = '<div class="help-welcome"><div class="hw-mark">' + HELP_SPARK + '</div><h3>How can I help?</h3><p>Ask me how to use the app, or any general health question. I will point you to the right place or explain in plain language.</p><div class="hw-label">Try asking</div><div class="hw-grid">' + grid + '</div><div class="h-note">' + HELP_SHIELD + '<span>General information only, not medical advice. Please do not type your name or other identifying details.</span></div></div>';
  const chips = document.getElementById('helpChips'); chips.classList.add('hide');
  chips.innerHTML = HELP_CHIPS.map(c => '<button onclick="askHelp(this.textContent)">' + helpEsc(c) + '</button>').join('');
}
const HELP_SIZES = ['s','m','l','xl'], HELP_SIZE_NAMES = {s:'Small text', m:'Medium text', l:'Large text', xl:'Extra large text'};
function applyHelpSize(){
  const p = document.getElementById('helpPanel'); if(!p) return;
  let z = lsGet('mct-help-size', 'm'); if(HELP_SIZES.indexOf(z) < 0) z = 'm';
  p.dataset.size = z;
  p.classList.toggle('wide', lsGet('mct-help-wide', '0') === '1');
  const b = document.getElementById('helpSizeBtn'); if(b) b.title = HELP_SIZE_NAMES[z];
  return z;
}
function cycleHelpSize(){
  const cur = applyHelpSize(); const next = HELP_SIZES[(HELP_SIZES.indexOf(cur) + 1) % HELP_SIZES.length];
  storageSet('mct-help-size', next); applyHelpSize(); showToast(HELP_SIZE_NAMES[next]);
}
function toggleHelpWide(){ storageSet('mct-help-wide', lsGet('mct-help-wide', '0') === '1' ? '0' : '1'); applyHelpSize(); }
function openHelp(){
  applyHelpSize();
  document.getElementById('helpPanel').classList.remove('hidden');
  if(!document.getElementById('helpMsgs').children.length) resetHelp();
  document.getElementById('helpInput').focus();
}
function closeHelp(){ document.getElementById('helpPanel').classList.add('hidden'); }
function helpAnswer(q){
  const text = ' ' + q.toLowerCase().replace(/[^a-z0-9' -]/g,' ') + ' ';
  const words = text.split(/\s+/).filter(Boolean).map(w => w.replace(/(ing|ed|s)$/,''));
  let best = null, bestScore = 0;
  HELP_KB.forEach(e => {
    let sc = 0;
    e.k.forEach(k => {
      if(k.indexOf(' ') >= 0 || k.indexOf('-') >= 0 || k.indexOf("'") >= 0){ if(text.indexOf(k) >= 0) sc += 3; }
      else if(words.indexOf(k.replace(/(ing|ed|s)$/,'')) >= 0) sc += 1;
    });
    if(sc > bestScore){ bestScore = sc; best = e; }
  });
  // Health questions go to the AI; the built-in guide only answers questions about using the app.
  const appIntent = /\b(where|add|adding|log|logging|open|export|import|delete|remove|change|set ?up|turn|find|share|report|reminder|backup|restore|password|pin|2fa|setting|settings|tab|button|app|streak|calendar|chart|trend|trends|insight|insights|appointment|connect|mychart|apple health|library|sos|feedback|terms|privacy|account|sign|login|log in|log out|dark mode|font|install|offline|sidebar|home|care)\b/.test(text);
  return (bestScore > 0 && appIntent) ? best : null;
}
let helpHistory = [];
const aiOn = () => true;
function renderAiToggle(){ const t = document.getElementById('aiToggle'); if(t){ t.classList.toggle('on', aiOn()); t.setAttribute('aria-checked', String(aiOn())); } }
function toggleAi(){}
function logEvent(a){ try{ if(currentUserId && !(typeof OFF !== 'undefined' && OFF.demo)) supabaseClient.rpc('log_event', { p_action: a }).then(() => {}, () => {}); }catch(e){} }
async function ensureAiConsent(){
  if(typeof OFF !== 'undefined' && OFF.demo) return true;
  if(lsGet('mct-ai-ok', '0') === '1') return true;
  const ok = await confirmDialog('The assistant, appointment questions and meal scan use an outside AI service (Cloudflare Workers AI). What you type, and your condition names, are sent to it for each request, and a reply comes back. It is not a doctor, and your answers are not saved by us. Please do not type your name, address or other identifying details. Do you want to use it?', false);
  if(ok){ try{ localStorage.setItem('mct-ai-ok', '1'); }catch(e){} logEvent('ai_notice_accepted'); }
  return ok;
}
async function askAI(q){
  if(!currentUserId) return null;
  if(typeof OFF !== 'undefined' && OFF.demo) return null;
  if(!(await ensureAiConsent())) return null;
  const typing = helpTyping();
  try{
    const msgs = helpHistory.slice(-8).concat([{role:'user', content:q.slice(0,500)}]);
    const { data, error } = await supabaseClient.functions.invoke('help-ai', { body:{ mode:'help', messages: msgs, conditions: state.conditions.map(c => c.name) } });
    typing.remove();
    if(error || !data || typeof data.reply !== 'string' || !data.reply.trim()) return null;
    helpHistory.push({role:'user', content:q.slice(0,500)}, {role:'assistant', content:data.reply.slice(0,1500)});
    return data.reply.trim();
  }catch(e){ typing.remove(); return null; }
}
async function askHelp(preset){
  const input = document.getElementById('helpInput');
  const q = (typeof preset === 'string' ? preset : input.value).trim();
  if(!q) return;
  input.value = '';
  helpAdd('me', helpEsc(q));
  document.getElementById('helpSend').classList.remove('on');
  const typing = helpTyping(); await new Promise(r => setTimeout(r, 550)); typing.remove();
  if(SAFETY_RE.test(q)){
    helpAdd('bot', '<div class="h-alert"><p><b>If you might be in danger or having a medical emergency, call 911 now</b> (or your local emergency number).</p><p>If you are thinking about suicide or self-harm, call or text <b>988</b> in the US to reach the Suicide &amp; Crisis Lifeline.</p>' + helpBtn('Show emergency info', {t:'emergency'}) + '</div>');
    return;
  }
  const hit = helpAnswer(q);
  if(hit){ helpAdd('bot', helpEsc(hit.a) + (hit.go ? helpBtn(hit.go[0], hit.go[1]) : '')); return; }
  if(!aiOn()){ helpAdd('bot', "I don't have a ready answer for that. Or you can send your question to the developer." + helpBtn('Turn on AI features', {t:'ai'}) + helpBtn('Send my question as feedback', {t:'ask', q})); return; }
  const ai = await askAI(q);
  if(ai){ helpAdd('bot', helpFmt(ai) + '<div class="h-note">' + HELP_SHIELD + '<span>General information, not medical advice.</span></div>'); return; }
  helpAdd('bot', "I'm not sure about that one. I can help with logging, medications, trends, reports, exports, settings, and security. You can also send your question to the developer." + helpBtn('Send my question as feedback', {t:'ask', q}));
}
async function helpDo(i){
  { const a0 = helpActs[i]; if(a0 && a0.t === 'ai'){ if(await ensureAiConsent()) helpAdd('bot', 'AI features are on. Ask your question again.'); return; } }
  const a = helpActs[i]; if(!a) return;
  if(a.t === 'emergency'){ closeHelp(); openEmergency(); return; }
  if(!currentUserId){ helpAdd('bot', "Log in first, then I can take you there."); return; }
  if(a.t === 'ask'){
    const { error } = await supabaseClient.from('feedback').insert({ user_id: currentUserId, rating: null, text: ('[Help question] ' + a.q).slice(0, 2000) });
    helpAdd('bot', error ? "I couldn't send that right now. Try again in a moment." : "Thanks, I sent your question to the developer."); return;
  }
  closeHelp();
  if(a.t === 'view') switchView(a.v);
  if(a.t === 'set'){ await openSettings(); showSetPane(a.pane); }
}

/* ---------- measurements, episodes, events, experiments ---------- */
function ensureExtras(){ ['episodes','events','experiments','activities','appointments','visitNotes','meals','visitQs'].forEach(k => { if(!Array.isArray(state[k])) state[k] = []; }); }
const MEASURES = [
  {key:'glucose', label:'Blood sugar', unit:'mg/dL'}, {key:'sys', label:'Blood pressure (top)', unit:'mmHg'},
  {key:'dia', label:'Blood pressure (bottom)', unit:'mmHg'}, {key:'hr', label:'Resting heart rate', unit:'bpm'},
  {key:'steps', label:'Steps', unit:'steps'}, {key:'weight', label:'Weight', unit:'lb'}, {key:'temp', label:'Temperature', unit:'°F'}, {key:'hrv', label:'Heart rate variability', unit:'ms'}, {key:'water', label:'Water', unit:'glasses'},
  {key:'pga', label:'Overall disease activity', unit:'0–10', for:/rheumat|lupus|sle\b|psoria|arthritis|crohn|colitis|ibd|celiac|hashimoto|thyroiditis|sclerosis|sj[oö]gren|spondyl|autoimmune|myositis|vasculitis/i},
  {key:'stiff', label:'Morning stiffness', unit:'minutes', for:/rheumat|arthritis|psoria|lupus|sle\b|spondyl/i},
  {key:'stools', label:'Loose or liquid stools', unit:'today', for:/crohn|colitis|ibd|celiac|bowel/i},
  {key:'abd', label:'Abdominal pain', unit:'0–3', for:/crohn|colitis|ibd|celiac|bowel/i},
  {key:'bleed', label:'Rectal bleeding', unit:'0–3', for:/colitis|crohn|ibd/i}
];
function measureRelevant(m){ return !m.for || (state.conditions || []).some(c => m.for.test(c.name || '')); }
function renderLogExtras(){ ensureExtras();
  const mf = document.getElementById('measureFields');
  if(mf){
    const cur = currentLog().measures || {};
    const dm = MEASURES.filter(m => m.for && measureRelevant(m)); const card = document.getElementById('diseaseMeasureCard'); if(card) card.hidden = !dm.length;
    mf.innerHTML = dm.map(m => '<div class="mf"><span>' + m.label + '</span><input type="number" inputmode="decimal" step="any" min="0" aria-label="' + m.label + '" value="' + (cur[m.key] != null ? cur[m.key] : '') + '" onchange="setMeasure(\'' + m.key + '\', this.value)"><small>' + m.unit + '</small></div>').join('');
  }
  renderEpisodes(); renderEvents();
}
function setMeasure(key, val){
  const log = ensureLog(viewingDate); if(!log.measures) log.measures = {};
  const v = parseFloat(val);
  if(val === '' || !isFinite(v) || v < 0 || v > 10000) delete log.measures[key]; else log.measures[key] = v;
  scheduleAutosave();
}
function addEpisode(){ ensureExtras();
  const start = document.getElementById('epStart').value; if(!start){ alert('Add a start time.'); return; }
  const sev = Math.max(1, Math.min(10, parseInt(document.getElementById('epSev').value, 10) || 5));
  state.episodes.push({id:uid(), date:viewingDate, start, end:document.getElementById('epEnd').value || '', sev, note:document.getElementById('epNote').value.trim().slice(0,200)});
  // Safari can keep showing old text in a time box after it is cleared, so reset the box type as well.
  ['epStart','epEnd'].forEach(id => { const el = document.getElementById(id); el.value = ''; el.type = 'text'; el.value = ''; el.type = 'time'; });
  document.getElementById('epNote').value = '';
  scheduleAutosave(); renderEpisodes(); showToast('Rough moment added ✓');
}
function epMinutes(e){ if(!e.end) return null; const a = e.start.split(':'), b = e.end.split(':'); let d = (+b[0]*60 + +b[1]) - (+a[0]*60 + +a[1]); if(d < 0) d += 1440; return d; }
function renderEpisodes(){ ensureExtras();
  const el = document.getElementById('epList'); if(!el) return;
  const list = state.episodes.filter(e => e.date === viewingDate);
  el.innerHTML = list.map(e => { const m = epMinutes(e); return '<div class="li"><span>' + fmtTime(e.start) + (e.end ? '–' + fmtTime(e.end) : ' (ongoing)') + ' · severity ' + e.sev + (m != null ? ' · ' + Math.floor(m/60) + 'h ' + (m%60) + 'm' : '') + (e.note ? '<br><small style="color:var(--ink-faint)">' + escapeHtml(e.note) + '</small>' : '') + '</span><button onclick="delEpisode(\'' + e.id + '\')" aria-label="Delete episode">✕</button></div>'; }).join('');
}
function delEpisode(id){ ensureExtras(); state.episodes = state.episodes.filter(e => e.id !== id); scheduleAutosave(); renderEpisodes(); }
function addEvent(){ ensureExtras();
  const el = document.getElementById('evLabel'); const t = el.value.trim(); if(!t) return;
  state.events.push({id:uid(), date:viewingDate, label:t.slice(0,60)}); el.value = ''; scheduleAutosave(); renderEvents();
}
function renderEvents(){ ensureExtras();
  const el = document.getElementById('evList'); if(!el) return;
  el.innerHTML = state.events.filter(e => e.date === viewingDate).map(e => '<div class="li"><span>' + escapeHtml(e.label) + '</span><button onclick="delEvent(\'' + e.id + '\')" aria-label="Delete event">✕</button></div>').join('');
}
function delEvent(id){ ensureExtras(); state.events = state.events.filter(e => e.id !== id); scheduleAutosave(); renderEvents(); }
function sparkline(vals){
  if(vals.length < 2) return '';
  const mn = Math.min(...vals), mx = Math.max(...vals), w = 110, h = 26;
  const pts = vals.map((v,i) => (i/(vals.length-1)*w).toFixed(1) + ',' + (h - 3 - (mx===mn ? 0.5 : (v-mn)/(mx-mn))*(h-6)).toFixed(1)).join(' ');
  return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true"><polyline points="' + pts + '" fill="none" stroke="var(--juniper)" stroke-width="2" stroke-linejoin="round"/></svg>';
}
function renderMeasureSummary(data){ ensureExtras();
  const el = document.getElementById('measureSummary'); if(!el) return;
  let h = '';
  MEASURES.forEach(m => {
    const vals = data.filter(d => d.log && d.log.measures && d.log.measures[m.key] != null).map(d => d.log.measures[m.key]);
    if(!vals.length) return;
    const avg = vals.reduce((a,b)=>a+b,0)/vals.length;
    h += '<div class="mrow"><div style="display:flex;justify-content:space-between;align-items:center;"><b>' + m.label + '</b>' + sparkline(vals) + '</div><small>Latest ' + vals[vals.length-1] + ' · average ' + avg.toFixed(1) + ' · range ' + Math.min(...vals) + '–' + Math.max(...vals) + ' ' + m.unit + '</small></div>';
  });
  const first = data.length ? data[0].ds : '', last = data.length ? data[data.length-1].ds : '';
  const eps = state.episodes.filter(e => e.date >= first && e.date <= last);
  if(eps.length){
    const durs = eps.map(epMinutes).filter(x => x != null);
    h += '<div class="mrow"><b>Episodes</b><br><small>' + eps.length + ' in this period' + (durs.length ? ' · average ' + Math.round(durs.reduce((a,b)=>a+b,0)/durs.length) + ' minutes' : '') + '</small></div>';
  }
  el.innerHTML = h || '<div class="neutral">Add measurements or episodes on the Log screen and they will show up here.</div>';
}
function addExperiment(){ ensureExtras();
  const name = document.getElementById('expName').value.trim(); const start = document.getElementById('expStart').value || todayStr();
  if(!name){ alert('Describe what you are trying.'); return; }
  state.experiments.push({id:uid(), name:name.slice(0,60), start, end:''});
  document.getElementById('expName').value = ''; scheduleAutosave(); renderExperiments();
}
function expAvg(from, to){
  const out = []; for(let d = new Date(from + 'T00:00:00'); toDs(d) <= to; d.setDate(d.getDate()+1)){ const l = gateLog(state.logs[toDs(d)]); if(l) out.push(l.pain); }
  return out.length >= 3 ? out.reduce((a,b)=>a+b,0)/out.length : null;
}
// Pain before vs after each medication change that came from a visit note or health record.
function painWindow(from, to){
  const v = []; for(let d = new Date(from + 'T00:00:00'); toDs(d) <= to; d.setDate(d.getDate() + 1)){ const l = gateLog(state.logs[toDs(d)]); if(l) v.push(l.pain); }
  return { n: v.length, avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null };
}
function medChangeEffects(){
  ensureExtras(); const today = todayStr(), out = [], seen = new Set();
  state.visitNotes.filter(n => n.date && !n.undone).forEach(n => (n.changes || []).filter(c => c.applied && !c.undone).forEach(c => {
    const key = n.date + '|' + c.medName; if(seen.has(key)) return; seen.add(key);
    const d0 = new Date(n.date + 'T00:00:00'), b0 = new Date(d0), b1 = new Date(d0), a1 = new Date(d0);
    b0.setDate(b0.getDate() - 21); b1.setDate(b1.getDate() - 1); a1.setDate(a1.getDate() + 20);
    const before = painWindow(toDs(b0), toDs(b1)), after = painWindow(n.date, toDs(a1) < today ? toDs(a1) : today);
    out.push({ date: n.date, med: c.medName, from: c.from, to: c.to, before, after });
  }));
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
}
function labTrends(){
  const yr = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  return labGroups().map(xs => xs.filter(x => x.num !== null && x.date >= yr)).filter(xs => xs.length >= 2).map(xs => {
    const a = xs[0], b = xs[xs.length - 1], diff = b.num - a.num, pct = a.num ? Math.abs(diff / a.num) : 0;
    const into = !!a.flag && !b.flag, outOf = !a.flag && !!b.flag;
    return { name: b.name, a, b, diff, pct, into, outOf, nums: xs.map(x => x.num) };
  }).filter(t => t.pct >= 0.05 || t.into || t.outOf).sort((x, y) => ((y.into || y.outOf) - (x.into || x.outOf)) || y.pct - x.pct).slice(0, 5);
}
function renderRecordInsights(){
  const card = document.getElementById('recordInsightsCard'), el = document.getElementById('recordInsights'); if(!card || !el) return;
  const fx = medChangeEffects(), lt = labTrends();
  if(!fx.length && !lt.length){ card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  let h = '';
  fx.forEach(f => {
    const head = '<b>' + escapeHtml(f.med) + (f.from ? ' ' + escapeHtml(f.from) + ' → ' : ' → ') + escapeHtml(f.to) + '</b> <small>(' + fmtRecDate(f.date) + ')</small>';
    if(f.before.n < 5 || f.after.n < 5){ h += '<div class="flag">' + head + ' — not enough logged days yet to compare (' + f.before.n + ' before, ' + f.after.n + ' after; needs 5 each).</div>'; return; }
    const d = f.after.avg - f.before.avg, m = Math.min(f.before.n, f.after.n);
    const lv = (m >= 14 && Math.abs(d) >= 1.5) ? ['strong', 'Stronger pattern'] : m >= 8 ? ['mid', 'Building'] : ['low', 'Early signal'];
    const word = Math.abs(d) < 0.5 ? 'stayed about the same' : d < 0 ? 'went down' : 'went up';
    h += '<div class="flag">' + head + ' — average pain ' + word + ': ' + f.before.avg.toFixed(1) + '/10 in the 3 weeks before, ' + f.after.avg.toFixed(1) + '/10 after. <span class="conf conf-' + lv[0] + '">' + lv[1] + ' · ' + m + ' days</span>'
      + (lv[0] === 'low' ? ' Too few days to rely on yet.' : '') + ' Other changes at the same time could explain this too.</div>';
  });
  lt.forEach(t => {
    const u = t.b.unit ? ' ' + escapeHtml(t.b.unit) : '';
    const moved = t.into ? ' — now back in the normal range' : t.outOf ? ' — now outside the normal range' : '';
    h += '<div class="flag rec-trend"><span><b>' + escapeHtml(t.name) + '</b> went from ' + t.a.num + u + ' (' + fmtRecDate(t.a.date) + ') to ' + t.b.num + u + ' (' + fmtRecDate(t.b.date) + ')' + moved + '.</span>' + sparkline(t.nums) + '</div>';
  });
  el.innerHTML = h + '<div class="sub" style="margin-top:8px;">Ask your care team what these numbers mean for you.</div>';
}

function renderExperiments(){ ensureExtras();
  const el = document.getElementById('experimentBox'); if(!el) return;
  el.innerHTML = state.experiments.map(x => {
    const b0 = new Date(x.start + 'T00:00:00'); b0.setDate(b0.getDate()-14); const b1 = new Date(x.start + 'T00:00:00'); b1.setDate(b1.getDate()-1);
    const before = expAvg(toDs(b0), toDs(b1)), during = expAvg(x.start, x.end || todayStr());
    const txt = (before != null && during != null) ? 'Average pain: ' + before.toFixed(1) + ' in the 14 days before, ' + during.toFixed(1) + ' since. A difference is not proof it worked.' : 'Keep logging. A comparison appears after at least 3 logged days before and during.';
    return '<div class="mrow"><div style="display:flex;justify-content:space-between;"><b>' + escapeHtml(x.name) + '</b><span>' + (x.end ? '' : '<button class="fb-b" style="font-size:12px;" onclick="endExperiment(\'' + x.id + '\')">End</button> ') + '<button class="fb-b" style="font-size:12px;" onclick="delExperiment(\'' + x.id + '\')">Delete</button></span></div><small>Started ' + x.start + (x.end ? ', ended ' + x.end : '') + '</small><br><small>' + txt + '</small></div>';
  }).join('');
}
function endExperiment(id){ ensureExtras(); const x = state.experiments.find(e => e.id === id); if(x){ x.end = todayStr(); scheduleAutosave(); renderExperiments(); } }
function delExperiment(id){ ensureExtras(); state.experiments = state.experiments.filter(e => e.id !== id); scheduleAutosave(); renderExperiments(); }

/* ---------- manage conditions & medications ---------- */
function daysOfPills(m){ if(m.left == null) return null; return Math.floor(m.left / Math.max(1, m.per || 1)); }
function refillNote(m){
  const dl = daysOfPills(m);
  if(dl !== null && dl <= 7) return ' · ' + (dl <= 0 ? 'out of pills' : dl === 1 ? '~1 day of pills left' : '~' + dl + ' days of pills left');
  if(!m.refill) return '';
  const days = Math.round((new Date(m.refill + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 864e5);
  return days <= 7 ? ' · refill ' + (days < 0 ? 'overdue' : days === 0 ? 'today' : 'in ' + days + 'd') : '';
}
function refillAlerts(){
  return state.meds.map(m => { const dl = daysOfPills(m); if(dl !== null && dl <= 7) return {m, txt: dl <= 0 ? 'is out' : dl === 1 ? 'has about 1 day left' : 'has about ' + dl + ' days left'};
    if(m.refill){ const d = Math.round((new Date(m.refill + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 864e5); if(d <= 3) return {m, txt: d < 0 ? 'refill is overdue' : d === 0 ? 'refill is due today' : 'refill is due in ' + d + ' day' + (d === 1 ? '' : 's')}; }
    return null; }).filter(Boolean);
}
function refillHtml(){ const a = refillAlerts(); return a.length ? a.map(x => '<div class="sum-refill"><b>' + escapeHtml(x.m.name) + '</b> ' + x.txt + '. Time to request a refill. <button class="rf-btn" onclick="openRefill(\'' + x.m.id + '\')">Write the request</button></div>').join('') : ''; }
function renderManage(){
  const el = document.getElementById('manageBox'); if(!el) return;
  let h = '<div class="form-section-title" style="margin-top:0;">Conditions</div>';
  h += state.conditions.map(c => '<div class="li"><input aria-label="Condition name" value="' + escapeHtml(c.name) + '" maxlength="40" onchange="renameCondition(\'' + c.id + '\', this.value)"><button onclick="deleteCondition(\'' + c.id + '\')" aria-label="Delete condition">🗑</button></div>').join('') || '<div class="neutral">No conditions yet.</div>';
  h += '<div class="form-section-title">Medications</div>';
  h += state.meds.map(m => '<div class="mg"><label>Name</label><input value="' + escapeHtml(m.name) + '" maxlength="60" onchange="updMed(\'' + m.id + '\',\'name\',this.value)"><div class="mg-row"><div><label>Dose</label><input value="' + escapeHtml(m.dose || '') + '" placeholder="e.g. 20 mg" maxlength="60" onchange="updMed(\'' + m.id + '\',\'dose\',this.value)"></div><div><label>Next refill</label><input type="date" value="' + (m.refill || '') + '" onchange="updMed(\'' + m.id + '\',\'refill\',this.value)"></div></div><div class="mg-row"><div><label>Pills left</label><input type="number" inputmode="numeric" min="0" max="9999" value="' + (m.left != null ? m.left : '') + '" placeholder="e.g. 30" onchange="updMedNum(\'' + m.id + '\',\'left\',this.value)"></div><div><label>Pills per day</label><input type="number" inputmode="numeric" min="1" max="20" value="' + (m.per || 1) + '" onchange="updMedNum(\'' + m.id + '\',\'per\',this.value)"></div></div><button class="ghost" onclick="manageRemoveMed(\'' + m.id + '\')">Remove medication</button></div>').join('') || '<div class="neutral">No medications yet. Add them in Settings → Reminders.</div>';
  h += '<div class="form-section-title">Add a condition from a template</div>' + TEMPLATES.map((t,i) => { const has = state.conditions.some(c => c.name === t.name); return '<div class="li"><span><b>' + escapeHtml(t.name) + '</b><br><small style="color:var(--ink-faint)">' + escapeHtml(t.desc) + '</small></span>' + (has ? '<small>Added</small>' : '<button class="ghost" style="width:auto;padding:8px 14px;" onclick="addTemplateCondition(' + i + ')">Add</button>') + '</div>'; }).join('');
  el.innerHTML = h; labelInputs();
}
function addTemplateCondition(i){
  const t = TEMPLATES[i]; if(!t || state.conditions.some(c => c.name === t.name)) return;
  const c = {id:uid(), name:t.name, symptoms:[...t.symptoms]}; state.conditions.push(c);
  if(!state.activeCondition) state.activeCondition = c.id;
  renderCondTabs(); renderSymptomChips(); scheduleAutosave(); renderManage();
}
function renameCondition(id, v){ const c = state.conditions.find(x => x.id === id); v = v.trim().slice(0,40); if(c && v){ c.name = v; renderCondTabs(); scheduleAutosave(); } }
async function deleteCondition(id){
  const c = state.conditions.find(x => x.id === id); if(!c) return;
  if(!(await confirmDialog('Remove "' + c.name + '"? Past entries stay saved but its symptom list goes away.', true))) return;
  state.conditions = state.conditions.filter(x => x.id !== id);
  if(state.activeCondition === id) state.activeCondition = state.conditions.length ? state.conditions[0].id : null;
  renderCondTabs(); renderSymptomChips(); scheduleAutosave(); renderManage();
}
function updMed(id, field, v){ const m = state.meds.find(x => x.id === id); if(!m) return; m[field] = String(v).trim().slice(0,60) || (field === 'name' ? m.name : ''); renderMedGroups(); renderHome(); scheduleAutosave(); }
function updMedNum(id, field, v){ const m = state.meds.find(x => x.id === id); if(!m) return; const n = parseInt(v, 10); if(field === 'left') m.left = (v === '' || !isFinite(n) || n < 0) ? null : Math.min(9999, n); else m.per = (isFinite(n) && n >= 1) ? Math.min(20, n) : 1; renderMedGroups(); renderHome(); scheduleAutosave(); renderManage(); }
async function manageRemoveMed(id){ await removeMed(id); renderManage(); }

/* ---------- behavior preferences ---------- */
function lsGet(k, d){ try{ const v = localStorage.getItem(k); return v === null ? d : v; }catch(e){ return d; } }
function readWeekStart(){ return lsGet('threadwell-weekstart', '0') === '1' ? 1 : 0; }
function cycleWeekStart(){ storageSet('threadwell-weekstart', readWeekStart() ? '0' : '1'); renderPrefLabels(); renderCalendar(); }
function cycleOpensTo(){ storageSet('threadwell-opens', lsGet('threadwell-opens','home') === 'home' ? 'log' : 'home'); renderPrefLabels(); }
function togglePref(name){ storageSet('threadwell-' + name, lsGet('threadwell-' + name, '0') === '1' ? '0' : '1'); applyPrefs(); }
function applyPrefs(){
  ['reduce-motion','hi-contrast'].forEach(n => { const on = lsGet('threadwell-' + n, '0') === '1'; document.documentElement.classList.toggle(n, on); });
  renderPrefLabels(); applyHiddenCards();
}
function renderPrefLabels(){
  const set = (id, t) => { const e = document.getElementById(id); if(e) e.textContent = t; };
  set('opensLabel', lsGet('threadwell-opens','home') === 'log' ? 'Log' : 'Home');
  set('weekLabel', readWeekStart() ? 'Monday' : 'Sunday');
  set('timeLabel', lsGet('threadwell-24h','0') === '1' ? '24-hour' : '12-hour');
  ['reduce-motion','hi-contrast'].forEach(n => set('pref-' + n, lsGet('threadwell-' + n, '0') === '1' ? 'On' : 'Off'));
  set('pinLabel', lsGet('threadwell-pin', '') ? 'On' : 'Off');
}
function logCardLabel(card){
  const h = card.querySelector('h2'); if(!h) return '';
  const t = h.firstChild && h.firstChild.nodeType === 3 ? h.firstChild.textContent : h.textContent;
  return t.split('—')[0].replace(/[^\p{L}\p{N}\s&'\/-]/gu,'').trim();
}
function hiddenCards(){ try{ return JSON.parse(lsGet('threadwell-hidden-cards','[]')) || []; }catch(e){ return []; } }
function applyHiddenCards(){
  const hid = hiddenCards();
  document.querySelectorAll('#view-log .card').forEach(c => { const l = logCardLabel(c); c.style.display = (l && hid.indexOf(l) >= 0) ? 'none' : ''; });
}
function renderCardToggles(){
  const el = document.getElementById('logCardToggles'); if(!el) return;
  const hid = hiddenCards();
  el.innerHTML = Array.from(document.querySelectorAll('#view-log .card')).map(logCardLabel).filter(Boolean).map(l => '<label class="ck"><input type="checkbox" ' + (hid.indexOf(l) < 0 ? 'checked' : '') + ' onchange="toggleLogCard(this.dataset.l, this.checked)" data-l="' + escapeHtml(l) + '"> ' + escapeHtml(l) + '</label>').join('');
}
function toggleLogCard(label, show){
  let hid = hiddenCards().filter(x => x !== label); if(!show) hid.push(label);
  storageSet('threadwell-hidden-cards', JSON.stringify(hid)); applyHiddenCards();
}

/* ---------- app lock PIN ---------- */
async function hashPin(pin){
  if(!(window.crypto && crypto.subtle)) throw new Error('unsupported');
  const salt = lsGet('threadwell-pin-salt', '');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,'0')).join('');
}
async function setupPin(){
  if(lsGet('threadwell-pin','')){
    if(await confirmDialog('Turn off the app lock PIN?', true)){ storageSet('threadwell-pin',''); renderPrefLabels(); }
    return;
  }
  const a = prompt('Choose a 4–6 digit PIN. It stays on this device only.'); if(a === null) return;
  if(!/^\d{4,6}$/.test(a)){ alert('The PIN must be 4 to 6 digits.'); return; }
  if(prompt('Enter the PIN again to confirm.') !== a){ alert('Those did not match.'); return; }
  try{
    storageSet('threadwell-pin-salt', String(Math.random()).slice(2) + Date.now());
    storageSet('threadwell-pin', await hashPin(a)); renderPrefLabels(); alert('App lock is on.');
  }catch(e){ alert('This browser cannot set a PIN here. Try the hosted version of the app.'); }
}
let lockedAt = 0, pinFails = 0;
function showLock(){ document.getElementById('lockPin').value = ''; document.getElementById('lockErr').textContent = ''; document.getElementById('lockOverlay').classList.remove('hidden'); setTimeout(() => document.getElementById('lockPin').focus(), 50); }
async function unlockApp(){
  const v = document.getElementById('lockPin').value;
  try{
    if(await hashPin(v) === lsGet('threadwell-pin','')){ pinFails = 0; document.getElementById('lockOverlay').classList.add('hidden'); return; }
  }catch(e){}
  pinFails++; document.getElementById('lockErr').textContent = pinFails >= 5 ? 'Too many tries. Use "Forgot PIN? Log out".' : 'Wrong PIN.'; document.getElementById('lockPin').value = '';
}
function forgotPin(){ storageSet('threadwell-pin',''); document.getElementById('lockOverlay').classList.add('hidden'); logOut(); }
document.addEventListener('visibilitychange', () => {
  if(document.hidden){ lockedAt = Date.now(); return; }
  if(currentUserId && lsGet('threadwell-pin','') && lockedAt && Date.now() - lockedAt >= lockAfterMs()) showLock();
});

/* ---------- first-run tour ---------- */
const TOUR = [
  ['👋','Welcome to Beyond Today','A private place to track how you feel, spot patterns, and be ready for appointments.'],
  ['✅','Check in each day','Tap Check in to record pain, energy and mood in a few seconds. Add symptoms, sleep or notes only if you want to.'],
  ['📋','See patterns and share','Trends shows what changes over time, and Report builds a one-page summary for your doctor. Tap ? any time for help.']
];
let tourI = 0;
function showTour(){ tourI = 0; renderTour(); document.getElementById('tourOverlay').classList.remove('hidden'); }
function renderTour(){
  const t = TOUR[tourI];
  document.getElementById('tourEmoji').textContent = t[0]; document.getElementById('tourTitle').textContent = t[1]; document.getElementById('tourText').textContent = t[2];
  document.getElementById('tourDots').innerHTML = TOUR.map((_,i) => '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;margin:0 3px;background:' + (i===tourI ? 'var(--juniper)' : 'var(--line)') + '"></span>').join('');
  document.getElementById('tourNext').textContent = tourI === TOUR.length - 1 ? 'Get started' : 'Next';
}
function tourNext(){ if(tourI >= TOUR.length - 1){ endTour(); return; } tourI++; renderTour(); }
function endTour(){ storageSet('threadwell-tour','1'); document.getElementById('tourOverlay').classList.add('hidden'); }

/* ---------- batch 2: severity, restore, timeline, time format ---------- */
function gateLog(l){ return (!l || l.touched === undefined || l.touched.pain || l.touched.energy || l.touched.mood) ? l : undefined; }
const _origRSC = renderSymptomChips;
renderSymptomChips = function(){ _origRSC(); renderSymSeverity(); };
function renderSymSeverity(){
  const el = document.getElementById('symSeverity'); if(!el) return;
  const cid = state.activeCondition; const log = currentLog();
  const on = log.symptomsByCondition[cid] || []; const sev = log.symptomSeverity || {};
  el.innerHTML = on.map(sn => { const k = cid + '|' + sn; const cur = sev[k] || 0;
    return '<div class="sv"><span>' + escapeHtml(sn) + '</span><div class="sv-opts">' + [1,2,3,4,5].map(n => '<button class="sv-b ' + (cur===n?'on':'') + '" data-k="' + escapeHtml(k) + '" data-n="' + n + '" onclick="setSeverity(this.dataset.k, +this.dataset.n)" aria-label="' + escapeHtml(sn) + ' severity ' + n + '">' + n + '</button>').join('') + '</div></div>';
  }).join('') + (on.length ? '<div class="sub" style="margin-top:6px;">Tap 1 (mild) to 5 (severe) for each symptom.</div>' : '');
}
function setSeverity(k, n){
  const log = ensureLog(viewingDate); if(!log.symptomSeverity) log.symptomSeverity = {};
  if(log.symptomSeverity[k] === n) delete log.symptomSeverity[k]; else log.symptomSeverity[k] = n;
  scheduleAutosave(); renderSymSeverity();
}
async function importBackup(ev){
  const f = ev.target.files[0]; ev.target.value = ''; if(!f) return;
  if(f.size > 8e6){ alert('That file is too large to be a Beyond Today backup.'); return; }
  let obj; try{ obj = JSON.parse(await f.text()); }catch(e){ alert('That does not look like a Beyond Today backup file.'); return; }
  const t = obj && (obj.tracking || obj);
  if(!t || typeof t !== 'object' || !Array.isArray(t.conditions) || !t.logs || typeof t.logs !== 'object' || Array.isArray(t.logs)){ alert('That file is not a Beyond Today backup.'); return; }
  logEvent('data_restored');
  const conditions = t.conditions.filter(c => c && typeof c.id === 'string' && typeof c.name === 'string').map(c => ({id:c.id, name:c.name.slice(0,40), symptoms:Array.isArray(c.symptoms) ? c.symptoms.filter(x => typeof x === 'string').slice(0,60) : []}));
  const meds = (Array.isArray(t.meds) ? t.meds : []).filter(m => m && typeof m.id === 'string' && typeof m.name === 'string').map(m => ({id:m.id, name:m.name.slice(0,60), time:typeof m.time === 'string' ? m.time : 'Morning', dose:m.dose, refill:m.refill, left:m.left, per:m.per}));
  const n = Object.keys(t.logs).length;
  if(!(await confirmDialog('Restore ' + n + ' logged days, ' + conditions.length + ' conditions and ' + meds.length + ' medications from this file? This replaces everything currently in your account.', true))) return;
  state = sanitizeState({conditions, activeCondition:(conditions.find(c => c.id === t.activeCondition) || conditions[0] || {}).id || null, meds, logs:JSON.parse(JSON.stringify(t.logs)), quietHours:!!t.quietHours, episodes:Array.isArray(t.episodes) ? t.episodes : [], events:Array.isArray(t.events) ? t.events : [], experiments:Array.isArray(t.experiments) ? t.experiments : [], appointments:Array.isArray(t.appointments) ? t.appointments : [], visitNotes:Array.isArray(t.visitNotes) ? t.visitNotes : [], importedDocs:Array.isArray(t.importedDocs) ? t.importedDocs : [], dismissedChanges:Array.isArray(t.dismissedChanges) ? t.dismissedChanges : [], medicalId:(t.medicalId && typeof t.medicalId === 'object') ? t.medicalId : undefined, reportQuestions:typeof t.reportQuestions === 'string' ? t.reportQuestions.slice(0,1000) : ''});
  const ok = await persist(); render(); closeAccount();
  alert(ok ? 'Backup restored. Photos stored in another account will not load.' : 'Restored on screen, but saving failed. Tap Save now on the Log screen.');
}
function renderTimeline(){ ensureExtras();
  const el = document.getElementById('timelineBox'); if(!el) return;
  const q = (document.getElementById('tlSearch').value || '').trim().toLowerCase();
  const rows = Object.keys(state.logs).sort().reverse().map(ds => {
    const l = state.logs[ds]; const evs = state.events.filter(e => e.date === ds).map(e => e.label); const sy = [];
    Object.keys(l.symptomsByCondition || {}).forEach(cid => (l.symptomsByCondition[cid] || []).forEach(x => sy.push(x)));
    return {ds, l, evs, sy, hay:[l.note || '', evs.join(' '), (l.triggers || []).join(' '), sy.join(' ')].join(' ').toLowerCase()};
  }).filter(r => (r.l.note || r.evs.length || r.sy.length) && (!q || r.hay.indexOf(q) >= 0)).slice(0, q || window.__tlAll ? 60 : 8);
  const more = !q && !window.__tlAll && rows.length === 8;
  const nice = ds => new Date(ds + 'T00:00:00').toLocaleDateString(undefined, { weekday:'short', month:'short', day:'numeric', year: ds.slice(0,4) === todayStr().slice(0,4) ? undefined : 'numeric' });
  el.innerHTML = rows.length ? rows.map(r => '<div class="mrow" style="cursor:pointer;" onclick="jumpToDay(\'' + r.ds + '\')"><b>' + nice(r.ds) + '</b>' + (gateLog(r.l) ? ' <small>pain ' + r.l.pain + '</small>' : '') + '<br><small>' + escapeHtml([r.l.note ? r.l.note.slice(0,120) : '', r.evs.length ? '📍 ' + r.evs.join(', ') : '', r.sy.length ? 'Symptoms: ' + r.sy.join(', ') : ''].filter(Boolean).join(' · ')) + '</small></div>').join('')
    : '<div class="neutral">' + (q ? 'Nothing matches that search.' : 'Notes, events, and symptoms you log will show up here.') + '</div>';
  if(more) el.innerHTML += '<button class="ghost" style="margin-top:10px;" onclick="window.__tlAll=true;renderTimeline()">Show more</button>';
}
function fmtTime(t){
  if(!t || lsGet('threadwell-24h','0') === '1') return t;
  const a = t.split(':'); let h = +a[0]; const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + a[1] + ' ' + ap;
}
function toggleTimeFmt(){ storageSet('threadwell-24h', lsGet('threadwell-24h','0') === '1' ? '0' : '1'); renderPrefLabels(); renderEpisodes(); }

/* ---------- activity, effort, readiness and sleep scores (all estimated on this device from your own entries) ---------- */
function actsOn(ds){ return (state.activities || []).filter(a => a.date === ds); }
function effortScore(ds){ const load = actsOn(ds).reduce((t, a) => t + a.min * a.effort, 0); return load ? Math.round(100 * (1 - Math.exp(-load / 600))) : 0; }
function sleepScoreOf(l){
  if(!hasSleep(l)) return null;
  const dur = Math.min(1, l.sleep / 8) * 100;
  let sc = typeof l.sleepQuality === 'number' ? 0.6 * dur + 0.4 * l.sleepQuality * 10 : dur;
  if(l.wokeUp) sc -= 8;
  return Math.max(0, Math.min(100, Math.round(sc)));
}
const tv = (l, k) => (l && (l.touched === undefined || l.touched[k])) ? l[k] : null;
function addDays(ds, n){ const d = new Date(ds + 'T00:00:00'); d.setDate(d.getDate() + n); return toDs(d); }
function readiness(ds, skipWear){
  const l = state.logs[ds]; if(!l) return null;
  const parts = []; let today = false;
  const sl = sleepScoreOf(l); if(sl !== null){ parts.push([sl, 0.35]); today = true; }
  const en = tv(l, 'energy'); if(en !== null){ parts.push([en * 10, 0.2]); today = true; }
  const pn = tv(l, 'pain'); if(pn !== null){ parts.push([100 - pn * 10, 0.15]); today = true; }
  const md = tv(l, 'mood'); if(md !== null){ parts.push([md * 10, 0.1]); today = true; }
  const hr = l.measures && l.measures.hr;
  if(!skipWear && typeof hr === 'number'){
    const prev = []; for(let i = 1; i <= 14; i++){ const p = state.logs[addDays(ds, -i)]; if(p && p.measures && typeof p.measures.hr === 'number') prev.push(p.measures.hr); }
    if(prev.length >= 3){ const base = prev.reduce((a, b) => a + b, 0) / prev.length; parts.push([Math.max(0, Math.min(100, 100 - Math.max(0, hr - base) * 10)), 0.1]); today = true; }
  }
  const hv = l.measures && l.measures.hrv;
  if(!skipWear && typeof hv === 'number'){
    const pv = []; for(let i = 1; i <= 14; i++){ const p = state.logs[addDays(ds, -i)]; if(p && p.measures && typeof p.measures.hrv === 'number') pv.push(p.measures.hrv); }
    if(pv.length >= 3){ const b2 = pv.reduce((a, b) => a + b, 0) / pv.length; parts.push([Math.max(0, Math.min(100, 50 + (hv / b2 - 1) * 150)), 0.1]); today = true; }
  }
  const yd = addDays(ds, -1); if(state.logs[yd] || actsOn(yd).length) parts.push([100 - effortScore(yd), 0.1]);
  if(!today || parts.length < 2) return null;
  const w = parts.reduce((t, p) => t + p[1], 0);
  return Math.round(parts.reduce((t, p) => t + p[0] * p[1], 0) / w);
}
const effortBand = v => v >= 80 ? 'Very high' : v >= 60 ? 'High' : v >= 30 ? 'Moderate' : v > 0 ? 'Light' : 'Rest';
const readyBand = v => v >= 70 ? 'High' : v >= 40 ? 'Medium' : 'Low';
function ringHtml(label, val, sub){ return '<div class="ring-wrap"><div class="ring" style="--p:' + (val == null ? 0 : val) + '"><span>' + (val == null ? '–' : val) + '</span></div><div class="ring-l">' + label + '</div><small>' + sub + '</small></div>'; }
function renderScoreCard(){
  const el = document.getElementById('scoreCard'); if(!el) return;
  const t = todayStr(); const eff = effortScore(t), rd = readiness(t), ss = sleepScoreOf(state.logs[t]);
  let tip = 'Log your sleep and a check-in to see readiness.';
  if(rd != null){ tip = 'Readiness is ' + readyBand(rd).toLowerCase() + ' today.'; if(eff >= 60 && rd < 40) tip += ' A hard day on a low-readiness day may be worth pacing.'; }
  el.innerHTML = '<div class="rings">' + ringHtml('Readiness', rd, rd == null ? 'needs a check-in' : readyBand(rd)) + ringHtml('Effort', eff, effortBand(eff)) + ringHtml('Sleep', ss, ss == null ? 'not logged' : (ss >= 80 ? 'Good' : ss >= 60 ? 'Fair' : 'Low')) + '</div><div class="sub" style="margin-top:12px;">' + tip + ' <span style="opacity:.8">Estimates from your own entries, not medical advice.</span></div>';
}
const _renderHomeBase = renderHome;
renderHome = function(){ _renderHomeBase(); renderScoreCard(); };
function addActivity(){
  ensureExtras();
  const min = Math.round(Number(document.getElementById('actMin').value));
  if(!(min >= 1 && min <= 1440)){ alert('Enter how many minutes (1 to 1440).'); return; }
  state.activities.push({ id: uid(), date: viewingDate, type: document.getElementById('actType').value, min, effort: Math.max(1, Math.min(10, parseInt(document.getElementById('actEffort').value, 10) || 5)) });
  document.getElementById('actMin').value = '';
  scheduleAutosave(); renderActivities(); showToast('Activity added ✓');
}
function delActivity(id){ ensureExtras(); state.activities = state.activities.filter(a => a.id !== id); scheduleAutosave(); renderActivities(); }
function renderActivities(){
  const el = document.getElementById('actList'); if(!el) return; ensureExtras();
  const list = actsOn(viewingDate);
  el.innerHTML = list.filter(a => !a.ex).map(a => '<div class="li"><span>' + escapeHtml(a.type) + ' · ' + a.min + ' min · effort ' + a.effort + '</span><button onclick="delActivity(\'' + a.id + '\')" aria-label="Delete activity">✕</button></div>').join('') + (list.length ? '<div class="sub" style="margin-top:8px;">Effort for this day: <b>' + effortScore(viewingDate) + '</b> (' + effortBand(effortScore(viewingDate)).toLowerCase() + ')</div>' : '');
}
const _renderLogExtrasBase = renderLogExtras;
renderLogExtras = function(){ _renderLogExtrasBase(); renderActivities(); };
/* ---------- strength training and muscle strain (estimated on this device from your own entries) ---------- */
const MUSCLES = {chest:'Chest', back:'Back', shoulders:'Shoulders', biceps:'Biceps', triceps:'Triceps', core:'Core', quads:'Quads', glutes:'Glutes and hamstrings', calves:'Calves'};
const STRENGTH_EX = [
  ['Chest', [['Bench press',{chest:1,triceps:.4,shoulders:.3}],['Push-up',{chest:1,triceps:.4,shoulders:.3,core:.2}],['Incline press',{chest:1,shoulders:.5,triceps:.3}],['Chest fly',{chest:1}],['Dips',{chest:.7,triceps:.8}]]],
  ['Back', [['Pull-up',{back:1,biceps:.5}],['Lat pulldown',{back:1,biceps:.4}],['Barbell row',{back:1,biceps:.4}],['Seated row',{back:1,biceps:.3}],['Deadlift',{back:.7,glutes:1,quads:.4,core:.3}]]],
  ['Shoulders', [['Overhead press',{shoulders:1,triceps:.4}],['Lateral raise',{shoulders:1}],['Face pull',{shoulders:.7,back:.4}]]],
  ['Arms', [['Bicep curl',{biceps:1}],['Hammer curl',{biceps:1}],['Tricep extension',{triceps:1}],['Tricep pushdown',{triceps:1}]]],
  ['Legs', [['Squat',{quads:1,glutes:.7,core:.2}],['Lunge',{quads:.8,glutes:.8}],['Leg press',{quads:1,glutes:.5}],['Romanian deadlift',{glutes:1,back:.4}],['Hip thrust',{glutes:1}],['Leg curl',{glutes:.8}],['Calf raise',{calves:1}]]],
  ['Core', [['Plank',{core:1}],['Crunch',{core:1}],['Leg raise',{core:1}],['Russian twist',{core:1}]]]
];
const EX_MAP = {}; STRENGTH_EX.forEach(g => g[1].forEach(e => { EX_MAP[e[0]] = e[1]; }));
function renderStrengthPicker(){
  const sel = document.getElementById('stEx'); if(!sel || sel.options.length) return;
  sel.innerHTML = '<option value="auto">Detect automatically</option>' + STRENGTH_EX.map(g => '<optgroup label="' + g[0] + '">' + g[1].map(e => '<option>' + e[0] + '</option>').join('') + '</optgroup>').join('');
}
function strengthOn(ds){ return (state.activities || []).filter(a => a.date === ds && a.ex); }
function addStrength(){
  ensureExtras();
  const ex = document.getElementById('stEx').value; if(!EX_MAP[ex]){ alert('Pick an exercise first, or use Start live set to detect it automatically.'); return; }
  const sets = Math.round(Number(document.getElementById('stSets').value)), reps = Math.round(Number(document.getElementById('stReps').value));
  if(!(sets >= 1 && sets <= 30) || !(reps >= 1 && reps <= 200)){ alert('Enter sets (1 to 30) and reps (1 to 200).'); return; }
  const wt = Number(document.getElementById('stWt').value);
  const effort = Math.max(1, Math.min(10, parseInt(document.getElementById('stEffort').value, 10) || 7));
  const rec = { id: uid(), date: viewingDate, type: 'Strength', min: Math.max(1, Math.round(sets * 2.5)), effort, ex, sets, reps };
  if(wt > 0) rec.wt = Math.min(2000, Math.round(wt * 10) / 10);
  state.activities.push(rec);
  scheduleAutosave(); renderActivities(); renderStrength(); showToast('Exercise added ✓');
}
function delStrength(id){ ensureExtras(); state.activities = state.activities.filter(a => a.id !== id); scheduleAutosave(); renderActivities(); renderStrength(); }
// load per muscle on one day: sets x reps x effort, weighted by how much each muscle is involved
function muscleLoadOn(ds){
  const out = {}; strengthOn(ds).forEach(a => { const m = EX_MAP[a.ex]; if(!m) return; const base = a.sets * a.reps * a.effort; Object.keys(m).forEach(k => { out[k] = (out[k] || 0) + base * m[k]; }); });
  return out;
}
// strain 0-100: recent load with a half-life of about 1.5 days, so it eases as you recover
function muscleStrain(ref){
  const end = ref || todayStr(), out = {};
  for(let i = 0; i < 6; i++){ const ds = addDays(end, -i), L = muscleLoadOn(ds), w = Math.pow(0.5, i / 1.5); Object.keys(L).forEach(k => { out[k] = (out[k] || 0) + L[k] * w; }); }
  Object.keys(out).forEach(k => { out[k] = Math.round(100 * (1 - Math.exp(-out[k] / 450))); });
  return out;
}
const strainBand = v => v >= 65 ? 'High' : v >= 40 ? 'Moderate' : v >= 15 ? 'Light' : 'Fresh';
function weeklyMuscleSets(ref){
  const end = ref || todayStr(), out = {};
  for(let i = 0; i < 7; i++){ strengthOn(addDays(end, -i)).forEach(a => { const m = EX_MAP[a.ex]; if(!m) return; Object.keys(m).forEach(k => { if(m[k] >= .7){ const o = out[k] || (out[k] = { sets: 0, reps: 0 }); o.sets += a.sets; o.reps += a.sets * a.reps; } }); }); }
  return out;
}
function strainHtml(){
  const st = muscleStrain(), wk = weeklyMuscleSets(), keys = Object.keys(MUSCLES).filter(k => (st[k] || 0) > 0 || wk[k]);
  if(!keys.length) return '<div class="sub" style="margin-top:10px;">No strength exercises logged in the last few days.</div>';
  keys.sort((a, b) => (st[b] || 0) - (st[a] || 0));
  const col = v => v >= 65 ? 'var(--bad,#C2503F)' : v >= 40 ? 'var(--gold,#B8860B)' : 'var(--juniper)';
  const rows = keys.map(k => { const v = st[k] || 0, w = wk[k]; return '<div class="mstrain"><div class="mst-top"><b>' + MUSCLES[k] + '</b><span style="color:' + col(v) + '">' + strainBand(v) + ' · ' + v + '</span></div><div class="mst-bar"><i style="width:' + Math.max(3, v) + '%;background:' + col(v) + '"></i></div><small>' + (w ? w.sets + ' sets · ' + w.reps + ' reps this week' : 'worked as a helper muscle') + '</small></div>'; }).join('');
  const hot = keys.filter(k => (st[k] || 0) >= 65).map(k => MUSCLES[k].toLowerCase());
  const tip = hot.length ? 'Your ' + hot.join(' and ') + (hot.length > 1 ? ' are' : ' is') + ' under high strain. A rest day or a different muscle group may help them recover.' : 'Nothing is under high strain right now.';
  return '<div class="mst-wrap">' + rows + '</div><div class="sub" style="margin-top:10px;">' + tip + ' These are estimates from your own entries, not medical measurements. Stop and ask your care team if something hurts or feels wrong.</div>';
}
function renderStrength(){
  renderStrengthPicker();
  const el = document.getElementById('stList'), sm = document.getElementById('stStrain'), tr = document.getElementById('stTrend');
  if(el){ const l = strengthOn(viewingDate); el.innerHTML = l.map(a => '<div class="li"><span>' + escapeHtml(a.ex) + ' · ' + a.sets + ' × ' + a.reps + (a.wt ? ' @ ' + a.wt + ' lb' : '') + ' · effort ' + a.effort + '</span><button onclick="delStrength(\'' + a.id + '\')" aria-label="Delete exercise">✕</button></div>').join(''); }
  const h = strainHtml();
  if(sm) sm.innerHTML = '<h3 style="margin:16px 0 4px;font-size:15px;">Muscle strain</h3>' + h;
  if(tr) tr.innerHTML = h;
}
/* ---------- live set: automatic rep counting from the phone's motion sensor ---------- */
const LS = { auto: false, locked: false, repT: [], state: 'idle', n: 0, set: 1, ex: '', wt: 0, effort: 7, buf: [], up: false, lastRep: 0, t0: 0, tick: null, wake: null };
const fmtClock = sec => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
// feed one accelerometer sample (t in ms, x/y/z in m/s²). Counts one rep per full up-and-down cycle on the busiest axis.
function lsFeed(t, x, y, z, gm){
  const b = LS.buf; b.push([t, x, y, z, typeof gm === 'number' ? gm : null]);
  while(b.length && t - b[0][0] > 3500) b.shift();
  if(b.length < 25 || LS.state !== 'running') return;
  let best = 1, bestSd = 0, bestMean = 0;
  for(let k = 1; k <= 3; k++){
    let m = 0; for(let i = 0; i < b.length; i++) m += b[i][k]; m /= b.length;
    let v = 0; for(let i = 0; i < b.length; i++) v += (b[i][k] - m) * (b[i][k] - m); v = Math.sqrt(v / b.length);
    if(v > bestSd){ bestSd = v; best = k; bestMean = m; }
  }
  if(bestSd < 0.45){ LS.up = false; return; }                    // not moving enough to be a rep
  let sm = 0; const n = Math.min(5, b.length); for(let i = b.length - n; i < b.length; i++) sm += b[i][best]; sm = sm / n - bestMean;
  const hi = 0.55 * bestSd;
  if(!LS.up && sm > hi) LS.up = true;
  else if(LS.up && sm < -hi){ LS.up = false; if(t - LS.lastRep > 650){ if(LS.lastRep) LS.repT.push((t - LS.lastRep) / 1000); LS.lastRep = t; lsAdj(1, true); lsClassify(); } }
}

/* Exercise detection from motion. Each exercise has a rough motion signature:
   v = how much of the movement is along gravity (0 sideways .. 1 straight up and down), r = rotation (0..1),
   a = movement size (0..1), t = seconds per rep. We compare what the sensor saw with each signature. */
const EX_SIG = {
  'Squat':{v:.95,r:.05,a:.55,t:2.8}, 'Deadlift':{v:.9,r:.12,a:.65,t:3.5}, 'Lunge':{v:.8,r:.15,a:.5,t:3.2},
  'Push-up':{v:.9,r:.05,a:.35,t:2.0}, 'Bench press':{v:.9,r:.10,a:.4,t:2.8}, 'Overhead press':{v:.9,r:.15,a:.45,t:2.6},
  'Bicep curl':{v:.6,r:.70,a:.45,t:2.6}, 'Hammer curl':{v:.6,r:.40,a:.45,t:2.6}, 'Lateral raise':{v:.5,r:.45,a:.4,t:2.8},
  'Tricep extension':{v:.7,r:.35,a:.35,t:2.8}, 'Barbell row':{v:.35,r:.15,a:.5,t:2.4}, 'Seated row':{v:.15,r:.10,a:.45,t:2.8},
  'Lat pulldown':{v:.8,r:.12,a:.4,t:2.8}, 'Pull-up':{v:.95,r:.10,a:.6,t:2.6}, 'Crunch':{v:.4,r:.30,a:.3,t:1.8}, 'Leg raise':{v:.6,r:.2,a:.4,t:2.4}
};
function lsFeatures(){
  const b = LS.buf; if(b.length < 40 || LS.repT.length < 2) return null;
  const n = b.length; let m = [0, 0, 0]; for(const p of b){ m[0] += p[1]; m[1] += p[2]; m[2] += p[3]; } m = m.map(v => v / n);
  const gl = Math.hypot(m[0], m[1], m[2]) || 1, g = m.map(v => v / gl);
  const C = [[0,0,0],[0,0,0],[0,0,0]];
  for(const p of b){ const d = [p[1] - m[0], p[2] - m[1], p[3] - m[2]]; for(let i = 0; i < 3; i++) for(let j = 0; j < 3; j++) C[i][j] += d[i] * d[j] / n; }
  let e = [1, 1, 1]; let lam = 0;                                    // power iteration: main direction of movement
  for(let it = 0; it < 25; it++){ const w = [0, 1, 2].map(i => C[i][0] * e[0] + C[i][1] * e[1] + C[i][2] * e[2]); lam = Math.hypot(w[0], w[1], w[2]) || 1; e = w.map(v => v / lam); }
  const vert = Math.min(1, Math.abs(e[0] * g[0] + e[1] * g[1] + e[2] * g[2]));
  const amp = Math.min(1, Math.sqrt(lam) / 6);
  const gy = b.filter(p => p[4] !== null); let rot = null;
  if(gy.length > 20){ let q = 0; for(const p of gy) q += p[4] * p[4]; rot = Math.min(1, Math.sqrt(q / gy.length) / 250); }
  const ts = LS.repT.slice().sort((a, c) => a - c), tempo = ts[Math.floor(ts.length / 2)];
  return { vert, amp, rot, tempo };
}
function lsRank(f){
  const sc = Object.keys(EX_SIG).map(k => { const T = EX_SIG[k];
    const d = 1.5 * Math.pow(f.vert - T.v, 2) + 0.6 * Math.pow(f.amp - T.a, 2) + 0.5 * Math.pow((f.tempo - T.t) / 3, 2) + (f.rot === null ? 0 : 1.2 * Math.pow(f.rot - T.r, 2));
    return [k, Math.exp(-d * 12)]; });
  const tot = sc.reduce((t, x) => t + x[1], 0) || 1;
  return sc.map(x => [x[0], x[1] / tot]).sort((a, c) => c[1] - a[1]);
}
function lsShowGuess(){
  const box = document.getElementById('lsGuess'); if(!box) return;
  if(!LS.auto){ box.innerHTML = ''; return; }
  const f = lsFeatures(); const ranked = f ? lsRank(f) : null;
  const alts = (ranked ? ranked.slice(0, 4).map(x => x[0]) : []).filter(x => x !== LS.ex).slice(0, 3);
  box.innerHTML = LS.ex ? '<div class="ls-guess"><small>Detected</small> <b>' + LS.ex + '</b>' + (LS.locked ? '' : ' <small>(best guess)</small>') + '</div><div class="ls-alts"><small>Not right?</small>' + alts.map(a => '<button onclick="lsPick(\'' + a.replace(/'/g, "") + '\')">' + a + '</button>').join('') + '</div>' : '<div class="ls-guess"><small>Start moving. I will tell you which exercise this looks like after a few reps.</small></div>';
}
function lsSetEx(name){
  LS.ex = name; const m = EX_MAP[name], main = Object.keys(m).filter(k => m[k] >= .7).map(k => MUSCLES[k]), help = Object.keys(m).filter(k => m[k] < .7).map(k => MUSCLES[k]);
  document.getElementById('lsEx').textContent = name;
  document.getElementById('lsMuscles').textContent = 'Working: ' + main.join(', ') + (help.length ? ' · also ' + help.join(', ') : '');
}
function lsPick(name){ if(!EX_MAP[name]) return; LS.locked = true; lsSetEx(name); lsShowGuess(); if(LS.state === 'pick'){ LS.state = 'running'; lsMain(); } }
function lsClassify(){
  if(!LS.auto || LS.locked || LS.n < 3) return;
  const f = lsFeatures(); if(!f) return;
  const r = lsRank(f); lsSetEx(r[0][0]);
  if(LS.n >= 6) LS.locked = true;
  lsShowGuess();
}
function lsOnMotion(e){ const a = e.accelerationIncludingGravity, r = e.rotationRate; if(a && a.x != null) lsFeed(performance.now(), a.x, a.y, a.z, r && r.alpha != null ? Math.sqrt(r.alpha * r.alpha + r.beta * r.beta + r.gamma * r.gamma) : null); }
function lsRender(){
  document.getElementById('lsCount').textContent = LS.n;
  document.getElementById('lsSetNo').textContent = 'Set ' + LS.set;
  const main = document.getElementById('lsMain'), sec = document.getElementById('lsSecond');
  if(LS.state === 'idle'){ main.textContent = 'Start set'; sec.style.display = 'none'; }
  else if(LS.state === 'running'){ main.textContent = 'Finish set'; sec.style.display = 'none'; }
  else if(LS.state === 'pick'){ main.textContent = 'Finish set'; sec.style.display = 'none'; }
  else { main.textContent = 'Next set'; sec.textContent = 'Finish workout'; sec.style.display = ''; }
}
function lsAdj(d, auto){
  if(LS.state === 'idle' && !auto){ LS.state = 'running'; lsStartTimer(); }
  LS.n = Math.max(0, Math.min(200, LS.n + d)); lsRender();
  const c = document.getElementById('lsCount'); c.classList.add('pop'); setTimeout(() => c.classList.remove('pop'), 130);
  if(auto && navigator.vibrate){ try{ navigator.vibrate(25); }catch(e){} }
}
function lsStartTimer(){ clearInterval(LS.tick); LS.t0 = Date.now(); LS.tick = setInterval(() => { document.getElementById('lsTime').textContent = fmtClock((Date.now() - LS.t0) / 1000); }, 500); }
function openLiveSet(){
  const ex = document.getElementById('stEx').value, auto = ex === 'auto'; if(!auto && !EX_MAP[ex]) return;
  LS.auto = auto; LS.locked = !auto; LS.repT = []; LS.wt = Number(document.getElementById('stWt').value) || 0; LS.effort = parseInt(document.getElementById('stEffort').value, 10) || 7;
  LS.n = 0; LS.state = 'idle'; LS.buf = []; LS.up = false; clearInterval(LS.tick);
  if(auto){ LS.ex = ''; document.getElementById('lsEx').textContent = 'Detecting exercise'; document.getElementById('lsMuscles').textContent = 'Hold or strap your phone, then start moving'; LS.set = 1; }
  else { lsSetEx(ex); LS.set = strengthOn(viewingDate).filter(a => a.ex === ex).length + 1; }
  document.getElementById('lsStatus').textContent = auto ? 'Tap Start set and begin your exercise. The app works out which one it is and counts your reps.' : 'Tap Start set, then begin. Reps are counted for you. Use + or − if the count is off.';
  document.getElementById('lsTime').textContent = '0:00'; document.getElementById('lsStrain').innerHTML = '';
  lsShowGuess(); lsRender(); document.getElementById('liveSet').classList.remove('hidden');
}
async function lsMain(){
  if(LS.state === 'idle'){
    let sensor = typeof DeviceMotionEvent !== 'undefined', msg = 'Counting reps. Keep moving at a steady pace.';
    try{
      if(sensor && typeof DeviceMotionEvent.requestPermission === 'function'){ const r = await DeviceMotionEvent.requestPermission(); if(r !== 'granted'){ sensor = false; } }
    }catch(e){ sensor = false; }
    if(sensor){ window.addEventListener('devicemotion', lsOnMotion); } else msg = 'Motion sensor not available here, so tap "+ rep" for each rep.';
    try{ if(navigator.wakeLock) LS.wake = await navigator.wakeLock.request('screen'); }catch(e){}
    LS.state = 'running'; LS.buf = []; LS.up = false; LS.lastRep = 0; LS.repT = []; if(LS.auto && LS.set > 1) LS.locked = false; lsStartTimer();
    document.getElementById('lsStatus').textContent = msg; lsRender();
  } else if(LS.state === 'running'){
    if(LS.n > 0 && !LS.ex){        // auto mode but not enough reps to tell: ask which exercise
      LS.state = 'pick'; window.removeEventListener('devicemotion', lsOnMotion);
      document.getElementById('lsStatus').textContent = 'Not enough reps to tell which exercise this was. Pick one:';
      const names = Object.keys(EX_MAP); document.getElementById('lsGuess').innerHTML = '<div class="ls-alts">' + names.map(a => '<button onclick="lsPick(\'' + a + '\')">' + a + '</button>').join('') + '</div>';
      return;
    }
    window.removeEventListener('devicemotion', lsOnMotion);
    if(LS.n > 0){
      ensureExtras();
      const rec = { id: uid(), date: viewingDate, type: 'Strength', min: 3, effort: LS.effort, ex: LS.ex, sets: 1, reps: LS.n };
      if(LS.wt > 0) rec.wt = LS.wt;
      state.activities.push(rec); scheduleAutosave(); renderActivities(); renderStrength();
    }
    LS.state = 'rest'; clearInterval(LS.tick); LS.t0 = Date.now();
    LS.tick = setInterval(() => { document.getElementById('lsTime').textContent = 'Rest ' + fmtClock((Date.now() - LS.t0) / 1000); }, 500);
    document.getElementById('lsStatus').textContent = LS.n > 0 ? 'Set saved: ' + LS.n + ' reps. Here is how your muscles are doing.' : 'No reps counted, so nothing was saved.';
    document.getElementById('lsStrain').innerHTML = '<h3 style="margin:0 0 4px;font-size:15px;">Muscle strain</h3>' + strainHtml();
    lsRender();
  } else {            // rest -> next set
    LS.set++; LS.n = 0; LS.state = 'idle'; LS.buf = []; LS.repT = []; clearInterval(LS.tick); if(LS.auto) LS.locked = false;
    document.getElementById('lsTime').textContent = '0:00'; document.getElementById('lsStrain').innerHTML = '';
    document.getElementById('lsStatus').textContent = 'Tap Start set when you are ready.'; lsRender();
  }
}
function lsSecond(){ closeLiveSet(); }
function closeLiveSet(){
  window.removeEventListener('devicemotion', lsOnMotion); clearInterval(LS.tick);
  try{ if(LS.wake){ LS.wake.release(); LS.wake = null; } }catch(e){}
  LS.state = 'idle'; document.getElementById('liveSet').classList.add('hidden');
}
/* ---------- Food & exercise: meals, calories, steps ---------- */
let fxTab = 'food';
const MEAL_TYPES = ['Breakfast','Lunch','Dinner','Snack'];
const FOOD_GUIDE = [
  { keys:['migraine','headache','cluster'], title:'Migraine and headaches',
    eat:['Regular meals, so you do not go long stretches without eating','Water spread through the day','Magnesium-rich foods: leafy greens, nuts, seeds, whole grains','Plenty of fruit and vegetables'],
    watch:['Skipped meals and big swings in how much you eat','Alcohol, especially red wine','Sudden changes in caffeine (too much or stopping suddenly)','For some people: aged cheese, cured meats, or other personal triggers'],
    tip:'Your Possible triggers log can show whether any food really lines up with your bad days.' },
  { keys:['diabetes','prediabetes','blood sugar','glucose','insulin'], title:'Blood sugar and diabetes',
    eat:['Non-starchy vegetables, beans and lentils','Whole grains in sensible portions','Fish, eggs, poultry and other lean protein','Nuts, seeds and olive oil'],
    watch:['Sugary drinks and juice','Sweets and refined white bread, pasta and rice in large portions','Eating most of your carbohydrates in one sitting'],
    tip:'Timing and amounts matter more if you take diabetes medicine. A diabetes educator or dietitian can build a plan for you.' },
  { keys:['hypertension','blood pressure','high blood pressure'], title:'Blood pressure',
    eat:['Fruit and vegetables','Whole grains, beans and nuts','Fish and low-fat dairy','Herbs, spices and lemon instead of salt'],
    watch:['Salt and sodium: canned soups, processed and restaurant food','Cured and processed meats','Heavy drinking'],
    tip:'Potassium-rich foods can help, but check with your doctor first if you have kidney problems or take certain blood pressure medicines.' },
  { keys:['arthritis','osteoarthritis','rheumatoid','lupus','fibromyalgia','joint','gout','chronic pain','inflammat','psoriasis'], title:'Joints, pain and inflammation',
    eat:['A Mediterranean-style pattern: vegetables, fruit, whole grains, beans','Oily fish such as salmon or sardines','Olive oil, nuts and seeds'],
    watch:['Sugary drinks and heavily processed foods','Too much alcohol','For gout: red meat, shellfish and beer are common triggers'],
    tip:'Some medicines, like blood thinners, interact with foods. Ask your pharmacist before you change what you eat.' },
  { keys:['ibs','irritable','crohn','colitis','digestive','bowel','celiac','coeliac','gastro'], title:'Digestive health',
    eat:['Regular meal times and smaller portions','Fiber that suits you, added slowly','Plenty of water','Simple home-cooked meals while you look for triggers'],
    watch:['Foods you notice set off symptoms','Large, fatty or very spicy meals','Fizzy drinks and too much caffeine or alcohol'],
    tip:'A low-FODMAP trial helps some people with IBS, but it works best when a dietitian guides it. For celiac disease, gluten must be avoided completely.' },
  { keys:['gerd','reflux','heartburn'], title:'Acid reflux',
    eat:['Smaller, more frequent meals','Oatmeal, vegetables, lean protein, non-citrus fruit','Finishing dinner 2 to 3 hours before lying down'],
    watch:['Fatty or fried food','Chocolate, mint, coffee, alcohol','Citrus, tomato and spicy food if they bother you'],
    tip:'Notice your own triggers, since they differ from person to person.' },
  { keys:['asthma','copd','allergy','allergies','eczema'], title:'Breathing and allergies',
    eat:['Plenty of fruit and vegetables','Whole grains and healthy fats','Foods you know you tolerate, eaten regularly'],
    watch:['Any food you are allergic or sensitive to','For some people with asthma: sulfites in wine, dried fruit and some packaged foods'],
    tip:'If you have a known food allergy, an allergist or dietitian should guide what you avoid.' },
  { keys:['anxiety','depression','adhd','stress','bipolar','ptsd','mood','insomnia','sleep'], title:'Mood, stress and sleep',
    eat:['Regular meals, with protein at breakfast','Oily fish, nuts, whole grains, fruit and vegetables','Water through the day'],
    watch:['Long gaps without eating','A lot of caffeine, especially after midday','Alcohol close to bedtime'],
    tip:'Food is only one piece. If your mood feels hard to manage, talk to your care team.' },
  { keys:['anemia','anaemia','iron'], title:'Iron and anemia',
    eat:['Iron-rich foods: lean red meat, beans, lentils, spinach, fortified cereals','Vitamin C foods (citrus, peppers, strawberries) with iron-rich meals'],
    watch:['Tea and coffee with iron-rich meals, which can reduce absorption'],
    tip:'Ask your doctor before taking iron supplements. Too much iron can be harmful.' },
  { keys:['thyroid','hashimoto','graves'], title:'Thyroid',
    eat:['A balanced mix of vegetables, protein, whole grains and fruit','Foods with iodine and selenium in ordinary amounts'],
    watch:['High-dose supplements, especially biotin around blood tests','Taking medicine at different times each day'],
    tip:'Ask your pharmacist when to take thyroid medicine relative to food, coffee, calcium and iron.' },
  { keys:['kidney','renal','ckd','dialysis'], title:'Kidney disease',
    eat:['Eating patterns for kidney disease are very individual'],
    watch:['Do not follow general advice on potassium, phosphorus, protein or salt without guidance'],
    tip:'Please work with a kidney (renal) dietitian. The right plan depends on your test results and stage.' }
];
const FOOD_DEFAULT = { title:'Balanced eating basics',
  eat:['Fill half your plate with vegetables and fruit','Choose whole grains and a protein at most meals','Drink water through the day'],
  watch:['Very long gaps between meals','Lots of sugary drinks and heavily processed snacks'],
  tip:'Use your Possible triggers log to spot foods that seem to go with your worse days.' };
function foodGuideFor(name){ const n = String(name || '').toLowerCase(); return FOOD_GUIDE.find(g => g.keys.some(k => n.indexOf(k) >= 0)) || null; }

function mealsOn(ds){ return (state.meals || []).filter(m => m.date === ds); }
function dayKcal(ds){ return mealsOn(ds).reduce((t, m) => t + (m.kcal || 0), 0); }
function stepsOn(ds){ const l = state.logs[ds]; return l && l.measures && Number(l.measures.steps) > 0 ? Number(l.measures.steps) : 0; }
function toggleMealForm(){ document.getElementById('mealForm').classList.toggle('hidden'); }
function pushMeal(name, kcal, type, src){
  ensureExtras();
  const rec = { id: uid(), date: todayStr(), type: MEAL_TYPES.indexOf(type) >= 0 ? type : 'Snack', name: String(name || 'Meal').trim().slice(0, 60), kcal: Math.max(0, Math.min(5000, Math.round(Number(kcal) || 0))) };
  if(src === 'photo') rec.src = 'photo';
  state.meals.push(rec); return rec;
}
function addMeal(){
  const name = document.getElementById('mealName').value.trim(), kcal = Math.round(Number(document.getElementById('mealKcal').value));
  if(!name){ alert('Type what you ate.'); return; }
  if(!(kcal >= 0 && kcal <= 5000)){ alert('Enter calories between 0 and 5000.'); return; }
  pushMeal(name, kcal, document.getElementById('mealType').value, 'hand');
  document.getElementById('mealName').value = ''; document.getElementById('mealKcal').value = '';
  scheduleAutosave(); renderFood(); showToast('Meal added ✓');
}
function delMeal(id){ ensureExtras(); state.meals = state.meals.filter(m => m.id !== id); scheduleAutosave(); renderFood(); }
function setCalGoal(v){ const n = Math.round(Number(v)); state.calGoal = n > 0 && n <= 10000 ? n : 0; scheduleAutosave(); renderFood(); }
function setStepGoal(v){ const n = Math.round(Number(v)); state.stepGoal = n > 0 && n <= 100000 ? n : 0; scheduleAutosave(); renderExercise(); }
function setSteps(v){
  const n = Math.round(Number(v)), log = ensureLog(todayStr()); if(!log.measures) log.measures = {};
  if(v === '' || !isFinite(n) || n < 0 || n > 200000) delete log.measures.steps; else log.measures.steps = n;
  scheduleAutosave(); renderExercise();
}
function weekBars(ds0, valueOf, goal, fmt){
  const days = []; for(let i = 6; i >= 0; i--) days.push(addDays(ds0, -i));
  const vals = days.map(valueOf), max = Math.max(goal || 0, ...vals, 1);
  return '<div class="fx-week">' + days.map((d, i) => { const v = vals[i], h = Math.max(v ? 6 : 2, Math.round(v / max * 100)); return '<div class="fx-col"><small>' + (v ? fmt(v) : '·') + '</small><div class="fx-track"><i style="height:' + h + '%"' + (d === ds0 ? ' class="today"' : '') + '></i></div><span>' + 'SMTWTFS'[parseDate(d).getDay()] + '</span></div>'; }).join('') + '</div>' + (goal ? '<div class="sub" style="margin-top:6px;">Your goal: ' + goal.toLocaleString() + '</div>' : '');
}
function renderFood(){
  const box = document.getElementById('foodToday'); if(!box) return;
  const ds = todayStr(), total = dayKcal(ds), goal = state.calGoal || 0;
  const pct = goal ? Math.min(100, Math.round(total / goal * 100)) : 0;
  box.innerHTML = '<h2>Today</h2><div class="fx-big"><b>' + total.toLocaleString() + '</b><span>calories logged</span></div>' + (goal ? '<div class="mst-bar" style="margin-top:10px;"><i style="width:' + Math.max(3, pct) + '%;background:var(--juniper)"></i></div><div class="sub" style="margin-top:6px;">' + pct + '% of your ' + goal.toLocaleString() + ' goal</div>' : '<div class="sub" style="margin-top:6px;">No goal set. You can add one below, or just keep a log.</div>')
    + '<div class="ep-form st-form" style="margin-top:12px;"><label class="st-wide">Daily calorie goal (optional)<input id="calGoalIn" type="number" min="0" max="10000" inputmode="numeric" value="' + (goal || '') + '" placeholder="Your own number" onchange="setCalGoal(this.value)"></label></div>'
    + '<div class="sub" style="margin-top:10px;">If counting calories feels stressful, or you have had a hard time with food in the past, you can skip the numbers. Your care team can help you choose a goal that is right for you.</div>';
  const list = document.getElementById('mealList');
  const ms = mealsOn(ds);
  list.innerHTML = ms.length ? MEAL_TYPES.map(t => { const g = ms.filter(m => m.type === t); if(!g.length) return ''; return '<div class="ml-type">' + t + ' · ' + g.reduce((a, m) => a + m.kcal, 0) + ' kcal</div>' + g.map(m => '<div class="li"><span>' + escapeHtml(m.name) + ' · ' + m.kcal + ' kcal' + (m.src === 'photo' ? ' <small style="color:var(--ink-faint)">· scanned</small>' : '') + '</span><button onclick="delMeal(\'' + m.id + '\')" aria-label="Delete meal">✕</button></div>').join(''); }).join('') : '<div class="sub">Nothing logged yet today.</div>';
  document.getElementById('calWeek').innerHTML = weekBars(ds, dayKcal, goal, v => String(v));
  const conds = (state.conditions || []).slice(0, 3);
  document.getElementById('foodGuide').innerHTML = (conds.length ? conds : [{ name: '' }]).map(c => {
    const g = foodGuideFor(c.name) || FOOD_DEFAULT, nm = c.name ? escapeHtml(c.name) : '';
    return '<div class="fg"><h3>' + escapeHtml(g.title) + (nm && g.title.toLowerCase().indexOf(nm.toLowerCase()) < 0 ? ' <small>· ' + nm + '</small>' : '') + '</h3><div class="fg-h">Often helpful</div><ul>' + g.eat.map(x => '<li>' + escapeHtml(x) + '</li>').join('') + '</ul><div class="fg-h">Worth watching</div><ul>' + g.watch.map(x => '<li>' + escapeHtml(x) + '</li>').join('') + '</ul><div class="fg-tip">' + escapeHtml(g.tip) + '</div>' + (c.name ? '<button class="ghost" onclick="askFoodHelp(this.dataset.c)" data-c="' + nm + '">Ask the assistant about food and ' + nm + '</button>' : '') + '</div>';
  }).join('') + '<div class="sub" style="margin-top:12px;">This is general information, not a diet plan or medical advice. Ask your clinician or a registered dietitian what is right for you, especially with diabetes medicine, kidney disease, pregnancy, food allergies, or a history of disordered eating.</div>';
}
function askFoodHelp(cond){ openHelp(); askHelp('What kinds of food are generally helpful or worth watching with ' + cond + '?'); }

/* meal photo: shrink on the device, send one request, show an editable estimate. Nothing is saved from the photo itself. */
let mealScan = null;
async function shrinkImage(file){
  const url = URL.createObjectURL(file);
  try{
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, 768 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  } finally { URL.revokeObjectURL(url); }
}
async function onMealPhoto(inp){
  const f = inp.files && inp.files[0]; inp.value = ''; if(!f) return;
  const box = document.getElementById('mealScan');
  const say = (t, busy) => { box.innerHTML = '<div class="sub" style="margin-top:12px;">' + (busy ? '<span class="spin"></span> ' : '') + escapeHtml(t) + '</div>'; };
  const demo = typeof OFF !== 'undefined' && OFF.demo;
  if(!demo && !currentUserId){ say('Sign in to scan meals.'); return; }
  try{ if(!demo && lsGet('mct-meal-ok', '0') !== '1'){ if(!confirm('To estimate calories, this photo is shrunk on your phone and sent to an AI service for this one request. We do not save it. Continue?')) return; storageSet('mct-meal-ok', '1'); } }catch(e){}
  say('Looking at your meal…', true);
  let dataUrl; try{ dataUrl = await shrinkImage(f); }catch(e){ say('That photo could not be opened. Try another one.'); return; }
  if(demo){ mealScan = { thumb: dataUrl, sample: true, items: [{ name: 'Grilled chicken', portion: 'about 1 piece', kcal: 230 }, { name: 'Rice', portion: 'about 1 cup', kcal: 200 }, { name: 'Steamed broccoli', portion: 'about 1 cup', kcal: 55 }], note: 'Sample estimate. In the demo, photos are not analysed.' }; renderMealScan(); return; }
  try{
    const { data, error } = await supabaseClient.functions.invoke('help-ai', { body: { mode: 'meal', image: dataUrl } });
    if(error || !data){ say('Could not reach the estimator. Check your connection and try again, or add it by hand.'); return; }
    if(data.error === 'not_configured'){ say('Photo scanning is not set up yet. You can add the meal by hand.'); return; }
    if(data.limit){ say('You have reached today\'s limit for AI requests. Try again tomorrow, or add the meal by hand.'); return; }
    if(data.error || !Array.isArray(data.items)){ say('I could not read that photo. Try a clearer, well-lit photo, or add it by hand.'); return; }
    if(!data.items.length){ say(data.note || 'No food found in that photo. Try again, or add it by hand.'); return; }
    mealScan = { thumb: dataUrl, items: data.items, note: data.note || '' }; renderMealScan();
  }catch(e){ say('Something went wrong. Try again, or add the meal by hand.'); }
}
function renderMealScan(){
  const box = document.getElementById('mealScan'); if(!mealScan){ box.innerHTML = ''; return; }
  const rows = mealScan.items.map((it, i) => '<div class="ms-row"><input class="ms-name" value="' + escapeHtml(it.name) + '" maxlength="40" onchange="mealScan.items[' + i + '].name=this.value"><input class="ms-kcal" type="number" min="0" max="3000" value="' + it.kcal + '" onchange="mealScan.items[' + i + '].kcal=Math.max(0,Number(this.value)||0);updateScanTotal()"><button onclick="mealScan.items.splice(' + i + ',1);mealScan.items.length?renderMealScan():cancelMealScan()" aria-label="Remove">✕</button></div>' + (it.portion ? '<small class="ms-por">' + escapeHtml(it.portion) + '</small>' : '')).join('');
  const hr = new Date().getHours(), def = hr < 10 ? 'Breakfast' : hr < 15 ? 'Lunch' : hr < 21 ? 'Dinner' : 'Snack';
  box.innerHTML = '<div class="ms-card"><div class="ms-head"><img src="' + mealScan.thumb + '" alt="Your meal"><div><b>Estimated calories</b><div class="sub" style="margin:2px 0 0;">' + escapeHtml(mealScan.note || 'Edit anything that looks off.') + '</div></div></div>' + rows + '<div class="ms-total">Total <b id="msTotal"></b> kcal</div><label class="ms-type">Meal<select id="msType">' + MEAL_TYPES.map(t => '<option' + (t === def ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label><div class="st-btns"><button class="primary" onclick="saveMealScan()">Add to today</button><button class="ghost" onclick="cancelMealScan()">Cancel</button></div><div class="sub" style="margin-top:8px;">Photo estimates are rough and can be wrong by a lot.</div></div>';
  updateScanTotal();
}
function updateScanTotal(){ const t = document.getElementById('msTotal'); if(t && mealScan) t.textContent = mealScan.items.reduce((a, i) => a + (Number(i.kcal) || 0), 0); }
function saveMealScan(){
  if(!mealScan) return; const type = document.getElementById('msType').value;
  mealScan.items.filter(i => String(i.name || '').trim() && Number(i.kcal) > 0).forEach(i => pushMeal(i.name, i.kcal, type, 'photo'));
  mealScan = null; scheduleAutosave(); renderFood(); renderMealScan(); showToast('Meal added ✓');
}
function cancelMealScan(){ mealScan = null; renderMealScan(); }

function renderExercise(){
  const big = document.getElementById('stepsBig'); if(!big) return;
  const ds = todayStr(), n = stepsOn(ds), goal = state.stepGoal || 0, pct = goal ? Math.min(100, Math.round(n / goal * 100)) : 0;
  big.innerHTML = '<div class="fx-big"><b>' + n.toLocaleString() + '</b><span>steps today</span></div>' + (goal ? '<div class="mst-bar" style="margin-top:10px;"><i style="width:' + Math.max(3, pct) + '%;background:var(--juniper)"></i></div><div class="sub" style="margin-top:6px;">' + pct + '% of your ' + goal.toLocaleString() + ' goal</div>' : '');
  const si = document.getElementById('stepsIn'); if(si && document.activeElement !== si) si.value = n || '';
  const sg = document.getElementById('stepGoalIn'); if(sg && document.activeElement !== sg) sg.value = goal || '';
  document.getElementById('stepsWeek').innerHTML = weekBars(ds, stepsOn, goal, v => v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(v));
  const days = []; for(let i = 0; i < 7; i++) days.push(addDays(ds, -i));
  const acts = (state.activities || []).filter(a => days.indexOf(a.date) >= 0);
  const mins = acts.filter(a => !a.ex).reduce((t, a) => t + a.min, 0), sets = acts.filter(a => a.ex).reduce((t, a) => t + (a.sets || 1), 0);
  const active = new Set(acts.map(a => a.date)).size, stepDays = days.filter(d => stepsOn(d) > 0), avg = stepDays.length ? Math.round(stepDays.reduce((t, d) => t + stepsOn(d), 0) / stepDays.length) : 0;
  document.getElementById('fxWeek').innerHTML = '<div class="ins-tiles"><div class="ins-tile"><small>Active days</small><b>' + active + '</b><span>of 7</span></div><div class="ins-tile"><small>Activity minutes</small><b>' + mins + '</b><span>this week</span></div><div class="ins-tile"><small>Strength sets</small><b>' + sets + '</b><span>this week</span></div><div class="ins-tile"><small>Average steps</small><b>' + avg.toLocaleString() + '</b><span>per day logged</span></div></div>';
}
/* ---------- live heart rate over Bluetooth (standard Heart Rate service) ---------- */
let HR = { dev: null, ch: null, vals: [], t0: 0, last: 0 };
function hrSupported(){ return typeof navigator !== 'undefined' && !!navigator.bluetooth; }
function onHr(ev){
  const dv = ev.target.value, flags = dv.getUint8(0), bpm = (flags & 1) ? dv.getUint16(1, true) : dv.getUint8(1);
  if(!(bpm >= 30 && bpm <= 230)) return;
  HR.vals.push(bpm); if(HR.vals.length > 20000) HR.vals.shift();
  const now = Date.now(); if(now - HR.last < 700) return; HR.last = now;
  document.getElementById('hrNow').textContent = bpm;
  const avg = Math.round(HR.vals.reduce((a, b) => a + b, 0) / HR.vals.length), mx = Math.max.apply(null, HR.vals.slice(-5000));
  document.getElementById('hrStats').textContent = 'Average ' + avg + ' · Highest ' + mx + ' · ' + Math.max(1, Math.round((now - HR.t0) / 60000)) + ' min';
}
function hrState(on, msg){
  document.getElementById('hrLive').classList.toggle('hidden', !on);
  document.getElementById('hrBtn').textContent = on ? 'Disconnect' : 'Connect heart rate';
  if(msg !== undefined) document.getElementById('hrHelp').textContent = msg;
}
async function toggleHr(){
  if(HR.dev && HR.dev.gatt && HR.dev.gatt.connected){ HR.dev.gatt.disconnect(); return; }
  if(!hrSupported()){ hrState(false, 'This browser cannot connect to Bluetooth devices (iPhone Safari cannot). Use Check my heart rate above, or import your watch data from Apple Health.'); return; }
  try{
    hrState(false, 'Choose your device from the list. On a watch, turn on its heart rate broadcast first.');
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
    dev.addEventListener('gattserverdisconnected', () => { hrState(false, 'Disconnected.' + (HR.vals.length ? ' Last session: average ' + Math.round(HR.vals.reduce((a, b) => a + b, 0) / HR.vals.length) + ' bpm.' : '')); });
    const srv = await dev.gatt.connect(), svc = await srv.getPrimaryService('heart_rate'), ch = await svc.getCharacteristic('heart_rate_measurement');
    HR = { dev, ch, vals: [], t0: Date.now(), last: 0 };
    ch.addEventListener('characteristicvaluechanged', onHr); await ch.startNotifications();
    hrState(true, 'Connected to ' + (dev.name || 'your device') + '. Tap Save average to keep it.');
  }catch(e){
    hrState(false, e && e.name === 'NotFoundError' ? 'No device was chosen. Make sure the sensor or watch is broadcasting heart rate, then try again.' : 'Could not connect. Check that Bluetooth is on and the device is nearby, then try again.');
  }
}
function setFxTab(t){
  const ids = { food:'fxFood', exercise:'fxExercise', routine:'fxRoutine' };
  if(!ids[t]) t = 'food';
  Object.keys(ids).forEach(k => { const e = document.getElementById(ids[k]); if(e) e.classList.toggle('hidden', k !== t); const b = document.getElementById('fxTab' + k.charAt(0).toUpperCase() + k.slice(1)); if(b) b.classList.toggle('on', k === t); });
  if(t === 'routine') renderRoutine();
  window.scrollTo(0, 0);
}

/* ---------- diet and exercise routine (general, AI-written, per condition and combined) ---------- */
function sanitizeRoutine(r){
  if(!r || typeof r !== 'object' || !Array.isArray(r.sections)) return null;
  const str = (v, n) => String(v == null ? '' : v).replace(/[<>]/g, '').slice(0, n);
  const arr = (v, max, n) => (Array.isArray(v) ? v : []).slice(0, max).map(x => str(x, n)).filter(Boolean);
  const prs = (v, max) => (Array.isArray(v) ? v : []).slice(0, max).map(x => ({ k: str(x && x.k, 12), v: str(x && x.v, 110) })).filter(x => x.k && x.v);
  const p = r.prefs && typeof r.prefs === 'object' ? r.prefs : {};
  const secs = r.sections.slice(0, 4).map(x => ({ name: str(x && x.name, 60), combined: !!(x && x.combined), favor: arr(x && x.favor, 6, 90), limit: arr(x && x.limit, 5, 90), day: prs(x && x.day, 5), goal: str(x && x.goal, 160), week: prs(x && x.week, 7), avoid: arr(x && x.avoid, 4, 90), check: str(x && x.check, 200), note: str(x && x.note, 200) })).filter(x => x.name && (x.favor.length || x.limit.length || x.day.length || x.week.length));
  if(!secs.length) return null;
  return { at: /^\d{4}-\d{2}-\d{2}$/.test(r.at || '') ? r.at : '', sample: r.sample === true,
    prefs: { diet: p.diet !== false, exercise: p.exercise !== false, style: RT_STYLES.includes(p.style) ? p.style : RT_STYLES[0], level: RT_LEVELS.includes(p.level) ? p.level : RT_LEVELS[0], place: RT_PLACES.includes(p.place) ? p.place : RT_PLACES[0], minutes: RT_MINUTES.includes(Number(p.minutes)) ? Number(p.minutes) : 20, avoid: str(p.avoid, 80).replace(/[^A-Za-z0-9 ,'-]/g, '') },
    sections: secs, ask: arr(r.ask, 5, 120) };
}
function sampleRoutine(names){
  const wk = [['Mon', 'Easy walk, 20 min'], ['Tue', 'Gentle stretching, 10 min'], ['Wed', 'Easy walk, 20 min'], ['Thu', 'Rest day'], ['Fri', 'Easy walk, 20 min'], ['Sat', 'Light strength with chair, 15 min'], ['Sun', 'Rest day']].map(x => ({ k: x[0], v: x[1] }));
  const day = [['Breakfast', 'Oatmeal with berries'], ['Lunch', 'Bean and vegetable bowl'], ['Dinner', 'Baked fish with greens'], ['Snack', 'Yogurt or a handful of nuts']].map(x => ({ k: x[0], v: x[1] }));
  const one = n => ({ name: n, combined: false, favor: ['Vegetables at most meals', 'Beans, lentils and whole grains', 'Water through the day', 'Regular meal times'], limit: ['Sugary drinks', 'Very large late meals', 'Heavily processed snacks'], day, goal: 'Build steady, gentle activity most days.', week: wk, avoid: ['Sudden hard bursts', 'Exercising through sharp pain'], check: 'Ask your clinician before starting if you are unsure it is safe for you.', note: '' });
  const secs = names.map(one);
  if(names.length > 1) secs.unshift(Object.assign(one('Combined'), { combined: true, note: 'Sample only: it picks the gentler option wherever two conditions differ.' }));
  return { at: todayStr(), sample: true, prefs: { diet: true, exercise: true, style: RT_STYLES[0], level: RT_LEVELS[0], place: RT_PLACES[0], minutes: 20, avoid: '' }, sections: secs, ask: ['Is this routine safe with my medicines?', 'What should I do on bad days?', 'Which foods or activities should I avoid?'] };
}
function rtList(title, a){ return a && a.length ? '<div class="rt-h">' + escapeHtml(title) + '</div><ul>' + a.map(x => '<li>' + escapeHtml(x) + '</li>').join('') + '</ul>' : ''; }
function rtPairs(title, a){ return a && a.length ? '<div class="rt-h">' + escapeHtml(title) + '</div><div class="rt-rows">' + a.map(x => '<div><b>' + escapeHtml(x.k) + '</b><span>' + escapeHtml(x.v) + '</span></div>').join('') + '</div>' : ''; }
function rtSection(x, open){
  return '<details class="rt-sec' + (x.combined ? ' rt-comb' : '') + '"' + (open ? ' open' : '') + '><summary>' + (x.combined ? '🤝 Combined routine <small>works for all your conditions</small>' : escapeHtml(x.name)) + '</summary>'
    + (x.note ? '<div class="rt-note">' + escapeHtml(x.note) + '</div>' : '')
    + (x.favor.length || x.limit.length || x.day.length ? '<h4>Food</h4>' + rtList('Often helpful', x.favor) + rtList('Worth watching', x.limit) + rtPairs('A sample day', x.day) : '')
    + (x.week.length ? '<h4>Activity</h4>' + (x.goal ? '<div class="sub">' + escapeHtml(x.goal) + '</div>' : '') + rtPairs('A week', x.week) + rtList('Go gently with', x.avoid) : '')
    + (x.check ? '<div class="rt-check">🩺 ' + escapeHtml(x.check) + '</div>' : '') + '</details>';
}
function renderRoutine(){
  const box = document.getElementById('routineBox'); if(!box) return;
  const conds = (state.conditions || []);
  const r = state.routine, pf = (r && r.prefs) || { diet: true, exercise: true, style: RT_STYLES[0], level: RT_LEVELS[0], place: RT_PLACES[0], minutes: 20, avoid: '' };
  const sel = (id, opts, cur) => '<select id="' + id + '">' + opts.map(o => '<option' + (String(o) === String(cur) ? ' selected' : '') + ' value="' + escapeHtml(o) + '">' + escapeHtml(o) + (id === 'rtMin' ? ' min' : '') + '</option>').join('') + '</select>';
  let h = '<div class="card"><h2>My routine</h2><div class="sub">A general food and activity routine for each of your conditions, and one combined routine that works for all of them together. Written by an AI service. It is a starting point to talk through with your care team, not medical advice or a personal plan.</div>';
  if(!conds.length){ h += '<div class="neutral" style="margin-top:12px;">Add a condition first (More → Settings → Conditions &amp; medications).</div></div>'; box.innerHTML = h; return; }
  h += '<div class="rt-h" style="margin-top:12px;">Build it for</div>' + conds.slice(0, 8).map((c, i) => '<label class="rt-chk"><input type="checkbox" class="rtCond" value="' + escapeHtml(c.name) + '"' + (i < 3 ? ' checked' : '') + '> ' + escapeHtml(c.name) + '</label>').join('') + '<div class="note-hint">Pick up to 3.</div>'
    + '<div class="rt-h">Include</div><label class="rt-chk"><input type="checkbox" id="rtDiet"' + (pf.diet ? ' checked' : '') + '> Food ideas</label><label class="rt-chk"><input type="checkbox" id="rtEx"' + (pf.exercise ? ' checked' : '') + '> Activity</label>'
    + '<div class="note-hint">If food rules feel stressful, or you have had a hard time with eating, untick Food ideas.</div>'
    + '<div class="rt-form"><label>Eating style' + sel('rtStyle', RT_STYLES, pf.style) + '</label><label>Foods to avoid (allergies, dislikes)<input id="rtAvoid" maxlength="80" placeholder="e.g. peanuts, shellfish" value="' + escapeHtml(pf.avoid || '') + '"></label><label>Activity level now' + sel('rtLevel', RT_LEVELS, pf.level) + '</label><label>Where' + sel('rtPlace', RT_PLACES, pf.place) + '</label><label>Minutes a day' + sel('rtMin', RT_MINUTES, pf.minutes) + '</label></div>'
    + '<button class="primary" id="rtBuild" onclick="buildRoutine()" style="margin-top:12px;">' + (r ? 'Rebuild my routine' : 'Build my routine') + '</button><div id="rtMsg" class="sub" role="status" style="margin-top:8px;"></div></div>';
  if(r){
    h += '<div class="card"><div class="rt-top"><h2>Your routine</h2><small>' + (r.sample ? 'Sample · ' : '') + (r.at ? 'Made ' + escapeHtml(r.at) : '') + '</small></div>'
      + '<div class="rt-warn"><b>General information only.</b> Check with your clinician or a registered dietitian before changing how you eat or exercise, especially with diabetes medicine, kidney or heart conditions, pregnancy, or any history of disordered eating. Stop and get help right away for chest pain, trouble breathing, fainting or sudden severe symptoms.</div>'
      + r.sections.map((x, i) => rtSection(x, i === 0)).join('')
      + (r.ask.length ? '<div class="rt-h" style="margin-top:14px;">Questions to bring to your clinician</div><ul>' + r.ask.map(q => '<li>' + escapeHtml(q) + '</li>').join('') + '</ul><button class="ghost" onclick="routineToQuestions()">Add these to my doctor questions</button>' : '')
      + '<div style="margin-top:12px;"><button class="ghost" onclick="clearRoutine()">Delete this routine</button></div></div>';
  }
  box.innerHTML = h;
}
async function buildRoutine(){
  const msg = document.getElementById('rtMsg'), btn = document.getElementById('rtBuild');
  const say = (t, busy) => { if(msg) msg.innerHTML = (busy ? '<span class="spin"></span> ' : '') + escapeHtml(t); };
  const names = Array.from(document.querySelectorAll('.rtCond:checked')).map(e => e.value).slice(0, 3);
  const prefs = { diet: document.getElementById('rtDiet').checked, exercise: document.getElementById('rtEx').checked, style: document.getElementById('rtStyle').value, level: document.getElementById('rtLevel').value, place: document.getElementById('rtPlace').value, minutes: Number(document.getElementById('rtMin').value), avoid: (document.getElementById('rtAvoid').value || '').replace(/[^A-Za-z0-9 ,'-]/g, '').slice(0, 80) };
  if(!names.length){ say('Pick at least one condition.'); return; }
  if(!prefs.diet && !prefs.exercise){ say('Tick Food ideas, Activity, or both.'); return; }
  const demo = typeof OFF !== 'undefined' && OFF.demo;
  if(demo){ state.routine = sanitizeRoutine(sampleRoutine(names)); renderRoutine(); return; }
  if(!currentUserId){ say('Sign in to build a routine.'); return; }
  if(!(await ensureAiConsent())){ say('No problem. Nothing was sent.'); return; }
  btn.disabled = true; say('Building your routine. This can take up to a minute…', true);
  try{
    const { data, error } = await supabaseClient.functions.invoke('routine-ai', { body: { conditions: names, prefs } });
    if(error || !data){ say('Could not reach the routine builder. Check your connection and try again.'); btn.disabled = false; return; }
    if(data.limit){ say('You have reached today’s AI limit. Try again tomorrow.'); btn.disabled = false; return; }
    if(data.error === 'not_configured'){ say('The routine builder is not set up yet.'); btn.disabled = false; return; }
    if(data.error){ say(data.error === 'unreadable' ? 'The AI answer was not usable. Please try again.' : 'Something went wrong. Please try again.'); btn.disabled = false; return; }
    const clean = sanitizeRoutine({ at: todayStr(), prefs: data.prefs || prefs, sections: data.sections, ask: data.ask });
    if(!clean){ say('The AI answer was not usable. Please try again.'); btn.disabled = false; return; }
    state.routine = clean; scheduleAutosave(); renderRoutine();
    const b = document.querySelector('#routineBox .rt-sec'); if(b) b.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }catch(e){ say('Something went wrong. Please try again.'); if(btn) btn.disabled = false; }
}
async function clearRoutine(){
  if(!(await confirmDialog('Delete this routine? You can build a new one any time.', true))) return;
  state.routine = null; scheduleAutosave(); renderRoutine();
}
function routineToQuestions(){
  const r = state.routine; if(!r || !r.ask.length) return;
  ensureExtras(); let n = 0;
  r.ask.forEach(q => { if(!state.visitQs.some(x => x.q === q.slice(0, 200))){ state.visitQs.push({ id: uid(), q: q.slice(0, 200), done: false }); n++; } });
  state.visitQs = state.visitQs.slice(-60); scheduleAutosave(); try{ renderVisitQs(); }catch(e){}
  showToast(n ? n + ' question' + (n === 1 ? '' : 's') + ' added ✓' : 'Already on your list');
}
function renderFitness(){ try{ renderFood(); renderExercise(); renderHrList(); if(fxTab === 'routine') renderRoutine(); }catch(e){} try{ if(!document.getElementById('watchLogBox').innerHTML) renderWatchLog(); renderWear(); }catch(e){} }
/* ================= Quick log, flare mode, reminders, weather, cycle, visit questions, photos, caregiver share, install, tour ================= */
const isDemo = () => typeof OFF !== 'undefined' && OFF.demo;
const optsGet = () => (state.opts || (state.opts = { weather: false, cycle: false, remind: { on: false, meds: true, daily: '20:00', mTimes: { Morning: '08:00', Afternoon: '13:00', Evening: '20:00' } } }));
function setToggle(id, on){ const t = document.getElementById(id); if(t){ t.classList.toggle('on', !!on); t.setAttribute('aria-checked', String(!!on)); } }

/* ---- quick log on Home ---- */
function quickWater(d){ const log = ensureLog(todayStr()); log.measures = log.measures || {}; log.measures.water = Math.max(0, Math.min(40, (Number(log.measures.water) || 0) + d)); scheduleAutosave(); renderQuick(); }
function quickSleep(d){ const log = ensureLog(todayStr()); const cur = hasSleep(log) ? log.sleep : 7; log.sleep = Math.max(0, Math.min(16, cur + d)); log.sleepLogged = true; delete log.sleepSource; scheduleAutosave(); renderQuick(); try{ renderHomeExtras(); }catch(e){} }
function renderQuick(){
  const el = document.getElementById('homeQuick'); if(!el) return;
  const log = state.logs[todayStr()], water = (log && log.measures && Number(log.measures.water)) || 0, sl = (log && hasSleep(log)) ? log.sleep : null;
  const wxd = (state.wx || {})[todayStr()], prev = (state.wx || {})[addDays(todayStr(), -1)];
  let wxLine = '';
  if(optsGet().weather && wxd){ const dp = prev ? wxd.p - prev.p : 0; wxLine = '<div class="wx-line">Air pressure ' + Math.round(wxd.p) + ' hPa' + (prev ? (dp <= -3 ? ' · falling since yesterday' : dp >= 3 ? ' · rising since yesterday' : ' · steady') : '') + (wxd.t != null ? ' · high ' + wxd.t + '°F' : '') + '</div>'; }
  el.innerHTML = '<button class="flare-btn" onclick="openFlare()">Having a rough day? Quick flare log</button>'
    + '<div class="qk"><div><small>Water (glasses)</small><div class="step"><button onclick="quickWater(-1)" aria-label="Less water">−</button><b>' + water + '</b><button onclick="quickWater(1)" aria-label="More water">+</button></div></div>'
    + '<div><small>Sleep last night (h)</small><div class="step"><button onclick="quickSleep(-0.5)" aria-label="Less sleep">−</button><b>' + (sl === null ? '–' : (Math.round(sl * 2) / 2)) + '</b><button onclick="quickSleep(0.5)" aria-label="More sleep">+</button></div></div></div>' + wxLine;
}

/* ---- flare mode ---- */
let flT = [], flM = [];
function openFlare(){
  flT = []; flM = [];
  document.getElementById('flPain').value = 7; document.getElementById('flVal').textContent = '7'; document.getElementById('flNote').value = '';
  document.getElementById('flTrig').innerHTML = TRIGGERS.map(t => '<div class="chip" role="button" tabindex="0" onclick="flTog(this,flT,this.dataset.v)" data-v="' + escapeHtml(t) + '">' + escapeHtml(t) + '</div>').join('');
  document.getElementById('flMeds').innerHTML = state.meds.length ? state.meds.map(m => '<div class="chip" role="button" tabindex="0" onclick="flTog(this,flM,this.dataset.v)" data-v="' + escapeHtml(m.id) + '">' + escapeHtml(m.name) + '</div>').join('') : '<div class="sub">No medicines added yet.</div>';
  document.getElementById('flareOverlay').classList.remove('hidden');
}
function flTog(el, arr, v){ const i = arr.indexOf(v); if(i >= 0){ arr.splice(i, 1); el.classList.remove('on'); } else { arr.push(v); el.classList.add('on'); } }
function closeFlare(){ document.getElementById('flareOverlay').classList.add('hidden'); }
async function saveFlare(){
  const log = ensureLog(todayStr()); log.pain = Number(document.getElementById('flPain').value);
  log.touched = log.touched || {}; log.touched.pain = true; log.flare = true;
  flT.forEach(t => { if(log.triggers.indexOf(t) < 0) log.triggers.push(t); });
  flM.forEach(id => { if(log.medsOn.indexOf(id) < 0) log.medsOn.push(id); });
  const took = flM.map(id => (state.meds.find(m => m.id === id) || {}).name).filter(Boolean), extra = document.getElementById('flNote').value.trim();
  const line = 'Rough day' + (took.length ? '. Took ' + took.join(', ') : '') + (extra ? '. ' + extra : '') + '.';
  log.note = (log.note ? log.note + '\n' : '') + line; log.note = log.note.slice(0, 2000);
  closeFlare(); clearTimeout(autosaveTimer); await persist(); render(); showToast('Saved. Take it easy ✓'); try{ checkStreakCelebration(); }catch(e){}
}

/* ---- reminders ---- */
function renderRemind(){
  const r = optsGet().remind, supported = typeof Notification !== 'undefined';
  setToggle('remToggle', r.on && supported); setToggle('remMedsToggle', r.meds);
  const box = document.getElementById('remOpts'); if(box) box.style.display = (r.on && supported) ? 'block' : 'none';
  const set = (id, v) => { const e = document.getElementById(id); if(e) e.value = v; };
  set('remDaily', r.daily); set('remMorning', r.mTimes.Morning); set('remAfternoon', r.mTimes.Afternoon); set('remEvening', r.mTimes.Evening);
  const n = document.getElementById('remNote');
  if(n && !supported) n.textContent = 'This browser does not support notifications. On iPhone, add the app to your Home Screen and open it from there.';
  else if(n && typeof Notification !== 'undefined' && Notification.permission === 'denied') n.textContent = 'Notifications are blocked for this site. Allow them in your browser or phone settings, then turn this on again.';
}
async function toggleRemind(){
  const r = optsGet().remind;
  if(r.on){ r.on = false; scheduleAutosave(); renderRemind(); return; }
  if(typeof Notification === 'undefined'){ renderRemind(); showToast('Notifications are not supported here'); return; }
  let perm = Notification.permission;
  if(perm === 'default'){ try{ perm = await Notification.requestPermission(); }catch(e){} }
  if(perm !== 'granted'){ renderRemind(); showToast('Notifications are not allowed'); return; }
  r.on = true; scheduleAutosave(); renderRemind(); showToast('Reminders on ✓');
}
function toggleRemMeds(){ const r = optsGet().remind; r.meds = !r.meds; scheduleAutosave(); renderRemind(); }
function setRemTime(k, v){ if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(v || '')) return; const r = optsGet().remind; if(k === 'daily') r.daily = v; else r.mTimes[k] = v; scheduleAutosave(); }
async function showNotif(title, body, tag){
  try{
    if(typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    const reg = (navigator.serviceWorker && navigator.serviceWorker.getRegistration) ? await navigator.serviceWorker.getRegistration() : null;
    if(reg && reg.showNotification) await reg.showNotification(title, { body, tag, icon: 'icon-192.png', badge: 'icon-192.png' }); else new Notification(title, { body, tag });
    return true;
  }catch(e){ return false; }
}
function testRemind(){ showNotif('Beyond Today', 'This is a test reminder.', 'test').then(ok => showToast(ok ? 'Sent ✓' : 'Could not send. Check notification permission.')); }
function remindTick(){
  try{
    if(isDemo() || !currentUserId) return;
    const r = optsGet().remind; if(!r.on) return;
    const now = new Date(), ds = todayStr(), cur = now.getHours() * 60 + now.getMinutes(), mins = t => { const p = t.split(':'); return +p[0] * 60 + +p[1]; };
    const log = state.logs[ds], fired = k => { try{ return localStorage.getItem('mct-rem-' + ds + '-' + k) === '1'; }catch(e){ return false; } }, mark = k => { try{ Object.keys(localStorage).filter(x => x.indexOf('mct-rem-') === 0 && x.indexOf('mct-rem-' + ds) !== 0).forEach(x => localStorage.removeItem(x)); localStorage.setItem('mct-rem-' + ds + '-' + k, '1'); }catch(e){} };
    const due = t => { const d = cur - mins(t); return d >= 0 && d <= 20; };
    if(due(r.daily) && !fired('daily')){ mark('daily'); if(!gateLog(log)) showNotif('Time to check in', 'It takes under a minute. Tap to log how today is going.', 'daily'); }
    if(r.meds) ['Morning', 'Afternoon', 'Evening'].forEach(slot => {
      if(!due(r.mTimes[slot]) || fired(slot)) return; mark(slot);
      const list = state.meds.filter(m => m.time === slot && !((log && log.medsOn) || []).includes(m.id));
      if(list.length) showNotif(slot + ' medicines', list.map(m => m.name).join(', '), slot);
    });
  }catch(e){}
}
setInterval(() => remindTick(), 30000);
document.addEventListener('visibilitychange', () => { if(!document.hidden) remindTick(); });

/* ---- weather ---- */
function renderOptToggles(){ setToggle('wxToggle', optsGet().weather); setToggle('cyToggle', optsGet().cycle); }
function toggleWeather(){
  const o = optsGet(); o.weather = !o.weather; scheduleAutosave(); renderOptToggles();
  if(o.weather){ if(isDemo()) showToast('Demo uses sample weather'); else fetchWeather(true); }
  renderWeather(); renderQuick();
}
function toggleCycle(){ const o = optsGet(); o.cycle = !o.cycle; scheduleAutosave(); renderOptToggles(); renderCycle(); }
let _wxTried = false;
function maybeWeather(){ if(_wxTried || isDemo() || !currentUserId || !optsGet().weather) return; _wxTried = true; let last = ''; try{ last = localStorage.getItem('mct-wx-day') || ''; }catch(e){} if(last !== todayStr()) fetchWeather(false); }
function fetchWeather(force){
  if(!navigator.geolocation){ showToast('Location is not available here'); return; }
  navigator.geolocation.getCurrentPosition(async pos => {
    try{
      const lat = pos.coords.latitude.toFixed(2), lon = pos.coords.longitude.toFixed(2);
      const res = await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon + '&hourly=surface_pressure&daily=temperature_2m_max&temperature_unit=fahrenheit&past_days=14&forecast_days=1&timezone=auto');
      const j = await res.json(), sums = {}, cnt = {};
      (j.hourly.time || []).forEach((t, i) => { const d = t.slice(0, 10), p = j.hourly.surface_pressure[i]; if(p > 0){ sums[d] = (sums[d] || 0) + p; cnt[d] = (cnt[d] || 0) + 1; } });
      state.wx = state.wx || {};
      Object.keys(sums).forEach((d, k) => { const ti = (j.daily.time || []).indexOf(d); state.wx[d] = { t: ti >= 0 ? j.daily.temperature_2m_max[ti] : null, p: sums[d] / cnt[d] }; });
      try{ localStorage.setItem('mct-wx-day', todayStr()); }catch(e){}
      scheduleAutosave(); renderWeather(); renderQuick(); if(force) showToast('Weather added ✓');
    }catch(e){ if(force) showToast('Could not get the weather. Try again later.'); }
  }, () => { if(force) showToast('Location was not allowed'); }, { timeout: 10000, maximumAge: 3600000 });
}
function renderWeather(){
  const el = document.getElementById('weatherCard'); if(!el) return;
  if(!optsGet().weather){ el.style.display = 'none'; return; }
  el.style.display = '';
  const wx = state.wx || {}, falling = [], other = [];
  Object.keys(state.logs).forEach(d => { const l = gateLog(state.logs[d]); if(!l || !wx[d] || !wx[addDays(d, -1)]) return; (wx[d].p - wx[addDays(d, -1)].p <= -3 ? falling : other).push(l.pain); });
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length, tot = falling.length + other.length;
  let body;
  if(tot >= 10 && falling.length >= 3 && other.length >= 3){
    const a = avg(falling), b = avg(other), diff = a - b;
    body = '<div class="fx-big"><b>' + a.toFixed(1) + '</b><span>average pain when pressure dropped</span></div><div class="sub" style="margin-top:6px;">Other days: ' + b.toFixed(1) + '. ' + (Math.abs(diff) < 0.5 ? 'No clear difference so far.' : diff > 0 ? 'Your pain has been higher on days when air pressure fell.' : 'Your pain has not been higher on days when air pressure fell.') + ' Based on ' + tot + ' days (' + falling.length + ' with a drop of 3 hPa or more). This is a pattern, not proof.</div>';
  } else body = '<div class="sub">Still learning. Your weather is saved each day, and this card compares your pain on days when air pressure fell. It needs about 10 days of check-ins (' + tot + ' so far).</div>';
  el.innerHTML = '<h2>Weather and pain</h2>' + body;
}

/* ---- visit questions ---- */
function renderVisitQs(){
  const el = document.getElementById('visitQsList'); if(!el) return; ensureExtras();
  el.innerHTML = state.visitQs.length ? state.visitQs.map(q => '<div class="vq' + (q.done ? ' done' : '') + '"><input type="checkbox" ' + (q.done ? 'checked ' : '') + 'onchange="toggleVisitQ(\'' + q.id + '\')" aria-label="Asked"><span>' + escapeHtml(q.q) + '</span><button onclick="delVisitQ(\'' + q.id + '\')" aria-label="Delete question">✕</button></div>').join('') : '<div class="sub" style="margin-top:8px;">No questions yet.</div>';
}
function addVisitQ(){ const i = document.getElementById('visitQIn'), v = i.value.trim(); if(!v) return; ensureExtras(); state.visitQs.push({ id: uid(), q: v.slice(0, 200), done: false }); i.value = ''; scheduleAutosave(); renderVisitQs(); }
function toggleVisitQ(id){ const q = (state.visitQs || []).find(x => x.id === id); if(q){ q.done = !q.done; scheduleAutosave(); renderVisitQs(); } }
function delVisitQ(id){ state.visitQs = (state.visitQs || []).filter(x => x.id !== id); scheduleAutosave(); renderVisitQs(); }
function visitQsToReport(){
  const open = (state.visitQs || []).filter(q => !q.done).map(q => '• ' + q.q); if(!open.length){ showToast('No open questions'); return; }
  state.reportQuestions = [state.reportQuestions, open.join('\n')].filter(Boolean).join('\n\n').slice(0, 1000); scheduleAutosave(); showToast('Added to your visit report ✓');
}

/* ---- cycle ---- */
const CYCLE_OPTS = [['', 'None'], ['spotting', 'Spotting'], ['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']];
function setCycle(v){ const log = ensureLog(viewingDate); if(v) log.cycle = v; else delete log.cycle; scheduleAutosave(); renderCycle(); }
function renderCycle(){
  const el = document.getElementById('cycleCard'); if(!el) return;
  if(!optsGet().cycle){ el.style.display = 'none'; return; }
  el.style.display = '';
  const cur = (state.logs[viewingDate] || {}).cycle || '';
  const flow = d => { const c = (state.logs[d] || {}).cycle; return c === 'light' || c === 'medium' || c === 'heavy'; };
  const starts = Object.keys(state.logs).sort().filter(d => flow(d) && !flow(addDays(d, -1)));
  let txt = 'Log your flow each day. After two cycles you will see an estimate here.';
  if(starts.length){
    const last = starts[starts.length - 1], gaps = []; for(let i = 1; i < starts.length; i++){ const g = Math.round((parseDate(starts[i]) - parseDate(starts[i - 1])) / 864e5); if(g >= 15 && g <= 60) gaps.push(g); }
    const fmt = d => parseDate(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    txt = 'Last period began ' + fmt(last) + '.' + (gaps.length ? ' Your cycles average about ' + Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) + ' days. Next one is expected around ' + fmt(addDays(last, Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length))) + ' (an estimate only).' : '');
  }
  el.innerHTML = '<h2>Cycle</h2><div class="sub">Flow for ' + (viewingDate === todayStr() ? 'today' : parseDate(viewingDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + '</div><div class="cy-row">' + CYCLE_OPTS.map(o => '<button class="' + (cur === o[0] ? 'on' : '') + '" onclick="setCycle(\'' + o[0] + '\')">' + o[1] + '</button>').join('') + '</div><div class="sub" style="margin-top:10px;">' + txt + '</div>';
}

/* ---- photo timeline ---- */
async function renderPhotoTimeline(){
  const card = document.getElementById('photoTimeline'), grid = document.getElementById('phGrid'); if(!card) return;
  const items = []; Object.keys(state.logs).sort().reverse().forEach(d => (state.logs[d].photos || []).forEach(r => items.push([d, r])));
  if(!items.length){ card.style.display = 'none'; return; }
  card.style.display = '';
  grid.innerHTML = items.slice(0, 24).map(it => '<figure><img data-ref="' + escapeHtml(it[1]) + '" alt="Photo from ' + it[0] + '" onclick="zoomPhoto(this)"><figcaption>' + parseDate(it[0]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + '</figcaption></figure>').join('');
  for(const img of grid.querySelectorAll('img[data-ref]')){ const u = await resolvePhotoUrl(img.dataset.ref); if(u) img.src = u; }
}
function zoomPhoto(img){ if(!img.src) return; document.getElementById('zoomImg').src = img.src; document.getElementById('zoomOverlay').classList.remove('hidden'); }

/* ---- caregiver share (read-only link) ---- */
function b64url(bytes){ let s = ''; bytes.forEach(b => s += String.fromCharCode(b)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function shareUrl(tok){ return location.origin + location.pathname + '?share=' + tok; }
async function createShare(){
  if(isDemo()){ showToast('Sharing is not available in the demo'); return; }
  if(!currentUserId) return;
  const first = (document.getElementById('whoami').textContent || '').trim().split(' ')[0] || '';
  const days = lastNDays(14).map(x => ({ ds: x.ds, l: gateLog(state.logs[x.ds]) })).filter(x => x.l).map(x => ({ d: x.ds, p: x.l.pain, e: x.l.energy, m: x.l.mood, s: hasSleep(x.l) ? x.l.sleep : null }));
  const payload = { name: first.slice(0, 40), conds: state.conditions.map(c => String(c.name).slice(0, 60)).slice(0, 8), days, meds: state.meds.map(m => ({ n: String(m.name).slice(0, 60), d: String(m.dose || '').slice(0, 40), t: m.time })).slice(0, 30), made: todayStr() };
  const tok = b64url(crypto.getRandomValues(new Uint8Array(24))), exp = new Date(Date.now() + 7 * 864e5).toISOString();
  const { error } = await supabaseClient.from('share_links').insert({ token: tok, user_id: currentUserId, payload, expires_at: exp });
  if(error){ showToast('Could not create the link'); return; }
  const url = shareUrl(tok);
  try{ if(navigator.share){ await navigator.share({ title: 'My care summary', url }); } else { await navigator.clipboard.writeText(url); showToast('Link copied ✓'); } }catch(e){}
  renderShareList();
}
async function renderShareList(){
  const el = document.getElementById('shareList'); if(!el || isDemo() || !currentUserId) return;
  const { data } = await supabaseClient.from('share_links').select('token,expires_at').order('created_at', { ascending: false }).limit(10);
  const live = (data || []).filter(r => new Date(r.expires_at) > new Date());
  el.innerHTML = live.map(r => '<div class="sh-row"><span>Link expires ' + new Date(r.expires_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + '</span><span><button onclick="copyShare(\'' + r.token + '\')">Copy</button> <button onclick="delShare(\'' + r.token + '\')">Turn off</button></span></div>').join('');
}
async function copyShare(tok){ try{ await navigator.clipboard.writeText(shareUrl(tok)); showToast('Link copied ✓'); }catch(e){ showToast('Could not copy'); } }
async function delShare(tok){ await supabaseClient.from('share_links').delete().eq('token', tok); renderShareList(); showToast('Link turned off'); }
async function openShareView(tok){
  const box = document.getElementById('shareView'); box.classList.remove('hidden'); box.innerHTML = '<div class="sv"><p class="sub">Loading…</p></div>';
  let p = null; try{ const r = await supabaseClient.rpc('get_share', { p_token: tok }); p = r.data; }catch(e){}
  if(!p){ box.innerHTML = '<div class="sv"><h1 style="font-size:24px;">This link is not active</h1><p class="sub">It may have expired or been turned off. Ask the person who shared it for a new one.</p></div>'; return; }
  const num = v => (v === null || v === undefined) ? '–' : (Math.round(v * 10) / 10), avg = k => { const a = p.days.map(d => d[k]).filter(v => typeof v === 'number'); return a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '–'; };
  box.innerHTML = '<div class="sv"><div class="sub" style="text-transform:uppercase;letter-spacing:.08em;font-size:11px;">Read-only summary</div><h1 style="font-size:26px;letter-spacing:-.02em;margin:4px 0 4px;">' + (p.name ? escapeHtml(p.name) + '’s care summary' : 'Care summary') + '</h1><p class="sub">' + escapeHtml((p.conds || []).join(', ')) + '</p>'
    + '<div class="card"><h2>Last 14 days · averages</h2><div class="ins-tiles"><div class="ins-tile"><small>Pain</small><b>' + avg('p') + '</b><span>of 10</span></div><div class="ins-tile"><small>Energy</small><b>' + avg('e') + '</b><span>of 10</span></div><div class="ins-tile"><small>Mood</small><b>' + avg('m') + '</b><span>of 10</span></div><div class="ins-tile"><small>Sleep</small><b>' + avg('s') + '</b><span>hours</span></div></div></div>'
    + '<div class="card"><h2>Day by day</h2><table><tr><th>Day</th><th>Pain</th><th>Energy</th><th>Mood</th><th>Sleep</th></tr>' + p.days.slice().reverse().map(d => '<tr><td>' + escapeHtml(parseDate(d.d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + '</td><td>' + num(d.p) + '</td><td>' + num(d.e) + '</td><td>' + num(d.m) + '</td><td>' + num(d.s) + '</td></tr>').join('') + '</table></div>'
    + '<div class="card"><h2>Medicines</h2>' + ((p.meds || []).length ? p.meds.map(m => '<div class="li"><span>' + escapeHtml(m.n) + (m.d ? ' · ' + escapeHtml(m.d) : '') + ' · ' + escapeHtml(m.t || '') + '</span></div>').join('') : '<div class="sub">None listed.</div>') + '</div>'
    + '<p class="sub">Shared by the person themselves, as of ' + escapeHtml(p.made || '') + '. Not medical advice. No notes or photos are included.</p></div>';
}

/* ---- install prompt ---- */
let _instEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); _instEvt = e; try{ renderInstall(); }catch(x){} });
function renderInstall(){
  const el = document.getElementById('installCard'); if(!el) return;
  let gone = false; try{ gone = localStorage.getItem('mct-inst-x') === '1'; }catch(e){}
  const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  if(gone || standalone || isDemo()){ el.innerHTML = ''; return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const txt = ios ? 'Tap the Share button in Safari, then “Add to Home Screen”. It opens like an app, and reminders work on iPhone this way.' : (_instEvt ? 'Install it to open like an app, even offline.' : 'In your browser menu, choose “Install app” or “Add to Home Screen”.');
  el.innerHTML = '<div class="card"><div class="inst"><div><b>Add to your Home Screen</b><p class="sub">' + txt + '</p>' + (_instEvt ? '<button class="primary" style="margin-top:10px;" onclick="doInstall()">Install</button>' : '') + '</div><button class="x" onclick="hideInstall()" aria-label="Dismiss">✕</button></div></div>';
}
async function doInstall(){ if(!_instEvt) return; _instEvt.prompt(); try{ await _instEvt.userChoice; }catch(e){} _instEvt = null; renderInstall(); }
function hideInstall(){ try{ localStorage.setItem('mct-inst-x', '1'); }catch(e){} renderInstall(); }

/* ---- wiring ---- */
{ const _rhe = renderHomeExtras; renderHomeExtras = function(){ _rhe(); try{ renderQuick(); renderInstall(); maybeWeather(); }catch(e){} }; }
{ const _rle = renderLogExtras; renderLogExtras = function(){ _rle(); try{ renderCycle(); }catch(e){} }; }
{ const _rt = renderTrends; renderTrends = function(){ _rt.apply(this, arguments); try{ renderWeather(); renderPhotoTimeline(); }catch(e){} }; }
{ const _rc = renderConditionLearning; renderConditionLearning = function(){ _rc.apply(this, arguments); try{ renderVisitQs(); }catch(e){} }; }
{ const q = new URLSearchParams(location.search).get('share'); if(q && /^[A-Za-z0-9_-]{20,64}$/.test(q)) setTimeout(() => openShareView(q), 0); }
/* ================= Server push, refill helper, PDF, energy budget, weekly banner ================= */
const VAPID_PUBLIC = 'BAwDqvuNUcC4xiJfaDFPLDIn3q40rkrjVYniphyKwUJbsiXxH3X3h__24OPd_ARaU8eeAKJ6b5UM44RfJ2Wj3fk';
const pushOn = () => { try{ return localStorage.getItem('mct-push-on') === '1'; }catch(e){ return false; } };
function b64ToBytes(b){ b = b.replace(/-/g, '+').replace(/_/g, '/'); const r = atob(b + '='.repeat((4 - b.length % 4) % 4)); return Uint8Array.from(r, c => c.charCodeAt(0)); }
/* Error log: records unexpected failures (message only, never health entries) so silent problems become visible. Max 5 per visit, signed-in users only. */
let _errSent = 0; const _errSeen = new Set();
function logClientError(kind, msg){
  try{
    if(isDemo() || !currentUserId || _errSent >= 5) return;
    const m = String(msg || '').replace(/\s+/g, ' ').slice(0, 480); const key = kind + m;
    if(!m || _errSeen.has(key)) return; _errSeen.add(key); _errSent++;
    supabaseClient.from('error_log').insert({ user_id: currentUserId, kind: String(kind).slice(0, 40), message: m, page: (location.pathname || '/').slice(0, 200), ua: (navigator.userAgent || '').slice(0, 200) }).then(() => {}, () => {});
  }catch(e){}
}
window.addEventListener('error', ev => logClientError('js-error', (ev.message || 'error') + (ev.filename ? ' @' + String(ev.filename).split('/').pop() + ':' + ev.lineno : '')));
window.addEventListener('unhandledrejection', ev => logClientError('promise', ev.reason && (ev.reason.message || ev.reason)));
async function registerPush(){
  try{
    if(isDemo() || !currentUserId || !('serviceWorker' in navigator) || !('PushManager' in window)) return false;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if(!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) });
    const j = sub.toJSON();
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC';
    const { error } = await supabaseClient.from('push_subs').upsert({ endpoint: j.endpoint, user_id: currentUserId, p256dh: j.keys.p256dh, auth: j.keys.auth, tz });
    if(error){ logClientError('push-register', error.message); return false; }
    try{ localStorage.setItem('mct-push-on', '1'); }catch(e){}
    ensureDeviceToken();
    return true;
  }catch(e){ logClientError('push-register', e && (e.name + ': ' + e.message)); return false; }
}
async function unregisterPush(){
  try{
    try{ localStorage.removeItem('mct-push-on'); }catch(e){}
    forgetDeviceToken();
    if(!('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription();
    if(sub){ const ep = sub.endpoint; await sub.unsubscribe(); if(currentUserId && !isDemo()) await supabaseClient.from('push_subs').delete().eq('endpoint', ep); }
  }catch(e){}
}
{ const _tr = toggleRemind;
  toggleRemind = async function(){
    const wasOn = optsGet().remind.on;
    await _tr();
    const nowOn = optsGet().remind.on;
    if(!wasOn && nowOn){ const ok = await registerPush(); const n = document.getElementById('remNote'); if(n) n.textContent = ok ? 'Done. You will get reminders even when the app is closed.' : 'Reminders will work while the app is open. For reminders when it is closed, add the app to your Home Screen and turn this on again.'; }
    if(wasOn && !nowOn) unregisterPush();
  };
}
{ const _rr = renderRemind; renderRemind = function(){ _rr(); const n = document.getElementById('remNote'); if(n && pushOn() && optsGet().remind.on) n.textContent = 'On. You will get reminders even when the app is closed. They skip anything you already logged.'; }; }
{ const _rt2 = remindTick; remindTick = function(){ if(pushOn()) return; _rt2(); }; }
let _pushSynced = false;
function syncPushTz(){ if(_pushSynced || !pushOn() || !currentUserId || isDemo()) return; _pushSynced = true; registerPush(); }

/* ---- refill helper ---- */
function openRefill(id){
  const m = state.meds.find(x => x.id === id); if(!m) return;
  const a = refillAlerts().find(x => x.m.id === id), first = (document.getElementById('whoami').textContent || '').trim().split(' ')[0];
  document.getElementById('refillText').value = 'Hello,\n\nI would like to request a refill of ' + m.name + (m.dose ? ' (' + m.dose + ')' : '') + '. I take it in the ' + String(m.time || '').toLowerCase() + (a ? ' and it ' + a.txt : '') + '.\n\nCould you please let me know when it is ready, or if you need anything from me first?\n\nThank you,\n' + first;
  document.getElementById('refillOverlay').classList.remove('hidden');
}
async function refillSend(how){
  const t = document.getElementById('refillText').value;
  if(how === 'mail') location.href = 'mailto:?subject=' + encodeURIComponent('Refill request') + '&body=' + encodeURIComponent(t);
  else if(how === 'sms') location.href = 'sms:?&body=' + encodeURIComponent(t);
  else { try{ await navigator.clipboard.writeText(t); showToast('Copied ✓'); }catch(e){ showToast('Could not copy'); } }
}

/* ---- PDF (uses the browser's Save as PDF) ---- */
function printReport(){
  const first = (document.getElementById('whoami').textContent || '').trim();
  const h = document.getElementById('printHead');
  if(h) h.innerHTML = '<b style="font-size:18px;">' + escapeHtml(first ? first + ' · ' : '') + 'Visit report</b><br>Prepared ' + new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) + (state.conditions.length ? ' · ' + escapeHtml(state.conditions.map(c => c.name).join(', ')) : '');
  setTimeout(() => { try{ window.print(); }catch(e){} }, 60);
}

/* ---- energy budget ---- */
function toggleSpoons(){ const o = optsGet(); o.spoons = !o.spoons; scheduleAutosave(); renderOptToggles(); renderSpoons(); }
function addSpent(n){ const log = ensureLog(viewingDate); log.spent = Math.max(0, Math.min(99, (Number(log.spent) || 0) + n)); scheduleAutosave(); renderSpoons(); }
function setBudget(v){ const n = Math.round(Number(v)); state.spoonBudget = n >= 1 && n <= 50 ? n : 10; scheduleAutosave(); renderSpoons(); }
function renderSpoons(){
  const el = document.getElementById('spoonCard'); if(!el) return;
  if(!optsGet().spoons){ el.style.display = 'none'; return; }
  el.style.display = '';
  const budget = state.spoonBudget || 10, log = state.logs[viewingDate], spent = (log && Number(log.spent)) || 0, pct = Math.min(100, Math.round(spent / budget * 100)), over = spent > budget;
  let ins = 'Log a couple of weeks to see how busy days affect the next day.';
  const hi = [], lo = [];
  Object.keys(state.logs).forEach(d => { const l = state.logs[d], nx = gateLog(state.logs[addDays(d, 1)]); if(l.spent === undefined || !nx) return; (l.spent > budget ? hi : lo).push(nx.pain); });
  if(hi.length >= 3 && lo.length >= 3){ const a = hi.reduce((x, y) => x + y, 0) / hi.length, b = lo.reduce((x, y) => x + y, 0) / lo.length; ins = 'The day after going over budget, your pain averaged ' + a.toFixed(1) + ' (vs ' + b.toFixed(1) + ' after other days). ' + (Math.abs(a - b) < 0.5 ? 'No clear difference so far.' : a > b ? 'Pacing may help.' : 'Busy days have not cost you more so far.'); }
  el.innerHTML = '<h2>Energy budget</h2><div class="fx-big"><b>' + spent + '</b><span>of ' + budget + ' used ' + (viewingDate === todayStr() ? 'today' : 'that day') + '</span></div><div class="sp-bar"><i class="' + (over ? 'over' : '') + '" style="width:' + Math.max(spent ? 4 : 0, pct) + '%"></i></div>'
    + '<div class="sub" style="margin-top:8px;">' + (over ? 'Over budget. Consider resting, and being kind to yourself.' : 'Add what you did. Bigger things cost more.') + '</div>'
    + '<div class="sp-chips"><button onclick="addSpent(1)">Light task +1</button><button onclick="addSpent(2)">Outing +2</button><button onclick="addSpent(2)">Social +2</button><button onclick="addSpent(3)">Exercise +3</button><button onclick="addSpent(-1)">Rest −1</button></div>'
    + '<div class="ep-form st-form" style="margin-top:12px;"><label class="st-wide">Daily budget<input type="number" min="1" max="50" inputmode="numeric" value="' + budget + '" onchange="setBudget(this.value)"></label></div><div class="sub" style="margin-top:8px;">' + ins + '</div>';
}

/* ---- weekly review nudge ---- */
function renderWeeklyBanner(){
  const el = document.getElementById('weeklyBanner'); if(!el) return;
  const dow = new Date().getDay(); let seen = ''; try{ seen = localStorage.getItem('mct-wkseen') || ''; }catch(e){}
  const wk = todayStr();
  const logged = lastNDays(7).filter(x => gateLog(state.logs[x.ds])).length;
  if((dow !== 0 && dow !== 1) || seen === wk || logged < 3){ el.innerHTML = ''; return; }
  el.innerHTML = '<div class="wk-banner"><div><b>Your week in review is ready</b><span class="sub">See what changed since last week.</span></div><button class="primary" style="min-height:42px;" onclick="try{localStorage.setItem(\'mct-wkseen\',todayStr())}catch(e){};switchView(\'insights\')">Open</button></div>';
}

/* ---- monthly "save a backup copy" reminder ---- */
function backupLast(){ try{ return localStorage.getItem('mct-backup-last') || ''; }catch(e){ return ''; } }
function backupDaysAgo(){ const t = backupLast(); if(!t) return null; const d = Math.floor((Date.now() - new Date(t).getTime()) / 864e5); return isNaN(d) ? null : d; }
function renderBackupNudge(){
  const el = document.getElementById('backupNudge'); if(!el) return;
  if(typeof rcDone === 'function' && !rcDone()){ el.innerHTML = ''; return; } // one reminder at a time
  let snooze = ''; try{ snooze = localStorage.getItem('mct-backup-snooze') || ''; }catch(e){}
  const logged = lastNDays(60).filter(x => gateLog(state.logs[x.ds])).length;
  const ago = backupDaysAgo();
  const due = ago === null ? logged >= 7 : ago >= 30;
  if(!due || snooze === todayStr()){ el.innerHTML = ''; return; }
  const when = ago === null ? 'You have not saved a backup yet.' : 'Your last backup was ' + ago + ' days ago.';
  el.innerHTML = '<div class="wk-banner bk-banner"><div class="bk-txt"><b>Save a backup copy</b><span class="sub">' + when + ' One tap saves all your entries to a file on this device.</span></div><div class="bk-btns"><button class="primary" style="min-height:42px;" onclick="backupNow()">Save now</button><button class="ghost" style="min-height:42px;" onclick="backupLater()">Later</button></div></div>';
}
async function backupNow(){ try{ await exportData(); showToast('Backup saved ✓'); }catch(e){ showToast('Could not save a backup'); logClientError('backup', e && e.message); } renderBackupNudge(); }
function backupLater(){ try{ localStorage.setItem('mct-backup-snooze', todayStr()); }catch(e){} renderBackupNudge(); }
{ const _rhe3 = renderHomeExtras; renderHomeExtras = function(){ _rhe3(); try{ renderBackupNudge(); }catch(e){} }; }

/* ---- accessibility: make clickable non-button elements reachable by keyboard and screen readers ---- */
(function(){
  const SEL = 'div[onclick],span[onclick],li[onclick],section[onclick],td[onclick],p[onclick]';
  function enhance(root){
    (root || document).querySelectorAll(SEL).forEach(el => {
      if(el.hasAttribute('data-a11y')) return;
      el.setAttribute('data-a11y', '1');
      if(!el.hasAttribute('role')) el.setAttribute('role', 'button');
      if(!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    });
  }
  let t = null;
  const run = () => { clearTimeout(t); t = setTimeout(() => { try{ enhance(); }catch(e){} }, 150); };
  try{ new MutationObserver(run).observe(document.documentElement, { childList: true, subtree: true }); }catch(e){}
  enhance();
  window.__a11yEnhance = enhance;
})();
/* ---- recovery-code reminder (shown until the person confirms they have their codes) ---- */
function rcKey(){ return 'mct-rc-ok:' + (currentUserId || 'demo'); }
function rcDone(){ try{ return localStorage.getItem(rcKey()) === '1'; }catch(e){ return false; } }
function rcMark(){ try{ localStorage.setItem(rcKey(), '1'); }catch(e){} renderRecoveryNudge(); renderBackupNudge(); }
function renderRecoveryNudge(){
  const el = document.getElementById('recoveryNudge'); if(!el) return;
  if(rcDone()){ el.innerHTML = ''; return; }
  el.innerHTML = '<div class="wk-banner bk-banner"><div class="bk-txt"><b>Keep your recovery codes safe</b><span class="sub">If you forget your password and have no recovery code, nobody can get your account back. Check that you still have yours, or make a new set.</span></div><div class="bk-btns"><button class="primary" style="min-height:42px;" onclick="rcNew()">Make new codes</button><button class="ghost" style="min-height:42px;" onclick="rcMark()">I have mine</button></div></div>';
}
async function rcNew(){ if(isDemo()){ showToast('Not available in the demo'); return; } await regenRecoveryCodes(); }
{ const _crc = closeRecoveryCodes; closeRecoveryCodes = function(){ _crc.apply(this, arguments); try{ if(document.getElementById('recoveryOverlay').classList.contains('hidden')) rcMark(); }catch(e){} }; }
{ const _rhe4 = renderHomeExtras; renderHomeExtras = function(){ _rhe4(); try{ renderRecoveryNudge(); }catch(e){} }; }

/* ---- Medical ID one tap from the SOS screen ---- */
let _midProf = null;
function medIdHtml(m, prof){
  m = m || {}; prof = prof || {}; const ec = prof.emergencyContact || {};
  const name = m.name || prof.fullName || '', cName = m.contactName || ec.name || '', cPhone = m.contactPhone || ec.phone || '';
  const meds = (state.meds || []).map(x => escapeHtml(x.name) + (x.dose ? ' ' + escapeHtml(x.dose) : '')).join(', ');
  const conds = (state.conditions || []).map(x => escapeHtml(x.name)).join(', ');
  const row = (k, v) => v ? '<div class="mid-row"><b>' + k + '</b>' + v + '</div>' : '';
  const phone = String(cPhone).replace(/[^0-9+]/g, '');
  const body = row('Name', escapeHtml(name)) + row('Blood type', escapeHtml(m.bloodType)) + row('Allergies', escapeHtml(m.allergies)) + row('Conditions', conds) + row('Medications', meds) + row('Notes', escapeHtml(m.notes))
    + row('Emergency contact', (cName || phone) ? escapeHtml(cName) + (phone ? ' · <a href="tel:' + phone + '">' + escapeHtml(cPhone) + '</a>' : '') : '');
  return body || '<p class="sub">Nothing saved yet. Add your details in Settings, then Medical ID.</p>';
}
async function openMedId(){
  try{ closeEmergency(); }catch(e){}
  const render = () => { document.getElementById('midBody').innerHTML = medIdHtml(state.medicalId, _midProf); };
  render(); document.getElementById('midOverlay').classList.remove('hidden');
  const cl = document.getElementById('midClose'); if(cl) cl.focus();
  if(!_midProf && !isDemo() && currentUserId){
    try{ const p = await Promise.race([getProfile(), new Promise(r => setTimeout(() => r(null), 2500))]); if(p){ _midProf = p; render(); } }catch(e){}
  }
}
function closeMedId(){ document.getElementById('midOverlay').classList.add('hidden'); }

/* ---- admin: recent app errors ---- */
async function openErrorLog(){
  const box = document.getElementById('errLogBox'); if(!box) return;
  box.innerHTML = '<p class="sub">Loading…</p>';
  try{
    const { data, error } = await supabaseClient.rpc('list_errors'); if(error) throw error;
    box.innerHTML = (data && data.length) ? data.map(e => '<div class="fb-entry"><div class="fb-head"><span class="fb-user">' + escapeHtml(e.kind) + '</span><span class="fb-date">' + escapeHtml(new Date(e.at).toLocaleString()) + '</span></div><div>' + escapeHtml(e.message) + '</div><div class="sub">' + escapeHtml(e.username || 'unknown') + ' · ' + escapeHtml(String(e.ua || '').slice(0, 70)) + '</div></div>').join('') : '<p class="sub">No errors logged.</p>';
  }catch(e){ box.innerHTML = '<p class="sub">Could not load errors: ' + escapeHtml(e && e.message || String(e)) + '</p>'; }
}

/* ---- wiring ---- */
{ const _rhe2 = renderHomeExtras; renderHomeExtras = function(){ _rhe2(); try{ renderWeeklyBanner(); syncPushTz(); }catch(e){} }; }
{ const _rle2 = renderLogExtras; renderLogExtras = function(){ _rle2(); try{ renderSpoons(); }catch(e){} }; }
{ const _ro = renderOptToggles; renderOptToggles = function(){ _ro(); setToggle('spToggle', optsGet().spoons); }; }
const _renderLogExtras2 = renderLogExtras;
renderLogExtras = function(){ _renderLogExtras2(); renderStrength(); renderFitness(); };
const _renderHomeBase2 = renderHome;
renderHome = function(){ _renderHomeBase2(); try{ renderStrength(); }catch(e){} };
function barsSvg(vals, max){
  const w = 300, h = 54, n = vals.length, bw = Math.max(2, w / n - 2);
  return '<svg width="100%" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' + vals.map((v, i) => '<rect x="' + (i * w / n).toFixed(1) + '" y="' + (h - (v / max) * (h - 2)).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, (v / max) * (h - 2)).toFixed(1) + '" rx="1.5" fill="var(--juniper)" opacity="' + (v ? 1 : 0.2) + '"/>').join('') + '</svg>';
}
function paceInsight(){
  const hi = [], lo = [];
  Object.keys(state.logs).forEach(ds => {
    const nx = gateLog(state.logs[addDays(ds, 1)]); if(!nx) return;
    const e = effortScore(ds); if(!state.logs[ds] && !actsOn(ds).length) return;
    if(e >= 60) hi.push(nx); else if(e < 30) lo.push(nx);
  });
  if(hi.length < 3 || lo.length < 3) return 'Keep logging activity and check-ins. After a few high-effort days and a few light ones, we can show how the next day tends to feel.';
  const avg = (a, k) => { const v = a.map(l => tv(l, k)).filter(x => x !== null); return v.length ? v.reduce((p, q) => p + q, 0) / v.length : null; };
  const lines = [];
  [['pain', 'pain'], ['energy', 'energy']].forEach(([k, label]) => { const a = avg(hi, k), b = avg(lo, k); if(a !== null && b !== null && Math.abs(a - b) >= 0.8) lines.push('After high-effort days, next-day ' + label + ' averaged ' + a.toFixed(1) + ' (versus ' + b.toFixed(1) + ' after light days).'); });
  return lines.length ? lines.join(' ') + ' This is a pattern in your entries, not proof of cause. Ask your care team about activity limits.' : 'No clear difference yet between the day after hard effort and the day after light effort.';
}
function renderEffortCard(data){
  const el = document.getElementById('effortBox'); if(!el) return; ensureExtras();
  const days = data.slice(-30);
  const eff = days.map(d => effortScore(d.ds)), rd = days.map(d => readiness(d.ds)), sl = days.map(d => d.log ? sleepScoreOf(d.log) : null);
  const avg = a => { const v = a.filter(x => x !== null && x !== undefined); return v.length ? Math.round(v.reduce((p, q) => p + q, 0) / v.length) : null; };
  const rdVals = rd.filter(x => x !== null);
  el.innerHTML = '<div class="mrow"><div style="display:flex;justify-content:space-between;"><b>Effort</b><small>average ' + (avg(eff.filter((x, i) => actsOn(days[i].ds).length)) ?? '–') + ' on active days</small></div>' + barsSvg(eff, 100) + '</div>'
    + '<div class="mrow"><div style="display:flex;justify-content:space-between;align-items:center;"><b>Readiness</b><small>average ' + (avg(rd) ?? '–') + '</small></div>' + (rdVals.length > 1 ? sparkline(rdVals) : '<small>Needs sleep or check-in entries on at least two days.</small>') + '</div>'
    + '<div class="mrow"><div style="display:flex;justify-content:space-between;"><b>Sleep score</b><small>average ' + (avg(sl) ?? '–') + '</small></div></div>'
    + '<div class="mrow"><b>Pacing pattern</b><br><small>' + paceInsight() + '</small></div>';
}

/* ---------- accent color ---------- */
const ACCENTS = {
  teal:     {label:'Red'}
};
function readAccent(){ try{ return 'teal'; }catch(e){ return 'teal'; } }
function applyAccent(){
  try{
    const k = ACCENTS[readAccent()] ? readAccent() : 'teal';
    const mode = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    const st = document.documentElement.style;
    const c = ACCENTS[k][mode];
    ['--juniper','--juniper-deep','--juniper-light'].forEach((v,i) => { if(c) st.setProperty(v, c[i]); else st.removeProperty(v); });
    const base = c ? c[0] : (mode === 'light' ? '#2A3FD1' : '#93A1FF');
    const ch = [1,3,5].map(i => parseInt(base.substr(i,2),16)/255).map(x => x <= 0.03928 ? x/12.92 : Math.pow((x+0.055)/1.055, 2.4));
    const lum = 0.2126*ch[0] + 0.7152*ch[1] + 0.0722*ch[2];
    st.setProperty('--on-accent', 1.05/(lum+0.05) >= 4.5 ? '#fff' : '#0E1030');
    renderAccentPicker();
  }catch(e){}
}
function setAccent(k){
  storageSet('threadwell-accent', k);
  applyAccent();
  const t = document.getElementById('view-trends');
  if(t && t.classList.contains('active')) renderTrends();
}
function renderAccentPicker(){
  const el = document.getElementById('accentPicker'); if(!el) return;
  const cur = readAccent();
  const mode = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  el.innerHTML = Object.keys(ACCENTS).map(k => {
    const a = ACCENTS[k];
    const col = a[mode] ? a[mode][0] : (mode === 'light' ? '#2A3FD1' : '#93A1FF');
    return `<button class="swatch ${cur===k?'on':''}" onclick="setAccent('${k}')" aria-label="${a.label} accent color"><i style="background:${col}">${cur===k?'✓':''}</i>${a.label}</button>`;
  }).join('');
}

function labelInputs(){
  document.querySelectorAll('input,select,textarea').forEach(el => {
    if(el.type === 'hidden' || el.getAttribute('aria-label') || el.placeholder || el.closest('label')) return;
    let t = ''; const prev = el.previousElementSibling;
    if(prev && (prev.tagName === 'LABEL' || /label/.test(prev.className || ''))) t = prev.textContent;
    if(!t && el.parentElement){ const l = el.parentElement.querySelector('.field-label'); if(l) t = l.textContent; }
    if(!t) t = (el.id || '').replace(/^(set|su|ep|exp|new)/, '').replace(/([A-Z])/g, ' $1');
    t = t.trim(); if(t) el.setAttribute('aria-label', t);
  });
}
/* ---------- font choice ---------- */
const FONTS = {
  default:  {label:'Default', stack:'', preview:"'Atkinson Hyperlegible Next',-apple-system,'Segoe UI',sans-serif"},
  clean:    {label:'Clean sans-serif', stack:"-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"},
  serif:    {label:'Classic serif', stack:"Georgia,'Iowan Old Style','Palatino Linotype',serif"},
  rounded:  {label:'Rounded', stack:"ui-rounded,'SF Pro Rounded','Arial Rounded MT Bold','Varela Round',Nunito,sans-serif"},
  readable: {label:'Easy to read (wider letters)', stack:"Verdana,Tahoma,'Trebuchet MS',sans-serif"},
  mono:     {label:'Typewriter', stack:"ui-monospace,'SF Mono',Menlo,Consolas,'Courier New',monospace"}
};
function readFont(){ try{ return localStorage.getItem('threadwell-font') || 'default'; }catch(e){ return 'default'; } }
function applyFont(){
  const k = FONTS[readFont()] ? readFont() : 'default';
  const root = document.documentElement;
  if(FONTS[k].stack){ root.setAttribute('data-font', k); root.style.setProperty('--app-font', FONTS[k].stack); }
  else { root.removeAttribute('data-font'); root.style.removeProperty('--app-font'); }
  renderFontPicker();
}
function setFont(k){ storageSet('threadwell-font', k); applyFont(); }
function renderFontPicker(){
  const el = document.getElementById('fontPicker'); if(!el) return;
  const cur = readFont();
  el.innerHTML = Object.keys(FONTS).map(k => {
    const f = FONTS[k];
    return `<button class="font-opt ${cur===k?'on':''}" style="--preview:${f.stack || f.preview}" onclick="setFont('${k}')">${cur===k?'✓ ':''}${f.label}</button>`;
  }).join('');
}

/* ---------- Condition Library ---------- */
// Curated educational starter content. Expand and clinically review before presenting this as comprehensive.
const CONDITION_LIBRARY = [
 {name:'Asthma',cat:'Breathing',summary:'A long-term condition in which airways become inflamed and can narrow, making breathing harder.',symptoms:'Wheezing, coughing, chest tightness, and shortness of breath; symptoms may vary over time and can have triggers.',evaluation:'A clinician may review symptoms and history and use breathing tests such as spirometry when appropriate.',management:'A personal action plan may include avoiding known triggers and using prescribed controller or quick-relief medicines as directed.',track:'Breathing symptoms, nighttime waking, activity limits, possible triggers, and use of prescribed reliever medicine.'},
 {name:'COPD',cat:'Breathing',summary:'Chronic obstructive pulmonary disease is a group of lung conditions that restrict airflow over time.',symptoms:'Persistent cough, mucus, wheezing, or breathlessness; the pattern varies by person.',evaluation:'Evaluation commonly includes medical history, examination, and lung-function testing.',management:'Care may include avoiding smoke exposure, prescribed inhalers, vaccinations, pulmonary rehabilitation, and a clinician-guided plan.',track:'Breathlessness, cough or mucus changes, activity tolerance, and flare-ups.'},
 {name:'Allergic rhinitis',cat:'Immune & allergy',summary:'Inflammation inside the nose caused by an allergic response to substances such as pollen, dust mites, or animal dander.',symptoms:'Sneezing, itchy or runny nose, congestion, and itchy or watery eyes.',evaluation:'A clinician may use the symptom pattern and exposure history; allergy testing is sometimes useful.',management:'Options can include reducing exposure and appropriate allergy medicines discussed with a clinician or pharmacist.',track:'Nasal or eye symptoms, exposures, season, sleep disruption, and what treatments were used.'},
 {name:'Type 1 diabetes',cat:'Hormones & metabolism',summary:'An autoimmune condition in which the pancreas makes little or no insulin, so insulin must be replaced.',symptoms:'May include increased thirst and urination, fatigue, or unexplained weight change; symptoms can develop quickly.',evaluation:'Diagnosis uses blood-glucose and related laboratory tests interpreted by a healthcare professional.',management:'Management requires insulin and a personalized plan for glucose monitoring, food, activity, and illness; work closely with the diabetes care team.',track:'Glucose values if instructed, insulin, meals, activity, illness, and symptoms of low or high glucose.'},
 {name:'Type 2 diabetes',cat:'Hormones & metabolism',summary:'A condition in which the body does not use insulin effectively and blood glucose can become too high.',symptoms:'Some people have no noticeable symptoms; others notice thirst, frequent urination, fatigue, or blurred vision.',evaluation:'Diagnosis is based on blood tests such as A1C or fasting glucose.',management:'Care may combine nutrition and activity changes, monitoring, and medicines selected with a clinician.',track:'Clinician-recommended glucose measures, medication use, activity, meals, and symptoms.'},
 {name:'Hypothyroidism',cat:'Hormones & metabolism',summary:'A condition in which the thyroid gland does not make enough thyroid hormone.',symptoms:'Possible symptoms include fatigue, feeling cold, constipation, dry skin, or changes in energy; these symptoms have many other causes.',evaluation:'Blood tests, commonly TSH and free T4, help evaluate thyroid function.',management:'Treatment often uses thyroid hormone replacement with follow-up blood tests; dose changes should be clinician-guided.',track:'Energy, temperature sensitivity, bowel changes, medication routine, and follow-up lab dates.'},
 {name:'Hyperthyroidism',cat:'Hormones & metabolism',summary:'A condition in which the thyroid gland produces more thyroid hormone than the body needs.',symptoms:'Possible symptoms include a fast heartbeat, tremor, heat intolerance, anxiety, or unintended weight change.',evaluation:'Blood tests and sometimes additional thyroid tests help identify the cause.',management:'Treatment depends on the cause and may include medicines or other specialist treatments.',track:'Heart-rate symptoms, tremor, sleep, heat intolerance, medication effects, and appointments.'},
 {name:'Migraine',cat:'Brain & nerves',summary:'A neurological condition that causes recurring headache attacks and may include other symptoms.',symptoms:'Moderate or severe head pain, nausea, and sensitivity to light or sound; some people experience aura.',evaluation:'Diagnosis usually relies on the history and symptom pattern; a clinician checks for warning signs or other causes.',management:'Treatment can include acute medicines, preventive treatment, and identifying individual patterns with a clinician.',track:'Attack start and duration, pain, associated symptoms, sleep, possible triggers, and medicines used.'},
 {name:'Epilepsy',cat:'Brain & nerves',summary:'A neurological condition involving a tendency to have recurrent unprovoked seizures.',symptoms:'Seizures can affect awareness, movement, sensation, or behavior in different ways.',evaluation:'Assessment may include a detailed event history, EEG, imaging, and other tests depending on the situation.',management:'Treatment often includes antiseizure medicine and safety planning with a clinician.',track:'Event date and duration, observed features, recovery, missed doses, sleep, and possible triggers; never delay emergency care for prolonged or repeated seizures.'},
 {name:'Multiple sclerosis',cat:'Brain & nerves',summary:'An immune-mediated disease that affects the brain and spinal cord by damaging myelin and other nerve structures.',symptoms:'May include vision changes, numbness, weakness, balance difficulty, or fatigue; symptoms differ widely.',evaluation:'Diagnosis requires specialist assessment using history, examination, MRI, and sometimes other tests.',management:'Neurology care may include disease-modifying treatment, symptom support, and rehabilitation.',track:'New or changing symptoms, fatigue, mobility, vision changes, and treatment effects; promptly contact the care team about new neurological symptoms.'},
 {name:'Depression',cat:'Mental wellbeing',summary:'A mental health condition involving persistent low mood or loss of interest that affects daily life.',symptoms:'May include sadness, loss of interest, sleep or appetite changes, low energy, difficulty concentrating, or feelings of worthlessness.',evaluation:'A healthcare professional evaluates symptoms, duration, daily impact, and possible contributing factors.',management:'Support may include psychotherapy, social support, and medication when appropriate, based on individual needs.',track:'Mood, interest, sleep, energy, functioning, support, and treatment effects. If there is immediate danger, seek emergency help.'},
 {name:'Anxiety disorders',cat:'Mental wellbeing',summary:'A group of conditions involving excessive fear or worry that is difficult to control and affects daily life.',symptoms:'May include persistent worry, restlessness, tension, trouble concentrating, sleep problems, or physical symptoms.',evaluation:'A clinician considers the type, duration, severity, daily impact, and other possible causes.',management:'Treatment can include evidence-based therapy, coping strategies, and sometimes medication.',track:'Worry patterns, situations, sleep, physical symptoms, avoidance, and what support helps.'},
 {name:'ADHD',cat:'Brain & nerves',summary:'Attention-deficit/hyperactivity disorder is a neurodevelopmental condition affecting attention, impulse control, and/or activity regulation.',symptoms:'May involve inattention, impulsivity, or hyperactivity that affects functioning in more than one setting.',evaluation:'Assessment considers developmental history, symptoms across settings, impairment, and alternative explanations.',management:'Support can include school or work accommodations, skills strategies, behavioral approaches, and medication when appropriate.',track:'Sleep, focus, task completion, daily routines, support strategies, and treatment effects.'},
 {name:'Autism spectrum disorder',cat:'Brain & nerves',summary:'A neurodevelopmental condition involving differences in social communication and interaction and restricted or repetitive patterns of behavior or interests.',symptoms:'Presentation varies widely and may include sensory differences, strong interests, or preference for predictable routines.',evaluation:'Assessment uses developmental history and a comprehensive evaluation by appropriately trained professionals.',management:'Support should respect the person\'s needs and goals and may include accommodations or services for communication, daily life, or sensory needs.',track:'Sensory demands, communication supports, sleep, stressors, and helpful accommodations—not a score of how autistic someone is.'},
 {name:'Irritable bowel syndrome (IBS)',cat:'Digestive health',summary:'A disorder of gut-brain interaction that can cause recurring abdominal pain and changes in bowel habits.',symptoms:'Abdominal pain related to bowel movements, diarrhea, constipation, or both; symptoms can fluctuate.',evaluation:'A clinician reviews the pattern and checks for warning signs; tests depend on symptoms and history.',management:'Care may involve individualized food changes, stress support, medicines, and other strategies with professional guidance.',track:'Pain, bowel pattern, food or drink patterns, stress, sleep, and symptom changes without assuming one entry proves a cause.'},
 {name:'Inflammatory bowel disease (IBD)',cat:'Digestive health',summary:'A term that includes Crohn’s disease and ulcerative colitis, which cause chronic inflammation in the digestive tract.',symptoms:'May include diarrhea, abdominal pain, blood in stool, fatigue, or weight changes; symptoms vary with activity of disease.',evaluation:'Evaluation may include blood or stool tests, endoscopy, and imaging under specialist care.',management:'Treatment is individualized and may include anti-inflammatory or immune-targeting medicines and nutrition support.',track:'Bowel changes, pain, fatigue, fever, medication use, and clinician-recommended lab results.'},
 {name:'Celiac disease',cat:'Digestive health',summary:'An immune-mediated condition in which eating gluten damages the small intestine.',symptoms:'May include digestive symptoms, fatigue, anemia, or no obvious symptoms.',evaluation:'Blood tests and sometimes intestinal biopsy are used; starting a gluten-free diet before testing can affect results, so ask a clinician first.',management:'Treatment is a strict lifelong gluten-free diet with appropriate nutrition follow-up.',track:'Symptoms, gluten exposure concerns, nutrition issues, and follow-up tests recommended by the care team.'},
 {name:'Gastroesophageal reflux (GERD)',cat:'Digestive health',summary:'A condition in which stomach contents repeatedly flow back into the esophagus and cause troublesome symptoms.',symptoms:'Heartburn, sour-tasting fluid, or symptoms after meals or when lying down; presentation varies.',evaluation:'Often assessed from symptoms and response to treatment; testing may be needed for persistent or concerning symptoms.',management:'Options can include meal-timing or other lifestyle adjustments and medicines selected with a clinician.',track:'Heartburn timing, meals, lying down, sleep disruption, swallowing symptoms, and medicines.'},
 {name:'Hypertension (high blood pressure)',cat:'Heart & circulation',summary:'Blood pressure that remains higher than recommended over time; it often causes no obvious symptoms.',symptoms:'Usually none, which is why accurate measurements and follow-up matter.',evaluation:'Diagnosis uses properly taken readings over time and sometimes home or ambulatory monitoring.',management:'Care can include dietary and activity approaches and prescribed medication based on overall risk.',track:'Blood pressure readings using the instructed method, time, medication routine, and questions for appointments.'},
 {name:'High cholesterol',cat:'Heart & circulation',summary:'A pattern of blood fats that can raise the risk of cardiovascular disease, depending on the type and overall risk.',symptoms:'Usually no symptoms; a blood test is needed to measure cholesterol.',evaluation:'A lipid panel and personal/family history help clinicians assess risk.',management:'Approaches may include food and activity changes and medication when recommended.',track:'Lab dates and values, medication routine, and agreed follow-up plans.'},
 {name:'Coronary artery disease',cat:'Heart & circulation',summary:'A condition in which arteries supplying the heart become narrowed or blocked, often due to plaque buildup.',symptoms:'May cause chest discomfort, shortness of breath, or reduced exercise tolerance; some people have atypical symptoms.',evaluation:'Assessment depends on symptoms and risk and may include ECGs, blood tests, or cardiac imaging.',management:'Care can include prescribed medicines, risk-factor management, and procedures when needed.',track:'Symptoms and timing, activity relationship, medicines, and clinician instructions. New severe chest pain or breathing difficulty needs emergency assessment.'},
 {name:'Heart failure',cat:'Heart & circulation',summary:'A condition in which the heart cannot pump or fill well enough to meet the body’s needs.',symptoms:'May include breathlessness, fatigue, swelling, or difficulty lying flat.',evaluation:'Clinicians may use examination, blood tests, echocardiography, and other investigations.',management:'Care is individualized and often includes medication, monitoring, and a clinician-set plan for fluids or activity.',track:'Breathing, swelling, weight only if your care team recommends it, activity tolerance, and medication changes.'},
 {name:'Osteoarthritis',cat:'Bones, joints & pain',summary:'A joint condition involving changes to cartilage and other joint tissues over time.',symptoms:'Joint pain, stiffness, and reduced movement, often worse with activity or after inactivity.',evaluation:'Assessment uses history and examination; imaging may be used when appropriate.',management:'Care can include suitable movement, strengthening, joint protection, pain treatments, and sometimes surgery.',track:'Pain, stiffness, function, activities, and what helps or worsens symptoms.'},
 {name:'Rheumatoid arthritis',cat:'Bones, joints & pain',summary:'An autoimmune disease that causes inflammation in joints and can affect other parts of the body.',symptoms:'Joint pain, swelling, warmth, and morning stiffness; patterns may change over time.',evaluation:'Diagnosis combines examination, blood tests, and sometimes imaging; no single test is definitive in every case.',management:'Early specialist care and disease-modifying treatment can help control inflammation and prevent damage.',track:'Joint swelling and stiffness, function, fatigue, medication effects, and flare patterns.'},
 {name:'Lupus (SLE)',cat:'Bones, joints & pain',summary:'An autoimmune disease in which the immune system can inflame many parts of the body, such as joints, skin, kidneys and blood.',symptoms:'Fatigue, joint pain, rashes (often worse with sun), mouth sores, fevers or swelling; symptoms often come and go in flares.',evaluation:'Diagnosis combines symptoms, examination, and blood and urine tests, usually with a rheumatologist.',management:'Treatment is individualized and may include sun protection, antimalarial and immune-targeting medicines, with regular monitoring.',track:'Fatigue, joint pain, rashes, sun exposure, flares, medications, and lab results your care team checks.'},
 {name:'Hashimoto\'s thyroiditis',cat:'Hormones & metabolism',summary:'An autoimmune condition that gradually affects the thyroid and is a common cause of an underactive thyroid.',symptoms:'May include tiredness, feeling cold, weight change, dry skin, constipation or low mood; some people have no symptoms early on.',evaluation:'Blood tests of thyroid hormones and thyroid antibodies, reviewed by a clinician.',management:'If the thyroid becomes underactive, treatment is usually daily thyroid hormone replacement with periodic blood tests.',track:'Energy, mood, temperature sensitivity, medication timing, and thyroid test results.'},
 {name:'Fibromyalgia',cat:'Bones, joints & pain',summary:'A chronic condition associated with widespread pain, fatigue, sleep difficulties, and changes in how pain is processed.',symptoms:'Widespread pain, tenderness, fatigue, unrefreshing sleep, and concentration difficulties.',evaluation:'Diagnosis is based on symptom history and examination while considering other causes.',management:'A personalized plan may combine pacing, gentle activity, sleep support, education, and selected treatments.',track:'Pain distribution, fatigue, sleep quality, activity tolerance, and daily functioning.'},
 {name:'Osteoporosis',cat:'Bones, joints & pain',summary:'A condition in which bones become less dense or weaker, increasing fracture risk.',symptoms:'Often has no symptoms until a fracture occurs; height loss or back pain can sometimes signal a spinal fracture.',evaluation:'Bone-density testing and assessment of risk factors help guide care.',management:'Care may include adequate nutrition, safe weight-bearing activity, fall prevention, and medication when indicated.',track:'Bone-density test dates, medication adherence, falls, fractures, and clinician recommendations.'},
 {name:'Eczema (atopic dermatitis)',cat:'Skin',summary:'A chronic inflammatory skin condition that can cause itchy, dry, irritated patches.',symptoms:'Itch, dryness, redness or darker patches depending on skin tone, and recurring flares.',evaluation:'Often diagnosed by examining the skin and reviewing personal or family history.',management:'Skin-barrier care, avoiding personal irritants, and clinician-recommended topical or other treatments can help.',track:'Itch, affected areas, products used, exposures, sleep impact, and treatment response.'},
 {name:'Psoriasis',cat:'Skin',summary:'An immune-mediated condition that speeds up skin-cell growth and can cause persistent inflamed patches.',symptoms:'Raised, scaly patches; some people also develop joint pain or swelling.',evaluation:'Usually assessed by skin examination; occasionally a biopsy or additional evaluation is needed.',management:'Treatments depend on severity and location and may include topical medicines, light therapy, or systemic medicines.',track:'Affected areas, itch or pain, joint symptoms, treatments, and flare patterns.'},
 {name:'Acne',cat:'Skin',summary:'A common skin condition involving blocked hair follicles and inflammation.',symptoms:'Blackheads, whiteheads, pimples, or deeper painful bumps; severity varies.',evaluation:'Usually assessed by the skin pattern and severity; other causes may be considered in some cases.',management:'Options include gentle skin care and evidence-based topical or oral treatments selected for the individual.',track:'Products and treatments used, irritation, and changes over time; avoid harsh scrubbing or picking.'},
 {name:'Chronic kidney disease',cat:'Kidney & urinary',summary:'Long-term reduced kidney function or kidney damage that can affect fluid balance and other body processes.',symptoms:'Often no early symptoms; later symptoms may include swelling, fatigue, or changes in urination.',evaluation:'Blood and urine tests, including estimated kidney filtration and urine albumin, help assess kidney health.',management:'Care focuses on the cause, protecting kidney function, managing related conditions, and reviewing medicines safely.',track:'Clinician-recommended lab results, blood pressure, medication changes, and symptoms.'},
 {name:'Urinary tract infection (UTI)',cat:'Kidney & urinary',summary:'An infection in part of the urinary system, most often the bladder.',symptoms:'Burning urination, urgency, frequency, or lower abdominal discomfort; fever or flank pain may suggest a more serious infection.',evaluation:'A clinician may assess symptoms and use urine testing, depending on the situation.',management:'Treatment depends on the infection and patient factors; suspected kidney infection or severe symptoms needs prompt medical care.',track:'Urinary symptoms, fever, timing, treatment, and response.'},
 {name:'Endometriosis',cat:'Reproductive health',summary:'A condition in which tissue similar to the uterine lining grows outside the uterus and may cause inflammation and pain.',symptoms:'May include painful periods, pelvic pain, pain with sex, or bowel/bladder symptoms around menstruation.',evaluation:'Assessment includes symptom history and examination; imaging and sometimes surgery may be used.',management:'Options can include pain treatment, hormonal treatment, or surgery depending on goals and clinical advice.',track:'Cycle dates, pain, bleeding, digestive or bladder symptoms, and impact on daily activities.'},
 {name:'Polycystic ovary syndrome (PCOS)',cat:'Reproductive health',summary:'A hormonal and metabolic condition that can affect ovulation, androgen levels, and menstrual cycles.',symptoms:'May include irregular periods, acne, increased facial/body hair, or difficulty with ovulation; not everyone has the same features.',evaluation:'Diagnosis considers symptoms, examination, blood tests, and sometimes ultrasound while excluding other causes.',management:'Care is tailored to symptoms and goals and may include cycle regulation, metabolic risk assessment, or fertility support.',track:'Cycle pattern, symptoms, prescribed treatment, and clinician-recommended metabolic checks.'},
 {name:'Anemia',cat:'Blood health',summary:'A condition in which the blood has too little hemoglobin or too few healthy red blood cells to carry oxygen effectively.',symptoms:'Fatigue, weakness, dizziness, shortness of breath, or paleness; symptoms depend on severity and cause.',evaluation:'A blood count and additional tests help identify the type and cause.',management:'Treatment depends on the cause; do not start iron supplements without guidance because not all anemia is due to iron deficiency.',track:'Symptoms, lab results, treatments, and follow-up testing.'},
 {name:'Sleep apnea',cat:'Sleep',summary:'A sleep disorder in which breathing repeatedly stops or becomes reduced during sleep.',symptoms:'Loud snoring, witnessed pauses in breathing, gasping, daytime sleepiness, or unrefreshing sleep; not everyone snores.',evaluation:'A sleep study may be needed to confirm the diagnosis and type.',management:'Treatment depends on the type and may include positive-airway-pressure therapy, oral devices, or other clinician-recommended options.',track:'Sleep quality, daytime sleepiness, treatment use, and follow-up concerns.'},
 {name:'Long COVID',cat:'Infectious & post-infectious',summary:'Ongoing or new health problems after SARS-CoV-2 infection that persist or recur over time.',symptoms:'Can include fatigue, breathlessness, concentration problems, sleep issues, dizziness, or symptoms that worsen after exertion; experiences vary.',evaluation:'A clinician assesses symptoms, history, and possible alternative explanations; there is no single test that explains every case.',management:'Care is individualized; pacing and symptom-focused support may be useful, and activity plans should respect post-exertional worsening.',track:'Symptoms, exertion and delayed effects, sleep, daily function, and treatment discussions.'},

];
let libraryCategory = 'All';
let librarySelected = null;
function renderLibrary(){
  const search = document.getElementById('conditionLibrarySearch');
  if(!search) return;
  renderLibraryFilters(); renderLibraryResults();
}
const libHue = cat => { const cats = [...new Set(CONDITION_LIBRARY.map(c => c.cat))]; return (Math.max(0, cats.indexOf(cat)) * 47 + 165) % 360; };
function renderLibraryFilters(){
  const el = document.getElementById('conditionLibraryFilters'); if(!el) return;
  const cats = ['All', ...new Set(CONDITION_LIBRARY.map(c => c.cat))];
  el.innerHTML = cats.map(cat => '<button class="lib-cat ' + (libraryCategory === cat ? 'on' : '') + '" style="--h:' + (cat === 'All' ? 200 : libHue(cat)) + '" onclick="setLibraryCategory(&quot;' + escapeHtml(cat) + '&quot;)">' + (cat === 'All' ? '' : '<i></i>') + escapeHtml(cat) + '</button>').join('');
}
function setLibraryCategory(cat){ libraryCategory = cat; renderLibraryFilters(); renderLibraryResults(); }
function libMineHtml(){
  const mine = CONDITION_LIBRARY.filter(c => state.conditions.some(x => { const n = String(x.name).toLowerCase(), m = c.name.toLowerCase(); return n === m || n.includes(m) || m.includes(n); }));
  if(!mine.length) return '';
  return '<div class="lib-label">For you</div><div class="lib-mine">' + mine.map(c => '<button style="--h:' + libHue(c.cat) + '" onclick="openConditionArticle(&quot;' + escapeHtml(c.name) + '&quot;)"><b>' + escapeHtml(c.name) + '</b><span>Read the guide ›</span></button>').join('') + '</div>';
}
function renderLibraryResults(){
  const searchEl = document.getElementById('conditionLibrarySearch'), results = document.getElementById('conditionLibraryResults');
  if(!searchEl || !results) return;
  const q = searchEl.value.trim().toLowerCase();
  const mine = document.getElementById('libMine'); if(mine) mine.innerHTML = q ? '' : libMineHtml();
  const items = CONDITION_LIBRARY.filter(c => (libraryCategory === 'All' || c.cat === libraryCategory) && (!q || (c.name + ' ' + c.cat + ' ' + c.summary + ' ' + c.symptoms).toLowerCase().includes(q)));
  document.getElementById('conditionLibraryCount').textContent = (q || libraryCategory !== 'All') ? items.length + ' guide' + (items.length === 1 ? '' : 's') : 'All guides · ' + items.length;
  results.innerHTML = items.map(c => '<button class="lib-item" style="--h:' + libHue(c.cat) + '" onclick="openConditionArticle(&quot;' + escapeHtml(c.name) + '&quot;)"><span class="lib-badge">' + escapeHtml(c.name.charAt(0)) + '</span><span class="lib-text"><b>' + escapeHtml(c.name) + '</b><small>' + escapeHtml(c.cat) + '</small><em>' + escapeHtml(c.summary) + '</em></span><i class="lib-go">›</i></button>').join('');
  if(!items.length) results.innerHTML = '<div class="lib-empty"><b>No guide for that yet.</b><p>This starter library is still growing, and a missing guide does not mean a condition is rare or unimportant.' + (q ? '</p><button class="ghost" onclick="askAboutCondition(&quot;' + escapeHtml(searchEl.value.trim().slice(0, 60)).replace(/"/g, '') + '&quot;)">Ask the assistant about it</button>' : '</p>') + '</div>';
}
const ART_ICONS = {
  sym: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2-6 4 12 2-6h6"/></svg>',
  eval: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  mgmt: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>',
  track: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19V5M4 19h16"/><path d="M8 15l3-4 3 2 4-6"/></svg>'
};
function openConditionArticle(name){
  const c = CONDITION_LIBRARY.find(x => x.name === name); if(!c) return;
  librarySelected = name;
  const card = document.getElementById('conditionArticleCard'), el = document.getElementById('conditionArticle'), br = document.getElementById('libBrowse');
  if(br) br.style.display = 'none'; card.classList.remove('hidden');
  const source = 'https://medlineplus.gov/search/?query=' + encodeURIComponent(c.name), q = escapeHtml(c.name);
  const sec = (ic, title, text) => '<div class="art-sec"><span class="art-ico">' + ART_ICONS[ic] + '</span><div><h3>' + title + '</h3><p>' + escapeHtml(text) + '</p></div></div>';
  el.innerHTML = '<button class="lib-back" onclick="closeConditionArticle()">‹ Library</button>' +
    '<div class="art-hero" style="--h:' + libHue(c.cat) + '"><span class="art-cat">' + escapeHtml(c.cat) + '</span><h2>' + q + '</h2><p>' + escapeHtml(c.summary) + '</p></div>' +
    '<div class="art-body">' + sec('sym', 'Common signs and symptoms', c.symptoms) + sec('eval', 'How it may be checked', c.evaluation) + sec('mgmt', 'Managing it', c.management) + sec('track', 'What you could track here', c.track) + '</div>' +
    '<div class="art-actions"><button class="primary" id="libAddBtn">Add ' + q + ' to my tracker</button><button class="ghost" onclick="addLibraryQuestions(&quot;' + q + '&quot;)">Add questions to my visit report</button><button class="ghost" onclick="askAboutCondition(&quot;' + q + '&quot;)">Ask the assistant about this</button></div>' +
    '<p class="library-note" style="margin:16px 2px 0;">Tracking can help you describe your experience, but it cannot diagnose a condition or prove that a trigger caused a symptom. Do not change prescribed treatment based only on this guide. <a href="' + source + '" target="_blank" rel="noopener noreferrer">More at MedlinePlus ↗</a></p>';
  document.getElementById('libAddBtn').onclick = function(){ addLibraryCondition(c.name); };
  window.scrollTo({top: 0, behavior: 'smooth'});
}
async function askAboutCondition(name){
  openHelp();
  if(typeof OFF !== 'undefined' && OFF.demo){ helpAdd('bot', 'AI answers are not available in the demo.'); return; }
  if(!(await ensureAiConsent())) return;
  askHelp('Tell me about ' + name + ': what it is, common triggers, and when to see a doctor.');
}
const LIB_SYMPTOM_WORDS = ['Pain','Fatigue','Headache','Nausea','Dizziness','Cough','Wheezing','Shortness of breath','Stiffness','Swelling','Itching','Rash','Fever','Anxiety','Bloating','Tremor'];
function libSymptoms(c){
  const t = String(c.symptoms || '').toLowerCase();
  const hit = LIB_SYMPTOM_WORDS.filter(w => t.includes(w.toLowerCase()));
  return hit.length ? hit.slice(0, 8) : ['Pain','Fatigue','Stiffness'];
}
function addLibraryCondition(name){
  const c = CONDITION_LIBRARY.find(x => x.name === name); if(!c) return;
  if(state.conditions.some(x => String(x.name).toLowerCase() === c.name.toLowerCase())){ showToast(c.name + ' is already in your tracker'); return; }
  const nc = { id: uid(), name: c.name.slice(0, 40), symptoms: libSymptoms(c) };
  state.conditions.push(nc);
  if(!state.activeCondition) state.activeCondition = nc.id;
  Object.keys(state.logs).forEach(ds => { if(!state.logs[ds].symptomsByCondition) state.logs[ds].symptomsByCondition = {}; state.logs[ds].symptomsByCondition[nc.id] = []; });
  scheduleAutosave(); try{ renderCondTabs(); renderSymptomChips(); renderHome(); }catch(e){}
  showToast(c.name + ' added to your tracker');
}
function closeConditionArticle(){ const card = document.getElementById('conditionArticleCard'), br = document.getElementById('libBrowse'); if(card) card.classList.add('hidden'); if(br) br.style.display = ''; librarySelected = null; window.scrollTo({top: 0}); }
function addLibraryQuestions(name){
  const additions='Questions about '+name+':\n• How does this condition affect me specifically?\n• Which symptoms or measurements should I track?\n• What changes should prompt me to contact my care team?\n• What are the benefits and risks of my treatment options?';
  state.reportQuestions=[state.reportQuestions,additions].filter(Boolean).join('\n\n').slice(0,1000); scheduleAutosave(); showToast('Questions added to your visit report'); switchView('report');
}



/* ---------- doctor visit notes (one-time link, no doctor account) ---------- */
let doctorPulling = false, doctorLastPull = 0;
function b64url(bytes){ let s = ''; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function sha256Hex(str){
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function doctorPageUrl(token){
  const u = new URL('doctor.html', location.href); u.search = ''; u.hash = 't=' + token; return u.toString();
}
async function createDoctorLink(){
  if(currentUserId === 'demo'){ showToast('Doctor links need a real account'); return; }
  if(!navigator.onLine){ showToast('Connect to the internet to make a link'); return; }
  const out = document.getElementById('doctorLinkOut');
  try{
    const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const label = (document.getElementById('drLabel').value || '').trim().slice(0, 60) || ('Visit ' + todayStr());
    const meds = (state.meds || []).slice(0, 40).map(m => ({ id: m.id, name: String(m.name || '').slice(0, 60), dose: String(m.dose || '').slice(0, 60) }));
    const { error } = await supabaseClient.from('doctor_links').insert({ token_hash: await sha256Hex(token), label, meds });
    if(error) throw error;
    const url = doctorPageUrl(token);
    out.innerHTML = '<div class="neutral" style="margin-top:12px;"><b>Your link is ready</b> (works once, expires in 7 days)<input class="dr-link" id="drLinkText" readonly value="' + escapeHtml(url) + '" onclick="this.select()"><div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;"><button class="primary" onclick="copyDoctorLink()">Copy link</button>' + (navigator.share ? '<button class="ghost" onclick="shareDoctorLink()">Share…</button>' : '') + '<button class="ghost" onclick="revokeDoctorLinks()">Cancel unused links</button></div></div>';
  }catch(e){
    console.error(e);
    out.innerHTML = '<div class="neutral" style="margin-top:12px;">Could not make a link. ' + (e && e.code === '42P01' ? 'The doctor-link setup has not been added to the database yet.' : 'Check your connection and try again.') + '</div>';
  }
}
async function copyDoctorLink(){
  const i = document.getElementById('drLinkText'); if(!i) return;
  try{ await navigator.clipboard.writeText(i.value); showToast('Link copied ✓'); }catch(e){ i.select(); document.execCommand && document.execCommand('copy'); showToast('Link copied ✓'); }
}
function shareDoctorLink(){
  const i = document.getElementById('drLinkText'); if(!i) return;
  navigator.share({ title: 'Visit notes', text: 'Please add your visit notes for me here:', url: i.value }).catch(()=>{});
}
async function revokeDoctorLinks(){
  try{
    const { error } = await supabaseClient.from('doctor_links').delete().is('used_at', null);
    if(error) throw error;
    document.getElementById('doctorLinkOut').innerHTML = ''; showToast('Unused links cancelled');
  }catch(e){ showToast('Could not cancel links'); }
}
const DOCTOR_LINKS_ENABLED = false; // one-time doctor links are replaced by record import
async function pullDoctorNotes(force){
  if(!DOCTOR_LINKS_ENABLED) return;
  if(doctorPulling || !currentUserId || currentUserId === 'demo' || !navigator.onLine) return;
  if(!force && Date.now() - doctorLastPull < 20000) return;
  doctorPulling = true; doctorLastPull = Date.now();
  try{
    ensureExtras(); if(!Array.isArray(state.visitNotes)) state.visitNotes = [];
    const { data, error } = await supabaseClient.from('doctor_notes').select('id,doctor_name,note,changes,created_at').is('applied_at', null).is('undone_at', null).order('created_at', { ascending: true }).limit(20);
    if(error || !data || !data.length) return;
    let added = 0;
    for(const row of data){
      // claim the note first so a second device can't apply it twice
      const claim = await supabaseClient.from('doctor_notes').update({ applied_at: new Date().toISOString() }).eq('id', row.id).is('applied_at', null).select('id');
      if(claim.error || !claim.data || !claim.data.length) continue;
      const changes = [];
      (Array.isArray(row.changes) ? row.changes : []).slice(0, 20).forEach(c => {
        const med = (state.meds || []).find(m => m.id === String(c.medId || ''));
        const to = String(c.newDose || '').slice(0, 60);
        if(!med || !to){ changes.push({ medId: String(c.medId || '').slice(0, 40), medName: med ? med.name : 'A medication no longer on your list', from: '', to, reason: String(c.reason || '').slice(0, 200), applied: false, undone: false }); return; }
        changes.push({ medId: med.id, medName: String(med.name).slice(0, 60), from: String(med.dose || '').slice(0, 60), to, reason: String(c.reason || '').slice(0, 200), applied: false, undone: false, pending: true });
      });
      state.visitNotes.push({ id: 'dn_' + String(row.id).slice(0, 36), date: String(row.created_at || '').slice(0, 10) || todayStr(), doctor: String(row.doctor_name || 'Your doctor').slice(0, 80), note: String(row.note || '').slice(0, 2000), seen: false, undone: false, changes });
      added++;
    }
    if(added){
      scheduleAutosave(); renderDoctorUi(); try{ renderMedGroups(); renderHome(); }catch(e){}
      showToast('New note from your doctor');
    }
  }catch(e){ console.error('doctor pull', e); }
  finally{ doctorPulling = false; }
}
function visitNotesSorted(){ ensureExtras(); return (state.visitNotes || []).slice().sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id)); }
function renderDoctorUi(){
  try{ renderMyChartBox(); }catch(e){}
  const list = document.getElementById('visitNotesList');
  const notes = visitNotesSorted();
  const fresh = notes.filter(n => !n.seen && !n.undone);
  const bannerHtml = fresh.length ? '<div class="dr-banner" role="status"><b>🩺 ' + (fresh.length === 1 ? 'New note from your doctor' : fresh.length + ' new notes from your doctor') + '</b>' + fresh.map(n => escapeHtml(n.doctor) + (n.changes.some(c => c.applied) ? ' changed ' + n.changes.filter(c => c.applied).map(c => escapeHtml(c.medName) + ' to ' + escapeHtml(c.to)).join(', ') : ' sent a note') + '.').join('<br>') + '<br><small>Check this matches what you were told.</small><br><button class="primary" onclick="seeDoctorNotes()">Review</button></div>' : '';
  ['doctorBannerHome', 'doctorBannerAppt'].forEach(id => { const e = document.getElementById(id); if(e) e.innerHTML = bannerHtml; });
  if(!list) return;
  list.innerHTML = notes.length ? '<h3 style="font-size:15px;margin:16px 0 4px;">Visit notes</h3>' + notes.map(n => {
    const chg = n.changes.map(c => '<div class="vn-chg"><b>' + escapeHtml(c.medName) + '</b>: ' + (c.from ? '<s>' + escapeHtml(c.from) + '</s> → ' : '') + escapeHtml(c.to) + (c.undone ? ' <em>(undone)</em>' : (c.suggest ? ' <em>(not on your list)</em> <button class="ghost" onclick="addSuggestedMed(\'' + escapeHtml(n.id) + '\',' + n.changes.indexOf(c) + ')">Add to my list</button>' : (c.pending ? ' <span class="vn-ask"><button class="primary" onclick="acceptDoseChange(\'' + escapeHtml(n.id) + '\',' + n.changes.indexOf(c) + ')">Update my list</button> <button class="ghost" onclick="keepMyDose(\'' + escapeHtml(n.id) + '\',' + n.changes.indexOf(c) + ')">Keep my dose</button></span>' : (c.applied ? '' : ' <em>(not applied)</em>')))) + (c.reason ? '<br><small>' + escapeHtml(c.reason) + '</small>' : '') + '</div>').join('');
    const canUndo = n.changes.some(c => c.applied && !c.undone);
    const shut = vnShut(n.id);
    const peek = (n.note || '').replace(/\s+/g, ' ').trim().slice(0, 70);
    return '<div class="vn' + (!n.seen && !n.undone ? ' vn-new' : '') + (shut ? ' vn-shut' : '') + '"><button type="button" class="vn-head" aria-expanded="' + (shut ? 'false' : 'true') + '" onclick="toggleVisitNote(\'' + escapeHtml(n.id) + '\')"><span class="vn-chev" aria-hidden="true">' + (shut ? '▸' : '▾') + '</span><small>' + escapeHtml(n.date) + ' · ' + escapeHtml(n.doctor) + (/^rec_/.test(n.id) ? ' (from your imported record)' : (/^mc_/.test(n.id) ? ' (from MyChart)' : ' (sent by link, not verified)')) + '</small></button>' + (shut ? (peek ? '<div class="vn-peek">' + escapeHtml(peek) + (n.note.length > 70 ? '…' : '') + '</div>' : '') : '<div class="vn-body">' + (n.note ? '<div class="vn-text">' + escapeHtml(n.note) + '</div>' : '') + chg + '<div style="margin-top:8px;display:flex;gap:8px;">' + (canUndo ? '<button class="ghost" onclick="undoVisitNote(\'' + escapeHtml(n.id) + '\')">Undo dose changes</button>' : '') + '<button class="ghost" onclick="delVisitNote(\'' + escapeHtml(n.id) + '\')">Delete note</button></div></div>') + '</div>';
  }).join('') : '';
}
function vnShutSet(){ try{ return new Set(JSON.parse(localStorage.getItem('vnShut') || '[]')); }catch(e){ return new Set(); } }
function vnShut(id){ return vnShutSet().has(id); }
function toggleVisitNote(id){
  const set = vnShutSet(); if(set.has(id)) set.delete(id); else set.add(id);
  try{ localStorage.setItem('vnShut', JSON.stringify(Array.from(set).slice(-300))); }catch(e){}
  renderDoctorUi();
}
function seeDoctorNotes(){
  ensureExtras(); (state.visitNotes || []).forEach(n => { n.seen = true; });
  scheduleAutosave(); switchView('appointments'); renderDoctorUi();
  const c = document.getElementById('doctorCard'); if(c) c.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function undoVisitNote(id){
  ensureExtras(); const n = state.visitNotes.find(x => x.id === id); if(!n) return;
  let skipped = 0, undone = 0;
  n.changes.forEach(c => {
    if(!c.applied || c.undone) return;
    const med = state.meds.find(m => m.id === c.medId);
    if(med && (med.dose || '') === c.to){ med.dose = c.from; c.undone = true; undone++; const dk = doseKey(c.to); if(dk){ if(!Array.isArray(state.dismissedChanges)) state.dismissedChanges = []; state.dismissedChanges.push(c.medId + '|' + dk); state.dismissedChanges = state.dismissedChanges.slice(-200); } }
    else skipped++;
  });
  n.seen = true; n.undone = n.changes.every(c => !c.applied || c.undone);
  if(/^dn_/.test(id)) supabaseClient.from('doctor_notes').update({ undone_at: new Date().toISOString() }).eq('id', id.replace(/^dn_/, '')).then(()=>{}, ()=>{});
  scheduleAutosave(); renderDoctorUi(); try{ renderMedGroups(); renderHome(); }catch(e){}
  showToast(undone ? 'Dose restored ✓' + (skipped ? ' (' + skipped + ' skipped: you had edited it)' : '') : 'Nothing to undo: dose was edited since');
}
async function delVisitNote(id){
  if(!(await confirmDialog('Delete this visit note? Dose changes already made stay as they are.', true))) return;
  ensureExtras(); state.visitNotes = state.visitNotes.filter(x => x.id !== id); scheduleAutosave(); renderDoctorUi();
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') pullDoctorNotes(); });


/* ---------- import a patient-portal record (C-CDA XML, e.g. MyChart "Download my record") ---------- */
function xmlTxt(n){ return n ? (n.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
function xmlAttr(n, a){ return n && n.getAttribute ? (n.getAttribute(a) || '') : ''; }
function ccdaDate(v){ const m = /^(\d{4})(\d{2})(\d{2})/.exec(v || ''); return m ? m[1] + '-' + m[2] + '-' + m[3] : ''; }
function medNorm(s){ return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\b(tablets?|capsules?|oral|er|xr|hcl|mg|mcg|ml|solution|suspension)\b/g, ' ').replace(/\s+/g, ' ').trim(); }
function medMatches(a, b){
  const x = medNorm(a), y = medNorm(b); if(x.length < 3 || y.length < 3) return false;
  if(x === y || x.includes(y) || y.includes(x)) return true;
  const fx = x.split(' ')[0], fy = y.split(' ')[0]; return fx.length >= 4 && fx === fy;
}
function doseKey(d){ return (String(d || '').match(/\d+(\.\d+)?\s*(mg|mcg|g|ml|units?|iu|%)?/ig) || []).map(x => x.replace(/\s+/g, '').toLowerCase()).join('|'); }
function parseCcda(text){
  let doc; try{ doc = new DOMParser().parseFromString(text, 'application/xml'); }catch(e){ return null; }
  if(!doc || doc.querySelector('parsererror')) return null;
  const root = doc.querySelector('ClinicalDocument'); if(!root) return null;
  const date = ccdaDate(xmlAttr(root.querySelector(':scope > effectiveTime'), 'value'));
  const doctor = (xmlTxt(root.querySelector(':scope > author assignedAuthor assignedPerson name')) || xmlTxt(root.querySelector(':scope > custodian representedCustodianOrganization name')) || xmlTxt(root.querySelector(':scope > author representedOrganization name')) || 'Imported record').slice(0, 80);
  const meds = [];
  doc.querySelectorAll('substanceAdministration').forEach(sa => {
    const mat = sa.querySelector('manufacturedMaterial');
    const name = xmlTxt(mat && mat.querySelector(':scope > name')) || xmlAttr(mat && mat.querySelector(':scope > code'), 'displayName') || xmlTxt(mat && mat.querySelector('originalText'));
    if(!name) return;
    const status = xmlAttr(sa.querySelector(':scope > statusCode'), 'code');
    if(/completed|aborted|cancelled|nullified/i.test(status)) return;
    const dq = sa.querySelector(':scope > doseQuantity');
    const instr = xmlTxt(sa.querySelector(':scope > text'));
    const dose = (instr && instr.length <= 120 ? instr : (xmlAttr(dq, 'value') ? xmlAttr(dq, 'value') + ' ' + xmlAttr(dq, 'unit') : '')).trim().slice(0, 60);
    if(!meds.some(m => medMatches(m.name, name))) meds.push({ name: name.slice(0, 60), dose });
  });
  const parts = [];
  doc.querySelectorAll('section').forEach(sec => {
    const title = xmlTxt(sec.querySelector(':scope > title'));
    if(!/(note|progress|assessment|plan|instruction|visit|reason|discharge|hospital course)/i.test(title) || /medic/i.test(title)) return;
    const body = xmlTxt(sec.querySelector(':scope > text')); if(body) parts.push(title + ': ' + body.slice(0, 1200));
  });
  return { date, doctor, meds: meds.slice(0, 60), note: parts.join('\n\n').slice(0, 2000) };
}
async function importRecordFile(input){
  const f = input.files && input.files[0]; input.value = '';
  if(!f) return;
  if(f.size > 10 * 1024 * 1024){ showToast('That file is too large (10 MB max)'); return; }
  let text; try{ text = await f.text(); }catch(e){ showToast('Could not read that file'); return; }
  const parsed = parseCcda(text);
  if(!parsed){ showToast('That does not look like a health record XML file'); return; }
  await applyRecordImport(parsed, await sha256Hex(text));
}

function applyMedList(meds){
  ensureExtras(); if(!Array.isArray(state.dismissedChanges)) state.dismissedChanges = [];
  const changes = [];
  (meds || []).forEach(rm => {
    const m = (state.meds || []).find(x => medMatches(x.name, rm.name));
    if(m){
      const cur = doseKey(m.dose), nxt = doseKey(rm.dose);
      if(rm.dose && ((!cur) || (nxt && cur !== nxt))){
        if(nxt && state.dismissedChanges.includes(m.id + '|' + nxt)) return;   // you undid this one before: don't redo it
        if(changes.some(c => c.medId === m.id)) return;
        if((state.visitNotes || []).some(v => (v.changes || []).some(c => c.pending && c.medId === m.id && doseKey(c.to) === nxt))) return;   // already waiting for your OK
        changes.push({ medId: m.id, medName: String(m.name).slice(0, 60), from: String(m.dose || '').slice(0, 60), to: rm.dose.slice(0, 60), reason: '', applied: false, undone: false, suggest: false, pending: true });
      }
    } else if(changes.filter(c => c.suggest).length < 15){
      const k = 'add|' + medNorm(rm.name); if(state.dismissedChanges.includes(k)) return;
      state.dismissedChanges.push(k); state.dismissedChanges = state.dismissedChanges.slice(-200);   // suggest each new medicine only once
      changes.push({ medId: '', medName: rm.name.slice(0, 60), from: '', to: (rm.dose || '').slice(0, 60), reason: '', applied: false, undone: false, suggest: true });
    }
  });
  return changes;
}
async function applyRecordImport(p, hash){
  ensureExtras(); if(!Array.isArray(state.importedDocs)) state.importedDocs = [];
  if(state.importedDocs.includes(hash)){ showToast('You already imported this file'); return; }
  const changes = applyMedList(p.meds);
  if(!changes.length && !p.note){ showToast('Nothing new found in this file'); state.importedDocs.push(hash); scheduleAutosave(); return; }
  state.importedDocs.push(hash); state.importedDocs = state.importedDocs.slice(-500);
  state.visitNotes.push({ id: 'rec_' + hash.slice(0, 12) + '_' + Date.now().toString(36), date: p.date || todayStr(), doctor: p.doctor, note: p.note, seen: false, undone: false, changes: changes.slice(0, 20) });
  scheduleAutosave(); renderDoctorUi(); try{ renderMedGroups(); renderHome(); }catch(e){}
  const n = changes.filter(c => c.pending).length;
  showToast(n ? 'Imported ✓ ' + n + ' dose change' + (n === 1 ? '' : 's') + ' to review in Care' : 'Imported ✓');
}
function addSuggestedMed(noteId, idx){
  ensureExtras(); const n = state.visitNotes.find(x => x.id === noteId); const c = n && n.changes[idx]; if(!c || !c.suggest) return;
  const id = uid(); state.meds.push({ id, name: c.medName, time: 'Morning', dose: c.to || '', refill: '' });
  c.suggest = false; c.applied = true; c.medId = id; c.from = '';
  scheduleAutosave(); renderDoctorUi(); try{ renderMedGroups(); renderHome(); }catch(e){}
  showToast(c.medName + ' added');
}


/* ---------- MyChart (Epic) connections: one or more health systems ---------- */
const MC_KEY = 'mychart-info';
function mcInfo(){
  try{
    const i = JSON.parse(lsGet(MC_KEY, 'null'));
    if(i && i.connected && !Array.isArray(i.connections)) i.connections = [{ base: '', name: 'MyChart', lastSync: i.lastSync || 0 }];
    return i;
  }catch(e){ return null; }
}
function mcSave(conns){
  conns = (conns || []).filter(c => c && c.name);
  storageSet(MC_KEY, conns.length ? JSON.stringify({ connected: true, connections: conns, lastSync: Math.max(0, ...conns.map(c => +new Date(c.lastSync || 0))) }) : 'null');
}
async function mychartCall(action, extra){
  const { data, error } = await supabaseClient.functions.invoke('mychart-connect', { body: Object.assign({ action }, extra || {}) });
  if(error) throw error; return data || {};
}
async function mcRefreshStatus(){
  if(OFF.demo || !navigator.onLine) return;
  try{ const d = await mychartCall('status'); if(Array.isArray(d.connections)){ mcSave(d.connections); renderMyChartBox(); } }catch(e){ console.error(e); }
}
function mcWhen(t){ return t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'not yet'; }
function renderMyChartBox(){
  const el = document.getElementById('mychartBox'); if(!el) return;
  const i = mcInfo(); const conns = (i && i.connections) || [];
  if(!conns.length){
    el.innerHTML = '<div class="mc-inline"><label class="mc-label" for="mcInlineSearch">' + (conns.length ? 'Add another hospital or clinic' : 'Find your hospital or clinic') + '</label>'
    + '<div class="mc-searchwrap"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>'
    + '<input id="mcInlineSearch" type="search" placeholder="Search by hospital, clinic or city" autocomplete="off" oninput="mcInlineSearch(this)" onfocus="mcInlineSearch(this)"></div>'
    + '<div id="mcInlineResults" class="mc-results mc-inline-results" aria-live="polite"></div></div>'
      + '<p class="learn-note">Pick your hospital or clinic, then sign in on its own patient portal. This app never sees your portal password and only reads your records.</p>';
    return;
  }
  el.innerHTML = '<div class="mc-list">' + conns.map((c, n) =>
      '<div class="mc-row"><div class="mc-main"><b>' + escapeHtml(c.name) + '</b><span>Synced ' + escapeHtml(mcWhen(c.lastSync)) + '</span></div>'
      + '<button class="mc-x" onclick="disconnectMyChart(' + n + ')" aria-label="Disconnect ' + escapeHtml(c.name) + '">Disconnect</button></div>').join('') + '</div>'
    + '<button class="ghost" style="width:100%;margin-bottom:12px;" onclick="syncMyChart(true)">Sync now</button>'
    + '<div class="mc-inline"><label class="mc-label" for="mcInlineSearch">' + (conns.length ? 'Add another hospital or clinic' : 'Find your hospital or clinic') + '</label>'
    + '<div class="mc-searchwrap"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>'
    + '<input id="mcInlineSearch" type="search" placeholder="Search by hospital, clinic or city" autocomplete="off" oninput="mcInlineSearch(this)" onfocus="mcInlineSearch(this)"></div>'
    + '<div id="mcInlineResults" class="mc-results mc-inline-results" aria-live="polite"></div></div>'
    + '<p class="learn-note">New visit notes and medication changes from each connected health system show up here.</p>';
}

/* Health-system picker (Epic's public list of MyChart organizations) */
/* Hospital & clinic search: the backend searches every connected record company (Epic, Oracle Health, athenahealth, ...) */
function mcResultsHtml(results, q){
  const have = new Set(((mcInfo() || {}).connections || []).map(c => String(c.base).toLowerCase()));
  if(!q.trim()) return '';
  if(!results.length) return '<p class="learn-note">No matches. Try a shorter name or your city, like “Duke”, “Atrium” or “Charlotte”. If yours isn’t listed, import a record file.</p>';
  return results.map(p => {
    const on = have.has(String(p.base).toLowerCase());
    const sub = [p.place, p.label].filter(Boolean).join(' · ');
    return '<button class="mc-hit" ' + (on ? 'disabled' : '') + ' data-base="' + escapeHtml(p.base) + '" data-vendor="' + escapeHtml(p.vendor || '') + '" data-name="' + escapeHtml(p.name) + '">'
      + '<span><b class="mc-hit-name">' + escapeHtml(p.name) + '</b>' + (sub ? '<small class="mc-hit-sub">' + escapeHtml(sub) + '</small>' : '') + '</span>'
      + (on ? '<em>Connected</em>' : '<i aria-hidden="true">›</i>') + '</button>';
  }).join('');
}
const mcSearchCache = new Map();
let mcSearchSeq = 0, mcSearchTimer = null;
async function mcSearch(q){
  const key = q.trim().toLowerCase();
  if(mcSearchCache.has(key)) return mcSearchCache.get(key);
  const d = await mychartCall('search', { q: key });
  if(d.ready === false) throw new Error('not_configured');
  const list = Array.isArray(d.results) ? d.results.filter(p => p && p.name && p.base) : [];
  mcSearchCache.set(key, list); if(mcSearchCache.size > 60) mcSearchCache.delete(mcSearchCache.keys().next().value);
  return list;
}
function mcWireResults(box){
  if(box.dataset.wired) return; box.dataset.wired = '1';
  box.addEventListener('click', e => { const b = e.target.closest('.mc-hit'); if(b && !b.disabled) connectMyChart(b.dataset.base, b.dataset.vendor, b.dataset.name); });
}
function mcRunSearch(input, box){
  mcWireResults(box);
  const q = input.value;
  if(OFF.demo || currentUserId === 'demo'){ box.innerHTML = q.trim() ? '<p class="learn-note">Hospital search works with a real account.</p>' : ''; return; }
  if(!q.trim()){ box.innerHTML = ''; return; }
  if(!navigator.onLine){ box.innerHTML = '<p class="learn-note">Connect to the internet to search.</p>'; return; }
  const seq = ++mcSearchSeq;
  clearTimeout(mcSearchTimer);
  if(!mcSearchCache.has(q.trim().toLowerCase()) && !box.querySelector('.mc-hit')) box.innerHTML = '<p class="learn-note">Searching…</p>';
  mcSearchTimer = setTimeout(async () => {
    try{
      const list = await mcSearch(q);
      if(seq === mcSearchSeq && input.value.trim()) box.innerHTML = mcResultsHtml(list, input.value);
    }catch(e){
      console.error(e);
      if(seq === mcSearchSeq) box.innerHTML = '<p class="learn-note">' + (e.message === 'not_configured' ? 'The hospital connection is not set up yet.' : 'Could not search right now. Please try again.') + '</p>';
    }
  }, 250);
}
function mcInlineSearch(input){ const box = document.getElementById('mcInlineResults'); if(box) mcRunSearch(input, box); }
function mcCloseProviderPicker(){ const o = document.getElementById('mcPicker'); if(o) o.remove(); }
function openProviderPicker(){
  if(OFF.demo || currentUserId === 'demo'){ showToast('Health record connections need a real account'); return; }
  if(!navigator.onLine){ showToast('Connect to the internet first'); return; }
  mcCloseProviderPicker();
  const o = document.createElement('div'); o.className = 'overlay'; o.id = 'mcPicker';
  o.innerHTML = '<div class="sheet mc-sheet" role="dialog" aria-modal="true" aria-labelledby="mcPickTitle">'
    + '<h2 id="mcPickTitle">Find your hospital or clinic</h2>'
    + '<p class="sub">Search by name or city. Works with Epic MyChart and other patient portals.</p>'
    + '<input id="mcSearch" type="search" placeholder="e.g. Duke, Atrium, Charlotte" autocomplete="off" aria-label="Search hospitals and clinics">'
    + '<div id="mcResults" class="mc-results" aria-live="polite"></div>'
    + '<p class="learn-note">Don’t see yours? It may not offer patient connections yet. You can still import a record file.</p>'
    + '<button class="ghost" style="width:100%;margin-top:6px;" onclick="mcCloseProviderPicker()">Cancel</button></div>';
  o.addEventListener('click', e => { if(e.target === o) mcCloseProviderPicker(); });
  document.body.appendChild(o);
  const input = o.querySelector('#mcSearch'), box = o.querySelector('#mcResults');
  input.addEventListener('input', () => mcRunSearch(input, box));
  setTimeout(() => input.focus(), 50);
}
async function connectMyChart(base, vendor, name){
  if(OFF.demo || currentUserId === 'demo'){ showToast('Health record connections need a real account'); return; }
  if(!navigator.onLine){ showToast('Connect to the internet first'); return; }
  if(!base){ openProviderPicker(); return; }
  try{
    const d = await mychartCall('start', { base, vendor: vendor || '', name: name || '' });
    if(d.error === 'not_configured'){ alert('This connection is not set up yet. Please try again later.'); return; }
    if(!d.url) throw new Error('no url');
    location.href = d.url;
  }catch(e){ console.error(e); alert('Could not start the connection. Please try again later.'); }
}
let mcSyncing = false;
async function syncMyChart(manual){
  if(mcSyncing || OFF.demo || !navigator.onLine || !onMainProfile()) return; mcSyncing = true;
  try{
    const d = await mychartCall('sync');
    const results = Array.isArray(d.results) ? d.results : [];
    const lost = results.filter(r => r.error === 'reconnect').map(r => r.name).filter(Boolean);
    if(d.error === 'reconnect'){ mcSave([]); renderMyChartBox(); if(manual) alert('Your MyChart connection expired. Tap Connect MyChart to sign in again.'); return; }
    if(d.error === 'busy'){ if(manual) showToast('MyChart is busy. Try again in a minute.'); return; }
    if(d.error){ if(manual) alert('Could not sync MyChart right now.'); return; }
    const n = await applyMyChartData(d);
    const now = Date.now(); const okBases = new Set(results.filter(r => r.ok).map(r => r.base));
    const conns = ((mcInfo() || {}).connections || []).filter(c => !lost.includes(c.name)).map(c => okBases.has(c.base) || !c.base ? Object.assign({}, c, { lastSync: now }) : c);
    mcSave(conns); renderMyChartBox(); mcRefreshStatus();
    if(lost.length && manual) alert('Your connection to ' + lost.join(', ') + ' expired. Add it again to keep getting notes.');
    if(manual) showToast(n ? 'MyChart synced ✓ ' + n + ' new' : 'MyChart is up to date');
  }catch(e){ console.error(e); if(manual) alert('Could not sync MyChart right now.'); }
  finally{ mcSyncing = false; }
}
async function applyMyChartData(d){
  ensureExtras(); if(!Array.isArray(state.importedDocs)) state.importedDocs = [];
  let added = 0;
  for(const note of (Array.isArray(d.notes) ? d.notes : []).slice(0, 40)){
    const text = String((note && note.text) || '').trim(); if(!text || !note.id) continue;
    const key = await sha256Hex('epic:' + String(note.id)); if(state.importedDocs.includes(key)) continue;
    state.importedDocs.push(key);
    const title = String(note.title || '').slice(0, 100);
    const src = String(note.source || '').slice(0, 60), author = String(note.author || '').slice(0, 80);
    const who = author && src ? author + ' · ' + src : (author || src || 'MyChart');
    state.visitNotes.push({ id: 'mc_' + key.slice(0, 12), date: /^\d{4}-\d{2}-\d{2}$/.test(note.date || '') ? note.date : todayStr(), doctor: who.slice(0, 120), note: ((title ? title + '\n' : '') + text).slice(0, 2000), seen: false, undone: false, changes: [] });
    added++;
  }
  state.importedDocs = state.importedDocs.slice(-500);
  if(mergeRecords(d)){ try{ renderRecordsCard(); }catch(e){} scheduleAutosave(); }
  const changes = applyMedList(Array.isArray(d.meds) ? d.meds : []);
  if(changes.length){ state.visitNotes.push({ id: 'mc_med_' + Date.now().toString(36), date: todayStr(), doctor: 'MyChart', note: 'Medication list from your health record', seen: false, undone: false, changes: changes.slice(0, 20) }); added++; }
  if(added){ scheduleAutosave(); renderDoctorUi(); try{ renderMedGroups(); renderHome(); }catch(e){} }
  return added;
}
/* ---------- labs, diagnoses, allergies from connected health records ---------- */
const recStr = (v, n) => String(v == null ? '' : v).slice(0, n);
const recDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
function cleanLab(l){ if(!l || !l.name || !recDate(l.date)) return null;
  const num = typeof l.num === 'number' && isFinite(l.num) ? l.num : null;
  return { name: recStr(l.name, 80), date: recDate(l.date), value: recStr(l.value, 60), num, unit: recStr(l.unit, 20), range: recStr(l.range, 40),
    flag: ['high','low','abnormal'].includes(l.flag) ? l.flag : '', source: recStr(l.source, 60) }; }
function cleanCond(c){ return c && c.name ? { name: recStr(c.name, 80), status: ['active','resolved','inactive','remission'].includes(c.status) ? c.status : 'active', since: recDate(c.since), source: recStr(c.source, 60) } : null; }
function cleanAllergy(a){ return a && a.name ? { name: recStr(a.name, 80), reaction: recStr(a.reaction, 60), severity: recStr(a.severity, 12), source: recStr(a.source, 60) } : null; }
function sanitizeRecords(r){
  if(!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const arr = (xs, clean, max) => (Array.isArray(xs) ? xs : []).map(clean).filter(Boolean).slice(0, max);
  return { labs: arr(r.labs, cleanLab, 400), conditions: arr(r.conditions, cleanCond, 80), allergies: arr(r.allergies, cleanAllergy, 50), updated: Number(r.updated) || 0 };
}
// Replace what each hospital that synced successfully sent; keep what other hospitals sent last time.
function mergeRecords(d){
  if(!Array.isArray(d.labs) && !Array.isArray(d.conditions) && !Array.isArray(d.allergies)) return false;
  const okNames = new Set((Array.isArray(d.results) ? d.results : []).filter(r => r && r.ok).map(r => r.name || 'Health record'));
  const prev = state.records || {}; const keep = xs => (Array.isArray(xs) ? xs : []).filter(x => !okNames.has(x.source));
  const merge = (old, nu, clean, max) => keep(old).concat((Array.isArray(nu) ? nu : []).map(clean).filter(Boolean)).slice(0, max);
  state.records = { labs: merge(prev.labs, d.labs, cleanLab, 400), conditions: merge(prev.conditions, d.conditions, cleanCond, 80),
    allergies: merge(prev.allergies, d.allergies, cleanAllergy, 50), updated: Date.now() };
  return true;
}
function labGroups(){
  const g = new Map();
  ((state.records || {}).labs || []).forEach(l => { const k = l.name.toLowerCase(); if(!g.has(k)) g.set(k, []); g.get(k).push(l); });
  return [...g.values()].map(xs => xs.sort((a, b) => a.date.localeCompare(b.date))).sort((a, b) => b[b.length - 1].date.localeCompare(a[a.length - 1].date));
}
function fmtRecDate(s){ try{ return new Date(s + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }catch(e){ return s; } }
function labRowHtml(xs){
  const last = xs[xs.length - 1]; const nums = xs.map(x => x.num).filter(v => v !== null);
  const flag = last.flag ? '<span class="rec-flag rec-' + last.flag + '">' + (last.flag === 'high' ? 'High' : last.flag === 'low' ? 'Low' : 'Abnormal') + '</span>' : '';
  const prevNum = nums.length > 1 ? nums[nums.length - 2] : null;
  const change = (last.num !== null && prevNum !== null) ? ' · was ' + prevNum + (last.unit ? ' ' + escapeHtml(last.unit) : '') : '';
  return '<div class="mrow rec-lab"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;"><div><b>' + escapeHtml(last.name) + '</b> ' + flag
    + '<div class="rec-val">' + escapeHtml(last.value) + (last.unit ? ' <small>' + escapeHtml(last.unit) + '</small>' : '') + '</div></div>' + (nums.length > 1 ? sparkline(nums) : '') + '</div>'
    + '<small>' + fmtRecDate(last.date) + change + (last.range ? ' · normal ' + escapeHtml(last.range) : '') + (xs.length > 1 ? ' · ' + xs.length + ' results' : '') + '</small></div>';
}
function renderRecordsCard(){
  const card = document.getElementById('recordsCard'), box = document.getElementById('recordsBox'); if(!card || !box) return;
  const r = state.records || {}; const labs = labGroups(), conds = (r.conditions || []), alls = (r.allergies || []);
  if(!labs.length && !conds.length && !alls.length){ card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const srcs = [...new Set([].concat(r.labs || [], conds, alls).map(x => x.source).filter(Boolean))];
  document.getElementById('recordsSub').textContent = 'Copied from ' + (srcs.join(', ') || 'your health record') + (r.updated ? ', updated ' + new Date(r.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '') + '. Read-only — ask your care team about anything that looks wrong.';
  let h = '';
  if(alls.length) h += '<h3 class="rec-h">Allergies</h3><div class="rec-chips">' + alls.map(a => '<span class="rec-chip rec-allergy">' + escapeHtml(a.name) + (a.reaction ? ' <small>· ' + escapeHtml(a.reaction) + '</small>' : '') + '</span>').join('') + '</div>';
  const active = conds.filter(c => c.status === 'active'), past = conds.filter(c => c.status !== 'active');
  if(conds.length) h += '<h3 class="rec-h">Health conditions on file</h3><ul class="rec-list">' + active.map(c => '<li>' + escapeHtml(c.name) + (c.since ? ' <small>since ' + c.since.slice(0, 4) + '</small>' : '') + '</li>').join('')
    + (past.length ? '<li class="rec-past"><small>Past: ' + past.map(c => escapeHtml(c.name)).join(', ') + '</small></li>' : '') + '</ul>';
  if(labs.length){
    const flagged = labs.filter(xs => xs[xs.length - 1].flag).length;
    h += '<h3 class="rec-h">Lab results' + (flagged ? ' <small>· ' + flagged + ' outside normal range</small>' : '') + '</h3>' + labs.slice(0, 8).map(labRowHtml).join('');
    if(labs.length > 8) h += '<details><summary class="rec-more">Show all ' + labs.length + ' lab tests</summary>' + labs.slice(8).map(labRowHtml).join('') + '</details>';
  }
  box.innerHTML = h;
}

async function disconnectMyChart(n){
  const conns = ((mcInfo() || {}).connections || []);
  const c = conns[n];
  const label = c && c.name ? c.name : 'MyChart';
  if(!(await confirmDialog('Disconnect ' + label + '? Notes already imported stay in your timeline.', true))) return;
  try{ await mychartCall('disconnect', c && c.base ? { base: c.base } : {}); }catch(e){ console.error(e); }
  mcSave(c && c.base ? conns.filter((_, k) => k !== n) : []); renderMyChartBox(); showToast(label + ' disconnected');
}
async function handleMyChartReturn(){
  if(OFF.demo) return;
  const q = window.__mcReturn;
  if(q){
    window.__mcReturn = null;
    if(q === 'connected'){ switchView('appointments'); await mcRefreshStatus(); await syncMyChart(true); }
    else alert(q === 'denied' ? 'MyChart access was not approved.' : 'The MyChart connection did not finish. Please try again.');
    return;
  }
  const i = mcInfo();
  if(i && i.connected){
    if(i.connections.some(c => !c.base)) mcRefreshStatus();
    if(navigator.onLine && Date.now() - (i.lastSync || 0) > 6 * 3600 * 1000) syncMyChart(false);
  }
}

/* ---------- appointments, Medical ID, summary, other devices ---------- */
function fmtApptDate(a){
  const d = new Date(a.date + 'T00:00:00');
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + (a.time ? ' · ' + a.time : '');
}
function upcomingAppts(){
  ensureExtras(); const t = todayStr();
  return state.appointments.filter(a => a.date >= t).sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time));
}
function renderAppts(){
  const el = document.getElementById('apptList'); if(!el) return;
  const list = upcomingAppts();
  el.innerHTML = list.length ? list.map(a => '<div class="appt"><div><b>' + escapeHtml(a.title) + '</b><small>' + escapeHtml(fmtApptDate(a)) + (a.place ? ' · ' + escapeHtml(a.place) : '') + '</small></div><div class="acts"><button onclick="downloadIcs(\'' + a.id + '\')">Calendar</button><button onclick="prepForAppt(\'' + a.id + '\')">Prep</button><button aria-label="Delete appointment" onclick="delAppointment(\'' + a.id + '\')">✕</button></div></div>').join('')
    : '<div class="empty" style="padding:0;text-align:left;">No upcoming appointments.</div>';
  renderDoctorUi();
}
function addAppointment(){
  ensureExtras();
  const title = (document.getElementById('apTitle').value || '').trim();
  const date = document.getElementById('apDate').value;
  if(!title){ showToast('Add what the appointment is for'); return; }
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date || '')){ showToast('Choose a date'); return; }
  state.appointments.push({ id: uid(), date, time: document.getElementById('apTime').value || '', title: title.slice(0, 80), place: (document.getElementById('apPlace').value || '').trim().slice(0, 120), notes: '' });
  ['apTitle','apDate','apTime','apPlace'].forEach(i => { document.getElementById(i).value = ''; });
  scheduleAutosave(); renderAppts(); showToast('Appointment added ✓');
}
function delAppointment(id){ ensureExtras(); state.appointments = state.appointments.filter(a => a.id !== id); scheduleAutosave(); renderAppts(); }
function icsEsc(s){ return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function buildIcs(a){
  const d = a.date.replace(/-/g, '');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  let start, end;
  if(a.time){
    const hh = a.time.replace(':', '') + '00';
    start = 'DTSTART:' + d + 'T' + hh;
    const t = new Date(a.date + 'T' + a.time + ':00'); t.setHours(t.getHours() + 1);
    const p = n => String(n).padStart(2, '0');
    end = 'DTEND:' + t.getFullYear() + p(t.getMonth() + 1) + p(t.getDate()) + 'T' + p(t.getHours()) + p(t.getMinutes()) + '00';
  } else {
    start = 'DTSTART;VALUE=DATE:' + d;
    const n = new Date(a.date + 'T00:00:00'); n.setDate(n.getDate() + 1);
    end = 'DTEND;VALUE=DATE:' + n.getFullYear() + String(n.getMonth() + 1).padStart(2, '0') + String(n.getDate()).padStart(2, '0');
  }
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Beyond Today//EN','CALSCALE:GREGORIAN','BEGIN:VEVENT',
    'UID:' + a.id + '@care-timeline','DTSTAMP:' + stamp,start,end,'SUMMARY:' + icsEsc(a.title),
    a.place ? 'LOCATION:' + icsEsc(a.place) : '', 'DESCRIPTION:' + icsEsc('Bring your visit report and questions.'),
    'BEGIN:VALARM','TRIGGER:-P1D','ACTION:DISPLAY','DESCRIPTION:Appointment tomorrow','END:VALARM',
    'BEGIN:VALARM','TRIGGER:-PT1H','ACTION:DISPLAY','DESCRIPTION:Appointment in 1 hour','END:VALARM',
    'END:VEVENT','END:VCALENDAR'].filter(Boolean).join('\r\n');
}
function downloadIcs(id){
  const a = state.appointments.find(x => x.id === id); if(!a) return;
  const blob = new Blob([buildIcs(a)], { type: 'text/calendar' });
  const url = URL.createObjectURL(blob), l = document.createElement('a');
  l.href = url; l.download = 'appointment.ics'; document.body.appendChild(l); l.click(); l.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function prepForAppt(id){
  const a = state.appointments.find(x => x.id === id); if(!a) return;
  const items = ['Review your visit report', 'Write down your top 3 questions', 'List what changed since your last visit', 'Bring your medication list' + (state.medicalId && state.medicalId.allergies ? ' and allergies' : ''), 'Bring insurance card / ID'];
  const add = 'Before "' + a.title + '" on ' + a.date + ':\n' + items.map(i => '• ' + i).join('\n');
  state.reportQuestions = [state.reportQuestions, add].filter(Boolean).join('\n\n').slice(0, 1000);
  scheduleAutosave(); showToast('Prep checklist added to your visit report'); switchView('report');
}
function loadMedId(){
  const m = state.medicalId || {};
  const set = (i, v) => { const e = document.getElementById(i); if(e) e.value = v || ''; };
  set('miName', m.name); set('miBlood', m.bloodType); set('miAllergies', m.allergies); set('miNotes', m.notes); set('miCName', m.contactName); set('miCPhone', m.contactPhone);
  const c = document.getElementById('medIdCard'); if(c) c.style.display = 'none';
}
function saveMedId(){
  const g = i => (document.getElementById(i).value || '').trim();
  state.medicalId = { name: g('miName'), bloodType: g('miBlood'), allergies: g('miAllergies'), notes: g('miNotes'), contactName: g('miCName'), contactPhone: g('miCPhone') };
  sanitizeState(state); scheduleAutosave(); showToast('Medical ID saved ✓');
}
function showMedIdCard(){
  const m = state.medicalId || {}; const c = document.getElementById('medIdCard'); if(!c) return;
  const meds = (state.meds || []).map(x => escapeHtml(x.name) + (x.dose ? ' ' + escapeHtml(x.dose) : '')).join(', ');
  const conds = (state.conditions || []).map(x => escapeHtml(x.name)).join(', ');
  const row = (k, v) => v ? '<p style="margin:6px 0;"><b>' + k + ':</b> ' + v + '</p>' : '';
  const phone = String(m.contactPhone || '').replace(/[^0-9+]/g, '');
  c.innerHTML = '<h3 style="margin-top:0;">Medical ID</h3>' + row('Name', escapeHtml(m.name)) + row('Blood type', escapeHtml(m.bloodType)) + row('Allergies', escapeHtml(m.allergies)) + row('Conditions', conds) + row('Medications', meds) + row('Notes', escapeHtml(m.notes)) +
    row('Emergency contact', escapeHtml(m.contactName) + (phone ? ' · <a href="tel:' + phone + '">' + escapeHtml(m.contactPhone) + '</a>' : '')) || '<p>Nothing saved yet.</p>';
  c.style.display = 'block';
}
function buildSummaryText(){
  const days = lastNDays(30).filter(d => d.log && gateLog(d.log));
  if(!days.length) return 'No entries in the last 30 days yet.';
  const avg = k => (days.reduce((s, d) => s + d.log[k], 0) / days.length);
  const r1 = n => Math.round(n * 10) / 10;
  const high = days.filter(d => d.log.pain >= 7).length;
  const worst = days.slice().sort((a, b) => b.log.pain - a.log.pain)[0];
  const half = Math.floor(days.length / 2);
  let trend = '';
  if(days.length >= 6){
    const a = days.slice(0, half).reduce((s, d) => s + d.log.pain, 0) / half, b = days.slice(half).reduce((s, d) => s + d.log.pain, 0) / (days.length - half);
    trend = Math.abs(b - a) < 0.7 ? ' Pain looks about the same in the second half of this period.' : (b > a ? ' Pain looks higher in the more recent half.' : ' Pain looks lower in the more recent half.');
  }
  const cnt = {}; days.forEach(d => (d.log.triggers || []).forEach(t => { cnt[t] = (cnt[t] || 0) + 1; }));
  const topT = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).slice(0, 3);
  const eps = (state.episodes || []).filter(e => e.date >= addDays(todayStr(), -29)).length;
  return 'Over the last 30 days I made ' + days.length + ' entries. My average pain was ' + r1(avg('pain')) + ' out of 10, energy ' + r1(avg('energy')) + ', and mood ' + r1(avg('mood')) + '. Pain was 7 or higher on ' + high + ' day' + (high === 1 ? '' : 's') + '; the hardest day was ' + worst.ds + ' (pain ' + worst.log.pain + ').' + trend + (topT.length ? ' Triggers I noted most: ' + topT.join(', ') + '.' : '') + (eps ? ' I recorded ' + eps + ' flare episode' + (eps === 1 ? '' : 's') + '.' : '') + ' This is my own tracking, not a diagnosis.';
}
async function copySummary(){
  const t = buildSummaryText();
  try{ await navigator.clipboard.writeText(t); showToast('Summary copied ✓'); }
  catch(e){ window.prompt('Copy this summary:', t); }
}
async function signOutOthers(){
  if(!navigator.onLine){ showToast('You need to be online for this'); return; }
  if(!(await confirmDialog('Sign out of every other device? This device stays signed in.', false))) return;
  try{ const { error } = await supabaseClient.auth.signOut({ scope: 'others' }); if(error) throw error; showToast('Other devices signed out ✓'); }
  catch(e){ showToast('Could not sign out other devices'); }
}

/* ---------- Home screen ---------- */
const QUICK = [
  {key:'pain', label:'Pain', opts:[['😀','None',0],['🙂','Mild',2],['😐','Medium',5],['😣','Bad',7],['😭','Severe',9]]},
  {key:'energy', label:'Energy', opts:[['😴','Drained',1],['🥱','Low',3],['🙂','OK',5],['😊','Good',7],['⚡','Great',9]]},
  {key:'mood', label:'Mood', opts:[['😞','Down',1],['😕','Low',3],['😐','OK',5],['🙂','Good',7],['😄','Great',9]]}
];

function renderHomeExtras(){
  const log = state.logs[todayStr()], counted = !!gateLog(log);
  const d = document.getElementById('homeDate'); if(d) d.textContent = new Date().toLocaleDateString(undefined, {weekday:'long', month:'long', day:'numeric'});
  const cta = document.getElementById('homeCta'); if(cta) cta.textContent = counted ? 'Add more details' : 'Check in';
  const sn = document.getElementById('homeSnap');
  if(sn){
    const cell = (label, v) => '<button onclick="switchView(\'log\')"><b>' + (v === null ? '–' : v) + '</b><span>' + label + '</span></button>';
    const t = k => (log && (log.touched === undefined || log.touched[k])) ? log[k] : null;
    sn.innerHTML = cell('Pain', t('pain')) + cell('Energy', t('energy')) + cell('Mood', t('mood')) + cell('Sleep (h)', (log && hasSleep(log)) ? log.sleep : null);
  }
  const na = document.getElementById('homeNextAppt');
  if(na){ const list = upcomingAppts(); na.innerHTML = list.length ? '<div class="appt"><div><b>' + escapeHtml(list[0].title) + '</b><small>' + escapeHtml(fmtApptDate(list[0])) + (list[0].place ? ' · ' + escapeHtml(list[0].place) : '') + '</small></div></div>' : '';
    const ac = document.getElementById('homeApptCard'); if(ac) ac.hidden = !list.length; }
}
function renderHome(){
  if(!document.getElementById('homeGreeting')) return;
  const h = new Date().getHours();
  const hello = h<12 ? 'Good morning' : h<18 ? 'Good afternoon' : 'Good evening';
  let first = (document.getElementById('whoami').textContent || '').trim().split(' ')[0];
  try{ if(typeof onMainProfile === 'function' && !onMainProfile()) first = ''; }catch(e){}
  const today = todayStr();
  const log = state.logs[today]; const counted = gateLog(log);
  const streak = streakNow();
  document.getElementById('homeGreeting').textContent = hello + (first ? ', ' + first : '');
  document.getElementById('homeSub').textContent = counted
    ? (streak>1 ? "You've checked in today. That's " + streak + " days in a row." : "You've checked in today.")
    : (streak > 0 ? 'Nothing logged yet today. Your ' + streak + '-day streak is waiting.' : 'Nothing logged yet today.');
  const taken = (log && log.medsOn) || [];
  document.getElementById('homeMeds').innerHTML = state.meds.length
    ? state.meds.map(m => '<div class="med-item"><span>' + escapeHtml(m.name) + ' <small style="color:var(--ink-faint)">· ' + m.time + (m.dose ? ' · ' + escapeHtml(m.dose) : '') + refillNote(m) + '</small></span><div class="check ' + (taken.includes(m.id)?'on':'') + '" role="button" tabindex="0" aria-label="Mark ' + escapeHtml(m.name) + ' taken" onclick="homeToggleMed(\'' + m.id + '\')">✓</div></div>').join('')
    : '<div class="empty" style="padding:0;text-align:left;">No medications yet — add them in Settings → Reminders.</div>';
  { const hm2 = document.getElementById('homeMedsToday'), hm1 = document.getElementById('homeMeds'); if(hm2 && hm1) hm2.innerHTML = hm1.innerHTML; const hm3 = document.getElementById('careMeds'); if(hm3 && hm1) hm3.innerHTML = hm1.innerHTML; }
  renderHomeExtras();
  document.getElementById('homeWeek').innerHTML = lastNDays(7).map(({ds,log:l,d}) =>
    '<div class="wk ' + (l?'done':'') + ' ' + (ds===today?'today':'') + '" onclick="jumpToDay(\'' + ds + '\')"><i>' + (l?'✓':'') + '</i>' + WD[d.getDay()] + '</div>').join('');
  const rb = document.getElementById('refillBanner'); if(rb) rb.innerHTML = refillHtml();
  renderConditionLearning();
  renderSupportiveProgress();
  try{ renderAppts(); }catch(e){}
}
function renderConditionLearning(){
  const el = document.getElementById('conditionLearningBox');
  if(!el) return;
  const cond = state.conditions.find(c => c.id === state.activeCondition) || state.conditions[0] || null;
  if(!cond){
    el.innerHTML = '<p class="sub">Add a condition in the Log tab to get a tailored starting point for learning about it.</p><button class="primary" onclick="switchView(&quot;log&quot;)">Add a condition</button><button class="ghost" style="margin-top:8px;" onclick="switchView(&quot;library&quot;)">Browse the Condition Library</button>';
    return;
  }
  const name = String(cond.name || 'your condition').trim();
  const topics = [
    ['What is it?', 'Learn the basics and how it may affect the body.'],
    ['How is it assessed?', 'Understand common tests and what they can—and cannot—show.'],
    ['What can help?', 'Review general care options to discuss with your clinician.'],
    ['What should I track?', 'Explore which symptoms, measurements, or changes may be useful to discuss.']
  ];
  el.innerHTML = '<p class="sub">Explore the library for <b style="color:var(--ink)">' + escapeHtml(name) + '</b>, or browse other topics.</p>' +
    '<div class="learn-grid">' + topics.map(t => '<div class="learn-topic"><b>' + escapeHtml(t[0]) + '</b>' + escapeHtml(t[1]) + '</div>').join('') + '</div>' +
    '<div class="learn-actions"><button class="primary" onclick="openLibraryForCondition()">Explore in Condition Library</button><button class="ghost" style="width:auto;" onclick="addLearningQuestions()">Add questions to visit report</button></div>' +
    '<p class="learn-note">Educational information is not a diagnosis or personalized treatment plan. Discuss personal medical decisions with a qualified clinician.</p>';
}
function openLibraryForCondition(){
  if(typeof featOn === 'function' && !featOn('library')){ state.features = Object.assign({}, state.features, { library: true }); scheduleAutosave(); applyFeatures(); }
  const cond = state.conditions.find(c => c.id === state.activeCondition) || state.conditions[0];
  switchView('library');
  const input=document.getElementById('conditionLibrarySearch');
  if(input && cond){ input.value=String(cond.name||''); renderLibraryResults(); }
}
function addLearningQuestions(){
  const cond = state.conditions.find(c => c.id === state.activeCondition) || state.conditions[0];
  const name = cond ? cond.name : 'my condition';
  const additions = 'Questions about ' + name + ':\n• What should I understand about this condition?\n• Which symptoms or measurements are useful for me to track?\n• What changes should prompt me to contact my care team?\n• Which treatment options and risks should I discuss?';
  state.reportQuestions = [state.reportQuestions, additions].filter(Boolean).join('\n\n').slice(0,1000);
  scheduleAutosave();
  showToast('Questions added to your visit report');
  switchView('report');
}
function renderSupportiveProgress(){
  const el = document.getElementById('supportiveProgressBox');
  if(!el) return;
  const days = lastNDays(7);
  const logged = days.filter(d => d.log).length;
  let message = 'Start wherever you are. Even one entry can help you prepare a clearer conversation with your care team.';
  if(logged >= 5) message = 'You have a useful set of entries from this week. Take a moment to notice what you recorded and what questions it raises.';
  else if(logged >= 2) message = 'You have started building a record of your experience. Add entries when useful—there is no need to be perfect or log every day.';
  else if(logged === 1) message = 'You made a start this week. One entry is still information you can use; you do not need to maintain a streak.';
  el.innerHTML = '<div class="stat"><div class="num">' + logged + '<span style="font-size:14px;color:var(--ink-faint);font-weight:500;"> / 7</span></div><div class="lbl">days with entries this week</div></div><p class="progress-note" style="margin-top:12px;">' + escapeHtml(message) + '</p><p class="learn-note">Your health is not a score. Missing a day does not erase your progress, and changes in symptoms are not a personal failure.</p>';
}
function setQuickLog(key, v){
  const lg = ensureLog(viewingDate); lg[key] = v; if(lg.touched !== undefined) lg.touched[key] = true;
  scheduleAutosave(); renderLogSummary(); renderRibbon(); renderStatStrip(); renderHome();
}
function setQuick(key, v){
  viewingDate = todayStr();
  const lg = ensureLog(viewingDate); lg[key] = v; if(lg.touched !== undefined) lg.touched[key] = true;
  scheduleAutosave(); renderHome(); renderRibbon(); renderStatStrip(); renderLogView();
}
function homeToggleMed(id){ viewingDate = todayStr(); toggleMed(id); renderHome(); }

async function bootstrap(){
  initTheme(); applyDisplaySize(); applyFont(); applyPrefs(); labelInputs();
  await checkSupabaseConnectivity();
  prefillLastUser();

  // Delegated click for symptom chips — reads the un-escaped original value
  // straight from the dataset, so names with quotes/apostrophes can't break
  // an inline onclick string.
  document.getElementById('symptomChips').addEventListener('click', e => {
    const chip = e.target.closest('[data-symptom]');
    if(chip) toggleSymptom(chip.dataset.symptom);
  });

  // Generic keyboard activation for the div-based controls (chips, toggles,
  // checks, tabs) marked role="button" — Enter/Space triggers a real click
  // so they're usable without a mouse.
  document.addEventListener('keydown', e => {
    const role = e.target.getAttribute && e.target.getAttribute('role');
    if((e.key === 'Enter' || e.key === ' ') && (role === 'button' || role === 'switch')){
      e.preventDefault();
      e.target.click();
    }
  });

  // Resume an existing session on refresh — but ask for the 2FA code first if it's turned on.
  try{
    const { data } = await supabaseClient.auth.getSession();
    const session = data && data.session;
    if(session && session.user){
      currentUserId = session.user.id;
      if(!(await mfaChallengeIfNeeded(null))){
        const profile = await getProfile();
        if(profile && profile.username){ await completeLogin(profile.username); }
        else { await supabaseClient.auth.signOut(); currentUserId = null; }
      }
    }
  }catch(e){ console.error('session restore failed', e); }

  if(currentUserId && lsGet('threadwell-pin','')) showLock();
  setTimeout(hideLoadingScreen, 550);
}

/* ===== OFFLINE-CORE-START ===== */
const OFF = (() => {
  const DB_NAME = 'ThreadwellOffline';
  const STORES = ['records','accounts','photos','outbox','snapshots','meta'];
  let conn = null, ok = false, chain = Promise.resolve(), syncing = false, syncAgain = false, soonTimer = null;
  const api = { ITERS: 600000, status: 'idle', onStatus: null, onState: null, onConflict: null, saveProfileRemote: null };

  /* ---------- IndexedDB helpers ---------- */
  function open(){
    if(conn) return conn;
    conn = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { const db = r.result; STORES.forEach(s => { if(!db.objectStoreNames.contains(s)) db.createObjectStore(s); }); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('Database blocked by another tab'));
    });
    return conn;
  }
  const tx = (store, mode, fn) => open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode); let out;
    const req = fn(t.objectStore(store));
    if(req) req.onsuccess = () => { out = req.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  }));
  /* health data (records, snapshots, photos) is AES-GCM encrypted before it touches IndexedDB.
     The key is a non-extractable device key kept in a separate database, so the data database
     on its own (a copied profile folder, a disk image) is unreadable. */
  const ENC_STORES = { records: 1, snapshots: 1, photos: 1 };
  let cryptoOk = !!(typeof crypto !== 'undefined' && crypto.subtle && typeof indexedDB !== 'undefined'), keyP = null;
  const rawGet = (s, k) => tx(s, 'readonly', o => o.get(k));
  const rawPut = (s, k, v) => tx(s, 'readwrite', o => { o.put(v, k); });
  function keyDb(){ return new Promise((res, rej) => { const r = indexedDB.open('ThreadwellKeys', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  function getDevKey(){
    if(!cryptoOk) return Promise.resolve(null);
    if(keyP) return keyP;
    keyP = (async () => {
      try{
        const db = await keyDb();
        let k = await new Promise((res, rej) => { const q = db.transaction('k', 'readonly').objectStore('k').get('dev'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
        if(!k){
          k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
          await new Promise((res, rej) => { const t = db.transaction('k', 'readwrite'); t.objectStore('k').put(k, 'dev'); t.oncomplete = res; t.onerror = () => rej(t.error); });
        }
        return k;
      }catch(e){ console.error('device key unavailable', e); cryptoOk = false; return null; }
    })();
    return keyP;
  }
  async function wrapPut(s, v){
    if(!ENC_STORES[s] || v === undefined) return v;
    const key = await getDevKey(); if(!key) return v;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    if(s === 'photos' && v && v.blob){
      const bytes = await v.blob.arrayBuffer();
      return { _enc: 1, kind: 'blob', iv, ct: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes), meta: { type: v.type, pending: !!v.pending, ts: v.ts } };
    }
    return { _enc: 1, kind: 'json', iv, ct: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(v))) };
  }
  async function unwrapGet(s, v){
    if(!v || v._enc !== 1) return v;
    const key = await getDevKey(); if(!key) return undefined;
    try{
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: v.iv }, key, v.ct);
      if(v.kind === 'blob') return { blob: new Blob([plain], { type: (v.meta && v.meta.type) || 'image/jpeg' }), type: v.meta && v.meta.type, pending: !!(v.meta && v.meta.pending), ts: v.meta && v.meta.ts };
      return JSON.parse(new TextDecoder().decode(plain));
    }catch(e){ console.error('could not decrypt a local item', e); return undefined; }
  }
  const get = async (s, k) => unwrapGet(s, await rawGet(s, k));
  const put = async (s, k, v) => rawPut(s, k, await wrapPut(s, v));
  const del = (s, k) => tx(s, 'readwrite', o => { o.delete(k); });
  const allKeys = s => tx(s, 'readonly', o => o.getAllKeys());
  const allVals = async s => { const raw = await tx(s, 'readonly', o => o.getAll()); const out = []; for(const v of raw){ const u = await unwrapGet(s, v); if(u !== undefined) out.push(u); } return out; };
  api.rawGet = rawGet;
  api.encryptExisting = async () => {
    if(!(await getDevKey())) return false;
    if(await rawGet('meta', 'encDone')) return true;
    for(const st of Object.keys(ENC_STORES)) for(const k of await allKeys(st)){ const v = await rawGet(st, k); if(v && v._enc !== 1) await rawPut(st, k, await wrapPut(st, v)); }
    await rawPut('meta', 'encDone', 1); return true;
  };
  api.encrypted = async () => !!(await getDevKey());
  const lock = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  api.get = get; api.put = put; api.del = del; api.allKeys = allKeys; api.allVals = allVals;
  api.init = async () => {
    try{ await open(); ok = true; try{ if(navigator.storage && navigator.storage.persist) navigator.storage.persist(); }catch(e){} try{ await api.encryptExisting(); }catch(e){ console.error('encrypt existing failed', e); } }
    catch(e){ ok = false; console.error('IndexedDB unavailable', e); }
    return ok;
  };
  Object.defineProperty(api, 'ok', { get: () => ok });

  /* ---------- small utilities ---------- */
  const clone = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
  const canon = x => Array.isArray(x) ? x.map(canon) : (x && typeof x === 'object') ? Object.keys(x).sort().reduce((o, k) => (o[k] = canon(x[k]), o), {}) : x;
  const eq = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const idArr = a => Array.isArray(a) && a.every(x => isObj(x) && typeof x.id === 'string');
  api.clone = clone; api.eq = eq;

  /* ---------- three-way merge: no change is silently lost ---------- */
  function merge3(b, l, r, ctx, path){
    if(eq(l, r)) return clone(l);
    if(eq(b, l)) return clone(r);
    if(eq(b, r)) return clone(l);
    if(isObj(l) && isObj(r)){
      const base = isObj(b) ? b : {}, out = {};
      const keys = new Set([...Object.keys(l), ...Object.keys(r), ...Object.keys(base)]);
      keys.forEach(k => {
        const inL = has(l, k), inR = has(r, k), inB = has(base, k);
        if(!inL && !inR) return;
        if(path === '' && k === '_lu'){ out[k] = Math.max(Number(l[k]) || 0, Number(r[k]) || 0); return; }
        if(!inL){ if(inB && eq(base[k], r[k])) return; out[k] = clone(r[k]); return; }
        if(!inR){ if(inB && eq(base[k], l[k])) return; out[k] = clone(l[k]); return; }
        out[k] = merge3(inB ? base[k] : undefined, l[k], r[k], ctx, path + '/' + k);
      });
      return out;
    }
    if(Array.isArray(l) && Array.isArray(r)){
      const ba = Array.isArray(b) ? b : [];
      if(idArr(l) && idArr(r) && idArr(ba)){
        const B = new Map(ba.map(x => [x.id, x])), L = new Map(l.map(x => [x.id, x])), R = new Map(r.map(x => [x.id, x]));
        const ids = [...new Set([...l.map(x => x.id), ...r.map(x => x.id)])], out = [];
        ids.forEach(id => {
          if(L.has(id) && R.has(id)) out.push(merge3(B.get(id), L.get(id), R.get(id), ctx, path + '/' + id));
          else if(L.has(id)){ if(B.has(id) && eq(B.get(id), L.get(id))) return; out.push(clone(L.get(id))); }
          else { if(B.has(id) && eq(B.get(id), R.get(id))) return; out.push(clone(R.get(id))); }
        });
        return out;
      }
      const prim = x => typeof x !== 'object' || x === null;
      if(l.every(prim) && r.every(prim) && ba.every(prim)){
        const inB = new Set(ba), inL = new Set(l), inR = new Set(r), out = [];
        [...l, ...r].forEach(x => { if(out.indexOf(x) >= 0) return; if((inL.has(x) && inR.has(x)) || !inB.has(x)) out.push(x); });
        return out;
      }
    }
    if(typeof l === 'string' && typeof r === 'string' && /\/(note|reportQuestions)$/.test(path)){
      ctx.conflicts.push({ path, local: l, remote: r, resolution: 'combined' });
      if(l.indexOf(r) >= 0) return l; if(r.indexOf(l) >= 0) return r;
      return l + '\n— also written on another device —\n' + r;
    }
    ctx.conflicts.push({ path, local: clone(l), remote: clone(r), resolution: ctx.prefer });
    return clone(ctx.prefer === 'remote' ? r : l);
  }
  api.merge3 = (b, l, r, prefer) => { const ctx = { conflicts: [], prefer: prefer || 'local' }; const merged = merge3(b, l, r, ctx, ''); return { merged, conflicts: ctx.conflicts }; };

  /* ---------- local records (saved first, always) ---------- */
  api.getRec = uid => get('records', uid);
  api.saveLocal = (uid, st) => lock(async () => {
    const old = (await get('records', uid)) || {};
    const changed = !old.state || !eq(st, old.state);
    const rec = {
      state: clone(st), baseState: old.baseState || null, serverTs: old.serverTs || null,
      dirty: !old.baseState || !eq(st, old.baseState), rev: (old.rev || 0) + (changed ? 1 : 0),
      localUpdatedAt: changed ? Date.now() : (old.localUpdatedAt || Date.now()), deviceId: await api.deviceId()
    };
    await put('records', uid, rec); return rec;
  });
  api.deviceId = async () => { let d = await get('meta', 'deviceId'); if(!d){ d = 'd' + Math.random().toString(36).slice(2) + Date.now().toString(36); await put('meta', 'deviceId', d); } return d; };
  api.isDirty = async uid => { const r = await get('records', uid); return !!(r && r.dirty); };

  /* ---------- snapshots (undo for restores and conflicting merges) ---------- */
  api.snapshot = async (uid, reason, st) => {
    await put('snapshots', uid + '|' + Date.now(), { uid, ts: Date.now(), reason, state: clone(st) });
    const keys = (await allKeys('snapshots')).filter(k => k.startsWith(uid + '|')).sort();
    for(const k of keys.slice(0, Math.max(0, keys.length - 8))) await del('snapshots', k);
  };
  api.listSnapshots = async uid => (await allVals('snapshots')).filter(s => s.uid === uid).sort((a, b) => b.ts - a.ts);

  /* ---------- account verifier (PBKDF2; no password is ever stored) ---------- */
  const b64e = u8 => btoa(String.fromCharCode(...u8)), b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function pbkdf2(secret, saltB64, iters){
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
    return b64e(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64d(saltB64), iterations: iters }, k, 256)));
  }
  const safeEq = (a, b) => { if(a.length !== b.length) return false; let d = 0; for(let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
  api.pbkdf2 = pbkdf2;
  api.makeVerifier = async pw => { const salt = b64e(crypto.getRandomValues(new Uint8Array(16))); return { v: 1, alg: 'PBKDF2-SHA256', iters: api.ITERS, salt, hash: await pbkdf2(pw, salt, api.ITERS) }; };
  api.checkVerifier = async (pw, ver) => !!(ver && safeEq(await pbkdf2(pw, ver.salt, ver.iters), ver.hash));
  api.rememberAccount = async a => {
    const old = (await get('accounts', a.uid)) || {};
    const verifier = a.password ? await api.makeVerifier(a.password) : old.verifier;
    await put('accounts', a.uid, { uid: a.uid, username: a.username, usernameLower: String(a.username).toLowerCase(), loginEmail: a.loginEmail || old.loginEmail || '', verifier, mfa: a.mfa != null ? !!a.mfa : !!old.mfa, lastOnlineAt: Date.now() });
    await put('meta', 'lastUid', a.uid);
  };
  api.findAccount = async name => (await allVals('accounts')).find(x => x.usernameLower === String(name || '').trim().toLowerCase()) || null;
  api.offlineVerify = async (username, password) => {
    const fk = 'fails:' + String(username || '').trim().toLowerCase();
    const f = (await get('meta', fk)) || { n: 0, until: 0 };
    if(Date.now() < f.until) return { error: 'locked', wait: Math.ceil((f.until - Date.now()) / 1000) };
    const acct = await api.findAccount(username);
    let good = false;
    if(acct && acct.verifier) good = await api.checkVerifier(password, acct.verifier);
    else await pbkdf2(password, 'AAAAAAAAAAAAAAAAAAAAAA==', api.ITERS); // same cost either way
    if(!good){ f.n++; if(f.n >= 5) f.until = Date.now() + Math.min(900000, 30000 * Math.pow(2, f.n - 5)); await put('meta', fk, f); return { error: 'bad' }; }
    await del('meta', fk); return { ok: true, acct };
  };

  /* ---------- photos ---------- */
  const pk = (uid, path) => uid + '|' + path;
  api.putPhoto = (uid, path, blob, pending) => put('photos', pk(uid, path), { blob, type: blob.type || 'image/jpeg', pending: !!pending, ts: Date.now() });
  api.getPhoto = (uid, path) => get('photos', pk(uid, path));
  api.delPhoto = (uid, path) => del('photos', pk(uid, path));
  api.queueDelete = async (uid, path) => { const o = (await get('outbox', uid)) || { photoDeletes: [] }; if(o.photoDeletes.indexOf(path) < 0) o.photoDeletes.push(path); await put('outbox', uid, o); };
  api.fetchPhotoBlob = async (uid, path) => {
    const { data, error } = await supabaseClient.storage.from('log-photos').createSignedUrl(path, 600);
    if(error || !data) return null;
    const res = await fetch(data.signedUrl); return res.ok ? await res.blob() : null;
  };
  async function pushPhotos(uid){
    for(const k of (await allKeys('photos')).filter(k => k.startsWith(uid + '|'))){
      const rec = await get('photos', k); if(!rec || !rec.pending) continue;
      const path = k.slice(uid.length + 1);
      const { error } = await supabaseClient.storage.from('log-photos').upload(path, rec.blob, { contentType: rec.type, upsert: false });
      if(error && !/already exists|duplicate/i.test(error.message || '')) throw error;
      rec.pending = false; await put('photos', k, rec);
    }
    const o = await get('outbox', uid);
    if(o && o.photoDeletes.length){
      const { error } = await supabaseClient.storage.from('log-photos').remove(o.photoDeletes);
      if(error) throw error; o.photoDeletes = []; await put('outbox', uid, o);
    }
  }
  api.pushPhotos = pushPhotos;

  /* ---------- removing a user's data from this device ---------- */
  api.wipeUser = async uid => {
    for(const s of ['records','accounts','outbox']) await del(s, uid);
    for(const s of ['photos','snapshots']) for(const k of await allKeys(s)) if(k.startsWith(uid + '|')) await del(s, k);
    for(const k of await allKeys('meta')) if(k === 'profile:' + uid || k === 'profilePending:' + uid || k === 'legacyDone:' + uid) await del('meta', k);
  };

  /* ---------- sync ---------- */
  api.setStatus = st => { api.status = st; if(api.onStatus) try{ api.onStatus(st); }catch(e){} };
  const isNet = e => /failed to fetch|networkerror|load failed|network request|timeout|fetch/i.test(String((e && e.message) || e)) || (e && e.name === 'TypeError');
  const isAuth = e => { const m = String((e && (e.message || e.code)) || ''); return /jwt|permission denied|not authenticated|invalid.*token|42501|PGRST30|401|403/i.test(m) || (e && (e.status === 401 || e.status === 403)); };
  async function pull(uid){
    const { data, error } = await supabaseClient.from('tracking_data').select('data,updated_at').eq('user_id', uid).maybeSingle();
    if(error) throw error; return data || null;
  }
  api.syncNow = async () => {
    const uid = currentUserId;
    if(!uid || !ok || api.demo) return { status: 'skipped' };
    if(!navigator.onLine){ api.setStatus('offline'); return { status: 'offline' }; }
    if(syncing){ syncAgain = true; return { status: 'busy' }; }
    syncing = true; api.setStatus('syncing');
    const result = { status: 'synced', pushed: false, pulled: false, conflicts: 0 };
    try{
      const { data: sess } = await supabaseClient.auth.getSession();
      if(!sess || !sess.session){ api.setStatus('needs-signin'); return { status: 'needs-signin' }; }
      await pushPhotos(uid);
      for(let attempt = 0; attempt < 6; attempt++){
        if(currentUserId !== uid) return { status: 'skipped' };
        const start = await api.saveLocal(uid, state);
        const row = await pull(uid);
        const remote = (row && row.data && typeof row.data === 'object') ? row.data : {};
        const serverTs = row ? row.updated_at : null;
        let merged;
        if(row && !start.dirty && start.serverTs === serverTs){ api.setStatus('synced'); return result; }
        if(!row || !Object.keys(remote).length) merged = clone(start.state);
        else {
          const remoteEdit = Number(remote._lu) || Date.parse(serverTs) || 0;
          const prefer = start.localUpdatedAt > remoteEdit ? 'local' : 'remote';
          const m = api.merge3(start.baseState || {}, start.state, remote, prefer);
          merged = m.merged; result.conflicts += m.conflicts.length;
          if(m.conflicts.length){ await api.snapshot(uid, 'before merging with another device', start.state); if(api.onConflict) api.onConflict(m.conflicts); }
          if(!eq(merged, start.state)) result.pulled = true;
        }
        sanitizeState(merged);
        if(row || start.dirty) merged._lu = Math.max(Number(start.localUpdatedAt) || 0, Number(remote._lu) || 0) || undefined;
        if(merged._lu === undefined) delete merged._lu;
        let newTs = serverTs;
        if(!row || !eq(merged, remote)){
          const nowIso = new Date().toISOString();
          if(!row){
            const { error } = await supabaseClient.from('tracking_data').insert({ user_id: uid, data: merged, updated_at: nowIso });
            if(error){ if(/duplicate|23505|unique/i.test(error.message + (error.code || ''))) continue; throw error; }
            newTs = nowIso;
          } else {
            const { data: upd, error } = await supabaseClient.from('tracking_data').update({ data: merged, updated_at: nowIso }).eq('user_id', uid).eq('updated_at', serverTs).select('updated_at');
            if(error) throw error;
            if(!upd || !upd.length) continue;            // someone else saved first: pull again and re-merge
            newTs = upd[0].updated_at; result.pushed = true;
          }
          if(!row) result.pushed = true;
        }
        await lock(async () => {
          const cur = state; let fin;
          if(eq(cur, start.state)) fin = merged;
          else fin = api.merge3(start.state, cur, merged, 'local').merged;     // edits made during the sync stay
          sanitizeState(fin);
          const changedUI = !eq(fin, cur);
          state = fin;
          const rec = (await get('records', uid)) || {};
          await put('records', uid, { state: clone(fin), baseState: clone(merged), serverTs: newTs, dirty: !eq(fin, merged), rev: (rec.rev || 0) + 1, localUpdatedAt: rec.localUpdatedAt || Date.now(), deviceId: await api.deviceId() });
          if(changedUI && api.onState) try{ api.onState(); }catch(e){}
        });
        if(api.saveProfileRemote){ const pp = await get('meta', 'profilePending:' + uid); if(pp){ const okp = await api.saveProfileRemote(pp); if(okp !== false) await del('meta', 'profilePending:' + uid); } }
        break;
      }
      api.setStatus('synced');
    }catch(e){
      console.error('sync failed', e);
      if(isNet(e)){ api.setStatus('offline'); result.status = 'offline'; }
      else if(isAuth(e)){ api.setStatus('needs-signin'); result.status = 'needs-signin'; }
      else { api.setStatus('error'); result.status = 'error'; result.error = String((e && e.message) || e); }
    }finally{
      syncing = false;
      if(syncAgain){ syncAgain = false; api.syncSoon(); }
    }
    return result;
  };
  api.syncSoon = (ms) => { clearTimeout(soonTimer); soonTimer = setTimeout(() => { api.syncNow(); }, ms === undefined ? 400 : ms); };
  return api;
})();
/* ===== OFFLINE-CORE-END ===== */

/* ===== OFFLINE WIRING (connects the engine above to the existing screens) ===== */
OFF.initFromServer = (uid, st, ts) => OFF.put('records', uid, { state: OFF.clone(st), baseState: OFF.clone(st), serverTs: ts, dirty: false, rev: 1, localUpdatedAt: 0, deviceId: '' });
OFF.reachable = async () => {
  try{
    const c = new AbortController(); const t = setTimeout(() => c.abort(), 3000);
    await fetch((supabaseClient.supabaseUrl || '') + '/auth/v1/health', { mode: 'no-cors', cache: 'no-store', signal: c.signal });
    clearTimeout(t); return true;
  }catch(e){ return false; }
};
OFF.rawSession = () => {
  try{ const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x)); const v = k && JSON.parse(localStorage.getItem(k)); return (v && v.user && v.user.id) ? v : null; }catch(e){ return null; }
};

/* ----- status pill ----- */
function updatePill(){
  const el = document.getElementById('syncPill'); if(!el) return;
  if(!currentUserId){ el.style.display = 'none'; return; }
  const m = { synced:'✓ Synced', syncing:'⟳ Syncing…', pending:'⟳ Waiting to sync', offline:'● Offline · saved on this device', 'needs-signin':'🔒 Sign in to sync', error:'⚠ Sync problem · tap to retry', idle:'' };
  el.textContent = m[OFF.status] || ''; el.dataset.st = OFF.status; el.style.display = el.textContent ? 'inline-block' : 'none';
  const lab = document.getElementById('syncLabel'); if(lab) lab.textContent = (m[OFF.status] || '—').replace(/^[^A-Za-z]+/, '');
}
OFF.onStatus = updatePill;
OFF.onState = () => { try{ render(); }catch(e){} };
OFF.onConflict = () => { try{ showToast('Merged changes from another device'); }catch(e){} };
function syncPillTap(){ if(OFF.status === 'needs-signin') openOffPw('sync'); else OFF.syncNow(); }

/* ----- saving: always to this device first, then to the cloud when possible ----- */
const _persistOrig = persist;
persist = async function(){
  if(!currentUserId) return false;
  if(OFF.demo) return true;
  if(!OFF.ok) return _persistOrig();
  sanitizeState(state);
  try{ await OFF.saveLocal(currentUserId, state); }
  catch(e){ console.error(e); alert('Could not save on this device. Export a backup and free up storage space.'); return false; }
  OFF.setStatus(navigator.onLine ? 'pending' : 'offline'); OFF.syncSoon(); return true;
};
loadUserState = async function(){
  if(OFF.demo){ const k = window.__demoKind; state = sanitizeState(k === 'autoimmune' || k === 'judge' ? buildAutoimmuneDemoState() : buildDemoState());
    // demos show every tool, except the judge demo, which starts in simple mode with food on for the story
    state.features = k === 'judge' ? Object.assign(SIMPLE_FEATURES(), { food: true }) : FEATURES.reduce((o, f) => (o[f.k] = true, o), {});
    // the demo person wears a watch, so their sleep shows as arriving from it
    Object.values(state.logs || {}).forEach(l => { if(l && hasSleep(l)) l.sleepSource = 'device'; });
    viewingDate = todayStr(); render(); if(k === 'judge') setTimeout(startJudgeTour, 900); return; }
  let isNew = false; const uid = currentUserId; let rec = null;
  if(OFF.ok){ try{ rec = await OFF.getRec(uid); }catch(e){} }
  if(rec && rec.state){ state = sanitizeState(OFF.clone(rec.state)); }
  else {
    let loaded = false;
    if(navigator.onLine){
      try{
        const { data, error } = await supabaseClient.from('tracking_data').select('data,updated_at').eq('user_id', uid).maybeSingle();
        if(error) throw error;
        if(data && data.data && Object.keys(data.data).length){ state = sanitizeState(data.data); if(OFF.ok) await OFF.initFromServer(uid, state, data.updated_at); loaded = true; }
      }catch(e){ console.error('load failed', e); }
    }
    if(!loaded){ state = emptyState(); isNew = true; }
  }
  viewingDate = todayStr(); render(); if(isNew) openOnboarding();
  OFF.setStatus(navigator.onLine ? 'pending' : 'offline'); OFF.syncSoon(200);
  setTimeout(() => pullDoctorNotes(true), 1200);
};

/* ----- profile (cached for offline) ----- */
const _getProfileOrig = getProfile, _saveProfileOrig = saveProfile;
getProfile = async function(){
  if(OFF.demo) return { username: 'Demo' };
  if(!currentUserId) return null; const uid = currentUserId;
  if(navigator.onLine){ try{ const p = await _getProfileOrig(); if(p){ if(OFF.ok) await OFF.put('meta', 'profile:' + uid, p); return p; } }catch(e){} }
  return OFF.ok ? ((await OFF.get('meta', 'profile:' + uid)) || null) : null;
};
saveProfile = async function(p){
  if(!currentUserId) return false; const uid = currentUserId;
  if(OFF.ok) await OFF.put('meta', 'profile:' + uid, p);
  if(navigator.onLine){ try{ const okp = await _saveProfileOrig(p); if(okp !== false){ if(OFF.ok) await OFF.del('meta', 'profilePending:' + uid); return okp; } }catch(e){} }
  if(OFF.ok) await OFF.put('meta', 'profilePending:' + uid, p);
  return true;
};
OFF.saveProfileRemote = p => _saveProfileOrig(p);

/* ----- sign-in: remembered accounts and secure offline sign-in ----- */
const _completeLoginOrig = completeLogin;
completeLogin = async function(u){
  await _completeLoginOrig(u);
  if(OFF.ok && !OFF.demo){ try{ await OFF.put('meta', 'lastUid', currentUserId); }catch(e){} setTimeout(() => offerLegacyImport(false), 1500); }
  updatePill(); renderSnapshots(); handleMyChartReturn(); refreshStudy(); handleWearReturn(); setTimeout(() => pullHealthInbox(true), 2500);
};
async function rememberAfterAuth(username, password){
  if(!OFF.ok || !currentUserId) return;
  try{
    const { data } = await supabaseClient.auth.getUser();
    let mfa = false; try{ const f = await supabaseClient.auth.mfa.listFactors(); mfa = !!(f.data && f.data.totp && f.data.totp.length); }catch(e){}
    await OFF.rememberAccount({ uid: currentUserId, username: currentUser || username, loginEmail: (data && data.user && data.user.email) || '', password, mfa });
    renderOfflineHint(); renderSyncInfo();
  }catch(e){ console.error('could not remember account', e); }
}
const _submitAuthInnerOrig = submitAuthInner;
submitAuthInner = async function(){
  const username = document.getElementById('authUsername').value.trim();
  const password = document.getElementById('authPassword').value;
  const errEl = document.getElementById('authError');
  if(!OFF.ok) return _submitAuthInnerOrig();
  const wasSignup = authMode === 'signup';
  if(!navigator.onLine || (!wasSignup && !(await OFF.reachable()))){
    if(wasSignup){ errEl.textContent = 'Creating an account needs an internet connection.'; return; }
    return offlineLogin(username, password);
  }
  await _submitAuthInnerOrig();
  if(currentUserId){ const stay = applyStayChoice(); if(password && stay) rememberAfterAuth(username, password); }
};
async function offlineLogin(username, password){
  const errEl = document.getElementById('authError'); errEl.textContent = '';
  if(!username || !password){ errEl.textContent = 'Enter a username and password.'; return; }
  const r = await OFF.offlineVerify(username, password);
  if(r.error === 'locked'){ errEl.textContent = 'Too many tries. Wait ' + r.wait + ' seconds.'; return; }
  if(r.error){ errEl.textContent = 'Incorrect username or password. Offline sign-in only works for accounts you have already signed in to on this device.'; return; }
  const acct = r.acct;
  if(acct.mfa){
    if(!lsGet('threadwell-pin', '')){ errEl.textContent = 'This account uses two-factor sign-in. Connect to the internet to sign in, or turn on the app-lock PIN (while online) to allow offline sign-in.'; return; }
    const pin = prompt('Enter your app-lock PIN');
    if(pin === null || !(await checkPin(pin))){ errEl.textContent = 'Wrong PIN.'; return; }
  }
  currentUserId = acct.uid; applyStayChoice(); await completeLogin(acct.username);
}
// Open the sign-in screen at the top (iOS can restore a scrolled position or jump to an autofilled field)
function authScrollTop(){ const o = document.getElementById('authOverlay'); if(o) o.scrollTop = 0; }
window.addEventListener('pageshow', () => setTimeout(authScrollTop, 60));
window.addEventListener('load', () => setTimeout(authScrollTop, 300));
async function renderOfflineHint(){
  const el = document.getElementById('offlineHint'); if(!el) return;
  if(!OFF.ok){ el.style.display = 'none'; return; }
  const accts = (await OFF.allVals('accounts')).filter(a => a.verifier);
  let html = '';
  if(!navigator.onLine) html += '<b>You\'re offline.</b> ';
  if(accts.length){ html += 'Signed in before on this device: ' + accts.map(a => '<a href="#" data-u="' + escapeHtml(a.username) + '">' + escapeHtml(a.username) + '</a>').join(', ') + '.' + (navigator.onLine ? '' : ' You can sign in without internet.'); }
  else if(!navigator.onLine) html += 'Sign in once while online to use the app offline on this device.';
  el.innerHTML = html; el.style.display = html ? 'block' : 'none';
  el.onclick = e => { const a = e.target.closest('a[data-u]'); if(a){ e.preventDefault(); document.getElementById('authUsername').value = a.dataset.u; document.getElementById('authPassword').focus(); } };
}
function openOffPw(mode){
  OFF.pwMode = mode;
  document.getElementById('offPwTitle').textContent = mode === 'enable' ? 'Turn on offline sign-in' : 'Sign in to sync';
  document.getElementById('offPwText').textContent = mode === 'enable' ? 'Enter your password so this device can verify you without internet. Your password is never stored, only a scrambled check value.' : 'Enter your password to sync your offline changes. Nothing on this device is lost either way.';
  document.getElementById('offPw').value = ''; document.getElementById('offPwErr').textContent = '';
  document.getElementById('offPwOverlay').classList.remove('hidden');
}
function closeOffPw(){ document.getElementById('offPwOverlay').classList.add('hidden'); document.getElementById('offPw').value = ''; }
async function submitOffPw(){
  const pw = document.getElementById('offPw').value, err = document.getElementById('offPwErr'); err.textContent = '';
  if(!pw){ err.textContent = 'Enter your password.'; return; }
  if(!navigator.onLine){ err.textContent = 'This needs an internet connection.'; return; }
  try{
    if(OFF.pwMode === 'enable'){
      const { data, error } = await supabaseClient.rpc('check_my_password', { pw });
      if(error){ err.textContent = /too many/i.test(error.message) ? error.message : 'Could not check your password right now.'; return; }
      if(data !== true){ err.textContent = 'That password is not correct.'; return; }
      await rememberAfterAuth(currentUser, pw); closeOffPw(); showToast('Offline sign-in is on'); renderSyncInfo(); return;
    }
    const acct = await OFF.get('accounts', currentUserId);
    if(!acct || !acct.loginEmail){ err.textContent = 'Log out and sign in again online.'; return; }
    let { error } = await supabaseClient.auth.signInWithPassword({ email: acct.loginEmail, password: pw });
    if(error && acct.username){
      // The saved sign-in address may be an old one: look up the current private one and try once more.
      const { data: em } = await supabaseClient.rpc('get_email_for_username', { uname: acct.username });
      if(em && em !== acct.loginEmail) ({ error } = await supabaseClient.auth.signInWithPassword({ email: em, password: pw }));
    }
    if(error){ err.textContent = 'Incorrect password.'; return; }
    closeOffPw();
    rememberAfterAuth(acct.username, pw);
    let challenged = false; try{ challenged = await mfaChallengeIfNeeded(acct.username); }catch(e){}
    if(!challenged) OFF.syncSoon(100);
  }catch(e){ err.textContent = 'Something went wrong. Try again.'; }
}
async function toggleOfflineSignIn(){
  const acct = OFF.ok && currentUserId ? await OFF.get('accounts', currentUserId) : null;
  if(acct && acct.verifier){
    if(await confirmDialog('Turn off offline sign-in on this device? You can still use the app while it stays signed in.', true)){ acct.verifier = null; await OFF.put('accounts', currentUserId, acct); renderSyncInfo(); renderOfflineHint(); }
    return;
  }
  if(!navigator.onLine){ alert('Connect to the internet to turn this on.'); return; }
  openOffPw('enable');
}
async function renderSyncInfo(){
  updatePill();
  const el = document.getElementById('offSignLabel'); if(!el) return;
  const acct = OFF.ok && currentUserId ? await OFF.get('accounts', currentUserId) : null;
  el.textContent = acct && acct.verifier ? 'On' : 'Off';
}
async function wipeDeviceData(){
  if(!OFF.ok || !currentUserId) return; const uid = currentUserId;
  if(!(await confirmDialog('Remove this account\'s saved data from this device? Your cloud copy is not affected. Offline sign-in will stop working here until you sign in online again.', true))) return;
  if(navigator.onLine){ try{ await Promise.race([OFF.syncNow(), new Promise(r => setTimeout(r, 6000))]); }catch(e){} }
  if(await OFF.isDirty(uid) && !(await confirmDialog('Some changes on this device have NOT reached the cloud yet. Removing the data now will lose them. Continue anyway?', true))) return;
  OFF.skipLogoutChecks = true;
  try{ closeAccount(); await logOut(); await OFF.wipeUser(uid); }finally{ OFF.skipLogoutChecks = false; }
}
const _logOutOrig = logOut;
logOut = async function(){
  clearTimeout(autosaveTimer);
  if(OFF.ok && currentUserId && !OFF.skipLogoutChecks && !OFF.demo){
    try{ await OFF.saveLocal(currentUserId, state); }catch(e){}
    if(navigator.onLine){ try{ await Promise.race([OFF.syncNow(), new Promise(r => setTimeout(r, 6000))]); }catch(e){} }
    if(await OFF.isDirty(currentUserId) && !(await confirmDialog('Some changes have not synced yet. They stay safely on this device and sync the next time you sign in online. Log out anyway?', true))) return;
  }
  const uidOut = currentUserId;
  if(OFF.demo){ location.href = location.pathname; return; }
  await _logOutOrig();
  if(uidOut && lsGet('threadwell-temp-uid', '') === uidOut) await finishTempCleanup(uidOut);
  try{ Object.keys(localStorage).filter(k => /^sb-.*-auth-token/.test(k)).forEach(k => localStorage.removeItem(k)); }catch(e){}
  OFF.setStatus('idle'); updatePill(); renderOfflineHint();
};
const _deleteAccountOrig = deleteAccount;
deleteAccount = async function(){
  if(!navigator.onLine){ alert('Deleting your account needs an internet connection.'); return; }
  const uid = currentUserId; OFF.skipLogoutChecks = true;
  try{ await _deleteAccountOrig(); }finally{ OFF.skipLogoutChecks = false; }
  if(!currentUserId && uid && OFF.ok) await OFF.wipeUser(uid);
};
const _unlockInfoOrig = unlockInfo;
unlockInfo = async function(){
  if(navigator.onLine && await OFF.reachable()) return _unlockInfoOrig();
  const pw = document.getElementById('infoPw').value, err = document.getElementById('infoPwErr'); err.textContent = '';
  if(!pw){ err.textContent = 'Enter your password.'; return; }
  const acct = OFF.ok ? await OFF.get('accounts', currentUserId) : null;
  if(!acct || !acct.verifier){ err.textContent = 'Connect to the internet to unlock this section.'; return; }
  const r = await OFF.offlineVerify(acct.username, pw);
  if(r.error === 'locked'){ err.textContent = 'Too many tries. Wait ' + r.wait + ' seconds.'; return; }
  if(!r.ok){ err.textContent = 'That password is not correct.'; return; }
  document.getElementById('infoPw').value = ''; await fillPatientInfo();
  document.getElementById('infoLock').style.display = 'none'; document.getElementById('infoOpen').style.display = 'block';
};

/* ----- app-lock PIN: stored only as a salted PBKDF2 hash; old SHA-256 PINs upgrade automatically ----- */
const hexOf = u8 => Array.from(u8).map(b => b.toString(16).padStart(2, '0')).join('');
async function legacyHashPin(pin){
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(lsGet('threadwell-pin-salt', '') + ':' + pin)); return hexOf(new Uint8Array(buf));
}
hashPin = async function(pin){
  if(!(window.crypto && crypto.subtle)) throw new Error('unsupported');
  const salt = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  storageSet('threadwell-pin-salt2', salt);
  return 'p1$' + await OFF.pbkdf2(pin, salt, 150000);
};
async function checkPin(pin){
  const stored = lsGet('threadwell-pin', ''); if(!stored) return false;
  try{
    if(stored.startsWith('p1$')) return (await OFF.pbkdf2(pin, lsGet('threadwell-pin-salt2', ''), 150000)) === stored.slice(3);
    if(await legacyHashPin(pin) === stored){ storageSet('threadwell-pin', await hashPin(pin)); return true; }
  }catch(e){}
  return false;
}
unlockApp = async function(){
  const v = document.getElementById('lockPin').value;
  if(await checkPin(v)){ pinFails = 0; document.getElementById('lockOverlay').classList.add('hidden'); return; }
  pinFails++; document.getElementById('lockErr').textContent = pinFails >= 5 ? 'Too many tries. Use "Forgot PIN? Log out".' : 'Wrong PIN.'; document.getElementById('lockPin').value = '';
};

/* ----- photos: captured offline, cached for offline viewing, uploaded when online ----- */
const objUrls = new Map();
const objUrl = (key, blob) => { if(!objUrls.has(key)) objUrls.set(key, URL.createObjectURL(blob)); return objUrls.get(key); };
resolvePhotoUrl = async function(ref){
  if(!ref.startsWith('sb:')) return ref;
  const path = ref.slice(3);
  if(OFF.ok){ try{ const rec = await OFF.getPhoto(currentUserId, path); if(rec && rec.blob) return objUrl(path, rec.blob); }catch(e){} }
  if(navigator.onLine && OFF.ok){ try{ const blob = await OFF.fetchPhotoBlob(currentUserId, path); if(blob){ await OFF.putPhoto(currentUserId, path, blob, false); return objUrl(path, blob); } }catch(e){} }
  return '';
};
const _handlePhotoOrig = handlePhoto;
handlePhoto = function(ev){
  if(!OFF.ok) return _handlePhotoOrig(ev);
  const file = ev.target.files[0]; if(!file) return;
  const targetDate = viewingDate, uidAtPick = currentUserId;
  const img = new Image(), reader = new FileReader();
  reader.onload = e => {
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = img.width * scale; canvas.height = img.height * scale;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(async blob => {
        if(!blob){ alert('Could not process that image.'); return; }
        if(currentUserId !== uidAtPick) return;
        const path = uidAtPick + '/' + targetDate + '-' + uid() + '.jpg';
        try{ await OFF.putPhoto(uidAtPick, path, blob, true); }catch(e){ alert('Could not save the photo on this device.'); return; }
        ensureLog(targetDate).photos.push('sb:' + path);
        renderNotePhotos(); scheduleAutosave();
      }, 'image/jpeg', 0.8);
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file); ev.target.value = '';
};
removePhoto = async function(i){
  const ref = ensureLog(viewingDate).photos.splice(i, 1)[0];
  renderNotePhotos(); scheduleAutosave();
  if(ref && ref.startsWith('sb:') && OFF.ok){ const path = ref.slice(3); try{ await OFF.delPhoto(currentUserId, path); await OFF.queueDelete(currentUserId, path); }catch(e){} OFF.syncSoon(); }
};

/* ----- password-protected backups and encryption status ----- */
const BK_FMT = 'my-care-timeline-encrypted-v1';
const u8b64 = u => { let s = ''; for(let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const b64u8 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
async function bkKey(pw, salt, iters, usage){
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iters }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}
async function bkEncrypt(obj, pw){
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iters = 600000;
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await bkKey(pw, salt, iters, 'encrypt'), new TextEncoder().encode(JSON.stringify(obj))));
  return { format: BK_FMT, app: 'Beyond Today', kdf: 'PBKDF2-SHA256', iters, salt: u8b64(salt), iv: u8b64(iv), ct: u8b64(ct) };
}
async function bkDecrypt(env, pw){
  const iters = Number(env.iters); if(!(iters >= 100000 && iters <= 5000000)) throw new Error('bad file');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64u8(env.iv) }, await bkKey(pw, b64u8(env.salt), iters, 'decrypt'), b64u8(env.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}
function askPassword(title, sub, confirmField){
  return new Promise(res => {
    const $ = id => document.getElementById(id);
    $('bkPwTitle').textContent = title; $('bkPwSub').textContent = sub; $('bkPw1').value = ''; $('bkPw2').value = ''; $('bkPwErr').textContent = '';
    $('bkPw2').style.display = confirmField ? 'block' : 'none';
    const close = v => { $('bkPwOverlay').classList.add('hidden'); $('bkPw1').value = ''; $('bkPw2').value = ''; res(v); };
    $('bkPwOk').onclick = () => {
      const a = $('bkPw1').value;
      if(confirmField){
        if(a.length < 8){ $('bkPwErr').textContent = 'Use at least 8 characters.'; return; }
        if(a !== $('bkPw2').value){ $('bkPwErr').textContent = 'The two passwords do not match.'; return; }
      } else if(!a){ $('bkPwErr').textContent = 'Enter the backup password.'; return; }
      close(a);
    };
    $('bkPwCancel').onclick = () => close(null);
    $('bkPwOverlay').classList.remove('hidden'); $('bkPw1').focus();
  });
}
async function exportEncryptedBackup(){
  if(!(window.crypto && crypto.subtle)){ alert('This browser cannot encrypt backups.'); return; }
  const pw = await askPassword('Protect this backup', 'Choose a password for the backup file. We cannot recover it. If you forget it, the backup cannot be opened.', true);
  if(!pw) return;
  try{ downloadJson(await bkEncrypt(await buildBackup(), pw), 'my-care-timeline-encrypted-backup-' + todayStr() + '.json'); showToast('Password-protected backup saved'); }
  catch(e){ console.error(e); alert('Could not create the backup.'); }
}
async function decryptBackupPrompt(env){
  for(let i = 0; i < 3; i++){
    const pw = await askPassword('Backup password', 'This backup is password-protected. Enter the password you chose when you exported it.', false);
    if(!pw) return null;
    try{ return await bkDecrypt(env, pw); }catch(e){ if(i < 2) showToast('Wrong password. Try again.'); }
  }
  alert('That password did not open the backup.'); return null;
}
async function refreshEncStatus(){
  const el = document.getElementById('encStatus'); if(!el) return;
  let on = false; try{ on = OFF.ok && await OFF.encrypted(); }catch(e){}
  el.textContent = on ? 'Data saved on this device is encrypted. Plain backups (JSON, CSV) are not, so keep them private or use a password-protected backup.' : 'This browser could not encrypt data on this device. Use password-protected backups and keep exported files private.';
}
/* ----- backup and restore (merge by default; a snapshot is kept first) ----- */
const blobToDataUrl = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const dataUrlToBlob = async d => (await fetch(d)).blob();
async function buildBackup(){
  const photos = {};
  if(OFF.ok){
    const refs = new Set(); Object.values(state.logs || {}).forEach(l => (l.photos || []).forEach(p => { if(typeof p === 'string' && p.startsWith('sb:')) refs.add(p); }));
    for(const ref of refs){
      try{
        let rec = await OFF.getPhoto(currentUserId, ref.slice(3)), blob = rec && rec.blob;
        if(!blob && navigator.onLine) blob = await OFF.fetchPhotoBlob(currentUserId, ref.slice(3));
        if(blob) photos[ref] = await blobToDataUrl(blob);
      }catch(e){}
    }
  }
  return { format: 'threadwell-backup-v2', app: 'Beyond Today', exportedAt: new Date().toISOString(), username: currentUser, profile: await getProfile(), tracking: state, photos };
}
exportData = async function(){ downloadJson(await buildBackup(), 'threadwell-backup-' + currentUser + '-' + todayStr() + '.json'); };
{ const _ex = exportData; exportData = async function(){ const r = await _ex.apply(this, arguments); try{ localStorage.setItem('mct-backup-last', new Date().toISOString()); }catch(e){} return r; }; }
exportFullBackup = exportData;
async function adoptPhotos(st, photoMap){
  for(const ds of Object.keys(st.logs || {})){
    const log = st.logs[ds]; if(!Array.isArray(log.photos)) continue; const out = [];
    for(const ref of log.photos){
      if(typeof ref !== 'string') continue;
      try{
        if(ref.startsWith('data:image/')){ const path = currentUserId + '/' + ds + '-' + uid() + '.jpg'; await OFF.putPhoto(currentUserId, path, await dataUrlToBlob(ref), true); out.push('sb:' + path); }
        else if(ref.startsWith('sb:') && ref.slice(3).startsWith(currentUserId + '/')){ if(photoMap[ref]) await OFF.putPhoto(currentUserId, ref.slice(3), await dataUrlToBlob(photoMap[ref]), true); out.push(ref); }
        else if(ref.startsWith('sb:') && photoMap[ref]){ const path = currentUserId + '/' + ds + '-' + uid() + '.jpg'; await OFF.putPhoto(currentUserId, path, await dataUrlToBlob(photoMap[ref]), true); out.push('sb:' + path); }
      }catch(e){ console.error('photo skipped', e); }
    }
    log.photos = out;
  }
}
function cleanIncoming(t){
  const conditions = (Array.isArray(t.conditions) ? t.conditions : []).filter(c => c && typeof c.id === 'string' && typeof c.name === 'string').map(c => ({ id: c.id, name: c.name.slice(0, 40), symptoms: Array.isArray(c.symptoms) ? c.symptoms.filter(x => typeof x === 'string').slice(0, 60) : [] }));
  const meds = (Array.isArray(t.meds) ? t.meds : []).filter(m => m && typeof m.id === 'string' && typeof m.name === 'string').map(m => ({ id: m.id, name: m.name.slice(0, 60), time: typeof m.time === 'string' ? m.time : 'Morning', dose: m.dose, refill: m.refill, left: m.left, per: m.per }));
  const arr = k => (Array.isArray(t[k]) ? t[k].filter(x => x && typeof x.id === 'string') : []);
  return { conditions, activeCondition: (conditions.find(c => c.id === t.activeCondition) || conditions[0] || {}).id || null, meds, logs: JSON.parse(JSON.stringify(t.logs || {})), quietHours: !!t.quietHours, episodes: arr('episodes'), events: arr('events'), experiments: arr('experiments'), activities: arr('activities'), meals: arr('meals'), visitQs: arr('visitQs'), spoonBudget: Number(t.spoonBudget) || 10, opts: t.opts, wx: t.wx, calGoal: Number(t.calGoal) || 0, stepGoal: Number(t.stepGoal) || 0, appointments: arr('appointments'), medicalId: (t.medicalId && typeof t.medicalId === 'object') ? t.medicalId : undefined, reportQuestions: typeof t.reportQuestions === 'string' ? t.reportQuestions.slice(0, 1000) : '' };
}
importBackup = async function(ev){
  const f = ev.target.files[0]; ev.target.value = ''; if(!f) return;
  if(f.size > 80e6){ alert('That file is too large to be a Beyond Today backup.'); return; }
  let obj; try{ obj = JSON.parse(await f.text()); }catch(e){ alert('That does not look like a Beyond Today backup file.'); return; }
  if(obj && obj.format === BK_FMT){ obj = await decryptBackupPrompt(obj); if(!obj) return; }
  const t = obj && (obj.tracking || obj.your_tracking || obj.state || obj);
  if(!t || typeof t !== 'object' || !Array.isArray(t.conditions) || !t.logs || typeof t.logs !== 'object' || Array.isArray(t.logs)){ alert('That file is not a Beyond Today backup.'); return; }
  const incoming = cleanIncoming(t); const n = Object.keys(incoming.logs).length;
  let mode = 'merge';
  if(!(await confirmDialog('Add ' + n + ' logged days, ' + incoming.conditions.length + ' conditions and ' + incoming.meds.length + ' medications from this backup to your current data? Nothing you have now is deleted. (Choose No for the replace option.)'))){
    if(!(await confirmDialog('Replace everything currently in your account with this backup instead? A snapshot of your current data is saved first so you can go back.', true))) return;
    mode = 'replace';
  }
  if(OFF.ok){ await OFF.snapshot(currentUserId, 'before restoring a backup', state); await adoptPhotos(incoming, (obj && obj.photos && typeof obj.photos === 'object') ? obj.photos : {}); }
  state = sanitizeState(mode === 'merge' ? OFF.merge3({}, state, incoming, 'remote').merged : incoming);
  if(!state.activeCondition && state.conditions.length) state.activeCondition = state.conditions[0].id;
  await persist(); render(); closeAccount();
  showToast(mode === 'merge' ? 'Backup added' : 'Backup restored');
};
async function renderSnapshots(){
  const el = document.getElementById('snapshotList'); if(!el) return;
  const list = OFF.ok && currentUserId ? await OFF.listSnapshots(currentUserId) : [];
  el.innerHTML = list.length ? list.map(s => '<div class="li"><span>' + new Date(s.ts).toLocaleString() + '<br><small style="color:var(--ink-faint)">' + escapeHtml(s.reason) + '</small></span><button class="ghost" style="width:auto;padding:8px 14px;" onclick="restoreSnapshot(' + s.ts + ')">Restore</button></div>').join('') : '<div class="neutral">None yet.</div>';
}
async function restoreSnapshot(ts){
  const s = (await OFF.listSnapshots(currentUserId)).find(x => x.ts === ts); if(!s) return;
  if(!(await confirmDialog('Go back to this copy? Your current data is saved as a new snapshot first.', true))) return;
  await OFF.snapshot(currentUserId, 'before going back to an earlier copy', state);
  state = sanitizeState(OFF.clone(s.state)); await persist(); render(); closeAccount(); showToast('Restored');
}
const _showSetPaneOrig = showSetPane;
showSetPane = function(name){ _showSetPaneOrig(name); if(name === 'data'){ renderSnapshots(); renderSyncInfo(); renderAhAuto(); } };
const _showToastOrig = showToast;
showToast = function(m){ _showToastOrig(OFF.demo && m === 'Saved ✓' ? 'Demo mode: nothing is saved' : (m === 'Saved ✓' && (!navigator.onLine || OFF.status === 'offline') ? 'Saved on this device ✓' : m)); };

/* ----- import from the old offline-only version on this device (merged, never overwritten) ----- */
async function readLegacy(){
  try{
    if(!indexedDB.databases) return null;
    if(!(await indexedDB.databases()).some(d => d.name === 'PersonalHealthOffline')) return null;
    const db = await new Promise((res, rej) => { const r = indexedDB.open('PersonalHealthOffline'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    if(!db.objectStoreNames.contains('records')){ db.close(); return null; }
    const val = await new Promise(res => { const q = db.transaction('records').objectStore('records').get('tracking'); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
    db.close(); return val || null;
  }catch(e){ return null; }
}
async function offerLegacyImport(manual){
  const uid = currentUserId; if(!uid || !OFF.ok) return;
  if(!manual && await OFF.get('meta', 'legacyDone:' + uid)) return;
  const leg = await readLegacy();
  if(!leg || !leg.logs || !Object.keys(leg.logs).length){ if(manual) alert('No data from the offline version was found on this device.'); return; }
  if(!(await confirmDialog('Found ' + Object.keys(leg.logs).length + ' logged days saved by the offline version of this app on this device. Add them to this account? They are merged in, and nothing you have now is overwritten.'))){ await OFF.put('meta', 'legacyDone:' + uid, 'declined'); return; }
  await OFF.snapshot(uid, 'before importing offline-version data', state);
  const incoming = cleanIncoming(leg); await adoptPhotos(incoming, {});
  state = sanitizeState(OFF.merge3({}, state, incoming, 'local').merged);
  if(!state.activeCondition && state.conditions.length) state.activeCondition = state.conditions[0].id;
  await persist(); render(); await OFF.put('meta', 'legacyDone:' + uid, 'imported'); showToast('Offline data added');
}

/* ----- lock timer and "stay signed in" ----- */
const LOCK_CHOICES = [['now', 'Immediately', 0], ['60', '1 minute', 60000], ['300', '5 minutes', 300000], ['900', '15 minutes', 900000]];
function lockAfterIdx(){ const v = lsGet('threadwell-lock-after', '60'); const i = LOCK_CHOICES.findIndex(c => c[0] === v); return i < 0 ? 1 : i; }
function lockAfterMs(){ return LOCK_CHOICES[lockAfterIdx()][2]; }
function cycleLockAfter(){ storageSet('threadwell-lock-after', LOCK_CHOICES[(lockAfterIdx() + 1) % LOCK_CHOICES.length][0]); renderPrefLabels(); }
const _renderPrefLabelsOrig = renderPrefLabels;
renderPrefLabels = function(){ _renderPrefLabelsOrig(); const e = document.getElementById('lockAfterLabel'); if(e) e.textContent = LOCK_CHOICES[lockAfterIdx()][1]; };
function clearTempFlags(){ storageSet('threadwell-temp-uid', ''); storageSet('threadwell-temp-alive', ''); try{ sessionStorage.removeItem('threadwell-temp'); }catch(e){} }
function applyStayChoice(){
  const box = document.getElementById('staySignedIn'); const stay = !box || box.checked;
  storageSet('threadwell-stay', stay ? '1' : '0');
  if(stay){ if(lsGet('threadwell-temp-uid', '') === currentUserId) clearTempFlags(); return true; }
  storageSet('threadwell-temp-uid', currentUserId); storageSet('threadwell-temp-alive', String(Date.now()));
  try{ sessionStorage.setItem('threadwell-temp', '1'); }catch(e){}
  return false;
}
async function finishTempCleanup(uid){
  try{
    if(OFF.ok){
      const acct = await OFF.get('accounts', uid);
      const dirty = await OFF.isDirty(uid);
      if(!dirty && !(acct && acct.verifier)) await OFF.wipeUser(uid);   // a device that already remembers this account keeps its copy
      clearTempFlags(); storageSet('threadwell-last-user', '');
      return { kept: dirty };
    }
  }catch(e){ console.error(e); }
  clearTempFlags(); return { kept: true };
}
async function endTempSessionIfNeeded(){
  const uid = lsGet('threadwell-temp-uid', ''); if(!uid) return null;
  let alive = false; try{ alive = sessionStorage.getItem('threadwell-temp') === '1'; }catch(e){}
  if(alive) return null;                                              // this tab is still the same visit
  if(Date.now() - (Number(lsGet('threadwell-temp-alive', '0')) || 0) < 20000) return null;   // another tab is still open
  try{
    if(OFF.ok && navigator.onLine){
      const rec = await OFF.getRec(uid);
      if(rec && rec.dirty){ currentUserId = uid; state = sanitizeState(OFF.clone(rec.state)); await Promise.race([OFF.syncNow(), new Promise(r => setTimeout(r, 8000))]); }
    }
  }catch(e){ console.error(e); }
  const res = await finishTempCleanup(uid);
  currentUserId = null; try{ state = emptyState(); }catch(e){}
  try{ await supabaseClient.auth.signOut(); }catch(e){}
  try{ Object.keys(localStorage).filter(k => /^sb-.*-auth-token/.test(k)).forEach(k => localStorage.removeItem(k)); }catch(e){}
  OFF.setStatus('idle'); return res;
}

/* ---------- wearable import, pacing ceiling, weekly review, readiness drivers ---------- */
function parseCsv(t){
  const rows = []; let row = [], f = '', q = false;
  for(let i = 0; i < t.length; i++){
    const c = t[i];
    if(q){ if(c === '"'){ if(t[i + 1] === '"'){ f += '"'; i++; } else q = false; } else f += c; }
    else if(c === '"') q = true;
    else if(c === ','){ row.push(f); f = ''; }
    else if(c === '\n' || c === '\r'){ if(c === '\r' && t[i + 1] === '\n') i++; row.push(f); f = ''; if(row.length > 1 || row[0] !== '') rows.push(row); row = []; }
    else f += c;
  }
  if(f !== '' || row.length){ row.push(f); rows.push(row); }
  return rows;
}
const normH = h => String(h).toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
function mapColumns(header){
  const H = header.map(normH), find = (...pats) => { for(const p of pats){ const i = H.findIndex(h => p.test(h)); if(i >= 0) return i; } return -1; };
  return { date: find(/^wake onset/, /^wake time/, /^cycle start/, /^(date|day)$/, /date/, /^start/),
    hr: find(/resting heart rate/, /^rhr/, /^resting hr/), hrv: find(/heart rate variability/, /^hrv/),
    sleepMin: find(/asleep duration/, /minutes asleep/, /sleep duration.*min/, /time asleep.*min/),
    sleepH: find(/hours? (of )?sleep/, /sleep.*hours?/, /sleep duration.*\bh\b/, /^sleep$/) };
}
function parseDateStr(v){
  v = String(v || '').trim(); let m;
  if((m = v.match(/^(\d{4})-(\d{2})-(\d{2})/))) return m[1] + '-' + m[2] + '-' + m[3];
  if((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
  const d = new Date(v); return isNaN(d) ? null : toDs(d);
}
function csvToDays(text){
  const rows = parseCsv(text); if(rows.length < 2) return { error: 'That file has no rows.' };
  const col = mapColumns(rows[0]); if(col.date < 0) return { error: 'No date column found.' };
  if(col.hr < 0 && col.hrv < 0 && col.sleepMin < 0 && col.sleepH < 0) return { error: 'No resting heart rate, HRV, or sleep columns found.' };
  const days = {};
  rows.slice(1).forEach(r => {
    const ds = parseDateStr(r[col.date]); if(!ds) return; const d = days[ds] = days[ds] || { hr: [], hrv: [], sleep: null };
    const num = i => i >= 0 ? parseFloat(r[i]) : NaN;
    const hr = num(col.hr), hv = num(col.hrv); let sl = col.sleepMin >= 0 ? num(col.sleepMin) / 60 : num(col.sleepH);
    if(hr >= 25 && hr <= 220) d.hr.push(hr); if(hv >= 1 && hv <= 400) d.hrv.push(hv);
    if(sl >= 0.5 && sl <= 16) d.sleep = Math.max(d.sleep || 0, sl);
  });
  return { days };
}
function makeAppleParser(){
  const days = {}; let buf = '';
  const day = ds => days[ds] = days[ds] || { hr: [], hrv: [], sleep: null };
  const attr = (tag, k) => { const m = tag.match(new RegExp('\\b' + k + '="([^"]*)"')); return m ? m[1] : ''; };
  const handle = seg => {
    (seg.match(/<Record\b[^>]*>/g) || []).forEach(tag => {
      const type = attr(tag, 'type');
      if(type === 'HKQuantityTypeIdentifierRestingHeartRate'){ const v = parseFloat(attr(tag, 'value')); if(v >= 25 && v <= 220) day(attr(tag, 'startDate').slice(0, 10)).hr.push(v); }
      else if(type === 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN'){ const v = parseFloat(attr(tag, 'value')); if(v >= 1 && v <= 400) day(attr(tag, 'startDate').slice(0, 10)).hrv.push(v); }
      else if(type === 'HKCategoryTypeIdentifierSleepAnalysis' && /Asleep/.test(attr(tag, 'value'))){
        const a = attr(tag, 'startDate'), b = attr(tag, 'endDate'); const hrs = (new Date(b.replace(' ', 'T').replace(' ', '')) - new Date(a.replace(' ', 'T').replace(' ', ''))) / 36e5;
        if(hrs > 0 && hrs < 16){ const d = day(b.slice(0, 10)); d.sleepSum = (d.sleepSum || 0) + hrs; d.sleep = d.sleepSum; }
      }
    });
  };
  return { feed(t){ buf += t; const i = buf.lastIndexOf('<Record'); if(i > 0){ handle(buf.slice(0, i)); buf = buf.slice(i); } }, end(){ handle(buf); buf = ''; Object.keys(days).forEach(k => { delete days[k].sleepSum; if(days[k].sleep !== null && (days[k].sleep < 0.5 || days[k].sleep > 16)) days[k].sleep = null; }); return { days }; } };
}
async function importWearable(ev){
  const f = ev.target.files[0]; ev.target.value = ''; if(!f) return;
  let res;
  try{
    if(/\.xml$/i.test(f.name)){
      const p = makeAppleParser(), dec = new TextDecoder(), size = 8 * 1024 * 1024;
      for(let off = 0; off < f.size; off += size){ p.feed(dec.decode(await f.slice(off, off + size).arrayBuffer(), { stream: true })); showToast('Reading… ' + Math.min(99, Math.round(off / f.size * 100)) + '%'); await new Promise(r => setTimeout(r, 0)); }
      res = p.end();
    } else { if(f.size > 60e6){ alert('That file is too large.'); return; } res = csvToDays(await f.text()); }
  }catch(e){ console.error(e); alert('Could not read that file.'); return; }
  if(res.error){ alert(res.error); return; }
  const dates = Object.keys(res.days).filter(ds => { const d = res.days[ds]; return d.hr.length || d.hrv.length || d.sleep; }).sort();
  if(!dates.length){ alert('No usable heart rate, HRV, or sleep values were found.'); return; }
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  let nHr = 0, nHv = 0, nSl = 0;
  const plan = dates.map(ds => { const d = res.days[ds], l = state.logs[ds]; const m = l && l.measures || {};
    const o = { ds, hr: d.hr.length && m.hr === undefined ? Math.round(avg(d.hr)) : null, hrv: d.hrv.length && m.hrv === undefined ? Math.round(avg(d.hrv) * 10) / 10 : null, sleep: d.sleep && !(l && hasSleep(l) && l.sleepLogged === true) ? Math.round(d.sleep * 10) / 10 : null };
    if(o.hr !== null) nHr++; if(o.hrv !== null) nHv++; if(o.sleep !== null) nSl++; return o; });
  if(!(nHr + nHv + nSl)){ alert('Every day in that file already has these values, so nothing was added.'); return; }
  if(!(await confirmDialog('Found ' + dates.length + ' days (' + dates[0] + ' to ' + dates[dates.length - 1] + '). Add resting heart rate for ' + nHr + ' days, HRV for ' + nHv + ' days, and sleep for ' + nSl + ' days? Anything you already entered is left as it is.'))) return;
  if(OFF.ok) await OFF.snapshot(currentUserId, 'before importing wearable data', state);
  plan.forEach(o => {
    if(o.hr === null && o.hrv === null && o.sleep === null) return;
    const l = state.logs[o.ds] || (state.logs[o.ds] = Object.assign(defaultLogShape(), { touched: {}, sleepLogged: false }));
    if(!l.measures) l.measures = {};
    if(o.hr !== null) l.measures.hr = o.hr; if(o.hrv !== null) l.measures.hrv = o.hrv;
    if(o.sleep !== null){ l.sleep = o.sleep; l.sleepLogged = true; l.sleepSource = 'device'; }
  });
  await persist(); render(); closeAccount(); showToast('Wearable data added');
}

const pacingOn = () => lsGet('threadwell-ceiling', '1') !== '0';
function togglePacing(){ storageSet('threadwell-ceiling', pacingOn() ? '0' : '1'); renderPrefLabels(); renderHome(); }
const _renderPrefLabelsFour = renderPrefLabels;
renderPrefLabels = function(){ _renderPrefLabelsFour(); const e = document.getElementById('pacingLabel'); if(e) e.textContent = pacingOn() ? 'On' : 'Off'; };
function paceWorse(){
  const hi = [], lo = [];
  Object.keys(state.logs).forEach(ds => { const nx = gateLog(state.logs[addDays(ds, 1)]); if(!nx || (!state.logs[ds] && !actsOn(ds).length)) return; const e = effortScore(ds); if(e >= 60) hi.push(nx); else if(e < 30) lo.push(nx); });
  if(hi.length < 3 || lo.length < 3) return false;
  const avg = (a, k) => { const v = a.map(l => tv(l, k)).filter(x => x !== null); return v.length ? v.reduce((p, q) => p + q, 0) / v.length : null; };
  const pa = avg(hi, 'pain'), pb = avg(lo, 'pain'), ea = avg(hi, 'energy'), eb = avg(lo, 'energy');
  return (pa !== null && pb !== null && pa - pb >= 0.8) || (ea !== null && eb !== null && eb - ea >= 0.8);
}
function ceilingToday(){
  const rd = readiness(todayStr()); if(rd === null) return null;
  let c = Math.round(20 + 0.6 * rd); if(paceWorse()) c -= 10;
  return Math.max(15, Math.min(85, c));
}
const _renderScoreCardBase = renderScoreCard;
renderScoreCard = function(){
  _renderScoreCardBase();
  const el = document.getElementById('scoreCard'); if(!el || !pacingOn()) return;
  const c = ceilingToday(); if(c === null) return;
  const eff = effortScore(todayStr());
  el.insertAdjacentHTML('beforeend', '<div class="ceil"><b>Suggested effort ceiling today: ' + c + '</b> (' + effortBand(c).toLowerCase() + '). So far: ' + eff + '.' + (eff > c ? ' You are past it. Rest may help.' : '') + (paceWorse() ? ' Your entries show tougher days after hard effort.' : '') + '<br><small style="opacity:.8">A gentle guide from your own patterns, not medical advice. Ask your care team about activity limits.</small></div>');
};
function weekStats(endDs){
  const out = { n: 0, pain: [], energy: [], mood: [], sleep: [], ready: [], effort: [], adh: [], trig: {}, eps: 0, best: null, hard: null };
  for(let i = 0; i < 7; i++){
    const ds = addDays(endDs, -i), l = state.logs[ds], g = gateLog(l);
    const sl = l ? sleepScoreOf(l) : null; if(sl !== null) out.sleep.push(sl);
    const rd = readiness(ds); if(rd !== null) out.ready.push(rd);
    const e = effortScore(ds); if(e) out.effort.push(e);
    if(!g) continue; out.n++;
    ['pain', 'energy', 'mood'].forEach(k => { const v = tv(g, k); if(v !== null) out[k].push(v); });
    if(state.meds.length) out.adh.push((g.medsOn || []).length / state.meds.length);
    (g.triggers || []).forEach(t => out.trig[t] = (out.trig[t] || 0) + 1);
    const p = tv(g, 'pain'); if(p !== null){ if(!out.best || p < out.best[1]) out.best = [ds, p]; if(!out.hard || p > out.hard[1]) out.hard = [ds, p]; }
  }
  out.eps = state.episodes.filter(e => e.date <= endDs && e.date > addDays(endDs, -7)).length; return out;
}
function renderWeeklyReview(){
  const el = document.getElementById('weekReview'); if(!el) return; ensureExtras();
  const t = todayStr(), a = weekStats(t), b = weekStats(addDays(t, -7));
  if(a.n < 3){ el.innerHTML = '<div class="neutral">Log at least 3 days this week to see your review.</div>'; return; }
  const avg = x => x.length ? x.reduce((p, q) => p + q, 0) / x.length : null;
  const row = (label, x, y, dec, lowerBetter, unit, neutral) => { const u = avg(x), v = avg(y); if(u === null) return ''; const dl = v === null ? null : (u - v);
    const flat = dl === null || Math.abs(dl) < (dec ? 0.05 : 0.5);
    const good = !flat && !neutral && ((dl < 0) === !!lowerBetter), bad = !flat && !neutral && !good;
    const txt = dl === null ? 'no data last week' : flat ? 'about the same' : (dl > 0 ? '▲ ' : '▼ ') + Math.abs(dl).toFixed(dec) + (unit || '') + ' vs last week';
    return '<div class="ins-tile"><span>' + label + '</span><b>' + u.toFixed(dec) + (unit || '') + '</b><small class="' + (flat || neutral ? 't-flat' : good ? 't-good' : 't-bad') + '">' + txt + '</small></div>'; };
  const trig = Object.entries(a.trig).sort((p, q) => q[1] - p[1]).slice(0, 3).map(([k, c]) => escapeHtml(k) + ' (' + c + ' days)').join(', ');
  el.innerHTML = '<div class="sub" style="margin:0 0 12px;">Last 7 days (' + a.n + ' days logged) compared with the 7 before.</div><div class="ins-tiles">'
    + row('Pain', a.pain, b.pain, 1, true) + row('Energy', a.energy, b.energy, 1) + row('Mood', a.mood, b.mood, 1)
    + row('Sleep score', a.sleep, b.sleep, 0) + row('Readiness', a.ready, b.ready, 0) + row('Effort', a.effort, b.effort, 0, false, '', true)
    + (a.adh.length ? row('Meds taken', a.adh.map(x => x * 100), b.adh.map(x => x * 100), 0, false, '%') : '') + '</div>'
    + (a.eps ? '<div class="wk-row"><span>Rough moments</span><span><b>' + a.eps + '</b></span></div>' : '')
    + (trig ? '<div class="wk-row"><span>Most noted triggers</span><span><small>' + trig + '</small></span></div>' : '')
    + (a.best && a.hard && a.best[0] !== a.hard[0] ? '<div class="wk-row"><span>Easiest / hardest day</span><span><small>' + a.best[0].slice(5) + ' (pain ' + a.best[1] + ') / ' + a.hard[0].slice(5) + ' (pain ' + a.hard[1] + ')</small></span></div>' : '');
}
const _renderHomeFour = renderHome;
renderHome = function(){ _renderHomeFour(); renderWeeklyReview(); };
function journalFindings(){
  const rows = []; Object.keys(state.logs).forEach(ds => { const r = readiness(ds); if(r !== null) rows.push({ ds, r, l: state.logs[ds] }); });
  const avg = a => a.reduce((p, q) => p + q.r, 0) / a.length, out = [];
  const test = (label, has) => { const w = rows.filter(x => has(x.l)), wo = rows.filter(x => !has(x.l)); if(w.length >= 4 && wo.length >= 4){ const d = avg(w) - avg(wo); if(Math.abs(d) >= 8) out.push({ label, d, a: avg(w), b: avg(wo), n: w.length }); } };
  TRIGGERS.forEach(t => test(t, l => (l.triggers || []).indexOf(t) >= 0));
  state.meds.forEach(m => test('Taking ' + m.name, l => (l.medsOn || []).indexOf(m.id) >= 0));
  return out.sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 6);
}
function renderJournalCard(){
  const el = document.getElementById('journalBox'); if(!el) return;
  const f = journalFindings();
  el.innerHTML = f.length ? f.map(x => '<div class="mrow"><b>' + escapeHtml(x.label) + '</b> <small>' + (x.d < 0 ? 'lower' : 'higher') + ' readiness by ' + Math.abs(Math.round(x.d)) + ' points</small><br><small>Averages ' + Math.round(x.a) + ' on the ' + x.n + ' days you noted it, versus ' + Math.round(x.b) + ' on other days.</small></div>').join('')
    : '<div class="neutral">Note triggers on the Log screen and add sleep or check-ins. After a few weeks, what lines up with higher or lower readiness shows up here.</div>';
}

function pearson(a, b){
  const n = a.length; if(n < 3) return null;
  const ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n; let sab = 0, saa = 0, sbb = 0;
  for(let i = 0; i < n; i++){ sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : null;
}


/* ---------- heart rate: typed readings, 15-second pulse count, saving a Bluetooth session ---------- */
const HR_KINDS = { rest: 'Resting', active: 'After activity', other: 'Other' };
function hrNowTime(){ if(viewingDate !== todayStr()) return ''; const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function addHrReading(bpm, kind){
  bpm = Math.round(Number(bpm)); if(!(bpm >= 30 && bpm <= 230)) return false;
  const l = ensureLog(viewingDate); if(!Array.isArray(l.hrReadings)) l.hrReadings = [];
  l.hrReadings.push({ t: hrNowTime(), bpm, kind: HR_KINDS[kind] ? kind : 'other' }); if(l.hrReadings.length > 50) l.hrReadings.shift();
  if(kind === 'rest'){ if(!l.measures) l.measures = {}; l.measures.hr = bpm; }
  scheduleAutosave(); renderHrList(); try{ render(); }catch(e){} return true;
}
function saveHrManual(){
  const inp = document.getElementById('hrManual'), kind = document.getElementById('hrKind').value;
  if(!addHrReading(inp.value, kind)){ alert('Enter a heart rate between 30 and 230 beats per minute.'); return; }
  inp.value = ''; showToast('Heart rate saved ✓');
}
function delHr(i){ const l = state.logs[viewingDate]; if(!l || !Array.isArray(l.hrReadings)) return; l.hrReadings.splice(i, 1); if(!l.hrReadings.length) delete l.hrReadings; scheduleAutosave(); renderHrList(); }
function renderHrList(){
  const el = document.getElementById('hrList'); if(!el) return;
  const l = state.logs[viewingDate], list = (l && l.hrReadings) || [];
  if(!list.length){ el.innerHTML = ''; return; }
  const bpms = list.map(r => r.bpm);
  el.innerHTML = '<div class="sub" style="margin-top:10px;">' + (viewingDate === todayStr() ? 'Today' : 'This day') + ': ' + list.length + ' reading' + (list.length === 1 ? '' : 's') + ' · lowest ' + Math.min.apply(null, bpms) + ' · highest ' + Math.max.apply(null, bpms) + '</div>' +
    list.map((r, i) => '<div class="li"><span>' + (r.t ? r.t + ' · ' : '') + r.bpm + ' bpm · ' + HR_KINDS[r.kind] + '</span><button onclick="delHr(' + i + ')" aria-label="Delete reading">✕</button></div>').join('');
}
let PULSE = null;
function startPulse(){
  if(PULSE) return;
  const box = document.getElementById('pulseBox'), tap = document.getElementById('pulseTap'), msg = document.getElementById('pulseMsg');
  PULSE = { n: 0, left: 15 }; box.classList.remove('hidden'); tap.disabled = false; tap.textContent = 'Tap on every beat'; msg.textContent = 'Find your pulse on your wrist or neck, then tap once per beat. 15 s left.';
  document.getElementById('pulseBtn').disabled = true;
  PULSE.timer = setInterval(() => {
    PULSE.left--; if(PULSE.left > 0){ msg.textContent = PULSE.n + ' beat' + (PULSE.n === 1 ? '' : 's') + ' · ' + PULSE.left + ' s left'; return; }
    clearInterval(PULSE.timer); const n = PULSE.n; PULSE = null; tap.disabled = true; document.getElementById('pulseBtn').disabled = false;
    const bpm = n * 4;
    if(n >= 8 && bpm <= 230){ document.getElementById('hrManual').value = bpm; msg.textContent = n + ' beats in 15 s is about ' + bpm + ' bpm. It is filled in above. Pick what it was and tap Save reading.'; }
    else msg.textContent = 'Only ' + n + ' beats were counted, which is too few to trust. Try again.';
  }, 1000);
}
function pulseTap(){ if(PULSE){ PULSE.n++; document.getElementById('pulseMsg').textContent = PULSE.n + ' beat' + (PULSE.n === 1 ? '' : 's') + ' · ' + PULSE.left + ' s left'; } }
function saveHrSession(){
  if(!HR.vals.length){ showToast('No readings yet'); return; }
  const avg = Math.round(HR.vals.reduce((a, b) => a + b, 0) / HR.vals.length);
  if(addHrReading(avg, 'other')) showToast('Saved average ' + avg + ' bpm ✓');
}
const HK_WORKOUT = { Running: 'Run', Walking: 'Walk', Hiking: 'Walk', Cycling: 'Cycle', Swimming: 'Swim', Yoga: 'Yoga / stretching', Flexibility: 'Yoga / stretching', Pilates: 'Yoga / stretching', MindAndBody: 'Yoga / stretching', TraditionalStrengthTraining: 'Strength', FunctionalStrengthTraining: 'Strength' };
const HK_EFFORT = { Walk: 3, 'Yoga / stretching': 2, Run: 7, Cycle: 6, Swim: 6, Strength: 6 };
function hkWorkoutName(raw){ const k = String(raw || '').replace('HKWorkoutActivityType', ''); if(HK_WORKOUT[k]) return HK_WORKOUT[k]; const s = k.replace(/([a-z])([A-Z])/g, '$1 $2').trim(); return (s || 'Other').slice(0, 30); }

/* ---------- automatic Apple Health sync (iPhone Shortcut -> Supabase inbox -> merged here) ---------- */
const AH_URL = 'https://xebaboioiydakvjbqvhq.supabase.co/functions/v1/health-ingest';
async function renderAhAuto(token){
  const el = document.getElementById('ahAutoBox'); if(!el) return;
  if(isDemo()){ el.innerHTML = '<div class="neutral">Available when you are signed in to your own account.</div>'; return; }
  let st = null; try{ const r = await supabaseClient.rpc('health_status'); st = r.data; }catch(e){}
  if(!st){ el.innerHTML = '<div class="neutral">Could not check the sync status. Connect to the internet and try again.</div>'; return; }
  const when = t => t ? new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never';
  let html = '';
  if(st.connected){
    html += '<div class="neutral">Connected. Last data received: <b>' + escapeHtml(when(st.last_used_at)) + '</b>.</div>';
    html += '<button class="ghost" style="width:100%;margin-top:8px;" onclick="startAhAuto()">Make a new token (replaces the old one)</button>';
    html += '<button class="ghost" style="width:100%;margin-top:8px;" onclick="revokeAhAuto()">Disconnect automatic sync</button>';
  } else {
    html += '<button class="primary" style="width:100%;" onclick="startAhAuto()">Set up automatic sync</button>';
  }
  if(token){
    html += '<div class="neutral" style="margin-top:12px;"><b>Your token. It is shown only once.</b><br><code id="ahTok" style="word-break:break-all;user-select:all;">' + escapeHtml(token) + '</code>' +
      '<button class="ghost" style="width:100%;margin-top:8px;" onclick="copyAh(\'Bearer ' + token + '\')">Copy "Bearer …" header value</button>' +
      '<button class="ghost" style="width:100%;margin-top:8px;" onclick="copyAh(AH_URL)">Copy the address to send to</button></div>' +
      '<ol class="plain-list" style="margin-top:12px;">' +
      '<li>On your iPhone open <b>Shortcuts</b> → <b>Automation</b> → <b>+</b> → <b>Time of Day</b>. Pick about 11:30 PM, Daily, and <b>Run Immediately</b>. Choose <b>Create New Shortcut</b>.</li>' +
      '<li>Add <b>Find Health Samples</b> (type Steps, Start Date is today), then <b>Calculate Statistics</b> (Sum). Do the same for <b>Resting Heart Rate</b> (Average), <b>Heart Rate Variability</b> (Average) and <b>Workouts</b> (Sum of Duration in minutes).</li>' +
      '<li>For sleep from your Apple Watch: add <b>Find Health Samples</b> (type <b>Sleep Analysis</b>, End Date is today, Value is not <b>In Bed</b> and is not <b>Awake</b>), then <b>Calculate Statistics</b> (Sum). Hours, minutes or seconds all work.</li>' +
      '<li>Add <b>Format Date</b> on Current Date with a Custom format <b>yyyy-MM-dd</b>.</li>' +
      '<li>Add <b>Get Contents of URL</b>. URL: the address above. Method: <b>POST</b>. Header: <b>Authorization</b> = the "Bearer …" value. Request Body: <b>JSON</b> with these fields: <b>date</b> (the formatted date), <b>steps</b>, <b>rhr</b>, <b>hrv</b>, <b>workout_minutes</b> and <b>sleep</b> (the results). Leave out any you do not have.</li>' +
      '<li>Run the shortcut once by hand and allow Health access when asked. Then open this app. The numbers appear on their own.</li></ol>' +
      '<p class="note-hint">Menu names can differ a little between iOS versions. Treat your token like a password: anyone who has it can add numbers to your account. Make a new token if it leaks.</p>';
  }
  el.innerHTML = html;
}
async function copyAh(t){ try{ await navigator.clipboard.writeText(t); showToast('Copied ✓'); }catch(e){ showToast('Could not copy. Press and hold to select it.'); } }
async function startAhAuto(){
  if(isDemo()) return;
  const st = (await supabaseClient.rpc('health_status')).data;
  if(st && st.connected && !(await confirmDialog('Make a new token? The Shortcut you set up before will stop working until you paste the new one.', true))) return;
  const r = await supabaseClient.rpc('create_health_token');
  if(r.error || !r.data){ alert('Could not create a token. ' + ((r.error && r.error.message) || '')); return; }
  renderAhAuto(r.data);
}
async function revokeAhAuto(){
  if(!(await confirmDialog('Disconnect automatic sync? Your Shortcut will stop working and anything waiting to arrive is discarded. Data already in the app stays.', true))) return;
  await supabaseClient.rpc('revoke_health_token'); renderAhAuto(); showToast('Automatic sync disconnected');
}
function applyHealthDays(days){
  ensureExtras(); let n = 0;
  (days || []).forEach(d => {
    if(!d || !/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) return;
    const l = ensureLog(d.date); if(!l.measures) l.measures = {}; let ch = false;
    const ok = (v, lo, hi) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;
    if(ok(d.steps, 0, 200000)){ l.measures.steps = Math.round(d.steps); ch = true; }
    if(ok(d.rhr, 25, 220) && l.measures.hr === undefined){ l.measures.hr = Math.round(d.rhr); ch = true; }
    if(ok(d.hrv, 1, 400) && l.measures.hrv === undefined){ l.measures.hrv = Math.round(d.hrv); ch = true; }
    if(ok(d.sleep_hours, 0.5, 20) && (!l.sleepLogged || l.sleepSource === 'device')){ l.sleep = Math.round(d.sleep_hours * 4) / 4; l.sleepLogged = true; l.sleepSource = 'device'; ch = true; }
    const put = (id, type, min) => { if(!ok(min, 1, 1440)) return; state.activities = state.activities.filter(a => a.id !== id); state.activities.push({ id, date: d.date, type: String(type || 'Workout').slice(0, 30), min: Math.round(min), effort: HK_EFFORT[type] || 5 }); ch = true; };
    if(Array.isArray(d.workouts) && d.workouts.length) d.workouts.slice(0, 10).forEach((w, i) => put('ahs_' + d.date + '_' + i, w && w.type, w && w.minutes));
    else put('ahs_' + d.date, 'Workout', d.workout_minutes);
    if(ch) n++;
  });
  return n;
}
let _hiBusy = false, _hiLast = 0;
async function pullHealthInbox(force){
  if(isDemo() || _hiBusy || !navigator.onLine || !currentUserId || !onMainProfile()) return;
  if(!force && Date.now() - _hiLast < 60000) return;
  _hiBusy = true; _hiLast = Date.now();
  try{
    const r = await supabaseClient.rpc('claim_health_inbox');
    const rows = Array.isArray(r.data) ? r.data : []; if(!rows.length) return;
    let n = 0, q = 0; rows.forEach(x => { n += applyHealthDays(x && x.p && x.p.days); q += applyQuickLogs(x && x.p && x.p.logs); });
    await persist();
    await supabaseClient.rpc('ack_health_inbox', { p_ids: rows.map(x => x.id) });
    try{ render(); renderFitness(); }catch(e){}
    if(q) showToast('Watch check-in' + (q === 1 ? '' : 's') + ' added · ' + q);
    else if(n) showToast('Apple Health updated · ' + n + ' day' + (n === 1 ? '' : 's'));
  }catch(e){ console.error(e); }
  finally{ _hiBusy = false; }
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') pullHealthInbox(false); });

/* ---------- direct wearable connections: Fitbit / Pixel Watch (Google Health) and Oura ---------- */
let wearState = null, _wearBusy = false;
async function wearCall(action, extra){
  const { data, error } = await supabaseClient.functions.invoke('wearable-connect', { body: Object.assign({ action }, extra || {}) });
  if(error) throw error; return data || {};
}
function wearInfo(){ try{ return JSON.parse(localStorage.getItem('bt-wear-' + currentUserId) || 'null'); }catch(e){ return null; } }
function wearSaveInfo(o){ try{ localStorage.setItem('bt-wear-' + currentUserId, JSON.stringify(o)); }catch(e){} }
async function renderWear(refresh){
  const el = document.getElementById('wearBox'); if(!el) return;
  if(isDemo() || !currentUserId){ el.innerHTML = ''; return; }
  if(refresh || !wearState){ try{ if(navigator.onLine) wearState = await wearCall('status'); }catch(e){ wearState = wearState || null; } }
  const s = wearState; if(!s){ el.innerHTML = ''; return; }
  const conn = s.connected || [], avail = (s.available || []).filter(a => !conn.some(c => c.id === a.id));
  if(!conn.length && !avail.length){ el.innerHTML = ''; return; }
  const when = t => t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'not yet';
  let h = '<div class="fg-h" style="margin-top:16px;">Connect your watch or ring directly</div><div class="sub">Steps, resting heart rate, HRV and sleep sync on their own, on Android and iPhone. Read-only: nothing is sent back to your device.</div>';
  conn.forEach(c => { h += '<div class="mrow" style="display:flex;justify-content:space-between;align-items:center;gap:10px;"><span><b>' + escapeHtml(c.label) + '</b><br><small>Last synced ' + escapeHtml(when(c.lastSync)) + '</small></span><span style="display:flex;gap:6px;"><button class="ghost" onclick="syncWear(true)">Sync now</button><button class="ghost" onclick="disconnectWear(\'' + c.id + '\')">Disconnect</button></span></div>'; });
  avail.forEach(a => { h += '<button class="ghost" style="width:100%;margin-top:8px;" onclick="connectWear(\'' + a.id + '\')">Connect ' + escapeHtml(a.label) + '</button>'; });
  el.innerHTML = h;
}
async function connectWear(id){
  try{ const d = await wearCall('start', { provider: id }); if(d.url && /^https:\/\/(accounts\.google\.com|cloud\.ouraring\.com)\//.test(d.url)) location.href = d.url; else alert('That connection is not set up yet.'); }
  catch(e){ alert('Could not start the connection. Check your internet and try again.'); }
}
async function disconnectWear(id){
  if(!(await confirmDialog('Disconnect this device? Numbers already in the app stay.', true))) return;
  try{ await wearCall('disconnect', { provider: id }); showToast('Disconnected'); }catch(e){ showToast('Could not disconnect right now'); }
  renderWear(true);
}
async function syncWear(manual){
  if(isDemo() || _wearBusy || !navigator.onLine || !currentUserId || !onMainProfile()) return;
  _wearBusy = true;
  try{
    const d = await wearCall('sync');
    const n = applyHealthDays(Array.isArray(d.days) ? d.days : []);
    wearSaveInfo({ lastSync: Date.now() });
    if(n){ await persist(); try{ render(); renderFitness(); }catch(e){} }
    const bad = (d.results || []).filter(r => !r.ok);
    if(bad.some(r => r.error === 'reconnect')) showToast('A device needs to be connected again');
    else if(manual) showToast(n ? 'Updated ' + n + ' day' + (n === 1 ? '' : 's') : (bad.length ? 'Could not sync right now' : 'Already up to date'));
  }catch(e){ if(manual) showToast('Could not sync right now'); }
  finally{ _wearBusy = false; renderWear(true); }
}
async function handleWearReturn(){
  if(isDemo() || !currentUserId) return;
  const q = window.__wearReturn;
  if(q){ window.__wearReturn = null;
    if(q === 'connected'){ switchView('fitness'); showToast('Connected ✓ Syncing…'); await syncWear(true); }
    else alert(q === 'denied' ? 'Access was not approved.' : 'The connection did not finish. Please try again.');
    return;
  }
  const i = wearInfo();
  if(navigator.onLine && (!i || Date.now() - (i.lastSync || 0) > 6 * 3600 * 1000)){
    try{ const s = await wearCall('status'); wearState = s; if((s.connected || []).length) syncWear(false); }catch(e){}
  }
}

/* ---------- watch check-ins: Apple Watch Shortcut + Android / Wear OS notification buttons ---------- */
// A small key-value store the service worker can read too (it cannot read localStorage).
function swKv(mode, fn){
  return new Promise((res) => {
    try{
      const rq = indexedDB.open('bt-sw', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
      rq.onsuccess = () => { try{ const tx = rq.result.transaction('kv', mode); const st = tx.objectStore('kv'); const out = fn(st); tx.oncomplete = () => res(out && out.result !== undefined ? out.result : out); tx.onerror = () => res(null); }catch(e){ res(null); } };
      rq.onerror = () => res(null);
    }catch(e){ res(null); }
  });
}
const swKvGet = k => swKv('readonly', st => st.get(k));
const swKvSet = (k, v) => swKv('readwrite', st => st.put(v, k));
const swKvDel = k => swKv('readwrite', st => st.delete(k));
// The phone keeps its own token so a notification button can log without opening the app.
async function ensureDeviceToken(){
  try{
    if(isDemo() || !currentUserId) return false;
    const have = await swKvGet('device');
    if(have && have.uid === currentUserId && /^mct_[0-9a-f]{48}$/.test(have.token || '')) return true;
    const r = await supabaseClient.rpc('create_device_token', { p_label: 'Phone notifications' });
    if(r.error || !r.data) return false;
    await swKvSet('device', { uid: currentUserId, token: r.data, url: AH_URL });
    return true;
  }catch(e){ return false; }
}
async function forgetDeviceToken(){ try{ await swKvDel('device'); }catch(e){} }

// Apply check-ins that arrived from a watch or a notification button.
function applyQuickLogs(logs){
  ensureExtras(); let n = 0;
  (logs || []).forEach(q => {
    if(!q || !/^\d{4}-\d{2}-\d{2}$/.test(q.date || '')) return;
    const l = ensureLog(q.date); if(!l.touched) l.touched = {}; let ch = false;
    ['pain', 'energy', 'mood'].forEach(k => { const v = q[k]; if(typeof v === 'number' && v >= 0 && v <= 10){ l[k] = Math.round(v); l.touched[k] = true; ch = true; } });
    if(typeof q.symptom === 'string' && q.symptom.trim()){
      const want = q.symptom.trim().toLowerCase(); let hit = false;
      state.conditions.forEach(c => (c.symptoms || []).forEach(s => {
        if(String(s).toLowerCase() === want){ const arr = l.symptomsByCondition[c.id] || (l.symptomsByCondition[c.id] = []); if(arr.indexOf(s) < 0) arr.push(s); hit = true; }
      }));
      if(!hit) l.note = (l.note ? l.note + '\n' : '') + 'From watch: ' + q.symptom.trim().slice(0, 60);
      ch = true;
    }
    if(typeof q.note === 'string' && q.note.trim()){ l.note = (l.note ? l.note + '\n' : '') + q.note.trim().slice(0, 280); ch = true; }
    if(['Morning', 'Afternoon', 'Evening'].indexOf(q.meds_slot) >= 0){
      if(!Array.isArray(l.medsOn)) l.medsOn = [];
      state.meds.filter(m => m.time === q.meds_slot).forEach(m => { if(l.medsOn.indexOf(m.id) < 0) l.medsOn.push(m.id); });
      ch = true;
    }
    if(ch) n++;
  });
  return n;
}

function renderWatchLog(token){
  const el = document.getElementById('watchLogBox'); if(!el) return;
  if(isDemo()){ el.innerHTML = '<div class="sub">Available when you are signed in to your own account.</div>'; return; }
  let h = '<div class="fg-h" style="margin-top:16px;">Log from your watch</div>'
    + '<div class="sub"><b>Apple Watch:</b> make a one-tap Shortcut that asks for your pain (and anything else) and sends it here. It also works with Siri: "Log pain".</div>'
    + '<button class="ghost" style="width:100%;margin-top:8px;" onclick="startWatchLog()">' + (token ? 'Make another Apple Watch token' : 'Set up Apple Watch logging') + '</button>';
  if(token){
    const body = '{ "kind": "log", "date": …, "pain": …, "source": "watch" }';
    h += '<div class="neutral" style="margin-top:10px;"><b>Your watch token. It is shown only once.</b><br><code style="word-break:break-all;user-select:all;">' + escapeHtml(token) + '</code>'
      + '<button class="ghost" style="width:100%;margin-top:8px;" onclick="copyAh(\'Bearer ' + token + '\')">Copy "Bearer …" header value</button>'
      + '<button class="ghost" style="width:100%;margin-top:8px;" onclick="copyAh(AH_URL)">Copy the address to send to</button></div>'
      + '<ol class="plain-list" style="margin-top:10px;">'
      + '<li>On your iPhone open <b>Shortcuts</b>, tap <b>+</b>, and name it <b>Log pain</b>.</li>'
      + '<li>Add <b>Ask for Input</b>: Input Type <b>Number</b>, prompt "Pain 0 to 10".</li>'
      + '<li>Add <b>Format Date</b> on <b>Current Date</b>, Custom format <b>yyyy-MM-dd</b>.</li>'
      + '<li>Add <b>Get Contents of URL</b>. URL: the address above. Method <b>POST</b>. Header <b>Authorization</b> = the "Bearer …" value. Request Body <b>JSON</b> with fields <b>kind</b> = log, <b>date</b> = Formatted Date, <b>pain</b> = Provided Input, <b>source</b> = watch. You can add <b>mood</b>, <b>energy</b> (0 to 10), <b>symptom</b> or <b>note</b> the same way.</li>'
      + '<li>Tap the <b>ⓘ</b> (Details) and turn on <b>Show on Apple Watch</b>. It now appears in the Shortcuts app on your watch, and you can add it as a complication.</li></ol>'
      + '<p class="note-hint">The body looks like ' + escapeHtml(body) + '. Treat the token like a password. Settings → Disconnect watch logging turns all of them off.</p>';
  }
  h += '<div class="sub" style="margin-top:12px;"><b>Android phones and Wear OS watches:</b> turn on reminders. The daily check-in shows <b>Pain low</b> / <b>Pain high</b> buttons, and medicine reminders show <b>Taken</b>, right on the notification. Your watch shows the same buttons.</div>'
    + '<button class="ghost" style="width:100%;margin-top:8px;" onclick="testWatchButtons()">Send a test notification with buttons</button>'
    + '<div class="sub" style="margin-top:8px;"><b>Reminders on any watch:</b> Apple Watch and Wear OS show this app\'s reminders when your phone is locked. On iPhone, add Beyond Today to your Home Screen and allow notifications.</div>'
    + '<button class="ghost" style="width:100%;margin-top:8px;" onclick="revokeWatchLog()">Disconnect watch logging</button>';
  el.innerHTML = h;
}
async function startWatchLog(){
  if(isDemo()) return;
  const r = await supabaseClient.rpc('create_device_token', { p_label: 'Apple Watch' });
  if(r.error || !r.data){ alert('Could not make a token. ' + ((r.error && r.error.message) || '')); return; }
  renderWatchLog(r.data);
}
async function revokeWatchLog(){
  if(!(await confirmDialog('Turn off watch logging? Your Apple Watch Shortcut and the buttons on notifications stop working. Check-ins already in the app stay.', true))) return;
  await supabaseClient.rpc('revoke_device_tokens'); await forgetDeviceToken(); renderWatchLog(); showToast('Watch logging turned off');
}
async function testWatchButtons(){
  try{
    if(!('serviceWorker' in navigator) || !('Notification' in window)){ showToast('This browser cannot show notifications'); return; }
    if(Notification.permission !== 'granted'){ const p = await Notification.requestPermission(); if(p !== 'granted'){ showToast('Allow notifications first'); return; } }
    const ok = await ensureDeviceToken();
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification('How is your pain right now?', { body: ok ? 'Tap a button. It is saved without opening the app.' : 'Buttons work once you are online and signed in.', tag: 'daily-test',
      actions: [{ action: 'pain-low', title: 'Pain low' }, { action: 'pain-high', title: 'Pain high' }], data: { kind: 'daily' } });
    if(!('actions' in Notification.prototype) && !(window.Notification && Notification.maxActions)) showToast('Sent. This device shows notifications without buttons (iPhone does this).');
  }catch(e){ showToast('Could not send the test notification'); }
}

/* ---------- log summary, streak celebration, Apple Health import ---------- */
function streakNow(){
  let i = 0; const today = todayStr();
  if(!gateLog(state.logs[today])) i = 1;      // today not logged yet: count back from yesterday
  let n = 0;
  for(; i < 800; i++){ if(gateLog(state.logs[addDays(today, -i)])) n++; else break; }
  return n;
}
let _sleepDay = '';
function renderLogSummary(){
  const el = document.getElementById('logSummary'); if(!el) return;
  if(_sleepDay !== viewingDate){ _sleepDay = viewingDate; sleepManualOpen = false; }
  const ds = viewingDate, log = state.logs[ds], isToday = ds === todayStr();
  const done = k => !!(log && (log.touched === undefined || log.touched[k]));
  const taken = (log && log.medsOn) || [], medsAll = state.meds.length;
  const medsTaken = state.meds.filter(m => taken.includes(m.id)).length;
  const anySym = !!(log && Object.values(log.symptomsByCondition || {}).some(a => a && a.length));
  const items = [['Mood', done('mood')], ['Energy', done('energy')], ['Pain', done('pain')], ['Sleep', !!(log && hasSleep(log))], ['Symptoms', anySym], ['Meds' + (medsAll ? ' ' + medsTaken + '/' + medsAll : ''), medsAll > 0 && medsTaken === medsAll], ['Note', !!(log && log.note && log.note.trim())]];
  const n = items.filter(x => x[1]).length, pct = Math.round(n / items.length * 100);
  const st = streakNow(), counted = !!gateLog(log);
  const stLine = st > 0 ? st + '-day streak' + (isToday && !counted ? ' · log today to keep it going' : '') : (isToday ? 'Log today to start a streak' : '');
  const faces = QUICK.map(q => {
    const near = done(q.key) ? q.opts.reduce((b, o) => Math.abs(o[2] - log[q.key]) < Math.abs(b[2] - log[q.key]) ? o : b) : null;
    return '<div class="q-row"><div class="q-label">' + q.label + '</div><div class="q-opts">' + q.opts.map(o => '<button class="q-opt ' + (near === o ? 'on' : '') + '" onclick="setQuickLog(\'' + q.key + '\',' + o[2] + ')" aria-label="' + q.label + ': ' + o[1] + '">' + o[0] + '<small>' + o[1] + '</small></button>').join('') + '</div></div>';
  }).join('');
  const meds = medsAll ? '<div class="form-section-title" style="margin:12px 0 6px;">Medications taken</div><div class="chip-row">' + state.meds.map(m => '<div class="chip ' + (taken.includes(m.id) ? 'on' : '') + '" role="button" tabindex="0" onclick="toggleMed(\'' + m.id + '\')">' + escapeHtml(m.name) + '</div>').join('') + '</div>' : '';
  el.innerHTML = '<h2>' + (isToday ? 'How are you today?' : 'How you were · ' + escapeHtml(dateLabel(parseDate(ds)))) + '</h2>' +
    '<div class="sum-top"><span class="sum-streak">' + stLine + '</span><small style="color:var(--ink-soft)">' + n + ' of ' + items.length + ' logged</small></div>' +
    '<div class="sum-bar" aria-hidden="true"><i style="width:' + pct + '%"></i></div>' +
    '<div class="sum-items">' + items.map(x => '<span class="' + (x[1] ? 'done' : '') + '">' + (x[1] ? '✓ ' : '') + x[0] + '</span>').join('') + '</div>' +
    faces + sleepStepHtml(log) + meds + (isToday ? refillHtml() : '');
}
// Sleep on the check-in card. It is meant to arrive by itself from an Apple Watch (through Apple Health)
// or another watch; typing it in is the fallback. A number typed by hand is never overwritten by a device.
let sleepManualOpen = false;
function fmtSleep(h){ const m = Math.round(h * 60); return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); }
function watchSleepRecently(){ for(let i = 0; i < 10; i++){ const l = state.logs[addDays(todayStr(), -i)]; if(l && l.sleepSource === 'device') return true; } return false; }
function sleepStepHtml(log){
  const has = log && hasSleep(log), dev = has && log.sleepSource === 'device';
  const step = '<div class="sleep-step"><button type="button" onclick="logSleepStep(-0.5)" aria-label="Less sleep">−</button>'
    + '<b aria-live="polite">' + (has ? Math.round(log.sleep * 2) / 2 + ' h' : '–') + '</b>'
    + '<button type="button" onclick="logSleepStep(0.5)" aria-label="More sleep">+</button></div>';
  let body;
  if(dev && !sleepManualOpen) body = '<div class="sleep-auto"><b>' + fmtSleep(log.sleep) + '</b><span>From your watch</span><button type="button" class="link-btn" onclick="sleepManualOpen=true;renderLogSummary()">Change</button></div>';
  else if(has || sleepManualOpen) body = step;
  else body = '<div class="sleep-auto"><span>' + (watchSleepRecently() ? 'Waiting for your watch. It usually arrives tonight.' : 'Not synced yet') + '</span>'
    + (watchSleepRecently() ? '' : '<button type="button" class="link-btn" onclick="openSleepSync()">Sync from Apple Watch</button>')
    + '<button type="button" class="link-btn" onclick="sleepManualOpen=true;renderLogSummary()">Enter by hand</button></div>';
  return '<div class="q-row sleep-row"><div class="q-label">Sleep last night</div>' + body + '</div>';
}
function logSleepStep(d){
  const log = ensureLog(viewingDate); const had = hasSleep(log); const cur = had ? log.sleep : 7;
  log.sleep = Math.max(0, Math.min(16, Math.round((cur + (had ? d : 0)) * 2) / 2)); log.sleepLogged = true; delete log.sleepSource;
  sleepManualOpen = true; scheduleAutosave(); renderLogSummary(); try{ renderQuick(); renderHomeExtras(); }catch(e){}
}
function openSleepSync(){ openSettings().then(() => { showSetPane('data'); const b = document.getElementById('ahAutoBox'); if(b) b.scrollIntoView({ block: 'center' }); }); }
let _celebratedMem = '';
function checkStreakCelebration(){
  const today = todayStr();
  if(!gateLog(state.logs[today])) return;
  const demo = (typeof OFF !== 'undefined' && OFF.demo);
  const seen = demo ? _celebratedMem : lsGet('mct-celebrated', '');
  if(seen === today) return;
  if(demo) _celebratedMem = today; else storageSet('mct-celebrated', today);
  celebrate(streakNow());
}
function celebrate(n){
  const prev = document.querySelector('.celebrate'); if(prev) prev.remove();
  const big = {7:['🏆','A full week!','7 days in a row. That kind of record really helps at appointments.'],14:['🌟','Two weeks strong!','14 days in a row. Great work.'],30:['🎉','30 days!','A whole month of check-ins. Amazing.'],60:['🚀','60 days!','Two months of steady tracking.'],100:['👑','100 days!','Incredible dedication.']};
  let e, t, sub;
  if(big[n]) [e, t, sub] = big[n];
  else if(n <= 1){ e = '🙌'; t = 'Nice, you checked in!'; sub = 'Your streak starts at 1. Come back tomorrow.'; }
  else { e = '🔥'; t = 'Great job! ' + n + '-day streak'; sub = 'You updated your streak today. Keep it going.'; }
  const d = document.createElement('div'); d.className = 'celebrate'; d.setAttribute('role', 'status');
  const cols = ['#2A3FD1', '#93A1FF', '#46B897', '#E9AA3E', '#EB6460', '#FFC46B'];
  let h = ''; for(let i = 0; i < 28; i++) h += '<i class="cf" style="left:' + Math.round(Math.random() * 100) + '%;background:' + cols[i % cols.length] + ';animation-duration:' + (1.8 + Math.random() * 1.6).toFixed(2) + 's;animation-delay:' + (Math.random() * 0.5).toFixed(2) + 's"></i>';
  d.innerHTML = h + '<div class="cel-card" onclick="this.parentNode.remove()"><div class="cel-emoji">' + e + '</div><b>' + t + '</b><span>' + sub + '</span></div>';
  document.body.appendChild(d); setTimeout(() => { if(d.parentNode) d.remove(); }, 4200);
}


/* Apple Health: read steps, resting heart rate and HRV from the export, on this device only */
async function zipXmlStream(f){
  const tail = new Uint8Array(await f.slice(Math.max(0, f.size - 70000)).arrayBuffer()), dv = new DataView(tail.buffer);
  let e = -1; for(let i = tail.length - 22; i >= 0; i--){ if(dv.getUint32(i, true) === 0x06054b50){ e = i; break; } }
  if(e < 0) throw new Error('This does not look like a zip file.');
  let cdSize = dv.getUint32(e + 12, true), cdOff = dv.getUint32(e + 16, true);
  if(cdSize === 0xFFFFFFFF || cdOff === 0xFFFFFFFF) throw new Error('This zip is very large. Unzip it and choose the export.xml file instead.');
  const cd = new Uint8Array(await f.slice(cdOff, cdOff + cdSize).arrayBuffer()), cv = new DataView(cd.buffer);
  for(let p = 0; p + 46 <= cd.length && cv.getUint32(p, true) === 0x02014b50;){
    const method = cv.getUint16(p + 10, true), csize = cv.getUint32(p + 20, true), nl = cv.getUint16(p + 28, true), xl = cv.getUint16(p + 30, true), cl = cv.getUint16(p + 32, true), lo = cv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(cd.slice(p + 46, p + 46 + nl));
    if(/(^|\/)export\.xml$/i.test(name)){
      if(csize === 0xFFFFFFFF || lo === 0xFFFFFFFF) throw new Error('This zip is very large. Unzip it and choose the export.xml file instead.');
      const lh = new DataView(await f.slice(lo, lo + 30).arrayBuffer()), start = lo + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      const blob = f.slice(start, start + csize);
      if(method === 0) return blob.stream();
      if(method === 8){ if(typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open zip files here. Unzip it and choose export.xml.'); return blob.stream().pipeThrough(new DecompressionStream('deflate-raw')); }
      throw new Error('Unsupported zip format. Unzip it and choose export.xml.');
    }
    p += 46 + nl + xl + cl;
  }
  throw new Error('export.xml was not found in that zip.');
}
async function scanHealthXml(stream, cutoff, onProgress){
  const steps = {}, rhr = {}, hrv = {}, wk = [], dec = new TextDecoder(), reader = stream.getReader();
  const attr = (t, n) => { const m = new RegExp(' ' + n + '="([^"]*)"').exec(t); return m ? m[1] : ''; };
  let buf = '', bytes = 0, recs = 0;
  for(;;){
    const r = await reader.read(); if(r.done) break;
    bytes += r.value.length; buf += dec.decode(r.value, {stream: true});
    const re = /<(?:Record|Workout)\s[^>]*>/g; let m, last = 0;
    while((m = re.exec(buf))){
      last = re.lastIndex; const tag = m[0];
      if(tag.slice(0, 8) === '<Workout'){
        const wds = attr(tag, 'startDate').slice(0, 10); if(wds < cutoff || wk.length >= 600) continue;
        let mn = parseFloat(attr(tag, 'duration')); const un = attr(tag, 'durationUnit'); if(un === 'sec' || un === 's') mn /= 60; else if(un === 'hr' || un === 'h') mn *= 60;
        if(isFinite(mn) && mn >= 1) wk.push({ ds: wds, raw: attr(tag, 'workoutActivityType'), min: Math.min(1440, Math.round(mn)), key: attr(tag, 'startDate') + attr(tag, 'workoutActivityType') });
        continue;
      }
      const type = attr(tag, 'type');
      if(type !== 'HKQuantityTypeIdentifierStepCount' && type !== 'HKQuantityTypeIdentifierRestingHeartRate' && type !== 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN') continue;
      const ds = attr(tag, 'startDate').slice(0, 10); if(ds < cutoff) continue;
      const v = parseFloat(attr(tag, 'value')); if(!isFinite(v)) continue; recs++;
      if(type.endsWith('StepCount')){ const src = attr(tag, 'sourceName') || '?'; (steps[ds] = steps[ds] || {})[src] = ((steps[ds] || {})[src] || 0) + v; }
      else { const o = type.endsWith('RestingHeartRate') ? rhr : hrv; const a = o[ds] = o[ds] || {s: 0, n: 0}; a.s += v; a.n++; }
    }
    buf = buf.slice(last); const lt = buf.lastIndexOf('<'); buf = lt >= 0 ? buf.slice(lt) : '';
    if(onProgress) onProgress(bytes, recs);
  }
  return {steps, rhr, hrv, recs, wk};
}
async function importAppleHealth(ev){
  const inp = ev.target, f = inp.files && inp.files[0]; inp.value = '';
  const out = document.getElementById('ahStatus'), out2 = document.getElementById('watchStatus'); const say = t => { if(out) out.textContent = t; if(out2) out2.textContent = t; };
  if(!f) return;
  try{
    say('Reading your export…');
    const stream = /\.zip$/i.test(f.name) ? await zipXmlStream(f) : f.stream();
    const cutoff = addDays(todayStr(), -90);
    const res = await scanHealthXml(stream, cutoff, (b, r) => say('Reading… ' + Math.round(b / 1048576) + ' MB scanned'));
    const days = new Set([...Object.keys(res.steps), ...Object.keys(res.rhr), ...Object.keys(res.hrv)]);
    if(!days.size && !res.wk.length){ say('No steps, resting heart rate, HRV or workouts from the last 90 days were found in that file.'); return; }
    let n = 0;
    days.forEach(ds => {
      const l = ensureLog(ds); let ch = false;
      if(res.steps[ds]){ const mx = Math.round(Math.max.apply(null, Object.values(res.steps[ds]))); if(mx > 0 && mx <= 200000){ l.measures.steps = mx; ch = true; } }   // one source per day, so phone and watch aren't double counted
      if(res.rhr[ds] && l.measures.hr === undefined){ l.measures.hr = Math.round(res.rhr[ds].s / res.rhr[ds].n); ch = true; }
      if(res.hrv[ds] && l.measures.hrv === undefined){ l.measures.hrv = Math.round(res.hrv[ds].s / res.hrv[ds].n); ch = true; }
      if(ch) n++;
    });
    ensureExtras(); const have = new Set(state.activities.map(x => x.id)); let nw = 0;
    res.wk.forEach(w => {
      const id = 'ah_' + w.key.replace(/[^0-9A-Za-z]/g, '').slice(0, 44); if(have.has(id)) return; have.add(id);
      const type = hkWorkoutName(w.raw); state.activities.push({ id, date: w.ds, type, min: w.min, effort: HK_EFFORT[type] || 5 }); nw++;
    });
    scheduleAutosave(); try{ render(); renderFitness(); }catch(e){}
    say('Imported health data for ' + n + ' days' + (nw ? ' and ' + nw + ' workout' + (nw === 1 ? '' : 's') : '') + '. See it under Trends → Vitals and the Activity list.');
    showToast('Apple Health imported ✓');
  }catch(e){ say((e && e.message) ? e.message : 'Could not read that file.'); }
}


function renderInsightsExtras(){
  const days = lastNDays(trendRange).filter(d => d.log);
  const wb = document.getElementById('weekdayBox');
  if(wb){
    const by = [[],[],[],[],[],[],[]]; days.forEach(d => { const v = (d.log.touched === undefined || d.log.touched.pain) ? d.log.pain : null; if(v !== null) by[d.d.getDay()].push(v); });
    const names = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    const avg = by.map(a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const have = avg.filter(v => v !== null);
    if(have.length < 4 || days.length < 10){ wb.innerHTML = '<div class="neutral">Needs about two weeks of entries to show a pattern.</div>'; }
    else {
      const mx = Math.max.apply(null, have), hi = avg.indexOf(mx), lo = avg.indexOf(Math.min.apply(null, have));
      wb.innerHTML = '<div class="dow">' + avg.map((v, i) => '<div class="dow-c"><div class="dow-bar"><i class="' + (i === hi ? 'hi' : '') + '" style="height:' + (v === null ? 0 : Math.max(4, Math.round(v / 10 * 100))) + '%"></i></div><b>' + (v === null ? '–' : v.toFixed(1)) + '</b><small>' + names[i].slice(0, 3) + '</small></div>').join('') + '</div>'
        + '<p class="sub" style="margin:12px 0 0;">Pain runs highest on <b>' + names[hi] + 's</b> and lowest on <b>' + names[lo] + 's</b> in this range. Just a pattern in your entries, not a cause.</p>';
    }
  }
  const ab = document.getElementById('adherenceBox');
  if(ab){
    if(!state.meds.length) ab.innerHTML = '<div class="neutral">No medications yet. Add them in Settings → Reminders.</div>';
    else if(!days.length) ab.innerHTML = '<div class="neutral">Log a few days to see this.</div>';
    else ab.innerHTML = state.meds.map(m => { const t = days.filter(d => (d.log.medsOn || []).includes(m.id)).length, pct = Math.round(t / days.length * 100); return '<div class="adh"><div class="adh-top"><span>' + escapeHtml(m.name) + '<small>' + escapeHtml(refillNote(m)) + '</small></span><b>' + pct + '%</b></div><div class="sum-bar"><i style="width:' + pct + '%"></i></div></div>'; }).join('');
  }
}
{ const _rh2 = renderHome; renderHome = function(){ _rh2(); try{ renderInsightsExtras(); }catch(e){} }; }


/* collapsible cards: tap a card title to fold it away; the choice is remembered on this device */
function collapsedStore(){ try{ return JSON.parse(lsGet('mct-collapsed', '{}')) || {}; }catch(e){ return {}; } }
function initCollapsibles(){
  document.querySelectorAll('.card[data-collapse]').forEach(card => {
    if(card.dataset.cInit) return;
    const h = card.querySelector(':scope > h2'); if(!h) return;
    card.dataset.cInit = '1';
    const body = document.createElement('div'); body.className = 'cbody';
    while(h.nextSibling) body.appendChild(h.nextSibling);
    card.appendChild(body); card.classList.add('collap');
    const key = card.dataset.collapse, st = collapsedStore();
    const closed = key in st ? !!st[key] : card.dataset.closed === '1';
    card.classList.toggle('closed', closed);
    h.setAttribute('role', 'button'); h.tabIndex = 0; h.setAttribute('aria-expanded', String(!closed));
    const flip = () => { const c = card.classList.toggle('closed'); h.setAttribute('aria-expanded', String(!c)); const o = collapsedStore(); o[key] = c; storageSet('mct-collapsed', JSON.stringify(o)); };
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'cbtn'; btn.setAttribute('aria-label', 'Show or hide this section'); btn.setAttribute('aria-expanded', String(!closed)); card.appendChild(btn);
    const flip2 = () => { flip(); btn.setAttribute('aria-expanded', String(!card.classList.contains('closed'))); };
    btn.addEventListener('click', flip2);
    h.addEventListener('click', flip2);
    h.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); flip(); } });
  });
}
try{ initCollapsibles(); }catch(e){}


async function suggestQuestions(){
  const out = document.getElementById('aiPrepOut'), btn = document.getElementById('aiPrepBtn');
  if(typeof OFF !== 'undefined' && OFF.demo){ out.innerHTML = '<div class="neutral">AI is not available in the demo. Create a free account to try it.</div>'; return; }
  if(!currentUserId){ out.innerHTML = '<div class="neutral">Sign in to use this.</div>'; return; }
  if(!(await ensureAiConsent())) return;
  const n = trendRange, cur = lastNDays(n), prev = lastNDays(n * 2).slice(0, n);
  const tv = (l, k) => (l && (l.touched === undefined || l.touched[k])) ? l[k] : null;
  const avg = (days, f) => { const v = days.map(f).filter(x => x !== null && x !== undefined && isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const pr = (k, f) => ({ now: avg(cur, f), prev: avg(prev, f) });
  const logged = cur.filter(d => d.log && gateLog(d.log)).length;
  const trig = {}; cur.forEach(d => ((d.log && d.log.triggers) || []).forEach(t => trig[t] = (trig[t] || 0) + 1));
  const exp = cur.filter(d => d.log).length * state.meds.length;
  const taken = cur.reduce((a, d) => a + (d.log ? state.meds.filter(m => (d.log.medsOn || []).includes(m.id)).length : 0), 0);
  const first = cur[0].ds, last = cur[cur.length - 1].ds;
  const stats = {
    days: n, daysLogged: logged, conditions: state.conditions.map(c => c.name),
    pain: pr('pain', d => tv(d.log, 'pain')), energy: pr('energy', d => tv(d.log, 'energy')), mood: pr('mood', d => tv(d.log, 'mood')),
    sleepHours: pr('sleep', d => (d.log && hasSleep(d.log)) ? d.log.sleep : null),
    adherencePct: exp ? Math.round(taken / exp * 100) : null,
    roughMoments: state.episodes.filter(e => e.date >= first && e.date <= last).length,
    triggers: Object.entries(trig).sort((a, b) => b[1] - a[1]).slice(0, 4).map(x => x[0]),
    refillSoon: refillAlerts().length > 0,
  };
  btn.disabled = true; btn.textContent = 'Thinking…'; out.innerHTML = '';
  try{
    const { data, error } = await supabaseClient.functions.invoke('help-ai', { body: { mode: 'prep', stats } });
    if(error || !data) throw new Error('fail');
    if(data.error === 'not_enough_data'){ out.innerHTML = '<div class="neutral">Log at least 3 days in this range first, then try again.</div>'; return; }
    if(data.error === 'not_configured'){ out.innerHTML = '<div class="neutral">AI is not switched on for this app yet.</div>'; return; }
    if(data.limit || data.error || typeof data.text !== 'string' || !data.text.trim()){ out.innerHTML = '<div class="neutral">' + (data.limit ? 'You have reached the daily limit. Try again tomorrow.' : 'Could not write suggestions right now. Please try again.') + '</div>'; return; }
    const lines = data.text.split('\n').map(x => x.trim()).filter(Boolean);
    let h = '', open = false;
    lines.forEach(l => { if(/^[-•*]\s+/.test(l)){ if(!open){ h += '<ul class="ai-list">'; open = true; } h += '<li>' + escapeHtml(l.replace(/^[-•*]\s+/, '')) + '</li>'; } else { if(open){ h += '</ul>'; open = false; } h += '<h3 class="ai-h">' + escapeHtml(l.replace(/[:*#]/g, '')) + '</h3>'; } });
    if(open) h += '</ul>';
    out.innerHTML = h + '<small class="ai-note">Drafted by AI from your averages and counts. Not medical advice. Check it before you use it.</small><button class="ghost" style="margin-top:10px;" onclick="copyAiPrep()">Copy</button>';
    out.dataset.text = data.text;
  }catch(e){ out.innerHTML = '<div class="neutral">Could not reach the AI service. Please try again.</div>'; }
  finally{ btn.disabled = false; btn.textContent = 'Suggest questions'; }
}
function copyAiPrep(){ const t = (document.getElementById('aiPrepOut').dataset.text || ''); try{ navigator.clipboard.writeText(t); showToast('Copied'); }catch(e){ showToast('Could not copy'); } }
document.addEventListener('DOMContentLoaded', renderAiToggle);
try{ renderAiToggle(); }catch(e){}

/* ---------- demo mode: open the app with ?demo=1 ---------- */
function buildDemoState(){
  let seed = 20261009; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), today = todayStr(), st = emptyState();
  st.conditions = [{ id: 'c_demo', name: 'Migraine', symptoms: ['Headache', 'Aura', 'Nausea', 'Light sensitivity', 'Fatigue'] }]; st.activeCondition = 'c_demo';
  st.meds = [{ id: 'm_d1', name: 'Sumatriptan', time: 'Morning', dose: '50 mg', refill: addDays(today, 9), left: 4, per: 1 }, { id: 'm_d2', name: 'Magnesium', time: 'Evening', dose: '400 mg', refill: '' }];
  st.opts = { weather: true, cycle: false, remind: { on: false, meds: true, daily: '20:00', mTimes: { Morning: '08:00', Afternoon: '13:00', Evening: '20:00' } } };
  st.wx = {}; for(let i = 0; i < 40; i++){ const d = addDays(todayStr(), -i); st.wx[d] = { t: Math.round(62 + 12 * Math.sin(i / 5)), p: Math.round((1013 + 12 * Math.sin(i / 2.3)) * 10) / 10 }; }
  st.visitQs = [{ id: 'q1', q: 'Is it worth trying a different preventive medicine?', done: false }, { id: 'q2', q: 'What should I do when a bad day starts?', done: false }];
  st.activities = []; st.meals = []; st.calGoal = 0; st.stepGoal = 7000; st.episodes = []; st.experiments = [{ id: 'x_d1', name: 'Magnesium before bed', start: addDays(today, -30), end: '' }];
  st.events = [{ id: 'e_d1', date: addDays(today, -30), label: 'Started magnesium' }, { id: 'e_d2', date: addDays(today, -52), label: 'Stressful work deadline' }];
  st.reportQuestions = 'Is the magnesium helping? Should I change how I time my medication?';
  st.medicalId = { name: 'Demo Person', bloodType: 'O+', allergies: 'Penicillin', notes: 'Migraine with aura. Carries sumatriptan.', contactName: 'Sample Contact', contactPhone: '555-0100' };
  let prevEffort = 0;
  for(let i = 74; i >= 0; i--){
    const ds = addDays(today, -i), stress = rnd() < 0.28, poor = rnd() < 0.25, hard = rnd() < 0.3;
    const sleep = Math.round((poor ? 5 + rnd() * 1.2 : 7 + rnd() * 1.5) * 10) / 10, sq = poor ? Math.round(3 + rnd() * 2) : Math.round(6 + rnd() * 3);
    const pain = Math.round(cl(3 + (stress ? 1.5 : 0) + (poor ? 1.5 : 0) + (prevEffort >= 60 ? 1.5 : 0) - (i < 30 ? 0.6 : 0) + (rnd() - 0.5) * 2, 0, 10));
    const energy = Math.round(cl(8 - pain * 0.5 - (poor ? 1 : 0) + (rnd() - 0.5) * 2, 0, 10)), mood = Math.round(cl(7.5 - pain * 0.3 - (stress ? 1.5 : 0) + (rnd() - 0.5) * 2, 0, 10));
    const hr = Math.round(58 + (poor ? 4 : 0) + (stress ? 2 : 0) + rnd() * 3), hrv = Math.round(62 - (poor ? 14 : 0) - (stress ? 8 : 0) + rnd() * 8);
    const syms = pain >= 6 ? ['Headache', 'Light sensitivity'].concat(rnd() < 0.5 ? ['Nausea'] : []) : (pain >= 4 && rnd() < 0.4 ? ['Fatigue'] : []);
    const sev = {}; syms.forEach(x => { sev['c_demo|' + x] = Math.max(1, Math.min(5, Math.round(pain / 2))); });
    const log = Object.assign(defaultLogShape(), { pain, energy, mood, sleep, sleepQuality: sq, sleepLogged: true, wokeUp: poor && rnd() < 0.6, triggers: (stress ? ['Stress'] : []).concat(poor ? ['Poor sleep'] : []), measures: { hr, hrv, steps: Math.round(3500 + rnd() * 7500) }, medsOn: (rnd() < 0.85 ? ['m_d2'] : []).concat(pain >= 7 ? ['m_d1'] : []), touched: { pain: true, energy: true, mood: true }, note: pain >= 8 ? 'Rough day. Had to lie down in a dark room.' : (i % 17 === 0 ? 'Felt steady today.' : '') });
    log.symptomsByCondition = { c_demo: syms }; log.symptomSeverity = sev; st.logs[ds] = log;
    let load = 0;
    if(hard){ const m = Math.round(45 + rnd() * 40), e = 6 + Math.round(rnd() * 2); st.activities.push({ id: 'a_d' + i, date: ds, type: 'Run', min: m, effort: e }); load += m * e; }
    else if(rnd() < 0.5){ const m = Math.round(20 + rnd() * 25); st.activities.push({ id: 'a_d' + i, date: ds, type: 'Walk', min: m, effort: 3 }); load += m * 3; }
    if(i < 7){ const sp = (n, k, t, src) => st.meals.push({ id: 'm_d' + i + '_' + n, date: ds, type: t, name: k[0], kcal: k[1] + Math.round((rnd() - 0.5) * 60), ...(src ? { src } : {}) }); sp(1, ['Oatmeal with berries', 340], 'Breakfast'); sp(2, ['Chicken salad bowl', 520], 'Lunch', i % 2 ? 'photo' : ''); sp(3, ['Salmon, rice and greens', 640], 'Dinner'); if(i % 2 === 0) sp(4, ['Yogurt and almonds', 210], 'Snack'); log.measures = Object.assign({}, log.measures || {}, { steps: Math.round(4200 + rnd() * 6000) }); }
    if(i < 10 && i % 3 === 0){ [['Bench press',3,10,7],['Barbell row',3,8,7],['Squat',4,8,8]].slice(0, i === 0 ? 2 : 3).forEach((x, j) => { st.activities.push({ id: 'st_d' + i + '_' + j, date: ds, type: 'Strength', min: Math.round(x[1] * 2.5), effort: x[3], ex: x[0], sets: x[1], reps: x[2] }); load += Math.round(x[1] * 2.5) * x[3]; }); }
    const eff = load ? Math.round(100 * (1 - Math.exp(-load / 600))) : 0;
    if(pain >= 7 && rnd() < 0.6) st.episodes.push({ id: 'ep_d' + i, date: ds, start: '14:10', end: '17:40', sev: pain, note: 'Behind the left eye' });
    prevEffort = eff;
  }
  Object.keys(st.logs).forEach((d, k) => { st.logs[d].spent = 3 + ((k * 7) % 9); });
  { const tl = st.logs[todayStr()]; if(tl){ tl.hrReadings = [{ t: '07:40', bpm: 61, kind: 'rest' }, { t: '17:15', bpm: 124, kind: 'active' }]; } } st.opts.spoons = true; st.spoonBudget = 8;
  return st;
}
async function enterDemo(){
  currentUserId = 'demo'; currentUser = 'Demo'; document.body.classList.add('demo');
  await completeLogin('Demo');
  const b = document.createElement('div'); b.id = 'demoBanner'; b.innerHTML = 'Demo mode · sample data, nothing is saved · <a href="#" onclick="startJudgeTour();return false;">Take the tour</a> · ' + (window.__demoKind === 'general' ? '<a href="' + location.pathname + '?demo=autoimmune">Autoimmune demo</a>' : '<a href="' + location.pathname + '?demo=1">Migraine demo</a>') + ' · <a href="' + location.pathname + '">Exit demo</a>'; document.body.prepend(b);
}

/* ----- startup (works with no connection) ----- */
bootstrap = async function(){
  { const dq = new URLSearchParams(location.search).get('demo'); OFF.demo = dq === '1' || dq === 'autoimmune' || dq === 'judge'; window.__demoKind = dq === 'autoimmune' ? 'autoimmune' : dq === 'judge' ? 'judge' : 'general'; }
  { const wq = new URLSearchParams(location.search).get('wearable'); if(wq){ window.__wearReturn = wq; try{ const u = new URL(location.href); u.searchParams.delete('wearable'); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash); }catch(e){} } }
  { const mq = new URLSearchParams(location.search).get('mychart'); if(mq){ window.__mcReturn = mq; try{ const u = new URL(location.href); u.searchParams.delete('mychart'); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash); }catch(e){} } }
  initTheme(); applyDisplaySize(); applyFont(); applyPrefs(); labelInputs();
  await OFF.init();
  const ended = OFF.demo ? null : await endTempSessionIfNeeded();
  prefillLastUser();
  try{ document.getElementById('staySignedIn').checked = lsGet('threadwell-stay', '1') !== '0'; }catch(e){}
  document.getElementById('symptomChips').addEventListener('click', e => { const chip = e.target.closest('[data-symptom]'); if(chip) toggleSymptom(chip.dataset.symptom); });
  document.addEventListener('keydown', e => {
    const role = e.target.getAttribute && e.target.getAttribute('role');
    if((e.key === 'Enter' || e.key === ' ') && (role === 'button' || role === 'switch')){ e.preventDefault(); e.target.click(); }
  });
  window.addEventListener('online', () => { renderOfflineHint(); if(currentUserId){ OFF.setStatus('pending'); OFF.syncSoon(300); } });
  window.addEventListener('offline', () => { renderOfflineHint(); if(currentUserId) OFF.setStatus('offline'); });
  document.addEventListener('visibilitychange', () => {
    if(!currentUserId || !OFF.ok || OFF.demo) return;
    if(document.hidden){ OFF.saveLocal(currentUserId, state).catch(() => {}); } else OFF.syncSoon(500);
  });
  setInterval(() => { if(currentUserId && navigator.onLine && OFF.ok && OFF.status !== 'needs-signin') OFF.syncSoon(0); }, 60000);
  setInterval(() => { if(currentUserId && lsGet('threadwell-temp-uid', '') === currentUserId) storageSet('threadwell-temp-alive', String(Date.now())); }, 5000);
  if(OFF.demo){ await enterDemo(); setTimeout(hideLoadingScreen, 550); return; }
  let session = null;
  try{ const r = await Promise.race([supabaseClient.auth.getSession(), new Promise(res => setTimeout(() => res(null), 4000))]); session = r && r.data && r.data.session; }catch(e){}
  if(!session && !navigator.onLine){ const raw = OFF.rawSession(); if(raw) session = { user: raw.user }; }
  if(session && session.user){
    currentUserId = session.user.id;
    if(lsGet('threadwell-temp-uid', '') === currentUserId){ try{ sessionStorage.setItem('threadwell-temp', '1'); }catch(e){} }
    let challenged = false; try{ if(navigator.onLine) challenged = await mfaChallengeIfNeeded(null); }catch(e){}
    if(!challenged){
      const profile = await getProfile();
      let uname = profile && profile.username;
      if(!uname && OFF.ok){ const acct = await OFF.get('accounts', currentUserId); uname = acct && acct.username; }
      if(uname) await completeLogin(uname);
      else if(navigator.onLine){ try{ await supabaseClient.auth.signOut(); }catch(e){} currentUserId = null; }
      else currentUserId = null;
    }
  }
  if(!currentUserId) await renderOfflineHint();
  if(ended && !currentUserId){ const ae = document.getElementById('authError'); if(ae) ae.textContent = ended.kept ? 'You were signed out. Some changes are saved only on this device, so sign in again to sync them.' : 'You were signed out because you chose not to stay signed in on this device.'; }
  if(currentUserId && lsGet('threadwell-pin', '')) showLock();
  if('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')){ navigator.serviceWorker.register('./sw.js').catch(() => {}); }
  setTimeout(hideLoadingScreen, 550);
};

bootstrap();

const ACT_LABELS = { mychart_connected:'MyChart connected', mychart_disconnected:'MyChart disconnected', mychart_connect_started:'MyChart connection started', mychart_synced:'MyChart records pulled in', apple_health_token_created:'Apple Health token made', apple_health_token_revoked:'Apple Health token removed', share_link_created:'Share link made', share_link_removed:'Share link removed', share_link_viewed:'Share link opened', health_data_deleted:'Health data deleted', profile_updated:'My information changed', admin_flag_changed:'Admin setting changed', data_exported:'Data exported', data_restored:'Backup restored', ai_notice_accepted:'AI notice accepted', account_deleted:'Account deleted', admin_viewed_error_log:'Admin viewed error log', admin_viewed_feedback:'Admin viewed feedback' };
async function toggleActivity(){
  const box = document.getElementById('activityBox'); if(!box) return;
  if(box.style.display === 'block'){ box.style.display = 'none'; return; }
  box.style.display = 'block';
  if(typeof OFF !== 'undefined' && OFF.demo){ box.innerHTML = '<p class="sub">Sign in to see your account activity.</p>'; return; }
  box.innerHTML = '<p class="sub">Loading…</p>';
  try{
    const { data, error } = await supabaseClient.rpc('my_activity');
    if(error) throw error;
    box.innerHTML = (data || []).length ? '<ul class="act-list">' + data.map(r => '<li><span>' + escapeHtml(ACT_LABELS[r.action] || String(r.action).replace(/_/g, ' ')) + '</span><small>' + escapeHtml(new Date(r.at).toLocaleString([], { dateStyle:'medium', timeStyle:'short' })) + '</small></li>').join('') + '</ul><p class="learn-note">Kept for 1 year. Sign-ins are tracked separately by the login service. If you see something you did not do, change your password and tap “Sign out of all other devices”.</p>' : '<p class="sub">Nothing recorded yet.</p>';
  }catch(e){ box.innerHTML = '<p class="sub">Could not load activity. Try again later.</p>'; }
}


/* ---- Home: getting-started checklist, and only one reminder card at a time ---- */
function startKey(){ return 'mct-start-x:' + (currentUserId || 'demo'); }
function renderStartCard(){
  const el = document.getElementById('startCard'); if(!el) return;
  let gone = false; try{ gone = localStorage.getItem(startKey()) === '1'; }catch(e){}
  const steps = [
    ['Pick the conditions you track', state.conditions.length > 0, "openOnboarding()"],
    ['Add your medications', state.meds.length > 0, "openSettings();showSetPane('manage')"],
    ['Do your first check-in', Object.keys(state.logs).some(ds => gateLog(state.logs[ds])), "switchView('log')"]
  ];
  const left = steps.filter(s => !s[1]).length;
  if(gone || isDemo() || !left){ el.innerHTML = ''; return; }
  el.innerHTML = '<div class="card start-card"><div class="home-section-heading"><h2>Getting started</h2><button class="section-link" onclick="hideStartCard()">Hide</button></div>'
    + '<p class="sub">' + (steps.length - left) + ' of ' + steps.length + ' done. These take about two minutes.</p>'
    + steps.map(s => '<button class="start-step' + (s[1] ? ' done' : '') + '"' + (s[1] ? ' disabled' : ' onclick="' + s[2] + '"') + '><i aria-hidden="true">' + (s[1] ? '✓' : '') + '</i><span>' + s[0] + '</span>' + (s[1] ? '<span class="sr-only"> (done)</span>' : '<b aria-hidden="true">›</b>') + '</button>').join('')
    + '</div>';
}
function hideStartCard(){ try{ localStorage.setItem(startKey(), '1'); }catch(e){} renderStartCard(); }
function oneNudge(){
  let shown = false;
  ['recoveryNudge', 'backupNudge', 'weeklyBanner', 'installCard'].forEach(id => {
    const el = document.getElementById(id); if(!el) return;
    const has = el.innerHTML.trim() !== '';
    el.hidden = has && shown; if(has) shown = true;
  });
}
{ const _rhe5 = renderHomeExtras; renderHomeExtras = function(){ _rhe5(); try{ renderStartCard(); oneNudge(); }catch(e){} }; }
{ const _rcm = rcMark; rcMark = function(){ _rcm.apply(this, arguments); try{ oneNudge(); }catch(e){} }; }
{ const _bl = backupLater; backupLater = function(){ _bl.apply(this, arguments); try{ oneNudge(); }catch(e){} }; }
{ const _hi = hideInstall; hideInstall = function(){ _hi.apply(this, arguments); try{ oneNudge(); }catch(e){} }; }

/* simpler screens: the 14-day chart lives on Home under today's numbers */
(function(){ try{ const r = document.querySelector('.ribbon-wrap'), s = document.getElementById('homeSnap'); if(r && s) s.after(r); }catch(e){} })();


/* ---------- Food and symptoms (NOURISH: diet alongside symptoms and flares) ---------- */
function renderFoodChips(){
  const el = document.getElementById('foodChips'); if(!el) return;
  const on = currentLog().foods || [];
  el.innerHTML = FOODS.map(t => '<div class="chip ' + (on.includes(t) ? 'on' : '') + '" role="button" tabindex="0" aria-pressed="' + on.includes(t) + '" data-f="' + escapeHtml(t) + '" onclick="toggleFood(this)">' + escapeHtml(t) + '</div>').join('');
}
function toggleFood(el){
  const log = ensureLog(viewingDate); const t = el.dataset.f;
  if(!Array.isArray(log.foods)) log.foods = [];
  const i = log.foods.indexOf(t); if(i >= 0) log.foods.splice(i, 1); else log.foods.push(t);
  scheduleAutosave(); renderFoodChips();
}
// Compares pain on days a food was eaten vs other days where food was recorded, the same day and the next day.
function foodPatterns(days){
  const today = todayStr(), out = [];
  const rows = [];
  for(let i = days - 1; i >= 0; i--){ const ds = addDays(today, -i), l = gateLog(state.logs[ds]); if(l && Array.isArray(l.foods) && l.foods.length) rows.push({ ds, l }); }
  if(rows.length < 8) return { rows: rows.length, list: [] };
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  FOODS.forEach(f => {
    const best = [];
    [['same', 0], ['next', 1]].forEach(([kind, lag]) => {
      const w = [], wo = [];
      rows.forEach(r => { const t = lag ? gateLog(state.logs[addDays(r.ds, 1)]) : r.l; if(!t) return; (r.l.foods.includes(f) ? w : wo).push(t.pain); });
      if(w.length >= 4 && wo.length >= 4){ const d = avg(w) - avg(wo); if(Math.abs(d) >= 1) best.push({ food: f, kind, d, a: avg(w), b: avg(wo), n: w.length, m: wo.length }); }
    });
    if(best.length){ best.sort((x, y) => Math.abs(y.d) - Math.abs(x.d)); out.push(best[0]); }
  });
  out.sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
  return { rows: rows.length, list: out };
}
function foodLine(p, html){
  const when = p.kind === 'next' ? 'the day after eating ' : 'on days with ';
  const b = s => html ? '<b>' + escapeHtml(s) + '</b>' : s;
  return (p.d > 0 ? 'Pain was higher ' : 'Pain was lower ') + when + b(p.food) + ': ' + p.a.toFixed(1) + ' vs ' + p.b.toFixed(1) + ' (' + p.n + ' vs ' + p.m + ' days).';
}
function renderFoodInsights(){
  const el = document.getElementById('foodInsights'); if(!el) return;
  const r = foodPatterns(Math.max(trendRange, 60));
  if(!r.list.length){
    el.innerHTML = '<div class="neutral">' + (r.rows < 8 ? 'Tap what you ate on the Check in screen. After about two weeks of food entries, foods that line up with better or worse days, the same day or the next, will show up here.' : 'No food lines up clearly with better or worse days yet. Keep tapping what you eat.') + '</div>';
    return;
  }
  el.innerHTML = r.list.slice(0, 4).map(p => { const lv = p.n >= 12 && Math.abs(p.d) >= 1.5 ? ['strong', 'Stronger pattern'] : p.n >= 7 ? ['mid', 'Building'] : ['low', 'Early signal']; return '<div class="flag">' + foodLine(p, true) + ' <span class="conf ' + lv[0] + '">' + lv[1] + '</span></div>'; }).join('')
    + '<p class="learn-note">A pattern, not proof. Before cutting out a food, talk with your doctor or a dietitian, especially for gluten (get tested for celiac disease first).</p>';
}
function foodReportBlock(){
  const r = foodPatterns(Math.max(trendRange, 60)); if(!r.list.length) return '';
  return '<div class="report-block"><h3>Food and symptoms (patterns, not proof)</h3><p>' + r.list.slice(0, 4).map(p => escapeHtml(foodLine(p, false))).join(' ') + '</p></div>';
}
{ const _rle = renderLogExtras; renderLogExtras = function(){ _rle.apply(this, arguments); try{ renderFoodChips(); }catch(e){} }; }
{ const _rti = renderTriggerInsights; renderTriggerInsights = function(){ _rti.apply(this, arguments); try{ renderFoodInsights(); }catch(e){} }; }
{ const _rr = renderReport; renderReport = function(){ _rr.apply(this, arguments); try{ const b = document.getElementById('reportBody'), blk = foodReportBlock(); if(b && blk && !b.querySelector('.food-blk')){ const w = document.createElement('div'); w.className = 'food-blk'; w.innerHTML = blk; const worth = [...b.querySelectorAll('.report-block h3')].find(x => /Worth discussing/.test(x.textContent)); if(worth) worth.parentNode.before(w); else b.appendChild(w); } }catch(e){} }; }


/* ---------- autoimmune demo (?demo=autoimmune): rheumatoid arthritis with food tracking ---------- */
function buildAutoimmuneDemoState(){
  const st = buildDemoState(), today = todayStr();
  let seed = 7171; const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  st.conditions = [{ id: 'c_ra', name: 'Rheumatoid arthritis', symptoms: ['Joint pain', 'Morning stiffness', 'Swelling', 'Fatigue', 'Reduced grip'] }]; st.activeCondition = 'c_ra';
  st.meds = [{ id: 'm_r1', name: 'Methotrexate', time: 'Evening', dose: '15 mg weekly', refill: addDays(today, 12), left: 3, per: 1 }, { id: 'm_r2', name: 'Folic acid', time: 'Morning', dose: '1 mg', refill: addDays(today, 20), left: 20, per: 1 }, { id: 'm_r3', name: 'Naproxen (as needed)', time: 'Afternoon', dose: '250 mg', refill: '', left: null, per: 1 }];
  st.visitQs = [{ id: 'q1', q: 'Could dairy be making my joints worse, or is it a coincidence?', done: false }, { id: 'q2', q: 'Should I see a dietitian about an anti-inflammatory eating pattern?', done: false }, { id: 'q3', q: 'Is my morning stiffness improving enough on methotrexate?', done: false }];
  st.reportQuestions = 'My joints seem worse the day after dairy. Is that worth testing with a dietitian?';
  st.events = [{ id: 'e_r1', date: addDays(today, -60), label: 'Started methotrexate' }, { id: 'e_r2', date: addDays(today, -21), label: 'Flare after a busy week' }];
  st.experiments = [{ id: 'x_r1', name: 'More vegetables and fish', start: addDays(today, -28), end: '' }];
  st.episodes = [];
  st.medicalId = { name: 'Demo Person', bloodType: 'A+', allergies: 'None known', notes: 'Rheumatoid arthritis. Takes methotrexate weekly.', contactName: 'Sample Contact', contactPhone: '555-0100' };
  const days = Object.keys(st.logs).sort();
  let prevDairy = false;
  days.forEach((ds, k) => {
    const l = st.logs[ds], i = Math.round((Date.parse(today) - Date.parse(ds)) / 864e5);
    const foods = [];
    const dairy = rnd() < 0.35, veg = rnd() < (i < 28 ? 0.75 : 0.45), fried = rnd() < 0.22;
    if(dairy) foods.push('Dairy'); if(rnd() < 0.5) foods.push('Gluten / wheat'); if(rnd() < 0.35) foods.push('Added sugar'); if(fried) foods.push('Fried or fast food');
    if(veg) foods.push('Vegetables & fruit'); if(rnd() < (i < 28 ? 0.35 : 0.15)) foods.push('Oily fish'); if(rnd() < 0.4) foods.push('Whole grains / fiber'); if(rnd() < 0.2) foods.push('Red or processed meat');
    const flare = (i >= 19 && i <= 23) ? 2 : 0;
    const pain = Math.round(cl(3.4 + (prevDairy ? 1.8 : 0) + (fried ? 0.6 : 0) - (veg ? 0.6 : 0) + flare + (l.triggers.includes('Poor sleep') ? 0.8 : 0) + (rnd() - 0.5) * 1.6, 0, 10));
    l.pain = pain; l.energy = Math.round(cl(8 - pain * 0.55 + (rnd() - 0.5) * 2, 0, 10)); l.mood = Math.round(cl(7.4 - pain * 0.3 + (rnd() - 0.5) * 2, 0, 10));
    l.foods = foods; l.triggers = l.triggers.filter(t => t !== 'Stress' || rnd() < 0.5);
    l.measures = Object.assign({}, l.measures, { pga: Math.round(cl(pain + (rnd() - 0.5) * 2, 0, 10)), stiff: Math.round(cl(10 + pain * 9 + (rnd() - 0.5) * 20, 0, 240)) });
    const syms = pain >= 6 ? ['Joint pain', 'Morning stiffness', 'Swelling'].concat(rnd() < 0.6 ? ['Fatigue'] : []) : pain >= 4 ? ['Joint pain', 'Morning stiffness'] : (rnd() < 0.4 ? ['Morning stiffness'] : []);
    l.symptomsByCondition = { c_ra: syms }; const sev = {}; syms.forEach(x => { sev['c_ra|' + x] = Math.max(1, Math.min(5, Math.round(pain / 2))); }); l.symptomSeverity = sev;
    l.medsOn = ['m_r2'].concat(new Date(ds + 'T00:00:00').getDay() === 5 ? ['m_r1'] : []).concat(pain >= 6 ? ['m_r3'] : []);
    prevDairy = dairy;
  });
  return st;
}


/* ---------- record dose changes wait for your OK instead of changing your list on their own ---------- */
function acceptDoseChange(noteId, i){
  const n = (state.visitNotes || []).find(x => x.id === noteId); const c = n && n.changes && n.changes[i]; if(!c || !c.pending) return;
  const med = (state.meds || []).find(m => m.id === c.medId);
  if(!med){ c.pending = false; showToast('That medication is no longer on your list'); scheduleAutosave(); renderDoctorUi(); return; }
  c.from = String(med.dose || '').slice(0, 60); med.dose = c.to; c.pending = false; c.applied = true;
  scheduleAutosave(); renderDoctorUi(); try{ renderMedGroups(); renderHome(); }catch(e){}
  showToast('Updated ' + med.name + ' to ' + c.to);
}
function keepMyDose(noteId, i){
  const n = (state.visitNotes || []).find(x => x.id === noteId); const c = n && n.changes && n.changes[i]; if(!c || !c.pending) return;
  c.pending = false; c.undone = true;
  const dk = doseKey(c.to); if(dk){ if(!Array.isArray(state.dismissedChanges)) state.dismissedChanges = []; state.dismissedChanges.push(c.medId + '|' + dk); state.dismissedChanges = state.dismissedChanges.slice(-200); }
  scheduleAutosave(); renderDoctorUi(); showToast('Kept your dose');
}
function pendingDoseCount(){ let k = 0; (state.visitNotes || []).forEach(n => (n.changes || []).forEach(c => { if(c.pending) k++; })); return k; }


/* ---------- Read an uploaded record (PDF or photo) with AI, then you check every item before it is saved ---------- */
let recRead = null;
const REC_AI_SRC = 'Uploaded file (AI-read)';
function loadScript(src){ return new Promise((res, rej) => { if(document.querySelector('script[src="' + src + '"]')) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }
async function pdfLib(){
  if(!window.pdfjsLib){ await loadScript('/vendor/pdfjs/pdf.min.js'); window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js'; }
  return window.pdfjsLib;
}
async function shrinkTo(src, max, q){
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const k = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * k)); c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q);
}
// Returns { texts: [...] } for PDFs with real text, or { images: [...] } for scans and photos.
async function recordPieces(f){
  if(/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)){
    const lib = await pdfLib(); const doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    const pages = Math.min(doc.numPages, 8); let all = '';
    for(let p = 1; p <= pages; p++){ const pg = await doc.getPage(p); const tc = await pg.getTextContent(); all += '\n--- page ' + p + ' ---\n' + tc.items.map(i => i.str).join(' '); }
    all = all.replace(/[ \t]+/g, ' ').trim();
    if(all.replace(/--- page \d+ ---/g, '').trim().length >= 200){
      const texts = []; for(let i = 0; i < all.length && texts.length < 3; i += 12000) texts.push(all.slice(i, i + 12000)); return { texts, pages: doc.numPages };
    }
    const images = [];
    for(let p = 1; p <= Math.min(doc.numPages, 2); p++){ const pg = await doc.getPage(p); const vp0 = pg.getViewport({ scale: 1 }); const vp = pg.getViewport({ scale: Math.min(2.5, 1500 / vp0.width) });
      const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height; await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; images.push(cv.toDataURL('image/jpeg', 0.82)); }
    return { images, pages: doc.numPages };
  }
  const url = URL.createObjectURL(f); try{ return { images: [await shrinkTo(url, 1600, 0.85)], pages: 1 }; } finally { URL.revokeObjectURL(url); }
}
function mergeReads(list){
  const out = { date: '', doctor: '', labs: [], meds: [], conditions: [], allergies: [], summary: '' }; const seen = new Set();
  list.forEach(r => { if(!r) return; out.date = out.date || r.date || ''; out.doctor = out.doctor || r.doctor || ''; out.summary = out.summary || r.summary || '';
    ['labs', 'meds', 'conditions', 'allergies'].forEach(k => (r[k] || []).forEach(x => { const key = k + '|' + JSON.stringify(x).toLowerCase(); if(!seen.has(key)){ seen.add(key); out[k].push(x); } })); });
  return out;
}
async function onRecordUpload(inp){
  const f = inp.files && inp.files[0]; inp.value = ''; if(!f) return;
  const box = document.getElementById('recAiBox');
  const say = (t, busy) => { box.innerHTML = '<div class="sub" style="margin-top:12px;">' + (busy ? '<span class="spin"></span> ' : '') + escapeHtml(t) + '</div>'; };
  const demo = typeof OFF !== 'undefined' && OFF.demo;
  if(!demo && !currentUserId){ say('Sign in to read a record.'); return; }
  if(f.size > 25 * 1024 * 1024){ say('That file is too big. Try a file under 25 MB, or a photo of one page.'); return; }
  if(!demo && lsGet('mct-recai-ok', '0') !== '1'){
    const ok = await confirmDialog('To read this file, the text (or a picture of the page) is sent to our AI service, Cloudflare Workers AI, for this one request. We do not keep the file. The AI can misread things, so you will check every item before anything is saved. Continue?');
    if(!ok) return; storageSet('mct-recai-ok', '1');
  }
  say('Opening your file…', true);
  let pieces; try{ pieces = await recordPieces(f); }catch(e){ say('That file could not be opened. Try a PDF, or a clear photo of the page.'); return; }
  if(demo){ recRead = { date: todayStr(), doctor: 'Dr. Sample, Rheumatology', summary: 'Lab report (sample result in demo mode).', labs: [{ name: 'C-reactive protein (CRP)', value: '12.4', num: 12.4, unit: 'mg/L', range: '0-10', flag: 'high', date: '' }, { name: 'ESR', value: '28', num: 28, unit: 'mm/hr', range: '0-20', flag: 'high', date: '' }], meds: [{ name: 'Methotrexate', dose: '15 mg weekly' }], conditions: [{ name: 'Rheumatoid arthritis' }], allergies: [], pick: {}, file: f.name, sample: true }; renderRecRead(); return; }
  const calls = (pieces.texts || []).map(t => ({ text: t })).concat((pieces.images || []).map(i => ({ image: i })));
  say('Reading ' + (calls.length > 1 ? calls.length + ' parts of ' : '') + 'your file… this can take up to a minute.', true);
  const results = [];
  for(const body of calls){
    try{
      const { data, error } = await supabaseClient.functions.invoke('help-ai', { body: Object.assign({ mode: 'record' }, body) });
      if(error || !data){ say('Could not reach the reader. Check your connection and try again.'); return; }
      if(data.error === 'not_configured'){ say('Record reading is not set up yet.'); return; }
      if(data.limit){ say('You have reached today\'s limit for AI requests. Try again tomorrow.'); return; }
      if(!data.error) results.push(data);
    }catch(e){ say('Something went wrong. Try again.'); return; }
  }
  const r = mergeReads(results);
  if(!results.length){ say('I could not read that file. Try a clearer photo or a PDF.'); return; }
  if(!r.labs.length && !r.meds.length && !r.conditions.length && !r.allergies.length){ say('No lab results, medicines, conditions or allergies were found in that file.'); return; }
  recRead = Object.assign(r, { pick: {}, file: f.name }); renderRecRead();
}
function recKey(k, i){ return k + i; }
function renderRecRead(){
  const box = document.getElementById('recAiBox'); if(!box) return; if(!recRead){ box.innerHTML = ''; return; }
  const r = recRead, on = (k, i) => r.pick[recKey(k, i)] !== false;
  const row = (k, i, html) => '<label class="ra-row"><input type="checkbox" ' + (on(k, i) ? 'checked' : '') + ' onchange="recRead.pick[\'' + recKey(k, i) + '\']=this.checked"><span>' + html + '</span></label>';
  const sec = (title, k, fmt) => (r[k] && r[k].length) ? '<div class="ra-sec"><b>' + title + '</b>' + r[k].map((x, i) => row(k, i, fmt(x))).join('') + '</div>' : '';
  box.innerHTML = '<div class="ms-card ra-card"><b>Check what the AI read</b>'
    + '<div class="ra-warn" role="note">Read by AI from <i>' + escapeHtml(r.file || 'your file') + '</i>. AI can misread numbers or names. Compare each item with your document and untick anything that is wrong. Nothing is saved until you tap Save.</div>'
    + (r.summary ? '<div class="sub">' + escapeHtml(r.summary) + '</div>' : '')
    + '<div class="ra-meta"><label>Date of the document<input type="date" id="raDate" value="' + escapeHtml(r.date || '') + '"></label><label>Doctor or clinic<input id="raDoc" maxlength="80" value="' + escapeHtml(r.doctor || '') + '"></label></div>'
    + sec('Lab results', 'labs', l => escapeHtml(l.name) + ': <b>' + escapeHtml(l.value) + (l.unit ? ' ' + escapeHtml(l.unit) : '') + '</b>' + (l.range ? ' <small>(range ' + escapeHtml(l.range) + ')</small>' : '') + (l.flag ? ' <small class="ra-flag">' + escapeHtml(l.flag) + '</small>' : '') + (l.date ? ' <small>' + escapeHtml(l.date) + '</small>' : ''))
    + sec('Medicines', 'meds', m => escapeHtml(m.name) + (m.dose ? ' <b>' + escapeHtml(m.dose) + '</b>' : '') + ' <small>(you will be asked before any dose on your list changes)</small>')
    + sec('Conditions', 'conditions', x => escapeHtml(x.name))
    + sec('Allergies', 'allergies', x => escapeHtml(x.name) + (x.reaction ? ' <small>(' + escapeHtml(x.reaction) + ')</small>' : ''))
    + '<div style="display:flex;gap:8px;margin-top:12px;"><button class="primary" onclick="saveRecRead()">Save checked items</button><button class="ghost" onclick="recRead=null;renderRecRead()">Cancel</button></div></div>';
}
function saveRecRead(){
  const r = recRead; if(!r) return; ensureExtras();
  const dEl = document.getElementById('raDate'), docEl = document.getElementById('raDoc');
  const docDate = /^\d{4}-\d{2}-\d{2}$/.test(dEl && dEl.value || '') ? dEl.value : todayStr();
  const doctor = String(docEl && docEl.value || r.doctor || 'Uploaded record').slice(0, 80);
  const pick = (k) => (r[k] || []).filter((x, i) => r.pick[recKey(k, i)] !== false);
  const labs = pick('labs').map(l => cleanLab(Object.assign({}, l, { date: l.date || docDate, source: REC_AI_SRC }))).filter(Boolean);
  const conds = pick('conditions').map(c => cleanCond({ name: c.name, status: 'active', since: '', source: REC_AI_SRC })).filter(Boolean);
  const alls = pick('allergies').map(a => cleanAllergy({ name: a.name, reaction: a.reaction, severity: '', source: REC_AI_SRC })).filter(Boolean);
  const prev = state.records || {}; const k3 = x => (x.name + '|' + (x.date || '') + '|' + (x.value || '')).toLowerCase();
  const have = new Set((prev.labs || []).map(k3)), haveC = new Set((prev.conditions || []).map(x => x.name.toLowerCase())), haveA = new Set((prev.allergies || []).map(x => x.name.toLowerCase()));
  const nl = labs.filter(l => !have.has(k3(l))), nc = conds.filter(c => !haveC.has(c.name.toLowerCase())), na = alls.filter(a => !haveA.has(a.name.toLowerCase()));
  state.records = { labs: (prev.labs || []).concat(nl).slice(-400), conditions: (prev.conditions || []).concat(nc).slice(-80), allergies: (prev.allergies || []).concat(na).slice(-50), updated: Date.now() };
  const meds = pick('meds').filter(m => m.name).map(m => ({ name: m.name, dose: m.dose || '' }));
  const changes = meds.length ? applyMedList(meds) : [];
  state.visitNotes.push({ id: 'up_' + Date.now().toString(36), date: docDate, doctor, note: ((r.summary ? r.summary + '\n' : '') + 'Read by AI from an uploaded file and checked by you.').slice(0, 2000), seen: false, undone: false, changes: changes.slice(0, 20) });
  recRead = null; renderRecRead(); scheduleAutosave();
  try{ renderRecordsCard(); renderDoctorUi(); renderMedGroups(); renderHome(); }catch(e){}
  const pend = changes.filter(c => c.pending).length;
  showToast('Saved ✓ ' + nl.length + ' lab result' + (nl.length === 1 ? '' : 's') + (pend ? ' · ' + pend + ' dose change' + (pend === 1 ? '' : 's') + ' to review' : ''));
}


/* ---------- Pain body map ---------- */
const BODY = [
  ['head', 'Head', 50, 7], ['neck', 'Neck', 50, 15], ['sh_r', 'Right shoulder', 33, 21, 1], ['sh_l', 'Left shoulder', 67, 21, 1],
  ['chest', 'Chest', 50, 27, 0, 'front'], ['upback', 'Upper back', 50, 27, 0, 'back'], ['el_r', 'Right elbow', 24, 37, 1], ['el_l', 'Left elbow', 76, 37, 1],
  ['belly', 'Belly', 50, 40, 0, 'front'], ['lowback', 'Lower back', 50, 40, 0, 'back'], ['hand_r', 'Right wrist and hand', 17, 50, 1], ['hand_l', 'Left wrist and hand', 83, 50, 1],
  ['hip_r', 'Right hip', 40, 51, 1], ['hip_l', 'Left hip', 60, 51, 1], ['knee_r', 'Right knee', 42, 71, 1], ['knee_l', 'Left knee', 58, 71, 1], ['foot_r', 'Right ankle and foot', 42, 92, 1], ['foot_l', 'Left ankle and foot', 58, 92, 1]
];
const BODY_LV = ['', 'mild', 'moderate', 'severe'];
let bodySide = 'front';
function bodyLabel(id){ const b = BODY.find(x => x[0] === id); return b ? b[1] : id; }
function bodySpots(side){ return BODY.filter(b => !b[5] || b[5] === side).map(b => { const x = (b[4] && side === 'back') ? 100 - b[2] : b[2]; return { id: b[0], label: b[1], x, y: b[3] }; }); }
const BODY_SVG = '<svg class="bm-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><circle cx="50" cy="7" r="5.5"/><rect x="47" y="12" width="6" height="5" rx="2"/><rect x="36" y="17" width="28" height="33" rx="8"/><path d="M37 20 L22 37 L16 51" /><path d="M63 20 L78 37 L84 51"/><path d="M44 49 L42 71 L42 93"/><path d="M56 49 L58 71 L58 93"/></svg>';
function setBodySide(s){ bodySide = s; const f = document.getElementById('bmFront'), b = document.getElementById('bmBack'); if(f){ f.classList.toggle('on', s === 'front'); f.setAttribute('aria-pressed', s === 'front'); } if(b){ b.classList.toggle('on', s === 'back'); b.setAttribute('aria-pressed', s === 'back'); } renderBodyMap(); }
function renderBodyMap(){
  const el = document.getElementById('bodyMap'); if(!el) return;
  const cur = (state.logs[viewingDate] || {}).body || {};
  el.innerHTML = '<div class="bm">' + BODY_SVG + bodySpots(bodySide).map(s => { const v = cur[s.id] || 0; return '<button class="bm-dot lv' + v + '" style="left:' + s.x + '%;top:' + s.y + '%" onclick="tapBody(\'' + s.id + '\')" aria-label="' + escapeHtml(s.label) + (v ? ', ' + BODY_LV[v] : ', no pain') + '"><span aria-hidden="true">' + (v || '') + '</span></button>'; }).join('') + '</div>'
    + '<div class="bm-list">' + (Object.keys(cur).length ? Object.keys(cur).map(k => escapeHtml(bodyLabel(k)) + ' <b>' + BODY_LV[cur[k]] + '</b>').join(' · ') : 'Nothing marked ' + (viewingDate === todayStr() ? 'today' : 'this day') + '.') + '</div>';
}
function tapBody(id){
  const log = ensureLog(viewingDate); if(!log.body || typeof log.body !== 'object') log.body = {};
  const v = ((log.body[id] || 0) + 1) % 4; if(v) log.body[id] = v; else delete log.body[id];
  if(!Object.keys(log.body).length) delete log.body;
  scheduleAutosave(); renderBodyMap();
  const btn = [...document.querySelectorAll('#bodyMap .bm-dot')].find(b => (b.getAttribute('onclick') || '').indexOf("'" + id + "'") >= 0); if(btn) btn.focus();
}
function bodyStats(days){
  const t = todayStr(), cnt = {}, sum = {}; let n = 0;
  for(let i = 0; i < days; i++){ const l = state.logs[addDays(t, -i)]; if(!l) continue; if(l.body){ n++; Object.keys(l.body).forEach(k => { cnt[k] = (cnt[k] || 0) + 1; sum[k] = (sum[k] || 0) + l.body[k]; }); } }
  return { n, list: Object.keys(cnt).map(k => ({ id: k, label: bodyLabel(k), days: cnt[k], avg: sum[k] / cnt[k] })).sort((a, b) => b.days - a.days || b.avg - a.avg) };
}
function renderBodyHeat(){
  const el = document.getElementById('bodyHeat'); if(!el) return;
  const st = bodyStats(trendRange);
  if(!st.list.length){ el.innerHTML = '<div class="neutral">Mark where it hurts on the Check in screen. The spots that bother you most will show up here.</div>'; return; }
  const max = st.list[0].days, by = {}; st.list.forEach(x => by[x.id] = x);
  const map = side => '<div class="bm bm-small"><div class="bm-cap">' + (side === 'front' ? 'Front' : 'Back') + '</div>' + BODY_SVG + bodySpots(side).map(s => { const x = by[s.id]; if(!x) return ''; const r = 0.35 + 0.65 * (x.days / max); return '<span class="bm-heat" style="left:' + s.x + '%;top:' + s.y + '%;transform:translate(-50%,-50%) scale(' + r.toFixed(2) + ')" title="' + escapeHtml(s.label) + '"></span>'; }).join('') + '</div>';
  el.innerHTML = '<div class="bm-pair">' + map('front') + map('back') + '</div><div class="sub" style="margin-top:8px;">Last ' + trendRange + ' days. Bigger circles mean more days.</div>'
    + st.list.slice(0, 6).map(x => '<div class="mrow"><b>' + escapeHtml(x.label) + '</b> <span>' + x.days + ' day' + (x.days === 1 ? '' : 's') + ' · mostly ' + BODY_LV[Math.max(1, Math.min(3, Math.round(x.avg)))] + '</span></div>').join('');
}

/* ---------- Symptoms that show up together ---------- */
function coocPairs(days){
  const t = todayStr(), sets = [];
  for(let i = 0; i < days; i++){ const l = gateLog(state.logs[addDays(t, -i)]); if(!l) continue; const s = new Set(); Object.values(l.symptomsByCondition || {}).forEach(a => (a || []).forEach(x => s.add(x))); sets.push(s); }
  const N = sets.length, one = {}, two = {};
  sets.forEach(s => { const a = [...s].sort(); a.forEach(x => one[x] = (one[x] || 0) + 1); for(let i = 0; i < a.length; i++) for(let j = i + 1; j < a.length; j++){ const k = a[i] + '\u0001' + a[j]; two[k] = (two[k] || 0) + 1; } });
  return { N, list: Object.keys(two).map(k => { const [x, y] = k.split('\u0001'), both = two[k]; const lift = N ? (both / N) / ((one[x] / N) * (one[y] / N)) : 0; return { x, y, both, ox: one[x], oy: one[y], lift }; })
    .filter(p => p.both >= 3 && p.lift >= 1.2).sort((p, q) => q.both - p.both || q.lift - p.lift) };
}
function renderCooc(){
  const el = document.getElementById('coocBox'); if(!el) return;
  const r = coocPairs(Math.max(trendRange, 30));
  if(!r.list.length){ el.innerHTML = '<div class="neutral">Once you have logged symptoms on a few days, symptoms that tend to come together will show up here.</div>'; return; }
  el.innerHTML = r.list.slice(0, 5).map(p => { const a = p.ox <= p.oy ? p : { x: p.y, y: p.x, ox: p.oy }; return '<div class="flag"><b>' + escapeHtml(a.x) + '</b> and <b>' + escapeHtml(a.y) + '</b>: together on ' + p.both + ' of the ' + a.ox + ' days with ' + escapeHtml(a.x) + '.</div>'; }).join('')
    + '<p class="learn-note">Symptoms that travel together can be worth mentioning to your doctor. This is a pattern in your entries, not a diagnosis.</p>';
}

/* ---------- Emergency card QR code (works offline: the text is inside the code, no link) ---------- */
function medQrText(){
  const m = state.medicalId || {}, L = ['MEDICAL ID'];
  if(m.name) L.push('Name: ' + m.name); if(m.bloodType) L.push('Blood type: ' + m.bloodType); if(m.allergies) L.push('Allergies: ' + m.allergies);
  if(state.conditions.length) L.push('Conditions: ' + state.conditions.map(c => c.name).join(', '));
  if(state.meds.length) L.push('Medicines: ' + state.meds.map(x => x.name + (x.dose ? ' ' + x.dose : '')).join(', '));
  if(m.contactName || m.contactPhone) L.push('Emergency contact: ' + [m.contactName, m.contactPhone].filter(Boolean).join(' '));
  if(m.notes) L.push('Notes: ' + m.notes);
  return L.join('\n').slice(0, 900);
}
async function toggleMedQr(){
  const box = document.getElementById('midQr'), btn = document.getElementById('midQrBtn'); if(!box) return;
  if(!box.hidden){ box.hidden = true; box.innerHTML = ''; btn.textContent = 'Show QR code'; return; }
  try{ if(!window.qrcode) await loadScript('vendor/qrcode.js'); }catch(e){ showToast('Could not make the QR code'); return; }
  const q = window.qrcode(0, 'M'); window.qrcode.stringToBytes = s => Array.from(new TextEncoder().encode(s)); q.addData(medQrText(), 'Byte'); q.make();
  box.innerHTML = '<div class="mid-qr">' + q.createSvgTag({ cellSize: 4, margin: 3, scalable: true, alt: 'QR code with this Medical ID' }) + '</div><div class="sub" style="text-align:center;">Any phone camera can read it, even without internet. It shows the same details as this screen.</div>';
  box.hidden = false; btn.textContent = 'Hide QR code';
}

/* ---------- Cycle: fertile-window estimate and pregnancy mode ---------- */
function pregWeek(due){ const days = 280 - Math.round((parseDate(due) - parseDate(todayStr())) / 864e5); return { w: Math.floor(days / 7), d: days % 7, days }; }
function startPregnancy(){
  const v = prompt('Due date (YYYY-MM-DD). Your doctor or midwife can tell you this.', addDays(todayStr(), 200)); if(!v) return;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v.trim()) || Math.abs(parseDate(v.trim()) - parseDate(todayStr())) > 300 * 864e5){ showToast('Please enter a date like 2027-06-30'); return; }
  state.pregnancy = { due: v.trim() }; scheduleAutosave(); renderCycle();
}
function endPregnancy(){ delete state.pregnancy; scheduleAutosave(); renderCycle(); }
{ const _rc = renderCycle; renderCycle = function(){
  _rc.apply(this, arguments);
  const el = document.getElementById('cycleCard'); if(!el || el.style.display === 'none') return;
  const p = state.pregnancy;
  if(p && p.due){
    const w = pregWeek(p.due), due = parseDate(p.due).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
    el.innerHTML = '<h2>Pregnancy</h2><div class="fx-big"><b>' + (w.days < 0 ? '0' : w.w) + '</b><span>week' + (w.w === 1 ? '' : 's') + (w.d > 0 && w.days >= 0 ? ' and ' + w.d + ' day' + (w.d === 1 ? '' : 's') : '') + '</span></div>'
      + '<div class="sub">Due date ' + escapeHtml(due) + '. Keep logging symptoms and medicines as usual, and check every medicine with your doctor or pharmacist during pregnancy.</div>'
      + '<button class="ghost" style="margin-top:10px;" onclick="endPregnancy()">End pregnancy tracking</button>';
    return;
  }
  const flow = d => { const c = (state.logs[d] || {}).cycle; return c === 'light' || c === 'medium' || c === 'heavy'; };
  const starts = Object.keys(state.logs).sort().filter(d => flow(d) && !flow(addDays(d, -1))), gaps = [];
  for(let i = 1; i < starts.length; i++){ const g = Math.round((parseDate(starts[i]) - parseDate(starts[i - 1])) / 864e5); if(g >= 21 && g <= 45) gaps.push(g); }
  let extra = '';
  if(starts.length && gaps.length >= 2){
    const avg = Math.round(gaps.reduce((x, y) => x + y, 0) / gaps.length), next = addDays(starts[starts.length - 1], avg), ov = addDays(next, -14);
    const fmt = d => parseDate(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    extra = '<div class="sub" style="margin-top:8px;">Estimated fertile days: <b>' + fmt(addDays(ov, -5)) + ' – ' + fmt(addDays(ov, 1)) + '</b>. This is a rough calendar estimate and <b>not birth control</b>; cycles vary.</div>';
  }
  el.insertAdjacentHTML('beforeend', extra + '<button class="ghost" style="margin-top:10px;" onclick="startPregnancy()">I\'m pregnant</button>');
}; }

{ const _rle2 = renderLogExtras; renderLogExtras = function(){ _rle2.apply(this, arguments); try{ renderBodyMap(); }catch(e){} }; }
{ const _rti2 = renderTriggerInsights; renderTriggerInsights = function(){ _rti2.apply(this, arguments); try{ renderBodyHeat(); renderCooc(); }catch(e){} }; }
{ const _rr2 = renderReport; renderReport = function(){ _rr2.apply(this, arguments); try{ const b = document.getElementById('reportBody'), st = bodyStats(trendRange); if(b && st.list.length && !b.querySelector('.body-blk')){ const w = document.createElement('div'); w.className = 'body-blk'; w.innerHTML = '<div class="report-block"><h3>Where it hurt</h3><p>' + st.list.slice(0, 6).map(x => escapeHtml(x.label) + ' (' + x.days + ' day' + (x.days === 1 ? '' : 's') + ', mostly ' + BODY_LV[Math.max(1, Math.min(3, Math.round(x.avg)))] + ')').join(', ') + '.</p></div>'; const worth = [...b.querySelectorAll('.report-block h3')].find(x => /Worth discussing/.test(x.textContent)); if(worth) worth.parentNode.before(w); else b.appendChild(w); } }catch(e){} }; }


/* ---------- Ask AI about your own data (opt-in; a summary is built on the device) ---------- */
function dataSummary(days){
  const t = todayStr(), L = [];
  L.push('Today: ' + t + '. Conditions: ' + (state.conditions.map(c => c.name).join(', ') || 'none') + '.');
  if(state.meds.length) L.push('Medicines now: ' + state.meds.map(m => m.name + (m.dose ? ' ' + m.dose : '') + ' (' + m.time + ')').join('; ') + '.');
  const ch = []; (state.visitNotes || []).forEach(n => (n.changes || []).filter(c => c.applied && !c.undone).forEach(c => ch.push(n.date + ' ' + c.medName + (c.from ? ' ' + c.from + ' -> ' : ' ') + c.to)));
  (state.events || []).forEach(e => ch.push(e.date + ' event: ' + e.label));
  if(ch.length) L.push('Changes and events: ' + ch.sort().slice(-20).join('; ') + '.');
  const labs = ((state.records || {}).labs || []).slice().sort((a, b) => a.date.localeCompare(b.date)).slice(-25);
  if(labs.length) L.push('Lab results: ' + labs.map(l => l.date + ' ' + l.name + ' ' + l.value + (l.unit ? ' ' + l.unit : '') + (l.flag ? ' (' + l.flag + ')' : '')).join('; ') + '.');
  L.push('Daily entries (pain, energy, mood 0-10; sleep hours):');
  for(let i = days - 1; i >= 0; i--){
    const ds = addDays(t, -i), l = gateLog(state.logs[ds]); if(!l) continue;
    const syms = []; Object.values(l.symptomsByCondition || {}).forEach(a => (a || []).forEach(x => syms.push(x)));
    const meds = (l.medsOn || []).map(id => (state.meds.find(m => m.id === id) || {}).name).filter(Boolean);
    const parts = [ds, 'pain ' + l.pain, 'energy ' + l.energy, 'mood ' + l.mood];
    if(hasSleep(l) && l.sleepSource !== 'device') parts.push('sleep ' + l.sleep);   // watch and wearable data is never sent to AI
    if(syms.length) parts.push('symptoms ' + syms.join('/'));
    if((l.triggers || []).length) parts.push('triggers ' + l.triggers.join('/'));
    if((l.foods || []).length) parts.push('ate ' + l.foods.join('/'));
    if(l.body) parts.push('hurt ' + Object.keys(l.body).map(bodyLabel).join('/'));
    if(meds.length) parts.push('took ' + meds.join('/'));
    if(l.measures){ ['pga', 'stiff'].forEach(k => { if(l.measures[k] != null) parts.push(k + ' ' + l.measures[k]); }); }
    L.push(parts.join(', '));
  }
  return L.join('\n').slice(-9500);
}
async function askMyData(){
  const inp = document.getElementById('askDataIn'), out = document.getElementById('askDataOut'); if(!inp || !out) return;
  const q = inp.value.trim(); if(q.length < 3){ inp.focus(); return; }
  const say = (t, busy) => { out.innerHTML = '<div class="sub" style="margin-top:10px;">' + (busy ? '<span class="spin"></span> ' : '') + escapeHtml(t) + '</div>'; };
  const demo = typeof OFF !== 'undefined' && OFF.demo;
  if(!demo && !currentUserId){ say('Sign in to ask about your data.'); return; }
  if(!Object.keys(state.logs).length){ say('Log a few days first, then ask.'); return; }
  if(!demo && lsGet('mct-askdata-ok', '0') !== '1'){
    const ok = await confirmDialog('To answer, a summary of your last 60 days (scores, symptoms, foods, where it hurt, medicines and doses, lab results and events, but not your name, notes or watch data) is sent to our AI service, Cloudflare Workers AI, for this one question. We do not keep it. Answers are patterns, not medical advice. Continue?');
    if(!ok) return; storageSet('mct-askdata-ok', '1');
  }
  if(demo){ out.innerHTML = '<div class="ask-ans">In this demo: your pain averaged about 1.8 points higher on days after dairy, and it eased in the last 4 weeks, when you logged vegetables more often. There are only a few weeks of data, so this is an early pattern.<br><br><i>Patterns in your data, not medical advice.</i></div>'; return; }
  say('Looking through your entries…', true);
  try{
    const { data, error } = await supabaseClient.functions.invoke('ask-data', { body: { question: q, summary: dataSummary(60) } });
    if(error || !data){ say('Could not reach the assistant. Check your connection and try again.'); return; }
    if(data.error === 'not_configured'){ say('This is not set up yet.'); return; }
    if(data.limit){ say('You have reached today\'s limit for AI requests. Try again tomorrow.'); return; }
    if(!data.reply){ say('Something went wrong. Try again.'); return; }
    out.innerHTML = '<div class="ask-ans">' + escapeHtml(data.reply).replace(/\n/g, '<br>') + '</div>';
  }catch(e){ say('Something went wrong. Try again.'); }
}


/* ---------- Family profiles: other people's tracking lives in state._fam.store; the open profile is the top-level state ---------- */
function famObj(){ return state._fam || null; }
function onMainProfile(){ const f = famObj(); return !f || f.active === 'me'; }
function sanitizeFam(f){
  if(!f || typeof f !== 'object') return undefined;
  const okId = id => id === 'me' || /^p_[a-z0-9]{6,20}$/.test(id);
  const list = (Array.isArray(f.list) ? f.list : []).filter(p => p && okId(p.id)).slice(0, 7).map(p => ({ id: p.id, name: String(p.name || (p.id === 'me' ? 'Me' : 'Profile')).slice(0, 40) }));
  if(!list.some(p => p.id === 'me')) list.unshift({ id: 'me', name: 'Me' });
  const active = list.some(p => p.id === f.active) ? f.active : 'me';
  const store = {}; Object.keys(f.store || {}).forEach(k => { if(k !== active && list.some(p => p.id === k) && f.store[k] && typeof f.store[k] === 'object'){ const sub = Object.assign({}, f.store[k]); delete sub._fam; store[k] = _sanitizeStateBase(sub); } });
  return list.length > 1 ? { list, active, store } : undefined;
}
const _sanitizeStateBase = sanitizeState;
sanitizeState = function(s){ const fam = s && s._fam; if(s) delete s._fam; const out = _sanitizeStateBase(s); const f = sanitizeFam(fam); if(f) out._fam = f; else delete out._fam; return out; };
function profName(){ const f = famObj(); if(!f) return 'Me'; const p = f.list.find(x => x.id === f.active); return p ? p.name : 'Me'; }
function renderProfBanner(){
  const b = document.getElementById('profBanner'); if(!b) return;
  if(onMainProfile()){ b.hidden = true; b.innerHTML = ''; return; }
  b.hidden = false; b.innerHTML = 'Tracking for <b>' + escapeHtml(profName()) + '</b> · <button onclick="switchProfile(\'me\')">Back to me</button>';
}
function renderFamily(){
  const el = document.getElementById('famList'); if(!el) return; const f = famObj();
  const list = f ? f.list : [{ id: 'me', name: 'Me' }], active = f ? f.active : 'me';
  el.innerHTML = list.map(p => '<div class="mrow fam-row"><span><b>' + escapeHtml(p.name) + '</b>' + (p.id === 'me' ? ' <small>(you)</small>' : '') + (p.id === active ? ' <small class="fam-on">open now</small>' : '') + '</span><span>' + (p.id === active ? '' : '<button class="ghost" onclick="switchProfile(\'' + p.id + '\')">Open</button> ') + (p.id === 'me' ? '' : '<button class="ghost" onclick="renameFamily(\'' + p.id + '\')">Rename</button> <button class="ghost" onclick="removeFamily(\'' + p.id + '\')">Remove</button>') + '</span></div>').join('');
}
function addFamily(){
  const inp = document.getElementById('famName'), name = (inp && inp.value || '').trim(); if(!name){ if(inp) inp.focus(); return; }
  if(!state._fam) state._fam = { list: [{ id: 'me', name: 'Me' }], active: 'me', store: {} };
  if(state._fam.list.length >= 7){ showToast('Up to 6 extra profiles'); return; }
  const id = 'p_' + Math.random().toString(36).slice(2, 10);
  state._fam.list.push({ id, name: name.slice(0, 40) }); state._fam.store[id] = emptyState(); inp.value = '';
  scheduleAutosave(); renderFamily(); showToast('Added ' + name + '. Tap Open to start tracking for them.');
}
function renameFamily(id){ const f = famObj(); const p = f && f.list.find(x => x.id === id); if(!p) return; const v = prompt('New name', p.name); if(!v || !v.trim()) return; p.name = v.trim().slice(0, 40); scheduleAutosave(); renderFamily(); renderProfBanner(); }
async function removeFamily(id){
  const f = famObj(); const p = f && f.list.find(x => x.id === id); if(!p || id === 'me') return;
  if(!(await confirmDialog('Remove ' + p.name + '? All of their check-ins, medicines and notes will be deleted. This cannot be undone.', true))) return;
  if(f.active === id) switchProfile('me');
  const g = famObj(); g.list = g.list.filter(x => x.id !== id); delete g.store[id];
  if(g.list.length <= 1) delete state._fam;
  scheduleAutosave(); renderFamily(); showToast('Removed');
}
function switchProfile(id){
  const f = famObj(); if(!f || f.active === id || !f.list.some(p => p.id === id)) return;
  const cur = {}; Object.keys(state).forEach(k => { if(k !== '_fam') cur[k] = state[k]; });
  f.store[f.active] = cur;
  const next = f.store[id] || emptyState(); delete f.store[id];
  f.active = id; state = sanitizeState(Object.assign({}, next, { _fam: f }));
  viewingDate = todayStr(); try{ recRead = null; }catch(e){}
  scheduleAutosave(); render(); renderProfBanner(); try{ renderFamily(); }catch(e){}
  showToast(id === 'me' ? 'Back to your profile' : 'Now tracking for ' + profName());
  if(id !== 'me' && !state.conditions.length){ try{ closeAccount(); }catch(e){} openOnboarding(); }
}
{ const _rnd = render; render = function(){ _rnd.apply(this, arguments); try{ renderProfBanner(); }catch(e){} }; }

/* ---------- Simple mode: tools can be switched on or off (Settings > Features) ----------
   state.features holds the switches. Accounts made before simple mode have no state.features,
   so everything stays on for them; new accounts and family profiles start simple. */
const FEATURES = [
  { k: 'food', t: 'Food and exercise', d: 'Log meals and workouts, and see which foods line up with symptoms.' },
  { k: 'body', t: 'Body map', d: 'Tap where it hurts on a body outline.' },
  { k: 'details', t: 'Extra check-in details', d: 'Condition-specific measures, energy budget, rough moments and events.' },
  { k: 'patterns', t: 'More patterns', d: 'Sleep, symptoms that show up together, weather, photo timeline and experiments.' },
  { k: 'ai', t: 'AI helpers', d: 'Ask questions about your entries and read records with AI. You still agree before anything is sent.' },
  { k: 'records', t: 'Health records', d: 'Connect patient portals like MyChart, VA or Medicare.' },
  { k: 'family', t: 'Family profiles', d: 'Track for a child or parent under your login.' },
  { k: 'library', t: 'Care library', d: 'Plain-language articles about your conditions.' },
];
const SIMPLE_FEATURES = () => FEATURES.reduce((o, f) => (o[f.k] = false, o), {});
function featOn(k){ const f = state && state.features; return !f || f[k] !== false; }
function applyFeatures(){
  const b = document.body; if(!b) return;
  FEATURES.forEach(f => b.classList.toggle('nf-' + f.k, !featOn(f.k)));
  { const cv = b.dataset.view; if((cv === 'fitness' && !featOn('food')) || (cv === 'library' && !featOn('library'))) switchView('home'); }
}
function renderFeatures(){
  const el = document.getElementById('featList'); if(!el) return;
  el.innerHTML = FEATURES.map(f => '<div class="quiet-row feat-row"><span id="ftl-' + f.k + '"><b>' + escapeHtml(f.t) + '</b><small>' + escapeHtml(f.d) + '</small></span>'
    + '<div class="toggle' + (featOn(f.k) ? ' on' : '') + '" role="switch" tabindex="0" aria-checked="' + featOn(f.k) + '" aria-labelledby="ftl-' + f.k + '" onclick="toggleFeature(\'' + f.k + '\')" onkeydown="if(event.key===\' \'||event.key===\'Enter\'){event.preventDefault();toggleFeature(\'' + f.k + '\')}"><span class="knob"></span></div></div>').join('');
}
function toggleFeature(k){
  if(!FEATURES.some(f => f.k === k)) return;
  const all = FEATURES.reduce((o, f) => (o[f.k] = featOn(f.k), o), {});
  all[k] = !all[k]; state.features = all;
  scheduleAutosave(); applyFeatures(); renderFeatures();
  showToast((all[k] ? 'Turned on: ' : 'Turned off: ') + FEATURES.find(f => f.k === k).t);
}
function setAllFeatures(on){
  state.features = FEATURES.reduce((o, f) => (o[f.k] = !!on, o), {});
  scheduleAutosave(); applyFeatures(); renderFeatures();
  showToast(on ? 'Every tool is on' : 'Simple mode is on');
}
{ // new accounts and new family profiles start simple
  const _emptyBase = emptyState;
  emptyState = function(){ const s = _emptyBase.apply(this, arguments); s.features = SIMPLE_FEATURES(); return s; };
  const _sanFeat = sanitizeState;
  sanitizeState = function(s){
    const raw = s && s.features; const out = _sanFeat(s);
    if(raw && typeof raw === 'object' && !Array.isArray(raw)){ const f = {}; FEATURES.forEach(x => { if(typeof raw[x.k] === 'boolean') f[x.k] = raw[x.k]; }); out.features = f; }
    else delete out.features;
    return out;
  };
  const _renderFeat = render;
  render = function(){ const r = _renderFeat.apply(this, arguments); try{ applyFeatures(); }catch(e){} return r; };
  if(SET_PANES.indexOf('features') < 0) SET_PANES.push('features');
  const _ssp = showSetPane;
  showSetPane = function(name){ _ssp.apply(this, arguments); if(name === 'features') renderFeatures(); };
}

/* ---------- Judge tour: a guided walk through the main story (?demo=judge, or "Take the tour" in any demo) ---------- */
const JUDGE_STEPS = [
  { view: 'home', sel: '#view-home .ribbon-wrap', t: 'Two weeks at a glance',
    d: 'Every check-in colours a day: green is a good day, amber is mixed, red is a flare. Someone with a chronic condition can see how they have really been doing in one second, instead of trying to remember.' },
  { view: 'log', sel: '#view-log .card', has: 'How are you today', t: 'A check-in takes about 10 seconds',
    d: 'Tap pain, energy and mood. Symptoms, medicines and notes are optional, and everything saves by itself, even with no internet.' },
  { view: 'trends', sel: '#view-trends [data-feat~="food"]', t: 'Patterns people miss',
    d: 'Beyond Today lines up what you logged and points out patterns, like pain running higher the day after dairy. It describes your own data and never diagnoses.' },
  { view: 'appointments', sel: '#visitQsCard', t: 'Questions for the next visit',
    d: 'Jot questions down when you think of them, so nothing is forgotten in a short appointment. Medicines, appointments and visit notes live here too.' },
  { view: 'report', sel: '#reportPrintArea', t: 'A one-page report for the doctor',
    d: 'Averages, flare days, medicines taken and notes, written to be read in under a minute. Print it or share a private link that expires.' },
  { settings: 'features', sel: '#pane-features', t: 'Simple first, more when you want it',
    d: 'New users see only the essentials. Food tracking, a body map, health-record connections, AI helpers and family profiles are each one switch away.' },
  { view: 'home', sel: null, t: 'Safe by design',
    d: 'Other users can\'t see your data. It works offline, makes nightly backups, passes accessibility checks in light and dark, needs you to agree before any AI use, and is for adults (18+). This is a demo with sample data, so feel free to tap around.' },
];
let jtI = 0;
function startJudgeTour(){ jtI = 0; try{ document.getElementById('tourOverlay').classList.add('hidden'); }catch(e){} renderJudgeStep(); }
function endJudgeTour(){
  document.querySelectorAll('.jt-hl').forEach(e => e.classList.remove('jt-hl'));
  const c = document.getElementById('judgeTour'); if(c) c.remove();
  try{ closeAccount(); }catch(e){}
  switchView('home');
}
function judgeStep(n){ jtI = Math.max(0, Math.min(JUDGE_STEPS.length - 1, jtI + n)); renderJudgeStep(); }
function renderJudgeStep(){
  const st = JUDGE_STEPS[jtI];
  document.querySelectorAll('.jt-hl').forEach(e => e.classList.remove('jt-hl'));
  if(st.settings){ openSettings().then(() => { showSetPane(st.settings); hl(); }); }
  else { try{ closeAccount(); }catch(e){} if(st.view) switchView(st.view); hl(); }
  function hl(){
    if(!st.sel) return;
    const t = [...document.querySelectorAll(st.sel)].find(e => e.getBoundingClientRect().height > 0 && (!st.has || e.textContent.indexOf(st.has) >= 0));
    if(!t) return;
    t.classList.add('jt-hl');
    // put the top of the highlighted part just under the header, so the tour card never hides its heading
    if(t.closest('.overlay')) t.scrollIntoView({ block: 'start' });
    else { const hdr = document.querySelector('header.top'); const off = (hdr ? hdr.getBoundingClientRect().height : 70) + 24; window.scrollTo({ top: Math.max(0, t.getBoundingClientRect().top + window.scrollY - off), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  }
  let c = document.getElementById('judgeTour');
  if(!c){
    c = document.createElement('div'); c.id = 'judgeTour'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', 'Guided tour');
    c.addEventListener('keydown', e => { if(e.key === 'Escape') endJudgeTour(); if(e.key === 'ArrowRight') judgeStep(1); if(e.key === 'ArrowLeft') judgeStep(-1); });
    document.body.appendChild(c);
  }
  const last = jtI === JUDGE_STEPS.length - 1;
  c.innerHTML = '<div class="jt-top"><span class="jt-count">' + (jtI + 1) + ' of ' + JUDGE_STEPS.length + '</span><button class="jt-x" onclick="endJudgeTour()" aria-label="End the tour">×</button></div>'
    + '<div class="jt-bar" aria-hidden="true"><i style="width:' + Math.round((jtI + 1) / JUDGE_STEPS.length * 100) + '%"></i></div>'
    + '<h2 id="jtTitle" aria-live="polite">' + escapeHtml(st.t) + '</h2><p>' + escapeHtml(st.d) + '</p>'
    + '<div class="jt-btns">' + (jtI ? '<button class="ghost" onclick="judgeStep(-1)">Back</button>' : '<span></span>')
    + (last ? '<button class="primary" onclick="endJudgeTour()">Explore on your own</button>' : '<button class="primary" id="jtNext" onclick="judgeStep(1)">Next</button>') + '</div>';
  const f = c.querySelector('.primary'); if(f) setTimeout(() => f.focus({ preventScroll: true }), 50);
}
