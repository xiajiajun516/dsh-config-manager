# Nessun errore. Eppure non funzionava.

**Tre mesi e mezzo, più di cento versioni, un plugin che oggi usano persone che non conosco. La lezione più grande non riguarda il codice: riguarda la differenza tra «sembra funzionare» e «è vero».**

C'è un momento preciso in cui ho capito che cosa stavo facendo davvero. Avevo appena finito una funzione. Il progetto compilava, i test passavano tutti, l'installazione era andata a buon fine. Ho aperto le impostazioni e non c'era niente. Nessun errore, nessuna schermata bianca, nessun messaggio: solo il vuoto.

La causa, trovata ore dopo, era una parola. Nel codice destinato al browser avevo scritto `import` invece di `import type`. Sembra una sottigliezza da esame; in realtà quella parola decide se un'intera catena di moduli Node finisce dentro il pacchetto che il browser deve eseguire. Il caricatore, trovandosi davanti a un `require("node:fs")` dove non doveva esserci, ha scritto una frase che non ho dimenticato: «missed the module table». Non aveva caricato niente. Non stava mentendo: stava dicendo la verità nel modo più inutile possibile.

Da quel giorno ho smesso di considerare «funziona» un'informazione.

## Che cosa ho costruito

Il plugin si chiama **dsh-config-manager**. Detto in modo semplice: è un servizio di trasloco per le configurazioni di DeepSeek Harness, l'ambiente di lavoro con cui si usano gli assistenti AI. Impostazioni, plugin installati, server MCP, competenze, profili, spazi di lavoro: tutto quello che normalmente si perde quando si cambia computer. Il plugin lo impacchetta in un file, lo porta su un'altra macchina e lo rimette a posto. Fa anche backup programmati, sincronizzazione tra più computer e importa le configurazioni di altri assistenti.

È nato da un fastidio banale: avevo passato settimane a sistemare tutto, ho cambiato computer e ho dovuto rifare tutto a mano.

Tre mesi e mezzo dopo, il repository contiene 953 commit, 42.280 righe di TypeScript, 584 file di test e più di cento versioni pubblicate. Nell'ultimo mese npm ha registrato quasi trentamila download. Non sono numeri che mi rendono bravo: sono la misura di quanto ho sbagliato e sono tornato a correggere. Ogni versione pubblicata è un errore che qualcuno ha trovato prima di me.

## La finestra che non si vedeva

Il secondo fallimento è stato più umiliante, perché non c'era nessun errore da leggere. Il pannello delle impostazioni si apriva, ma la finestra di dialogo che dovevo mostrare non appariva. Non era invisibile per un difetto di disegno: era *sotto* qualcosa.

Il motivo sta nei CSS dell'applicazione che mi ospita. Il suo strato di sfondo è `position: fixed` con `z-index: 1000`. La mia finestra, montata nel punto in cui la libreria dei componenti la mette per default, finiva sullo stesso livello ma sotto: coperta. Peggio: il livello superiore aveva disattivato gli eventi del puntatore, quindi la pagina sembrava viva e non rispondeva a nessun clic.

La lezione non è tecnica. È che **il mio programma non vive da solo: vive dentro il programma di qualcun altro**, con le sue regole, i suoi livelli, le sue priorità. Chi costruisce un plugin non è un ospite che si accomoda in salotto: è un inquilino che deve rispettare le regole di condominio, comprese quelle non scritte.

## Il colore che non esiste

Il terzo caso è il mio preferito, perché nessuno se ne sarebbe mai accorto.

Il plugin si adatta al tema chiaro e scuro dell'applicazione. Per farlo usa le variabili di colore native, che nel mio caso erano 411. A un certo punto ho voluto verificare una cosa semplice: ogni variabile che il mio codice richiama esiste davvero?

