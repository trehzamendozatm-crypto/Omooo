'use strict';
/* Biozone v2 : site public + API + bot Telegram (Node 18+, aucune dépendance) */
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const E = process.env;
const TOKEN = E.BOT_TOKEN || '', TG = E.TG_API || 'https://api.telegram.org';
const PORT = +E.PORT || 3000, BASE = (E.BASE_URL || E.RENDER_EXTERNAL_URL || 'http://localhost:' + PORT).replace(/\/$/, '');
const BOT = E.BOT_USERNAME || 'biozonetm_bot';
const ADMINS = (E.ADMIN_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const DIR = E.DATA_DIR || path.join(__dirname, 'data'), FILE = path.join(DIR, 'db.json');
/* économie : 1 étoile Telegram = PPE pièces */
const COINS0 = E.COINS_BONUS === undefined ? 10 : +E.COINS_BONUS, ABO_PRIX = +E.ABO_PRIX || 200, ABO_JOURS = E.ABO_JOURS === undefined ? 30 : +E.ABO_JOURS;
const FX_PRIX = +E.FX_PRIX || 30, PPE = +E.PIECES_PAR_ETOILE || 10, PACKS = [5, 10, 20];
const NETS = { tiktok: 'https://tiktok.com/@', youtube: 'https://youtube.com/@', instagram: 'https://instagram.com/', x: 'https://x.com/', facebook: 'https://facebook.com/', spotify: '', telegram: 'https://t.me/', autre: '' };
const FX = { fete: '5046509860389126442', coeur: '5159385139981059251' };
process.on('unhandledRejection', e => console.error('unhandledRejection', e));
process.on('uncaughtException', e => console.error('uncaughtException', e));

/* ---------- base de données (fichier JSON) ---------- */
try { fs.mkdirSync(DIR, { recursive: true }); } catch (e) { console.error('Dossier de données impossible :', e.message); }
let db = { users: {}, posts: [], fonds: [], seq: 0, fseq: 0, banned: [] };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (_) {}
for (const u of Object.values(db.users)) { // migration depuis la v1
  if (u.coins == null) u.coins = COINS0; u.owned = u.owned || { fx: false, fonds: [] }; u.ent = Object.assign({ certif: false, faq: false, musique: false }, u.ent); u.music = u.music || null; u.sub = u.sub || 0;
  u.theme = Object.assign({ fond: '1', couleur: '', motif: '', orbite: [], anim: true }, u.theme); u.theme.fond = String(u.theme.fond);
}
let timer = null;
const save = () => { clearTimeout(timer); timer = setTimeout(() => fs.writeFile(FILE, JSON.stringify(db), e => e && console.error('save', e.message)), 400); };
const isAdmin = id => ADMINS.includes(String(id));
const byId = id => db.users[String(id)];
const bySlug = s => Object.values(db.users).find(u => u.slug && u.slug === String(s).toLowerCase());
const slugify = s => (String(s).normalize('NFKD').replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/[\s_]+/g, '-').slice(0, 24)) || 'user';
function uniqueSlug(nom, id) { let b = slugify(nom), s = b, i = 1; if (s === 'user') s = b = 'user' + String(id).slice(-4); while (bySlug(s)) s = b + '-' + (++i); return s; }
const newUser = id => ({ id: String(id), slug: '', nom: '', bio: '', photo: '', reseaux: [], faq: [], theme: { fond: '1', couleur: '', motif: '', orbite: [], anim: true }, badge: { forme: 'sceau', couleur: '#1d9bf0', img: false, imgId: '' }, ent: { certif: false, faq: false, musique: false }, coins: COINS0, sub: 0, owned: { fx: false, fonds: [] }, music: null, st: null, ts: Date.now() });
const perks = u => { const a = isAdmin(u.id), abo = (u.sub || 0) > Date.now(); return { abo, certif: a || abo || u.ent.certif, musique: a || abo || u.ent.musique, fx: a || abo || !!u.owned.fx, faq: a || abo || u.ent.faq }; };
const fondOk = (u, id) => { if (/^[0-4]$/.test(id)) return true; const f = db.fonds.find(x => 'a' + x.id === id); return !!f && (f.prix === 0 || perks(u).abo || isAdmin(u.id) || u.owned.fonds.includes(f.id)); };
const aboTxt = u => perks(u).abo ? (ABO_JOURS === 0 ? 'actif' : 'actif jusqu\'au ' + new Date(u.sub).toLocaleDateString('fr-FR')) : 'inactif';

/* achats avec les pièces : retourne [ok, code] */
function achat(u, item) {
  const P = perks(u);
  if (item === 'abo') { if (u.coins < ABO_PRIX) return [false, 'insuf']; u.coins -= ABO_PRIX; u.sub = ABO_JOURS === 0 ? 8e15 : Math.max(u.sub || 0, Date.now()) + ABO_JOURS * 864e5; save(); return [true, 'abo']; }
  if (item === 'fx') { if (P.fx) return [true, 'deja']; if (u.coins < FX_PRIX) return [false, 'insuf']; u.coins -= FX_PRIX; u.owned.fx = true; save(); return [true, 'fx']; }
  const m = /^fond:(\d+)$/.exec(item || ''), f = m && db.fonds.find(x => x.id === +m[1]);
  if (f) { if (f.prix === 0 || P.abo || u.owned.fonds.includes(f.id)) return [true, 'deja']; if (u.coins < f.prix) return [false, 'insuf']; u.coins -= f.prix; u.owned.fonds.push(f.id); save(); return [true, 'fond']; }
  return [false, 'inconnu'];
}

