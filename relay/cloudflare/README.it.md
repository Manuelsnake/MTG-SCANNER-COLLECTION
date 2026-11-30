# Relay condiviso di ManaTeca

Un solo endpoint WSS serve tutti gli utenti. L'host di ciascuna stanza esegue XMage sul proprio PC. Il Worker inoltra i flussi tra host e ospiti attraverso connessioni in uscita. Il proprietario del progetto può essere offline. Ogni stanza termina se si scollega il suo host. Le stanze non migrano fra host.

## Collaudo locale

Dalla radice del repository, installare gli strumenti separatamente dall'app e avviare i test.

```powershell
npm install --prefix relay/target/cloudflare-tools --save-exact wrangler@4.161.0 miniflare@4.20260730.0 ws@8.18.3
node relay/cloudflare/verify.mjs
```

Per collegare il client di prova, eseguire lo stesso script con `MANATECA_TEST_RELAY_PORT=8791` nell'ambiente. Avviare il client isolato con `MANATECA_TEST_RELAY_URL=ws://127.0.0.1:8791/v1/duels`.

## Attivazione, dopo approvazione

1. Accedere al pannello Cloudflare e controllare **Workers & Pages → Overview** e **Billing**. Verificare che Workers sia sul piano Free e controllare l'utilizzo corrente. Abilitare il sottodominio gratuito `workers.dev` se necessario. Solo il gestore del servizio ha bisogno dell'account.
2. Usare il comando ufficiale `wrangler login` per autorizzare l'accesso nel browser. Le credenziali restano nel profilo Wrangler. Verificare l'account selezionato e pubblicare con `wrangler deploy --config relay/cloudflare/wrangler.toml`. Riutilizzare lo stesso nome e namespace per gli aggiornamenti.
3. Per il sottodominio assegnato a ManaTeca, verificare `https://manateca-duels.manateca.workers.dev/health` e il collegamento con due client dopo il deploy. Cloudflare gestisce DNS e certificato HTTPS del sottodominio. Passare `wss://manateca-duels.manateca.workers.dev/v1/duels` come `MANATECA_RELAY_URL` alla compilazione dopo la verifica. L'app accetta anche un `bin/xmage/relay-endpoint.txt` locale. Nessun token Cloudflare va nel client.
4. Per interrompere il servizio, disabilitare la route `workers.dev` dal pannello. Le connessioni già aperte possono restare attive fino alla chiusura della stanza o del runtime. Conservare la configurazione e il namespace per la riattivazione.

## Sicurezza e consumo

Con gli inviti precedenti, il relay riceve un identificativo di instradamento e un invito cifrato. La chiave AES-GCM resta nel codice completo che i giocatori si scambiano. L'invito contiene certificato dell'host, segreto di autenticazione e dati stanza. Il bridge verifica il certificato dell'host e inoltra attraverso TLS 1.3 interno. Chi riceve un invito può entrare entro la scadenza, fino al limite di posti. Il relay vede tempi, dimensioni e indirizzi di connessione e può interrompere la disponibilità del servizio.

Inviti validi 20 minuti, biglietti monouso 60 secondi, stanze fino a 12 ore. Ogni coppia inoltra messaggi binari in ordine con una finestra di 128 KiB per verso. Il mittente avanza quando il destinatario conferma la scrittura verso il processo locale. Se un flusso supera i limiti o smette di avanzare, la connessione viene chiusa affinché il bridge possa stabilirne una nuova.

Controllare Requests, Duration, Storage e Errors nella dashboard. `wrangler tail` permette di leggere i contatori di chiusura dei flussi senza payload, codici o token. La telemetria persistente del Worker è disattivata. Le misure locali non sostituiscono il consumo effettivo di Cloudflare.

Riferimenti ufficiali [Durable Objects Free](https://developers.cloudflare.com/durable-objects/platform/pricing/), [WebSocket Hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/), [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).

## Accettazione su due reti Internet

La RC Windows 0.2.15 legge `bin\xmage\relay-endpoint.txt` accanto ai suoi componenti. Su ogni PC chiudere ManaTeca, aprire la cartella dell'eseguibile dal collegamento di Windows e creare il file nella sottocartella `bin\xmage`, con questa sola riga:

```text
wss://manateca-duels.manateca.workers.dev/v1/duels
```

Riaprire ManaTeca. Il file contiene soltanto l'indirizzo pubblico e può essere copiato identico tra i PC. Dalla 0.2.16 l'indirizzo è integrato nell'app. Il file è facoltativo e serve per cambiare endpoint.

Il test WSS pubblico è riproducibile impostando `MANATECA_TEST_PUBLIC_RELAY` allo stesso indirizzo ed eseguendo `node relay/cloudflare/verify.mjs` dalla radice del progetto. I contatori del test sono conteggi del client e vanno distinti dalle metriche di fatturazione dell'account.

Usare due PC Windows, per esempio Wi-Fi di casa e hotspot mobile, con VPN disattivata. Su A aprire **Duelli → Crea partita → Partita online**, inviare il codice completo a B e unirsi dalla lobby. Avviare Commander con due bot. Verificare mani private, pila, priorità, combattimento e rientro dopo un'interruzione dell'ospite. Chiudere la stanza, creare una partita da B e far entrare A. Ripetere con quattro umani quando disponibili. Annotare tempi e contatori lato Worker, senza salvare i codici d'invito.

## Aggiornamento inviti brevi

La nuova versione mantiene gli inviti `MTI-…` per host 0.2.16 e consente ai
client nuovi di risolverli. Gli host nuovi condividono sei caratteri e
richiedono ospiti aggiornati. Il relay è fidato per la risoluzione: riceve via
WSS la chiave dell’invito, separata dal codice. Il trasporto di gioco conserva
la verifica TLS del peer e le credenziali separate di riconnessione.

Il codice scade dopo 20 minuti. La prenotazione dura 12 ore per evitare
riassegnazioni immediate. Ogni indirizzo IPv4 o prefisso IPv6 /64 può risolvere fino a 8 codici al
minuto, anche quando un codice è valido. La scadenza riguarda solo nuovi inviti.

Prima del deploy, eseguire dalla radice `node relay/cloudflare/verify.mjs`
in locale e annotare l’ID attivo con `wrangler deployments list` nella cartella
Cloudflare. La versione attiva prima della modifica era
`a460cb30-cedf-46bb-9b8f-5996870e0d91`. Distribuire il solo Worker esistente dopo autorizzazione. Provare
un host precedente e uno aggiornato. Per tornare indietro usare
`wrangler rollback <ID-versione-precedente>` sullo stesso Worker. Dopo il rollback
gli host aggiornati possono usare LAN e bot, mentre il nuovo hosting online
richiede il ripristino del Worker aggiornato. La tabella aggiuntiva è interna
al relay e la versione precedente la ignora.

