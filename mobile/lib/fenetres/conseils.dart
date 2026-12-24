// Conseils en partie (19/12), comme sur le site (src/source.html, « conseils en partie ») : faire découvrir les stickers
// et le micro. Juste après un moment fort, une bulle propose 1 ou 2 stickers qui collent au moment (un toucher l'envoie),
// et le micro quand d'autres joueurs y parlent. Moments validés par le créateur le 19/12 (ergonomie/suggestions-stickers-micro).
// Pour ne pas gêner : jamais pendant ton tour (la bulle attend qu'il finisse, puis se ferme quand il revient), jamais
// par-dessus une fenêtre, en portrait seulement si la main tient sur une ligne, 1 bulle par manche et 3 par partie,
// plus rien après 10 stickers envoyés ou 5 bulles ignorées d'affilée, et un interrupteur dans les Paramètres.
// Fluidité (corrections de décembre) : la bulle a son propre calque (ValueNotifier + RepaintBoundary), elle ne reconstruit
// jamais l'écran de la partie ; aucune mesure de texte ; les minuteurs sont annulés en quittant la partie.
import 'dart:async';

import 'package:flutter/material.dart';

import '../commun/stickers.dart';
import '../commun/stock.dart';
import '../commun/theme.dart';
import '../etat.dart';
import '../reseau/api.dart';
import 'progres.dart' show ouvrirBoutique;
import 'vocal_ui.dart' show ouvrirAbonnement;

class Conseil {
  final String? titre;
  final List<String> stickers;
  final List<String> parleurs; // bulle du micro : pseudos de ceux qui parlent
  final bool plus; // micro : je suis abonné Kopo+
  const Conseil({this.titre, this.stickers = const [], this.parleurs = const [], this.plus = false});
  bool get micro => parleurs.isNotEmpty;
}

class Conseils {
  static const moments = <String, (String, List<String>)>{
    // Kopo
    'ramasse': ('Tu ramasses…', ['aie', 'snif']),
    'ramasse2': ('Encore toi qui ramasses…', ['encore', 'pitie']),
    'piege': ('%s ramasse ta carte !', ['rire', 'frime']),
    'relance': ('Toute la table a suivi, tu relances !', ['hmm', 'chut']),
    'katapss': ('Katapss !', ['katapss']),
    'katapssAutre': ('%s fait Katapss !', ['serieux', 'bravo']),
    // Inter
    'penalite': ('%s pioche à cause de toi !', ['rire', 'frime']),
    'grossePioche': ('Grosse pioche pour toi…', ['quoi', 'pitie']),
    'saute': ('On te passe devant…', ['serieux', 'pfff']),
    'demande8': ('Tu changes la demande !', ['chut', 'hmm']),
    'annonce': ('Tu annonces !', ['louche', 'chut']),
    'annonceAutre': ('%s annonce !', ['hmm', 'louche']),
    'conteste': ("%s prend l'amende !", ['rire']),
    'amende': ("Tu prends l'amende…", ['snif', 'encore']),
    // Les deux jeux
    'dodo': ('%s met du temps…', ['dodo']),
    'qualifie': ('Qualifié !', ['ouf', 'byebye']),
    'elimine': ('Éliminé…', ['snif', 'pfff']),
    'finale': ('En finale !', ['danse', 'supporter']),
    'gagne': ('Tu as gagné !', ['frime', 'danse']),
    'perdu': ('Partie finie', ['bravo', 'revanche']),
  };
  static const parManche = 1, parPartie = 3, maxEnvoyes = 10, maxIgnores = 5, duree = Duration(milliseconds: 4500), lent = Duration(seconds: 12);

  final ouvert = ValueNotifier<Conseil?>(null);
  bool forcer = false; // tests (parties contre les robots)
  String? _code, _ramasseur, bilanFait;
  Object? _manche;
  int _n = 0, _nManche = 0;
  bool _micro = false;
  (List<String?>, DateTime)? _attente;
  Timer? _minuteur, _lent;

