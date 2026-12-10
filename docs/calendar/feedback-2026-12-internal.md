# Kalendáře — zpětná vazba grafiků (prosinec 2026): interní záznam (commity, ověření)

Verze pro grafiky: [`feedback-2026-12-report.md`](feedback-2026-12-report.md).

Podklad: `wboost poznamky.pdf` (16 bodů se screenshoty, 10. 12. 2026). Plán a rozhodnutí
D1–D8: [`feedback-2026-12-plan.md`](feedback-2026-12-plan.md). Položky K22–K35 v
[`FEEDBACK.md`](FEEDBACK.md).

**Stav:** 13 ze 14 položek je hotových a běží na wboost.cz. Jedna (K28 — rozvržení ikon
pro jeden den) čeká na odpověď grafiků. Čtyři otázky pro grafiky jsou na konci.

## Přehled

| # v PDF | Co grafici chtěli | Položka | Stav |
|---|---|---|---|
| 1 | Smazat poslední sloupec šichtovnice | K22 | ✅ opraveno (chyba) |
| 2 | Čára se zúženými konci (jako profily šířky v Illustratoru) | K23 | ✅ hotovo |
| 3 | Bez linky pod nedělí | K24 | ✅ hotovo |
| 4 | Fáze měsíce v bloku s ikonami odpadů, bez prázdného místa | K25 | ✅ hotovo · otázka Q2 |
| 5 | Ikony jako jediné nejdou posunout | K26 | ✅ hotovo |
| 6 | Vložit obrázek do Galerie přes Ctrl+V | K27 | ✅ hotovo · otázka Q4 |
| 7 | Jiné rozvržení ikon pro konkrétní den | K28 | ⏸ čeká na odpověď (Q1) |
| 8 | Ikony nahoře / dole v řádku dne, ne jen uprostřed | K25 | ✅ hotovo |
| 9 | Malé ikony blíž k sobě | K25 | ✅ hotovo |
| 10 | Zamknout vrstvy | K29 | ✅ hotovo |
| 11 | Tažení jen v jedné ose se Shiftem | K30 | ✅ hotovo |
| 12 | Krok 5: listování kolečkem a šipkami | K31 | ✅ hotovo |
| 13 | Přidat fotku kliknutím do prázdného pole „FOTOGRAFIE“ | K32 | ✅ hotovo |
| 14 | Popisky fotek až 500 znaků | K33 | ✅ hotovo |
| 15 | Skrýt spadávku a ořezové značky v náhledu | K34 | ✅ hotovo |
| 16 | „Důležité kontakty“ z Excelu (vzor + import) | K35 | ✅ hotovo · otázka Q3 |

---

## K22 — Šichtovnice: poslední sloupec nešel smazat (chyba)

**Zpětná vazba:** „Jakmile se přidá alespoň jeden sloupec šichtovnice, nelze následovně smazat.“

**Co bylo špatně:** Krok 3 › Kalendárium › Šichtovnice › Sloupce ukazoval koš jen tehdy,
když byly sloupce aspoň dva. Podmínka zůstala z prototypu. Krok 4 přitom poslední sloupec
smazat uměl a server prázdnou šichtovnici bez problému přijme.

**Jak jsme to opravili:** Koš má teď každý sloupec, i ten poslední (potvrzení před smazáním
zůstává). Bez sloupců panel napíše „Zatím žádný sloupec.“ a zóna šichtovnice v řádku zmizí.

**Co zbývá:** nic.

## K23 — Čára se zúženými konci

**Zpětná vazba:** Přidat vrstvu › Čára — chtějí čáru, která se ke koncům ztenčuje (jako
profily šířky v Illustratoru). AI sken to při skenování stránky také neuměl.

**Co chybělo:** Vlastní čára měla jen jednu tloušťku po celé délce.

**Co jsme udělali:** V panelu čáry je nový přepínač **„Profil“** se čtyřmi volbami:
Rovnoměrně · Zúžení na obou koncích · Zúžení k začátku · Zúžení ke konci (začátek = vlevo /
nahoře). Zúžená čára je jeden vektorový tvar v barvě čáry, takže v tiskovém PDF (CMYK)
zůstane vektor v přesné barvě palety. Profil umí i AI sken (zúžené oddělovače v hlavičce)
a MCP nástroje.

