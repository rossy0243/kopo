// Fenêtres de la partie : chat, choix du 8 et de la couleur (Inter), fin de manche, récap de fin de partie.
import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';

import '../commun/cartes.dart';
import '../commun/retention.dart';
import '../commun/stickers.dart';
import '../commun/theme.dart';
import '../etat.dart';
import '../reseau/api.dart';
import 'cahier.dart';
import 'communes.dart';
import 'conseils.dart';
import 'social.dart' show hotePeutPasser, choisirNouvelHote, avatarAmi, toastAjoutAmi, ouvrirAmis, messageErreur;

// ---------------------------------------------------------------- chat
// Onglet du chat ouvert la dernière fois : « Messages » (émojis et phrases) ou « Stickers ».
var _ongletChat = 'msg', _packChoisi = 'emotions';

void ouvrirChat() {
  app.nonLus = 0;
  if (app.stickers == null) app.chargerStickers();
  app.ouvrirFenetre((context) {
    final code = app.vue?['code'];
    final anciens = app.historiqueChat.where((m) => m.code == code).toList();
    final msgs = app.messagesChat;
    final emojis = msgs.where((r) => !App.estPhrase(r)).toList(), phrases = msgs.where(App.estPhrase).toList();
    void envoyer(String r) { app.fermerFenetre(); app.reagir(r); }
    return StatefulBuilder(builder: (context, setState) => Fenetre(titre: 'Chat', onFermer: app.fermerFenetre, enfants: [
      if (anciens.isNotEmpty)
        Container(
          constraints: const BoxConstraints(maxHeight: 180),
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(color: const Color(0x40000000), borderRadius: BorderRadius.circular(10)),
          child: SingleChildScrollView(
            reverse: true,
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [for (final m in anciens) ligneChat(m)]),
          ),
        ),
      const Ecart(10),
      _Onglets(_ongletChat, (o) => setState(() => _ongletChat = o)),
      const Ecart(10),
      if (_ongletChat == 'st') _zoneStickers(() => setState(() {})),
      if (_ongletChat == 'msg' && emojis.isNotEmpty)
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final e in emojis) SizedBox(width: 48, height: 48, child: Btn(null, enfant: Text(e, style: const TextStyle(fontSize: 24)), marge: EdgeInsets.zero, onTap: () => envoyer(e))),
        ]),
      const Ecart(10),
      if (_ongletChat == 'msg' && phrases.isNotEmpty)
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final p in phrases) Btn(p, taille: 13, marge: const EdgeInsets.symmetric(horizontal: 12, vertical: 7), onTap: () => envoyer(p)),
        ]),
      const Ecart(12),
      Btn('Fermer', large: true, onTap: app.fermerFenetre),
    ]));
  }, 'chat');
}

class _Onglets extends StatelessWidget {
  final String actif;
  final void Function(String) choisir;
  const _Onglets(this.actif, this.choisir);
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(4),
        decoration: BoxDecoration(color: const Color(0x47000000), borderRadius: BorderRadius.circular(99)),
        child: Row(children: [
          for (final (o, t) in [('msg', 'Messages'), ('st', 'Stickers')])
            Expanded(child: GestureDetector(
              onTap: () => choisir(o),
              child: Container(
                padding: const EdgeInsets.symmetric(vertical: 7),
                decoration: BoxDecoration(color: actif == o ? K.brass : Colors.transparent, borderRadius: BorderRadius.circular(99)),
                child: Text(t, textAlign: TextAlign.center, style: K.texte(14, couleur: actif == o ? K.encre : K.muted, poids: FontWeight.w600)),
              ),
            )),
        ]),
      );
}

// Stickers : grisés et cadenassés sans utilisations, ou tant que l'admin ne les a pas allumés.
Widget _zoneStickers(VoidCallback rafraichir) {
  final actif = app.stickersActifs;
  final ids = Stickers.packDe.entries.where((e) => e.value == _packChoisi).map((e) => e.key).toList();
  return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Wrap(spacing: 6, runSpacing: 6, children: [
      for (final (id, nom) in Stickers.packs)
        GestureDetector(
          onTap: () { _packChoisi = id; rafraichir(); },
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(99), border: Border.all(color: _packChoisi == id ? K.brass : K.line)),
            child: Text(nom, style: K.texte(12, couleur: _packChoisi == id ? K.brass : K.muted, poids: FontWeight.w600)),
          ),
        ),
    ]),
    const Ecart(8),
    Wrap(spacing: 6, runSpacing: 6, children: [
      for (final id in ids)
        Builder(builder: (_) {
          final reste = app.resteSticker(id), ouvert = actif && reste > 0;
          return CaseSticker(id, verrou: !ouvert, reste: reste, onTap: () {
            if (!actif) { app.toast('Les stickers arrivent bientôt.', Niv.alerte); return; }
            if (reste <= 0) { app.toast(app.stickers?['vente'] == true ? '« ${app.nomSticker(id)} » est verrouillé : achète-le dans la boutique.' : '« ${app.nomSticker(id)} » est verrouillé : il arrive bientôt en boutique.', Niv.alerte); return; }
            app.fermerFenetre();
            app.envoyerSticker(id);
          });
        }),
    ]),
    const Ecart(6),
    Muet(!actif ? 'Les stickers animés arrivent bientôt.' : app.stickers?['vente'] == true ? "Les stickers grisés s'achètent avec tes pièces dans la boutique." : 'Les stickers grisés arrivent bientôt en boutique.', taille: 12, align: TextAlign.center),
  ]);
}

