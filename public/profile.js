// The signed-in user's profile on the You tab: photo, name and bio, saved to
// /api/profile (lib/profile.js). Built on api() and toast() from app.js,
// `session` from auth.js and shrinkPhoto() from shrink-photo.js. Hidden for
// visitors and the owner. Need more fields? Add them here and in lib/profile.js.
(() => {
  const form = document.getElementById('profile');
  if (!form) return;
  const SIZE = 256; // the saved photo: a square this many pixels wide
  let loadId = 0; // bumped by every load and reset: a form, crop or read from before is stale

  // A phone photo cut to a small centred square, as a JPEG data URL.
  async function squarePhoto(file) {
    const shrunk = await shrinkPhoto(file);
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('That photo could not be read. Try another one.'));
      i.src = shrunk.dataUrl;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE);
    return canvas.toDataURL('image/jpeg', 0.85);
  }

  function el(tag, props = {}, ...kids) {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  }

  function render(p) {
    // This form's own photo: a crop still running for an earlier form or account never lands here.
    let photo = p.photo;
    let pickId = 0;
    let cropping = false; // Save waits for the photo being cut, so it never saves the one before
    let saving = false;
    const formId = loadId;
    const epoch = session.epoch;
    const current = () => formId === loadId && epoch === session.epoch;
    const avatar = el('span', { className: 'avatar large' });
    const paint = () => {
      avatar.replaceChildren(photo ? el('img', { src: photo, alt: '' }) : (name.value || '?').trim().slice(0, 1) || '?');
      remove.hidden = !photo;
    };
    // While a save is in flight the photo stays put, so the preview always matches what was stored.
    const busy = () => { save.disabled = cropping || saving; change.disabled = remove.disabled = saving; };
    const pick = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const change = el('button', { type: 'button', className: 'btn secondary', textContent: 'Change photo' });
    const remove = el('button', { type: 'button', className: 'btn secondary', textContent: 'Remove' });
    change.addEventListener('click', () => pick.click());
    remove.addEventListener('click', () => { pickId++; cropping = false; busy(); photo = null; paint(); });
    pick.addEventListener('change', async () => {
      const file = pick.files[0];
      pick.value = '';
      if (!file) return;
      const mine = ++pickId;
      cropping = true;
      busy();
      try {
        const cropped = await squarePhoto(file);
        if (mine === pickId && current()) { photo = cropped; paint(); }
      } catch (e) {
        if (mine === pickId && current()) toast(e.message, true);
      } finally {
        if (mine === pickId && current()) { cropping = false; busy(); }
      }
    });
    const name = el('input', { id: 'profile-name', maxLength: 80, autocomplete: 'name', value: p.name });
    const bio = el('textarea', { id: 'profile-bio', maxLength: 300, value: p.bio });
    name.addEventListener('input', () => { if (!photo) paint(); });
    const save = el('button', { type: 'submit', className: 'btn block', textContent: 'Save profile' });
    const head = el('div', { className: 'row' }, avatar, change, remove, pick);
    form.replaceChildren(
      el('h2', { textContent: 'Your profile' }), head,
      el('div', { className: 'field' }, el('label', { htmlFor: 'profile-name', textContent: 'Name' }), name),
      el('div', { className: 'field' }, el('label', { htmlFor: 'profile-bio', textContent: 'About you' }), bio),
      save,
    );
    paint();
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!current() || cropping || saving) return;
      saving = true;
      busy();
      try {
        const saved = await api('POST', '/api/profile', { name: name.value, bio: bio.value, photo });
        if (epoch !== session.epoch) return;
        if (session.user) { session.user.name = saved.name || null; renderAccount(); }
        toast('Saved');
      } catch (ex) {
        if (epoch === session.epoch) toast(ex.message, true);
      } finally {
        saving = false;
        if (epoch === session.epoch) busy();
      }
    };
  }

  async function load() {
    const mine = ++loadId;
    const epoch = session.epoch;
    form.hidden = !session.user;
    if (!session.user) return form.replaceChildren();
    form.replaceChildren(el('div', { className: 'loading', textContent: 'Loading…' }));
    try {
      const p = await api('GET', '/api/profile');
      if (mine === loadId && epoch === session.epoch) render(p);
    } catch (e) {
      if (mine === loadId && epoch === session.epoch) form.replaceChildren(el('div', { className: 'error', textContent: e.message }));
    }
  }

  document.addEventListener('vk-session', load);
  document.addEventListener('vk-reset', () => { loadId++; form.hidden = true; form.replaceChildren(); });
})();