**Co zbývá:** Profil platí jen pro plnou čáru. U čárkované a tečkované se volba skryje a čára
se kreslí rovnoměrně (rozhodnutí D2).

## K24 — Bez linky pod posledním dnem

**Zpětná vazba:** Linka pod nedělí je zbytečná, kalendář má dole vlastní pruh.

**Co jsme udělali:** V panelu Kalendárium › Linky je přepínač **„Linka pod posledním dnem“**.
Je zapnutý, takže stávající kalendáře se nemění. Vypnutý platí u 14denních stran pro oba
týdny. AI sken ho vypne sám, když předloha má jen 6 linek na týden.

**Co zbývá:** nic.

## K25 — Ikony v řádku dne: měsíc v bloku, nahoře / dole, blíž k sobě

**Zpětná vazba (body 4, 8, 9):** fáze měsíce má být v bloku s ikonami odpadů a nemá pro ni
zůstávat prázdné místo; blok ikon chtějí mít nahoře nebo dole v řádku, ne jen uprostřed;
malé ikony nejdou přisunout blíž k sobě.

**Co bylo špatně:** Mezera mezi ikonami byla pevná (1,2 mm), blok ikon byl vždy svisle
uprostřed a u rozvržení 2 + 2 se dva řádky buněk dělily o celou výšku řádku dne. V jejich
testovacím kalendáři tak byly 3mm ikony 6,7 mm od sebe. Rozvržení „2 + 2“ s fází měsíce na
prvním místě už jejich návrh dávalo (zkoušeli ho, kalendář pak vrátili na „4“), jen to
nikde nebylo vidět.

**Co jsme udělali:** Panel Kalendárium › Ikony má nové volby:
- **Mezera mezi ikonami** (mm),
- **Šířka buňky** — prázdné pole = velikost ikony + mezera; jde měnit i tažením krajů zóny na
  stránce,
- **Kompaktně** — řádky buněk jsou jen tak vysoké jako ikony, takže blok drží pohromadě,
- **Svislé zarovnání** — nahoře / uprostřed / dole; měsíc jde s ikonami,
- **Šířka zóny** — Pevná, nebo Podle nejplnějšího dne (zbytek místa dostane text akcí),
- **Posun** X / Y celé zóny a „Vrátit na původní místo“.

U rozvržení „4“ s měsícem panel radí, jak na „měsíc a odpady v jednom bloku“: 2 + 2,
Fáze měsíce na 1. místo, zapnout Kompaktně. Výchozí hodnoty dávají přesně dosavadní vzhled.
Ověřili jsme to na 199 testovacích návrzích: ani jeden se neposunul.

Na jejich testovacím kalendáři (3mm ikony, 2 + 2 s měsícem na prvním místě) dá Kompaktně
s mezerou 0,4 mm a zarovnáním nahoru tyto rozestupy mezi středy ikon: mezi řádky 3,8 mm
místo 6,7 mm, mezi sloupci 3,4 mm místo 4,2 mm. Spočítáno skutečným vykreslováním
kalendáře z jejich dat, v aplikaci jsme nic neměnili.

**Co zbývá:** otázka **Q2** — stačí to, nebo má mít měsíc pevnou buňku, aby se odpady ve
dnech bez fáze měsíce nikdy neposouvaly?

## K26 — Ikony nešly posunout

**Zpětná vazba:** „Ikonky jako jediné jsou nepohyblivé.“

**Co bylo špatně:** Při vybraných Ikonách se stisk na popelnici chytil části Odpady, takže
se posunul celý blok Kalendárium místo zóny ikon. Odpady samotné posouvat šlo, ale na
14denní straně při malém zvětšení je posun o 1 mm pod prahem tažení (3 px). Navíc přes
krajní ikony leží úchyty šířky buňky, takže to vypadalo rozbitě.