Widget ligneChat(MessageChat m) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Text.rich(TextSpan(style: K.texte(14), children: [
        TextSpan(text: '${m.moi ? 'Moi' : m.nom} ', style: TextStyle(fontWeight: FontWeight.w700, color: m.moi ? K.brass : K.ink)),
        if (m.sticker != null) WidgetSpan(alignment: PlaceholderAlignment.middle, child: StickerImage(m.sticker!, taille: 30))
        else TextSpan(text: m.texte, style: App.estPhrase(m.texte ?? '') ? null : const TextStyle(fontSize: 20)),
      ])),
    );

// ---------------------------------------------------------------- Inter (8) : poser, choisir la demande ou la couleur
String _couleurFinale(Map a) { final l = (a['cartes'] as List); return InterCartes.couleur(l.last as String); }

void poserInter(List<Map> coups) {
  if (coups.isEmpty) return;
  final demandes = <String>{for (final a in coups) if (a['demande'] != null) a['demande'].toString()}.toList();
  void envoyerCoup(Map a) { app.choixInter = []; app.action({'type': 'jouer', 'cartes': a['cartes'], 'demande': a['demande']}); }
  final couleurs = <String>{for (final a in coups) _couleurFinale(a)}.toList();
  final premier = (coups[0]['cartes'] as List).cast<String>();
  // Plusieurs cartes : dès que deux couleurs (ou plus) sont possibles pour la dernière carte, même
  // avec 2 cartes, on choisit la nouvelle couleur. Une seule possible : l'ordre est pris tout seul.
  if (demandes.isEmpty && premier.length > 1 && couleurs.length > 1 && !['8', 'X'].contains(InterCartes.valeur(premier[0]))) {
    final presentes = InterCartes.couleurs.where((k) => premier.any((c) => InterCartes.couleur(c) == k)).toList();
    // Un 8 (demande, ou sortie sur un 8) ou un joker au centre n'impose aucune couleur.
    final ref = (app.vue?['manche'] as Map?)?['reference'] as String?;
    final centreImpose = ref != null && InterCartes.valeur(ref) != '8' && InterCartes.valeur(ref) != 'X';
    app.ouvrirFenetre((context) => Fenetre(titre: 'Quelle couleur ensuite ?', enfants: [
          Muet(centreImpose ? "Ta dernière carte donne la nouvelle couleur. Celle du centre n'est pas permise." : 'Ta dernière carte donne la nouvelle couleur.'),
          const Ecart(12),
          Row(children: [
            for (final k in presentes)
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 3),
                  child: Builder(builder: (_) {
                    final coup = coups.where((a) => _couleurFinale(a) == k).firstOrNull;
                    return Btn(null,
                        enfant: Text(KopoCartes.symboles[k]!, style: TextStyle(fontSize: 30, color: k == 'C' || k == 'K' ? const Color(0xFFFF6B60) : K.ink)),
                        onTap: coup == null ? null : () { app.fermerFenetre(); envoyerCoup(coup); });
                  }),
                ),
              ),
          ]),
          const Ecart(10),
          Btn('Annuler', large: true, onTap: app.fermerFenetre),
        ]), 'couleur8');
    return;
  }
  if (demandes.isEmpty) { envoyerCoup(coups[0]); return; }
  app.ouvrirFenetre((context) => Fenetre(titre: 'Quelle valeur demandes-tu ?', enfants: [
        const Muet('Le joueur suivant doit poser cette valeur, un 8 ou un joker. Sinon il pioche.'),
        const Ecart(12),
        GridView.count(
          crossAxisCount: 4, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), mainAxisSpacing: 6, crossAxisSpacing: 6, childAspectRatio: 1.6,
          children: [
            for (final d in demandes) Btn(InterCartes.nomValeur(d), marge: EdgeInsets.zero, onTap: () { app.fermerFenetre(); envoyerCoup(coups.firstWhere((a) => a['demande'] == d)); }),
          ],
        ),
        const Ecart(10),
        Btn('Annuler', large: true, onTap: app.fermerFenetre),
      ]), 'demande8');
}

// ---------------------------------------------------------------- fin de manche
/// Bilan : « Qualifié ! Envoie : » et les stickers du moment (conseils en partie), ou rien.
Widget? _ligneBilan(Vue v, String? cle) {
  final ids = cle == null ? null : app.conseils.bilan(v, cle);
  return ids == null ? null : LigneStickersBilan(v, cle!, ids, key: ValueKey('st-$cle'));
}

