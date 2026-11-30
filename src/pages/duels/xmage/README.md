# ManaTeca — Duelli

La beta monta `GameScreen` di XMage Nexus v0.7.1, commit
`c1c445e543b56165ead8017d08315fadebb8df70`, direttamente nel React di ManaTeca.
Usa lo stato, gli eventi e il WebSocket originali di Nexus, con XMage 1.4.63-V1
come motore. Il sorgente della schermata precedente è conservato in
`../DuelsPage.legacy.tsx` per il ripristino.

## Avvio nella beta Windows

- In **Duelli Commander** scegli un mazzo e da uno a tre bot e premi
  **Avvia Commander**. Il mazzo Krenko di collaudo ha un ordine iniziale
  deterministico. I mazzi ManaTeca sono letti tramite le API esistenti e passano
  dal parser e dal validatore Nexus/XMage.
- Il supervisore avvia Java 17, XMage e Mage.Proxy dal pacchetto, su loopback.
  Al primo avvio verifica ed estrae il runtime e attende il catalogo di
  entrambi i processi. Dati, cache e log XMage sono nella sottocartella `xmage`
  dei dati locali della beta, separati dal database della collezione.
- La credenziale temporanea viene consegnata al proxy tramite stdin e al
  client tramite i comandi della WebView principale. **Esci dalla partita**
  esce dalla partita e arresta i processi gestiti dalla beta.
- **Sfondo e musica** cambia il playmat di ciascun campo, importa sfondi e
  sleeve, ripristina il tema originale e gestisce la playlist locale. La
  luminosità, l'opacità e l'adattamento si applicano al singolo playmat. Le
  immagini personali e le preferenze rimangono nella WebView. Il volume
  degli effetti usa le impostazioni audio già presenti in Nexus.
- Dopo una partita locale, **Nuova partita** riutilizza il server e il proxy
  già pronti. Uscire da Duelli arresta il servizio locale. Una stanza ospitata
  rimane attiva dopo l'uscita dell'host dal tavolo. Il pulsante **Chiudi stanza
  per tutti** e la chiusura dell'app dell'host terminano il servizio.
- `nexus/playmats/astral-ruins.webp` e `nexus/playmats/shadow-library.webp`
  sono illustrazioni originali generate per il progetto e ottimizzate in
  WebP, distribuite come risorse locali. La prima raffigura un acquedotto
  e un'abbazia in rovina in una valle alpina notturna, la seconda una
  biblioteca di ossidiana in luce indaco. Entrambe hanno una zona centrale
  poco contrastata per la lettura delle carte.
- `nexus/playmats/ember-valley.webp` e `nexus/playmats/waterfall-grove.webp`
  sono illustrazioni originali generate per i campi avversari. Rappresentano
  una valle di roccia vulcanica con braci ambrate e un bosco con rovine,
  muschio e una cascata lontana. Le immagini sono ottimizzate in WebP.

## Collaudo isolato

Usa la beta debug accanto al payload del pacchetto e un percorso contenente
`debug`. Il collaudo avvia soltanto ManaTeca, con un database separato, e
controlla che il supervisore avvii e arresti le due JVM.

```powershell
node src/pages/duels/xmage/nexus/verify-native.mjs <exe-beta-debug> <playwright-index.mjs>
```

Con `MANATECA_DUELS_VISUAL_TEST=1` lo script verifica il mulligan a due
risoluzioni e la cache artwork con Scryfall bloccato dopo il primo download.
Con `MANATECA_DUELS_RESTYLE_TEST=1` verifica anche il tema, i controlli delle
zone e la pila in una partita reale.

## Stanze private LAN e VPN

Per il trasporto Internet senza VPN, vedi [Relay ManaTeca](../../../../relay/README.md).