  static int _compteur(String k) => (Stock.lire(k) as num?)?.toInt() ?? 0;
  static String titre(String cle, [String? autre]) => moments[cle]!.$1.replaceFirst('%s', autre ?? '?');

  bool possible(Vue? v) =>
      app.prefs['conseils'] != false && v != null &&
      (forcer || (app.enSalle && (v['joueurs'] as List).cast<Map>().any((j) => j['id'] != v['moi'] && j['robot'] != true)));

  /// Les stickers à proposer : d'abord ceux que le joueur a déjà ; ceux qu'il n'a pas seulement quand la vente est ouverte.
  List<String>? stickers(String cle) {
    final s = app.stickers;
    if (s == null || s['actif'] != true || _compteur('kopo-conseils-envoyes') >= maxEnvoyes) return null;
    final ids = moments[cle]!.$2;
    final a = ids.where((id) => app.resteSticker(id) > 0).toList();
    final l = [...a, if (s['vente'] == true) ...ids.where((id) => !a.contains(id))].take(2).toList();
    return l.isEmpty ? null : l;
  }

  void fermer({bool ignore = false}) {
    _minuteur?.cancel();
    final c = ouvert.value;
    if (c == null) return;
    ouvert.value = null;
    if (ignore) { final k = c.micro ? 'kopo-conseils-micro-ignores' : 'kopo-conseils-ignores'; Stock.ecrire(k, _compteur(k) + 1); }
  }
  void _ouvrir(Conseil c) {
    _minuteur?.cancel();
    ouvert.value = c;
    _minuteur = Timer(duree, () => fermer(ignore: true));
  }
  /// Un sticker touché (bulle ou bilan) : envoyé, ou la boutique s'il est verrouillé.
  void toucher(String id) {
    Stock.ecrire('kopo-conseils-ignores', 0);
    fermer();
    if (app.resteSticker(id) <= 0) { ouvrirBoutique(); return; }
    app.envoyerSticker(id);
  }
  void toucherMicro(Conseil c) {
    Stock.ecrire('kopo-conseils-micro-ignores', 0);
    fermer();
    if (!c.plus) { ouvrirAbonnement(); return; }
    final vo = app.vocal;
    if (!vo.actif) { vo.activer(); } else if (vo.muet) { vo.basculerMicro(); }
  }
  /// Tous les stickers envoyés comptent (bulle ou chat) : après 10, le joueur les connaît, on ne propose plus.
  void stickerEnvoye() => Stock.ecrire('kopo-conseils-envoyes', _compteur('kopo-conseils-envoyes') + 1);

  void quitter() { fermer(); _attente = null; _lent?.cancel(); _code = null; }

