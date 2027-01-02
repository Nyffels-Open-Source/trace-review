# Trace · Nederlandse handleiding

[English overview](README.md) · [Bouwen vanaf de broncode](#ontwikkeling) · [Bijdragen](AGENTS.md) · [MIT-licentie](LICENSE)

Met Trace bekijk je lokale Git-wijzigingen en pull requests op Windows, Linux en macOS. Je kunt zonder AI beginnen. Kies **Overzicht → Start review** voor een begeleide review. Wil je code bespreken, koppel dan een gesprek met Codex of Claude Code. Via de taalknop bovenaan wissel je tussen Nederlands, Engels en Frans.

## Starten

Heb je alleen de broncode, volg dan eerst de [bouwinstructies](#ontwikkeling). Dubbelklik op **dist\Trace.exe** om Trace te starten. Je kunt ook een Git-projectmap op Trace.exe slepen of vanuit de app **Ctrl+O** gebruiken. Houd de mappen `ui`, `runtime` en `licenses` bij het programma.

[Download een ontwikkelversie](https://github.com/Nyffels-Open-Source/trace-review/releases) en pak het volledige archief uit. Na elke push naar `main` verschijnt een aparte prerelease zodra alle drie de builds en tests slagen. [Handmatige builds](https://github.com/Nyffels-Open-Source/trace-review/actions/workflows/desktop.yml) leveren alleen tijdelijke downloads op. Stabiele versies publiceren we handmatig. Start op Windows x64 `Trace.exe`, op Linux x64 `./Trace-linux-x64/Trace` en op macOS met Apple Silicon `Trace.app`. De macOS-versie heeft een ad-hocondertekening en is niet door Apple genotariseerd.

Stopt Trace op Ubuntu 24.04 met een sandboxfout? Vraag je beheerder om via een [AppArmor-profiel](https://documentation.ubuntu.com/release-notes/24.04/) user namespaces toe te staan voor het geïnstalleerde Trace-programma.

Windows gebruikt WebView2. Linux en macOS gebruiken Electron met dezelfde interface. Het lokale reviewproces leest opdrachten via een privéverbinding met de app. Je hebt geen browsertabblad, lokale webserver of terminal nodig. Bij het sluiten stopt het reviewproces. Als er een AI-opdracht loopt, vraagt Trace eerst of je die wilt stoppen.

In [Ontwerp en validatie](ONTWERP.md) lees je waarom de interface zo is opgebouwd, welke onderzoeken zijn gebruikt en wat er is getest.

## Pull requests van GitHub en Azure DevOps

Klik op **PR** in de projectbalk of op **Pull request openen** in een nieuw tabblad. Trace toont de open PR’s voor de herkende Git-remote. Zoek op nummer, auteur of titel, laad meer resultaten of plak de HTTPS-link van een PR of repository. Een geselecteerde PR krijgt een eigen tabblad. Ook concept-PR’s staan in de lijst. Een rechtstreekse link kan een gesloten PR openen als de versies nog beschikbaar zijn.

Trace ondersteunt github.com en Azure DevOps Services op dev.azure.com en de oudere visualstudio.com-adressen. Gebruik voor GitHub de GitHub CLI en voor Azure de Windows-versie van Azure CLI met de azure-devops-extensie. De aanmeldingen verlopen via de betreffende CLI. Git heeft ook leestoegang via HTTPS nodig. Je hoeft geen token aan Trace te geven.

Trace vergelijkt de broncommit met de gezamenlijke Git-basis van bron en doel. De lokale werkmap en index blijven intact. Onder **PR-details** zie je onder meer de auteur, de branches en de geladen commit. **PR vernieuwen** of **R** haalt de actuele versie op. Een open tabblad blijft op de getoonde versie tot je vernieuwt of de app heropent. De lokale goedkeuring van een aangepast blok vervalt.

De mappenboom, functionele groepen, begeleide review, impactanalyse, opmerkingen en AI-vragen in leesmodus blijven beschikbaar. Goedkeuringen en opmerkingen blijven in Trace. Trace verstuurt geen GitHub- of Azure-review, wijzigt geen branches en voert geen projecttests uit op PR-code. Een AI-vraag deelt zoals bij lokale reviews de gekozen context met je agent.

De eerste keer haalt Git objecten op in de lokale TraceReview-map onder PullRequests. Dit kan bij grote projecten tijd en schijfruimte kosten. Trace hergebruikt de objecten en bewaart aparte bronkopieën per versie. Voor de impactanalyse schrijft Trace maximaal 12.000 tekstbestanden en 160 MiB uit. Gevoelige paden, koppelingen, verborgen configuratie en agentinstructies worden niet als werkbestanden uitgepakt. De vergelijking leest rechtstreeks uit Git. Als er binnen 4096 generaties geen eenduidige gezamenlijke basis is, stopt de review met een melding.

## Meerdere reviews in één venster

Klik op **+** of druk op **Ctrl+T** om een review toe te voegen. Kies een recent project of een lokale map. Je kunt ook hetzelfde project opnieuw kiezen en een ander gesprek koppelen. Dubbelklik op de tabnaam om ze te wijzigen. Met **Ctrl+Tab** en **Ctrl+Shift+Tab** wissel je tussen reviews, met **Ctrl+W** sluit je de huidige. Gebruik de lijst rechts van de tabbladen om een review op naam of project terug te vinden.

Elk tabblad houdt zijn eigen gekoppelde gesprekken, selectie, zoekfilter, concepten en scrollpositie bij tijdens het wisselen. Bij dezelfde werkmap, branch en vergelijkingsbasis zijn de gewijzigde code, goedkeuringen, opmerkingen en reviewhistoriek gedeeld. Opdrachten in verschillende werkmappen kunnen tegelijk lopen. Trace bewaakt de werkmap en de gekoppelde sessie tegen gelijktijdige opdrachten. Een tabblad met een lopende opdracht kun je sluiten zodra die klaar is.

Trace onthoudt de open reviews lokaal en laadt ze bij de volgende start zodra je ze selecteert. Onverstuurde tekst blijft alleen in het geheugen. Een tabblad sluiten verwijdert geen Git-wijzigingen of reviewbeslissingen.

## Branches en worktrees

Klik op de branchnaam bovenaan. Met **Wisselen** verander je de branch van de huidige werkmap. Kies hiervoor een schone werkmap. Een andere branch kiezen als vergelijkingsbasis verandert alleen de diff.

Voor parallel werk vul je een nieuwe branchnaam in en kies je **Worktree maken**. Trace toont het pad naast je project en opent na bevestiging een nieuw tabblad. De nieuwe branch begint bij HEAD. Ongecommitte wijzigingen blijven in de oorspronkelijke map. Laat elke agent in zijn eigen map werken. Bestaande worktrees open je via **In nieuw tabblad**.

- **Geschiedenis en grafiek** toont de verbindingen tussen commits, auteurs, datums en refs. Laad extra geschiedenis met **Meer laden**.
- **Sync** toont hoeveel commits je voor- en achterloopt op de laatst opgehaalde remote. **Elke 5 minuten fetchen** is optioneel per werkmap en werkt in het actieve tabblad. **Pull** gebruikt alleen fast-forward. **Push** en **Sync** halen eerst de remote op en gebruiken nooit force.
- Selecteer een branch voor **Merge** of **Rebase**. Bij tekstconflicten kun je de oplossing zelf schrijven of met **AI-voorstel** de bestandsinhoud aan de gekozen agent voorleggen. Controleer het resultaat en kies **Opslaan en stagen**. Kies daarna **Doorgaan** of **Afbreken**. Los binaire, afgeschermde of te grote bestanden extern op en vernieuw de review.
- Voor commit, pull, merge en rebase bewaart Trace de eerdere HEAD als lokale Git-ref als die bestaat. De getoonde herstelref kun je met `git branch herstel <ref>` als aparte branch openen. Een push is niet lokaal terug te draaien.

## Projectservices

Kies **Start project** naast Sync, ook zonder diff. Bij de eerste start kiest de ingestelde AI de services en de volgorde. Zonder bruikbaar AI-antwoord gebruikt Trace lokale detectie. Controleer het korte overzicht en klik op **Vertrouwen en starten**. Daarna start dezelfde knop alleen de ontbrekende services, zonder nieuwe AI-aanroep. Via het pijltje en het tandwiel kun je de instellingen aanpassen. Trace zoekt lokaal naar npm-scripts, Angular, .NET-projecten en startprofielen, waaronder API’s en MCP-servers. De keuzelijst bevat ook herkende Make-doelen, PowerShell-startscripts en Compose-services. README en VS Code kunnen aanwijzingen voor poorten en commando’s geven. Voor handmatige aanpassingen gelden de volgende opties.

1. Vul per service een unieke naam, relatieve werkmap en opdracht in, bijvoorbeeld `npm run dev`, `dotnet run --project Api.csproj --launch-profile http`, `node server.js`, `make start` of `pwsh -File start.ps1`. Via **Start na** geef je namen op, gescheiden door komma’s. Geef alleen vertrouwde opdrachten toestemming. Projectcode, scripts en hooks draaien met je lokale rechten en kunnen ook data wijzigen.
2. Gebruik voor een webapp bijvoorbeeld `http://localhost:5173`. Een optioneel controlepad zoals `/health` staat los van de URL die je opent. Trace controleert de poort, de eigenaar van een beheerd proces en een geslaagde HTTP-respons. Een herkenbare antwoordtekst kan een externe service identificeren. Zonder URL is alleen de processtatus bekend. Een service die na 90 seconden nog niet klaar is, wordt gestopt. Een stdio-MCP-proces wordt geen gedeelde MCP-verbinding.
3. Beheer een bestaande database buiten Trace. Vul `external` en bijvoorbeeld `tcp://127.0.0.1:5432` in voor een bereikbaarheidscontrole. TCP bevestigt alleen dat de poort antwoordt. Voor Compose gebruikt Trace een aparte projectnaam en een tijdelijke container met gepubliceerde servicepoorten, zonder automatisch andere containers te starten. Controleer vooraf de volumekoppelingen. Een andere projectnaam is geen garantie voor gescheiden data.
4. Met **Opdrachten controleren** zie je de startvolgorde. **Goedkeuren en starten** bewaart het profiel per fysieke werkmap. Trace controleert de startbestanden bij een volgende start. Controleer gewijzigde commando’s opnieuw. Stop de beheerde services voor je het profiel wijzigt.
5. Tabbladen van dezelfde werkmap delen processen. Per worktree kun je eigen poorten, een koppeling als `VITE_API_URL=http://localhost:5081` en bijvoorbeeld `DATABASE_NAME=winkel_demo` instellen als de applicatie die variabelen ondersteunt. Scheid waarden met een spatie. De controle-URL verandert de luisterpoort niet. Vul nooit geheimen in. Trace kopieert geen database en wijzigt geen configuratiebestanden om services te koppelen.

Gebruik het menu voor starten, stoppen, herstarten, lokale URL’s en logs. Bij afsluiten stopt Trace eigen processen in omgekeerde volgorde. Externe services blijven actief. De chat herkent in vraagmodus ook `/project status`, `/project start`, `/project restart Frontend`, `/project open Frontend /producten` en `/project stop`. Deze opdrachten gaan direct naar dezelfde lokale bediening. **Analyseer met AI** en **Los op met AI** vragen apart leesadvies op basis van projectinformatie en herkende foutcodes. Ze voeren geen reparaties uit.

In **Weergave** kies je de indeling van de diff. Op brede schermen kun je de scheidingslijnen verslepen of met Tab en de pijltjestoetsen verplaatsen. Dubbelklik of druk op Home om de breedte te herstellen. Trace onthoudt de breedtes per werkmap. Kies in **Overzicht** voor **Overgeslagen hervatten** om openstaande onderdelen opnieuw te bekijken. Een losse bestandsvermelding in chat opent de bovenkant van het bestand. Alleen een gekoppelde verwijzing springt naar een specifiek blok.

## Van goedkeuring naar commit

- Kies in **Code** naast een wijziging **Blok goedkeuren** of onderaan **Bestand goedkeuren**. Het getal tussen haakjes telt de open blokken in dit bestand, ook die van andere onderdelen. Zie je maar een deel van de wijzigingen? Kies eerst **Heel bestand**. Als je reviewselectie blokken uit dit bestand uitsluit, is de bestandsactie niet beschikbaar.
- **Overslaan** laat het onderdeel open. Na het laatste onderdeel kom je terug in het overzicht. Bij een hernoeming of wijziging van uitvoerbaarheidsrechten kun je de staging bevestigen of **Goedkeuren zonder stagen** kiezen. Bij mogelijke geheime waarden kan Trace alleen lokaal goedkeuren.
- Bij **HEAD** zet goedkeuren alleen de gekozen lokale blokken klaar. Heropenen haalt de door Trace gestagede blokken uit de index en laat de werkmap intact. Wijzigingen die al extern gestaged waren, blijven staan. Bij **Index** verdwijnen gestagede blokken uit de vergelijking. Bij een vergelijking met een andere branch kan Trace alleen overeenkomende lokale blokken stagen.
- Klik onder **Groepeer met AI** op **Bekijk commit**. Open een bestand om de staged diff te zien. Extern gestagede bestanden en bestanden die opnieuw moeten worden beoordeeld staan standaard uit. Vink ze alleen aan na controle. Uitgesloten bestanden blijven gestaged.
- Als een agent beschikbaar is, vraagt Trace bij het openen een bericht op basis van de aangevinkte staged diff en recente committitels. Controleer of bewerk het voorstel. Na een selectiewijziging kun je het opnieuw genereren. Je kunt ook zelf een bericht schrijven.
- **Commit** slaat de selectie lokaal op. **Commit & Push** synchroniseert vervolgens met de remote. Een mislukte push behoudt je commit. Met **Sync** probeer je opnieuw.
- Bij alleen inkomende commits werkt Trace een schone werkmap bij via fast-forward. Als beide kanten commits hebben, vraagt Trace eerst toestemming voor een rebase. Pauzeer actieve agents voor je instemt met een tijdelijke stash van lokale wijzigingen en nieuwe bestanden. Bij conflicten blijft de stash bewaard. Na doorgaan of afbreken probeert Trace je werk terug te zetten. Zo nodig kies je **Stash herstellen** in de oorspronkelijke schone werkmap.

## Een review doen

1. Kies **Projectmap kiezen** en open een vertrouwde lokale Git-repository. Je kunt ook het pad plakken. Bij de volgende start opent Trace de laatst gebruikte repository met dezelfde vergelijkingsbasis. Via de projectnaam wissel je van project.
2. Kies bovenaan de vergelijkingsbasis. **HEAD** toont de netto wijzigingen in index en werkmap samen. **Index** vergelijkt alleen met de staging area. Beide nemen nieuwe, niet-genegeerde bestanden mee. Een andere branch of tag vergelijkt vanaf de gemeenschappelijke voorouder met HEAD, inclusief de werkmap. Deze vergelijking gebruikt de lokaal beschikbare refs.
3. De lokale indeling werkt zonder AI. Kies bovenaan in het chatpaneel de gewenste agent via zijn naam. Met **Groepeer met AI** en je oorspronkelijke opdracht krijg je een indeling naar gedrag over bestanden heen. Je kunt tussen de AI-indeling en de lokale indeling wisselen. Een gemist blok krijgt een lokale groep.
4. Trace opent standaard **Code** met de volledige diff van je selectie. Hier kun je ook een afzonderlijk blok bespreken. **Impact** toont een fragment van de diff en verwijzingen, ook in ongewijzigde bestanden. De voorvertoning volgt het gekozen symbool wanneer Trace het aan een specifiek blok kan koppelen. Kies bij meerdere symbolen het symbool dat je wil volgen. Klik op een bestemming om de vindplaats te bekijken. Een stippellijn met **Naam** betekent dat alleen de naam overeenkomt. Een volle lijn met **Roslyn** of **TypeScript** komt uit de compileranalyse. **Tests** toont gerelateerde testcode. Met **Controles uitvoeren** kun je een test of build kiezen.
5. Open **Chat** rechtsboven als het paneel ingeklapt is. Bij **Vragen** vraagt Trace om uitleg in leesmodus. Via de modusknop kies je **Aanpassen**. Na bevestiging mag de agent de werkmap bewerken. Met **Bespreek blok** koppel je een vraag aan één fragment. De agent kan ook andere bestanden wijzigen. Concepten blijven tijdens het gebruik per sessie en per selectie in het geheugen. Sluiten van het venster wist onverstuurde tekst. Controleer de nieuwe diff en de lijst onder het antwoord. Die lijst vergelijkt de diffblokken van vóór en na een opdracht, inclusief eventuele gelijktijdige wijzigingen.
6. **Goedkeuren en verder** staget de lokale blokken van je selectie. In een pull request blijft de goedkeuring lokaal en verandert Git niet. Voor meerdere open blokken vraagt Trace een bevestiging. Je kunt in **Code** ook per blok beslissen. Selecteer een goedgekeurd onderdeel om het te heropenen. Afgeschermde bestanden tellen apart mee als **extern**. Na verandering van de blokinhoud of omliggende context vervalt de match. Oude AI-groepen die niet meer volledig kloppen vallen terug op de lokale indeling.

**Automatisch vernieuwen.** Trace volgt lokale bestandswijzigingen zolang het project openstaat. Bij een zichtbaar venster controleert de app om de twee seconden of Git opnieuw moet worden uitgelezen. Bij terugkeer naar het venster en periodiek controleert Trace de diff ook zonder bestandsmelding. Tijdens een opdracht of bevestiging wacht de automatische verversing. Selectie en filters blijven waar mogelijk behouden.

Als de code net voor een goedkeuring of AI-opdracht wijzigt, opent Trace de nieuwe diff. Controleer die voor je de actie opnieuw uitvoert. Trace herhaalt geen goedkeuring of opdracht. Verdwijnt het blok waarover je een vraag typte, dan kun je met **Concept uit vorige diff ophalen** de tekst in de huidige selectie terugzetten. Dat gebeurt in de modus **Vragen**.

Druk op **?** voor de sneltoetsen. Met **Ctrl+F** zoek je in de wijzigingen. **J / K** en **Overslaan** respecteren je filters. **1 / 2 / 3** wisselen tussen Impact, Code en Tests. Gebruik **Ctrl+Enter** om een onderdeel goed te keuren, **R** om te vernieuwen en **Shift+Enter** voor een nieuwe regel in de chat.

## Reviewoverzicht

Bekijk het [overzicht](docs/reviewoverzicht.png) en de [doorwerking van een gewijzigde grenswaarde](docs/doorwerking.png) in de Windows-app. Beide schermafbeeldingen gebruiken een tijdelijk testproject. De mislukte controle in het overzicht is een bewust aangebrachte regressie in dat project.

Kies bovenaan **Overzicht**. **Start review** begint bij de eerste open wijziging in de aanbevolen volgorde. Via **Overslaan** en **Blok goedkeuren en verder** ga je van datamodel en logica naar API, schermen en tests. De volgorde gebruikt bestandspaden en signalen uit de diff. De mappenboom blijft intact. Klik op **Reviewvolgorde actief** om weer de gewone lijst te volgen.

- **Impact** volgt ook indirecte verbanden in lokale bestanden. Klap een resultaat open voor het pad, de vindplaats en de aanwijzing. TypeScript en Roslyn kunnen een directe verwijzing bevestigen. Imports tonen een statisch verband. Gelijke namen, routes, Angular-templates en SQL-tabellen geven mogelijke verbanden. De ketens zijn begrensd en tonen geen gemeten uitvoeringsgedrag.
- Nieuwe goedkeuringen onthouden de inhoudshashes van gevonden afhankelijkheden en aanroepers, tot 160 bestanden per pad. Bij een verandering of een nieuwe aanroeper kan hetzelfde blok weer openstaan. Trace vermeldt de reden. Het controleert ook een selectie van gelijknamige declaraties in hetzelfde bestand. Oudere goedkeuringen zonder die informatie blijven herkenbaar. Heropen ze en keur ze na controle opnieuw goed om de afhankelijkheden te volgen.
- **Opdracht** vergelijkt een zelfgeschreven opdracht of een eerder geladen vraag met de huidige diff. Controleer de gevonden eisen, wat ontbreekt en welke wijzigingen buiten de opdracht lijken te vallen. **Tweede review** gebruikt een aparte tijdelijke sessie in leesmodus, zonder het eerdere gesprek. Beide sturen de opdracht, geselecteerde diffgegevens en beschikbare controlestatussen naar de gekozen agent. Trace controleert of de geretourneerde bloknummers bestaan. Beoordeel zelf of het aangehaalde bewijs de conclusie ondersteunt. Een AI-resultaat keurt niets goed.
- Klik bij een diffblok op het tekstballonnetje met **+**. Kies een regel of het hele blok en noteer een vraag of aanpassingsverzoek. **Naar chat** zet een concept klaar bij het juiste blok. Bij een schrijfopdracht volgt de gewone bevestiging. Een open opmerking blokkeert goedkeuring van de betreffende selectie. Als het blok verdwijnt, vind je de tekst en indien beschikbaar de eerdere versie onder **Opmerkingen**. Alleen **Markeer opgelost** sluit het punt.
- **Tijdlijn** vergelijkt de werkmap, de Git-basis en opgeslagen momenten met dezelfde basis. Je ziet onder andere de diff sinds de laatste goedkeuring, opdrachten vanuit Trace en werk dat bij een onderbreking al was weggeschreven. Een moment van goedkeuring bevat de hele leesbare diff van toen, inclusief nog open werk. Bij wijzigingen buiten Trace ontbreekt vaak de herkomst. Gelijktijdige bewerkingen kunnen in dezelfde opdrachtdiff staan.
- **Controles** zoekt onder meer .NET-builds en tests, npm-scripts, Node-tests en pytest. Als je een opdracht start, voert Trace ze uit in de werkmap en desgewenst ook op de Git-basis in een tijdelijke map. Controleer vooraf of je het project vertrouwt. Scripts kunnen bestanden wijzigen en netwerk, instellingen en omgevingsvariabelen gebruiken. De tijdelijke basis mist mogelijk pakketten, lokale configuratie en genegeerde bestanden. De vergelijking betreft het resultaat van de opdracht. Als beide versies falen, bekijk dan beide logs om vast te stellen of het om dezelfde fout gaat. **Niet uitvoerbaar** levert geen bewijs over de code.
- **Herstelpunten** toont een voorvertoning voor het terugdraaien van één blok of onderdeel en herstel van een eerdere actie. Via **Tijdlijn** kun je ook een hele opdracht terugdraaien. Na bevestiging controleert Trace opnieuw de werkmap en index. Een herstelpunt gaat vooraf aan de Git-actie. Kies **Index** als basis om al gestagede wijzigingen in hetzelfde bestand te behouden. Bij latere bewerkingen, afwijkende bestandsmodi, hernoemingen of onleesbare bestanden kan handmatig ingrijpen nodig zijn.

In de lokale SQLite-database bewaart Trace ook opmerkingen, AI-beoordelingen, maximaal 12 recente controles met ingekorte uitvoer en maximaal 80 gecomprimeerde momenten per project, branch en basis. Een moment bevat de leesbare diff en verwijzingen naar oorspronkelijke Git-objecten. Een herstelpunt kan de volledige voor- en natekst van de betrokken bestanden bevatten. Behandel deze lokale gegevens als broncode. Momenten kunnen verlopen en oorspronkelijke Git-objecten kunnen verdwijnen. Gebruik daarnaast je gewone versiebeheer.

## Code vergelijken

**Code** benut de volledige paneelbreedte. Met **Schermvullend** of **F11** neemt de vergelijking het hele scherm in. **Esc** of nogmaals **F11** herstelt het venster.

Nieuwe bestanden herken je in **Mappen** aan de groene naam en het plusje. Verwijderde bestandsnamen zijn doorgestreept. Trace toont de volledige inhoud in één kolom, groen bij toevoegingen en rood bij verwijderingen.

Kies bij gewijzigde bestanden **Heel bestand** om de wijziging in context te zien, of **Wijzigingen** voor alleen de blokken van dit onderdeel. **Onder elkaar** en **Naast elkaar** werken in beide weergaven. Trace onthoudt beide keuzes. In de volledige weergave kun je bij meerdere bestanden het pad boven de code aanklikken. De pijlen springen naar het vorige of volgende blok van het onderdeel. Wijzigingen uit andere onderdelen blijven herkenbaar en krijgen hier geen goedkeurknop.

De ongewijzigde regels komen uit de Git-versie van de geopende review. Vernieuw met **R** na externe wijzigingen. De volledige weergave verandert de selectie voor de chat niet.

## Wijzigingen per sessie

Kies boven de wijzigingenlijst **Alle wijzigingen**, **Deze sessie** of **Laatste opdracht**. Na het koppelen van een gesprek start Trace bij **Deze sessie**. De laatste opdracht kan ook een vraag zonder codewijzigingen zijn. Klik op **Niet met zekerheid toegewezen** om de losse en gemengde blokken te bekijken. Klik opnieuw om terug te gaan.

Trace vergelijkt de toestand vóór en na een schrijfopdracht en zoekt in de beschikbare lokale gespreksgeschiedenis naar geslaagde bewerkingen met dezelfde gewijzigde regels in hetzelfde bestand. Een bestandsnaam of meegestuurd blok volstaat niet. Handmatige wijzigingen tijdens een opdracht, ontbrekende geschiedenis en latere bewerkingen kunnen de herkomst onzeker maken. De lokale lezer bekijkt maximaal de laatste 32 MB en 500 opdrachten per gesprek. Bij twijfel kun je altijd alle wijzigingen bekijken.

De mappenboom, functionele groepen, begeleide review en goedkeuringen volgen de selectie. Eerdere goedkeuringen blijven per diffblok bewaard. De impactanalyse zoekt ook buiten de selectie in de rest van het project.

## Mappen en functionele wijzigingen

[Bekijk de mappenboom en een uitleg bij een diffblok in de Windows-app](docs/mappen-en-uitleg.png)

De lijst opent standaard in **Mappen**. Klik op een map om ze open of dicht te klappen. Je ziet alleen gewijzigde bestanden. De teller naast de map toont hoeveel zichtbare bestanden volledig zijn goedgekeurd. Een bestand met meerdere onderdelen heeft een eigen pijltje. Klik op het bestand of op een onderliggend onderdeel om het te bekijken.

Met **Functionele wijzigingen** zie je dezelfde review per onderdeel. Trace onthoudt de laatste weergave. Bij het wisselen blijven je selectie, de goedgekeurde blokken en de voortgang van de review behouden. Eén onderdeel kan meerdere bestanden omvatten. De knop onderaan keurt het hele onderdeel goed. Met **Blok goedkeuren** beperk je je beslissing tot het getoonde diffblok.

## Visuals en diagrammen

Klik in **Mappen** op **/** of op het pictogram naast een map. Je ziet **Visuals** en **Diagram** in het gewone reviewpaneel. Je zoekfilter geldt ook voor submappen. Met **Open** tellen alleen niet-goedgekeurde blokken mee. Klik op een bestand om verder te reviewen. Dat kan terwijl Trace een screenshot of diagram maakt.

Kies **Visuals → Screenshots aanvragen** om de opname op de achtergrond te starten. Navigeren en het vernieuwen van de review starten geen opname. **Visuals** toont maximaal vier passende pagina’s. De selectie bepaalt welke pagina’s Trace zoekt. Je ziet telkens de volledige pagina, ook als daar andere wijzigingen op staan. De beelden blijven in het geheugen van de review. Bij pull requests maakt Trace geen screenshots.

Voor statische HTML en gekoppelde CSS toont Trace **Voorheen** vanuit de vergelijkingsbasis en **Nu** vanuit de werkmap. Scripts blijven uitgeschakeld. Bij herkenbare Angular-, Next.js- en Vite-routes zoekt Trace de poort en opent het de huidige pagina op een al draaiende lokale ontwikkelserver. Trace kan de Git-versie van die server niet verifiëren. Trace start geen projectcommando’s.

Vraagt de pagina om aanmelding? Kies **Inloggen** en controleer het adres bovenaan het privévenster. Meld je rechtstreeks bij de applicatie aan. Zodra je terug bent op de gevraagde pagina, maakt Trace automatisch de screenshots. Kom je op een dashboard terecht, kies dan **Ik ben ingelogd, ga verder**. Sluit het aanmeldvenster om te annuleren. De privésessie eindigt als je het reviewtabblad sluit.

**Er is niets visueels gewijzigd** verschijnt als Trace geen visuele wijzigingen herkent of beide opnames gelijk zijn. De detectie kan indirecte effecten missen. Als een pagina, server of aanmelding ontbreekt, toont Trace een melding.

Met **Diagram → Diagram aanvragen** krijgt de agent de zichtbare blokken en beperkte impactinformatie in leesmodus. Je ziet een inschatting van het gedrag voor en na de wijziging. Controleer bij mappen ook het aantal bestanden, blokken en overgeslagen blokken. **Diagram vernieuwen** vervangt het schema na een geslaagde aanvraag. Trace bewaart maximaal 40 schema’s per vergelijking. Trace controleert of het diagram nog bij de geselecteerde blokken past en markeert bestaande screenshots als **Verouderd** als de bijbehorende blokken wijzigen. Kies **Screenshots vernieuwen** om ze opnieuw te maken.

## Uitleg bij de code

Kies **Leg wijziging uit** voor het hele geselecteerde onderdeel, ook als je maar één bestand ziet. **Leg dit blok uit** behandelt alleen het bijbehorende diffblok. De stappen staan bij de bijbehorende regels. Bij een herkende opsplitsing van TypeScript-interfaces toont Trace lokaal de nieuwe bestanden en gewijzigde veldtypes. **Nu** verwijst naar de nieuwe regelnummers en **Voorheen** naar de oude. Beide werken in **Impact** en **Code**. Voor AI-uitleg verstuurt één klik de geselecteerde diff en een beperkte lijst met vindplaatsen naar de gekozen agent in leesmodus. De app gebruikt de gekoppelde sessie of start er één voor je eerste vraag. Het antwoord verschijnt bij de code, met het eerdere en nieuwe gedrag, concrete verwijzingen, mogelijke gevolgen en een zinvolle controle. Een agent kan zich vergissen.

**Doorvragen** opent de chat met dezelfde selectie in leesmodus. **Aanpassing vragen** opent het invoerveld in schrijfmodus en vraagt nog om bevestiging voor uitvoering. **Goedkeuren** geldt voor het betreffende blok of onderdeel. Uitleg vragen heeft geen invloed op de goedkeuringsstatus. Trace houdt de uitleg in het geheugen per versie van de diff, onderdeel, blok, agent en sessie. Uitleg, diagrammen, AI-indeling, opdrachtcontrole en tweede review draaien bij Codex en Claude Code in afzonderlijke tijdelijke sessies. Je kunt ondertussen verder reviewen en elke aanvraag apart stoppen via **AI-taken**. De gekoppelde chat ontvangt deze antwoorden niet automatisch. Gewone chatberichten en aanpassingen gebruiken wel de gekozen sessie.

## Verderwerken in een gesprek

Bij **Claude Code** staat **Opnieuw inloggen** boven de chat, in **Sessie kiezen** en bij een verlopen aanmelding. Klik erop en voltooi de aanmelding in je browser. Opent de browser niet of vraagt Claude om een code, kies dan **Aanmeldvenster openen**. Voer een eventuele code alleen in het venster van Claude Code in.

Claude Code beheert de aanmelding. Trace controleert de afloop met de lokale CLI en bewaart geen aanmeldcodes of wachtwoorden. Je gekoppelde gesprek en je concept blijven behouden. Verstuur een mislukte opdracht zelf opnieuw zodra de aanmelding is bevestigd. Bij een schrijfopdracht vraagt Trace opnieuw toestemming.

Kies **Chat → Sessie kiezen**. Onder **Gesprek** verschijnen de gebruikersberichten en antwoorden van de gekoppelde sessie, ook als je die buiten Trace hebt geschreven. Scrol omhoog of kies **Oudere berichten**. Trace leest bij Codex tien gespreksrondes per pagina en bij Claude Code maximaal 24 tekstberichten. Bij terugkeer naar Trace worden de werkmap en de sessie opnieuw gecontroleerd. De knop naast **Openen in Codex** of **Openen in Claude Code** ververst alleen het gesprek.

Met **Openen in Codex** opent Windows de geregistreerde koppeling `codex://threads/<thread-id>`. **Openen in Claude Code** start de lokale CLI met `--resume` in de sessiemap. De oorspronkelijke app bepaalt zelf wanneer haar venster nieuwe berichten ververst.

Trace stuurt je volgende vraag naar dezelfde sessie. **Bespreek blok** beperkt de meegestuurde diff tot dat blok. Zonder leesbare selectie kun je in een gekoppeld gesprek doorgaan zonder diff. **Vragen** blijft in leesmodus. **Aanpassen** vraagt eerst bevestiging. Tijdens het antwoord verschijnt de tekst in het paneel. **Reviewhistoriek** toont apart de lokale vragen en antwoorden voor de huidige review. Trace neemt de opgehaalde sessiegeschiedenis niet over in die lokale historiek.

**Context** verwijst naar de blokken bij je vraag. **Na opdracht** verwijst naar blokken die tijdens die opdracht verschenen of veranderden. Gelijktijdige wijzigingen kunnen meetellen. Bij een bestandswijziging uit een ouder Codex-gesprek kan **Huidige diff** hetzelfde bestand openen. Die koppeling bewijst niet dat een vroeger antwoord het huidige blok heeft veroorzaakt. Gebruik **Terug naar bericht** voor de omgekeerde weg. Bij ontbrekende gegevens maakt Trace geen koppeling op basis van de tekst van het antwoord.

## Lokale gegevens en agents

- Projectpaden, de vergelijkingsbasis, hashes van goedgekeurde blokken, AI-indelingen, opdrachten, sessie-ID’s en maximaal 60 vraag-antwoordparen per combinatie van map, branch en basis staan in SQLite in `%LOCALAPPDATA%\TraceReview`. Chats en samenvattingen kunnen code bevatten. Een project uit de recente lijst halen laat de reviewbeslissingen staan. Met `TRACE_DATA` kies je een andere opslagmap voor de reviewdatabase en de PR-kopieën. Het WebView2-profiel blijft in `%LOCALAPPDATA%\TraceReview\WebView` staan.
- De normale diffanalyse leest lokale bestanden. De app sluit onder meer .env-bestanden, sleutelbestanden en credentials.env op bestandsnaam uit. Dit detecteert geen geheimen in gewone bronbestanden. Controleer de selectie voor je AI gebruikt.
- AI-acties gebruiken de al geïnstalleerde CLI en je bestaande aanmelding. De gekozen provider ontvangt je vraag en de betreffende diff. De agent kan ook aanvullende projectcode lezen. De eigen voorwaarden, rechten en kosten van de provider gelden. Trace vraagt geen API-sleutel. Er is geen achtergrondopdracht aan een AI.
- Open **Chat → Sessie kiezen** en kies Codex of Claude Code. Trace klapt het huidige project open, ook wanneer de repository in een submap staat. De recentste gesprekken staan per project bovenaan. Zoek over alle mappen op project, titel of branch. Met ↑ en ↓ navigeer je, met ← en → klap je mappen in en uit en met Enter kies je een gesprek.
- Trace leest indien beschikbaar de namen en volgorde van lokale projecten uit de desktopinstellingen van Codex. Andere gesprekken staan onder hun eigen mapnaam. Alleen mappen met beschikbare gesprekken verschijnen in de kiezer en zoekresultaten. Trace vraagt Codex om niet-gearchiveerde hoofdgesprekken van het huidige account en controleert of het sessiebestand nog in de actieve sessiemap staat.
- Voor Claude Code koppelt Trace de lokale gesprekken aan de sessiemetadata en archiefindex van Claude Desktop via de CLI-sessie-ID. Zo blijven ook gesprekken verborgen waarvan het transcript na archivering op schijf staat. Losse CLI-gesprekken blijven beschikbaar. Trace slaat hulpsessies en dubbelzinnige sessie-ID’s over. De kiezer ververst bij terugkeer naar Trace en controleert de status opnieuw vóór het koppelen. De desktopgegevens worden alleen gelezen. De [lokale bestandsindeling van Claude Code](https://code.claude.com/docs/en/sessions) kan per versie verschillen. Trace haalt geen aparte archiefstatus uit de cloud op.
- Bij een gesprek uit een ander project vraagt Trace eerst bevestiging. Koppelen verstuurt geen bericht. Volgende vragen en codefragmenten gaan naar dat gesprek. De geopende repository blijft de werkmap voor de opdracht. **Nieuwe sessie** start bij je volgende vraag een apart gesprek. Trace bewaart de koppeling, oorspronkelijke sessiemap en titel per agent, repository, branch en vergelijkingsbasis.
- Trace blokkeert gelijktijdige opdrachten voor dezelfde werkmap of sessie tussen vensters met dezelfde opslagmap. Activiteit in andere apps wordt herkend via beschikbare sessie- en procesgegevens. Die kunnen achterlopen. Start geen tweede opdracht in een ander venster terwijl de agent nog werkt.
- Klik op een diffregel of op **Doorvragen** bij een regeluitleg. Enter verstuurt de vraag, Shift+Enter begint een nieuwe regel en Escape sluit het venster. De recente antwoorden blijven per regel in dit tabblad beschikbaar zolang de review gelijk blijft. Deze vragen gebruiken een apart gesprek in leesmodus.
- Via **Bijsturen** voeg je tijdens een Codex-opdracht vanuit Trace een bericht toe. Houdt een andere app de sessie bezet, dan beantwoordt Trace leesvragen apart met recente gesprekscontext. Je herkent deze antwoorden aan **Alleen in Trace**. Trace herhaalt geen bewerkingen. Klik op een afbeeldingsverwijzing om een lokale PNG, JPEG of WebP uit de werkmap te bekijken. Externe links kun je kopiëren.
- De chat toont tekstberichten. Interne redeneringen, tooluitvoer en bijlagen worden weggelaten. Zeer lange berichten worden in Trace ingekort. De lokale Claude-historiek hangt af van de beschikbare sessiebestanden en de aanmelding is nodig om te antwoorden.
- Analyse kan maximaal vier afzonderlijke agentoproepen gebruiken. Een lange diff wordt voor de prompt ingekort. De codeweergave en volledigheidscontrole gebruiken de echte Git-blokken. Leesmodus gebruikt bij Codex het read-only-profiel en bij Claude planmodus met alleen leestools. Bewerkmodus gebruikt workspace-write of acceptEdits. Open uitsluitend vertrouwde projecten en controleer lokale CLI-configuratie, tools en hooks.

## Grenzen van de analyse

Trace maakt een beperkte compilatie in geheugen voor C# en TypeScript. Het laadt geen solution, NuGet-pakketten, projectplugins of generators van het geopende project. Op naam gevonden verwijzingen zijn apart herkenbaar. Dynamische aanroepen, reflectie, andere repositories, Angular-bindingen en projectspecifieke importaliases kunnen ontbreken. Ook een gevonden verwijzing is geen bewijs dat een codepad werkelijk wordt uitgevoerd.

De zoekactie bekijkt maximaal 8.000 bronbestanden, circa 65 MB, met een selectie van maximaal 110 bestanden voor de compiler. De diff hanteert grenzen van 4.000 bestanden, 1 MiB per bestand en circa 8 MiB tekst. Niet-ingelezen paden krijgen een afzonderlijke vermelding en geen automatische goedkeuring. Beoordeel binaire bestanden, submodules en mergeconflicten in je gewone Git-client. Goedkeuringen zijn gekoppeld aan pad, difftekst, context en bestandsmodus. Er wordt geen volledige kopie van je werkmap bewaard.

## Ontwikkeling

Op Windows heb je Git, de .NET Desktop Runtime 10 en de WebView2 Runtime nodig. Op Linux en macOS gebruik je Git en voor C#-analyse de .NET 10-runtime. De build bevat een eigen kopie van Node.js. Voor de AI-functies heb je een aangemelde lokale Codex- of Claude Code-CLI nodig.

Voor de build heb je de .NET 10 SDK en Node.js vanaf versie 24 nodig. Op Linux en macOS staat de app na de build in `dist/packages`. Sluit Trace voordat je opnieuw bouwt. Voer de volgende opdrachten uit vanuit deze map.

```powershell
npm ci --ignore-scripts
npm run build
npm test
npm start
```

Stel in een nieuwe PowerShell-sessie na het bouwen `$env:TRACE_BUNDLE='1'` in en voer `npm test` uit om de communicatie met de meegeleverde engine in `dist` te testen. De tests gebruiken tijdelijke repositories, gesimuleerde agents en testgegevens voor pull requests.