void afficherFinManche(Vue v0) {
  // Inter (8), mode Cahier : fin de donne (points de chacun), sauf si le cahier complet est ouvert par-dessus.
  if (cahierDe(v0) != null) {
    if (app.fenetreType != 'cahier') afficherFinDonne(v0, resultat: _resultatCahier);
    return;
  }
  app.ouvrirFenetre((context) {
    final v = app.vue ?? v0;
    if (v['etat'] != 'finManche') return const SizedBox();
    final m = v['manche'] as Map;
    final q = (m['qualifies'] as List).cast<Map>();
    final suivants = (v['restants'] as List).length;
    final lignes = <Widget>[
      for (var i = 0; i < q.length; i++) _LigneBilan('${i + 1}. ${app.nomDe(v, q[i]['joueur'])}', Pastille(q[i]['raison'] == 'Katapss' ? 'Katapss' : 'qualifié', type: TypePastille.ok)),
      _LigneBilan(app.nomDe(v, m['elimine']), const Pastille('éliminé', type: TypePastille.ko)),
    ];
    return Fenetre(titre: 'Fin de la manche ${v['numeroManche']}', enfants: [
      Text(m['elimine'] == v['moi'] ? 'Tu es éliminé. Tu peux continuer à regarder la partie.' : '${app.nomDe(v, m['elimine'])} est éliminé.', style: K.texte(16)),
      const Ecart(10),
      _DeuxColonnes(lignes, deux: q.length >= 4),
      ?_ligneBilan(v, m['elimine'] == v['moi'] ? 'elimine' : suivants == 2 && (v['restants'] as List).contains(v['moi']) ? 'finale' : q.any((x) => x['joueur'] == v['moi']) ? 'qualifie' : null),
      if (v['suite'] != null) ...[
        const Ecart(10),
        _Decompte((s) => Text.rich(TextSpan(style: K.texte(15), children: [
              TextSpan(text: suivants == 2 ? 'La finale démarre dans ' : 'La manche suivante démarre dans '),
              TextSpan(text: '$s', style: const TextStyle(fontWeight: FontWeight.w700, color: K.brass)),
              const TextSpan(text: ' s.'),
            ]))),
      ],
      if (v['entreRobots'] == true) ...[const Ecart(10), Btn.principal('Passer à la fin', large: true, onTap: () => app.envoyer({'type': 'passerFin'}))],
      const Ecart(10),
      if (v['hote'] == v['moi'])
        Btn('Lancer maintenant${suivants == 2 ? ' la finale' : ''}', style: v['entreRobots'] == true ? StyleBtn.normal : StyleBtn.principal, large: true, onTap: () => app.envoyer({'type': 'mancheSuivante'}))
      else if (v['suite'] == null)
        Text("En attente de l'hôte pour la manche suivante…", style: K.texte(15, couleur: K.muted)),
      if (hotePeutPasser(v)) ...[const Ecart(8), Btn('Passer la main', icone: 'couronne', large: true, onTap: choisirNouvelHote)],
    ]);
  }, 'finManche');
}

/// Secondes restantes du chrono de l'appli, rafraîchies.
class _Decompte extends StatefulWidget {
  final Widget Function(int secondes) builder;
  final DateTime? fin;
  const _Decompte(this.builder, {this.fin});
  @override
  State<_Decompte> createState() => _DecompteState();
}

class _DecompteState extends State<_Decompte> {
  // Comme la boucle du chrono du site : on ne redessine que quand la seconde change, et on s'arrête à zéro
  // (relancé au prochain affichage s'il reste du temps).
  Timer? _t;
  int _s = -1;
  int get _ms => widget.fin != null ? math.max(0, widget.fin!.difference(DateTime.now()).inMilliseconds) : app.resteChrono;
  void _tic(Timer t) {
    if (!mounted) return;
    final ms = _ms;
    if (ms <= 0) t.cancel();
    if ((ms / 1000).ceil() != _s) setState(() {});
  }
  @override
  void dispose() { _t?.cancel(); super.dispose(); }
  @override
  Widget build(BuildContext context) {
    final ms = _ms;
    if (ms > 0 && !(_t?.isActive ?? false)) _t = Timer.periodic(const Duration(milliseconds: 250), _tic);
    _s = (ms / 1000).ceil();
    return widget.builder(_s);
  }
}

/// Une ligne du bilan (« .bilan li » du site) : filet en dessous, ta ligne en laiton.
class _LigneBilan extends StatelessWidget {
  final String texte;
  final Widget pastille;
  final bool moi;
  const _LigneBilan(this.texte, this.pastille, {this.moi = false});
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(vertical: 5),
        decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: K.line))),
        child: Row(children: [
          Expanded(child: Text(texte, maxLines: 1, overflow: TextOverflow.ellipsis, style: K.texte(15, couleur: moi ? K.brass : K.ink, poids: moi ? FontWeight.w600 : FontWeight.w400))),
          const SizedBox(width: 10),
          pastille,
        ]),
      );
}

const _margeRangee = EdgeInsets.symmetric(horizontal: 4, vertical: 9);

/// Le bloc XP et missions du récap (« .recap-progres »).
class _BoiteProgres extends StatelessWidget {
  final List<Widget> enfants;
  const _BoiteProgres(this.enfants);
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(color: const Color(0x33000000), borderRadius: BorderRadius.circular(12), border: Border.all(color: K.line)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: enfants),
      );
}