  /// Qu'est-ce qui vient de se passer pour moi ? [moment, pseudo de l'autre joueur] ou null.
  List<String?>? moment(Vue? A, Vue N) {
    final m = N['manche'] as Map?, a = A?['manche'] as Map?, moi = N['moi'];
    if (m == null || a == null || A!['numeroManche'] != N['numeroManche'] || !const ['manche', 'finManche'].contains(A['etat'])) return null;
    String nom(Object? id) => app.nomDe(N, id);
    final qa = (a['qualifies'] as List).cast<Map>();
    final nouveauxQ = (m['qualifies'] as List).cast<Map>().where((q) => !qa.any((x) => x['joueur'] == q['joueur'])).toList();
    if (N['jeu'] != 'inter8') {
      final k = nouveauxQ.where((q) => q['raison'] == 'Katapss').firstOrNull;
      if (k != null) return k['joueur'] == moi ? ['katapss'] : ['katapssAutre', nom(k['joueur'])];
      final an = (m['pause'] as Map?)?['annonce'] as Map?;
      if (an == null || (a['pause'] as Map?)?['annonce'] != null) return null;
      if (an['type'] == 'ramasse') {
        final avant = _ramasseur;
        _ramasseur = an['joueur']?.toString();
        if (an['joueur'] == moi) return [avant == moi ? 'ramasse2' : 'ramasse'];
        Map? pose(Map x) => (x['table'] as List).cast<Map>().where((p) => (p['cartes'] as List).contains(an['carte'])).firstOrNull;
        final p = pose(m) ?? pose(a);
        return p != null && p['joueur'] == moi ? ['piege', nom(an['joueur'])] : null;
      }
      return an['type'] == 'suivi' && an['gagnant'] == moi ? ['relance'] : null;
    }
    // Inter : les annonces, puis les amendes, les pénalités, les tours sautés et la demande du 8.
    final annonces = (m['annonces'] as List).where((id) => !(a['annonces'] as List).contains(id)).toList();
    if (annonces.contains(moi)) return ['annonce'];
    final monNom = nom(moi);
    final jA = ((a['journal'] as List?) ?? const []).cast<String>(), jN = ((m['journal'] as List?) ?? const []).cast<String>();
    final i = jA.isEmpty ? -1 : jN.lastIndexOf(jA.last);
    final fil = i >= 0 ? jN.sublist(i + 1) : jN.sublist(jN.length > 2 ? jN.length - 2 : 0);
    final conteste = RegExp(r"^(.+) conteste : (.+) n'avait pas annoncé");
    for (final t in fil) {
      final c = conteste.firstMatch(t);
      if (c != null && c[1] == monNom) return ['conteste', c[2]];
      if (c != null && c[2] == monNom) return ['amende'];
    }
    final nbA = a['nbCartes'] as Map, nbN = m['nbCartes'] as Map;
    int plus(Object? id) => ((nbN[id] as num?) ?? 0).toInt() - ((nbA[id] as num?) ?? 0).toInt();
    if (plus(moi) >= 4) return ['grossePioche'];
    if (m['dernier'] == moi) {
      final puni = (m['sieges'] as List).where((id) => id != moi && plus(id) >= 2).firstOrNull;
      if (puni != null) return ['penalite', nom(puni)];
    }
    final saute = RegExp(r'^Tours? sautés? : (.*?)\.?$');
    if (fil.any((t) => saute.firstMatch(t)?[1]?.split(', ').contains(monNom) ?? false)) return ['saute'];
    if (m['sens'] != a['sens'] && m['dernier'] != null && m['dernier'] != moi) {
      final ordre = (a['sieges'] as List).where((id) => (a['enJeu'] as List).contains(id)).toList(), n = ordre.length, k = ordre.indexOf(m['dernier']);
      if (k >= 0 && n > 0 && ordre[(k + (a['sens'] == -1 ? -1 : 1) + n) % n] == moi) return ['saute'];
    }
    final dm = m['demande'] as Map?, da = a['demande'] as Map?;
    if (m['dernier'] == moi && dm != null && (da == null || da['valeur'] != dm['valeur']) && ((m['nbPosees'] as num?) ?? 0) > ((a['nbPosees'] as num?) ?? 0)) return ['demande8'];
    if (annonces.isNotEmpty) return ['annonceAutre', nom(annonces.first)];
    return null;
  }

