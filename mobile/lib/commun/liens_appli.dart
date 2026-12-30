// Liens masano.online → appli (Android 12+). Android ouvre ces liens directement dans l'appli seulement si la vérification
// de .well-known/assetlinks.json a réussi sur ce téléphone (à l'installation ou à une mise à jour) et si le joueur n'a pas
// coupé « Ouvrir les liens compatibles ». Sinon, chaque lien (WhatsApp, SMS…) passe par le navigateur, qui propose le bandeau
// « Ouvrir dans l'appli » et garde un onglet ouvert à chaque fois. Ici : lire cet état et ouvrir le bon réglage (MainActivity.kt).
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'stock.dart';

class LiensAppli {
  static const _canal = MethodChannel('masano/liens');

  /// vrai : les liens s'ouvrent directement dans l'appli ; faux : ils passent par le navigateur ;
  /// null : on ne sait pas (Android 11 et moins, iPhone, web).
  static Future<bool?> actifs() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return null;
    try { return await _canal.invokeMethod<bool>('etat'); } catch (_) { return null; }
  }

  /// Ouvre « Ouvrir par défaut » de Masano dans les réglages du téléphone.
  static Future<bool> ouvrirReglages() async {
    try { return await _canal.invokeMethod<bool>('reglages') ?? false; } catch (_) { return false; }
  }

  /// Astuce montrée quand l'appli a été ouverte par le bandeau du navigateur (masano://ouvrir) : 3 fois au plus,
  /// pas plus d'une fois tous les 3 jours, et jamais si les liens s'ouvrent déjà dans l'appli.
  static Future<bool> astuceAMontrer() async {
    final a = (Stock.lire('kopo-astuce-liens') as Map?) ?? {};
    final fois = (a['fois'] as num?)?.toInt() ?? 0;
    final le = DateTime.tryParse('${a['le'] ?? ''}');
    if (fois >= 3 || (le != null && DateTime.now().difference(le).inDays < 3)) return false;
    if (await actifs() != false) return false;
    Stock.ecrire('kopo-astuce-liens', {'fois': fois + 1, 'le': DateTime.now().toIso8601String()});
    return true;
  }
}