class _DeuxColonnes extends StatelessWidget {
  final List<Widget> lignes;
  final bool deux;
  const _DeuxColonnes(this.lignes, {required this.deux});
  @override
  Widget build(BuildContext context) {
    if (!deux) return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: lignes);
    final n = (lignes.length / 2).ceil();
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: lignes.sublist(0, n))),
      const SizedBox(width: 6),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: lignes.sublist(n))),
    ]);
  }
}

// ---------------------------------------------------------------- fin de partie : le récap
String _cleRecap(Vue v) => '${v['code']}|${v['vainqueur']}|${(v['elimines'] as List).join(',')}';

void _resultatCahier(Vue v) => afficherFinPartie(v, apresCahier: true);

void afficherFinPartie(Vue v0, {bool apresCahier = false}) {
  // Mode Cahier : la dernière donne se compte d'abord, puis vient le résultat.
  if (cahierDe(v0) != null && !apresCahier) {
    if (!donnesMontrees.contains(cleDonne(v0))) { afficherFinDonne(v0, finDePartie: true, resultat: _resultatCahier); return; }
    if (app.fenetreType == 'findonne' || app.fenetreType == 'cahier') return;
  }
  final cle = _cleRecap(v0);
  if (app.fenetreType == 'recap' && _recapCle == cle) { app.maj(); return; }
  final dejaVu = app.recapsAnimes.contains(cle);
  app.recapsAnimes.add(cle);
  _recapCle = cle;
  final anim = !dejaVu && !app.sansAnim;
  final r = app.suivi != null && app.suivi!['fini'] == true ? app.suivi!['recap'] as Recap? : null;
  if (r != null && r.niveauApres.niveau > r.niveauAvant.niveau && !dejaVu) {
    Timer(Duration(milliseconds: anim ? 950 : 0), () { app.tampon('NIVEAU ${r.niveauApres.niveau}'); app.vibrer(60); });
  }
  final revOui = v0['revanche'] is Map && ((v0['revanche']['oui'] as List?) ?? []).contains(v0['moi']);
  app.ouvrirFenetre((context) => _Recap(app.vue ?? v0, r, anim), 'recap');
  if (v0['publique'] == true && !revOui) app.lancerSuiteAuto(v0);
}
String? _recapCle;

class _Recap extends StatelessWidget {
  final Vue v;
  final Recap? r;
  final bool anim;
  const _Recap(this.v, this.r, this.anim);