  /// Appelé à chaque nouvelle vue (après les animations). Ne reconstruit jamais l'écran.
  void apres(Vue? A, Vue N) {
    final m = N['manche'] as Map?;
    if (m == null || N['etat'] == 'salon') { fermer(); _attente = null; _lent?.cancel(); return; }
    if (_code != N['code'] || (A?['etat'] == 'finPartie' && N['etat'] != 'finPartie')) {
      _code = N['code']?.toString(); _n = 0; _micro = false; _attente = null; _ramasseur = null; bilanFait = null; _manche = null;
      if (possible(N) && app.stickers == null) app.chargerStickers(); // une fois par partie, pas à chaque vue
    }
    if (_manche != N['numeroManche']) { _manche = N['numeroManche']; _nManche = 0; _ramasseur = null; }
    final monTour = m['joueurCourant'] == N['moi'] && m['pause'] == null;
    if (monTour) fermer(); // la bulle ne cache jamais les boutons de ton tour
    if (!possible(N) || N['etat'] != 'manche') return;
    final vu = moment(A, N);
    if (vu != null) _attente = (vu, DateTime.now());
    // Joueur lent : le même joueur (pas moi) depuis 12 s.
    if ((A?['manche'] as Map?)?['joueurCourant'] != m['joueurCourant']) {
      _lent?.cancel();
      final id = m['joueurCourant'];
      if (id != null && id != N['moi']) {
        _lent = Timer(lent, () {
          final w = app.vue, wm = w?['manche'] as Map?;
          if (w == null || w['etat'] != 'manche' || wm?['joueurCourant'] != id || wm?['pause'] != null) return;
          _attente = (['dodo', app.nomDe(w, id)], DateTime.now());
          montrer(w);
        });
      }
    }
    montrer(N);
  }

  void montrer(Vue N) {
    final m = N['manche'] as Map?;
    if (m == null || (m['joueurCourant'] == N['moi'] && m['pause'] == null) || app.fenetre != null || ouvert.value != null) return;
    final taille = WidgetsBinding.instance.platformDispatcher.views.first.physicalSize, portrait = taille.height > taille.width;
    if (portrait && ((m['main'] as List?)?.length ?? 0) > 5) return; // portrait : seulement quand la main tient sur une ligne
    // Le micro : une fois par partie, quand un autre joueur y parle (jamais d'invitation Kopo+ dans la version App Store).
    if (!_micro && _compteur('kopo-conseils-micro-ignores') < maxIgnores && app.microDispo) {
      final joueurs = (N['joueurs'] as List).cast<Map>();
      final me = joueurs.firstWhere((j) => j['id'] == N['moi'], orElse: () => const {});
      final plus = me['plus'] == true, vo = app.vocal;
      final parleurs = joueurs.where((j) => j['id'] != N['moi'] && j['robot'] != true && j['voix'] == true && j['muet'] != true && j['micCoupe'] != true).toList();
      if (parleurs.isNotEmpty && (plus ? (!vo.actif || vo.muet) : !Api.sansVitrinePlus)) {
        _micro = true;
        _ouvrir(Conseil(parleurs: [for (final j in parleurs.take(2)) j['nom'].toString()], plus: plus));
        return;
      }
    }
    final att = _attente;
    if (att == null) return;
    _attente = null;
    if (DateTime.now().difference(att.$2).inSeconds > 8 || _nManche >= parManche || _n >= parPartie || _compteur('kopo-conseils-ignores') >= maxIgnores) return;
    final cle = att.$1[0]!, ids = stickers(cle);
    if (ids == null) return;
    _n++; _nManche++;
    _ouvrir(Conseil(titre: titre(cle, att.$1.length > 1 ? att.$1[1] : null), stickers: ids));
  }

  /// Dans les bilans (fin de manche, fin de partie) : les stickers du moment, ou null.
  List<String>? bilan(Vue v, String? cle) {
    if (cle == null || !possible(v) || bilanFait == '${v['code']}|${v['numeroManche']}|$cle') return null;
    return stickers(cle);
  }
}

// ---------------------------------------------------------------- l'interface
/// La zone de ta main (portrait) : la bulle se pose juste au-dessus.
final lienMainConseil = LayerLink();

const _fond = BoxDecoration(
  gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF1F2D44), Color(0xFF172235)]),
  borderRadius: BorderRadius.all(Radius.circular(16)),
  border: Border.fromBorderSide(BorderSide(color: K.brass, width: 1.5)),
  boxShadow: [BoxShadow(color: Color(0x8C000000), blurRadius: 24, offset: Offset(0, 8))],
);

