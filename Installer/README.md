# Installer ManaTeca per Windows x64

L’installer principale è `ManaTeca_Scry_and_Tell_0.2.26_RC_x64-setup.exe`. Le versioni precedenti (es. `0.2.25 RC`) sono conservate localmente come ripristino. Il file `.sha256` accanto a ciascun installer permette di verificarne l’integrità.

Per produrre una nuova RC dalla radice del progetto, usa `npm run installer:windows -- --rc`. Ometti `--rc` per una versione stabile. Il comando pubblica direttamente qui l’installer e il checksum, senza sovrascrivere i file esistenti. Dopo aver verificato una nuova versione, rimuovi esplicitamente il pacchetto precedente e il suo checksum se non servono più.