  @override
  Widget build(BuildContext context) {
    if (v['etat'] != 'finPartie') return const SizedBox();
    final r = this.r;
    final e = r?.bilan;
    final gagne = v['vainqueur'] == v['moi'];
    final classement = [v['vainqueur'], ...(v['elimines'] as List).reversed];
    final place = classement.indexOf(v['moi']) + 1;
    final paysage = MediaQuery.of(context).orientation == Orientation.landscape;

    final gauche = <Widget>[
      // En-tête du récap (« .recap-tete » du site) : la place en grand (ou la couronne), le titre en laiton.
      Row(children: [
        if (gagne) const Ico('couronne', taille: 40)
        else if (place > 0) ConstrainedBox(constraints: const BoxConstraints(minWidth: 56), child: Text((place == 1 ? '1er' : '${place}e').toUpperCase(), textAlign: TextAlign.center, style: K.titre(40, couleur: K.ink).copyWith(height: 1))),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text((gagne ? 'Tu as gagné !' : '${app.nomDe(v, v['vainqueur'])} gagne !').toUpperCase(), style: K.titre(28).copyWith(letterSpacing: 2, height: 1)),
            const SizedBox(height: 2),
            if (place > 0) Muet('$place${place == 1 ? 'er' : 'e'} sur ${classement.length}${e != null ? ' · ${e.manches} manche${e.manches > 1 ? 's' : ''} survécue${e.manches > 1 ? 's' : ''}' : ''}'),
          ]),
        ),
      ]),
      if (place > 0) ?_ligneBilan(v, gagne ? 'gagne' : 'perdu'),
      if (r != null) ..._progres(r, e),
      ..._extras(),
    ];

    final rv = v['revanche'] as Map?;
    final oui = ((rv?['oui'] as List?) ?? []);
    final non = ((rv?['non'] as List?) ?? []);
    final moiOui = oui.contains(v['moi']);
    if (moiOui && app.suiteAuto != null) app.arreterSuiteAuto();
    final droite = <Widget>[
      Stack(children: [
        Btn.principal(moiOui ? 'Revanche acceptée, on attend les autres…' : oui.isNotEmpty ? 'Revanche ! (${oui.length} prêt${oui.length > 1 ? 's' : ''})' : 'Revanche',
            icone: 'revanche', large: true, taille: 17, marge: const EdgeInsets.all(14), onTap: moiOui || app.actionEnCours ? null : () { app.arreterSuiteAuto(); app.envoyerUneFois({'type': 'revanche'}); }),
        if (rv != null && rv['resteMs'] is num && rv['totalMs'] is num)
          Positioned(left: 0, right: 0, bottom: 0, child: _Jauge(key: ValueKey('${rv['resteMs']}'), reste: (rv['resteMs'] as num).toInt(), total: (rv['totalMs'] as num).toInt())),
      ]),
      if (rv != null)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Wrap(spacing: 4, runSpacing: 4, children: [
            for (final j in (v['joueurs'] as List).cast<Map>())
              if (j['robot'] != true && j['id'] != v['moi'])
                Pastille((j['nom'] ?? '?').toString(), type: oui.contains(j['id']) ? TypePastille.ok : non.contains(j['id']) || j['connecte'] != true ? TypePastille.ko : TypePastille.neutre),
          ]),
        ),
      if (v['revancheRatee'] == true) const Padding(padding: EdgeInsets.only(top: 6), child: Muet("Pas assez de joueurs pour la revanche. Tu peux relancer l'appel.")),
      if (v['publique'] == true) ...[
        const Ecart(8),
        if (app.suiteAuto != null)
          Row(children: [
            Expanded(child: _Decompte((s) => Text.rich(TextSpan(style: K.texte(15), children: [const TextSpan(text: 'Prochaine partie dans '), TextSpan(text: '$s', style: const TextStyle(color: K.brass, fontWeight: FontWeight.w700)), const TextSpan(text: ' s')])), fin: app.suiteAuto!.fin)),
            Btn('Arrêter là', onTap: () { app.arreterSuiteAuto(); app.maj(); }),
          ])
        else
          Btn('Nouvelle partie (salle de ${v['taille']})', large: true, onTap: () => app.partieSuivante((v['taille'] as num).toInt(), v['jeu'] as String?)),
      ],
      const Ecart(8),
      Row(children: [
        // Boutons de la rangée du site : 13 px, plus serrés. Mode Cahier : « Partager » envoie le classement final (image et texte), gagné ou non.
        if (cahierDe(v) != null || gagne || r?.titre != null) ...[Expanded(child: Btn('Partager', icone: 'partager', taille: 13, marge: _margeRangee, onTap: () => cahierDe(v) != null ? partagerCahier(v) : partagerVictoire(v, r))), const SizedBox(width: 6)],
        if (v['hote'] == v['moi'] && v['publique'] != true) ...[Expanded(child: Btn('Changer', taille: 13, marge: _margeRangee, onTap: () { app.arreterSuiteAuto(); app.envoyer({'type': 'rejouer'}); })), const SizedBox(width: 6)],
        if (cahierDe(v) != null) ...[Expanded(child: Btn('Classement', taille: 13, marge: _margeRangee, onTap: () => ouvrirClassementCahier(v, retour: _resultatCahier))), const SizedBox(width: 6)],
        Expanded(child: Btn('Quitter', taille: 13, marge: _margeRangee, onTap: () { app.arreterSuiteAuto(); app.quitter(); })),
      ]),
      // « Ajoute tes adversaires en amis » (liste du serveur), entre les boutons et le classement : visible sans défiler.
      if (app.derniersAdversaires != null && DateTime.now().difference(app.derniersAdversaires!.recu).inSeconds <= 120) ...[
        const Ecart(8),
        _AjoutAmis(app.derniersAdversaires!.liste, paysage: paysage),
      ],
      const Ecart(10),
      _DeuxColonnes([
        for (var i = 0; i < classement.length; i++)
          _LigneBilan('${i + 1}. ${app.nomDe(v, classement[i])}', Pastille(cahierDe(v) != null ? '${(cahierDe(v)!['scores'] as Map)[classement[i]]} pts' : i == 0 ? 'vainqueur' : '${classement.length >= 5 ? '' : 'éliminé '}manche ${(v['elimines'] as List).length - i + 1}', type: i == 0 ? TypePastille.ok : TypePastille.neutre), moi: classement[i] == v['moi']),
      ], deux: classement.length >= 5),
    ];

    return Fenetre(largeur: paysage ? 860 : 460, enfants: [
      if (paysage)
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: gauche)),
          const SizedBox(width: 18),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: droite)),
        ])
      else ...[...gauche, const Ecart(12), ...droite],
    ]);
  }

  List<Widget> _progres(Recap r, Bilan? e) {
    final fA = r.niveauAvant.fraction, fB = r.niveauApres.fraction;
    final monte = r.niveauApres.niveau > r.niveauAvant.niveau;
    final lignes = [...r.missions, if (r.defi != null) r.defi!];
    return [
      const Ecart(8),
      _BoiteProgres([
      Row(children: [
        _RondNiveau(r.niveauAvant.niveau, r.niveauApres.niveau, anim),
        const SizedBox(width: 10),
        Expanded(child: _BarreAnimee(monte ? 0 : fA, fB, anim, debut: monte ? 950 : 300)),
        const SizedBox(width: 10),
        _Compteur(r.xpPartie + r.xpMissions, anim),
      ]),
      for (var i = 0; i < lignes.length; i++) ...[
        const Ecart(8),
        Row(children: [
          Expanded(child: Text('${lignes[i].defi ? 'Défi : ' : ''}${lignes[i].texte}', style: K.texte(13, poids: FontWeight.w600, couleur: lignes[i].finie ? K.good : K.ink))),
          if (lignes[i].finie)
            lignes[i].aEncaisser ? Text('À encaisser', style: K.texte(13, couleur: K.brass, poids: FontWeight.w700)) : recompense(lignes[i].pieces, taille: 13)
          else
            Text('${lignes[i].apres}/${lignes[i].cible}', style: K.texte(13, couleur: K.muted)),
        ]),
        const SizedBox(height: 3),
        _BarreAnimee(lignes[i].avant / lignes[i].cible, lignes[i].apres / lignes[i].cible, anim, debut: 700 + 250 * i, hauteur: 4, couleur: lignes[i].finie ? K.good : K.brass),
      ],
      if (r.faceAFace != null) ...[
        const Ecart(10),
        _FaceAFace(r.faceAFace!.gagnes, r.faceAFace!.perdus, r.faceAFace!.nom),
        if (r.faceAFace!.taquinerie != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(r.faceAFace!.taquinerie!, textAlign: TextAlign.center, style: K.texte(13, couleur: K.muted).copyWith(fontStyle: FontStyle.italic))),
      ],
      for (final id in r.objets)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Row(children: [
            Expanded(child: Text('Nouveau : ${R.objets[id]?['type'] == 'avatar' ? 'avatar' : 'dos de cartes'} ${R.objets[id]?['nom'] ?? id}', style: K.texte(13, couleur: K.good, poids: FontWeight.w600))),
            Text('équipé', style: K.texte(12, couleur: K.muted)),
          ]),
        ),
      if (r.titre != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text('« ${r.titre} »', textAlign: TextAlign.center, style: K.texte(15, couleur: K.brass, poids: FontWeight.w700).copyWith(fontStyle: FontStyle.italic))),
      if (e != null && e.avecRobots && !e.guidee) const Padding(padding: EdgeInsets.only(top: 6), child: Muet("Partie d'entraînement (avec des robots) : XP divisée par deux.", taille: 12)),
      ]),
    ];
  }

  List<Widget> _extras() {
    final out = <Widget>[];
    final now = DateTime.now();
    final L = app.derniereLigue;
    if (L != null && now.difference(L.recu).inSeconds <= 60) {
      final d = L.detail;
      final delta = (d['delta'] as num?)?.toInt() ?? 0;
      final div = d['division']?.toString() ?? '';
      final nomDiv = App.nomsDivisions[div] ?? div;
      final pro = d['prochaine'] as Map?;
      out.add(Container(
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(color: const Color(0x26000000), borderRadius: BorderRadius.circular(10), border: Border.all(color: K.divisions[div] ?? K.brass)),
        child: Row(children: [
          Text('${delta > 0 ? '+' : ''}$delta', style: K.titre(34, couleur: delta < 0 ? K.bad : delta == 0 ? K.muted : K.good)),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Ligue · $nomDiv · ${d['points']} pts', style: K.texte(14, poids: FontWeight.w700)),
              if (d['promu'] == true) Text('Montée en $nomDiv !', style: K.texte(13, couleur: K.good, poids: FontWeight.w700))
              else if (d['relegue'] == true) Muet('Retour en $nomDiv.', taille: 12)
              else if (pro != null) Muet('Encore ${pro['manque']} pts pour ${App.nomsDivisions[pro['division']] ?? pro['division']}', taille: 12),
              if ((d['protection'] as num? ?? 0) > 0 && d['promu'] == true) Muet('${d['protection']} parties protégées : pas de descente', taille: 12),
            ]),
          ),
        ]),
      ));
    }
    final P = app.dernierParcours;
    if (P != null && !app.fleuveLance && now.difference(P.recu).inSeconds <= 60) { // parcours de saison remplacé par le Fleuve
      final d = P.detail;
      final palier = (d['palier'] as num?)?.toInt() ?? 0, paliers = (d['paliers'] as num?)?.toInt() ?? 1;
      final xpPalier = (d['xpPalier'] as num?)?.toDouble() ?? 1, total = (d['total'] as num?)?.toDouble() ?? 0, xp = (d['xp'] as num?)?.toDouble() ?? 0;
      final dans = palier >= paliers ? 1.0 : (total % xpPalier) / xpPalier;
      out.add(Padding(
        padding: const EdgeInsets.only(top: 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Text('+${d['xp']} XP', style: K.texte(13, couleur: K.brass, poids: FontWeight.w700)),
            const SizedBox(width: 8),
            Expanded(child: Text(d['nouveaux'] != null && d['nouveaux'] != 0 && d['nouveaux'] != false ? 'Parcours de saison : palier $palier atteint !' : 'Parcours de saison · palier $palier/$paliers', style: K.texte(13))),
          ]),
          const SizedBox(height: 3),
          _BarreAnimee(math.max(0, dans - xp / xpPalier), dans, anim, hauteur: 4),
        ]),
      ));
    }
    final D = app.dernierDuel;
    if (D != null && now.difference(D.recu).inSeconds <= 60 && r?.faceAFace?.id != D.x['id']) {
      out.add(const Ecart(10));
      out.add(_FaceAFace((D.x['moi'] as num).toInt(), (D.x['lui'] as num).toInt(), D.x['pseudo'].toString()));
      if (D.taquinerie != null) out.add(Padding(padding: const EdgeInsets.only(top: 4), child: Text(D.taquinerie!, textAlign: TextAlign.center, style: K.texte(13, couleur: K.muted).copyWith(fontStyle: FontStyle.italic))));
    }
    return out;
  }
}

