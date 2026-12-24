// Danses du pack Ambiance (commun/stickers.dart) : chaque danse a ses images, et l'appli les fait défiler.
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:masano/commun/stickers.dart';

void main() {
  test('chaque sticker connu a son nom, sa durée, son pack ; chaque danse a toutes ses images', () {
    for (final id in Stickers.noms.keys) {
      expect(Stickers.durees.containsKey(id), isTrue, reason: id);
      expect(Stickers.packDe.containsKey(id), isTrue, reason: id);
      expect(File('assets/stickers/$id.svg').existsSync(), isTrue, reason: id);
    }
    expect(Stickers.images.keys, ['ndombolo', 'rumba', 'essuie']);
    for (final MapEntry(key: id, value: (n, _)) in Stickers.images.entries) {
      expect(Stickers.packDe[id], 'ambiance');
      for (var i = 0; i < n; i++) { expect(File('assets/stickers/$id-$i.svg').existsSync(), isTrue, reason: '$id-$i'); }
      expect(File('assets/stickers/$id-$n.svg').existsSync(), isFalse, reason: 'pas d\'image en trop pour $id');
    }
  });

  testWidgets('une danse fait défiler ses images (une seule visible à la fois)', (t) async {
    await t.pumpWidget(const MaterialApp(home: Center(child: StickerAnime(id: 'ndombolo', qui: 'Rossy', duree: 3200, taille: 96))));
    String visible() {
      final ops = t.widgetList<Opacity>(find.ancestor(of: find.byType(SvgPicture), matching: find.byType(Opacity))).where((o) => o.opacity == 1 && o.child is SvgPicture);
      expect(ops.length, 1);
      return ((ops.single.child as SvgPicture).bytesLoader as SvgAssetLoader).assetName;
    }
    await t.pump(const Duration(milliseconds: 500));
    final a = visible();
    await t.pump(const Duration(milliseconds: 300));
    expect(visible(), isNot(a));
    expect(a, startsWith('assets/stickers/ndombolo-'));
    await t.pumpAndSettle();
  });
}
