# Relay ManaTeca

Il servizio tiene in memoria stanze e credenziali temporanee. Tutti i PC si
connettono in uscita. Il motore e il proxy restano sul PC host. Il relay
inoltra i flussi WebSocket binari verso il solo host della stanza. Non riceve
destinazioni di rete da raggiungere e non richiede account per giocare.

## Verifica locale

```sh
cargo test --locked --manifest-path relay/Cargo.toml
cargo run --locked --manifest-path relay/Cargo.toml
curl --fail http://127.0.0.1:8787/health
```

La build isolata di test può usare
`MANATECA_TEST_RELAY_URL=ws://127.0.0.1:8787/v1/duels` insieme a
`MANATECA_ISOLATED_TEST_MODE=1`. Le build distribuite accettano WSS.

## Distribuzione dopo approvazione

1. Compilare con `cargo build --release --locked --manifest-path relay/Cargo.toml`
   e copiare il binario in `/usr/local/bin/manateca-relay`.
2. Configurare il DNS del dominio pubblico e terminare TLS con un reverse proxy.
   Il file Caddy di esempio usa HTTPS automatico e sovrascrive `X-Real-IP`.
   La fiducia in quell'header presuppone che il backend sia raggiungibile
   esclusivamente dal reverse proxy locale. Aprire verso l'esterno soltanto le
   porte del reverse proxy necessarie a HTTPS e alla convalida del certificato.
3. Installare l'unità systemd di esempio e abilitarla con
   `systemctl enable --now manateca-relay`. Verificare `/health` su HTTPS.
   Evitare log di payload e credenziali. Il servizio registra il proprio indirizzo
   di ascolto, senza contenuti di gioco o token.
4. Inserire nella build client `MANATECA_RELAY_URL=wss://duels.example.org/v1/duels`,
   oppure distribuire lo stesso URL come unica riga di
   `bin/xmage/relay-endpoint.txt` nelle risorse dell'app. L'URL è pubblico e
   l'installer non deve contenere segreti del servizio.

L'invito Internet scade dopo 20 minuti per nuovi ingressi. Un ospite già
ammesso conserva una credenziale di riconnessione durante la sessione.
Un riavvio del relay o la caduta dell'host chiudono la stanza. I posti umani,
i limiti di frame e i tentativi di ricerca sono limitati.

Il tunnel interno riusa TLS e la prova HMAC di ManaTeca. L'operatore del relay
può vedere il materiale d'invito, compresa la fiducia iniziale nel certificato
dell'host. Il modello di sicurezza richiede un relay fidato.