// Fin de partie : ajouter ses adversaires humains en amis d'un toucher (personne n'a le réflexe d'aller dans Amis > Récents).
// 3 en portrait, 4 en paysage sur deux colonnes ; au-delà, « Voir les N autres » ouvre l'onglet Récents. Comme le site.
class _AjoutAmis extends StatefulWidget {
  final List<Map> liste;
  final bool paysage;
  const _AjoutAmis(this.liste, {required this.paysage});
  @override
  State<_AjoutAmis> createState() => _AjoutAmisState();
}

class _AjoutAmisState extends State<_AjoutAmis> {
  final _enCours = <Object?>{};

  // Le décompte de la salle publique s'arrête dès qu'on ajoute quelqu'un : on a le temps de finir.
  void _pause() { if (app.suiteAuto != null) { app.arreterSuiteAuto(); app.maj(); } }

  Future<void> _ajouter(Map j) async {
    _pause();
    final cfg = app.config;
    if (!app.avecGoogle && cfg?['google'] != null) {
      fenetreGoogle('Amis', 'Connecte-toi pour ajouter tes adversaires en amis et les inviter à ta table. Ta progression et tes pièces sont gardées.');
      return;
    }
    setState(() => _enCours.add(j['id']));
    try {
      final r = await Api.post('/amis', {'cible': j['id']});
      toastAjoutAmi(r, j['pseudo'] as String?);
      if (r is Map && r['etat'] == 'ami') {
        j['ami'] = true;
        if (j['recue'] == true) app.demandesAmi = math.max(0, app.demandesAmi - 1);
      } else {
        j['envoyee'] = true;
      }
      app.maj();
    } catch (e) {
      app.toast(messageErreur(e), Niv.echec);
    }
    if (mounted) setState(() => _enCours.remove(j['id']));
  }

