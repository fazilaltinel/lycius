import { NationId } from './nations';

/**
 * City names per nation; the first is the capital. A city keeps its name for
 * life, even when captured.
 */
export const CITY_NAMES: Record<NationId, string[]> = {
  tauria: [
    'Termessa', 'Sagalassa', 'Isaura', 'Kremna',
    'Selga', 'Adada', 'Ariassa', 'Amblada',
    'Anabura', 'Olbasa', 'Tymbria', 'Pednela',
    'Pityassa', 'Tarbassa', 'Karalum', 'Tauron',
    'Orovia', 'Kalynda', 'Sinda', 'Milya',
    'Koryna', 'Vardessa', 'Petraia', 'Taurassa',
  ],
  ankyria: [
    'Ankyra', 'Tavium', 'Aspona', 'Gorbeus',
    'Kinna', 'Gangra', 'Germa', 'Klaneos',
    'Amaseia', 'Kerasos', 'Zela', 'Savatra',
    'Vasada', 'Petnissa', 'Troknada', 'Parlais',
    'Magnora', 'Halys', 'Sangara', 'Ankaron',
    'Tectora', 'Galation', 'Kyrona', 'Asparia',
  ],
  kutaria: [
    'Kutbalik', 'Orduhan', 'Otuken', 'Balasagun',
    'Suyab', 'Talas', 'Otrar', 'Barsgan',
    'Sayram', 'Taraz', 'Almalik', 'Turfan',
    'Yarkent', 'Beshbalik', 'Akbalik', 'Karabaliq',
    'Altunkent', 'Demirkent', 'Alpkent', 'Gokorda',
    'Koktur', 'Tungahan', 'Baybalik', 'Kutlug',
  ],
  lydora: [
    'Sardia', 'Thyatira', 'Maionia', 'Blaunda',
    'Daldis', 'Hypaipa', 'Saitta', 'Silanda',
    'Tabala', 'Satala', 'Bagia', 'Apollonia',
    'Magnesia', 'Nakrasa', 'Tralles', 'Nysa',
    'Mostena', 'Attalia', 'Tmolora', 'Paktola',
    'Aurelia', 'Kroesia', 'Mermada', 'Lydessa',
  ],
  hattora: [
    'Hattusa', 'Sapinuwa', 'Kussara', 'Nerik',
    'Samuha', 'Sarissa', 'Tapikka', 'Ankuwa',
    'Zalpa', 'Zippalanda', 'Tuwana', 'Hupisna',
    'Kummanni', 'Arinna', 'Katapa', 'Hurma',
    'Nenassa', 'Durmitta', 'Hakpissa', 'Tarhunta',
    'Purusanda', 'Lawazanta', 'Kanesha', 'Tegarama',
  ],
  gordia: [
    'Gordion', 'Midaion', 'Pessinus', 'Dorylaion',
    'Aizanoi', 'Amorion', 'Synnada', 'Prymnessa',
    'Nacolea', 'Docimion', 'Eumeneia', 'Polyboton',
    'Otrous', 'Bruzos', 'Lysias', 'Ipsara',
    'Meron', 'Eucarpia', 'Sibida', 'Orcista',
    'Akmonia', 'Migdonia', 'Kybelia', 'Gordessa',
  ],
};

const ROMAN = ['', '', ' II', ' III', ' IV', ' V', ' VI', ' VII', ' VIII', ' IX', ' X'];

/**
 * The name for a new city of `nation`. The first city a player founds takes
 * the capital's name; later ones a random name from the rest of the list,
 * picked with `roll` (a number from the sim's seed, so every client agrees)
 * among those not standing. Once a list runs out, names come round again as
 * "Termessa II" and so on.
 */
export function nextCityName(nation: NationId, standing: Set<string>, capital: boolean, roll: number): string {
  const list = CITY_NAMES[nation] ?? CITY_NAMES.tauria;
  for (let round = 1; ; round++) {
    const suffix = ROMAN[round] ?? ` ${round}`;
    if (capital && !standing.has(list[0] + suffix)) return list[0] + suffix;
    const free = list.slice(1).map((n) => n + suffix).filter((n) => !standing.has(n));
    if (free.length) return free[roll % free.length];
    if (!standing.has(list[0] + suffix)) return list[0] + suffix;
  }
}