**Co jsme udělali:** S vybranými Ikonami se celá zóna (odpady i měsíc) táhne z jakékoli
ikony nebo buňky, kurzor ukazuje „ruku“. Popelnice nebo měsíc posunuté samostatně jedou se
zónou a drží si v ní své místo. Při vybraných Odpadech nebo Fázi měsíce se dál táhne jen
ta část. Totéž dělají pole Posun X / Y v panelu a „Vrátit na původní místo“. Pole se
dorovnala až při závěrečné kontrole: v jejich kalendáři, kde má měsíc vlastní posun, by
jinak měsíc zůstal stát.

**Co zbývá:** Ověřit s grafiky na jejich 14denním kalendáři, jestli je tažení při malém
zvětšení dost pohodlné. Úchyty šířky buňky dál leží přes krajní ikony. Pomůže tah při větším
zvětšení stránky.

## K27 — Vložení obrázku do Galerie přes Ctrl+V

**Zpětná vazba:** Chtějí vkládat obrázky do Galerie ze schránky.

**Co jsme udělali:** Galerie projektu přijme obrázek ze schránky přes **Ctrl+V / ⌘V**:
screenshot, obrázek zkopírovaný v prohlížeči nebo soubor zkopírovaný ve Finderu. Funguje na
stránce Galerie i v okně „Z galerie“ (i z kalendáře). Platí stejný limit 10 MB jako u
nahrávání. Obrázky bez názvu dostanou jméno `Vlozeny-obrazek-RRRR-MM-DD-HHMMSS`. Pole pro
nahrávání to sám nabízí („…nebo vložte obrázek ze schránky“). Opravili jsme i chybu v editoru
šablon: Ctrl+V v otevřeném okně Galerie nefungovalo a Delete nebo šipky mazaly a posouvaly
prvky na plátně za oknem.

**Co zbývá:** otázka **Q4** — chtějí Ctrl+V jen do Galerie (hotovo), nebo i rovnou na
stránku kalendáře / do pole fotky?

## K28 — Rozvržení ikon jen pro jeden den — neuděláno, čeká na odpověď

**Zpětná vazba:** Možnost změnit rozvržení ikon pro konkrétní den (screenshot: 17. den, tři
popelnice, pod nimi text „ababababa“).

**Proč zatím ne:** Ze screenshotu není jisté, jestli je text pod ikonami chyba (akce narazila
do tří popelnic), nebo žádaný výsledek. Velkou část potřeby může vyřešit K25 (Kompaktně,
zarovnání, šířka zóny podle nejplnějšího dne). Rozvržení pro jeden den je velká změna
(nová data kalendáře, krok 3 i 4, chování při změně roku), proto ji děláme až po
odpovědi.

**Co zbývá:** otázka **Q1**. Návrh řešení je připravený v plánu (K28, rozhodnutí D4).

## K29 — Zamykání vrstev

**Zpětná vazba:** Zamknout vrstvy v kroku 3.

**Co jsme udělali:** Každý řádek ve Vrstvách (kromě Pozadí) má **zámek**. Zamčený prvek se
na stránce chová jako ve Figmě: klik jím propadne na to, co je pod ním, a nejde ho táhnout,
měnit velikost, posouvat šipkami ani smazat klávesou Delete. „Propojit prvky“ ho nikdy
nepohne. Ve Vrstvách ho jde dál vybrat a upravit v panelu (X / Y / Š / V), štítek na
stránce ukazuje „· zamčeno“. Zámek se ukládá s návrhem, jde vrátit zpět a funguje i v
kroku 4 a přes MCP.

**Co zbývá:** nic. Zámek, který čekal v K20 P3, je tím hotový.

## K30 — Tažení v jedné ose se Shiftem

**Co jsme udělali:** Se stisknutým **Shiftem** se prvek, část Kalendária nebo pole akcí táhne
jen ve směru většího pohybu (vodorovně nebo svisle). Zamčená osa se nepřichytává k vodítkům.
Shift jde stisknout i pustit během tažení. Změna velikosti Shift nebere. Nápověda v kroku 3
píše „Shift = jen vodorovně / svisle · Alt = bez přichytávání“.

