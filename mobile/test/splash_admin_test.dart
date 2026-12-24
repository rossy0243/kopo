// Écran de chargement choisi dans le tableau de bord (etat.dart splashValide, ecrans/racine.dart Splash).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:masano/commun/stock.dart';
import 'package:masano/ecrans/racine.dart';
import 'package:masano/etat.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  final maintenant = DateTime.utc(2026, 12, 24, 12);
  test('montré seulement entre ses dates', () {
    final sp = {'titre': 'MASANO', 'debut': '2026-12-24T00:00:00.000Z', 'fin': '2026-12-26T00:00:00.000Z'};
    expect(splashValide(sp, maintenant), sp);
    expect(splashValide(sp, DateTime.utc(2026, 12, 23)), isNull);
    expect(splashValide(sp, DateTime.utc(2026, 12, 26)), isNull);
    expect(splashValide({'titre': 'X', 'debut': null, 'fin': null}, maintenant), isNotNull);
    expect(splashValide(null, maintenant), isNull);
  });

  testWidgets('le splash prend les textes et symboles gardés', (t) async {
    SharedPreferences.setMockInitialValues({});
    await Stock.init();
    Stock.ecrire('kopo-splash', {'fond': ['#1f5a36', '#0b1410'], 'titre': 'BONNE 2027', 'sousTitre': 'Joyeux Noël !', 'symboles': ['🎄', '🎁', '⭐'], 'debut': null, 'fin': null});
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: Splash())));
    expect(find.text('BONNE 2027'), findsOneWidget);
    expect(find.text('JOYEUX NOËL !'), findsOneWidget);
    expect(find.text('🎁'), findsOneWidget);
    expect(find.text('♠'), findsNothing);
    Stock.effacer('kopo-splash');
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: Splash())));
    expect(find.text('MASANO'), findsOneWidget);
    expect(find.text('♠'), findsOneWidget);
  });

  test('écran à thème : sa durée minimale est lue avec lui', () async {
    SharedPreferences.setMockInitialValues({});
    await Stock.init();
    Stock.ecrire('kopo-splash', {'titre': 'MASANO', 'symboles': ['🎄'], 'duree': 5, 'debut': null, 'fin': null});
    expect(app.splashPerso?['duree'], 5);
    Stock.ecrire('kopo-splash', {'titre': 'MASANO', 'duree': 5, 'debut': null, 'fin': '2020-01-01T00:00:00.000Z'});
    expect(app.splashPerso, isNull, reason: 'fini : pas de durée imposée');
  });
}
