// Petit téléphone : animations réduites une fois, puis le choix du joueur est respecté.
import 'package:flutter_test/flutter_test.dart';
import 'package:masano/commun/appareil.dart';
import 'package:masano/commun/cartes.dart';
import 'package:masano/commun/stock.dart';
import 'package:masano/etat.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('petit téléphone : réduites une fois, puis le choix du joueur', () async {
    SharedPreferences.setMockInitialValues({'kopo-prefs': '{"animations":"normales","musiqueMenus":1,"effetsSonores":false,"musique":false}'});
    await Stock.init();
    Appareil.petit = true;
    app.chargerPrefs();
    expect(app.sansAnim, isTrue);
    expect(OmbresCartes.legeres, isTrue);
    app.prefs['animations'] = 'normales';
    app.enregistrerPrefs();
    app.chargerPrefs();
    expect(app.sansAnim, isFalse);
    expect(OmbresCartes.legeres, isFalse);
  });
  test('téléphone normal : rien ne change', () async {
    SharedPreferences.setMockInitialValues({'kopo-prefs': '{"animations":"normales","musiqueMenus":1,"effetsSonores":false,"musique":false}'});
    await Stock.init();
    Appareil.petit = false;
    app.chargerPrefs();
    expect(app.sansAnim, isFalse);
  });
}
