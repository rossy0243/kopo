// Stockage du téléphone, comme localStorage sur le site (mêmes clés « kopo-… », valeurs en JSON).
// Tout est lu au démarrage : lire() est immédiat, écrire() enregistre en arrière-plan.
import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

class Stock {
  static SharedPreferences? _p;
  static final Map<String, Object?> _cache = {};

  static Future<void> init() async {
    _p = await SharedPreferences.getInstance();
    for (final k in _p!.getKeys()) {
      final t = _p!.getString(k);
      if (t == null) continue;
      try { _cache[k] = jsonDecode(t); } catch (_) { _cache[k] = t; }
    }
  }

  static dynamic lire(String k) => _cache[k];
  static void ecrire(String k, Object? v) {
    _cache[k] = v == null ? null : jsonDecode(jsonEncode(v)); // copie : ce qu'on garde ne bouge plus
    _p?.setString(k, jsonEncode(v));
  }
  static void effacer(String k) { _cache.remove(k); _p?.remove(k); }
  static Iterable<String> get cles => _cache.keys;
  static Future<void> toutEffacer() async {
    for (final k in _cache.keys.toList()) { if (k.startsWith('kopo')) effacer(k); }
  }

  /// Réglages de l'appareil, gardés par « Se déconnecter » (son, affichage, tutoriel vu, choix des notifications…).
  static const clesAppareil = {
    'kopo-prefs', 'kopo-tuto', 'kopo-jeu', 'kopo-niveau-robots', 'kopo-inter8-style', 'kopo-inter8-jretour', 'kopo-inter8-formule', 'kopo-inter8-total',
    'kopo-nouveaute-vue', 'kopo-annonce-vue', 'kopo-annonce-micro', 'kopo-push-natif', 'kopo-splash',
  };
  /// « Se déconnecter » : efface tout ce qui appartient au compte (jeton, pseudo, profil, bloqués…), garde les réglages
  /// de l'appareil. Le compte reste sur le serveur ; un autre compte Google ne reprend pas la progression du précédent.
  static Future<void> oublierCompte() async {
    for (final k in _cache.keys.toList()) { if (k.startsWith('kopo') && !clesAppareil.contains(k)) effacer(k); }
  }
}