Ho scritto un piccolo programma che estrae le 411 definizioni dal pacchetto dell'applicazione e le confronta con le 59 variabili che il mio plugin usa. Una differenza è uscita subito. Il colore che usavo per le informazioni, `--cm-info`, puntava a una variabile che **tra le 411 non c'era**. Non esisteva. E non protestava: il browser, davanti a una variabile sconosciuta, non segnala niente, semplicemente non colora. Per settimane ho avuto un elemento senza colore e nessun avviso da nessuna parte.

Da allora ho una regola: se non posso dimostrare che una cosa esiste, quella cosa non esiste. E se il sistema non mi dà lo strumento per dimostrarlo, me lo costruisco. **Il silenzio è il difetto peggiore**, perché non ti dice nemmeno di esserci.

## La documentazione diceva sì, il codice diceva no

Il quarto caso riguarda la fiducia nelle fonti.

Il plugin sa importare la cronologia delle conversazioni di altri assistenti AI. Avevo studiato la documentazione, scritto il convertitore, provato con i file veri: tutto sembrava coerente. Al momento dell'importazione l'applicazione ha rifiutato ogni conversazione con un messaggio secco: «历史加载失败: session event at seq 5 message must have model source».

Il problema era la forma dei dati. Anthropic — per capirci, la famiglia di Claude — scrive i risultati degli strumenti come `tool_result`, con il campo `tool_use_id` e il flag `is_error`. L'applicazione che dovevo alimentare vuole `tool-result`, `toolCallId`, `isError`. Stessa idea, ortografia diversa. Il documento diceva che il formato era supportato; il codice che esegue quel formato diceva altro. Aveva ragione il codice.

Dopo la correzione: 71 conversazioni Hermes, 29.687 righe, zero rifiuti. La soddisfazione non è stata scrivere il convertitore. È stata **avere una prova** invece di un'impressione. Oggi, quando una documentazione mi dice che una cosa funziona, la considero un'ipotesi, non un fatto. La verità sta nel codice che gira, e se non posso eseguirlo devo almeno leggerlo.

## Il mio strumento mi ha accusato di 798 difetti inesistenti

Il quinto caso è quello che mi ha insegnato più di tutti, ed è il più stupido.

Il plugin include un controllo che individua i problemi nella cronologia delle conversazioni. Un giorno ha segnalato che 801 conversazioni su 801 avevano un difetto grave. Non era possibile. Ho riguardato il codice e ho trovato una riga che diceva, in sostanza: *se non conosco l'elenco delle sessioni esistenti, consideralo vuoto*. In JavaScript si scrive `?? new Set()`, ed è una riga che sembra innocua.

Il risultato: 798 conversazioni su 801 segnalate come orfane. Non perché lo fossero, ma perché il mio programma aveva confuso **«non lo so»** con **«non c'è»**. Sono due cose diverse, e la seconda è un'accusa.

Questa distinzione è diventata una regola fissa del progetto, e vale molto al di fuori del codice: un dato che non ho verificato non è un dato pari a zero, è un dato sconosciuto. Chi confonde le due cose non sbaglia una previsione: diffama la realtà.

## Dove finisce l'intelligenza artificiale

Devo essere onesto, perché scrivere il contrario sarebbe facile e falso: buona parte di questo codice è stata scritta con l'aiuto di un'IA. Non lo nascondo, e non me ne vergogno. Ma ho imparato dove passa il confine.

L'IA scrive veloce. Non decide che cosa è vero. Nei cinque casi raccontati sopra, la macchina ha prodotto codice che compilava in tutti e cinque. Nel primo caso il prodotto era morto; nel secondo era invisibile; nel terzo usava un colore che non esisteva; nel quarto rifiutava i file veri; nel quinto accusava 798 innocenti. Nessuno di questi cinque errori è un errore di sintassi. Sono tutti errori di **verifica**: in nessuno dei cinque casi qualcuno aveva chiesto alla macchina di dimostrare la propria affermazione.

