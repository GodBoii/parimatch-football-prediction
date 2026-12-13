import type { Fixture, Team } from "./api";

// Public fixture fields and model picks from the Dec 2026 Matchday 7 benchmark.
// Keep the comparison self-contained without shipping local sessions or credentials.
type Club = [string, string, string];
type Outcome = "home" | "draw" | "away";
type Entry = [string, string, string, Club, Club, Record<Outcome, number>, [Outcome, Outcome, Outcome, Outcome], string];
const entries: Entry[] = [
  ["401915363","2027-01-19T17:45:00Z","RAMS Park",["432","Galatasaray","GAL"],["142","Feyenoord Rotterdam","FEY"],{"draw":0.12294267019360597,"away":0.15519045468062195,"home":0.7218668751257722},["home","home","home","home"],"2026-12-11T23:19:21.424691+00:00"],
  ["401915364","2027-01-19T17:45:00Z","Aspmyra Stadion",["2980","Bodo/Glimt","BODO"],["1068","Atlético Madrid","ATM"],{"draw":0.21296211814470048,"away":0.32675575963740405,"home":0.46028212221789555},["home","home","home","home"],"2026-12-11T23:19:26.732996+00:00"],
  ["401915278","2027-01-19T20:00:00Z","Estádio do Dragão",["437","FC Porto","FCP"],["494","Slavia Prague","SLP"],{"away":0.04521242756618283,"draw":0.08927311371613456,"home":0.8655144587176826},["home","home","home","home"],"2026-12-11T23:19:32.032119+00:00"],
  ["401915279","2027-01-19T20:00:00Z","Villa Park",["362","Aston Villa","AVL"],["124","Borussia Dortmund","DOR"],{"away":0.2979558868100498,"draw":0.19052888252332367,"home":0.5115152306666266},["home","home","home","home"],"2026-12-11T23:19:37.421623+00:00"],
  ["401915280","2027-01-19T20:00:00Z","Santiago Bernabéu",["86","Real Madrid","RMA"],["4411","LASK Linz","LAS"],{"home":0.7189381015923748,"draw":0.1315210474942418,"away":0.1495408509133835},["home","home","home","home"],"2026-12-11T23:19:41.696309+00:00"],
  ["401915359","2027-01-19T20:00:00Z","MHPArena",["134","VfB Stuttgart","VFB"],["570","Club Brugge","BRU"],{"draw":0.18888374796354845,"home":0.5520484636319397,"away":0.25906778840451183},["home","home","home","home"],"2026-12-11T23:19:47.050261+00:00"],
  ["401915360","2027-01-19T20:00:00Z","San Siro",["110","Internazionale","INT"],["364","Liverpool","LIV"],{"away":0.4970543087571466,"draw":0.13791147133432186,"home":0.3650342199085316},["away","away","away","away"],"2026-12-11T23:19:52.349534+00:00"],
  ["401915361","2027-01-19T20:00:00Z","Decathlon Arena - Stade Pierre-Mauroy",["166","Lille","LILL"],["521","Slovan Bratislava","SLB"],{"away":0.05070284141475721,"draw":0.11841587322988122,"home":0.8308812853553615},["home","home","home","home"],"2026-12-11T23:19:57.768811+00:00"],
  ["401915362","2027-01-19T20:00:00Z","OPAP Arena",["887","AEK Athens","AEK"],["104","AS Roma","ROMA"],{"draw":0.1294578213972016,"away":0.5439690779530836,"home":0.3265731006497148},["away","away","away","away"],"2026-12-11T23:20:02.342101+00:00"],
  ["401915277","2027-01-20T17:45:00Z","Şükrü Saracoğlu Stadium",["436","Fenerbahce","FEN"],["102","Villarreal","VIL"],{"away":0.08029078397239654,"home":0.8057817747430411,"draw":0.1139274412845623},["home","home","home","home"],"2026-12-11T23:20:06.618530+00:00"],
  ["401915358","2027-01-20T17:45:00Z","Baku Olympic Stadium",["21922","Sabah FK","SAB"],["114","Napoli","NAP"],{"draw":0.16655589224057032,"home":0.5259582525857702,"away":0.30748585517365945},["home","home","home","away"],"2026-12-11T23:20:11.436894+00:00"],
  ["401915272","2027-01-20T20:00:00Z","Viking Stadion",["510","Viking FK","VFK"],["148","PSV Eindhoven","PSV"],{"draw":0.0784474878763503,"home":0.8310209953339579,"away":0.09053151678969185},["home","home","home","home"],"2026-12-11T23:20:16.103882+00:00"],
  ["401915273","2027-01-20T20:00:00Z","Giuseppe Sinigaglia",["2572","Como","COMO"],["160","Paris Saint-Germain","PSG"],{"home":0.5068413129921808,"draw":0.15732537015102907,"away":0.33583331685679013},["home","home","home","home"],"2026-12-11T23:20:20.207437+00:00"],
  ["401915274","2027-01-20T20:00:00Z","Stade Bollaert-Delelis",["175","Lens","RCL"],["382","Manchester City","MNC"],{"home":0.5246137546430031,"away":0.3320006655174537,"draw":0.14338557983954314},["home","away","home","away"],"2026-12-11T23:20:24.104676+00:00"],
  ["401915275","2027-01-20T20:00:00Z","Estadio La Cartuja",["244","Real Betis","BET"],["359","Arsenal","ARS"],{"draw":0.1590048291720446,"away":0.2404317615225451,"home":0.6005634093054103},["home","home","home","home"],"2026-12-11T23:20:28.478058+00:00"],
  ["401915276","2027-01-20T20:00:00Z","Red Bull Arena",["11420","RB Leipzig","RBL"],["493","Shakhtar Donetsk","SHK"],{"away":0.19592595443525462,"home":0.6597100491129971,"draw":0.1443639964517483},["home","home","home","home"],"2026-12-11T23:20:33.133595+00:00"],
  ["401915356","2027-01-20T20:00:00Z","Estádio José Alvalade",["2250","Sporting CP","SCP"],["83","Barcelona","BAR"],{"away":0.564684534655995,"draw":0.13819963242068486,"home":0.2971158329233201},["away","away","away","away"],"2026-12-11T23:20:38.274180+00:00"],
  ["401915357","2027-01-20T20:00:00Z","Old Trafford",["360","Manchester United","MAN"],["132","Bayern Munich","MUN"],{"draw":0.10846834653698934,"away":0.5762965904232459,"home":0.3152350630397648},["away","away","away","away"],"2026-12-11T23:20:42.652610+00:00"],
];

function club([id, name, abbreviation]: Club): Team {
  return { id, name, abbreviation, logo: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` };
}

export const snapshot = entries.map(([id, kickoff, venue, home, away, chances, picks, created]) => ({
  fixture: {
    id, kickoff, venue, home: club(home), away: club(away), state: "scheduled",
    competition: "UEFA Champions League", competition_key: "uefa.champions",
    source_url: `https://www.espn.com/soccer/match/_/gameId/${id}`,
  } satisfies Fixture,
  chances, picks, created,
}));
export type Snapshot = typeof snapshot[number];
export const models = ["Gemini Decision 1", "Muse Ember", "PPLX Decider", "MiMo Pro"];
