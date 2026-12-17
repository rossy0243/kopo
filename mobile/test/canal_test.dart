// Lien HTTP (réseau qui coupe les WebSockets, Airtel RDC) : une table d'entraînement jouée par HTTP contre un vrai
// serveur. Lancer le serveur puis : MASANO_SERVEUR=http://localhost:2567 flutter test test/canal_test.dart
// (sans MASANO_SERVEUR, l'essai est sauté).
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:masano/reseau/canal.dart';
import 'package:masano/reseau/salle.dart';

void main() {
  final serveur = Platform.environment['MASANO_SERVEUR'];

  test('table jouée par le lien HTTP, du salon à la fin de partie', () async {
    final r = await http.post(Uri.parse('$serveur/api/invite'), headers: {'content-type': 'application/json'}, body: jsonEncode({'pseudo': 'Airtel${DateTime.now().millisecond}'}));
    final jeton = (jsonDecode(r.body) as Map)['jeton'] as String;
    Canal.forcerHttp = true;
    final salle = await MasanoServeur(serveur!).creer('entrainement', {'jeton': jeton, 'robots': 1, 'rapide': true});
    expect(Canal.dernierParHttp, isTrue);
    final fin = Completer<Map>();
    final premiere = Completer<void>();
    salle.sur('vue').listen((v) {
      final vue = v as Map;
      if (!premiere.isCompleted) premiere.complete();
      if (vue['etat'] == 'finPartie' && !fin.isCompleted) fin.complete(vue);
      final actions = (vue['manche'] as Map?)?['actions'] as List?;
      if (vue['etat'] == 'manche' && actions != null && actions.isNotEmpty) {
        Timer(const Duration(milliseconds: 5), () => salle.envoyer('action', {'action': actions.first}));
      }
    });
    await premiere.future.timeout(const Duration(seconds: 5));
    salle.envoyer('lancer');
    final v = await fin.future.timeout(const Duration(seconds: 60));
    expect(v['etat'], 'finPartie');
    expect(await salle.quitter(), greaterThanOrEqualTo(1000));
  }, skip: serveur == null ? 'MASANO_SERVEUR absent' : false, timeout: const Timeout(Duration(seconds: 90)));
}
