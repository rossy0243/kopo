// Le téléphone est-il « petit » (peu de mémoire) ? Lu une fois au démarrage, côté Android (MainActivity.kt).
// Sur un petit téléphone, l'appli démarre en animations réduites (le joueur peut les remettre dans Paramètres) :
// les téléphones très bas de gamme (1 à 2 Go, Android Go) n'ont pas de quoi animer et ombrer toute la table.
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

class Appareil {
  static const _canal = MethodChannel('masano/appareil');
  static bool petit = false;

  static Future<void> lire() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    try {
      final m = await _canal.invokeMapMethod<String, Object?>('memoire');
      final total = (m?['totalMo'] as num?)?.toInt() ?? 0;
      petit = m?['petit'] == true || (total > 0 && total <= 2200); // « 2 Go » affiche souvent un peu moins de 2048 Mo
    } catch (_) {}
  }
}
