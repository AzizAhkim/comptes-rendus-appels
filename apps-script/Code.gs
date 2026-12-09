/**
 * Champion's Academy — Comptes rendus d'appels
 * Moteur Google Apps Script, lié au Google Sheet de l'académie.
 *
 * - action "analyze" : reçoit l'audio d'un appel, le transcrit (Whisper chez Groq),
 *   le résume (LLM chez Groq) et renvoie une fiche. Rien n'est stocké : l'audio
 *   n'existe qu'en mémoire pendant la requête.
 * - action "save" : ajoute la fiche validée dans l'onglet "Appels".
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
  'Absence / annulation', 'Réclamation', 'Partenariat / sponsor', 'Autre'];
var PROFILS = ['Parent', 'Joueur', 'Prospect', 'Partenaire', 'Fournisseur', 'Autre'];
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

  // 1. Transcription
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

  // 2. Résumé structuré
  var fiche = summarize_(transcript, req, key, props);
  return { ok: true, transcript: transcript, fiche: fiche };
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
  var tz = Session.getScriptTimeZone() || 'Europe/Brussels';

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = sheet_();
    sheet.appendRow([
      Utilities.formatDate(when, tz, 'yyyy-MM-dd'),
      Utilities.formatDate(when, tz, 'HH:mm'),
      cell_(req.receivedBy),
      cell_(f.telephone),
      cell_(f.nom),
      cell_(f.profil),
      cell_(f.motif),
      cell_(f.resume),
      cell_(f.suite),
      cell_(f.urgence),
      'À traiter'
    ]);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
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