Per questo il progetto ha 584 file di test. Non per fare bella figura: sono il modo con cui mi obbligo a controllare. E per questo esiste un file di regole di 174 righe, l'`AGENTS.md`, che sembra un documento burocratico e in realtà è la cosa più utile che ho scritto: dice all'assistente che cosa non può fare, quali cose non deve mai toccare, quali invarianti non può rompere. **È un contratto, non un prompt.** Il risultato è che l'IA mi ha tolto la fatica di scrivere, ma non mi ha tolto il dovere di controllare. Anzi: me lo ha moltiplicato, perché ora produco più codice di quanto riesca a leggere, e quindi devo costruire strumenti che leggano al posto mio.

## La parte seria: un programma che può dire no

C'è un ultimo aspetto di cui vado orgoglioso, e non è una funzione.

Questo plugin tocca i dati di altre persone: impostazioni, credenziali, cronologia. Un programma del genere ha un potere sproporzionato rispetto alla sua funzione: se un backup è sbagliato, l'utente perde tutto quello che voleva proteggere. Per questo ho costruito delle porte che si chiudono. Se il controllo iniziale non riesce a leggere lo stato del sistema, il plugin non scrive: entra in una modalità di sicurezza e aspetta. Non tenta, non aggiusta, non «prova comunque». Rifiuta.

Sembra una perdita di funzionalità. È la funzionalità più importante che abbia scritto: **un programma che tocca i dati di qualcuno deve avere il diritto di dire no**. La prima volta che ho visto il mio plugin rifiutarsi di lavorare mi sono arrabbiato. Poi ho capito che era l'unica cosa che lo rendeva affidabile.

## Gli utenti, che sono l'unico esame che conta

I difetti più importanti non li ho trovati io. Li hanno trovati le persone che usavano il plugin.

In una sola settimana ne sono arrivate quattro: un'opzione mancante durante il ripristino, un rilevamento che si rompeva su una versione nuova dell'applicazione, una lista di modifiche non applicate che restava invisibile, un caso in cui una sincronizzazione parziale riscriveva il dato remoto. Nessuna di queste cose si vede in un video di presentazione. Tutte e quattro si vedono quando qualcuno affida i propri dati al tuo programma e qualcosa non torna.

La prima reazione, lo ammetto, è stata la difesa: «da me funziona». Poi ho imparato la frase più utile del mestiere: **il difetto non è nel computer dell'utente, è nella mia comprensione del mondo**. Se il mio programma si comporta diversamente su una macchina diversa dalla mia, il problema non è quella macchina: è che ho dato per scontato il mio ambiente.

## Quello che mi porto a casa

Non ho scritto questo plugin perché me lo ha chiesto qualcuno. Non serviva a un voto, non era un compito, nessuno mi avrebbe detto niente se mi fossi fermato alla prima versione che funzionava sulla mia macchina.

L'ho continuato perché a un certo punto è arrivata una persona che non conosco, con un problema che non avevo previsto, e il suo messaggio mi ha interessato più di qualsiasi spiegazione in aula.

Se dovessi dire una cosa sola a un compagno di classe, sarebbe questa: **scegliete un problema che qualcuno sente davvero, e poi abbiate la pazienza di verificare**. La scuola ci ha insegnato a leggere l'errore invece di indovinare la risposta; la differenza tra un programma che sembra funzionare e un programma che è vero è tutta lì. Il codice che funziona non è il codice che è giusto: è solo codice che non ha ancora incontrato il caso che lo smentisce. Il mio lavoro, ogni giorno, è andarlo a cercare prima che lo trovi qualcuno che si fida di me.

E sì: alla fine la fatica è la parte che mi è piaciuta di più. Non quella di scrivere. Quella di capire.

---

*[Nome Cognome], classe [__], corso Informatico — SFP Don Bosco, San Donà di Piave. Il progetto è open source: github.com/xiajiajun516/dsh-config-manager*