/* ---------- Telegram ---------- */
async function tg(method, body) {
  try { const r = await fetch(`${TG}/bot${TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); return await r.json(); }
  catch (e) { return { ok: false, description: String(e) }; }
}
const send = (chat, text, extra) => tg('sendMessage', Object.assign({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }, extra));
const kb = rows => ({ reply_markup: { inline_keyboard: rows } });
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const siteBtn = u => ({ text: '🌐 Ma page', url: `${BASE}/u/${u.slug}` });
const appBtn = { text: '✏️ Personnaliser', web_app: { url: BASE + '/?app=1' } };
const menuRows = u => [[siteBtn(u), appBtn], [{ text: '📤 Publier', callback_data: 'm:pub' }, { text: '🗂 Mes posts', callback_data: 'm:posts' }], [{ text: '🪙 Solde et boutique', callback_data: 'm:solde' }]];
const invoice = (chat, stars) => tg('sendInvoice', { chat_id: chat, title: `${stars * PPE} pièces Biozone`, description: `Rechargez votre solde de ${stars * PPE} pièces.`, currency: 'XTR', payload: `coins:${stars}:${chat}`, prices: [{ label: 'Pièces', amount: stars }] });
const packRows = () => [PACKS.map(s => ({ text: `⭐${s} → ${s * PPE}`, callback_data: 'r:' + s }))];
const shopRows = () => [[{ text: `💎 Abonnement ${ABO_PRIX}`, callback_data: 'b:abo' }, { text: `✨ Animations ${FX_PRIX}`, callback_data: 'b:fx' }], ...packRows().map(r => r)];
const soldeTxt = u => `🪙 <b>Solde : ${u.coins} pièces</b>\n💎 Abonnement : ${aboTxt(u)}\n✨ Animations de profil : ${perks(u).fx ? 'débloquées' : 'non'}\n\n1 ⭐ = ${PPE} pièces. Abonnement ${ABO_PRIX} pièces${ABO_JOURS ? ' / ' + ABO_JOURS + ' jours' : ''} : certification, badges, musique, FAQ, animations et tous les fonds premium.`;

const HELP_PUB = '<b>Commandes publiques</b>\n/start : créer ou ouvrir ma page\n/aide : cette aide\n/voir pseudo : voir la page de quelqu\'un\n/prix : tarifs\n/apropos : à propos de Biozone';
const HELP_PRIV = '\n\n<b>Commandes privées</b>\n/monprofil : mon lien et mes stats\n/app : personnaliser mon site\n/publier : publier une photo ou vidéo\n/mes_posts : vues, clics, likes, suppression\n/photo : changer ma photo\n/solde : pièces et boutique\n/recharger : acheter des pièces avec des ⭐\n/musique : musique de ma page (abonnement)\n/badge : image en badge (abonnement)\n/faq Question | Réponse : FAQ (abonnement)';
const HELP_ADM = '\n\n<b>Commandes admin</b>\n/admin : panneau\n/stats, /utilisateurs\n/fonds : apparences publiées\n/fond_prix ID prix : prix en pièces (0 = gratuit)\n/donner ID certif|faq|musique, /retirer ID fonction\n/pieces ID N : donner des pièces\n/abo ID jours : offrir un abonnement\n/bannir ID, /debannir ID\n/diffuser texte\nPour publier une apparence : envoyez une photo ou vidéo et choisissez 🎨 Apparence.';

const startMsg = (chat, u) => { u.st = { k: 'nom' }; save(); return send(chat, `👋 <b>Bienvenue sur Biozone</b>\n🎁 Vous recevez <b>${COINS0} pièces</b> pour démarrer.\n\nCréons votre page. <b>Comment voulez-vous apparaître ?</b> Envoyez votre nom.`); };
const netRows = () => [['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['instagram', 'Instagram'], ['x', 'X'], ['facebook', 'Facebook'], ['spotify', 'Spotify'], ['telegram', 'Telegram'], ['autre', 'Autre']]
  .reduce((a, [k, t], i) => { (i % 2 ? a[a.length - 1] : a[a.push([]) - 1]).push({ text: t, callback_data: 'net:' + k }); return a; }, []);
function toUrl(net, v) { v = v.trim(); if (/^https?:\/\//i.test(v)) return v; if (net === 'autre' || net === 'spotify') return ''; return NETS[net] + v.replace(/^@/, ''); }
const httpsUrl = s => { try { const u = new URL(s); return u.protocol === 'https:' ? u.href : ''; } catch (_) { return ''; } };

/* ---------- messages ---------- */
async function onMessage(m) {
  const chat = m.chat.id, from = m.from && m.from.id; if (!from || db.banned.includes(String(from))) return;
  if (m.successful_payment) return paid(m);
  let u = byId(from); const text = (m.text || '').trim(), priv = m.chat.type === 'private';
  if (text.startsWith('/')) { const [c0, ...rest] = text.split(/\s+/); return command(c0.slice(1).split('@')[0].toLowerCase(), rest.join(' '), chat, from, u, priv); }
  if (!priv) return;
  if (!u) { u = db.users[String(from)] = newUser(from); return startMsg(chat, u); }
  const st = u.st;
  if (st && st.k === 'nom' && text) { u.nom = text.slice(0, 40); u.st = { k: 'reseau' }; save(); return send(chat, `Enchanté <b>${esc(u.nom)}</b> ! <b>Quel réseau utilisez-vous ?</b>`, kb(netRows())); }
  if (st && st.k === 'handle' && text) {
    const url = toUrl(st.net, text); if (!url) return send(chat, 'Envoyez le lien complet (https://...) de votre profil.');
    u.reseaux = [{ type: st.net, url }]; u.slug = uniqueSlug(u.nom, from); u.st = null; save();
    return send(chat, `🎉 <b>Votre page est prête !</b>\n${BASE}/u/${u.slug}\n\nPartagez ce lien : toute personne qui l'ouvre voit uniquement votre page.`, Object.assign(kb(menuRows(u)), { message_effect_id: FX.fete }));
  }
  if (st && st.k === 'cap') { st.cap = text === '-' ? '' : text.slice(0, 200); st.k = 'vente'; save(); return send(chat, '🛍 <b>Voulez-vous vendre quelque chose avec cette publication ?</b>\nLe bouton « Acheter » exige un lien de paiement.', kb([[{ text: '🛍 Vendre (lien de paiement)', callback_data: 'p:oui' }, { text: '📝 Simple publication', callback_data: 'p:non' }]])); }
  if (st && st.k === 'prix') {
    const lien = httpsUrl((text.match(/https?:\/\/\S+/) || [''])[0]);
    if (!lien) return send(chat, '⚠️ Le <b>lien de paiement est obligatoire</b> (https://...). Exemple : <code>15€ https://pay.exemple.com/abc</code>');
    const prix = text.replace(/https?:\/\/\S+/, '').trim().slice(0, 20);
    return publish(chat, u, st, prix, lien);
  }
  if (st && st.k === 'fondnom') {
    const [nom, pr] = text.split('|').map(s => s.trim()); const prix = Math.max(0, parseInt(pr || '0', 10) || 0);
    if (!nom) return send(chat, 'Format : <code>Nom | prix</code> (prix en pièces, 0 = gratuit)');
    const f = { id: ++db.fseq, nom: nom.slice(0, 30), type: st.media.type, fid: st.media.fid, prix }; db.fonds.push(f); u.st = null; save();
    return send(chat, `🎨 Apparence <b>${esc(f.nom)}</b> publiée (${prix ? prix + ' pièces' : 'gratuite'}).`, kb([[{ text: '🗑 Supprimer', callback_data: 'fd:' + f.id }]]));
  }
  if (st && (st.k === 'photo' || st.k === 'badgeimg')) { if (!m.photo) return send(chat, 'Envoyez une image.'); return setImage(chat, u, st.k, m.photo[m.photo.length - 1].file_id); }
  if (st && st.k === 'musique') {
    const a = m.audio || m.voice || (m.document && /^audio\//.test(m.document.mime_type || '') ? m.document : null);
    if (!a) return send(chat, 'Envoyez un fichier audio (mp3, m4a, ogg).');
    u.music = { fid: a.file_id, titre: (a.title || a.file_name || 'Musique').slice(0, 60) }; u.st = null; save();
    return send(chat, `🎵 Musique ajoutée : <b>${esc(u.music.titre)}</b>\nL'icône audio apparaît sur votre page.`, kb([[siteBtn(u)]]));
  }
  const media = m.photo ? { type: 'photo', fid: m.photo[m.photo.length - 1].file_id } : m.video ? { type: 'video', fid: m.video.file_id } : m.animation ? { type: 'video', fid: m.animation.file_id } : null;
  if (media) {
    if (!u.slug) return send(chat, 'Terminez d\'abord la création de votre page avec /start.');
    u.st = { k: 'dest', media }; save();
    const rows = [[{ text: '🏠 Accueil', callback_data: 'd:home' }, { text: '🔴 Live', callback_data: 'd:live' }], [{ text: '📖 Story (24 h)', callback_data: 'd:story' }]];
    if (isAdmin(from)) rows.push([{ text: '🎨 Apparence (admin)', callback_data: 'd:fond' }]); rows.push([{ text: '✖ Annuler', callback_data: 'd:no' }]);
    return send(chat, '📌 <b>Où publier ?</b>', kb(rows));
  }
  return send(chat, 'Envoyez une photo ou une vidéo pour publier, ou /aide pour voir les commandes.');
}
async function setImage(chat, u, k, fid) {
  if (k === 'photo') u.photo = fid; else { u.badge.imgId = fid; u.badge.img = true; }
  u.st = null; save();
  return send(chat, k === 'photo' ? '✅ Photo de profil mise à jour.' : '✅ Badge image enregistré. Activez-le dans Personnaliser.', Object.assign(kb(menuRows(u)), { message_effect_id: FX.coeur }));
}
async function publish(chat, u, st, prix, lien) {
  const p = { id: ++db.seq, uid: u.id, type: st.media.type, fid: st.media.fid, dest: st.dest, cap: st.cap || '', prix: prix || '', lien: lien || '', likes: 0, views: 0, clicks: 0, ts: Date.now() };
  db.posts.push(p); u.st = null; save();
  const w = { home: 'sur votre accueil', live: 'dans votre Live', story: 'en story (24 h)' }[p.dest];
  return send(chat, `✅ <b>Publié ${w} !</b>${lien ? '\n🛍 Bouton « Acheter » actif.' : ''}`, Object.assign(kb([[siteBtn(u)], [{ text: '📤 Publier encore', callback_data: 'm:pub' }]]), { message_effect_id: FX.fete }));
}
async function paid(m) {
  const [what, stars, id] = (m.successful_payment.invoice_payload || '').split(':'); const u = byId(id || m.from.id);
  if (!u || what !== 'coins' || !PACKS.includes(+stars)) return;
  u.coins += +stars * PPE; save();
  return send(m.chat.id, `⭐ Merci ! <b>+${+stars * PPE} pièces</b>. Nouveau solde : ${u.coins} pièces.`, Object.assign(kb(shopRows()), { message_effect_id: FX.coeur }));
}

/* ---------- commandes ---------- */
async function command(cmd, arg, chat, from, u, priv) {
  const adm = isAdmin(from);
  if (cmd === 'start') {
    if (!u) { u = db.users[String(from)] = newUser(from); return startMsg(chat, u); }
    if (!u.slug) return startMsg(chat, u);
    if (arg === 'photo') { u.st = { k: 'photo' }; save(); return send(chat, '📷 Envoyez la nouvelle photo de profil.'); }
    return send(chat, `👋 Bon retour <b>${esc(u.nom)}</b> !\n🪙 ${u.coins} pièces`, kb(menuRows(u)));
  }
  if (cmd === 'aide' || cmd === 'help') return send(chat, HELP_PUB + (u ? HELP_PRIV : '') + (adm ? HELP_ADM : ''));
  if (cmd === 'apropos') return send(chat, '<b>Biozone</b> : votre page, vos stories, votre live et votre boutique, publiés depuis Telegram.\n' + BASE);
  if (cmd === 'prix') return send(chat, `💎 <b>Tarifs</b>\n1 ⭐ = ${PPE} pièces\nInscription : ${COINS0} pièces offertes\nAbonnement : ${ABO_PRIX} pièces${ABO_JOURS ? ' / ' + ABO_JOURS + ' jours' : ''} (certification, badges, musique, FAQ, animations, fonds premium)\nAnimations seules : ${FX_PRIX} pièces\nFonds premium : prix fixé par l'admin`);
  if (cmd === 'voir') { const t = bySlug(arg.replace('@', '').trim()); return send(chat, t ? `${BASE}/u/${t.slug}` : 'Page introuvable.'); }
  if (!priv && !adm) return;
  if (adm && ['admin', 'stats', 'utilisateurs', 'fonds', 'fond_prix', 'donner', 'retirer', 'pieces', 'abo', 'bannir', 'debannir', 'diffuser'].includes(cmd)) return admin(cmd, arg, chat);
  if (!u || !u.slug) return send(chat, 'Créez d\'abord votre page avec /start.');
  if (cmd === 'monprofil') { const l = db.posts.filter(p => p.uid === u.id); return send(chat, `<b>${esc(u.nom)}</b>\n${BASE}/u/${u.slug}\n📌 ${l.length} publication(s) · 👁 ${l.reduce((a, p) => a + p.views, 0)} vues · 🛒 ${l.reduce((a, p) => a + p.clicks, 0)} clics · ❤ ${l.reduce((a, p) => a + p.likes, 0)}\n🪙 ${u.coins} pièces`, kb(menuRows(u))); }
  if (cmd === 'app') return send(chat, 'Ouvrez Biozone :', kb([[appBtn]]));
  if (cmd === 'publier') return send(chat, '📤 Envoyez une <b>photo</b> ou une <b>vidéo</b>, je vous demanderai où la publier.');
  if (cmd === 'photo') { u.st = { k: 'photo' }; save(); return send(chat, '📷 Envoyez la nouvelle photo de profil.'); }
  if (cmd === 'solde' || cmd === 'boutique') return send(chat, soldeTxt(u), kb(shopRows()));
  if (cmd === 'recharger') return send(chat, `➕ <b>Recharger vos pièces</b> (1 ⭐ = ${PPE} pièces)`, kb(packRows()));
  if (cmd === 'musique') {
    if (arg === 'supprimer') { u.music = null; save(); return send(chat, '🗑 Musique supprimée.'); }
    if (!perks(u).musique) return send(chat, `🔒 La musique est réservée à l'abonnement (${ABO_PRIX} pièces).`, kb([[{ text: `💎 Abonnement ${ABO_PRIX}`, callback_data: 'b:abo' }]]));
    u.st = { k: 'musique' }; save(); return send(chat, '🎵 Envoyez votre fichier audio (mp3, m4a, ogg). <code>/musique supprimer</code> pour l\'enlever.');
  }
  if (cmd === 'badge') {
    if (!perks(u).certif) return send(chat, `🔒 Le badge image est réservé à l'abonnement (${ABO_PRIX} pièces).`, kb([[{ text: `💎 Abonnement ${ABO_PRIX}`, callback_data: 'b:abo' }]]));
    u.st = { k: 'badgeimg' }; save(); return send(chat, '🏷 Envoyez l\'image de votre badge.');
  }
  if (cmd === 'mes_posts') return listPosts(chat, u);
  if (cmd === 'faq') {
    if (!perks(u).faq) return send(chat, `🔒 La FAQ est réservée à l'abonnement (${ABO_PRIX} pièces).`, kb([[{ text: `💎 Abonnement ${ABO_PRIX}`, callback_data: 'b:abo' }]]));
    if (arg === 'vider') { u.faq = []; save(); return send(chat, '🗑 FAQ vidée.'); }
    const [q, a] = arg.split('|').map(s => s.trim()); if (!q || !a) return send(chat, 'Format : <code>/faq Question | Réponse</code>');
    if (u.faq.length >= 10) return send(chat, 'Maximum 10 questions.');
    u.faq.push({ q: q.slice(0, 100), a: a.slice(0, 300) }); save(); return send(chat, '✅ Question ajoutée.');
  }
  return send(chat, 'Commande inconnue. /aide');
}
function listPosts(chat, u) {
  const l = db.posts.filter(p => p.uid === u.id).slice(-8).reverse();
  if (!l.length) return send(chat, 'Aucune publication.');
  return send(chat, '🗂 <b>Vos dernières publications</b>\n👁 vues · 🛒 clics · ❤ likes\nTouchez pour supprimer.', kb(l.map(p => [{ text: `🗑 #${p.id} ${p.dest} · 👁${p.views} 🛒${p.clicks} ❤${p.likes}`, callback_data: 'del:' + p.id }])));
}
async function admin(cmd, arg, chat) {
  const a = arg.split(/\s+/), tgt = () => byId(a[0]) || bySlug(a[0] || '');
  if (cmd === 'admin') return send(chat, '🛠 <b>Panneau admin</b>', kb([[{ text: '📊 Stats', callback_data: 'a:stats' }, { text: '👥 Inscrits', callback_data: 'a:users' }], [{ text: '🎨 Apparences', callback_data: 'a:fonds' }]]));
  if (cmd === 'stats') return send(chat, statsText());
  if (cmd === 'utilisateurs') return send(chat, usersText());
  if (cmd === 'fonds') return fondsList(chat);
  if (cmd === 'fond_prix') { const f = db.fonds.find(x => x.id === +a[0]); if (!f || !(+a[1] >= 0)) return send(chat, 'Format : /fond_prix ID prix'); f.prix = Math.floor(+a[1]); save(); return send(chat, `OK : ${f.nom} → ${f.prix ? f.prix + ' pièces' : 'gratuit'}`); }
  if (cmd === 'donner' || cmd === 'retirer') { const t = tgt(); if (!t || !(a[1] in t.ent)) return send(chat, `Format : /${cmd} ID certif|faq|musique`); t.ent[a[1]] = cmd === 'donner'; save(); return send(chat, `OK : ${t.nom} → ${a[1]} ${cmd === 'donner' ? 'activé' : 'retiré'}`); }
  if (cmd === 'pieces') { const t = tgt(), n = parseInt(a[1], 10); if (!t || !n) return send(chat, 'Format : /pieces ID N'); t.coins = Math.max(0, t.coins + n); save(); return send(chat, `OK : ${t.nom} a ${t.coins} pièces`); }
  if (cmd === 'abo') { const t = tgt(), j = parseInt(a[1], 10); if (!t || !(j > 0)) return send(chat, 'Format : /abo ID jours'); t.sub = Math.max(t.sub || 0, Date.now()) + j * 864e5; save(); return send(chat, `OK : abonnement de ${t.nom} ${aboTxt(t)}`); }
  if (cmd === 'bannir' || cmd === 'debannir') { const id = String(a[0]); db.banned = db.banned.filter(x => x !== id); if (cmd === 'bannir') db.banned.push(id); save(); return send(chat, 'OK'); }
  if (cmd === 'diffuser') { if (!arg) return send(chat, 'Format : /diffuser texte'); let n = 0; for (const u of Object.values(db.users)) { if (u.slug && !db.banned.includes(u.id)) { await send(u.id, arg); n++; await new Promise(r => setTimeout(r, 60)); } } return send(chat, `📢 Envoyé à ${n} utilisateurs.`); }
}
const fondsList = chat => db.fonds.length ? send(chat, '🎨 <b>Apparences publiées</b>', kb(db.fonds.map(f => [{ text: `🗑 #${f.id} ${f.nom} · ${f.prix ? f.prix + ' 🪙' : 'gratuit'}`, callback_data: 'fd:' + f.id }]))) : send(chat, 'Aucune apparence publiée. Envoyez une photo ou vidéo puis 🎨 Apparence.');
const statsText = () => { const us = Object.values(db.users).filter(u => u.slug); return `📊 <b>Stats</b>\nUtilisateurs : ${us.length}\nAbonnés : ${us.filter(u => perks(u).abo).length}\nPublications : ${db.posts.length}\nVues : ${db.posts.reduce((a, p) => a + p.views, 0)} · Clics : ${db.posts.reduce((a, p) => a + p.clicks, 0)}\nApparences : ${db.fonds.length}`; };
const usersText = () => '👥 <b>Derniers inscrits</b>\n' + (Object.values(db.users).filter(u => u.slug).slice(-15).reverse().map(u => `${esc(u.nom)} · <code>${u.id}</code> · ${u.slug}`).join('\n') || 'Aucun');

/* ---------- boutons ---------- */
async function onCallback(q) {
  const from = q.from.id, chat = q.message && q.message.chat.id, mid = q.message && q.message.message_id, d = q.data || '', u = byId(from);
  const ans = (text, alert) => tg('answerCallbackQuery', { callback_query_id: q.id, text, show_alert: !!alert });
  const edit = (text, rows) => tg('editMessageText', Object.assign({ chat_id: chat, message_id: mid, text, parse_mode: 'HTML' }, rows ? kb(rows) : {}));
  if (!u || db.banned.includes(String(from))) return ans('Utilisez /start');
  if (d.startsWith('net:') && u.st && u.st.k === 'reseau') { const net = d.slice(4); u.st = { k: 'handle', net }; save(); await ans('✔ ' + net); return edit(`Envoyez votre <b>@pseudo</b> ${net === 'autre' || net === 'spotify' ? 'ou le <b>lien</b>' : ''} (ou le lien complet de votre profil).`); }
  if (d.startsWith('d:') && u.st && u.st.k === 'dest') {
    const x = d.slice(2); if (x === 'no') { u.st = null; save(); await ans('Annulé'); return edit('✖ Publication annulée.'); }
    if (x === 'fond') { if (!isAdmin(from)) return ans('Réservé aux admins', true); u.st.k = 'fondnom'; save(); await ans('🎨'); return edit('🎨 <b>Nom et prix de l\'apparence ?</b>\nFormat : <code>Nom | prix</code> (prix en pièces, 0 = gratuit)'); }
    u.st.dest = x; u.st.k = 'cap'; save(); await ans({ home: '🏠 Accueil', live: '🔴 Live', story: '📖 Story' }[x]);
    return edit('✍️ <b>Titre ou description ?</b>\nEnvoyez le texte (ou <code>-</code> pour passer).');
  }
  if (d.startsWith('p:') && u.st && u.st.k === 'vente') {
    if (d === 'p:non') { await ans('📝'); await edit('📝 Publication simple.'); return publish(chat, u, u.st, '', ''); }
    u.st.k = 'prix'; save(); await ans('🛍');
    return edit('🛍 <b>Prix et lien de paiement</b>\nEnvoyez le prix puis le <b>lien de paiement obligatoire</b> (panier, page de paiement, etc.).\nExemple : <code>15€ https://pay.exemple.com/abc</code>\nLe visiteur paie via ce lien pour accéder à votre produit.');
  }
  if (d.startsWith('del:')) { const i = db.posts.findIndex(p => p.id === +d.slice(4) && p.uid === u.id); if (i < 0) return ans('Introuvable'); db.posts.splice(i, 1); save(); await ans('🗑 Supprimé'); return listPosts(chat, u); }
  if (d.startsWith('fd:') && isAdmin(from)) { const i = db.fonds.findIndex(f => f.id === +d.slice(3)); if (i < 0) return ans('Introuvable'); db.fonds.splice(i, 1); save(); await ans('🗑 Supprimée'); return fondsList(chat); }
  if (d === 'm:pub') { await ans('📤'); return send(chat, '📤 Envoyez une <b>photo</b> ou une <b>vidéo</b>.'); }
  if (d === 'm:posts') { await ans('🗂'); return listPosts(chat, u); }
  if (d === 'm:solde') { await ans('🪙'); return send(chat, soldeTxt(u), kb(shopRows())); }
  if (d.startsWith('r:') && PACKS.includes(+d.slice(2))) { await ans('⭐'); return invoice(chat, +d.slice(2)); }
  if (d.startsWith('b:')) {
    const [ok, code] = achat(u, d.slice(2));
    if (!ok) { await ans(code === 'insuf' ? '🪙 Solde insuffisant : rechargez avec des ⭐' : 'Indisponible', true); return code === 'insuf' ? send(chat, '➕ Rechargez vos pièces :', kb(packRows())) : 0; }
    await ans(code === 'deja' ? 'Déjà débloqué' : '✅ Achat effectué');
    return send(chat, soldeTxt(u), Object.assign(kb(shopRows()), code === 'deja' ? {} : { message_effect_id: FX.fete }));
  }
  if (d.startsWith('a:') && isAdmin(from)) { await ans('✔'); return d === 'a:stats' ? send(chat, statsText()) : d === 'a:users' ? send(chat, usersText()) : fondsList(chat); }
  return ans();
}

async function poll() {
  if (!TOKEN) return console.log('⚠ BOT_TOKEN absent : le site tourne mais le bot est désactivé.');
  const me = await tg('getMe');
  if (!me.ok) return console.error('⚠ BOT_TOKEN invalide ou Telegram injoignable :', me.description);
  console.log('Bot connecté : @' + me.result.username);
  await tg('deleteWebhook', { drop_pending_updates: false });
  const d = (c, t) => ({ command: c, description: t });
  const pub = [d('start', 'Créer ou ouvrir ma page'), d('aide', 'Voir les commandes'), d('voir', 'Voir la page de quelqu\'un'), d('prix', 'Tarifs'), d('apropos', 'À propos')];
  const priv = pub.concat([d('monprofil', 'Mon lien et mes stats'), d('app', 'Personnaliser mon site'), d('publier', 'Publier photo ou vidéo'), d('mes_posts', 'Vues, clics et publications'), d('photo', 'Changer ma photo'), d('solde', 'Pièces et boutique'), d('recharger', 'Acheter des pièces'), d('musique', 'Musique de ma page'), d('badge', 'Badge image'), d('faq', 'FAQ')]);
  await tg('setMyCommands', { commands: pub });
  await tg('setMyCommands', { commands: priv, scope: { type: 'all_private_chats' } });
  for (const id of ADMINS) await tg('setMyCommands', { commands: priv.concat([d('admin', 'Panneau admin'), d('stats', 'Statistiques'), d('fonds', 'Apparences'), d('fond_prix', 'Prix d\'une apparence'), d('donner', 'Donner une fonction'), d('pieces', 'Donner des pièces'), d('abo', 'Offrir un abonnement'), d('bannir', 'Bannir'), d('diffuser', 'Message à tous')]), scope: { type: 'chat', chat_id: +id } });
  await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Biozone', web_app: { url: BASE + '/?app=1' } } });
  let off = 0;
  for (;;) {
    const r = await tg('getUpdates', { offset: off, timeout: 25, allowed_updates: ['message', 'callback_query', 'pre_checkout_query'] });
    if (!r.ok) { console.error('getUpdates :', r.description); await new Promise(s => setTimeout(s, 5000)); continue; }
    for (const up of r.result) {
      off = up.update_id + 1;
      try {
        if (up.pre_checkout_query) await tg('answerPreCheckoutQuery', { pre_checkout_query_id: up.pre_checkout_query.id, ok: true });
        else if (up.callback_query) await onCallback(up.callback_query);
        else if (up.message) await onMessage(up.message);
      } catch (e) { console.error('update', e); }
    }
  }
}

/* ---------- API web ---------- */
function auth(req) {
  const init = req.headers['x-init'];
  if (!init) return E.DEV && req.headers['x-dev-user'] ? String(req.headers['x-dev-user']) : null;
  const p = new URLSearchParams(init), h = p.get('hash'); p.delete('hash');
  const s = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const key = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest(), good = crypto.createHmac('sha256', key).update(s).digest('hex');
  if (!h || h.length !== good.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(good))) return null;
  if (Date.now() / 1000 - (+p.get('auth_date') || 0) > 86400) return null;
  try { return String(JSON.parse(p.get('user')).id); } catch (_) { return null; }
}
const hits = new Map();
function lim(req, key, max, win) {
  const k = key + (req.headers['x-forwarded-for'] || req.socket.remoteAddress || ''), n = Date.now(), a = (hits.get(k) || []).filter(t => t > n - win);
  a.push(n); hits.set(k, a); if (hits.size > 5000) hits.clear(); return a.length <= max;
}
function view(u, owner) {
  const now = Date.now(), mine = db.posts.filter(p => p.uid === u.id), P = perks(u);
  const pv = p => { const o = { id: p.id, type: p.type, src: '/media/' + p.fid, cap: p.cap, prix: p.prix, achat: !!p.lien, likes: p.likes, ts: p.ts }; if (owner) { o.views = p.views || 0; o.clicks = p.clicks || 0; } return o; };
  const o = {
    owner, slug: u.slug, bot: BOT,
    config: { nom: u.nom, bio: u.bio, photo: u.photo ? '/media/' + u.photo : '', reseaux: u.reseaux, faq: P.faq ? u.faq : [] },
    theme: u.theme, music: u.music ? { src: '/media/' + u.music.fid, titre: u.music.titre } : null,
    badge: { forme: u.badge.forme, couleur: u.badge.couleur, verified: P.certif, img: P.certif && u.badge.img && u.badge.imgId ? '/media/' + u.badge.imgId : '' },
    fonds: db.fonds.map(f => ({ id: 'a' + f.id, nom: f.nom, type: f.type, src: '/media/' + f.fid, prix: f.prix, own: f.prix === 0 || P.abo || u.owned.fonds.includes(f.id) })),
    posts: mine.filter(p => p.dest === 'home').reverse().map(pv), live: mine.filter(p => p.dest === 'live').reverse().map(pv),
    stories: mine.filter(p => p.dest === 'story' && p.ts > now - 864e5).reverse().map(pv)
  };
  if (owner) { o.perks = P; o.wallet = { coins: u.coins, sub: P.abo ? u.sub : 0, jours: ABO_JOURS }; o.shop = { abo: ABO_PRIX, fx: FX_PRIX, ppe: PPE, packs: PACKS }; }
  return o;
}
function applyMe(u, b) {
  const t = u.theme, P = perks(u), str = (v, n) => String(v == null ? '' : v).slice(0, n);
  if ('nom' in b && str(b.nom, 40).trim()) u.nom = str(b.nom, 40).trim();
  if ('bio' in b) u.bio = str(b.bio, 220);
  const th = b.theme || {};
  if ('fond' in th && fondOk(u, String(th.fond))) t.fond = String(th.fond);
  if ('couleur' in th) t.couleur = /^#[0-9a-f]{6}$/i.test(th.couleur) ? th.couleur : '';
  if ('anim' in th) t.anim = !!th.anim;
  if (P.fx) { if ('motif' in th) t.motif = str(th.motif, 12); if (Array.isArray(th.orbite)) t.orbite = th.orbite.slice(0, 6).map(x => str(x, 12)); }
  const bd = b.badge || {};
  if (P.certif) { if (['sceau', 'bouclier', 'etoile'].includes(bd.forme)) u.badge.forme = bd.forme; if (/^#[0-9a-f]{6}$/i.test(bd.couleur || '')) u.badge.couleur = bd.couleur; if ('img' in bd) u.badge.img = !!bd.img; }
}
const readBody = req => new Promise(r => { let s = ''; req.on('data', c => { s += c; if (s.length > 1e5) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(s || '{}')); } catch (_) { r({}); } }); req.on('error', () => r({})); });
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' };
const json = (res, code, o) => { res.writeHead(code, Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, SEC)); res.end(JSON.stringify(o)); };
const fpath = {}, MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', oga: 'audio/ogg', mp4: 'video/mp4', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const known = fid => db.fonds.some(f => f.fid === fid) || db.posts.some(p => p.fid === fid) || Object.values(db.users).some(u => u.photo === fid || u.badge.imgId === fid || (u.music && u.music.fid === fid));
async function media(req, res, fid) {
  if (!TOKEN || !/^[\w-]+$/.test(fid) || !known(fid)) { res.writeHead(404); return res.end(); }
  let fp = fpath[fid];
  if (!fp || fp.t < Date.now() - 3e6) { const r = await tg('getFile', { file_id: fid }); if (!r.ok) { res.writeHead(404); return res.end(); } fp = fpath[fid] = { p: r.result.file_path, t: Date.now() }; }
  const url = new URL(`${TG}/file/bot${TOKEN}/${fp.p}`), h = {}; if (req.headers.range) h.range = req.headers.range;
  (url.protocol === 'https:' ? https : http).get(url, { headers: h }, up => {
    const o = Object.assign({ 'cache-control': 'public, max-age=3600', 'accept-ranges': 'bytes' }, SEC);
    for (const k of ['content-length', 'content-range']) if (up.headers[k]) o[k] = up.headers[k];
    o['content-type'] = MIME[(fp.p.split('.').pop() || '').toLowerCase()] || up.headers['content-type'] || 'application/octet-stream';
    res.writeHead(up.statusCode, o); up.pipe(res);
  }).on('error', () => { res.writeHead(502); res.end(); });
}
const INDEX = () => fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
function page(res, slug) {
  let h; try { h = INDEX(); } catch (_) { res.writeHead(500); return res.end('public/index.html introuvable : vérifiez que le dossier public est bien déployé.'); }
  const u = slug && bySlug(slug);
  if (u) { const t = esc(u.nom) + ' · Biozone', d = esc(u.bio || 'Ma page Biozone'); h = h.replace(/<title>[^<]*<\/title>/, `<title>${t}</title><meta property="og:title" content="${t}"><meta property="og:description" content="${d}"><meta property="og:image" content="${BASE}/logo.jpg">`); }
  res.writeHead(200, Object.assign({ 'content-type': 'text/html; charset=utf-8' }, SEC)); res.end(h);
}
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, BASE), p = url.pathname;
    if (p === '/logo.jpg') { res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' }); return res.end(fs.readFileSync(path.join(__dirname, 'public', 'logo.jpg'))); }
    if (p === '/healthz') return json(res, 200, { ok: true });
    if (p.startsWith('/media/')) return await media(req, res, p.slice(7));
    if (p.startsWith('/go/')) {
      const x = db.posts.find(q => q.id === +p.slice(4)), l = x && httpsUrl(x.lien); if (!l) { res.writeHead(404); return res.end(); }
      if (lim(req, 'go' + x.id, 5, 60000)) { x.clicks = (x.clicks || 0) + 1; save(); }
      res.writeHead(302, { location: l, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); return res.end();
    }
    if (p === '/api/me') {
      const id = auth(req); if (!id) return json(res, 401, { error: 'auth' });
      const u = byId(id); if (!u || !u.slug) return json(res, 404, { error: 'no-profile' });
      if (req.method === 'POST') { applyMe(u, await readBody(req)); save(); }
      return json(res, 200, view(u, true));
    }
    if (p.startsWith('/api/p/')) { const u = bySlug(decodeURIComponent(p.slice(7))); if (!u || db.banned.includes(u.id)) return json(res, 404, { error: 'not-found' }); return json(res, 200, view(u, auth(req) === u.id)); }
    if (p === '/api/buy' && req.method === 'POST') {
      const id = auth(req), u = id && byId(id); if (!u) return json(res, 401, {});
      const [ok, code] = achat(u, String((await readBody(req)).item || '')); return json(res, 200, { ok, code, coins: u.coins });
    }
    if (p === '/api/invoice' && req.method === 'POST') {
      const id = auth(req), b = await readBody(req); if (!id || !PACKS.includes(+b.stars)) return json(res, 400, {});
      const r = await tg('createInvoiceLink', { title: `${b.stars * PPE} pièces Biozone`, description: 'Recharge de pièces', payload: `coins:${b.stars}:${id}`, currency: 'XTR', prices: [{ label: 'Pièces', amount: +b.stars }] });
      return json(res, r.ok ? 200 : 502, { link: r.result });
    }
    if (p.startsWith('/api/like/') && req.method === 'POST') { const x = db.posts.find(q => q.id === +p.slice(10)); if (x && lim(req, 'lk' + x.id, 1, 30000)) { x.likes++; save(); } return json(res, 200, { ok: true }); }
    if (p.startsWith('/api/view/') && req.method === 'POST') { const x = db.posts.find(q => q.id === +p.slice(10)); if (x && lim(req, 'vw' + x.id, 1, 60000)) { x.views = (x.views || 0) + 1; save(); } return json(res, 200, { ok: true }); }
    if (/^\/api\/post\/\d+\/delete$/.test(p) && req.method === 'POST') { const id = auth(req), i = db.posts.findIndex(q => q.id === +p.split('/')[3] && q.uid === id); if (!id || i < 0) return json(res, 403, {}); db.posts.splice(i, 1); save(); return json(res, 200, { ok: true }); }
    if (p === '/' || p.startsWith('/u/')) return page(res, p.startsWith('/u/') ? decodeURIComponent(p.slice(3)) : (url.searchParams.get('u') || ''));
    res.writeHead(404, SEC); res.end('Not found');
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); res.end('Erreur'); }
}).listen(PORT, '0.0.0.0', () => console.log('Biozone démarré sur le port', PORT, '| adresse publique :', BASE));
poll().catch(e => console.error('poll', e));
