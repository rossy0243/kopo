// Agrégateurs de paiement (07/12) : chacun dans son fichier, tous avec la même forme. paiements.js ne connaît que celle-ci.
//
//   nom          : le nom court, aussi dans l'adresse du message de l'agrégateur (/api/paiements/retour/<nom>)
//   operateurs   : (facultatif) les opérateurs proposés au joueur, sinon OPERATEURS
//   telephone    : false si l'agrégateur demande lui-même le numéro sur sa page (paiement par redirection)
//   commencer(p, { description, compte, notification, retour })
//                → { ref, redirection?, message? }    ref : référence de la transaction chez l'agrégateur
//                  (une erreur avec .pourJoueur donne le message montré au joueur)
//   verifier(p)  → { statut: 'paye' | 'echoue' | 'attente', francs?, devise?, ref?, recu?, raison? }
//                  demandé à l'API de l'agrégateur : c'est la seule source de vérité
//   notification(req) → { id } ou { ref } : quelle commande regarder (vérifier la signature quand l'agrégateur en donne une)
//
// Les clés de l'agrégateur sont des variables d'environnement de Render (PAIEMENT_…), jamais dans le code.
'use strict';

const OPERATEURS = [
  { id: 'mpesa', nom: 'M-Pesa' },
  { id: 'orange', nom: 'Orange Money' },
  { id: 'airtel', nom: 'Airtel Money' },
  { id: 'afrimoney', nom: 'Afrimoney' },
];

const FOURNISSEURS = {
  saspay: () => require('./saspay'),
  simulation: () => require('./simulation'),
};

// PAIEMENT_FOURNISSEUR=<nom> branche l'agrégateur. Vide : pas de paiement en ligne (WhatsApp ou « Bientôt »).
// La simulation (paiements faux, acceptés tout seuls) est refusée en production.
function choisirFournisseur(env = process.env) {
  const nom = String(env.PAIEMENT_FOURNISSEUR || '').trim().toLowerCase();
  if (!nom) return null;
  const fabrique = FOURNISSEURS[nom];
  if (!fabrique) { console.error(`PAIEMENT_FOURNISSEUR=${nom} : agrégateur inconnu, paiement en ligne éteint.`); return null; }
  if (nom === 'simulation' && env.NODE_ENV === 'production') { console.error('PAIEMENT_FOURNISSEUR=simulation refusé en production : paiement en ligne éteint.'); return null; }
  try { return fabrique().creer(env); } catch (e) { console.error(`Paiement ${nom} :`, e.message, '(paiement en ligne éteint)'); return null; }
}

module.exports = { choisirFournisseur, OPERATEURS };
