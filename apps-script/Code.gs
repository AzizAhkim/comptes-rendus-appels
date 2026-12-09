/**
 * Champion's Academy — Comptes rendus d'appels
 * Moteur Google Apps Script, lié au Google Sheet de l'académie.
 *
 * - action "analyze" : reçoit l'audio d'un appel, le transcrit (Whisper chez Groq),
 *   le résume (LLM chez Groq) et renvoie une fiche. Rien n'est stocké : l'audio
 *   n'existe qu'en mémoire pendant la requête.
 * - action "save" : ajoute la fiche validée dans l'onglet "Appels".
 * - action "list" : renvoie les derniers comptes rendus (écran « Appels » de l'app).
 * - action "sync" : relève tout de suite les nouveaux appels Zadarma (au plus 1 fois / 45 s).
 * - action "status" : change le statut d'une ligne (À traiter, En cours, Fait).
 *
 * Propriétés du script (Paramètres du projet > Propriétés du script) :
 *   GROQ_API_KEY   clé API gratuite de console.groq.com (obligatoire)
 *   APP_TOKEN      code d'accès choisi par vous, saisi une fois dans l'app (obligatoire)
 *   GROQ_LLM_MODEL facultatif, par défaut "openai/gpt-oss-120b"
 *   GROQ_STT_MODEL facultatif, par défaut "whisper-large-v3"
 */

var SHEET_NAME = 'Appels';
var HEADERS = ['Date', 'Heure', 'Reçu par', 'Téléphone', 'Nom', 'Profil', 'Motif',
  'Résumé', 'Suite à donner', 'Urgence', 'Statut'];
var MOTIFS = ['Inscription', 'Essai gratuit', 'Horaires', 'Tarifs / paiement', 'Stage',
  'Absence / annulation', 'Plainte / réclamation', 'Urgence / incident', 'Police / autorités',
  'Partenariat / sponsor', 'Autre'];
var PROFILS = ['Parent', 'Joueur', 'Prospect', 'Partenaire', 'Fournisseur', 'Police / autorités', 'Autre'];
var URGENCES = ['Haute', 'Normale', 'Basse'];
var GROQ = 'https://api.groq.com/openai/v1';

function doGet() {
  return json_({ ok: true, service: 'comptes-rendus-appels' });
}

