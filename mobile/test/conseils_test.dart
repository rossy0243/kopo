// Conseils en partie (fenetres/conseils.dart) : les moments repérés en comparant deux vues, comme sur le site.
import 'package:flutter_test/flutter_test.dart';
import 'package:masano/commun/stickers.dart';
import 'package:masano/etat.dart';
import 'package:masano/fenetres/conseils.dart';

Vue vue(Map<String, dynamic> m, {String jeu = 'inter8'}) => {
      'jeu': jeu, 'code': 'TEST', 'etat': 'manche', 'numeroManche': 1, 'moi': 'a',
      'joueurs': [{'id': 'a', 'nom': 'Rossy'}, {'id': 'b', 'nom': 'Kevin'}, {'id': 'c', 'nom': 'Grâce'}],
      'manche': m,
    };
Map<String, dynamic> inter() => {
      'sieges': ['a', 'b', 'c'], 'enJeu': ['a', 'b', 'c'], 'nbCartes': {'a': 5, 'b': 5, 'c': 5}, 'annonces': [], 'qualifies': [],
      'journal': ['x'], 'sens': 1, 'dernier': 'c', 'demande': null, 'nbPosees': 3,
    };
Map<String, dynamic> kopo() => {'sieges': ['a', 'b', 'c'], 'enJeu': ['a', 'b', 'c'], 'qualifies': [], 'table': [], 'pause': null, 'nbCartes': {'a': 4, 'b': 4, 'c': 4}};

void main() {
  final c = Conseils();
  List<String?>? vu(Map<String, dynamic> a, Map<String, dynamic> n, {String jeu = 'inter8'}) => c.moment(vue(a, jeu: jeu), vue(n, jeu: jeu));

  test('Inter : pénalité, grosse pioche, tour sauté, J retour, demande du 8', () {
    expect(vu(inter(), inter()..['dernier'] = 'a'..['nbCartes'] = {'a': 4, 'b': 9, 'c': 5}), ['penalite', 'Kevin']);
    expect(vu(inter(), inter()..['nbCartes'] = {'a': 9, 'b': 5, 'c': 5}), ['grossePioche']);
    expect(vu(inter(), inter()..['journal'] = ['x', 'Tour sauté : Rossy.']), ['saute']);
    expect(vu(inter()..['dernier'] = 'b', inter()..['sens'] = -1), ['saute']); // Grâce joue le J : c'était à moi
    expect(vu(inter(), inter()..['dernier'] = 'a'..['demande'] = {'valeur': '7'}..['nbPosees'] = 4), ['demande8']);
    expect(vu(inter(), inter()), isNull);
  });

  test('Inter : annonces et contestations', () {
    expect(vu(inter(), inter()..['annonces'] = ['a']), ['annonce']);
    expect(vu(inter(), inter()..['annonces'] = ['b']), ['annonceAutre', 'Kevin']);
    expect(vu(inter(), inter()..['journal'] = ['x', "Rossy conteste : Kevin n'avait pas annoncé et pioche 1 carte d'amende."]), ['conteste', 'Kevin']);
    expect(vu(inter(), inter()..['journal'] = ['x', "Kevin conteste : Rossy n'avait pas annoncé et pioche 1 carte d'amende."]), ['amende']);
  });

  test('Kopo : ramasser (deux fois de suite), faire ramasser, relancer, Katapss', () {
    Map<String, dynamic> ramasse(String qui, String carte, String poseur) => kopo()
      ..['table'] = [{'joueur': poseur, 'cartes': [carte]}]
      ..['pause'] = {'annonce': {'type': 'ramasse', 'joueur': qui, 'carte': carte}};
    final c2 = Conseils();
    expect(c2.moment(vue(kopo(), jeu: 'kopo'), vue(ramasse('a', '9P', 'b'), jeu: 'kopo')), ['ramasse']);
    expect(c2.moment(vue(kopo(), jeu: 'kopo'), vue(ramasse('a', '7C', 'c'), jeu: 'kopo')), ['ramasse2']);
    expect(c2.moment(vue(kopo(), jeu: 'kopo'), vue(ramasse('b', '10K', 'a'), jeu: 'kopo')), ['piege', 'Kevin']);
    expect(vu(kopo(), kopo()..['pause'] = {'annonce': {'type': 'suivi', 'gagnant': 'a'}}, jeu: 'kopo'), ['relance']);
    expect(vu(kopo(), kopo()..['qualifies'] = [{'joueur': 'a', 'raison': 'Katapss'}], jeu: 'kopo'), ['katapss']);
    expect(vu(kopo(), kopo()..['qualifies'] = [{'joueur': 'c', 'raison': 'Katapss'}], jeu: 'kopo'), ['katapssAutre', 'Grâce']);
  });

  test('chaque moment propose des stickers connus', () {
    for (final e in Conseils.moments.entries) {
      expect(e.value.$2, isNotEmpty, reason: e.key);
      for (final id in e.value.$2) { expect(Stickers.connu(id), isTrue, reason: '${e.key} : $id'); }
    }
  });
}
