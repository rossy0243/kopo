// Fuites de mémoire : un objet du moteur de rendu (TextPainter…) créé à chaque image et jamais libéré
// fait grossir l'appli de partie en partie, jusqu'à ce qu'Android la ferme (retours des testeurs, décembre 2026).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:leak_tracker_flutter_testing/leak_tracker_flutter_testing.dart';
import 'package:masano/commun/theme.dart';
import 'package:masano/fenetres/vocal_ui.dart';

void main() {
  LeakTesting.enable();
  LeakTracking.warnForUnsupportedPlatforms = false;

  testWidgets('les pseudos des sièges se mesurent sans fuite', experimentalLeakTesting: LeakTesting.settings.withTrackedAll(), (t) async {
    for (var i = 0; i < 50; i++) {
      await t.pumpWidget(MaterialApp(home: Center(child: SizedBox(width: 30 + i % 3, child: NomOuInitiale('Joueur_numero_$i', style: K.texte(14))))));
    }
    expect(find.byType(NomOuInitiale), findsOneWidget);
  });

  test('largeurTexte : même mesure à chaque appel', () {
    final s = K.texte(14);
    expect(largeurTexte('Masano', s), largeurTexte('Masano', s));
    expect(largeurTexte('Masano Masano', s), greaterThan(largeurTexte('Masano', s)));
  });
}
