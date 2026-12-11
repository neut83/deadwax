// Deadwax · instellingen voor de verbinding met Supabase.
// De publishable key mag openbaar in de app staan: RLS in de database
// zorgt dat alleen de ingelogde gebruiker zijn eigen gegevens ziet.
export const SUPABASE_URL = 'https://nxmiqdjjdwzscxlsthgv.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_8LO7qMbCtluSqT8lEdw41A_2kdzETa4';

export const VERSION = '0.2';
export const BUILD = '6';
export const BUILD_DATE = '11 december 2026';

export const CHANGELOG = [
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