/// Case d'un sticker proposé : image, « ×10 » (ou cadenas), nom.
class CaseConseil extends StatelessWidget {
  final String id;
  final double taille;
  final VoidCallback onTap;
  const CaseConseil(this.id, {super.key, this.taille = 62, required this.onTap});
  @override
  Widget build(BuildContext context) {
    final reste = app.resteSticker(id);
    return Semantics(
      button: true,
      label: '${app.nomSticker(id)}${reste > 0 ? ' : envoyer' : ' : verrouillé'}',
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.fromLTRB(4, 6, 4, 6),
          decoration: BoxDecoration(
            color: reste > 0 ? K.brass.withValues(alpha: .12) : const Color(0x40000000),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: reste > 0 ? K.brass : K.line),
          ),
          child: Stack(children: [
            Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
              StickerImage(id, taille: taille, verrou: reste <= 0),
              const SizedBox(height: 2),
              Text(app.nomSticker(id), maxLines: 1, overflow: TextOverflow.ellipsis, style: K.texte(12, poids: FontWeight.w600)),
            ])),
            Positioned(right: 1, top: 0, child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(color: reste > 0 ? K.brass : const Color(0xFF2B3850), borderRadius: BorderRadius.circular(99), border: reste > 0 ? null : Border.all(color: K.brass)),
              child: reste > 0 ? Text('×$reste', style: K.texte(10, couleur: K.encre, poids: FontWeight.w700)) : const Ico('cadenas', taille: 11),
            )),
          ]),
        ),
      ),
    );
  }
}

/// Le calque de la bulle, posé par-dessus la partie. Il n'écoute que sa bulle : la partie ne se reconstruit pas avec lui.
class CalqueConseil extends StatelessWidget {
  const CalqueConseil({super.key});
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<Conseil?>(
        valueListenable: app.conseils.ouvert,
        builder: (context, c, _) {
          // Toujours un Positioned : un enfant non placé de taille nulle réduirait toute la pile de la partie à rien.
          if (c == null) return const Positioned(left: 0, top: 0, child: SizedBox.shrink());
          final mq = MediaQuery.of(context);
          final paysage = mq.orientation == Orientation.landscape;
          final bulle = _Bulle(c, paysage: paysage, key: ObjectKey(c));
          if (paysage) {
            return Positioned(right: mq.padding.right + 12, bottom: mq.padding.bottom + 10, width: c.micro ? 290 : 200, child: bulle);
          }
          // Portrait : juste au-dessus de la zone de ta main, suivie au moment de dessiner (pas de mesure pendant la construction).
          final v = app.vue, m = v?['manche'] as Map?;
          final largeur = (mq.size.width - 32).clamp(0.0, 420.0);
          final jeJoue = m != null && (m['enJeu'] as List).contains(v!['moi']);
          if (!jeJoue) return Positioned(left: 16, right: 16, bottom: mq.padding.bottom + 16, child: Center(child: SizedBox(width: largeur, child: bulle)));
          return Positioned(left: 0, top: 0, child: CompositedTransformFollower(
            link: lienMainConseil, showWhenUnlinked: false, targetAnchor: Alignment.topCenter, followerAnchor: Alignment.bottomCenter, offset: const Offset(0, -10),
            child: SizedBox(width: largeur, child: bulle),
          ));
        },
      );
}