function doPost(e) {
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var props = PropertiesService.getScriptProperties();
    var expected = props.getProperty('APP_TOKEN');
    if (!expected) return json_({ ok: false, error: 'APP_TOKEN n\'est pas configuré dans le script.' });
    if (req.token !== expected) return json_({ ok: false, error: 'Code d\'accès invalide.' });

    switch (req.action) {
      case 'ping': return json_({ ok: true });
      case 'analyze': return json_(analyze_(req, props));
      case 'save': return json_(save_(req));
      case 'list': return json_(list_(req));
      case 'sync': return json_(sync_(props));
      case 'status': return json_(status_(req));
      default: return json_({ ok: false, error: 'Action inconnue.' });
    }
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function analyze_(req, props) {
  var key = props.getProperty('GROQ_API_KEY');
  if (!key) throw new Error('GROQ_API_KEY n\'est pas configurée dans le script.');
  if (!req.audio) throw new Error('Aucun audio reçu.');

  var fileName = safeName_(req.fileName || 'appel.m4a');
  var blob = Utilities.newBlob(Utilities.base64Decode(req.audio), req.mimeType || 'audio/mp4', fileName);
  var transcript = transcribe_(blob, key, props);
  var fiche = summarize_(transcript, req, key, props);
  return { ok: true, transcript: transcript, fiche: fiche };
}

function transcribe_(blob, key, props) {
  var stt = UrlFetchApp.fetch(GROQ + '/audio/transcriptions', {
    method: 'post',
    headers: { Authorization: 'Bearer ' + key },
    payload: {
      file: blob,
      model: props.getProperty('GROQ_STT_MODEL') || 'whisper-large-v3',
      language: 'fr',
      temperature: '0',
      response_format: 'json'
    },
    muteHttpExceptions: true
  });
  if (stt.getResponseCode() !== 200) {
    throw new Error('Transcription impossible (' + stt.getResponseCode() + ') : ' + stt.getContentText().slice(0, 300));
  }
  var transcript = (JSON.parse(stt.getContentText()).text || '').trim();
  if (!transcript) throw new Error('L\'enregistrement semble vide ou inaudible.');
  return transcript;
}

function summarize_(transcript, req, key, props) {
  var system = [
    'Tu es l\'assistant de la Champion\'s Academy, une académie sportive en Belgique.',
    'On te donne la transcription automatique d\'un appel téléphonique reçu par l\'équipe.',
    'Réponds uniquement avec un objet JSON contenant exactement ces clés :',
    '"nom" : nom de l\'appelant, ou "" si inconnu ;',
    '"telephone" : numéro de rappel cité pendant l\'appel, ou "" ;',
    '"profil" : une valeur parmi ' + JSON.stringify(PROFILS) + ' ;',
    '"motif" : une valeur parmi ' + JSON.stringify(MOTIFS) + ' ;',
    '"resume" : 1 à 3 phrases factuelles en français ;',
    '"suite" : action concrète à faire par l\'académie (qui rappeler, quoi envoyer, quand), ou "Aucune" ;',
    '"urgence" : une valeur parmi ' + JSON.stringify(URGENCES) + '.',
    'Règles pour le motif et l\'urgence :',
    '- "Plainte / réclamation" : mécontentement, plainte d\'un parent, d\'un voisin ou d\'un client, menace de plainte.',
    '- "Urgence / incident" : blessure, accident, malaise, enfant non récupéré ou disparu, bagarre, dégât, sécurité.',
    '- "Police / autorités" : appel de la police, de la commune, d\'un service public, d\'un avocat ou d\'une assurance.',
    '- L\'urgence est "Haute" pour ces trois motifs, et pour toute demande à traiter le jour même.',
    'N\'invente rien : si une information n\'est pas dans l\'appel, laisse la valeur vide.',
    'Ignore les éventuelles erreurs de transcription évidentes.'
  ].join('\n');

  var context = 'Numéro affiché (nom du fichier) : ' + (req.phoneHint || 'inconnu') + '\n\nTranscription :\n' + transcript;

  var res = UrlFetchApp.fetch(GROQ + '/chat/completions', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify({
      model: props.getProperty('GROQ_LLM_MODEL') || 'openai/gpt-oss-120b',
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content: context }]
    }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('Résumé impossible (' + res.getResponseCode() + ') : ' + res.getContentText().slice(0, 300));
  }
  var content = JSON.parse(res.getContentText()).choices[0].message.content;
  return normalize_(JSON.parse(content), req);
}

function normalize_(f, req) {
  f = f || {};
  var pick = function (v, list, def) { return list.indexOf(v) >= 0 ? v : def; };
  return {
    nom: str_(f.nom),
    telephone: str_(f.telephone) || str_(req.phoneHint),
    profil: pick(f.profil, PROFILS, 'Autre'),
    motif: pick(f.motif, MOTIFS, 'Autre'),
    resume: str_(f.resume),
    suite: str_(f.suite) || 'Aucune',
    urgence: pick(f.urgence, URGENCES, 'Normale')
  };
}