  Widget _ligne(Map j) {
    final p = widget.paysage;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(children: [
        SizedBox(width: p ? 26 : 30, height: p ? 26 : 30, child: FittedBox(child: avatarAmi({...j, 'xp': 0}))),
        SizedBox(width: p ? 6 : 8),
        Expanded(
          child: Text.rich(TextSpan(children: [
            TextSpan(text: '${j['pseudo']} ', style: K.texte(p ? 13 : 14, poids: FontWeight.w600)),
            if (!p) TextSpan(text: '#${j['numero']}', style: K.texte(12, couleur: K.muted)),
          ]), maxLines: 1, overflow: TextOverflow.ellipsis),
        ),
        if (j['ami'] == true) Text('✓ Ami', style: K.texte(12, couleur: K.good, poids: FontWeight.w700))
        else if (j['envoyee'] == true) Muet(p ? 'Envoyée' : 'Demande envoyée', taille: 12)
        else Btn.principal(j['recue'] == true ? 'Accepter' : 'Ajouter', taille: p ? 12 : 13,
            marge: p ? const EdgeInsets.symmetric(horizontal: 9, vertical: 4) : const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            onTap: _enCours.contains(j['id']) ? null : () => _ajouter(j)),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final liste = widget.liste, p = widget.paysage;
    final max = p ? 4 : 3;
    final vus = liste.take(max).toList();
    final reste = liste.length - vus.length;
    final lignes = <Widget>[];
    if (p) {
      for (var i = 0; i < vus.length; i += 2) {
        lignes.add(Row(children: [
          Expanded(child: _ligne(vus[i])),
          const SizedBox(width: 10),
          Expanded(child: i + 1 < vus.length ? _ligne(vus[i + 1]) : const SizedBox()),
        ]));
      }
    } else {
      lignes.addAll(vus.map(_ligne));
    }
    return Container(
      padding: p ? const EdgeInsets.symmetric(horizontal: 8, vertical: 6) : const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(color: K.brass.withValues(alpha: .07), borderRadius: BorderRadius.circular(12), border: Border.all(color: K.brass.withValues(alpha: .45))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          const Ico('amis', taille: 22, couleur: K.brass),
          const SizedBox(width: 8),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(liste.length > 1 ? 'Ajoute tes adversaires en amis' : 'Ajoute ${liste.first['pseudo']} en ami', style: K.texte(p ? 13 : 14, poids: FontWeight.w700)),
              if (!p) const Muet('Pour les retrouver et les inviter à ta table.', taille: 12),
            ]),
          ),
        ]),
        SizedBox(height: p ? 4 : 6),
        ...lignes,
        if (reste > 0)
          Center(
            child: TextButton(
              style: TextButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2), minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
              onPressed: () {
                _pause();
                ouvrirAmis(onglet: 'recents', retour: () { final v = app.vue; if (v != null && v['etat'] == 'finPartie') { _recapCle = null; afficherFinPartie(v, apresCahier: true); } else { app.fermerFenetre(); } });
              },
              child: Text(reste > 1 ? 'Voir les $reste autres' : "Voir l'autre joueur", style: K.texte(13, couleur: K.brass, poids: FontWeight.w600).copyWith(decoration: TextDecoration.underline, decorationColor: K.brass)),
            ),
          ),
      ]),
    );
  }
}