**Co zbývá:** nic. První verze nápovědy během tažení přeskakovala a stránka se o ~1 mm
posunula pod kurzorem; to jsme opravili.

## K31 — Krok 5: listování kolečkem a šipkami

**Co jsme udělali:** V Náhledu listují stránky **← / →** (vždy) a **PageUp / PageDown / Home
/ End** a **kolečko myši** (nad stránkou), jedna stránka na jedno gesto. Totéž funguje
i v kroku 4.

**Co zbývá:** nic.

## K32 — Přidání fotky kliknutím do prázdného pole

**Zpětná vazba:** Kliknout do prázdného pole „FOTOGRAFIE“ a přidat fotku.

**Co jsme udělali:** Prázdné pole fotky je tlačítko i místo pro přetažení souboru, v kroku 4
i 5, na týdenních stranách i u fotek titulní strany, úvodu a kontaktů. Grafik vybírá
„Nahrát z počítače“ nebo „Z galerie“, klient dostane rovnou výběr souboru. Fotku teď můžou
nahrát obě role bez ohledu na volbu „Kdo doplní fotky“ (rozhodnutí D6); ta mění už jen
nápovědu. Nově jde všude vybrat i fotky z iPhonu (HEIC / HEIF) a AVIF, server je převede
na JPEG. Dřív je výběr souborů v kroku 5 odmítal.

**Co zbývá:** nic.

## K33 — Popisky fotek až 500 znaků

**Zpětná vazba:** Popisky až ~500 znaků (dosud 80).

**Co jsme udělali:**
- Popisek má až **500 znaků** a může mít víc řádků: Enter = nový řádek, Ctrl/⌘ + Enter =
  uložit, s počítadlem „n / 500 znaků“ (krok 4, krok 5 i klientský odkaz).
- Pole popisku na stránce určuje grafik (D7). Když se text nevejde, písmo se zmenší až na
  62 %, pak se text zkrátí „…“ a objeví se upozornění s akcí „Upravit popisek“. Stejně to
  vyjde v tiskovém PDF.
- Nová volba v kroku 3 **„Podklad podle textu“**: podklad popisku je jen tak široký jako text.
- Popisek z názvu souboru má teď také limit 500 znaků.

**Co zbývá:** Popisky, které už mají zalomení řádků a stojí ve výchozím (nízkém) poli, se teď
můžou zmenšit, zkrátit a ukázat upozornění. Grafik pak zvětší pole v kroku 3.

## K34 — Skrytí spadávky a ořezových značek v náhledu

**Co jsme udělali:** Náhled v kroku 5 má pro grafika přepínač **„Spadávka a ořezové
značky“**. Objeví se, jen když je spadávka nebo jsou značky zapnuté, a pamatuje si nastavení
v prohlížeči. Mění jen náhled, tiskové PDF dál řídí krok 1. Klient přepínač nevidí.

**Co zbývá:** nic.

## K35 — „Důležité kontakty“ z Excelu

**Zpětná vazba:** Vzor v Excelu a import kontaktů jako u Odpadů a Akcí.

**Co jsme udělali:** Editor kontaktů (krok 4, krok 5 i klientský odkaz) má **„Stáhnout vzor“**
a **„Nahrát z Excelu“**.
- Vzor `kontakty-vzor-{rok}.xlsx` má sloupce Skupina · Popisek · Hodnota · Zvýraznit a
  předvyplní současné kontakty kalendáře. Všechny buňky jsou text, takže telefonní čísla
  si nechají mezery i úvodní nuly.
- Import přečte vzor (řádek = jeden údaj) i běžnou tabulku institucí (řádek = instituce,
  sloupce Telefon / E-mail / Adresa…). Typ tabulky pozná podle záhlaví a v náhledu jde
  přepnout. Telefony, které Excel změnil na čísla, se znovu napíšou po trojicích.
- Náhled „N skupin, M řádků“, pak **„Nahradit kontakty“** (výchozí) nebo **„Přidat
  k současným“**. Co se nevejde do limitů (délka textů, 30 řádků ve skupině, 60 skupin,
  velikost skupiny), import vypíše i s řádkem souboru a nic tiše nezahodí.