function save_(req) {
  var f = req.fiche || {};
  var when = req.callDate ? new Date(req.callDate) : new Date();
  if (isNaN(when.getTime())) when = new Date();

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    appendFiche_(when, req.receivedBy, f, 'À traiter');
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

function appendFiche_(when, receivedBy, f, statut) {
  var tz = Session.getScriptTimeZone() || 'Europe/Brussels';
  sheet_().appendRow([
      Utilities.formatDate(when, tz, 'yyyy-MM-dd'),
      Utilities.formatDate(when, tz, 'HH:mm'),
      cell_(receivedBy),
      cell_(f.telephone),
      cell_(f.nom),
      cell_(f.profil),
      cell_(f.motif),
      cell_(f.resume),
      cell_(f.suite),
      cell_(f.urgence),
      statut
    ]);
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    var statut = SpreadsheetApp.newDataValidation()
      .requireValueInList(['À traiter', 'En cours', 'Fait'], true).build();
    sheet.getRange(2, HEADERS.length, 1000, 1).setDataValidation(statut);
  }
  return sheet;
}

var STATUTS = ['À traiter', 'En cours', 'Fait'];

function list_(req) {
  var sheet = sheet_();
  var last = sheet.getLastRow();
  var n = Math.min(Math.max(Number(req.limit) || 50, 1), 200);
  if (last < 2) return { ok: true, calls: [] };
  var first = Math.max(2, last - n + 1);
  var rows = sheet.getRange(first, 1, last - first + 1, HEADERS.length).getDisplayValues();
  var calls = rows.map(function (r, i) {
    return { row: first + i, date: r[0], heure: r[1], recuPar: r[2], telephone: r[3], nom: r[4],
      profil: r[5], motif: r[6], resume: r[7], suite: r[8], urgence: r[9], statut: r[10] };
  }).reverse();
  return { ok: true, calls: calls };
}

function status_(req) {
  if (STATUTS.indexOf(req.statut) < 0) throw new Error('Statut inconnu.');
  var sheet = sheet_();
  var row = Number(req.row);
  if (!(row >= 2 && row <= sheet.getLastRow())) throw new Error('Ligne introuvable.');
  var cur = sheet.getRange(row, 1, 1, 2).getDisplayValues()[0];
  // Vérifie que la ligne n'a pas bougé (ligne supprimée dans le Sheet entre-temps).
  if (cur[0] !== req.date || cur[1] !== req.heure) throw new Error('La liste a changé, rechargez.');
  sheet.getRange(row, HEADERS.length).setValue(req.statut);
  return { ok: true };
}

function sync_(props) {
  if (!props.getProperty('ZADARMA_KEY')) return { ok: true, skipped: 'zadarma' };
  var lastSync = Number(props.getProperty('ZADARMA_LAST_SYNC') || 0);
  if (Date.now() - lastSync < 45000) return { ok: true, skipped: 'recent' };
  var before = sheet_().getLastRow();
  zadarmaRelever();
  return { ok: true, added: Math.max(0, sheet_().getLastRow() - before) };
}

/** À lancer une fois depuis l'éditeur pour créer l'onglet et autoriser le script. */
function setup() {
  sheet_();
  UrlFetchApp.fetch('https://api.groq.com', { muteHttpExceptions: true });
}

function str_(v) { return v === undefined || v === null ? '' : String(v).trim(); }
// Empêche qu'un texte soit interprété comme une formule dans le Sheet.
function cell_(v) { var s = str_(v); return /^[=+\-@]/.test(s) ? "'" + s : s; }
function safeName_(n) {
  var name = String(n).replace(/[^\w.\- ]+/g, '_').slice(-120);
  return /\.(m4a|mp4|mp3|wav|webm|ogg|flac|mpeg|mpga)$/i.test(name) ? name : name + '.m4a';
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------------------ *
 * Zadarma : récupération automatique des appels enregistrés
 *
 * Propriétés du script en plus :
 *   ZADARMA_KEY, ZADARMA_SECRET  clés API (my.zadarma.com > Paramètres > API)
 * Lancer une fois installerZadarma() : vérifie l'accès et programme
 * zadarmaRelever() toutes les 10 minutes.
 * ------------------------------------------------------------------ */

var ZD = 'https://api.zadarma.com';
var ZD_MIN_SECONDS = 15; // ignore les appels trop courts (faux numéros, raccrochés)

function installerZadarma() {
  var me = zd_('/v1/info/balance/', {});
  Logger.log('Zadarma OK, solde : ' + me.balance + ' ' + me.currency);
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'zadarmaRelever') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('zadarmaRelever').timeBased().everyMinutes(10).create();
  Logger.log('Relevé automatique programmé toutes les 10 minutes.');
  zadarmaRelever();
}