class _FaceAFace extends StatelessWidget {
  final int g, p;
  final String nom;
  const _FaceAFace(this.g, this.p, this.nom);
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(color: const Color(0x26000000), borderRadius: BorderRadius.circular(10)),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Text('Toi', style: K.texte(14)),
          const SizedBox(width: 10),
          Text('$g – $p', style: K.titre(28, couleur: Colors.white)),
          const SizedBox(width: 10),
          Flexible(child: Text(nom, overflow: TextOverflow.ellipsis, style: K.texte(14))),
        ]),
      );
}

class _Jauge extends StatelessWidget {
  final int reste, total;
  const _Jauge({super.key, required this.reste, required this.total});
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: reste / math.max(1, total), end: 0),
        duration: Duration(milliseconds: math.max(1, reste)),
        builder: (_, f, __) => Align(alignment: Alignment.centerLeft, child: FractionallySizedBox(widthFactor: f, child: Container(height: 3, color: K.encre.withValues(alpha: .5)))),
      );
}

class _BarreAnimee extends StatefulWidget {
  final double de, a;
  final bool anim;
  final int debut;
  final double hauteur;
  final Color couleur;
  const _BarreAnimee(this.de, this.a, this.anim, {this.debut = 300, this.hauteur = 8, this.couleur = K.brass});
  @override
  State<_BarreAnimee> createState() => _BarreAnimeeState();
}

class _BarreAnimeeState extends State<_BarreAnimee> {
  bool _parti = false;
  @override
  void initState() {
    super.initState();
    if (widget.anim) { Future.delayed(Duration(milliseconds: widget.debut), () { if (mounted) setState(() => _parti = true); }); }
    else { _parti = true; }
  }
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: widget.de, end: _parti ? widget.a : widget.de),
        duration: Duration(milliseconds: widget.anim ? 650 : 0),
        curve: const Cubic(.3, .8, .4, 1),
        builder: (_, f, __) => Barre(f, hauteur: widget.hauteur, couleur: widget.couleur),
      );
}

class _RondNiveau extends StatefulWidget {
  final int avant, apres;
  final bool anim;
  const _RondNiveau(this.avant, this.apres, this.anim);
  @override
  State<_RondNiveau> createState() => _RondNiveauState();
}

class _RondNiveauState extends State<_RondNiveau> {
  late int n = widget.anim ? widget.avant : widget.apres;
  @override
  void initState() {
    super.initState();
    if (widget.anim && widget.apres != widget.avant) Future.delayed(const Duration(milliseconds: 950), () { if (mounted) setState(() => n = widget.apres); });
  }
  @override
  Widget build(BuildContext context) => AnimatedScale(
        scale: 1,
        duration: const Duration(milliseconds: 300),
        child: Container(
          // « .recap-niveau » du site : rond cerclé de laiton, chiffre laiton.
          width: 38, height: 38, alignment: Alignment.center,
          decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: K.brass, width: 2)),
          child: Text('$n', style: K.titre(22).copyWith(height: 1, letterSpacing: 0)),
        ),
      );
}

class _Compteur extends StatelessWidget {
  final int fin;
  final bool anim;
  const _Compteur(this.fin, this.anim);
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: anim ? 0 : fin.toDouble(), end: fin.toDouble()),
        duration: Duration(milliseconds: anim ? 1000 : 0),
        curve: Curves.easeOutCubic,
        builder: (_, x, __) => Text('+${x.round()} XP', style: K.titre(24).copyWith(height: 1, letterSpacing: 0)),
      );
}

Future<void> partagerVictoire(Vue v, Recap? r) async {
  final jeu = v['jeu'] as String?;
  final J = jeuPartage(jeu), lien = lienDuJeu(jeu);
  // Les adversaires battus : tous les autres joueurs de la partie (robots compris), par leur pseudo.
  final noms = [for (final j in ((v['joueurs'] as List?) ?? const []).cast<Map>()) if (j['id'] != v['moi'] && (j['nom'] ?? '').toString().isNotEmpty) j['nom'].toString()];
  final texte = v['vainqueur'] == v['moi']
      ? '${noms.isNotEmpty ? "🏆 J'ai battu ${listeNoms(noms)} ${J.au} sur Masano !" : '🏆 Je viens de gagner une partie ${J.de} sur Masano !'} Qui ose me défier ?\n$lien'
      : r?.titre != null ? '🎖️ Nouveau titre ${J.au} sur Masano : « ${r!.titre} ». Viens jouer avec moi !\n$lien' : '${texteInviterJeu(jeu)}\n$lien';
  try {
    await SharePlus.instance.share(ShareParams(text: texte));
  } catch (_) {
    await ouvrirWhatsApp(texte);
  }
}