1. Entrambi i PC usano la stessa versione di ManaTeca. Per giocare da reti
   diverse, collegali prima a una VPN privata condivisa (per esempio
   [Tailscale](https://tailscale.com/docs/reference/connection-types)). Per
   una partita in LAN usa gli indirizzi privati della stessa rete.
2. L'host apre **Duelli → Crea partita** e sceglie **Stessa rete** o
   **VPN privata già connessa**. ManaTeca cerca l'indirizzo IPv4 e offre
   una scelta manuale nelle impostazioni avanzate. Sceglie da due a quattro
   posti, con almeno due posti umani. Apre la stanza e copia il codice LAN
   in tre gruppi da quattro caratteri o l'invito completo. Il codice scade
   dopo 20 minuti o quando si chiude la stanza, e il ricevitore limita le
   richieste ripetute dallo stesso indirizzo. L'invito completo è una
   credenziale temporanea: condividilo direttamente con i partecipanti.
3. Gli ospiti scelgono nickname distinti e il proprio mazzo, incollano
   il codice LAN o l'invito in **Unisciti a partita**. La chat XMage
   accompagna la sala d'attesa. Ogni giocatore conferma **Pronto**.
   Cambiare mazzo richiede una nuova verifica. L'host avvia il tavolo
   dopo che tutti i posti richiesti sono occupati e pronti.
4. Se l'host è irraggiungibile, verifica che il suo indirizzo sia
   raggiungibile dalla LAN/VPN e che la rete consenta TCP 47643 su
   quell'interfaccia. Il codice LAN usa anche UDP 47644 e il broadcast locale.
   Se il broadcast è filtrato, usa l'invito completo. ManaTeca non modifica firewall o router. Non pubblicare
   la porta su Internet. Sono supportati indirizzi IPv4 privati e CGNAT
   usati dalle VPN; non è previsto un relay ManaTeca.

Il tunnel TLS verifica il certificato dell'invito e richiede una prova
crittografica a ogni connessione. Inoltra solo il WebSocket di gioco e
termina con la stanza. Server XMage e Mage.Proxy rimangono su loopback.
Mazzi e carte viaggiano nel protocollo del tavolo. Inventario, database e
immagini personali di avatar, playmat e sleeve restano locali. La lobby usa
la chat privata già disponibile per scambiare nome del mazzo e ID dei preset.
I ritratti predefiniti usano gli ID avatar già previsti da Nexus.

L'avvio inizializza in parallelo i cataloghi indipendenti di XMage e
Mage.Proxy. La schermata passa alla connessione dopo che entrambi sono pronti.
In **Mazzi → Verifica per Duelli**, accanto a **Salva mazzo**, si controlla la
lista corrente con il catalogo XMage e il validatore Commander del pacchetto.
Il controllo legge la lista e lascia invariato il mazzo. Per evitare errori di
struttura derivati da carte assenti, il validatore ufficiale parte dopo
la verifica di tutte le carte e stampe della lista.

Il collaudo con un ospite di prova ha usato l'indirizzo LAN e il vero XMage
sullo stesso PC. Prima di considerare la funzione stabile, ripetere la
procedura da due PC distinti in LAN, poi da due reti via VPN. Controllare
posti, informazioni nascoste, riconnessione e prosecuzione dopo l'uscita
di un giocatore.

## Rigenerazione dei file

`node src/pages/duels/xmage/nexus/build.mjs <lab-proxy>/web-src/web`
usa il sorgente Nexus verificato e il suo Gateway con autenticazione.
La build riutilizza React e ReactDOM di ManaTeca. Isola CSS, impostazioni e
portali di gioco nel contenitore Duelli. Il codice Nexus è distribuito con
la licenza MIT in `nexus/LICENSE.nexus.txt`.

La WebView della beta usa `http://tauri.localhost`. Il proxy gestito accetta
una sola origine esatta per avvio. Nella beta si usa l'origine osservata
con `--allowedOrigins http://tauri.localhost`. La destinazione XMage resta
`127.0.0.1:27171` e il WebSocket `ws://127.0.0.1:28787/manateca`.

| Artefatto del laboratorio | SHA-256 |
| --- | --- |
| Sorgente Nexus `source.zip` | `df8a7e8c43634fe0d9be8b228777447f5cc6e40b6de161b2c00cb768d3e52f1c` |
| `ManagedLocalAccess.java` | `5c19a64cc50c34e89081df57a9bcc0e7aca66d6eef0af2f4d6361438d1cf2eed` |
| Proxy precedente | `2fb615f17e5548a520154e44877d6ae2976e498387f00e99267e0faeb9d336ca` |
| `mage-proxy-1.4.63-manateca-webview.jar` | `00a72ef4694107a88e225c12596dab2430a3ba089fdba02fc5e35e5bf8cd73c9` |

La patch incrementale è in `nexus/managed-local-webview.patch`.
Per ricostruire il payload Windows usa `nexus/prepare-package.ps1` con le
copie verificate del laboratorio. L'installer include l'archivio e il checksum
e usa `tar.exe` di Windows per l'estrazione al primo avvio.
Nexus risolve l'edizione e la faccia tramite Scryfall. La WebView conserva
fino a 256 immagini per il riuso offline. Le carte prive di immagine usano il
segnaposto Nexus. I metadati Scryfall e le immagini restano separati da SQLite.
La credenziale protegge il WebSocket del proxy. Le porte native XMage su
loopback rimangono raggiungibili da altri processi locali.
