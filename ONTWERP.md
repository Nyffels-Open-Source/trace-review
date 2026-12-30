# Trace · ontwerp en validatie

Een reviewer moet per onderdeel drie vragen kunnen beantwoorden. Wat veranderde er? Waar wordt dit gebruikt? Kan ik dit goedkeuren of wil ik nog iets laten aanpassen?

![Impactweergave op 1050 × 740 pixels in een tijdelijke Git-repository](docs/impact-compact.png)

De schermafbeelding komt uit een tijdelijke testrepository. [Bekijk ook de brede weergave met chat](docs/impact.png). De grens voor gratis verzending gaat van 75 naar 50. De drie verbindingen laten zien welke functies de berekening gebruiken. De geselecteerde aanroep in `checkout.ts` staat direct onder het diagram. Voor een ander codepad selecteer je de bijbehorende functie.

## Van onderzoek naar ontwerp

**Begrip tijdens codereview.** Bacchelli en Bird zagen in hun onderzoek bij Microsoft hoe belangrijk het is om de wijziging en de omliggende code te begrijpen. Trace zet daarom de diff en de aanroepende code in één leesrichting. De geselecteerde regel blijft gemarkeerd. [Expectations, Outcomes, and Challenges of Modern Code Review](https://www.microsoft.com/en-us/research/publication/expectations-outcomes-and-challenges-of-modern-code-review/)

**Kleine beslissingen met context.** In een gecontroleerd experiment met 28 deelnemers leidden samenhangende deelwijzigingen tot minder onterechte meldingen en meer zoekgedrag naar context. Het aantal gevonden fouten nam niet aantoonbaar toe. Trace houdt de volledige diff en de testverwijzingen bereikbaar bij ieder onderdeel. [Di Biase e.a., The effects of change decomposition on code review](https://arxiv.org/abs/1805.10978)

**Herkenbaarheid.** In een onderzoek met 92 deelnemers kregen AI-prototypes positieve beoordelingen voor praktische bruikbaarheid. Originaliteit en vernieuwing scoorden minder goed. Een afzonderlijke vergelijking van 120 gegenereerde interfaces vond overeenkomsten in opmaak en visuele structuur tussen verschillende tools. Beide studies zijn als preprint beschikbaar. [Romero e.a., Usable but Conventional](https://arxiv.org/abs/2605.15124) [Design Theater](https://arxiv.org/abs/2607.22928)

De kaart op het [startscherm](docs/start.png), het icoon en het oranje vertrekpunt van een verbinding gebruiken dezelfde beeldtaal. Het donkere groen markeert de applicatiebalk. In de werkruimte krijgen geselecteerde code, waarschuwingen en de volgende beslissing voorrang. Die grafische keuzes zijn van Trace. De onderzoeken geven geen betrouwbare manier om aan een kleur of lettertype te zien wie een interface maakte.

**Verwachtingen bij AI.** De richtlijnen van Amershi en collega's benadrukken onder meer dat de mogelijkheden van AI duidelijk moeten zijn en dat gebruikers de uitkomst moeten kunnen corrigeren. In Trace staan **Vragen** en **Aanpassen** naast elkaar. Een schrijfopdracht vereist een expliciete bevestiging met project, selectie en opdracht. Een geselecteerd blok geeft context en beperkt de schrijfrechten van de agent niet. [Guidelines for Human-AI Interaction](https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/)

**Zelf controleren.** Bij een experiment met AI-ondersteunde beslissingen hielpen extra denkstappen tegen blind vertrouwen, al vonden deelnemers sommige varianten minder prettig. De studie onderzocht geen codereviews. Onze vertaling is dat Trace de broncode direct toont en onderscheid maakt tussen een compilerverwijzing en een overeenkomst op naam. Eén blok kun je meteen goedkeuren. Bij meerdere open blokken vermeldt Trace het aantal en vraagt het om bevestiging. [Buçinca e.a., To Trust or to Think](https://arxiv.org/abs/2102.09692)

**Zichtbare status en herstel.** Voortgang, het filter voor open wijzigingen, de sneltoetsen en de mogelijkheid om een beslissing te heropenen passen bij de heuristieken over systeemstatus, herkenning en gebruikerscontrole. Bestanden die extern nagekeken moeten worden tellen afzonderlijk mee. [Nielsen, 10 Usability Heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/)

## Onafhankelijke controle

Vier afzonderlijke, tijdelijke Codex-sessies kregen geen eerdere chat, geheugen of feedback van andere beoordelaars. Twee lazen uitsluitend interfacecode. De andere twee kregen uitsluitend beelden uit de testomgeving.

| Opdracht | Bevinding en aanpassing |
| --- | --- |
| Eerste beoordeling van de bediening | Navigatie kon buiten de zoekresultaten springen. Concepten konden van blok wisselen of verloren gaan. De navigatie volgt nu de filters, concepten zijn gescheiden per sessie en selectie. |
| Herbeoordeling van de reviewstappen | Muis en sneltoets vroegen verschillende bevestigingen. Eén blok afvinken versprong de leespositie. De bevestiging is gelijkgetrokken, de leespositie blijft behouden en een chatsuggestie wordt aan bestaande tekst toegevoegd. |
| Visuele beoordeling van startscherm en twee vensterbreedtes | De lege chat nam in het kleine venster te veel ruimte in. Op maximaal 1180 pixels breed opent Chat als zijpaneel. De code is groter en het diagram compacter. |
| Vergelijking zonder versielabels op 1050 × 740 | De beoordelaar las in beide beelden de grenswaarde en drie functies af. Alleen in de [nieuwe indeling](docs/impact-compact.png) kon die ook de tekst van de geselecteerde aanroep lezen. In de [eerdere indeling](docs/impact-voor.png) was de chat direct zichtbaar. |

De Windows-app is daarnaast met een afzonderlijk profiel en een kleine Git-repository gecontroleerd in licht en donker thema. Daarbij zijn onder meer de aanroepers, testverwijzingen, het regelbereik bij een chatopdracht en de overgang naar het volgende onderdeel bekeken. Het testproject maakt geen deel uit van de distributie.

Dit is een kwalitatieve controle door agents en een functionele controle van de app. Er is geen gebruikersonderzoek met menselijke reviewers uitgevoerd. De vergelijking zegt ook niets over reviewsnelheid of het aantal fouten dat iemand met Trace vindt.