**Co zbývá:** otázka **Q3** — vzorek jejich skutečné tabulky kontaktů. Import zatím čte oba
tvary; podle vzorku ho doladíme.

---

## Otázky pro grafiky

- **Q1 (K28):** Je text „ababababa“ pod popelnicemi na screenshotu chyba (akce narazila do
  ikon), nebo tak má ten den vypadat? O jaký kalendář a den jde? Pomohly nové volby
  u Ikon (Kompaktně, Svislé zarovnání, Šířka zóny podle nejplnějšího dne)?
- **Q2 (K25):** Stačí „2 + 2“ s Fází měsíce na prvním místě a Kompaktně, nebo má měsíc mít
  pevnou buňku, aby se odpady ve dnech bez fáze nikdy neposouvaly?
- **Q3 (K35):** Pošlete prosím vzorek vaší tabulky kontaktů (jaké sloupce v ní máte).
- **Q4 (K27):** Stačí Ctrl+V do Galerie, nebo chcete vkládat obrázek ze schránky i rovnou na
  stránku kalendáře / do pole fotky?

## Na co si dát pozor

- **Popisky s více řádky** (K33): starší popisky se zalomením se v nízkém poli můžou zmenšit
  a ukázat upozornění. Je to záměr: pole určuje grafik.
- **Tažení ikon při malém zvětšení** (K26): u 14denní strany je lepší stránku přiblížit.
- **Role** (souběžná změna oprávnění, ne z této zpětné vazby): vlastník projektu bez role
  grafika je teď v Kalendářích klient — upravuje obsah a exportuje, návrh měnit nemůže.

## Ověření

- Každá položka má automatické testy v reálném prohlížeči (e2e), testy výpočtů (node) a na
  serveru PHPUnit. CI na `main` prošlo zeleně.
- Závěrečný průchod všemi e2e skripty kalendáře (34 skriptů, 455 kontrol; bez `scan`, ten potřebuje
  skener) skončil po opravách a opakování bez chyby. Průchod našel dvě věci, obě jsou opravené:
  - Enter na konci popisku (dřív potvrzoval) ukládal prázdný řádek navíc. Teď se při odchodu
    z pole ořízne.
  - Test pořadí stran znal „+“ menu z doby před stránkou „Prázdná strana“.
- Tři kontroly občas selžou a při opakování projdou:
  - otevření kroku 4 z adresy (address): selhalo jednou, pak prošlo pětkrát po sobě;
  - tažení řádku kontaktu (special-content): selhalo ve 3 z 9 běhů. Stejně padá i se skrytou
    novou lištou „Nahrát z Excelu“, takže jeho příčinou není K35. Nejspíš jde o načasování testu;
  - posun loga po vypnutí spadávky (editor-move E7): padalo už s kódem z doby před touto sadou.
  Příčinu jsme zatím nedohledali.
- AI sken a MCP: nové klíče (`lines.last`, `cal.iconGap` / `iconPack` / `iconValign` /
  `iconFit`, `stroke.profile`, `cap.hug`) zná zadání skenu i nástroj `set_calendar_layout`.
  Zámek (`locked`) umí jen MCP, sken ho nenastavuje. Přišlo to s vydáními skillu 0.20.0
  a 0.22.0.
- Grafici nic z toho zatím neviděli. Ze skutečných dat jsme četli jen jejich testovací
  kalendář na produkci (beze změn).

## Commity

| Položka | Commity |
|---|---|
| K22 | 1abc772c |
| K23 | 52914825 · skill 692e554e · testy 31b2c46b |
| K24 | 9c8f74d1 |
| K25 | e0b51954 |
| K26 | c9bcdf7b · 1ec10996 |
| K27 | 78eeed9f |
| K29 | fadbdf47 · 10734924 · skill 692e554e · testy 31b2c46b |
| K30 | 5fd256fd · 2aeb8d1e |
| K31 | d6885ed5 |
| K32 | a92c1a39 |
| K33 | 264582b6 (skill 0.20.0) · 951cf522 · cf61de53 |
| K34 | 71b7af21 |
| K35 | e91a508a · f5afe754 |
