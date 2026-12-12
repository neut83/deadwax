// Deadwax · instellingen voor de verbinding met Supabase.
// De publishable key mag openbaar in de app staan: RLS in de database
// zorgt dat alleen de ingelogde gebruiker zijn eigen gegevens ziet.
export const SUPABASE_URL = 'https://nxmiqdjjdwzscxlsthgv.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_8LO7qMbCtluSqT8lEdw41A_2kdzETa4';

export const VERSION = '0.2';
export const BUILD = '12';
export const BUILD_DATE = '13 december 2026';

export const CHANGELOG = [
  { title: 'Versie 0.2 · build 12', items: ['Overal het tandwiel in de kop; Lijst afsluiten staat in Instellingen onder Nieuw', 'Filters: subgenre, artiest, land en label zoek je op; geen willekeurige suggesties meer', 'Op de Mac: kruisje rechts bij panelen, pijltje bij Albumdetail, terugpijl bij schermen binnen een paneel', 'Op de Mac openen Weergave en het albummenu als klein paneel onder hun knop', 'Weghalen heet nu Verwijderen', 'Albumdetail: alleen het eerste hoofdgenre is gevuld', 'Rustiger maten en kortere teksten bij Collectie nakijken'] },
  { title: 'Versie 0.2 · build 11', items: ['Bijwerken via MusicBrainz heet nu Collectie nakijken; daarna loop je alles na in één ronde: album kiezen, verschillen, aanvullen', 'Verschillen: per verschil kiezen tussen jouw versie en MusicBrainz', 'Algemene genres als "rock" worden alleen gebruikt als de specifieke genres geen hoofdgenre opleveren; een los hoofdgenre naast je subgenres komt als voorstel bij de verschillen', 'Bewerken: los toegevoegde hoofdgenres weghalen met een kruisje, en Hoofdgenres aanpassen met een slotje bij wat uit een subgenre komt', 'De hoofdknop blijft onderaan staan op lange schermen', 'Koppelen aan Qobuz heet nu Linken met Qobuz'] },
  { title: 'Versie 0.2 · build 10', items: ['Jaar en hoofdgenre zijn verplicht: opslaan kan pas als ze zijn ingevuld', 'Aanvullen: albums zonder jaar of hoofdgenre één voor één invullen', 'Bijwerken via MusicBrainz vult ook bij gekoppelde albums een ontbrekend jaar of hoofdgenre aan', 'Bij het openen van een album schuift de plaat even uit de hoes', 'Op de computer opent Afspelen het album in de Qobuz-app'] },
  { title: 'Versie 0.2 · build 9', items: ['Hoezen worden op je toestel bewaard: daarna direct in beeld, ook offline', 'Hoezen in eigen opslag: kopieer je hoezen naar je eigen Supabase; nieuwe gaan vanzelf', 'Afspelen zonder Qobuz-link: zoeken en link plakken in Deadwax, daarna speelt het album in de Qobuz-app', 'Koppelen aan Qobuz: na plakken staat het volgende album klaar', 'Supabase blijft actief dankzij een dagelijkse ping'] },
  { title: 'Versie 0.2 · build 8', items: ['Bijwerken via MusicBrainz: niet-gekoppelde albums opzoeken en de hele collectie vergelijken in één ronde', 'Verschillen: per album kiezen wat je overneemt; uitgevinkte verschillen komen niet terug', 'Ontbrekende links naar Qobuz, Spotify, Tidal en Apple Music worden automatisch toegevoegd', 'Koppelen aan Qobuz: zoeken en link plakken', 'Opnieuw zoeken in MusicBrainz vanuit Bewerken', 'Nalopen met zoekknop, vaste teller en Naam overnemen', 'Alles open of dicht in Mijn collectie', 'Koppelen aan Qobuz vanuit Instellingen'] },
  { title: 'Versie 0.2 · build 6', items: ['Aanvullen via MusicBrainz: hoes, jaar, label, land en genres', 'Nalopen: zelf het juiste album kiezen bij twijfel'] },
  { title: 'Versie 0.2 · build 5', items: [
    'Vegen om weg te halen in Nieuw, met Ongedaan maken',
    'Lijst afsluiten: zelf kiezen welke favorieten naar je collectie gaan',
    'Nieuw filterblad: jaar van/tot, artiest, label, alleen favorieten, verzamelalbums',
    'Kort bevestigscherm bij toevoegen; label, land en genres komen op de achtergrond binnen',
    'Subgenres: één schrijfwijze, “bedoel je…?” en samenvoegen',
    'Genres in het Engels',
    'Gegevens worden ververst als je terugkomt in de app; werkt ook offline',
    'Terugknop sluit schermen; zoeken op de Mac met uitklaplijst',
    'Import met voortgang per jaar',
    'Kies zelf het primaire hoofdgenre van een album bij Bewerken',
  ] },
  { title: 'Versie 0.1', items: ['Eerste versie: Nieuw, Mijn collectie, Favorieten, toevoegen via MusicBrainz, delen en plakken'] },
];