function zadarmaRelever() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    var props = PropertiesService.getScriptProperties();
    props.setProperty('ZADARMA_LAST_SYNC', String(Date.now()));
    var key = props.getProperty('GROQ_API_KEY');
    var done = JSON.parse(props.getProperty('ZADARMA_DONE') || '[]');
    var tz = Session.getScriptTimeZone() || 'Europe/Brussels';
    var now = new Date();
    var start = new Date(now.getTime() - 24 * 3600 * 1000);
    var stats = zd_('/v1/statistics/pbx/', {
      start: Utilities.formatDate(start, tz, 'yyyy-MM-dd HH:mm:ss'),
      end: Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm:ss'),
      version: 2,
      call_type: 'in'
    }).stats || [];

    stats.forEach(function (c) {
      var id = String(c.pbx_call_id || c.call_id);
      if (done.indexOf(id) >= 0) return;
      if (!c.is_recorded || c.disposition !== 'answered' || Number(c.seconds) < ZD_MIN_SECONDS) return;
      try {
        var rec = zd_('/v1/pbx/record/request/', { call_id: c.call_id, lifetime: 600 });
        var link = rec.link || (rec.links || [])[0];
        if (!link) return; // enregistrement pas encore prêt : on réessaie au prochain relevé
        var audio = UrlFetchApp.fetch(link).getBlob().setName('appel-' + c.call_id + '.mp3');
        var transcript = transcribe_(audio, key, props);
        var fiche = summarize_(transcript, { phoneHint: String(c.clid || '') }, key, props);
        var when = new Date(String(c.callstart).replace(' ', 'T'));
        appendFiche_(isNaN(when.getTime()) ? now : when, 'Poste ' + (c.destination || c.sip || ''), fiche, 'À traiter');
        done.push(id);
      } catch (err) {
        Logger.log('Appel ' + id + ' non traité : ' + err.message);
      }
    });
    props.setProperty('ZADARMA_DONE', JSON.stringify(done.slice(-300)));
  } finally {
    lock.releaseLock();
  }
}

/** Appel signé à l'API Zadarma (même méthode que leur client officiel). */
function zd_(path, params) {
  var props = PropertiesService.getScriptProperties();
  var k = props.getProperty('ZADARMA_KEY'), secret = props.getProperty('ZADARMA_SECRET');
  if (!k || !secret) throw new Error('ZADARMA_KEY ou ZADARMA_SECRET manque dans les propriétés du script.');
  params = params || {};
  params.format = 'json';
  var query = Object.keys(params).sort().map(function (n) {
    return rfc1738_(n) + '=' + rfc1738_(String(params[n]));
  }).join('&');
  var md5 = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, query, Utilities.Charset.UTF_8));
  var hmac = hex_(Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_1, path + query + md5, secret, Utilities.Charset.UTF_8));
  var res = UrlFetchApp.fetch(ZD + path + '?' + query, {
    headers: { Authorization: k + ':' + Utilities.base64Encode(hmac) },
    muteHttpExceptions: true
  });
  var data = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() !== 200 || data.status === 'error') {
    throw new Error('Zadarma ' + path + ' (' + res.getResponseCode() + ') : ' + (data.message || res.getContentText().slice(0, 200)));
  }
  return data;
}

function rfc1738_(s) {
  return encodeURIComponent(s).replace(/%20/g, '+').replace(/[!'()*~]/g, function (c) {
    return '%' + c.charCodeAt(0).toString(16).toUpperCase();
  });
}
function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