class _Bulle extends StatelessWidget {
  final Conseil c;
  final bool paysage;
  const _Bulle(this.c, {super.key, required this.paysage});
  @override
  Widget build(BuildContext context) {
    final cs = app.conseils;
    final fermer = Semantics(
      button: true, label: 'Fermer',
      child: GestureDetector(
        onTap: () => cs.fermer(ignore: true),
        child: Container(width: 28, height: 28, alignment: Alignment.center, decoration: const BoxDecoration(color: Color(0x14FFFFFF), shape: BoxShape.circle),
            child: Text('✕', style: K.texte(14, couleur: K.muted))),
      ),
    );
    final Widget corps;
    if (c.micro) {
      final p = c.parleurs, couleur = c.plus ? K.brass : K.good;
      final titre = p.length > 1 ? '${p[0]} et ${p[1]} sont au micro' : '${p[0]} parle au micro';
      corps = Column(mainAxisSize: MainAxisSize.min, children: [
        Row(children: [
          Container(width: 48, height: 48, alignment: Alignment.center,
              decoration: BoxDecoration(shape: BoxShape.circle, color: couleur.withValues(alpha: .16), border: Border.all(color: couleur, width: 2)),
              child: Ico('micro', taille: 26, couleur: couleur)),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(titre, style: K.texte(14, poids: FontWeight.w700)),
            const SizedBox(height: 2),
            Text(c.plus ? (p.length > 1 ? 'Allume le tien pour leur parler.' : 'Allume le tien pour lui parler.') : "Avec Kopo+, tu l'entends et tu lui réponds pendant la partie.",
                style: K.texte(13, couleur: K.muted).copyWith(height: 1.35)),
          ])),
          const SizedBox(width: 6),
          fermer,
        ]),
        const SizedBox(height: 10),
        Btn(c.plus ? 'Allumer mon micro' : 'Découvrir Kopo+', style: c.plus ? StyleBtn.normal : StyleBtn.principal, large: true, icone: c.plus ? 'micro' : null, onTap: () => cs.toucherMicro(c)),
      ]);
    } else {
      corps = Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [Expanded(child: Text('${c.titre} Envoie :', style: K.texte(14, poids: FontWeight.w700))), fermer]),
        const SizedBox(height: 8),
        Row(children: [
          for (var i = 0; i < c.stickers.length; i++) ...[
            if (i > 0) const SizedBox(width: 8),
            Expanded(child: CaseConseil(c.stickers[i], taille: paysage ? 46 : 62, onTap: () => cs.toucher(c.stickers[i]))),
          ],
        ]),
      ]);
    }
    return Material(
      type: MaterialType.transparency,
      child: Container(
        padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
        decoration: _fond,
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          corps,
          const SizedBox(height: 10),
          // Le temps qui reste avant que la bulle s'en aille (figé quand les animations sont réduites).
          ClipRRect(
            borderRadius: BorderRadius.circular(9),
            child: SizedBox(height: 3, child: app.sansAnim
                ? const ColoredBox(color: K.brass)
                : TweenAnimationBuilder<double>(
                    tween: Tween(begin: 1, end: 0), duration: Conseils.duree,
                    builder: (_, f, _) => Align(alignment: Alignment.centerLeft, child: FractionallySizedBox(widthFactor: f, child: const ColoredBox(color: K.brass, child: SizedBox.expand()))),
                  )),
          ),
        ]),
      ),
    );
  }
}

/// Bilan (fin de manche, fin de partie) : « Qualifié ! Envoie : » et les stickers du moment.
class LigneStickersBilan extends StatefulWidget {
  final Vue v;
  final String cle;
  final List<String> ids;
  const LigneStickersBilan(this.v, this.cle, this.ids, {super.key});
  @override
  State<LigneStickersBilan> createState() => _LigneStickersBilanState();
}

class _LigneStickersBilanState extends State<LigneStickersBilan> {
  bool fait = false;
  @override
  Widget build(BuildContext context) {
    if (fait) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Row(children: [
        Expanded(child: Text('${Conseils.titre(widget.cle)} Envoie :', style: K.texte(13, couleur: K.muted))),
        for (final id in widget.ids) ...[
          const SizedBox(width: 8),
          SizedBox(width: 76, child: CaseConseil(id, taille: 44, onTap: () {
            app.conseils.bilanFait = '${widget.v['code']}|${widget.v['numeroManche']}|${widget.cle}';
            setState(() => fait = true);
            app.conseils.toucher(id);
          })),
        ],
      ]),
    );
  }
}
